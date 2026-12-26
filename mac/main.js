// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Main process: lifecycle, windows, tray, IPC, and the state pushed to the control window.
//
// State object sent to the control window ('state' channel) on every change:
// {
//   macName, macId, fp,                       // this Mac's identity (fp = cert SHA-256 hex)
//   addresses: ['192.168.1.5', ...],           // this Mac's IPv4 addresses (the server listens on P.PORT)
//   discovery: { on, error, localNetwork },      // discovery.js status
//   found: [{ id, name, os, address, port, invited }],   // other TwinDesk computers nearby
//   guest: { status: {state, message}, pairing: null|{phase, name, address, code, error}, hosts: [...] },  // link.js
//   connect: { busy, message, error },           // last "Connect by address" / Pair attempt
//   serverError: null | 'message',            // e.g. port already in use
//   client: null | { id, name, os, role, address, rttMs },   // the session (peer.js); role 'host' = we are its guest
//   input: { where: 'home'|'driving'|'driven', message: '', tapError: null|'msg' },   // kvm.js
//   pairing: null | { name, code: null|'123456', confirmed, allowed },
//   paired: [{ id, name, pairedAt, lastSeen }],
//   permissions: { screen: 'granted'|'denied'|'not-determined'|..., accessibility: bool,
//                  inputMonitoring: null|bool },   // null = not checked yet (asked from the helper)
//   helper: { running: bool },
//   sharing: { on, displayId: null|id, bitrateMbps, streamMaxHeight (0 = native),
//              displays: [{ id, label, width, height, pixelWidth, pixelHeight, virtual, primary }],
//              targetId: null|id,                  // the display being shared now
//              virtual: { enabled, width, height, hiDPI, hz, active: bool, error: null|'msg' } },
//   displayMode: 'extend'|'mirror'|'custom',    // what Monitor 2 shows (Display tab)
//   streamInput: bool,                          // accept mouse/keyboard from Monitor 2
//   stream: { status, display, width, height, fps, mbps, encoder, codec, qp, ... },   // stream.js
//   kvm: settings.kvm, keys: settings.keys,     // Cursor / Keyboard tabs
//   clipboard: { ...settings.clipboard, peerAccepts, lastSkip,
//                history: [{ dir: 'out'|'in', at, size, text (preview) }] },
//   receive: { on, fullScreen, input, session, kind, status, stats, open },   // (pcview.js)
//   papps: { on, apps: [{id, name, icon}], listing, launch: {id: ''|'ok'|why}, windows: [{wid, id, title, live}] },   //
//   ui: { tab }, app: { openAtLogin, keepAwake },
//   wake: { womp, peers: {id: {name, os, at}}, last },   // (wake.js)
// }
'use strict';

// Launch: the compiled code of every module after this one is kept on disk (Node's compile cache),
// so the next start skips parsing them. Nothing changes if the cache can't be written.
try {
  const m = require('module');
  if (typeof m.enableCompileCache === 'function') m.enableCompileCache();
} catch {}

let qrPair = null; // Connection's phone pairing QR code: {nonce, until}
let adbQr = null; // wireless debugging's pairing QR code while shown (shared/adbqr.js)
const qrKnows = (nonce) => !!qrPair && typeof nonce === 'string' && nonce === qrPair.nonce && Date.now() < qrPair.until;

const Mods = require('../shared/modules.js'); // General › Modules: the ones off at start aren't loaded
const FolderMenu = require('../shared/foldermenu.js'); // the file manager's Share this folder
let modulesAtStart = [];
const Engines = require('../shared/engines.js'); // General › Advanced › Engines in use
const { lanType } = require('../shared/lantype.js'); // Wi-Fi or Ethernet for Overview (#140)
const path = require('path');
const { app, ipcMain, BrowserWindow, Tray, Menu, nativeImage, nativeTheme, systemPreferences, Notification, dialog, globalShortcut, shell, screen } = require('electron');
const Look = require('../shared/look.js');
const windowBounds = require('./window-bounds.js'); // where the main window was, across opens (#236)
const contextMenu = require('./context-menu.js'); // right-click in a text field, every window
const { RttSend } = require('./rtt-send.js'); // the ping time alone: not a whole-state push

// Electron names its macOS Keychain item "<app name> Safe Storage" and its logs ~/Library/Logs/<app name>.
// This points the fork at its own service and log folder without migrating upstream data.
app.setName('AlexfoxtmTwinDesk');
app.setAppLogsPath(path.join(require('os').homedir(), 'Library', 'Logs', 'AlexfoxtmTwinDesk'));
app.commandLine.appendSwitch('disable-features', 'WebRtcHideLocalIpsWithMdns');
// The hidden capture window plays system audio into WebRTC without any user gesture.
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
// Every sent video frame says "show me now" (RTP playout delay 0/0): the lowest latency, whatever
// the viewer app does. A viewer in "Smooth" playback adds its own small buffer on top
// (jitterBufferTarget). FlexFEC repairs lost packets without waiting a round trip for a resend; it
// costs bandwidth only while packets are being lost.
app.commandLine.appendSwitch('force-fieldtrials', 'WebRTC-ForceSendPlayoutDelay/min_ms:0,max_ms:0/WebRTC-FlexFEC-03/Enabled/WebRTC-FlexFEC-03-Advertised/Enabled/');
// Renamed to TwinDesk: settings, pairing and the identity stay in the old folder.
app.setPath('userData', require('./store').profilePath(app.getPath('appData'))); // PROFILE: a second dev copy
require('../shared/applog.js').start(app); // console.* and crashes into the log folder, both apps
require('../shared/watchdog.js').start(app); // a main thread stuck for good (a hung GPU process): logged, started again
// Screen share codec (shared/screencodec.js): H.265 available in WebRTC, so the
// Encoder setting works on the next share. One enable-features switch for the app: Chromium keeps only the last one.
{
  const codec = require('../shared/screencodec.js');
  const hub = require('./audiohub.js'); // the screen's sound captured by Chromium (macOS 14.2+)
  const on = codec.features(hub.loopback() ? hub.LOOPBACK_FEATURES : []);
  if (on) app.commandLine.appendSwitch('enable-features', on);
}
// Multi-device switched on (multi.js, docs/multi-device.md): mesh/main.js runs instead of everything below.
if (require('./multi').on()) return void require('./mesh/main.js');
if (!app.requestSingleInstanceLock()) {
  app.quit();
  process.exit(0);
}

const I18n = require('../shared/i18n.js');
let i18n = I18n.create('en');
const t = (...args) => i18n.t(...args);
const store = require('./store');
const identity = require('./identity');
const { aboutInfo, forkBuild } = require('../shared/about.js');
const { wifiQuiet } = require('../shared/blepolicy.js'); // module level below reads it at load

// The modules only the wiring below the window uses. The window starts first (see whenReady), so
// these load right after it instead of before it: same total work, but the renderer is already
// loading while they evaluate. Every use below is in a function that runs after loadLater();
// a use before it would throw (a `let` in its temporal dead zone), never silently read undefined.
let wakePace, P, Pick, CL, trayMenu, appMenu, menuBarTitle, nowPlayingTrack, Discovery, interfaces, Link, Peer, Server, Pairing,
  startServices, directSession, setupIpc, TABS, shownHost, installProximityLock, login, Hud, PairSync, Phone,
  PhoneBridge, Wired, PhoneViews, PhoneDrive, Updates, installedVersion, BleHost, BleLook, NetLink;
function loadLater() {
  wakePace = require('./wake-pace');
  P = require('../shared/protocol.js');
  Pick = require('../shared/screen-pick.js');
  CL = require('../shared/cursorlock.js');
  trayMenu = require('../shared/traymenu.js');
  appMenu = require('./app-menu.js'); // the Mac's menu bar (Menu.setApplicationMenu)
  ({ menuBarTitle, nowPlayingTrack } = require('./menu-bar-title.js'));
  ({ Discovery, interfaces } = require('./discovery'));
  ({ Link } = require('./link'));
  ({ Peer } = require('./peer'));
  ({ Server } = require('./server'));
  ({ Pairing } = require('./pairing'));
  ({ startServices } = require('./services'));
  ({ directSession } = require('../shared/connection-doctor-session.js'));
  ({ setupIpc, TABS, shownHost } = require('./ipc'));
  ({ installProximityLock } = require('./proximity-lock'));
  login = require('./login');
  ({ Hud } = require('./hud'));
  ({ PairSync } = require('./pairsync'));
  ({ Phone } = require('./phone'));
  ({ PhoneBridge } = require('./phone-bridge'));
  ({ Wired } = require('./wired'));
  ({ PhoneViews } = require('./phoneview'));
  ({ PhoneDrive } = require('./phonedrive'));
  ({ Updates, installedVersion } = require('../shared/updates.js'));
  ({ BleHost, BleLook } = require('../shared/blepipe.js'));
  ({ NetLink } = require('../shared/netlink.js'));
}

let win = null;
let dropRoom = null;
let sharedFolderSettings = null;
let tray = null;
// Settings window: send state only while the user can see it (mac/win-watch.js).
const controlWatch = require('./win-watch').createWatch();
// Hide, minimize and close keep their existing calls. The pace hooks run from
// here so those lines stay as the idle test records them. Assigned once the
// timers exist; until then a hide does nothing extra.
let onWatchEdge = () => {};
let permArm = () => {};
let refreshBlePace = () => {};
{
  const unsee = controlWatch.unsee.bind(controlWatch);
  const reset = controlWatch.reset.bind(controlWatch);
  controlWatch.unsee = () => { unsee(); onWatchEdge(); };
  controlWatch.reset = () => { reset(); onWatchEdge(); };
}
// Close hides it. It is destroyed five minutes after that, unless it was opened again (mac/win-idle.js).
const { attach: attachIdle } = require('./win-idle');
let lockKey = null; // the cursor lock key at home (shared/cursorlock.js)
let hud = null;
let photoBackup = null; // new camera photos from a paired Android phone (mac/photobackup.js)
let quitting = false;
app.on('before-quit', () => { quitting = true; });
let idleCtl = null; // a close that is still leaving full screen
let startHidden = process.argv.includes('--hidden');
let settings, id, server, pairing, discovery, link, peer, svc, actions, pairSync, updates;
let proximityLock = null;
let web = null; // TwinDesk Web: this Mac as a page for iPhones and browsers (setupWeb)
let folders = null; // File Sharing › Shared folders and the Share folder sheet (shared/folders-host.js)
let padShare = null; // controller sharing with the other computer (shared/pad-share.js)
let unlocker = null; // Biometric unlock from this Mac (shared/unlock-client.js)
let localsend = null; // files with LocalSend-compatible apps (mac/localsend.js), off until turned on in Files
let phoneHub = null; // Calls, Messages and Photos (loadHub); svc.hub is the Mac's sound capture (audiohub.js)
let fileShelf = null; // File Shelf (mac/file-shelf.js)

const state = {
  macName: '',
  macId: '',
  fp: '',
  addresses: [],
  serverError: null,
  client: null,
  input: { where: 'home', message: '' },
  pairing: null,
  paired: [],
  permissions: { screen: 'unknown', accessibility: false, inputMonitoring: null },
  helper: { running: false },
  sharing: null,
  streamInput: true,
  stream: null,
  discovery: { on: false, error: '', localNetwork: true },
  found: [],
  guest: null,
  connect: { busy: false, message: '', error: false },
};

// A phone app kept in the Dock (phoneview.js pin): open it once the phone's wireless debugging is
// ready, connecting a paired phone nearby first if none is connected; tries for 2 minutes.
let pendingPhoneApp = null; // {pkg, until}
function openPhoneApp(pkg) {
  if (!/^[\w.]{1,200}$/.test(pkg)) return;
  const phone = svc.phone;
  if (phone.connected && (phone.bridge.state === 'ready' || svc.net.onBle)) { // through Bluetooth: Wi-Fi first (onNoAdb)
    pendingPhoneApp = null;
    return svc.phoneViews.openApp(pkg, (phone.apps.find((a) => a.id === pkg) || {}).name);
  }
  if (!pendingPhoneApp) hud.show('home', { key: 'Opening it when the phone is ready…' });
  pendingPhoneApp = { pkg, until: (pendingPhoneApp && pendingPhoneApp.until) || Date.now() + 2 * 60 * 1000 };
  clearTimeout(openPhoneApp.timer);
  if (Date.now() > pendingPhoneApp.until) return (pendingPhoneApp = null);
  if (!phone.connected && !phone.connecting) {
    const near = phone.nearby()[0];
    if (near) phone.connect(near.id);
  }
  openPhoneApp.timer = setTimeout(() => pendingPhoneApp && openPhoneApp(pendingPhoneApp.pkg), 2000);
}

// alexfoxtm-twindesk://pc-app/<id> from a PC app's Dock icon / Launchpad entry. It can arrive
// before the services exist, so it waits in `linkQueue`. macshare:// is upstream's scheme; alexfoxtm-twindesk:// is the fork's.
let linkQueue = [];
function handleLink(url) {
  if (!svc) return linkQueue.push(url);
  const item = FolderMenu.sendFromUrl(url);
  if (item !== null) return item && sendLinkFiles([item]);
  if (/^alexfoxtm-twindesk:\/\/send(?=[/?#]|$)/.test(String(url))) return handleSendLink(String(url));
  const folder = FolderMenu.fromUrl(url);
  if (folder !== null) return folder && shareFolder(folder);
  const m = /^alexfoxtm-twindesk:\/\/pc-app\/(.+)$/.exec(String(url));
  if (!m) return;
  let id;
  try { id = decodeURIComponent(m[1]).slice(0, 1024); } catch { return; } // a malformed link: nothing to open
  if (id.startsWith('phone:')) {
    const pkg = id.slice(6);
    // A kept profile stub has no live catalog or pairing authority.
    if (pkg.includes('#')) return hud.show('away', { key: "This phone can't open this kind of app in a window." });
    if (!/^[\w.]{1,200}$/.test(pkg)) return;
    return openPhoneApp(pkg);
  }
  if (!settings.papps.on) actions.setPcApps({ on: true });
  svc.pcApps.openFromLink(id);
}
app.on('open-url', (e, url) => {
  if (!url.startsWith('alexfoxtm-twindesk://')) return;
  e.preventDefault();
  handleLink(url);
});

let defaultIf = '';
function readDefaultIf() {
  require('child_process').execFile('/sbin/route', ['-n', 'get', 'default'], (err, out) => {
    const m = !err && /interface:\s*(\S+)/.exec(out);
    const name = m ? m[1] : '';
    if (name !== defaultIf) {
      defaultIf = name;
      pushState();
    }
  });
}

let pushQueued = false;
function pushState() {
  if (server && server.lockviewRefresh) server.lockviewRefresh();
  if (pushQueued) return;
  pushQueued = true;
  setImmediate(() => {
    pushQueued = false;
    svc?.drop?.announceRelayReady();
    state.drop = dropRoom?.state() || null; // Drop (shared/drop-host.js): the page asks for the room when rev changes
    if (sharedFolderSettings) Object.assign(state, sharedFolderSettings.snapshot());
    if (svc?.googleMessages?.sync()) state.googleMessages = null;
    // No window on screen: destroyed, hidden, minimized or covered. The snapshots
    // below are only for that window. The tray, the screen message,
    // the lock key, file shortcuts and pair sync still run. Lock view already ran.
    // The Settings window is a window too: while it is open, build the state it shows.
    const settingsOpen = !!(settingsWin && settingsWin.isOpen());
    if (!(win && !win.isDestroyed() && controlWatch.watching(win)) && !settingsOpen) {
      if (discovery) state.found = discovery.list();
      const c = peer && peer.current;
      state.client = c ? { id: c.deviceId, name: c.name, os: c.os, role: c.role, address: c.address, rttMs: c.rttMs, transport: c.transport || 'ip', embedded: !!c.embeddedPeer && peer.outbound?.(c) === c.ws } : null;
      state.doctorRoute = directSession(peer)?.route;
      state.doctorEpoch = c?.outboundEpoch || 0; // the connection generation: a replaced socket moves it
      const kvm = svc && svc.kvm;
      if (kvm) state.input = kvm.view;
      if (kvm && lockKey) lockKey.sync(kvm.server.current ? settings.keys.lockKeys : '');
      if (kvm && svc) svc.fileClip.syncConnected(!!kvm.server.current); // the file shortcuts too
      if (pairSync) pairSync.check();
      sendScreenState();
      updateTray();
      controlWatch.mark(win);
      return;
    }
    // The address the other computer can reach, first (the UI shows only this one):
    // on the peer's network, then real adapters (en*), the default route, VPN tunnels and bridges last.
    const peerNet = String((peer && peer.current && peer.current.address) || '').replace(/^::ffff:/, '').split('.').slice(0, 3).join('.');
    const rank = (i) => (peerNet && i.address.startsWith(`${peerNet}.`) ? 0 : /^en\d/.test(i.name) ? 1
      : /^(utun|bridge|vmnet|vnic|llw|awdl)/.test(i.name) ? 4 : i.name === defaultIf ? 2 : 3);
    state.addresses = interfaces().sort((a, b) => rank(a) - rank(b)).map((i) => i.address);
    state.pairing = pairing ? pairing.pendingView() : null;
    if (settings) state.modules = Mods.view(settings.modules, modulesAtStart); // General › Modules
    state.deck = svc && svc.deck ? svc.deck.view() : null; // the Deck page: shown while a device has a Deck
    state.paired = pairing ? pairing.list() : [];
    if (discovery) {
      state.discovery = { ...discovery.status };
      state.found = discovery.list();
    }
    if (link) state.guest = { ...link.view(), shown: (shownHost(link) || {}).id || null };
    const c = peer && peer.current;
    state.client = c ? { id: c.deviceId, name: c.name, os: c.os, role: c.role, address: c.address, rttMs: c.rttMs, transport: c.transport || 'ip', embedded: !!c.embeddedPeer && peer.outbound?.(c) === c.ws } : null;
    state.doctorRoute = directSession(peer)?.route;
    state.doctorEpoch = c?.outboundEpoch || 0; // the connection generation: a replaced socket moves it
    if (svc && svc.net) {
      const hs = c && settings.net.hotspots[c.deviceId];
      state.net = { ...svc.net.view, ble: settings.net.ble !== false, blePc: settings.net.blePc === true, bleWifiOff: settings.net.bleWifiOff !== false, bleOff, radio: svc.ble.state, hotspotSsid: hs ? hs.ssid : '', hotspotSaved: !!(hs && hs.pass), lan: lanType(c && c.address), tailscale: settings.net.tailscale !== false, tailnet: require('../shared/tailnet.js').mine(), bleInput: settings.net.bleInput === true, fallback: settings.net.fallback === true, relay: { ...require('../shared/relay.js').clean(settings.net.relay), ...require('../shared/relay.js').view() } };
    }
    const { helper, displays, stream, clipboard: clip, kvm } = svc || {};
    state.helper.running = !!(helper && helper.running);
    if (displays) {
      const target = displays.target();
      state.sharing = {
        on: !!settings.sharing.on,
        audio: !!settings.sharing.audio,
        remote: settings.sharing.remote !== false,
        pace: settings.sharing.pace || 'fast',
        codec: settings.sharing.codec || 'h264', // Encoder (shared/screencodec.js)
        fps: settings.sharing.fps || 0, // Frame rate (stream.js)
        displayId: settings.sharing.displayId,
        bitrateMbps: settings.bitrateMbps,
        streamMaxHeight: settings.streamMaxHeight,
        displays: displays.list(),
        targetId: target ? target.id : null,
        virtual: { ...settings.virtual, active: displays.virtualId !== null, error: displays.virtualError },
      };
    }
    if (stream) {
      state.stream = stream.view;
      state.audio = { ...settings.audio, ...svc.audio.view, screen: stream.audio, mic: svc.mic ? svc.mic.view() : null, own: svc.ownSound ? svc.ownSound.view() : null };
    }
    state.streamInput = settings.streamInput !== false;
    state.displayMode = displayMode();
    state.kvm = settings.kvm;
    state.keys = settings.keys;
    state.clipboard = clip ? { ...settings.clipboard, ...clip.view } : null;
    // on: the switch (turned off, CamShare stays loaded but stopped).
    state.camera = svc && svc.camShare ? { ...svc.camShare.state, on: settings.camera.on !== false } : svc ? { on: false } : null;
    state.vcam = svc && svc.vcam ? svc.vcam.view() : svc ? { checked: true, supported: true, on: false } : null;
    state.rezume = svc && svc.rz ? svc.rz.view : svc ? { ...settings.rezume, connected: false } : null; // ReZume tab (shared/rezume.js)
    state.remote = svc && svc.phoneRemote ? svc.phoneRemote.view
      : svc ? { allow: false, why: '', opened: false, using: false, pad: { on: false, supported: false, live: false, busy: '', message: '', name: '' } } : null;
    state.phoneMedia = svc && svc.nowPlaying ? svc.nowPlaying.view : null;
    state.btAudio = null; // macOS can't be a phone's Bluetooth speaker
    state.ui = settings.ui;
    state.look = Look.view(settings.ui, systemPreferences); // General › Appearance
    state.app = settings.app;
    if (kvm) state.input = kvm.view;
    // General › Advanced › Engines in use (shared/engines.js), while connected.
    state.engines = peer ? Engines.snapshot({
      current: c, il: peer.il, lane: peer.lane(), fx: peer.fx, fx2: peer.fx2, net: svc && svc.net ? svc.net.view : null,
      lan: state.net ? state.net.lan : '', screen: svc && svc.stream && svc.stream.active ? svc.stream.view : null,
    }) : null;
    if (kvm && lockKey) {
      lockKey.sync(kvm.server.current ? settings.keys.lockKeys : '');
      state.input.lockError = lockKey.error;
    }
    if (kvm && svc) svc.fileClip.syncConnected(!!kvm.server.current); // the file shortcuts too
    if (svc) state.terminal = { ...settings.terminal, ...svc.terminal.view, toPc: svc.sshClient.view };
    if (svc) state.files = { ...settings.files, ...svc.drop.view, ...svc.fileSend.view, clip: svc.fileClip.view };
    // Galaxy → Mac folder sync: only a Direct Mac session's Drop has this view.
    state.folderSync = svc && svc.drop && typeof svc.drop.folderSyncView === 'function' ? svc.drop.folderSyncView() : null;
    if (svc) state.drive = svc.drive ? svc.drive.view() : { on: false, folder: settings.drive.folder || path.join(require('os').homedir(), 'TwinDesk Drive'), custom: !!settings.drive.folder };
    state.folders = folders ? folders.view() : null; // File Sharing › Shared folders, and the Share folder sheet
    state.pads = padShare ? padShare.view() : null; // Camera & Controller › Controller (shared/pad-share.js)
    state.unlocker = unlocker ? unlocker.state() : null; // Unlock other computers (shared/unlock-client.js), on Overview
    if (svc) state.notifs = { ...settings.notifs, ...svc.notifs.view };
    state.silence = svc && svc.silence ? { ...svc.silence.view, mac: svc.silence.mac.view } : null; // Notifications › Silence together
    state.history = svc && svc.history ? svc.history.view() : null; // Keep history (shared/histkeeper.js)
    state.googleMessages = svc?.googleMessages?.view() || null;
    state.chats = svc && svc.chats ? svc.chats.view(state.googleMessages?.state === 'connected') : null; // Messages' WhatsApp, Instagram… conversations
    state.chatsMessaging = !!(svc && svc.chats && svc.chats.messaging());
    if (svc) {
      const { secret, ...smb } = settings.smb; // never send the share password to the window
      state.smb = { ...smb, ...svc.smb.view };
      state.apps = { ...settings.apps, ...svc.apps.view };
      state.receive = { ...settings.receive, ...svc.pcView.view };
      state.papps = { ...settings.papps, ...svc.pcApps.view };
    }
    if (svc) state.wake = svc.wake.view;
    if (svc && svc.iosSign) state.iosSign = svc.iosSign.view;
    if (svc && svc.phone) {
      // A phone's controls on Overview (dev.state): quick settings, volume and ringer, most used apps.
      const v = svc.devctl && state.client && P.isPhoneOs(state.client.os) ? svc.devctl.view : null; // an iPhone's too: Ring (its Overview, shared/ui-device-ios.js)
      state.phone = { ...svc.phone.view, settings: settings.phone, ctl: v, qs: v ? v.qs || null : null, top: v ? v.top || [] : [] };
    }
    state.peerCtl = svc && svc.devctl && state.client && !P.isPhoneOs(state.client.os) ? svc.devctl.view : null; // a computer's controls on Overview
    if (svc && svc.phoneDrive) state.mount = { ...svc.phoneDrive.view, on: !!settings.mount.on };
    // Calls, Messages and Photos: the settings alone until the hub is loaded (setupHub).
    state.hub = phoneHub ? phoneHub.view : { ...settings.hub, connected: false };
    state.photoBackup = photoBackup ? photoBackup.view() : null; // Photos: back up new camera photos. Mesh leaves this unset.
    if (updates) state.updates = updates.view;
    state.localApi = svc && svc.localApi ? svc.localApi.view() : null;
    state.web = web ? web.view() : { cfg: { ...settings.web }, devices: [] }; // TwinDesk Web (shared/web/webwire.js)
    state.localsend = localsend ? localsend.view() : { cfg: { on: !!(settings.localsend && settings.localsend.on) }, peers: [], offers: [], transfers: [] }; // Files › LocalSend-compatible devices
    if (pairSync) pairSync.check();
    sendScreenState();
    // On screen: the window gets this state. A window that was covered or hidden
    // between the check above and here is not sent; it gets one push when it returns.
    const sendState = controlWatch.watching(win);
    controlWatch.mark(win);
    if (sendState && win && !win.isDestroyed()) win.webContents.send('state', state);
    if (settingsOpen) settingsWin.send('state', state); // its own pages, when the main window is not the one on screen
    updateTray();
  });
}

// The ping time changes every second while connected. Rebuilding and cloning the whole
// state for it put a full page re-render on the same main loop that times pointer work
// (docs: mac/rtt-send.js). The window gets just the numbers; only the texts that show
// them are repainted (UI.rttView in mac/control.js).
const rttSend = new RttSend((m) => {
  if (win && !win.isDestroyed() && controlWatch.watching(win)) win.webContents.send('rtt', m);
});
function pushRtt(ctx) {
  const c = (ctx && ctx.deviceId ? ctx : null) || (peer && peer.current);
  const ph = svc && svc.phone && svc.phone.view.connected;
  const lane = peer && peer.lane ? peer.lane() : null;
  rttSend.push(c ? c.rttMs : null, ph ? ph.rttMs : null, c ? c.deviceId : '', lane && typeof lane.rttMs === 'number' ? Math.round(lane.rttMs) : null);
}

// Tell the viewer what we share, so it can show Start / Extend / Mirror itself
// (screen.state); only when something changed or the peer is new.
let screenStateKey = '';

// This Mac's apps are open on the virtual display, which is what is shared until they close.
function appsHeld() {
  return !!(svc && svc.displays && svc.displays.holds && svc.displays.holds.has('apps-open'));
}

function sendScreenState() {
  const c = peer && peer.current;
  if (!c || !svc) {
    screenStateKey = '';
    return;
  }
  svc.stream?.syncEmbeddedInput?.();
  // spaces is true only when the display in this picture has its own other desktop and
  // the helper's read says the windows on screen belong to the desktops that are current.
  // A window still visible from another desktop keeps it false. The read does not open
  // Mission Control or call a space setter (mac-helper Spaces.swift).
  // Sample once on connect or a view change. Only an active picture needs periodic reads.
  // The demand is fenced to this session, so a late catalog cannot land on the next peer.
  const view = () => (svc.stream && svc.stream.viewedDisplay ? svc.stream.viewedDisplay() : null);
  const viewed = view();
  if (svc.spaceLook) svc.spaceLook.demand({
    session: c,
    view,
    still: () => peer && peer.current === c,
  });
  const look = svc.spaceLook ? svc.spaceLook.current() : null;
  const Spaces = require('../shared/mac-spaces.js');
  const spaces = Spaces.offerSpaces(look, viewed);
  const held = appsHeld();
  const offer = Spaces.catalogOffer(svc.displays.list(), { remote: settings.sharing.remote !== false, held });
  const msg = { t: P.T.SCREEN_STATE, on: !!settings.sharing.on, mode: displayMode(), remote: settings.sharing.remote !== false, modes: ['extend', 'mirror'], extendFill: true, spaces, ...Pick.stateFields(svc.displays.list(), svc.displays.target(), settings.sharing.remote !== false && !held) };
  // The Apps row exists on this viewer only while it is still the selected, authenticated Android
  // viewer on its primary socket with the live picture, grant, Deck surface and accepted policy.
  if (svc.deckApps && svc.deckApps.sync) svc.deckApps.sync();
  if (svc.deck && svc.deckApps && svc.deckApps.offered()) msg.dockApps = 1;
  const desktops = Spaces.desktopCatalog(look, viewed, offer.named, { offerDisplays: offer.offerDisplays });
  if (desktops) msg.desktops = desktops;
  const spaceHold = Spaces.spaceHold(look);
  if (spaceHold) msg.spaceHold = spaceHold;
  msg.input = !!svc.input.enabled(); // Android's touchpad cue only while input applies (#288)
  const key = JSON.stringify([c.deviceId, msg]);
  if (key === screenStateKey) return;
  screenStateKey = key;
  peer.sendToClient(msg);
}

// The viewer asked to mirror one real display. True: that request was handled (a refusal too).
// False: no displayId, so Extend/Mirror below is unchanged. Never clears an owner's per-device choice.
function mirrorDisplay(m) {
  const pick = Pick.viewerPick(m, svc.displays.list(), { held: appsHeld() });
  if (pick.skip) return false;
  if (!pick.ok) {
    screenStateKey = '';
    pushState(); // the phone's list is stale, or the pick was not taken: say what is on now
    return true;
  }
  const same = Number(settings.sharing.displayId) === pick.displayId && !(settings.virtual && settings.virtual.enabled);
  if (!same) {
    settings.virtual.enabled = false; // as Mirror does, without forcing the main display
    settings.sharing.displayId = pick.displayId;
    store.saveSettings(settings);
    if (svc.stream && typeof svc.stream.noteViewIdentity === 'function') svc.stream.noteViewIdentity();
  }
  // One restart. selectDisplay restarts at once, and applyVirtual restarts again when the virtual
  // display goes away. The setting is written first: capture and input both read displays.target().
  const turningOn = m.share === true && !settings.sharing.on;
  if (turningOn) actions.setSharing(true, 'remote');
  else if (!same && settings.sharing.on) svc.displays.applyVirtual().then(() => svc.stream.restart('display selected'));
  else if (!same) svc.displays.applyVirtual();
  return true;
}

// The viewer on the other computer starts/stops our sharing or switches Extend/Mirror.
function onScreenCtl(m) {
  // The phone viewer's Close stops sharing even when the viewer may not start and switch it.
  if (m.share === false && m.close === true) return void (settings.sharing.on && actions.setSharing(false, 'remote'));
  if (settings.sharing.remote === false) return void (screenStateKey = '', pushState()); // re-send: remote false
  if (m.share !== false && mirrorDisplay(m)) return;
  // Started from the viewer without a mode: Mirror (the virtual display doesn't always start); Extend is its switch.
  const mode = m.mode === 'extend' || m.mode === 'mirror' ? m.mode : m.share === true && !settings.sharing.on ? 'mirror' : null;
  if (mode && displayMode() !== mode) actions.setDisplayMode(mode);
  if (typeof m.share === 'boolean' && m.share !== !!settings.sharing.on) actions.setSharing(m.share, 'remote');
}

// alexfoxtm-twindesk://send?p=<path>&p=… from the Share menu extension: Send files to the peer.
function handleSendLink(url) {
  let u;
  try { u = new URL(url); } catch { return; }
  sendLinkFiles(u.searchParams.getAll('p').filter((x) => x.startsWith('/')).slice(0, 1000));
}

function sendLinkFiles(paths) {
  if (!paths.length) return;
  if (!peer.current) return hud && hud.show('away', { key: 'Not connected' }, { key: 'Open TwinDesk on the other computer first' });
  actions.sendFiles(paths);
  hud && hud.show('away', { key: paths.length === 1 ? 'Sending {count} item to {name}' : 'Sending {count} items to {name}', vars: { count: paths.length, name: peer.current.name } });
}

// The menu's Share Screen, Extend and Mirror: share in that mode (null: stop), as the viewer's screen.ctl does.
function shareAs(mode) {
  if (!mode) return void (settings.sharing.on && actions.setSharing(false));
  if (displayMode() !== mode) actions.setDisplayMode(mode);
  if (!settings.sharing.on) actions.setSharing(true);
}

function displayMode() {
  const t = svc && svc.displays.target();
  if (!t) return 'custom';
  if (t.virtual) return svc.displays.fallbackOnly() ? 'mirror' : 'extend';
  return t.primary && !settings.virtual.enabled ? 'mirror' : 'custom';
}

function refreshPermissions() {
  if (svc && svc.notifs) void svc.notifs.nativePermission.refresh();
  const prevScreen = state.permissions.screen;
  state.permissions.screen = systemPreferences.getMediaAccessStatus('screen');
  state.permissions.camera = systemPreferences.getMediaAccessStatus('camera');
  state.permissions.microphone = systemPreferences.getMediaAccessStatus('microphone');
  // A capture that was failing for Screen Recording tries again the moment it is allowed.
  if (prevScreen !== 'granted' && state.permissions.screen === 'granted' && svc && svc.stream && typeof svc.stream.nudge === 'function') svc.stream.nudge('permission granted');
  state.permissions.accessibility = systemPreferences.isTrustedAccessibilityClient(false);
  if (svc && svc.helper.running) {
    svc.helper.request('permissions').then((r) => {
      state.permissions.inputMonitoring = typeof r.inputMonitoring === 'boolean' ? r.inputMonitoring : null;
      state.permissions.location = r.location;
      setupSeen();
      pushState();
      permArm();
    }, () => {});
  }
  pushState();
  permArm();
}

// macOS owns privacy grants. Updates must never reset them automatically.

// Setup shows once: when everything is allowed it's done for good (like Skip for now).
function setupSeen() {
  const p = state.permissions;
  if (settings.ui.setupDone || p.screen !== 'granted' || !p.accessibility || p.inputMonitoring !== true
      || discovery?.status.localNetwork === false) return;
  settings.ui.setupDone = true;
  store.saveSettings(settings);
}

// A new language restarts TwinDesk: every window then loads English and that language only
// (shared/lang/pick.js), not every catalog. Settings are already saved (synchronously).
function changeLanguage() {
  app.relaunch();
  app.quit(); // as Quit does: before-quit gives everything back (KVM, calls, the helper)
}

// Glass paints an opaque body (shared/ui-glass.css --base). The window is opaque in that colour, so
// the desktop does not show through the corners. Simple stays transparent: its vibrancy is the sidebar.
function controlChrome() {
  const glass = Look.style(settings.ui.style) === 'glass';
  const theme = settings.ui.theme;
  const dark = theme === 'dark' || (theme !== 'light' && nativeTheme.shouldUseDarkColors);
  return {
    vibrancy: glass ? null : 'sidebar',
    backgroundColor: glass ? (dark ? '#18181c' : '#f2f2f5') : '#00000000',
  };
}

// General › Appearance changed: the theme; the window's vibrancy only for Simple (Glass paints its
// gradient over the whole window, the sidebar a frosted pane on it, so a blur under it would show nothing).
function applyLook() {
  Look.applyTheme(nativeTheme, settings.ui.theme);
  if (!win || win.isDestroyed()) return;
  const chrome = controlChrome();
  win.setVibrancy(chrome.vibrancy);
  win.setBackgroundColor(chrome.backgroundColor);
}

function createWindow() {
  if (quitting) return;
  const chrome = controlChrome();
  // Where the window was the last time, on the display it belongs to now; a display that is
  // gone moves it to the nearest one, and nothing saved keeps the default size, centred (#236).
  const saved = windowBounds.restore(settings.ui.window, screen.getAllDisplays().map((d) => d.workArea));
  win = new BrowserWindow({
    width: 960,
    height: 650,
    minWidth: windowBounds.MIN.width,
    minHeight: windowBounds.MIN.height,
    ...(saved || {}),
    title: 'TwinDesk',
    show: false,
    titleBarStyle: 'hiddenInset', // the sidebar runs up under the traffic lights
    trafficLightPosition: { x: 18, y: 18 }, // vertically centred in the 52 pt toolbar row (shared/aurora-shell.css)
    vibrancy: chrome.vibrancy || undefined, // Glass: unset, as before (null in the constructor would differ)
    visualEffectState: 'active',
    backgroundColor: chrome.backgroundColor,
    webPreferences: {
      preload: path.join(__dirname, 'preload-control.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  // Saved once the person stops moving or resizing it, and on hide or close: the next open,
  // even after the idle five minutes destroy this window, comes back here.
  // Close also hides the window. Skip duplicate writes, but still flush a changed tab.
  windowBounds.track(win, (bounds) => {
    const prev = settings.ui.window;
    const same = prev && prev.x === bounds.x && prev.y === bounds.y &&
      prev.width === bounds.width && prev.height === bounds.height;
    settings.ui.window = bounds;
    store.saveSettings(settings, { ifChanged: same });
  });
  win.webContents.on('console-message', (e) => {
    if (e.level === 'warning' || e.level === 'error') console.log(`[window] ${e.level}: ${e.message}`);
  });
  if (svc?.iosSign) require('../shared/iossign-host.js').watchWindow(svc.iosSign, win);
  win.loadFile(path.join(__dirname, 'control.html'), { query: { language: i18n.locale, look: Look.style(settings.ui.style), off: Mods.offQuery({ off: modulesAtStart }), tab: (settings.ui && settings.ui.tab) || '' } });
  win.once('ready-to-show', showWindow);
  // In the Dock and ⌘-Tab only while the window is open; menu bar only otherwise.
  const w = win;
  w.on('show', () => { dockIcon(); noteControlVisible(null); });
  w.on('hide', () => { dockIcon(); controlWatch.unsee(); });
  w.on('minimize', () => controlWatch.unsee());
  w.on('restore', () => noteControlVisible(null));
  w.on('focus', () => { refreshPermissions(); noteControlVisible(true); }); // a click clears a visibility flag stuck on hidden
  w.on('closed', () => {
    if (win === w) win = null;
    controlWatch.reset();
    dockIcon();
  });
  // The close button hides the window. Bounds stay with it. After five minutes idle,
  // destroy() runs this same closed path, and the next open is a new window.
  idleCtl = attachIdle(w, {
    quitting: () => quitting,
    onDead(dead) {
      if (!dead.isDestroyed()) dead.destroy();
    },
  });
}

// visible: true/false from the page, or null when the window was just shown or
// restored and the page has not reported. One push on the edge, none while it stays.
function noteControlVisible(visible) {
  const was = !!(win && !win.isDestroyed() && controlWatch.watching(win));
  const edge = controlWatch.note(win, visible);
  if (edge) pushState();
  // Covered as well as shown: note() is true only when the window becomes watched.
  if (edge || was !== !!(win && !win.isDestroyed() && controlWatch.watching(win))) onWatchEdge();
}

// In the Dock and ⌘-Tab while the main window or Settings (#238) is open and not hidden. A minimized
// one counts, though isVisible() is false for it, and is never focused here.
function dockIcon() {
  // 'settings' when that window's show asked. Read from arguments: quit-no-revive cuts this
  // file at the text "function dockIcon()".
  const [preferred] = arguments;
  if (!app.dock) return;
  const mainSmall = () => !!(win && !win.isDestroyed() && typeof win.isMinimized === 'function' && win.isMinimized());
  const mainShown = () => !!(win && !win.isDestroyed() && win.isVisible()) && !mainSmall();
  const settingsShown = () => !!(settingsWin && settingsWin.isVisible() && !settingsWin.isMinimized());
  const inDock = mainShown() || settingsShown() || mainSmall() || !!settingsWin?.isMinimized();
  if (inDock && !app.dock.isVisible()) {
    if (quitting) return;
    // Showing the Dock icon can take focus away: give it back to the window that asked.
    app.dock.show().then(() => {
      if (quitting) return;
      if (preferred === 'settings' && settingsShown()) settingsWin.focus();
      else if (mainShown()) win.focus();
      else if (settingsShown()) settingsWin.focus();
    }).catch(() => {});
  } else if (!inDock && app.dock.isVisible()) {
    app.dock.hide();
  }
}

// After dockIcon on purpose. quit-no-revive evals createWindow up to dockIcon
// in a vm with no require, so this registration cannot sit in that span.
require('electron').ipcMain.on('control-visible', (e, visible) => {
  if (!win || win.isDestroyed() || e.sender !== win.webContents) return;
  noteControlVisible(visible === true);
});

function showWindow() {
  if (quitting) return;
  if (!win || win.isDestroyed()) createWindow();
  else {
    if (idleCtl) idleCtl.hold(); // still leaving full screen: do not hide when that finishes
    win.show();
    win.focus();
  }
  app.focus({ steal: true });
}

function showUpdateWindow() {
  showWindow();
  if (win && !win.isDestroyed()) {
    win.webContents.send('show-update');
  }
}

// The menu bar's ReZume items: Continue the other side's, Send ours there.
function rezumeItems() {
  const h = svc && svc.rz && settings.rezume.tray ? svc.rz.view : null;
  if (!h || !h.connected) return [];
  const name = (peer.current && peer.current.name) || t('the other device');
  const cut = (t) => (t.length > 48 ? t.slice(0, 47) + '…' : t);
  const items = [];
  if (h.incoming) items.push({ label: t('Continue {title} from {name}', { title: cut(h.incoming.title || h.incoming.name || h.incoming.appName), name }), click: () => svc.rz.take() });
  if (h.last && h.send) items.push({ label: t('Send {title} to {name}', { title: cut(h.last.title), name }), click: () => svc.rz.push() });
  return items;
}

// The phone through wireless debugging, for ReZume: its app in front, and a tab opened there at once.
function phoneAdb(b) {
  if (!b || b.state !== 'ready' || !b.serial) return null;
  return {
    ready: true,
    front: async () => {
      const r = await b.adb.shell(b.serial, 'dumpsys activity activities | grep -m 1 -E "topResumedActivity|mResumedActivity"', { timeout: 4000 });
      const m = /\s([\w.]+)\/[\w.$]+/.exec(r.out || '');
      return m ? m[1] : '';
    },
    openUrl: (u) => b.adb.shell(b.serial, `am start -a android.intent.action.VIEW -d '${String(u).replace(/'/g, "'\\''")}'`, { timeout: 6000 }),
  };
}

// File Sharing › File Shelf › Shake to open (shared/shelf-watch.js): made only once it has been on.
let shelfWatcher = null;
function applyShelfWatch() {
  if (!svc || (!shelfWatcher && settings.files.shelf !== true)) return;
  shelfWatcher ||= require('../shared/shelf-watch.js').shelfWatch({ helper: () => svc && svc.helper,
    on: () => settings.files.shelf === true && !modulesAtStart.includes('files'), open: (at) => showFileShelf({ view: 'shelf', at }) });
  shelfWatcher.apply();
}

// Menu bar: the app mark as a template icon; its menu by kind (shared/traymenu.js), only connecting
// while nothing is connected. Set again only when what it shows changes: a menu replaced while it's open closes (or its click
// goes nowhere). The ping time is not in it: it is sent alone, without a state push (mac/rtt-send.js).
let trayKey = '';
let appMenuKey = '';
let trayPct = '';
let lastTrayTitle = '';
// Kept for the whole run, not just while its window is open: the edge mark follows Recent too.
function ensureFileShelf() {
  if (!svc || modulesAtStart.includes('files')) return null;
  fileShelf ||= new (require('./file-shelf').FileShelf)({ drop: svc.drop, t });
  // The receipt source and Photo backup's latest photo are part of the shelf from its creation, so a
  // completed LocalSend receipt leaves the edge mark even before the window ever opens. The photo is
  // a row in the window and does not count for the mark (mac/file-shelf-receipts.js).
  require('./file-shelf-receipts').attachReceipts(fileShelf, () => (localsend && localsend.receipts) || [],
    () => photoBackup?.latest(), (receipt) => photoBackup?.recheckLatest(receipt));
  return fileShelf;
}

function showFileShelf() {
  ensureFileShelf()?.show();
}

// Settings (#238): its own window, opened with Command-comma or the app menu's Settings…, one per
// run. The pane is remembered (settings.ui.settingsPane); the menu can ask for one.
let settingsWin = null;
function openSettingsWindow(pane) {
  if (quitting) return;
  if (!settingsWin) {
    settingsWin = require('./settings-window.js').createSettingsWindow({
      preload: path.join(__dirname, 'preload-control.js'),
      getSettings: () => settings,
      getLanguage: () => i18n.locale, // the window reads it from ?language=, as the main window does
      t,
      background: () => controlChrome().backgroundColor,
      onVisibility: (who) => dockIcon(who),
      onReady: () => pushState(), // the settings pages need the whole state, not a window snapshot
    });
  }
  settingsWin.open(pane);
  app.focus({ steal: true }); // opened from the menu bar, the app is not in front
  pushState();
}

function updateTrayTitle() {
  if (!tray) return;
  const title = menuBarTitle({
    call: settings.hub.calls ? phoneHub?.call : null,
    track: nowPlayingTrack(svc?.nowPlaying),
    transfer: trayPct,
  });
  if (title === lastTrayTitle) return;
  tray.setTitle(title, { fontType: 'monospacedDigit' });
  lastTrayTitle = title;
}

// The Mac's menu bar (mac/app-menu.js): rebuilt only when what it shows changes, since a menu
// replaced while it is open closes.
function sendMenu(cmd) {
  showWindow();
  const w = win;
  if (!w || w.isDestroyed()) return;
  const send = () => { if (!w.isDestroyed()) w.webContents.send('menu', cmd); };
  if (w.webContents.isLoading && w.webContents.isLoading()) w.webContents.once('did-finish-load', send);
  else send();
}

function applyAppMenu(model) {
  const template = appMenu.build(model, {
    isPackaged: app.isPackaged,
    about: () => goTab('about'),
    settings: () => openSettingsWindow(),
    sendFiles: () => actions.chooseSendFiles(),
    help: () => shell.openExternal(appMenu.HELP_URL),
    reportIssue: () => shell.openExternal(appMenu.ISSUE_URL),
    openLogs: () => require('../shared/applog.js').open(),
    send: sendMenu,
  });
  const key = JSON.stringify(template);
  if (key === appMenuKey) return;
  appMenuKey = key;
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function updateTray() {
  if (!tray) return;
  // The menu translation check runs this function alone, without the title helper above it.
  if (typeof updateTrayTitle === 'function') updateTrayTitle();
  const c = state.client;
  const phone = !!(c && P.isPhoneOs(c.os));
  const k = settings.kvm;
  const where = state.input && state.input.where;
  const found = (state.found || []).filter((d) => !c || d.id !== c.id);
  const phoneView = !!(phone && svc && svc.phoneViews.list().some((v) => v.kind === 'screen'));
  const g = !c && svc && link && link.view();
  const again = g && g.hosts.length && (g.status.state === 'stopped' || !!g.status.busy);
  const againTo = again && (shownHost(link) || g.hosts[0]); // the item names it, and connectAgain() goes to it
  // Both mode checkmarks are clear while sharing is off. Avoid enumerating displays then.
  const mode = settings.sharing.on ? displayMode() : null;
  const rezume = rezumeItems();
  const key = JSON.stringify([c && c.name, c && c.transport, phone, again && [againTo.id, againTo.name, !!g.status.busy], where, k.linked, k.ble, svc && svc.kvm.locked, settings.keys.lockKeys, k.driveOther, k.beDriven, settings.sharing.on, mode,
    !!(svc && svc.pcView.isOpen), phoneView, settings.clipboard.enabled, settings.audio.send, settings.app.hud, k.keyboard, settings.files.dragEdge, settings.files.shortcuts, settings.files.copyKeys, settings.files.pasteKeys, rezume.map((i) => i.label),
    found.map((d) => [d.id, d.name, d.os]), updates && updates.status.available && updates.status.latest]);
  if (key === trayKey) return;
  trayKey = key;
  const name = c ? c.name : t('Other Computer');
  const OS = { mac: 'Mac', linux: 'Linux', android: t('Phone'), ios: 'iPhone' };
  tray.setToolTip(c ? `TwinDesk Fork: ${c.name}` : 'TwinDesk Fork');
  const model = {
    off: modulesAtStart, // General › Modules
    t,
    connected: !!c,
    status: c ? t('Connected to {name}', { name: c.name }) + (c.transport === 'ble' ? ' · ' + t('Bluetooth') : '') : t('Not connected'),
    home: where === 'driving' || where === 'driven' ? () => svc.kvm.home() : null,
    shared: { checked: k.linked !== false && !(svc && svc.kvm.paused), set: (on) => actions.setKvm({ shared: on }) },
    lock: c ? { label: t('Lock Cursor on {name} ({key})', { name: where === 'driving' ? name : id.macName, key: CL.keysLabel(settings.keys.lockKeys, 'mac') }), checked: svc && svc.kvm.locked, set: (on) => svc.kvm.setLocked(on) } : null,
    keyboard: { checked: k.keyboard, set: (on) => actions.setKvm({ keyboard: on }) },
    drive: { label: t('Use Mouse and Keyboard on {name}', { name }), checked: k.driveOther, set: (on) => actions.setKvm({ driveOther: on }) },
    driven: phone ? null : { label: t('Let {name} Control {me}', { name, me: id.macName }), checked: k.beDriven, set: (on) => actions.setKvm({ beDriven: on }) },
    popup: { checked: settings.app.hud !== false, set: (on) => actions.setApp({ hud: on }) },
    screen: [
      { label: t('Share Screen'), checked: settings.sharing.on, set: (on) => actions.setSharing(on) }, // in the mode picked here
      { label: t('Extend'), checked: mode === 'extend', set: (on) => shareAs(on ? 'extend' : null) },
      { label: t('Mirror'), checked: mode === 'mirror', set: (on) => shareAs(on ? 'mirror' : null) },
      { sep: true },
      phone
        ? { label: t('Show Phone Screen'), checked: phoneView, set: (on) => actions.phoneScreen(on) }
        : { label: t('Receive Screen'), checked: svc && svc.pcView.isOpen, set: (on) => (on ? actions.showPcView() : actions.closePcView()) },
    ],
    clipboard: { checked: settings.clipboard.enabled, set: (on) => actions.setClipboard({ enabled: on }) },
    sound: { checked: settings.audio.send, set: (on) => actions.setAudio({ send: on }) },
    drag: { checked: settings.files.dragEdge !== false, set: (on) => actions.setFiles({ dragEdge: on }) },
    shortcuts: { label: t('Copy and Paste Files ({copy}, {paste})', { copy: CL.keysLabel(settings.files.copyKeys, 'mac'), paste: CL.keysLabel(settings.files.pasteKeys, 'mac') }), checked: settings.files.shortcuts !== false, set: (on) => actions.setFiles({ shortcuts: on }) },
    found: found.map((d) => ({ label: `${d.name} (${OS[d.os] || 'PC'})`, click: () => actions.pairWith(d.id) })),
    byAddress: () => { actions.setTab('overview'); showWindow(); },
    lookAgain: () => actions.refreshDiscovery(),
    again: again ? { label: t(g.status.busy ? 'Take Over {name}' : 'Connect to {name}', { name: againTo.name }), click: () => actions.connectAgain(againTo.id) } : null,
    disconnect: c ? { label: phone ? t('Disconnect Phone') : t('Disconnect {name}', { name }), click: () => actions.disconnect() } : null,
    update: updates && updates.status.available ? { label: t('TwinDesk {version} available…', { version: updates.status.latest }), click: showUpdateWindow } : null,
    rezume,
    fileShelf: () => actions.showFileShelf(),
    open: showWindow,
    settings: () => openSettingsWindow(), // Settings… ⌘, opens its own window (#238)
    quit: () => app.quit(),
  };
  tray.setContextMenu(Menu.buildFromTemplate(trayMenu.template(model)));
  applyAppMenu(model);
}

// The first session, either way, waits for the helper's input lane (kvm.laneReady), so it's native
// from the start: about 0.3 s at launch, at most LANE_WAIT_MS when the helper doesn't answer.
const LANE_WAIT_MS = 1500;
let laneGo;
const laneGate = new Promise((r) => (laneGo = r));
const afterLane = () => Promise.race([laneGate, new Promise((r) => setTimeout(r, LANE_WAIT_MS))]);

app.whenReady().then(() => {
  if (app.dock) app.dock.hide();
  // Dev runs show Electron's icon otherwise; the built app has it in its bundle.
  if (app.dock && !app.isPackaged) app.dock.setIcon(path.join(__dirname, '..', 'shared', 'icon', 'teindesk-dark-mac.png'));
  store.init(app.getPath('userData'));
  settings = store.loadSettings();
  // Dock app bundles nothing keeps any more (#389): a while after start, off the start path.
  setTimeout(() => { try { require('./dockstub').sweep().catch(() => {}); } catch {} }, 20000);
  modulesAtStart = Mods.normalize(settings.modules).off; // fixed for this run: the window's scripts are
  require('../shared/inputlane.js').setLaneProtocol(settings.app.inputProtocol); // General › Advanced, before any lane binds
  // Quiet links (#143): an idle session stops pinging every second; General › Advanced › Keep pinging.
  require('../shared/quiet.js').use(() => !!(settings && settings.app && settings.app.keepPinging === true));
  require('../shared/tailnet.js').use(() => !(settings && settings.net && settings.net.tailscale === false)); // General › Tailscale (#161)
  i18n = I18n.create(I18n.resolveLanguage(settings.ui.language, app.getLocale()));
  id = identity.loadForStartup(settings);
  if (!id) return;
  Object.assign(state, { macName: id.macName, macId: id.macId, fp: id.fp, version: app.getVersion(), about: aboutInfo(app) });
  console.log(`[main] ${id.macName} (${id.macId}) fp ${id.fp}`);

  // Right-click in any window's text field: the standard edit menu (mac/context-menu.js).
  app.on('web-contents-created', (_e, contents) => {
    if (contents.getType && contents.getType() === 'devtools') return; // its own menu
    contextMenu.attach(contents, { Menu });
  });
  // The window starts loading here, as soon as its inputs exist (settings, the language and the
  // module filter). The rest of this function is main-process wiring the renderer cannot observe
  // synchronously: IPC is a queue answered when the loop turns, and pushState is setImmediate.
  // Started at login: in the menu bar only; the window is made when it's first opened.
  if (startHidden) startHidden = false;
  else createWindow();
  loadLater();

  server = new Server(id, { hold: true }); // listens once the helper's input lane is settled (afterLane below)
  new (require('./fork-update').ForkUpdate)({ server, version: app.getVersion() });
  require('./lockview').startLockView({ server, powerMonitor: require('electron').powerMonitor,
    remoteAllowed: () => settings.sharing.on === true && settings.sharing.remote !== false && settings.streamInput !== false });
  server.on('listening', () => console.log(`[server] listening on 0.0.0.0:${server.port}`));
  applyRelay();
  server.on('listenError', (err) => {
    state.serverError = `Cannot listen on port ${P.PORT}: ${err.code || err.message}`;
    console.error(`[server] ${state.serverError}`);
    pushState();
  });
  server.on('client', (ctx) => {
    console.log(`[server] ${ctx.name} connected from ${ctx.address}`);
  });
  server.on('closed', (ctx) => {
    if (ctx.authed) console.log(`[server] ${ctx.name} disconnected`);
    pushState();
  });
  server.on('rtt', (ctx) => {
    if (process.env.MACSHARE_DEBUG_STATS) console.log(`[server] rtt ${ctx.rttMs} ms`);
    pushRtt(ctx);
  });

  discovery = new Discovery(id, server.port, { rc: true }); // Android may reclaim after the grace window (#192)
  require('../shared/sleepwake.js').sleepWake({
    powerMonitor: require('electron').powerMonitor, server: () => server, discovery: () => discovery,
    // A plain invite can reconnect a phone after Stop. Only invite paired computers seen since wake.
    canInvite: (d, wokeAt) => d.lastSeen >= wokeAt && !P.isPhoneOs(d.os)
      && pairing.list().some((p) => p.id === d.id && p.os === d.os),
  });
  discovery.on('change', () => {
    setupSeen();
    pushState();
  });
  discovery.start();
  link = new Link(id, {
    canConnect: () => !server.current && !(pairing && pairing.pending) && !server.phoneHolds(),
    inbound: () => server.current,
    endInbound: (ctx) => server.endDuplicate(ctx),
    resolve: (hostId) => { const d = discovery.get(hostId); return d && !d.ble ? d : null; }, // a Mac host: on the network only
  });
  link.on('change', pushState);
  link.on('welcome', () => { proximityLock.cancel(); pairing.clearReturn(); });
  link.on('request', showWindow);
  // Invite from a Mac we're a guest of (e.g. it just woke, or Connect was pressed there): ask to
  // connect, never Take over. UDP invites are unauthenticated, so one must not end another device's
  // session here or on that host, undo a local Disconnect, or interrupt an active link or manual
  // Take over. Its id only: its address is no more than what discovery already knows.
  discovery.on('invite', (d) => {
    if (!d || !link.hosts.some((h) => h.id === d.id)) return;
    if (server.current || !link.canConnect() || link.ws || (link.stopped && link.stopped.why === 'local') || (link.takeover && link._pressed())) return;
    link.connect(false, d.id);
  });
  pairing = new Pairing(server, id, { busy: (peerId) => !!link.ctx || (!!peerId && link.switchingFrom(peerId)), yieldTo: () => link.stop() });
  proximityLock = installProximityLock({ server, pairing, settings, i18n, getHelper: () => svc && svc.helper,
    occupied: () => !!(server.current || link.ctx) || svc?.net?.state === 'joining',
  });
  server.on('phoneFree', () => { link.poke(); pushState(); });
  pairing.on('change', pushState);
  pairing.on('request', showWindow);
  peer = new Peer(server, link);
  const backupEnabled = () => !modulesAtStart.includes('media') && Mods.isOn(settings.modules, 'media');
  pairing.photoBackupOn = backupEnabled;
  if (!modulesAtStart.includes('media')) photoBackup = require('./photobackup').attach({
    store, settings, peer, save: () => store.saveSettings(settings), enabled: backupEnabled,
    pushState: () => { pushState(); fileShelf?.refresh(); },
  });
  peer.setPlain(settings.files.plain === true); // Files › Encrypt file transfers
  // A computer only seen on the network does not keep the files engine up. The welcome starts
  // it when that peer asks (server.js waits up to 1.5s); peer.js holds it once the port was promised.
  peer.on('client', (ctx) => {
    console.log(`[peer] session with ${ctx.name} (${ctx.os}, ${ctx.role === 'host' ? 'we are its guest' : 'it is our guest'})`);
    peer.send(ctx, { t: P.T.STREAM_INPUT, on: settings.streamInput !== false });
    screenStateKey = ''; // a new connection (one replacing the same device's too) hears screen.state: its Extend/Mirror
    pushState();
  });
  peer.on('closed', () => pushState());
  peer.on('rtt', pushRtt);

  svc = startServices({ server: peer, getSettings: () => settings, pushState, onHelperReady: refreshPermissions,
    clipboardPair: (ctx) => !ctx ? null : ctx.role === 'host'
      ? !link.stopped && link.hosts.find((it) => it.id === ctx.deviceId)
      : pairing.paired.find((it) => it.id === ctx.deviceId),
  });
  ensureFileShelf(); // its edge mark follows files received even before the shelf window opens
  const checkClipboardPair = () => svc.clipboard.checkQueuePair();
  link.on('change', checkClipboardPair);
  pairing.on('change', checkClipboardPair);

  svc.kvm.laneReady.then(laneGo);
  peer.on('closed', () => fileShelf?.refresh());
  // Camera › Take a photo with the phone (shared/phonephoto.js): its photo onto the clipboard.
  {
    const { PhonePhoto, copyPicture, captureTarget, captureContext, sendCapture, watchCapture } = require('../shared/phonephoto.js');
    const pp = new PhonePhoto({
      send: (owner, m) => sendCapture(server, owner, m),
      live: (owner) => !!captureContext(server, owner),
      target: (mode) => captureTarget(peer.current, svc.phone?.info, mode),
      popup: (key, vars) => hud && hud.show('driven', { key, vars }),
      copy: (f, receipt) => copyPicture(require('electron'), f, receipt),
    });
    watchCapture(server, pp);
    svc.phonePhoto = pp;
    svc.takePhoto = () => pp.take();
    svc.scanDocument = () => pp.scan();
  }
  // General › Local API (shared/localapi.js): off unless switched on.
  {
    const { LocalApi } = require('../shared/localapi.js');
    const { TaskAlerts } = require('../shared/task-alerts.js'); // terminal task alerts to the phone (twindesk-notify)
    const taskAlerts = new TaskAlerts(peer, { typed: true, socketOf: (c) => peer.outbound(c) });
    const api = new LocalApi({ dir: app.getPath('userData'), actions: {
      status: () => ({ connected: !!peer.current, device: peer.current ? peer.current.name : '' }),
      send: (paths) => svc.fileSend.send(paths),
      clipboard: (text) => require('electron').clipboard.writeText(text),
      taskAlerts,
      // The pair's switches, sound and microphone, where the keyboard and mouse are: through the
      // window's own actions (SYNC_ACTIONS; pair sync then tells the other computer).
      control: require('../shared/mesh-control-api.js').createPairControlApi({
        features: require('./pairsync').FEATURES, settings: () => settings, kvm: () => svc.kvm,
        setSwitch: (f, dir, on) => SYNC_ACTIONS[f](dir, on),
        setAudio: (partial) => actions.setAudio(partial),
      }),
    } });
    svc.localApi = api;
    svc.applyLocalApi = () => {
      if (!settings.app.localApi) taskAlerts.clear();
      return api.apply(!!settings.app.localApi).catch((e) => console.error('[api] ' + e.message)).then(() => pushState());
    };
    if (settings.app.localApi) svc.applyLocalApi();
    app.on('will-quit', () => { api.stop(); });
  }
  // File Sharing › TwinDesk Drive (shared/drive-host.js, docs/drive.md): nothing of it is loaded until it's on.
  svc.loadDrive = () => svc.drive || (svc.drive = require('../shared/drive-host.js').create({
    settings, save: () => store.saveSettings(settings), me: id.macId, meName: id.macName, userData: app.getPath('userData'),
    trash: (p) => require('electron').shell.trashItem(p),
    adapter: {
      // Only the live session's primary socket delivers Drive messages: a newer client
      // replaces the old session, and a resumed session keeps its old socket as a fallback.
      // Messages the app delivers itself carry no ws; the live context still decides those.
      on: (t, fn) => peer.on(`t:${t}`, (m, ctx, ws) => {
        const c = peer.current;
        if (c ? !ctx || ctx.ws !== c.ws || (ws != null && ws !== c.ws) : ctx && ctx.released) return;
        fn(m);
      }),
      onUp: (fn) => peer.on('client', () => fn()),
      onDown: (fn) => peer.on('closed', () => !peer.current && fn()),
      onMoved: (fn) => peer.on('transport', () => fn()),
      send: (m) => peer.sendToClient(m),
      session: () => peer._fxSession(),
      peerId: () => peer.current?.deviceId,
      peerName: () => (peer.current && peer.current.name) || '',
      isComputer: () => { const c = peer.current; return !!(c && c.authed === true && c.released !== true && !P.isPhoneOs(c.os)); },
      setRequest: (fn) => { peer.drive = fn; },
    },
    onChange: pushState,
  }));
  svc.getDrive = () => svc.drive || null;
  if (settings.drive.on || (settings.drive.folders || []).length) svc.loadDrive(); // Drive, or shared folders
  require('../shared/drive-wake.js').driveWake((t, fn) => peer.on(`t:${t}`, (m, ctx) => {
    if (!ctx || ctx !== peer.current || ctx.authed !== true || ctx.released === true || !ctx.deviceId || P.isPhoneOs(ctx.os)) return;
    fn(m, ctx.deviceId);
  }), () => svc.drive, svc.loadDrive); // an authenticated computer's shared folder offered here
  // Drop (shared/drop.js): one conversation with every TwinDesk device, through this app's links.
  // Controller sharing (Camera & Controller). A Mac has no virtual controller driver: it only sends.
  {
    const link = { on: (ev, fn) => (ev === 'welcome' ? peer.on('client', fn) : peer.on('t:' + ev, (m, ctx, ws) => { const c = peer.current; if (c ? !(ctx && ctx.ws === c.ws) || (ws && ws !== c.ws) : (ctx && ctx.released)) return; fn(m); })), send: (m) => peer.sendToClient(m), get current() { return peer.current; } };
    padShare = new (require('../shared/pad-share.js').PadShare)({
      ...require('../shared/pad-share.js').PadShare.link(link), getSettings: () => settings, save: () => store.saveSettings(settings), loadPad: null, onChange: pushState,
    });
    peer.on('client', () => { const c = peer.current; if (c && c.deviceId) padShare.hello(c.deviceId); });
  }
  // Biometric unlock from this Mac (shared/unlock-client.js): Touch ID unlocks the partner when it allows computers.
  unlocker = require('../shared/unlock-client.js').unlockClient({
    link: { on: (ev, fn) => (ev === 'welcome' ? peer.on('client', fn) : ev === 'closed' ? peer.on('closed', fn) : peer.on('t:' + ev, (m, ctx, ws) => { const c = peer.current; if (c) { if ((ctx && ctx.ws && ctx.ws !== c.ws) || (ws && ws !== c.ws)) return; } else if (!ctx || ctx.released === true) return; fn(m); })), send: (m) => peer.sendToClient(m), get current() { return peer.current; } },
    signer: require('../shared/unlock-client.js').macSigner(svc.helper), settings: () => settings, save: () => store.saveSettings(settings), push: pushState,
    name: (pid) => (pid ? ((peer.current && (peer.current.name || peer.current.deviceName)) || '') : id.macName),
  });
  // Shared folders (shared/folders-host.js): the File Sharing card, and the sheet Finder's Share folder opens.
  folders = require('../shared/folders-host.js').foldersHost({
    settings: () => settings, save: () => store.saveSettings(settings), push: pushState, getDrive: () => svc.getDrive(), loadDrive: () => svc.loadDrive(),
    phoneShare: () => { const h = phoneHub || loadHub(); return h && h.share; },
    devices: () => (() => { const c = peer.current; if (c && c.deviceId) return [{ id: c.deviceId, name: c.name, os: c.os }]; return (pairing ? pairing.list() : []).slice(0, 1).map((d) => ({ id: d.id, name: d.name, os: d.os })); })(),
    pick: async () => { const r = await require('electron').dialog.showOpenDialog(win, { properties: ['openDirectory', 'createDirectory'] }); return r.canceled ? '' : r.filePaths[0] || ''; },
    show: () => goTab('files'),
    open: (f) => require('electron').shell.openPath(f),
  });
  for (const n of ['folderShare', 'folderSheet', 'folderAdd', 'folderRemove', 'folderDevices', 'folderAccept', 'folderDecline', 'folderOpen']) require('electron').ipcMain.on(n, (_e, a) => folders && folders.actions[n](a));
  // Apps › Move windows: a window grabbed with the move key crossed with the pointer. A
  // copy of the other computer’s window goes home there (pcapps.js); one of this Mac’s goes over
  // window by window, shared on its own (appsend.js, movewin.js), apart from how apps open.
  // General › Lock together (#322, shared/locksync.js): this Mac locked, the other computer locks too.
  const lockSync = new (require('../shared/locksync.js').LockSync)({
    platform: 'mac', helper: svc.helper, enabled: () => settings.app.lockTogether === true,
    send: (m) => { const c = peer.current; if (c && !P.isPhoneOs(c.os)) peer.sendToClient(m); },
  }).start();
  peer.on('t:lock.now', (m, ctx, ws) => {
    if (ctx && P.isPhoneOs(ctx.os)) return; // a phone never locks this Mac
    const live = peer.current;
    if (!live) {
      if (ctx && ctx.released === true) return;
    } else if (!ctx || ctx.ws !== live.ws || (ws && ws !== live.ws)) return; // only the live session's primary socket
    lockSync.onMessage((ctx && ctx.name) || '');
  });
  svc.kvm.onMoveWindow = (m) => {
    const wid = Number(m.moving);
    if (!wid || svc.pcApps.returnWindow(wid)) return;
    if (settings.apps.moveWindows) svc.appSend.moveOut(wid, Number(m.movingPid));
  };
  afterLane().then(() => {
    server.listen();
    link.start();
  });
  if (settings.app.openAtLogin !== login.isOn()) login.apply(settings.app.openAtLogin);

  svc.phone = new Phone({ server: peer, raw: server, discovery, pairing, profileInventory: true });
  svc.phone.on('change', pushState);
  // Phone battery on this Mac (shared/battery-alerts.js): phone.info already carries the level.
  {
    const { createPhoneBatteryWatch, showMacNotification } = require('../shared/battery-alerts.js');
    svc.batteryAlerts = createPhoneBatteryWatch({
      getEnabled: () => !!(settings.notifs && settings.notifs.batteryAlerts),
      notify: (alert) => showMacNotification(alert, { Notification, t, onClick: () => showWindow() }),
    });
    // Notifications › Disconnect alerts (shared/disconnect-alerts.js): a phone that drops and stays away.
    const { createDisconnectWatch, showDisconnectNotification } = require('../shared/disconnect-alerts.js');
    svc.disconnectAlerts = createDisconnectWatch({
      getEnabled: () => !!(settings.notifs && settings.notifs.disconnectAlerts),
      notify: (alert) => showDisconnectNotification(alert, { Notification, t, onClick: () => showWindow() }),
    });
    peer.on('client', (ctx) => {
      if (ctx && P.isPhoneOs(ctx.os)) { svc.batteryAlerts.begin(ctx); svc.disconnectAlerts.begin(ctx); }
      else svc.batteryAlerts.reset();
    });
    peer.on('closed', (ctx) => { if (ctx && P.isPhoneOs(ctx.os)) { svc.batteryAlerts.end(ctx); if (!quitting) svc.disconnectAlerts.end(ctx); } });
    peer.on(`t:${P.T.PHONE_INFO}`, (msg, ctx) => {
      if (ctx && ctx === peer.current && ctx.authed !== false && ctx.released !== true && P.isPhoneOs(ctx.os)) {
        svc.batteryAlerts.info(msg, ctx);
      }
    });
  }
  // The phone's Keyboard page names this Mac's hotkey (double-tap = everything back here).
  peer.on('client', (ctx) => P.isPhoneOs(ctx.os) && peer.sendToClient({ t: 'phone.mac', hotkey: P.hotkeyName(settings.keys.hotkey || P.HOTKEY_MAC) }));
  // The phone's screen, input, clipboard and app windows, through wireless debugging.
  svc.phone.bridge = new PhoneBridge({ server: peer, phone: svc.phone, getSettings: () => settings, clipboard: svc.clipboard });
  svc.phone.bridge.on('change', pushState);
  svc.phone.bridge.on('save', () => store.saveSettings(settings));
  // A phone on a USB cable: pairing, the session, screen and sound through it (no Wi-Fi needed).
  svc.wired = new Wired({ adb: svc.phone.bridge.adb, raw: server, peer, getId: () => id.macId, getName: () => id.macName });
  // An iPhone's or iPad's session through its USB cable (iosnet.js: usbmuxd to the app's port): this
  // server, the WebRTC relay (wired.js) and the files engine, nothing else.
  {
    const { IosNet } = require('../shared/iosnet.js');
    svc.iosNet = new IosNet({
      getId: () => id.macId, getName: () => id.macName,
      allowed: (port) => port === P.PORT || port === svc.wired.turnPort || (!!server.fx2Port && port === server.fx2Port()),
    });
    svc.iosNet.on('change', () => { if (svc.iosNet.view.devices.some((d) => d.app)) svc.wired.relay(); pushState(); });
  }
  pairing.isWired = (nonce) => svc.wired.knows(nonce) || qrKnows(nonce); // the cable, or Connection's QR code (Allow only)
  pairing.isQr = qrKnows;
  const { EmbeddedTailnet } = require('./embedded-tailnet.js');
  const embeddedTailnet = new EmbeddedTailnet({
    server, dir: app.getPath('userData'), identity: id,
    enabled: settings.net.embeddedTailnet === true,
    remember: (enabled) => { settings.net.embeddedTailnet = enabled; store.saveSettings(settings); },
    openLogin: (url) => require('electron').shell.openExternal(url),
    onChange: () => { state.embeddedTailnet = embeddedTailnet.view(); pushState(); },
  });
  pairing.embeddedTailnet = embeddedTailnet;
  svc.embeddedTailnet = embeddedTailnet;
  state.embeddedTailnet = embeddedTailnet.view();
  app.once('will-quit', () => embeddedTailnet.close());
  sharedFolderSettings = require('./shared-folder-settings').installSharedFolders({
    ipcMain, dialog, pairing, getWindow: () => win, controlFile: path.join(__dirname, 'control.html'),
    getSettings: () => settings, save: () => store.saveSettings(settings),
    changed: () => {
      if (phoneHub?.share) void phoneHub.share.host().catch(() => {});
      else if (peer?.current?.os === P.OS.ANDROID) loadHub();
      pushState();
    },
  });
  dropRoom = require('../shared/drop-host.js').start({
    selfId: id.macId, name: () => id.macName, os: P.OS.MAC,
    settings: () => settings, save: () => store.saveSettings(settings), push: pushState,
    controlURL: require('url').pathToFileURL(path.join(__dirname, 'control.html')).href,
    link: peer,
  }, () => win);
  if (embeddedTailnet.enabled) void embeddedTailnet.start();
  pairing.consumeQr = () => { qrPair = null; }; // a QR pairing that went through: the link is single-use
  // Overview's controls of the other device, and this Mac's for it (shared/devctl.js): the session
  // is peer.js here, its 'client' the start.
  const { DevCtl } = require('../shared/devctl.js');
  const { DevLocal } = require('../shared/devlocal.js');
  svc.devctl = new DevCtl({
    watching: () => !!(win && !win.isDestroyed() && win.isVisible() && !win.isMinimized()), // Overview may show the other side's controls (shared/devctl.js Looking)
   
    link: {
      on: (ev, fn) => (ev === 'welcome' ? peer.on('client', fn) : ev === 'closed' ? peer.on('closed', fn) : peer.on('t:' + ev, fn)),
      onMoved: (fn) => peer.on('transport', fn),
      outbound: (ctx) => peer.outbound(ctx),
      send: (m) => peer.sendToClient(m),
      get current() { return peer.current; },
    },
    local: new DevLocal(),
    version: app.getVersion(),
    adb: () => {
      const br = svc.phone && svc.phone.bridge;
      return br && br.state === 'ready' && br.serial ? { adb: br.adb, serial: br.serial } : null;
    },
  });
  // Low laptop battery on a connected phone (shared/laptop-power.js): the same DevLocal samples,
  // and the server decorates its ordinary pings from it.
  if (server) server.laptopPower = new (require('../shared/laptop-power.js').LaptopPower)({ local: svc.devctl.local });
  svc.devctl.on('change', pushState);
  // Notifications › Silence together (shared/silence.js): this Mac's Focus and an Android phone's
  // Do not disturb, each way only where its person switched it on for that pair. This Mac's part
  // is silence-mac.js: the person's own shortcuts read and set its Focus, once checked on the page.
  function loadSilence() {
    if (svc.silence) return svc.silence;
    if (!Mods.isOn(settings.modules, 'notifications')) return null;
    const { SilenceSync } = require('../shared/silence.js');
    const { MacSilence } = require('./silence-mac.js');
    const local = new MacSilence({ cfg: () => settings.silence, save: () => store.saveSettings(settings) });
    svc.silence = new SilenceSync({
      link: {
        on: (ev, fn) => (ev === 'welcome' ? peer.on('client', fn) : ev === 'closed' ? peer.on('closed', fn) : peer.on('t:' + ev, (m, ctx, ws) => {
          const c = peer.current;
          if (c ? !!ctx && ctx.ws === c.ws && (ws == null || ws === c.ws) : !ctx?.released) fn(m, ctx);
        })),
        send: (m) => peer.sendToClient(m),
        get current() { return peer.current; },
      },
      local,
      opts: (id) => Mods.isOn(settings.modules, 'notifications') ? settings.silence.peers[id] : null,
      allow: (ctx) => Mods.isOn(settings.modules, 'notifications') && ctx.os === P.OS.ANDROID,
    });
    svc.silence.mac = local;
    svc.silence.on('change', pushState);
    return svc.silence;
  }
  loadSilence();
  app.on('browser-window-focus', () => svc.devctl && svc.devctl.look()); // back on screen: a fresh state of the other side now
  // Sign and install TwinDesk on paired iPhones and iPads.
  if (!modulesAtStart.includes('iossign')) svc.iosSign = require('../shared/iossign-host.js').create({ // off in General › Modules: not loaded
    app, powerMonitor: require('electron').powerMonitor, safeStorage: require('electron').safeStorage,
    link: {
      on: (ev, fn) => (ev === 'welcome' ? peer.on('client', fn) : ev === 'closed' ? peer.on('closed', fn) : peer.on('t:' + ev, (m, ctx, ws) => {
        // Only the live session's primary socket may act: a replaced socket's message must not
        // reach the live iPhone. No carried ws (an injected message) still acts for that context.
        const c = peer.current;
        if (c ? !ctx || ctx.ws !== c.ws || (ws != null && ws !== c.ws) : ctx?.released) return;
        fn(m);
      })),
      send: (m) => peer.sendToClient(m),
      get current() { return peer.current; },
    },
    near: { list: () => (svc.ble ? svc.ble.list() : []), invite: (devId) => svc.ble && svc.ble.invite(devId) }, // iPhones linked over Bluetooth
    usbSerials: () => (svc.iosNet ? svc.iosNet.view.devices.filter((d) => d.app).map((d) => d.serial) : []),
    onChange: pushState,
    t, open: () => goTab('iossign'), // TwinDesk expired on the device: its notification opens this page
  });
  // ReZume off here (not loaded): still answer the other side's policy, so it shows ReZume as off
  // here, not missing, and offers nothing.
  peer.on(`t:${P.T.RZ_POLICY}`, (msg, ctx, ws) => {
    // Only the live session answers. A message from a replaced socket, or from the fallback
    // socket while it is not the session's primary (server.js promotes it to ctx.ws when the
    // primary closes), is another path and must not speak for this peer. A message with no
    // socket (injected, or an older caller) still applies while its context is the live one.
    const live = peer.current;
    if (svc.rz || !live || ctx !== live || (ws && ws !== live.ws)) return;
    peer.sendToClient({ t: P.T.RZ_POLICY, on: false, web: false, docs: false, apps: false, push: false });
  });
  // The other side runs an older TwinDesk (shared/appinfo.js): say so once.
  svc.devctl.on('outdated', (o) => {
    const { FEATURES } = require('../shared/appinfo.js');
    const title = o.version ? t('{name} has an older TwinDesk ({version})', { name: o.name || t('The other device'), version: o.version })
      : t('{name} has an older TwinDesk', { name: o.name || t('The other device') });
    const body = o.missing.length ? t('Update it there for: {features}', { features: o.missing.map((k) => t(FEATURES[k])).join(', ') })
      : t('Update it there: some features need the same version on both');
    try { new Notification({ title, body }).show(); } catch {}
  });
  // Messages' chat apps from a phone, kept per phone (shared/chats.js).
  const { Chats } = require('../shared/chats.js');
  svc.chats = new Chats({ link: {
      on: (ev, fn) => (ev === 'welcome' ? peer.on('client', fn) : ev === 'closed' ? peer.on('closed', fn) : peer.on('t:' + ev, (m, ctx, ws) => { const c = peer.current; if (c ? !!ctx && ctx.ws === c.ws && (ws == null || ws === c.ws) : !ctx?.released) fn(m, ws); })),
      send: (m) => peer.sendToClient(m),
      get current() { return peer.current; },
    }, dir: app.getPath('userData'), socket: () => peer.outbound(peer.current), want: () => settings.ui.chats === true, onChange: pushState });
  peer.on('transport', () => svc.chats.sync());
  svc.googleMessages = require('./google-messages').setupGoogleMessages({
    app, ipcMain, window: () => win,
    current: () => peer.current?.os === P.OS.ANDROID ? peer.current.deviceId : '',
    enabled: () => settings.hub.messages === true, change: pushState,
    onMessage: (ev) => svc.notifs && svc.notifs.onGoogleMessage(ev, svc.googleMessages),
    onReset: (owner) => svc.notifs && svc.notifs.clearOtpSource('gmessages', owner),
  });
  // Connection › Pair a phone with a QR code (shared/ui-qrpair.js), and wireless debugging's (shared/adbqr.js).
  svc.qrPair = (route) => {
    if (route === 'embedded-tailnet') return embeddedTailnet.pairingQr();
    if (!qrPair || Date.now() > qrPair.until) qrPair = { nonce: require('crypto').randomBytes(8).toString('hex'), until: Date.now() + 10 * 60000 };
    const addrs = (state.addresses || []).filter((a) => /^\d+\.\d+\.\d+\.\d+$/.test(a)).slice(0, 4);
    if (!addrs.length) return { url: '', why: 'No network' };
    const q = new URLSearchParams({ id: id.macId, n: id.macName, a: addrs.join(','), p: String(server.port), k: qrPair.nonce });
    return { url: 'twindesk://pair?' + q.toString(), until: qrPair.until };
  };
  svc.adbQr = (on) => {
    if (adbQr) { adbQr.stop(); adbQr = null; }
    state.adbQr = null;
    const br = svc.phone && svc.phone.bridge;
    if (on && br && br.adb.available) {
      adbQr = require('../shared/adbqr.js').startAdbQr({
        adb: br.adb,
        onPaired: () => br.pairedNow(),
        onEnd: (why) => { adbQr = null; state.adbQr = { done: why }; pushState(); },
      });
      state.adbQr = { text: adbQr.text };
    }
    pushState();
  };
  svc.wired.on('change', pushState);
  svc.phone.bridge.wired = svc.wired;
  svc.phone.wired = svc.wired;
  svc.phoneViews = new PhoneViews({ bridge: svc.phone.bridge, phone: svc.phone, getSettings: () => settings, server: peer, fileSend: svc.fileSend,
    // The pairing store, not the closing socket: Forget retires a waiting click at once, and a
    // reconnect of the same credential keeps it.
    pairLive: (deviceId, pairId) => pairing.pairIdOf(deviceId) === pairId });
  pairing.on('change', () => {
    svc.phoneViews.recheckNotified();
    svc.phoneViews.closeStaleProfiles();
  });
  // What plays on the phone, for the Overview's media controls (shared/nowplaying.js). Its sound as
  // this Mac's Bluetooth speaker isn't here: macOS can't be one.
  // Loaded only while Audio › Media controls is on: made when it's first turned on; returns it (or
  // null), for ipc, whose ctx is a copy of svc.
  svc.loadNowPlaying = () => {
    if (svc.nowPlaying || settings.audio.phoneMedia === false) return svc.nowPlaying || null;
    const { NowPlaying } = require('../shared/nowplaying.js');
    svc.nowPlaying = new NowPlaying({ server: peer, cfg: () => settings.audio });
    svc.nowPlaying.on('change', pushState);
    return svc.nowPlaying;
  };
  svc.loadNowPlaying();
  // …and what plays on this Mac, for the phone's Media page and its media notification (shared/pcnow.js).
  svc.pcNow = new (require('../shared/pcnow.js').PcNow)({ server: peer, key: (code) => {
    svc.helper.send('inject', { ev: { t: P.T.K_KEY_DOWN, code } });
    svc.helper.send('inject', { ev: { t: P.T.K_KEY_UP, code } });
  } });
  // Audio › Microphone (shared/mic.js): loaded the first time one of its switches is on.
  svc.loadMic = () => {
    if (svc.mic || !(settings.audio.micSend || settings.audio.micReceive)) return svc.mic || null;
    const { Mic } = require('../shared/mic.js');
    const askMic = () => (systemPreferences.getMediaAccessStatus('microphone') === 'granted' ? Promise.resolve(true) : systemPreferences.askForMediaAccess('microphone'));
    svc.mic = new Mic({ server: peer, cfg: () => settings.audio, onChange: pushState, platform: 'mac', askMic });
    return svc.mic;
  };
  svc.loadMic();
  // Camera tab: the cameras of the two computers (shared/camshare.js; a phone's is phoneViews.openCamera),
  // loaded only while Camera is on. ipc reaches them through svc.cam() (its ctx is a copy of svc).
  // Camera › Virtual camera (shared/vcam.js, vcam.js): the running camera's picture also goes to a
  // camera apps can pick. Also loaded by itself for a web device's camera (TwinDesk Web).
  svc.loadVcam = () => {
    if (svc.vcam) return svc.vcam;
    const { VirtualCam } = require('../shared/vcam.js');
    svc.vcam = new VirtualCam({
      driver: require('./vcam'),
      cfg: () => settings.camera,
      save: () => store.saveSettings(settings),
      onChange: pushState,
      onReady: () => svc.phone.bridge._tellPhone(), // the phone's Camera page says so
      ui: () => win,
    });
    svc.phoneViews.vcam = svc.vcam;
    svc.vcam.check();
    return svc.vcam;
  };
  svc.loadCamera = () => {
    if (svc.camShare || settings.camera.on === false) return svc.camShare || null;
    const { CamShare } = require('../shared/camshare.js');
    // A computer, or an iPhone (its app shares its camera the same way); an Android phone's goes through adb.
    const computer = () => !!peer.current && peer.current.os !== P.OS.ANDROID;
    svc.loadVcam();
    svc.camShare = new CamShare({
      getLanguage: () => i18n.locale,
      link: {
        // Camera share comes only from the live primary socket. A replaced context (an older
        // client taken over) and a resumed session's fallback socket change nothing; a message
        // the app injects itself carries no ws and is still decided by the live context.
        on: (t, fn) => (t === 'welcome' ? peer.on('client', (ctx) => ctx.os !== P.OS.ANDROID && fn()) : peer.on(`t:${t}`, (m, ctx, ws) => {
          const live = peer.current;
          if (live) {
            if (!ctx || ctx.ws !== live.ws || (ws && ws !== live.ws)) return;
          } else if (ctx && ctx.released) return;
          fn(m);
        })),
        send: (m) => peer.sendToClient(m),
        connected: computer,
        ble: () => !!(peer.current && peer.current.transport === 'ble'),
        closed: (fn) => peer.on('closed', fn),
      },
      cfg: () => settings.camera,
      save: () => store.saveSettings(settings),
      popup: (kind, text, presentation) => hud && hud.show(kind, presentation || text),
      peerName: () => (peer.current && peer.current.name) || 'the other computer',
      onChange: pushState,
    });
    svc.camShare.sendPolicy(); // connected already: the other computer hears whether it's shared
    return svc.camShare;
  };
  svc.cam = () => ({ camShare: svc.camShare || null, vcam: svc.vcam || null });
  // Camera's switch: on loads it; off, whatever runs stops (the phone's camera too) and nothing is shared.
  svc.setCamera = (on) => {
    settings.camera.on = !!on;
    store.saveSettings(settings);
    if (on) svc.loadCamera();
    else {
      if (svc.camShare) {
        svc.camShare.closeView();
        svc.camShare.stopSending();
        svc.camShare.sendPolicy();
      }
      for (const v of svc.phoneViews.list()) if (v.kind === 'camera') svc.phoneViews.close(v.id);
    }
    svc.phone.bridge._tellPhone();
    pushState();
  };
  svc.loadCamera();
  svc.phoneViews.on('change', pushState);
  // A phone notification clicked here: its app in a window, but only from the paired phone that
  // posted it and only when that phone's own user posted it. A work or cloned app's notification
  // opens nothing and sends no wake: it names the phone instead (shared/notif-origin.js).
  svc.notifs.profileRequest = (...args) => svc.phoneViews.profileWindows && svc.phone.profileNotification(...args);
  svc.notifs.on('click', (m) => {
    const c = peer.current;
    if (!m || !c || c.os !== P.OS.ANDROID || c.authed !== true || c.released || m.from !== c.deviceId || !m.pairId || m.pairId !== c.pairId || !m.app) return;
    const k = m.origin?.kind;
    if (k === 'profile' && m.profileOpen) return svc.phoneViews.openProfileApp(m.profileOpen);
    if (k !== 'own') return hud && hud.show('away', { key: k === 'other' || k === 'profile'
      ? 'This notification came from work or cloned apps on the phone. Open it on the phone.'
      : 'Couldn’t confirm the Android user for this app. Open it on the phone.' });
    svc.phoneViews.openNotified(m.app, m.appName, { deviceId: m.from, pairId: m.pairId, posterUser: m.posterUser });
  });
  // The phone in Finder, through adb (the cable, else wireless debugging): only when Mount is clicked.
  svc.phoneDrive = new PhoneDrive({ adb: svc.phone.bridge.adb, bridge: svc.phone.bridge, phone: svc.phone });
  svc.phoneDrive.on('change', pushState);
  setupNet();
  setupHub();
  svc.kvm.local = svc.phone.bridge;
  // The phone's Remote page: touchpad, keyboard and gamepad here, taken only with the mouse at home.
  // No Real gamepad: a virtual controller on macOS needs a DriverKit driver, which needs Apple's paid signing.
  // Loaded only while Remote or Keyboard (voice typing) is on (both off, its page hears so); ipc reaches it through svc.remote().
  svc.loadRemote = () => {
    if (svc.phoneRemote || (settings.remote.allow === false && !settings.kvm.keyboard)) return svc.phoneRemote || null;
    const { PhoneRemote } = require('../shared/phone-remote.js');
    svc.phoneRemote = new PhoneRemote({ server: peer, helper: svc.helper, getSettings: () => settings, atHome: () => svc.kvm.mode === 'home', onChange: pushState,
      padNote: 'Real gamepad isn’t on the Mac. To use {name} as a gamepad, turn on Remote › As a Bluetooth gamepad on {name}, then pair it with this Mac in System Settings › Bluetooth' });
    svc.phoneRemote.refresh(); // its page may be open already
    return svc.phoneRemote;
  };
  svc.remote = () => svc.phoneRemote || null;
  // Only the live session's own hello asks for the Remote page's state: a replaced socket, an old
  // fallback, or a message from a device that is no longer current must not get an answer.
  peer.on(`t:${P.T.REMOTE_HELLO}`, (m, ctx, ws) => !svc.phoneRemote && peer.current && ctx === peer.current && P.isPhoneOs(peer.current.os)
    && (!ws || ws === peer.current.ws)
    && peer.sendToClient({ t: P.T.REMOTE_STATE, allowed: false, off: true, why: 'Remote is off on this computer: turn it on in TwinDesk’s Remote page there', voice: false, voiceWhy: P.KEYBOARD_OFF }));
  svc.loadRemote();
  // The Deck (shared/deck.js): a phone's or web device's buttons run here. Not loaded at all while its
  // module is off (General › Modules).
  if (!modulesAtStart.includes('deck')) {
    const { clipboard: cb } = require('electron');
    svc.deck = require('../shared/deck.js').startDeck({
      platform: 'mac', helper: svc.helper, server: peer, settings: () => settings, saveSettings: () => store.saveSettings(settings),
      readClipboard: () => cb.readText(), onChange: pushState,
    });
    // The Galaxy viewer's Apps row (shared/deck-apps.js): that phone's own Deck, capture and view.
    const { DirectDeckApps } = require('./deck-apps');
    svc.deckApps = new DirectDeckApps({
      peer, stream: svc.stream, deck: svc.deck.unit(), input: svc.input, kvm: svc.kvm, getSettings: () => settings, helper: svc.helper,
      isLocked: () => require('electron').powerMonitor.getSystemIdleState(1) === 'locked',
      spaceHold: () => require('../shared/mac-spaces.js').spaceHold(svc.spaceLook ? svc.spaceLook.current() : null),
      permissionsOk: () => systemPreferences.isTrustedAccessibilityClient(false) && systemPreferences.getMediaAccessStatus('screen') === 'granted',
    });
  }
  // ReZume: what's in use here goes on on the other device, and theirs here (shared/rezume.js), its
  // offers in the Dock (a Dock icon of their app, dockstub.js), the menu bar and a notification.
  // Loaded the first time it's turned on: until then nothing is looked at; ipc reaches it through svc.rezume().
  svc.loadRezume = () => {
    if (svc.rz || !settings.rezume.on) return svc.rz || null;
    const { shell } = require('electron');
    const { ReZume } = require('../shared/rezume.js');
    const { ReZumeShelf } = require('../shared/rezume-shelf.js');
    const { DockStub } = require('./dockstub');
    svc.rzAct = require('./activity').create({ cfg: () => settings.rezume });
    const name = () => (peer.current && peer.current.name) || 'the other device';
    svc.rz = new ReZume({
      link: {
        // Only the live primary socket drives ReZume: a context a newer client replaced, or a
        // resumed session's fallback socket, can still deliver a message but changes nothing.
        on: (t, fn) => peer.on(`t:${t}`, (m, ctx, ws) => {
          const live = peer.current;
          if (!live) { if (ctx && !ctx.released) fn(m); return; }
          if (!ctx || ctx.ws !== live.ws) return;
          if (ws && ws !== live.ws) return;
          fn(m);
        }),
        send: (m) => peer.sendToClient(m),
        peer: () => (peer.current ? { os: peer.current.os, name: name() } : null),
        welcome: (fn) => peer.on('client', () => fn()),
        closed: (fn) => peer.on('closed', () => fn()),
      },
      cfg: () => settings.rezume,
      detect: () => svc.rzAct.detect(),
      // Looks only when the app or window in front changed (the helper's frontWatch), not every 1.5 s.
      watch: (() => {
        let fn = null;
        const onEvent = (n) => n === 'front' && fn && fn();
        const arm = () => fn && svc.helper.request('frontWatch', { on: true }).catch(() => {});
        svc.helper.on('event', onEvent);
        svc.helper.on('ready', arm); // a restarted helper watches again
        return {
          start: (f) => { fn = f; return svc.helper.request('frontWatch', { on: true }).then((r) => !!r.ax); },
          stop: () => { fn = null; svc.helper.send('frontWatch', { on: false }); },
        };
      })(),
      appIcon: (a) => svc.rzAct.appIcon(a),
      open: { url: (u) => shell.openExternal(u), file: (p) => shell.openPath(p), phoneApp: (pkg) => openPhoneApp(pkg) },
      sendFile: (p, batch) => !!svc.fileSend.sendBatch([p], 'rezume', batch),
      expectFile: (batch, dir) => svc.drop.expectBatch(batch, dir || '', true),
      // Documents opened in place (shared/rzlive.js), the chooser (shared/rzpick.js), and where copies go.
      cacheDir: path.join(app.getPath('temp'), 'AlexfoxtmTwinDesk ReZume'),
      live: (() => {
        const { LiveShare } = require('../shared/rzlive.js');
        const ls = new LiveShare({ tls: () => server && server.tls, mounter: require('./phonedrive').mounter });
        return {
          share: (p) => ls.share(p),
          mount: async (info) => {
            if (svc.net && !(await svc.net.need('folder'))) throw new Error('The other computer could not be reached over Wi-Fi');
            return ls.mount(info);
          },
          stop: () => ls.stop(),
          shutdown: () => ls.shutdown(),
        };
      })(),
      pick: (o, ways) => require('../shared/rzpick.js').pick(o, ways, { peer: name(), language: i18n.locale }),
      adb: () => phoneAdb(svc.phone && svc.phone.bridge),
      phoneApps: () => (svc.phone && svc.phone.apps) || [],
      save: () => store.saveSettings(settings),
      // An app's window between two computers: ours streamed window by window (appsend.js), theirs
      // shown here as the PC apps are (pcapps.js).
      window: {
        canSend: () => true,
        // The way this Mac's apps go there: to a Mac window by window (appsend.js), to a PC through
        // the shared display (apps.js), exactly as its Apps tab opens them.
        send: (app) => (peer.current && peer.current.os === P.OS.MAC ? svc.appSend.adopt(app) : svc.apps.adopt(app)),
        accept: async (on) => {
          if (on && svc.net && !(await svc.net.need('apps'))) return false;
          svc.pcApps.acceptReZume(on);
          return true;
        },
        stop: (app) => { svc.appSend.unadopt(app); svc.apps.unadopt(app); },
      },
    });
    svc.rz.on('change', pushState);
    svc.rz.on('opened', (o) => hud && hud.show('home', { key: o.how === 'sent' ? 'Sent to {name}: {title}' : 'From {name}: {title}', vars: { name: peer.current ? peer.current.name : { key: 'the other computer' }, title: o.title } }));
    let stub = null;
    const dock = {
      show(o, take, dismiss) {
        if (stub) stub.stop();
        stub = new DockStub({ id: 'rezume:' + (o.app || o.kind), name: (o.appName || 'ReZume') + ' (ReZume)', icon: o.icon }, (ev) => (ev === 'quit' ? dismiss() : take()));
        stub.menu([o.title || o.name || o.appName || '']);
      },
      hide() { if (stub) { stub.stop(); stub = null; } },
    };
    svc.rzShelf = new ReZumeShelf({ rezume: svc.rz, cfg: () => settings.rezume, peerName: name, dock, badge: path.join(__dirname, 'assets', 'sidebar-icon@4x.png') });
    svc.rz.apply();
    return svc.rz;
  };
  svc.rezume = () => svc.rz || null;
  svc.loadRezume();
  svc.kvm.on('where', () => svc.phoneRemote && svc.phoneRemote.refresh());
  const blockEdge = svc.kvm.blockEdge;
  svc.kvm.blockEdge = () => blockEdge() || svc.phoneViews.focused; // moving inside the phone window never crosses
  svc.apps.setSharing = (on, by) => actions.setSharing(on, by);
  // Only the live session's primary socket may drive sharing. A replaced socket, or the
  // fallback once it is no longer the primary, speaks for a session that has moved on.
  peer.on(`t:${P.T.SCREEN_CTL}`, (m, ctx, ws) => {
    const live = peer.current;
    if (live ? ctx !== live || (ws && ws !== live.ws) : ctx && ctx.released === true) return;
    onScreenCtl(m);
  });
  // Two-way switches shared with the other computer, per pair (pairsync.js).
  const SYNC_ACTIONS = {
    clipboard: (dir, on) => actions.setClipboard({ [dir === 'out' ? 'send' : 'receive']: on }),
    notifs: (dir, on) => actions.setNotifs({ [dir === 'out' ? 'send' : 'receive']: on }),
    apps: (dir, on) => (dir === 'out' ? actions.setApps({ offer: on }) : actions.setPcApps({ on })),
    audio: (dir, on) => actions.setAudio({ [dir === 'out' ? 'send' : 'receive']: on }),
    cursor: (dir, on) => actions.setKvm({ [dir === 'out' ? 'driveOther' : 'beDriven']: on }),
    rezume: (dir, on) => actions.setRezume({ [dir === 'out' ? 'send' : 'receive']: on }),
    remote: (dir, on) => actions.setRemote({ allow: on }),
    mic: (dir, on) => actions.setAudio({ micReceive: on }),
    terminal: (dir, on) => { actions.setTerminal({ [dir === 'out' ? 'allowPc' : 'connectPc']: on }); if (dir === 'in') svc.sshClient.applySettings(); }, // already set: setTerminal sees no change
    files: (dir, on) => actions.setFiles({ acceptDrops: on }),
  };
  pairSync = new PairSync({ server: peer, getSettings: () => settings, saveSettings: () => store.saveSettings(settings),
    apply: (f, dir, on) => (f !== 'value' ? SYNC_ACTIONS[f](dir, on)
      : dir === 'rezume' ? actions.setRezume({ on })
        : dir === 'res' ? actions.setStreamMaxHeight(on)
        : ['gestures', 'ble', 'keyboard', 'speed', 'reverseScroll', 'syncPads'].includes(dir) ? actions.setKvm({ [dir]: on }) : actions.setSharingOpts({ [dir]: on })) });
  // New releases on GitHub: a notification once per version, the menu bar item and About › Updates.
  updates = new Updates({
    // The installed build travels with the version: a tag with an older build (3.3.4-171 over an
    // installed 3.3.4-172) is not an update. ios/ForkBuild.xcconfig is the same build About shows.
    current: installedVersion(app.getVersion(), forkBuild()), platform: 'mac', repo: 'alexfoxtm/TwinDesk', getSettings: () => settings, getLanguage: () => i18n.locale,
    save: () => store.saveSettings(settings), onChange: pushState,
    onShowModal: showUpdateWindow,
    isBusy: () => !!(peer && peer.current), // Install automatically waits for no session
    notify: (title, body, onClick) => {
      if (!Notification.isSupported()) return;
      const n = new Notification({ title, body });
      n.on('click', onClick);
      n.show();
    },
  });
  updates.start();
  Look.applyTheme(nativeTheme, settings.ui.theme);
  nativeTheme.on('updated', () => { applyLook(); pushState(); });
  // The system accent colour changed (General › Appearance › System follows it).
  try { systemPreferences.subscribeNotification('AppleColorPreferencesChangedNotification', () => pushState()); } catch {}
  localsend = require('./localsend.js').setupLocalSend({
    settings: () => settings, save: () => store.saveSettings(settings), pushState: () => { pushState(); fileShelf?.refresh(); }, t, window: () => win,
    name: () => id.macName, receivedDir: () => settings.files.folder || app.getPath('downloads'),
  });
  let silenceModuleOn = Mods.isOn(settings.modules, 'notifications');
  svc.onModulesChanged = () => {
    localsend.apply();
    if (photoBackup) photoBackup.refresh();
    const on = Mods.isOn(settings.modules, 'notifications');
    if (on === silenceModuleOn) return;
    silenceModuleOn = on;
    if (on) loadSilence().start();
    else if (svc.silence) svc.silence.stop();
  };
  svc.fork = {
    get silence() { return svc.silence; },
    photoBackup,
  };
  setupWeb();
  actions = setupIpc({
    getControlWindow: () => win,
    padShare: () => padShare,
    unlocker: () => unlocker,
    state,
    settings,
    pushState,
    onLanguage: changeLanguage,
    onLook: applyLook,
    t,
    server: peer,
    pairing,
    discovery,
    link,
    ...svc,
    hub: loadHub,
    showFileShelf,
    openSettingsWindow,
    // From the Settings window: bring the main window forward, on a page or for the tour.
    showMainWindow: (tab) => { if (tab) goTab(tab); else showWindow(); },
    showTour: (what) => {
      showWindow();
      if (!win || win.isDestroyed()) return;
      if (win.webContents.isLoading()) win.webContents.once('did-finish-load', () => !win.isDestroyed() && win.webContents.send('tour', what));
      else win.webContents.send('tour', what);
    },
    login,
    refreshPermissions,
    updates,
    applyRelay,
    proximityLock,
  });
  tray = new Tray(nativeImage.createFromPath(path.join(__dirname, 'assets', 'trayTemplate.png'))); // "Template": macOS tints it
  hud = new Hud(() => settings);
  // Not while a phone is merely linked. The first popup awaits the local hud.html load;
  // the window then stays IDLE_MS (mac/hud.js) and goes when it hides. Closing the session
  // does not arm that timer: a popup asked while it was pending must still show.
  // Calls use the Calls page, not this window.
  hud.keep = () => false;
  svc.kvm.on('where', (mode) => {
    svc.pcApps.setDriven(mode === 'driven'); // a moved window's copy shows this Mac's pointer then
    const name = peer.current ? peer.current.name : { key: 'the other computer' };
    if (mode === 'driving') hud.show('away', { key: settings.kvm.mouse ? 'Using {name}' : 'Typing on {name}', vars: { name } });
    else if (mode === 'driven') hud.show('driven', { key: '{name} is using {me}', vars: { name, me: id.macName } });
    else hud.show('home', { key: 'Back on {me}', vars: { me: id.macName } });
  });
  // Cursor lock: the popup goes where the pointer is (the other computer shows its own while we drive it).
  svc.kvm.on('lock', (on, mode) => {
    if (mode === 'driving' && !(svc.kvm.local && svc.kvm.local.drives())) return;
    const where = mode === 'driving' ? (peer.current ? peer.current.name : { key: 'the other computer' }) : id.macName;
    hud.show('lock', { key: on ? 'Cursor locked on {name}' : 'Cursor unlocked', vars: { name: where } });
  });
  // The lock key at home: a global shortcut, held while connected (pushState syncs it).
  lockKey = new CL.GlobalLockKey(globalShortcut, () => svc.kvm.toggleLock());

  svc.fileClip.on('popup', (kind, text) => hud.show(kind, text));
  svc.clipboard.on('popup', (kind, text) => hud.show(kind, text)); // a picture from the other side
  svc.pcApps.on('popup', (kind, text) => hud.show(kind, text));
  svc.phone.bridge.on('popup', (kind, text) => hud.show(kind, text));
  if (app.isPackaged) {
    app.setAsDefaultProtocolClient('alexfoxtm-twindesk');
    require('./finder').install(); // Finder › Quick Actions › Share with phone (alexfoxtm-twindesk://share-folder)
  }
  for (const url of linkQueue.splice(0)) handleLink(url);
  // The hotkey's double-tap: the big card "Cursor sharing on/off" (also when the other side switched it).
  // ble: Over Bluetooth was switched (kvm.setShared through Bluetooth).
  svc.kvm.on('linked', (on, here, ble) => {
    const name = peer.current ? peer.current.name : '';
    const key = P.hotkeyName(settings.keys.hotkey);
    const sub = !here && name ? { key: on ? 'Turned on on {name}' : 'Turned off on {name}', vars: { name } }
      : on ? { key: name ? 'With {name}. Double-tap {key} to turn it off' : 'Double-tap {key} to turn it off', vars: { name, key } }
        : { key: ble ? 'It comes back on Wi-Fi. Double-tap {key} to turn it on' : 'Double-tap {key} to turn it on', vars: { key } };
    hud.show(on ? 'linkOn' : 'linkOff', { key: on ? 'Cursor sharing on' : ble ? 'Cursor sharing off over Bluetooth' : 'Cursor sharing off' }, sub);
  });
  // Files on their way, live (as on the PC): the popup with the percentage while a batch takes more
  // than a moment, and a notification for it, replaced by how it ended (macOS notifications can't
  // show a bar, so it isn't re-posted for every step).
  const peerLabel = () => (peer.current ? peer.current.name : t('the other computer'));
  const liveNote = { recv: null, send: null };
  let receiveNotice;
  const liveShow = (tag, title, body) => {
    if (liveNote[tag] || !Notification.isSupported()) return;
    try {
      liveNote[tag] = new Notification({ title, body, silent: true });
      liveNote[tag].show();
    } catch { liveNote[tag] = null; }
  };
  const liveDone = (tag, title, body) => {
    const n = liveNote[tag];
    if (!n) return;
    liveNote[tag] = null;
    try { n.close(); new Notification({ title, body, silent: true }).show(); } catch {}
  };
  svc.fileSend.on('batchDone', (b) => {
    const label = b.items > 1 ? t('{count} items', { count: b.items }) : b.name;
    liveDone('send', b.ok ? t('Sent {file}', { file: label }) : t('Not everything arrived'), t(b.ok ? 'On {name}' : 'On {name}: some files didn’t make it', { name: peerLabel() }));
  });
  peer.on('closed', () => {
    liveDone('recv', t('Files stopped'), t('{name} disconnected', { name: peerLabel() }));
    liveDone('send', t('Files stopped'), t('{name} disconnected', { name: peerLabel() }));
  });
  const receiveDone = (b, title, body) => {
    if (receiveNotice !== b.batch) return;
    receiveNotice = null;
    liveDone('recv', title, body);
  };
  svc.drop.on('batchStopped', (b) => receiveDone(b, t('Files stopped'), ''));
  svc.drop.on('batch', (b) => {
    receiveDone(b, b.files ? t(b.files === 1 ? 'Received {count} file' : 'Received {count} files', { count: b.files }) : t('Nothing arrived'), b.files ? t('From {name}', { name: peerLabel() }) : '');
    if (b.kind === 'send' && svc.phonePhoto && svc.phonePhoto.arrived(b.placed, b)) return; // photo: copied; scan: the PDF stays in received files
    if (svc.rz && svc.rz.received(b)) return; // a document taken here: it opens
    if (b.kind === 'send') hud.show('driven', { key: b.files === 1 ? 'Received {count} file from {name}' : 'Received {count} files from {name}', vars: { count: b.files, name: peer.current ? peer.current.name : { key: 'the other computer' } } });
  });
  // Live transfer progress for the menu bar title: ↓ coming in, ↑ going out.
  // Every 500 ms while a transfer is moving (the tray title, the popup, the notification) and
  // until the progress text is cleared. An open window and a live stream do not read it; file rows
  // reach the window through drop/fileSend 'change'. A session with no transfer does not start it.
  let pctTimer = null;
  const pctTick = () => {
    const dv = svc.drop.view;
    const sv = svc.fileSend.view;
    const sum = (list, k) => list.reduce((a, f) => [a[0] + (f[k] || 0), a[1] + (f.size || 0)], [0, 0]);
    const [got, gotOf] = dv.inBatches.reduce((a, b) => (b.bytes ? [a[0] + b.got, a[1] + b.bytes] : a), sum(dv.receiving, 'got'));
    const [sent, sentOf] = sv.outBatches.reduce((a, b) => [a[0] + b.sent, a[1] + b.bytes], sum(sv.sending, 'sent'));
    const pct = (n, of) => Math.min(99, Math.floor((100 * n) / Math.max(1, of)));
    // The popup and the notification: batches that have taken more than a moment.
    const now = Date.now();
    const rb = dv.inBatches.find((b) => now - b.at >= 400);
    if (rb) {
      const key = rb.kind === 'paste'
        ? rb.count === 1 ? 'Pasting {count} file from {name}' : 'Pasting {count} files from {name}'
        : rb.count === 1 ? 'Receiving {count} file from {name}' : 'Receiving {count} files from {name}';
      const vars = { count: rb.count, name: peerLabel(), percent: rb.bytes ? pct(rb.got, rb.bytes) : pct(rb.done, rb.count) };
      hud.show('driven', { key: `${key} · {percent} %`, vars });
      if (!liveNote.recv) receiveNotice = rb.batch;
      liveShow('recv', t(key, vars), t('From {name}', { name: peerLabel() }));
    }
    const sb = sv.outBatches.find((b) => now - b.at >= 400 && b.bytes > 5 * 1024 * 1024);
    if (sb && !rb) {
      const file = sb.items > 1 ? { key: '{count} items', vars: { count: sb.items } } : sb.name;
      hud.show('away', { key: 'Sending {file} to {name} · {percent} %', vars: { file, name: peerLabel(), percent: pct(sb.sent, sb.bytes) } });
    }
    if (sb) liveShow('send', t('Sending {file}', { file: sb.items > 1 ? t('{count} items', { count: sb.items }) : sb.name }), t('To {name}', { name: peerLabel() }));
    const title = (gotOf ? ` ↓${pct(got, gotOf)}%` : '') + (sentOf ? ` ↑${pct(sent, sentOf)}%` : '');
    if (!wakePace.pctShouldRun({ drop: dv, send: sv, trayTitle: title })) { clearInterval(pctTimer); pctTimer = null; }
    trayPct = title;
    updateTrayTitle();
  };
  const pctArm = () => {
    if (pctTimer) return;
    if (!wakePace.pctShouldRun({ drop: svc.drop.view, send: svc.fileSend.view, trayTitle: trayPct })) return;
    pctTick();
    if (pctTimer || !wakePace.pctShouldRun({ drop: svc.drop.view, send: svc.fileSend.view, trayTitle: trayPct })) return;
    pctTimer = setInterval(pctTick, 500);
    pctTimer.unref();
  };
  svc.drop.on('change', pctArm);
  svc.fileSend.on('change', pctArm);
  readDefaultIf();
  // Addresses change when an interface's address changes (one getifaddrs). The default route
  // is read then, and only then: nothing spawns /sbin/route or pushes while the list is the same.
  // The 5 s interval runs only while the settings window is watched. Hidden, it is not running,
  // even with a peer connected: nothing reads defaultIf until that window is pushed. Show and
  // cover run one read on that edge, so a resume is not a tick later than this interval.
  let addrKey = '';
  let addrTimer = null;
  const addrWatching = () => !!(win && !win.isDestroyed() && controlWatch.watching(win));
  const noteAddresses = () => {
    if (!wakePace.addrShouldPoll({
      windowWatching: addrWatching(),
    })) return;
    const key = interfaces().map((i) => `${i.name}=${i.address}`).join(',');
    if (key === addrKey) return;
    addrKey = key;
    readDefaultIf();
    pushState();
  };
  const addrArm = () => {
    if (!wakePace.addrShouldPoll({ windowWatching: addrWatching() })) {
      if (addrTimer) { clearInterval(addrTimer); addrTimer = null; }
      return;
    }
    if (addrTimer) return;
    addrTimer = setInterval(() => { noteAddresses(); }, 5000);
    if (addrTimer.unref) addrTimer.unref();
  };
  // While Setup is on screen and something is missing, notice the grant without waiting for a focus.
  // Hidden, or nothing missing: the interval is not running. Focus still refreshes immediately.
  let permTimer = null;
  const permNow = () => ({
    visible: !!(win && !win.isDestroyed() && win.isVisible()),
    permissions: state.permissions,
  });
  const permTick = () => {
    if (!wakePace.permShouldPoll(permNow())) { clearInterval(permTimer); permTimer = null; return; }
    refreshPermissions();
  };
  permArm = () => {
    if (!wakePace.permShouldPoll(permNow())) {
      if (permTimer) { clearInterval(permTimer); permTimer = null; }
      return;
    }
    if (permTimer) return;
    permTimer = setInterval(permTick, 3000);
    permTimer.unref();
  };
  onWatchEdge = () => {
    noteAddresses();
    addrArm();
    permArm();
    refreshBlePace();
    if (svc && svc.stream && typeof svc.stream.setStatsWindow === 'function') svc.stream.setStatsWindow(!!(win && !win.isDestroyed() && controlWatch.watching(win)));
  };
  peer.on('client', () => { pctArm(); noteAddresses(); addrArm(); });
  peer.on('closed', () => { pctArm(); noteAddresses(); addrArm(); }); // a leftover tray title is cleared, then the timer stops
  if (peer.current) pctArm();
  refreshPermissions();
  if (process.env.MACSHARE_DEV_TEST) require('./dev/m2m')({ role: process.env.MACSHARE_DEV_TEST, svc, actions, link, pairing, peer });
});

// Not on one network: the session through Bluetooth (this Mac advertises; phones and PCs connect),
// and Wi-Fi for files and screens (netlink.js): this Mac joins the other side's Wi-Fi Direct group or
// access point for a while, or, for a phone's screen, its hotspot (the banner asks for it).
let iosInvitedAt = 0;
let bleOff = false; // General's Turn off Bluetooth on Wi-Fi connections, in effect (bleQuiet)
const bleQuiet = wifiQuiet();

function setupNet() {
  const { safeStorage } = require('electron');
  const iosNow = () => !!peer.current && peer.current.os === P.OS.IOS;
  svc.companionAdvertise = new (require('./companion-advertise').CompanionAdvertise)({
    server, pairing, apply: () => svc.ble && svc.ble.apply(),
  });
  svc.ble = new BleHost({
    helper: svc.helper, server,
    info: () => ({ id: id.macId, name: id.macName.slice(0, 40), os: P.OS.MAC, port: server.port, fp: id.fp }),
    enabled: () => svc.companionAdvertise.active || (!bleOff && (settings.net.ble !== false || settings.net.blePc === true)),
    accept: (g) => svc.companionAdvertise.accepts(g.id) || (!bleOff && (P.isPhoneOs(g.os) ? settings.net.ble !== false : settings.net.blePc === true)), // General's two Bluetooth switches
    // Quiet on Wi-Fi with an iPhone or iPad in the session or linked: its link stays (idle, slow, no
    // advertising: the helper's bleHold), as it's what wakes TwinDesk there when iOS suspends it and
    // what the session falls back to. Advertising comes back only if that link drops.
    hold: () => settings.net.ble !== false && (iosNow() || svc.ble.list().some((g) => g.os === P.OS.IOS)),
    // …but advertising until the iPhone or iPad in the session has linked (another device's link
    // kept it silent: an iPhone paired over Wi-Fi never found it, and fell back to nothing).
    holdAds: () => iosNow() && !svc.ble.list().some((g) => g.id === peer.current.deviceId),
  });
  svc.ble.on('change', pushState);
  // PCs nearby that aren't on this network (not paired yet: they haven't connected to say hello).
  // Looked for only while there's no session; Invite asks one to connect.
  svc.bleLook = new BleLook({ helper: svc.helper, self: () => ({ id: id.macId, name: id.macName.slice(0, 40), os: P.OS.MAC }) });
  svc.bleLook.on('change', pushState);
  // 3 s while the window is watched, or while a Wi-Fi session is still in the 5 s settle
  // (wifiQuiet, FALLBACK_MS: wantQuiet and Bluetooth not off yet). Once that settles, 20 s,
  // connected or not: the window is hidden and this tick has nothing that needs 3 s.
  // One tick on the session, transport, group and window edges, and once at start.
  let bleTimer = null;
  let bleEvery = 0;
  const bleTick = () => {
    // The session on the same Wi-Fi a while (General's Turn off Bluetooth on Wi-Fi connections,
    // blepolicy.js wifiQuiet): no advertising, its pipes and the session's Bluetooth fallback closed;
    // back as it was when the session ends.
    peer.useBleInput(settings.net.bleInput === true); // Cursor › Mouse and keyboard over Bluetooth (shared/bleinput.js)
    const off = bleQuiet({ on: settings.net.bleWifiOff !== false && settings.net.bleInput !== true, current: () => peer.current, onGroup: () => !!svc.net && svc.net.onGroup });
    if (off !== bleOff) {
      bleOff = off;
      console.log(`[ble] ${off ? 'off: the session is on the same Wi-Fi' : 'on again'}`);
      svc.ble.apply();
      pushState();
    }
    else if (off) svc.ble.apply(); // an iPhone linked or gone while quiet: held or stopped (hold)
    armBle(); // bleOff just flipped, or the settle is still open: the wait follows it now
    svc.bleLook.look(settings.net.blePc === true && !peer.current);
    // No session, and an iPhone or iPad linked over Bluetooth (it links only to computers it's paired
    // with): invited now and then, which wakes TwinDesk there to come back (Ble.swift).
    // >= so the 20 s idle tick still invites; the old 3 s tick saw this same wait a moment late.
    if (!peer.current && Date.now() - iosInvitedAt >= 20000) {
      for (const g of svc.ble.list()) {
        if (g.os !== P.OS.IOS) continue;
        iosInvitedAt = Date.now();
        svc.ble.invite(g.id);
      }
    }
  };
  const armBle = () => {
    const c = peer.current;
    // Same Wi-Fi path wifiQuiet waits on. USB (127.0.0.1), Bluetooth and a Wi-Fi Direct
    // group are not it, and neither is the switch being off. Settled means that wait is
    // over, or it was never going to start.
    const wantQuiet = !!(c
      && settings.net.bleWifiOff !== false
      && settings.net.bleInput !== true
      && c.transport !== 'ble'
      && !(svc.net && svc.net.onGroup)
      && !/^(127\.|::1$|::ffff:127\.)/.test(String(c.address || '')));
    const ms = wakePace.bleIntervalMs({
      peerConnected: !!c,
      windowWatching: !!(win && !win.isDestroyed() && controlWatch.watching(win)),
      bleSettled: !wantQuiet || bleOff === true,
    });
    if (bleTimer && bleEvery === ms) return;
    if (bleTimer) clearInterval(bleTimer);
    bleEvery = ms;
    bleTimer = setInterval(bleTick, ms);
    bleTimer.unref();
  };
  refreshBlePace = () => { bleTick(); armBle(); };
  peer.on('client', refreshBlePace);
  peer.on('closed', refreshBlePace);
  peer.on('transport', refreshBlePace); // BLE <-> Wi-Fi: the settle starts or ends with the path
  refreshBlePace();
  discovery.extra = {
    list: () => {
      const out = svc.ble.list();
      for (const d of svc.bleLook.list()) if (d.os !== P.OS.MAC && !out.some((x) => x.id === d.id)) out.push(d); // a Mac can't come through Bluetooth to a Mac
      return out;
    },
    invite: (devId) => svc.ble.invite(devId) || svc.bleLook.invite(devId),
  };
  const wifi = (cmd, args, ms) => svc.helper.request(cmd, args, ms);
  svc.net = new NetLink({
    os: P.OS.MAC,
    send: (m) => peer.sendNow(m),
    session: () => peer.current, // a held file belongs to the exact context that offered it (peer.js)
    current: () => {
      const c = peer.current;
      return c && { deviceId: c.deviceId, os: c.os, role: c.role, transport: c.transport === 'ble' ? 'ble' : 'ip', address: c.address };
    },
    host: null, // a Mac can't host a network others join while it stays on its own
    join: {
      can: () => true,
      start: async (ssid, password) => {
        await wifi('wifiLocation').catch(() => {}); // macOS shows scans only to apps with Location
        await wifi('wifiJoin', { ssid, password }, 90000);
      },
      stop: () => {
        if (svc.net.onGroup) proximityLock.reset(); // the still-live session is leaving its Wi-Fi group
        return wifi('wifiLeave', {}, 30000);
      },
    },
    // A phone's screen goes through adb: on the phone's hotspot the Mac keeps the internet.
    // 'user': Connect with Wi-Fi Direct; 'hotspot': Connect with hotspot.
    hotspot: (why, peerOs) => peerOs === P.OS.ANDROID && why !== 'files' && why !== 'user' && why !== 'fallback', // fallback: the network is gone, the phone's group is enough
    fallback: () => settings.net.fallback === true, // General › Network fallback
    cable: () => {
      const c = peer.current;
      return !!c && c.os === P.OS.ANDROID && !!svc.wired && svc.wired.toCable(c.deviceId);
    },
  });
  svc.net.on('change', () => {
    if (svc.net.state === 'hotspot') showWindow();
    pushState();
  });
  svc.net.on('change', refreshBlePace); // joining or leaving a Wi-Fi Direct group reopens the 3 s settle
  svc.net.on('dropped', () => settings.sharing.on && actions.setSharing(false)); // Bluetooth can't carry the screen
  peer.hold = (m, ctx) => svc.net.holdOut(m, (x) => peer.sendHeld(x, ctx));
  peer.tap = (m) => svc.net.onMessage(m);
  peer.fx.active = () => svc.net.touch('files'); // fast files on a link made for them keep it up, as file.chunk does

  // A faster way to move files failed and a slower one took over (#143): said once per way per run,
  // with why (also in Settings › General › Advanced › Engines in use).
  const fellBack = new Set();
  peer.fx.onFallback = (o) => {
    const key = o.from + '>' + o.to;
    if (fellBack.has(key)) return;
    fellBack.add(key);
    const slow = { fx: t('the older fast way'), 'file.chunk': t('the slowest way, through the session') }[o.to] || o.to;
    const title = t('Files go {way} for now', { way: slow });
    const why = { why: o.why || t('no reason given') };
    const body = o.to === 'file.chunk'
      ? t('The faster way failed: {why}. TwinDesk tries it again when it next connects. Settings › General › Advanced › Engines in use', why)
      : t('The faster way failed: {why}. TwinDesk tries it again in a minute. Settings › General › Advanced › Engines in use', why);
    try { new Notification({ title, body }).show(); } catch {}
  };
  peer.on('client', (ctx) => svc.net.started(ctx));
  peer.on('closed', (ctx) => svc.net.ended(ctx));
  peer.on('transport', () => {
    svc.net.transport(); // Network fallback: a link when the network dropped
    pushState();
    if (!svc.smb.onBle) svc.smb.mountPc(); // on Wi-Fi now: the PC's folder too
  });
  svc.smb.wifi = (on) => (on ? svc.net.need('smb') : Promise.resolve(svc.net.release('smb')));
  // The phone's screen or an app window asked for while on Bluetooth: its hotspot, then the window.
  // The wait keeps the phone and pairing that asked, so a takeover or a Forget can retire it.
  let pendingView = null;
  const pendingLive = (p) => {
    const c = p && peer.current;
    if (!c || c.deviceId !== p.deviceId) return false;
    if (!p.pairId) return true; // an older session without a pairing value: still bound to the phone
    return c.pairId === p.pairId && pairing.pairIdOf(p.deviceId) === p.pairId;
  };
  const resumePending = () => {
    if (!pendingView || !svc.phone.bridge.serial) return;
    const p = pendingView;
    if (!pendingLive(p)) { pendingView = null; return; }
    pendingView = null;
    if (p.v.notified) svc.phoneViews.resumeNotified(p.v.notified);
    else if (p.v.kind === 'app') svc.phoneViews.openApp(p.v.app, p.v.title,
      p.v.appUser != null ? { deviceId: p.v.appDeviceId, pairId: p.v.appPairId, posterUser: p.v.appUser } : null);
    else svc.phoneViews.openScreen();
  };
  svc.phoneViews.onNoAdb = (v) => {
    const c = peer.current;
    if (!c || c.transport !== 'ble' || c.os !== P.OS.ANDROID || !c.deviceId) return false;
    pendingView = { v, deviceId: c.deviceId, pairId: c.pairId || '' };
    svc.net.need('phone').then((ok) => !ok && (pendingView = null));
    return true;
  };
  svc.phone.bridge.on('change', resumePending);
  peer.on('client', () => { if (pendingView && !pendingLive(pendingView)) pendingView = null; });
  pairing.on('change', () => { if (pendingView && !pendingLive(pendingView)) pendingView = null; });
  svc.phoneViews.on('change', () => {
    if (!svc.phoneViews.list().length && !pendingView) svc.net.release('phone');
  });
  svc.pcView.on('change', () => !svc.pcView.isOpen && svc.net.release('view'));
  const openPcApp = svc.pcApps.open.bind(svc.pcApps);
  svc.pcApps.open = (id) => svc.net.need('apps').then((ok) => ok && openPcApp(id));
  svc.pcApps.on('change', () => {
    const v = svc.pcApps.view;
    if (!(v.windows || []).length) svc.net.release('apps');
  });
  svc.netSecret = {
    seal: (s) => (safeStorage.isEncryptionAvailable() ? safeStorage.encryptString(s).toString('base64') : `plain:${s}`),
    open: (s) => {
      if (!s) return '';
      if (s.startsWith('plain:')) return s.slice(6);
      try { return safeStorage.decryptString(Buffer.from(s, 'base64')); } catch { return ''; }
    },
  };
}

// Calls, Messages, Photos and Files from a phone (shared/phonehub.js): loaded when a phone connects with
// one of them on, or the first time a page uses it. Before that none of it exists: no module, no
// listener, nothing sent to the phone. The call window (shared/callwin.js) only with a call.
function setupHub() {
  const anyOn = () => settings.hub.calls || settings.hub.messages || settings.hub.media || settings.hub.files || settings.hub.shareServe || settings.hub.tether || settings.hub.phoneNet || !!(settings.drive.folders || []).length || (Array.isArray(settings.hub.sharedFolders) && settings.hub.sharedFolders.some(s => s?.devices?.length)); // phoneNet and either folder list keep the hub loaded
  peer.on('client', (ctx) => P.isPhoneOs(ctx.os) && !phoneHub && anyOn() && loadHub());
  // Only the live session's socket may load the hub or reach it. A newer client replaces the old
  // session's socket and a resumed one keeps its old socket as a fallback (mac/input.js): neither acts.
  const live = (ctx, ws) => {
    const c = peer.current;
    if (!c) return !ctx?.released;
    return !!ctx && ctx.ws === c.ws && (ws == null || ws === c.ws);
  };
  // The phone shares a folder: loaded for it (its listener comes with it, so this one passes it on).
  peer.on(`t:${P.T.SHARE_OFFER}`, (m, ctx, ws) => live(ctx, ws) && ctx && ctx.os === P.OS.ANDROID && !phoneHub && loadHub().share && phoneHub.share.onOffer(m));
  peer.on(`t:${P.T.SHARE_SET}`, (m, ctx, ws) => live(ctx, ws) && ctx && ctx.os === P.OS.ANDROID && !phoneHub && loadHub().share && phoneHub.share.act('serve', { on: !!m.serve }));
  peer.on('t:tether.state', (m, ctx, ws) => live(ctx, ws) && ctx && ctx.os === P.OS.ANDROID && m.can === true && !phoneHub && loadHub().tether && phoneHub.tether._state(m)); // a phone that can take Internet over USB (shared/tether.js)
  peer.on('t:phonenet.state', (m, ctx, ws) => live(ctx, ws) && ctx && ctx.os === P.OS.ANDROID && m.can === true && !phoneHub && loadHub().phoneNet && phoneHub.phoneNet._state(m)); // a phone that can share its internet (shared/phonenet.js)
}

let callwin = null;
// Share this folder from Finder's Quick Action (shared/foldermenu.js, mac/finder.js): alexfoxtm-twindesk://share-folder?h=….
function shareFolder(dir) {
  if (folders) folders.ask(dir); // the sheet: which devices (shared/folders-host.js)
}

function loadHub() {
  if (phoneHub) return phoneHub;
  const { PhoneHub } = require('../shared/phonehub.js');
  const hub = new PhoneHub({
    photoTempName: 'AlexfoxtmTwinDesk Photos',
    server: peer, getSettings: () => settings, save: () => store.saveSettings(settings),
    // No calls' sound on the Mac: macOS refuses an app the hands-free voice link (SCO, kIOReturnUnsupported
    // on Apple silicon), so the Calls page has no Sound or Bluetooth setup here and the sound stays on the
    // phone (answer, end, mute, hold and the keypad still work). mac/callaudio.js is kept, unused.
    send: (paths, batch) => !!(svc.fileSend && svc.fileSend.sendBatch(paths, 'send', batch)), // Files: into a folder on the phone
    shareSheet: (paths) => new (require('electron').ShareMenu)({ filePaths: paths }).popup(win && !win.isDestroyed() ? { browserWindow: win } : {}), // Photos › Share
    savePhotoAs: require('./photo-save-as.js').action(svc.drop, () => win, t),
    choose: () => dialog.showOpenDialog(win && !win.isDestroyed() ? win : undefined, { properties: ['openFile', 'openDirectory', 'multiSelections'] })
      .then((r) => (r.canceled ? [] : r.filePaths)),
    mediaAlert: require('./photoalert.js').photoAlerts({ Notification, t, open: goTab }), // Photos › Notify about new photos and videos
    tether: { adb: svc && svc.phone.bridge.adb, cableSerial: (id) => svc && svc.wired && svc.wired.cableSerial(id) }, // Internet over USB (shared/tether.js)
    phoneNet: { sysProxy: null, stateFile: path.join(app.getPath('userData'), 'phonenet-proxy.json') }, // the phone's internet here (shared/phonenet.js, #361)
    // Photo backup (Photos › settings, off): loaded only while it's on (shared/photo-backup.js).
    backup: {
      file: path.join(app.getPath('userData'), 'photo-backup.json'), pictures: app.getPath('pictures'), receiver: () => svc.drop,
      trash: (p) => require('electron').shell.trashItem(p), reveal: (d) => require('electron').shell.openPath(d),
      chooseFolder: () => require('electron').dialog.showOpenDialog(win && !win.isDestroyed() ? win : undefined, { properties: ['openDirectory', 'createDirectory'] }).then((r) => (r.canceled ? '' : r.filePaths[0])),
    },
    share: { // shared folders with the phone (shared/foldershare.js)
      mounter: require('./phonedrive').mounter, adb: svc && svc.phone.bridge.adb, serialOf: (id) => svc && svc.wired && svc.wired.serialOf(id),
      chooseFolder: () => dialog.showOpenDialog(win && !win.isDestroyed() ? win : undefined, { properties: ['openDirectory', 'createDirectory'] }).then((r) => (r.canceled ? '' : r.filePaths[0])),
      defaultFolder: path.join(require('os').homedir(), 'AlexfoxtmTwinDesk'),
      tls: () => server && server.tls, // served with the session's certificate, which the phone pinned
      wifi: (on) => (!svc.net ? Promise.resolve(false) : on ? svc.net.need('folder') : Promise.resolve(svc.net.release('folder'))), // through Bluetooth
    },
  });
  phoneHub = hub;
  require('../shared/asked-send.js').wireAsked(hub, svc.drop); // Photos/Files › Save comes back as one Send (#239)
  hub.on('change', () => {
    if ((!settings.hub.messages || !['ok', 'partial'].includes(hub.state?.messages?.perm)) && svc?.notifs) {
      svc.notifs.clearOtpSource('sms');
    }
    svc.drop.checkPhotoSave();
  });
  hub.on('smsNew', (ev) => svc && svc.notifs && svc.notifs.onSmsNew(ev, hub));
  hub.on('started', () => svc && svc.notifs && svc.notifs.clearOtpSource('sms'));
  hub.on('stopped', () => svc && svc.notifs && svc.notifs.clearOtpSource('sms'));
  hub.on('change', pushState);
  hub.on('data', (m) => win && !win.isDestroyed() && win.webContents.send('hub', m));
  const popup = () => {
    if (!callwin && !hub.call) return;
    callwin = callwin || require('../shared/callwin.js');
    callwin.update(hub, { corner: 'top', open: goTab, getLanguage: () => i18n.locale });
  };
  hub.on('call', popup);
  // Calls › Pause what plays here: in Direct mode CallMedia answers a call (it resumes only what it
  // paused, checked against Now Playing), so CallPause here only holds the pause a notification's
  // sound needs. A sound pauses only while Calls › Pause is on, the same switch as a call's pause.
  // While a call is ringing or under way it neither takes that pause nor plays over the call's own:
  // the sound's end releases only the pause the sound took.
  const callHolds = () => settings.hub.calls && settings.hub.callPause === true && !!(hub.call && (hub.call.state === 'ringing' || hub.call.state === 'offhook'));
  const callPause = new (require('../shared/callpause.js').CallPause)({ media: () => svc.pcNow && svc.pcNow.media, on: () => settings.hub.callPause === true, soundOn: () => settings.hub.callPause === true, blocked: callHolds });
  if (svc.notifs) svc.notifs.on('sound', () => callPause.onNotifSound());
  if (svc.notifs) svc.notifs.on('sound-shown', (id) => callPause.onNotifShown(id));
  if (svc.notifs) svc.notifs.on('sound-gone', (id) => callPause.onNotifGone(id));
  const callMedia = new (require('../shared/callmedia.js').CallMedia)(hub);
  app.on('before-quit', () => callMedia.reset());
  hub.on('change', popup);
  if (peer.current && P.isPhoneOs(peer.current.os)) hub.started();
  return hub;
}

// The window on one page (the call window's name opens Calls).
// TwinDesk Web (shared/web/webwire.js): this Mac as a page for iPhones, iPads and any browser, its own
// server beside the TwinDesk session. Each web device has its own pages in the sidebar.
function setupWeb() {
  const { ipcMain, screen, shell } = require('electron');
  const { SMB_USER, SMB_SHARE } = require('./smb');
  const { startWeb } = require('../shared/web/webwire.js');
  const { Input } = require('./input');
  const { PhoneRemote } = require('../shared/phone-remote.js');
  const { DevLocal } = require('../shared/devlocal.js');
  const apple = (c) => !!c && ['ios', 'ipados', 'mac'].includes(c.os);
  web = startWeb({
    dir: app.getPath('userData'), root: path.join(__dirname, '..'), t,
    settings: () => settings, save: () => store.saveSettings(settings), pushState,
    self: () => ({ id: id.macId, name: id.macName, os: 'mac', version: app.getVersion() }),
    receivedDir: () => settings.files.folder || app.getPath('downloads'),
    reserveWrite: require('./drop.js').reserveFileWrite,
    say: (title, body, onClick) => {
      if (!Notification.isSupported()) return;
      try {
        const n = new Notification({ title, body });
        if (onClick) n.on('click', onClick);
        n.show();
      } catch {}
    },
    reveal: (p) => shell.showItemInFolder(p),
    open: (p) => shell.openPath(p),
    // Audio › Capture engine: the helper's (ScreenCaptureKit, before the volume: it can mute this Mac)
    // or Chromium's (macOS 14.2+, after the volume: no mute; switched on at launch).
    capture: {
      audio: () => (require('./audiohub.js').loopback() ? 'loopback' : 'helper'),
      hub: svc.hub, worklet: path.join(__dirname, 'pcm-worklet.js'),
      engines: {
        list: () => [
          { id: 'helper', label: t('TwinDesk Helper'), hint: t('Captures with ScreenCaptureKit before the volume control, so this Mac can be muted while its sound plays elsewhere.'), mute: true },
          ...(require('./audiohub.js').loopbackAvailable() ? [{ id: 'system', label: t('macOS'), hint: t('Chromium’s built-in capture. This Mac can’t be muted while sending, and its own playback of other devices is left out.'), mute: false }] : []),
        ],
        get: () => (settings.audio.engine === 'system' ? 'system' : 'helper'),
        set: (v) => { settings.audio.engine = v === 'system' ? 'system' : 'helper'; store.saveSettings(settings); },
        mute: () => !!settings.audio.muteLocal,
        setMute: (v) => { settings.audio.muteLocal = !!v; store.saveSettings(settings); svc.hub.applyMute(); },
        restart: () => (settings.audio.engine === 'system' ? 'system' : 'helper') !== require('./audiohub.js').engineAtStart(),
      },
    },
    // Extend: the virtual display, in the web device's shape, while this Mac's screen isn't shared
    // with the other computer (that one is the session's then).
    extend: {
      can: () => !settings.sharing.on && !!svc.helper.running,
      async display(dev) {
        svc.displays.setOverride(dev && dev.w > 0 && dev.h > 0 ? { width: dev.w, height: dev.h } : null);
        await svc.displays.hold('web', true);
        const vid = svc.displays.virtualId;
        return (vid !== null && screen.getAllDisplays().find((d) => d.id === vid)) || null;
      },
      release() {
        svc.displays.hold('web', false);
        if (!settings.sharing.on) svc.displays.setOverride(null);
      },
    },
    input: (bus, target) => new Input(bus, svc.helper, { target: () => target() }, {
      enabled: () => settings.web.control !== false,
      swapKeys: () => !apple(bus.current) && settings.keys.swapCtrlCmd !== false, // an iPhone's keyboard has ⌘ already
    }),
    deck: svc.deck ? (bus) => svc.deck.web(bus) : null, // the Deck module off: TwinDesk Web shows none
    remote: (bus, getSettings) => new PhoneRemote({ server: bus, helper: svc.helper, getSettings, atHome: () => svc.kvm.mode === 'home', onChange: pushState,
      padNote: 'Real gamepad isn’t on the Mac: the gamepad’s buttons work as keys' }),
    notifs: svc.notifs,
    devLocal: (svc.devctl && svc.devctl.local) || new DevLocal(),
    smbInfo: () => {
      const c = settings.smb;
      const pw = c.sharing ? svc.smb.password() : '';
      if (!pw) return { on: false };
      const host = web ? web.hub.host : `${require('os').hostname()}`;
      return { on: true, host, share: SMB_SHARE, user: SMB_USER, password: pw, path: c.folder || path.join(require('os').homedir(), 'AlexfoxtmTwinDesk'), url: `smb://${host}/${SMB_SHARE}` };
    },
    key: (code) => {
      svc.helper.send('inject', { ev: { t: P.T.K_KEY_DOWN, code } });
      svc.helper.send('inject', { ev: { t: P.T.K_KEY_UP, code } });
    },
    vcam: () => svc.loadVcam(),
    fileClip: svc.fileClip,
    share: {
      view: () => {
        const v = svc.smb.view;
        return { on: !!settings.smb.sharing, busy: v.shareBusy ? 'setup' : '', error: v.shareError || '', folder: settings.smb.folder || v.defaultFolder, name: SMB_SHARE, user: SMB_USER };
      },
      set: (on) => (on ? svc.smb.startSharing() : svc.smb.stopSharing()),
      async choose(folder) {
        if (settings.smb.sharing) await svc.smb.stopSharing();
        settings.smb.folder = folder;
        store.saveSettings(settings);
        svc.smb.startSharing(folder);
      },
    },
  });
  // The shared folder's sign-in changed (AirPlay & SMB): the pages that show it hear.
  svc.smb.on('change', () => web.hub.running && web.hub._all(web.hub._mount()));
  for (const [name, fn] of Object.entries(web.actions)) ipcMain.on(name, (_e, arg) => fn(arg));
  app.on('before-quit', () => web.shutdown());
}

function goTab(tab) {
  if (TABS.includes(tab)) settings.ui.tab = tab; // a window made now opens there
  // A hidden window already has its page. Move before it is shown, so the previous one does not flash back.
  // One send: the second used to repeat it after show.
  const hidden = !!(win && !win.isDestroyed() && !win.isVisible());
  if (hidden) win.webContents.send('go', tab);
  showWindow();
  if (!hidden && win && !win.isDestroyed()) win.webContents.send('go', tab);
}

app.on('second-instance', showWindow);
app.on('activate', () => {
  if (quitting) return;
  // With only Settings on screen, a Dock click stays there: a hidden or minimized main window stays so.
  if (typeof settingsWin !== 'undefined' && settingsWin && settingsWin.isVisible() && !settingsWin.isMinimized()
    && !(win && !win.isDestroyed() && win.isVisible() && !(typeof win.isMinimized === 'function' && win.isMinimized()))) {
    settingsWin.focus();
    app.focus({ steal: true });
  } else showWindow();
});
// Command-comma opens Settings (#238) from any window, before a menu exists or when the focused
// window's menu has no Settings item (the Multi-device app builds none yet).
app.on('web-contents-created', (_e, contents) => {
  contents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown' || !input.meta || input.control || input.alt || input.key !== ',') return;
    event.preventDefault();
    openSettingsWindow();
  });
});
app.on('window-all-closed', () => {}); // keep running in the menu bar
app.on('will-quit', () => {
  svc?.iosSign?.close();
  globalShortcut.unregisterAll();
});
// A quit that doesn't finish (a window that cancels its close, something before-quit waits on): the
// restart's relauncher waited for hours with the old copy's ports closed (#429). It exits.
const FORCE_QUIT_MS = 15000;
let forceQuit = null;
// Its own listener, first: the clock starts at the first Quit. The Focus release below holds a quit
// for at most FOCUS_QUIT_TIMEOUT_MS (6 s), well inside this.
app.on('before-quit', () => {
  if (forceQuit) return;
  forceQuit = setTimeout(() => { console.log(`[app] still running ${FORCE_QUIT_MS / 1000} s after quitting: exiting`); app.exit(0); }, FORCE_QUIT_MS);
  forceQuit.unref();
});
let focusReleasePending = false;
let focusReleased = false;
let focusReleaseTimer;
const FOCUS_QUIT_TIMEOUT_MS = 6000; // give the off shortcut and its probe a chance before Quit

function finishFocusRelease() {
  clearTimeout(focusReleaseTimer);
  focusReleased = true;
  focusReleasePending = false;
}
app.on('before-quit', (event) => {
  if (!focusReleasePending && !focusReleased) photoBackup?.close();
  if (focusReleased || (!focusReleasePending && !svc?.silence)) return;
  if (focusReleasePending) {
    finishFocusRelease(); // another Quit goes ahead now
    return;
  }
  event.preventDefault();
  focusReleasePending = true;
  proximityLock?.shutdown();
  svc.batteryAlerts?.reset();
  svc.disconnectAlerts?.reset();
  // The shortcut must finish before its dependencies close.
  const resumeQuit = () => {
    if (!focusReleasePending) return;
    finishFocusRelease();
    app.quit();
  };
  focusReleaseTimer = setTimeout(resumeQuit, FOCUS_QUIT_TIMEOUT_MS);
  Promise.resolve().then(() => {
    svc.silence.stop();
    return svc.silence.mac.close();
  }).then(resumeQuit, resumeQuit);
});

app.on('before-quit', () => {
  if (focusReleasePending) return;
  if (svc && svc.mic) svc.mic.shutdown();
  if (svc && svc.batteryAlerts) svc.batteryAlerts.reset();
  if (svc && svc.disconnectAlerts) svc.disconnectAlerts.reset();
  if (svc && svc.rzShelf) svc.rzShelf.shutdown();
  fileShelf?.shutdown();
  if (svc && svc.rz) svc.rz.shutdown();
  proximityLock?.shutdown();
  quitting = true;
  if (svc && svc.phoneViews) svc.phoneViews.shutdown();
  if (svc && svc.phoneDrive) svc.phoneDrive.shutdown();
  if (phoneHub && phoneHub.audio) phoneHub.audio.stop(); // the phone's calls go back to it
  if (phoneHub && phoneHub.share) phoneHub.share.stop();
  if (phoneHub && phoneHub.phoneNet) phoneHub.phoneNet.close(); // this computer's proxy as it was (shared/phonenet.js)
  if (callwin) callwin.close();
  if (svc && svc.wired) svc.wired.stop();
  if (svc) svc.shutdown(); // KVM home first, so the helper releases input
  if (discovery) discovery.stop();
  if (link) link.stop();
  if (server) server.close();
});

// Your own relay (General › Your own relay, shared/relay.js): started, changed or stopped with its setting.
function applyRelay() {
  if (!server || !state.fp) return;
  require('../shared/relay.js').apply({ server, fp: state.fp, relay: settings.net && settings.net.relay, onState: () => pushState() });
}
