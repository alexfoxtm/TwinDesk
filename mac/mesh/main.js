// TwinDesk — Copyright (C) 2026 inukaasith, Erdoğan Yeşil. GPL-3.0, see LICENSE.
// Main process with Multi-device on (docs/multi-device.md): ../main.js starts this file instead of its
// own code when multi.json says so. Lifecycle, windows, tray, IPC, and the state pushed to the control
// window, as ../main.js, over the mesh (hub.js) instead of one peer. When a fix in ../main.js applies
// here too, make it in both.
//
// State object sent to the control window ('state' channel) on every change:
// {
//   macName, macId, fp,                       // this Mac's identity (fp = cert SHA-256 hex)
//   addresses: ['192.168.1.5', ...],           // this Mac's IPv4 addresses (the server listens on P.PORT)
//   discovery: { on, error, localNetwork },      // discovery.js status
//   found: [{ id, name, os, address, port, invited }],   // other TwinDesk computers nearby
//   guest: { status: {state, message}, pairing: null|{phase, name, address, code, error}, hosts: [...] },  // links.js
//   peers: [{id, name, os, state, rtt, role, selected, connected, direct}],   // hub.js: every device of the mesh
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

const { lanType } = require('../../shared/lantype.js'); // Wi-Fi or Ethernet for Overview (#140)
const FolderMenu = require('../../shared/foldermenu.js'); // the file manager's Share this folder
const path = require('path');
const { app, ipcMain, BrowserWindow, Tray, Menu, nativeImage, nativeTheme, systemPreferences, Notification, dialog, globalShortcut, shell, screen } = require('electron');
const windowBounds = require('../window-bounds.js'); // where the main window was, across opens (#236)

// ../main.js has set the command-line switches (WebRTC, autoplay) and the user data folder before handing over.
if (!app.requestSingleInstanceLock()) {
  app.quit();
  process.exit(0);
}

const P = require('../../shared/protocol.js');
const CL = require('../../shared/cursorlock.js');
const trayMenu = require('../../shared/traymenu.js');
const appMenu = require('../app-menu.js'); // the Mac's menu bar (Menu.setApplicationMenu)
const contextMenu = require('../context-menu.js'); // right-click in a text field
const I18n = require('../../shared/i18n.js');
const Look = require('../../shared/look.js');
const { RttSend } = require('../rtt-send.js'); // the ping time alone: not a whole-state push
let pcNowRef = null; // what plays here (shared/pcnow.js), for Calls › Pause what plays here
let i18n = I18n.create('en');
const t = (...args) => i18n.t(...args);
let qrPair = null; // Connection's phone pairing QR code: {nonce, until}
let adbQr = null; // wireless debugging's pairing QR code while shown (shared/adbqr.js)
const qrKnows = (nonce) => !!qrPair && typeof nonce === 'string' && nonce === qrPair.nonce && Date.now() < qrPair.until;
const store = require('./store');
const identity = require('../identity');
const { Discovery, interfaces } = require('../discovery');
const { LinkManager } = require('./links');
const { Hub } = require('./hub');
const { AutoJoin } = require('./autojoin');
const { Peer } = require('./peer');
const { Server } = require('./server');
const { Pairing } = require('./pairing');
const { Mesh } = require('../../shared/mesh.js');
const LayoutSync = require('./layout-sync'); // the mesh's shared layout (docs/mesh.md)
const { staleSocket } = require('./live-socket'); // a bus message from a replaced socket changes nothing
const { startServices } = require('./services');
const { meshSession } = require('../../shared/connection-doctor-session.js');
const { setupIpc, TABS } = require('./ipc');
const { installProximityLock } = require('../proximity-lock');
const { isAuthenticatedPhone } = require('../../shared/proximity-lock.js');
const login = require('../login');
const { Hud } = require('../hud');
const { FEATURES: PAIR_FEATURES, VALUES: PAIR_VALUES } = require('../pairsync');
const { Phone } = require('../phone');
const { PhoneBridge } = require('./phone-bridge');
const { PhoneSet, PhoneDir } = require('./phones');
const { Adb } = require('../adb');
const { Wired } = require('./wired');
const { PhoneViews } = require('../phoneview');
const { PhoneDrive } = require('../phonedrive');
const { Updates, installedVersion } = require('../../shared/updates.js');
const { BleHost, BleLook } = require('../../shared/blepipe.js');
const { wifiQuiet } = require('../../shared/blepolicy.js');
const { NetLink } = require('../../shared/netlink.js');
const { aboutInfo, forkBuild } = require('../../shared/about.js');
const { PeerLogs } = require('../../shared/peerlogs.js');
const { MeshShadow } = require('../../shared/mesh-shadow.js');
const { startDebug } = require('../../shared/debug-start.js');

let win = null;
const controlWatch = require('../win-watch').createWatch();
const wakePace = require('../wake-pace');
let onWatchEdge = () => {};
let armPermissions = () => {};
let refreshBlePace = () => {};
let dropRoom = null;
let sharedFolderSettings = null;
let tray = null;
let trayKey = '';
let appMenuKey = '';
let lockKey = null; // the cursor lock key at home (shared/cursorlock.js)
let jumpKeys = null; // jump shortcuts at home (shared/jumpkeys.js)
let rzKey = null; // the ReZume shortcut at home: a second GlobalJumps, for Send to
let hud = null;
let modulesAtStart = []; // General › Modules: the ones off at start aren't loaded
let quitting = false;
let startHidden = process.argv.includes('--hidden');
// server: this Mac's server (many clients); links: the hosts we dial; hub: the mesh (hub.js);
// peer: the SELECTED device for the one-to-one features; phonePeer: the phone, wherever it is selected.
let autoJoin, settings, id, server, pairing, discovery, links, hub, mesh, layoutSync, peer, phonePeer, svc, actions, pairSync, updates;
let proximityLock = null;
let web = null; // TwinDesk Web (shared/web/webwire.js), beside the mesh as in the one-to-one app
let dbg = null; // Debug (shared/debug-start.js): this computer's tools and the mesh's
let localApi = null; // General › Local API (shared/localapi.js), with Debug's calls
let meshLayoutApi = null; // GET/POST /v1/layout (shared/mesh-layout-api.js)
let layoutWatch = null; // multi.json hot-reload (shared/multi-layout-watch.js)
let taskAlerts = null; // Local API › task alerts (shared/task-alerts.js); its server attaches when it is up
function applyLocalApi() {
  if (!localApi) return;
  if (!settings.app.localApi && taskAlerts) taskAlerts.clear(); // no watch outlives the API
  localApi.apply(!!settings.app.localApi).catch((e) => console.error('[api] ' + e.message)).then(() => pushState());
}
let folders = null; // File Sharing › Shared folders and the Share folder sheet (shared/folders-host.js)
let phoneHub = null; // Calls, Messages and Photos (loadHub); svc.hub is not used: the mesh's hub is `hub`
let consent = null; // each device's own two-way switches (shared/consent.js)
let termNames = null; // Terminal nicknames, the mesh's (shared/term-names.js)
let edges = null; // the whole mesh's (shared/mesh-edges.js): the matrix
let meshView = null; // the mesh's computers for a phone, read only (shared/mesh-view.js)
let padShare = null; // controller sharing (shared/pad-share.js)
let mgr = null; // mesh managers (shared/mesh-mgr.js)
let unlocker = null; // Biometric unlock from this Mac (shared/unlock-client.js)
let localsend = null; // files with LocalSend-compatible apps (mac/localsend.js), off until turned on in Files
let googleMessages = null;
let fileShelf = null;
let devctl = null; // Overview's controls of the selected device (shared/devctl.js)
let chats = null; // Messages' chat apps from a phone, kept per phone (shared/chats.js)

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
  peers: [], // every device of the mesh (hub.peers()): name, os, state, selected, direct links
  layout: null, // the shared layout (layout-sync.js): { rev, by, cells, grid } for the Cursor tab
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
// before the services exist, so it waits in `linkQueue`. The fork does not register macshare://.
let linkQueue = [];
function handleLink(url) {
  if (!svc) return linkQueue.push(url);
  if (/^alexfoxtm-twindesk:\/\/send(?=[/?#]|$)/.test(String(url))) return handleSendLink(String(url));
  const m = /^alexfoxtm-twindesk:\/\/pc-app\/(.+)$/.exec(String(url));
  if (!m) return;
  let id;
  try { id = decodeURIComponent(m[1]).slice(0, 1024); } catch { return; } // a malformed link: nothing to open
  if (id.startsWith('phone:')) return openPhoneApp(id.slice(6));
  if (!settings.papps.on) {
    const on = () => actions.setPcApps({ on: true });
    if (pairSync) pairSync.byApp(on); // no person's switch: with nothing connected it is no device's
    else on();
  }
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
  if (pushQueued) return;
  pushQueued = true;
  setImmediate(() => {
    pushQueued = false;
    applyShelfWatch(); // nothing while File Shelf's Shake to open is off
    // A throw here must not leave the window on the old state (it froze once): log it and go on.
    try {
      hub?.filesRelay?.refresh();
      try { svc?.android?.refresh(); } catch (e) { console.log(`[relay] ${e.message}`); } // the Android phones we serve to the mesh, when that changed (its failure never holds the state back)
      publishState();
    } catch (e) {
      console.error('[main] state push failed:', (e && e.stack) || e);
    }
  });
}

// Only the synchronous map and matrix views share this push's roster. Layout
// edits and pointer crossings outside that read must always see live peers.
let viewPeers = null;
function viewPeer(pid) {
  return viewPeers ? viewPeers.get(pid) : hub.peers().find((p) => p.id === pid);
}

let snapshotPending = false;
function publishState() {
  // The tray and connected devices stay live even with both windows off screen.
  state.drop = dropRoom?.state() || null; // also refreshes Drop routing policy
  if (discovery) state.found = discovery.list();
  const c = peer && peer.current;
  state.client = c ? { id: c.deviceId, name: c.name, os: c.os, role: c.role, address: c.address, rttMs: c.rttMs, transport: c.transport || 'ip', embedded: !!c.embeddedPeer && peer.outbound?.(c) === c.ws } : null;
  const kvm = svc && svc.kvm;
  if (kvm) {
    const connected = kvm.hub.bus.connectedIds().length > 0;
    if (jumpKeys) jumpKeys.sync(connected ? settings.kvm.jumps : null);
    if (lockKey) lockKey.sync(connected ? settings.keys.lockKeys : '');
    svc.fileClip.syncConnected(connected);
  }
  // The ReZume shortcut: only while ReZume is on and its device is connected (the tray's Send to).
  if (rzKey && svc && svc.rzSolo) rzKey.sync(settings.rezume.on && svc.rzSolo.id() && settings.rezume.key ? { rezume: settings.rezume.key } : null);
  if (pairSync) pairSync.check();
  if (edges) edges.tick(); // the matrix: ours to every device when it changed
  if (meshView) meshView.tick(); // a laptop's battery, for the phones' list of the mesh
  if (mgr) mgr.tick(); // mesh managers: what this Mac can do and granted
  if (svc) svc.stream.syncScopedScreens();
  sendScreenState();
  if (web?.hub.screen.video) web.hub.refreshScreen();
  updateTray();

  const watching = controlWatch.watching(win);
  controlWatch.mark(win);
  const settingsOpen = settingsWin && settingsWin.isOpen();
  snapshotPending = true;
  if (!watching && !settingsOpen) {
    // Their views normally sync the helper owner and each phone's message subscription.
    if (googleMessages?.sync()) state.googleMessages = null;
    chats?.sync();
    return;
  }
  buildWindowState();
  if (watching) win.webContents.send('state', state);
  if (settingsOpen) settingsWin.send('state', state);
}

function buildWindowState() {
    if (sharedFolderSettings) Object.assign(state, sharedFolderSettings.snapshot());
    // The address the other computer can reach, first (the UI shows only this one):
    // on the peer's network, then real adapters (en*), the default route, VPN tunnels and bridges last.
    const peerNet = String((peer && peer.current && peer.current.address) || '').replace(/^::ffff:/, '').split('.').slice(0, 3).join('.');
    const rank = (i) => (peerNet && i.address.startsWith(`${peerNet}.`) ? 0 : /^en\d/.test(i.name) ? 1
      : /^(utun|bridge|vmnet|vnic|llw|awdl)/.test(i.name) ? 4 : i.name === defaultIf ? 2 : 3);
    state.addresses = interfaces().sort((a, b) => rank(a) - rank(b)).map((i) => i.address);
    state.pairing = pairing ? pairing.pendingView() : null;
    state.paired = pairing ? pairing.list() : [];
    if (discovery) state.discovery = { ...discovery.status };
    if (links) state.guest = links.view();
    state.peers = hub ? hub.peers() : [];
    // The phones whose screen comes through another computer of the mesh (the sidebar opens it): iPhones on a USB cable, Android phones connected there.
    state.iosScreens = [...(svc && svc.ios ? svc.ios.screens().map((pid) => ({ id: pid, name: (mesh.known().find((x) => x.id === pid) || {}).name || 'iPhone', os: 'ios' })) : []), ...(svc && svc.android ? svc.android.screens() : [])];
    viewPeers = new Map(state.peers.map((p) => [p.id, p]));
    try {
      state.layout = layoutSync ? layoutSync.state() : null;
      state.matrix = edges ? edges.view() : null;
    } finally {
      viewPeers = null;
    }
    state.doctorRoute = meshSession(hub)?.route;
    state.doctorEpoch = hub?.selected?.outboundEpoch || 0; // the connection generation: a replaced socket moves it
    const { helper, displays, stream, clipboard: clip, kvm } = svc || {};
    state.helper.running = !!(helper && helper.running);
    if (displays) {
      const target = displays.target();
      state.sharing = {
        on: !!settings.sharing.on,
        audio: !!settings.sharing.audio,
        pace: settings.sharing.pace || 'fast',
        fps: settings.sharing.fps || 0, // Frame rate (stream.js)
        displayId: settings.sharing.displayId,
        bitrateMbps: settings.bitrateMbps,
        streamMaxHeight: settings.streamMaxHeight,
        displays: displays.list(),
        targetId: target ? target.id : null,
        virtual: { ...settings.virtual, active: displays.virtualId !== null, error: displays.virtualError },
        virtuals: displays.extrasView ? displays.extrasView() : [], // Add virtual display (displays.js)
        virtualsMax: require('../displays.js').MAX_EXTRA,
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
    state.ui = settings.ui;
    state.look = Look.view(settings.ui, systemPreferences); // General › Appearance
    state.mesh = settings.mesh;
    state.pads = padShare ? padShare.view() : null; // Camera & Controller › Controller
    state.mgr = mgr ? mgr.view() : null; // Multi-device › Mesh managers and the Mesh manager page (shared/mesh-mgr.js)
    state.unlocker = unlocker ? unlocker.state() : null; // Unlock other computers (shared/unlock-client.js)
    state.debug = dbg ? dbg.view() : null; // Debug tab (shared/debug-start.js)
    state.localApi = localApi ? localApi.view() : null; // General › Local API
    state.app = settings.app;
    if (kvm) state.input = kvm.view;
    // The device the pointer is with, for the Overview's sentence (not the selected one; docs/mesh-graph.md).
    if (kvm && state.input) { const ps = kvm.partner ? hub.sessions.get(kvm.partner) : null; state.input = { ...state.input, partnerName: ps ? ps.displayName() : '' }; }
    if (kvm && lockKey) state.input.lockError = lockKey.error;
    if (svc) state.terminal = { ...settings.terminal, ...svc.terminal.view, toPc: svc.sshClient.view };
    if (svc && hub) state.termMesh = require('../../shared/term-mesh.js').termMeshView({ // the Terminal page's computers (shared/ui-term-mesh.js)
      selfId: state.macId, selfName: state.macName, consent, pairSync, names: termNames,
      devices: () => state.peers,
      unit: (pid) => { const u = svc.sshClient.byId.get(pid); return u ? { ready: !!u.status.ready, why: u.status.why || '' } : null; },
    });
    if (svc) state.files = { ...settings.files, ...svc.drop.view, ...svc.fileSend.view, clip: svc.fileClip.view };
    if (svc) state.notifs = { ...settings.notifs, ...svc.notifs.view };
    state.phoneMedia = svc && svc.nowPlaying ? svc.nowPlaying.view : null; // the active phone's (shared/perphone.js)
    state.history = svc && svc.history ? svc.history.view() : null; // Keep history (shared/histkeeper.js)
    state.iosSign = svc && svc.iosSign ? svc.iosSign.view : null; // TwinDesk iPhone
    if (settings) state.modules = require('../../shared/modules.js').view(settings.modules, modulesAtStart); // General › Modules
    state.deck = svc && svc.deck ? svc.deck.view() : null; // the Deck page: shown while a device has a Deck
    state.remote = svc && svc.remotes && svc.remotes.view ? svc.remotes.view // Remote tab: the active phone's
      : svc ? { allow: false, why: '', opened: false, using: false, pad: { on: false, supported: false, live: false, busy: '', message: '', name: '' } } : null;
    state.camera = svc && svc.camShare ? { ...svc.camShare.state, on: settings.camera.on !== false } : svc ? { on: false } : null; // Camera tab
    state.vcam = svc && svc.vcam ? svc.vcam.view() : svc ? { checked: true, supported: true, on: false } : null;
    // ReZume tab; mesh: why it isn't here (only with one phone, shared/rezume-solo.js)
    state.rezume = svc ? { ...(svc.rz ? svc.rz.view : { ...settings.rezume, connected: false }), mesh: svc.rzSolo ? svc.rzSolo.blocked() : '', meshWith: svc.rzSolo ? svc.rzSolo.view() : null, keyError: rzKey ? rzKey.errors.rezume || '' : '' } : null;
    state.web = web ? web.view() : { cfg: { ...settings.web }, devices: [] }; // TwinDesk Web
    state.localsend = localsend ? localsend.view() : { cfg: { on: !!(settings.localsend && settings.localsend.on) }, peers: [], offers: [], transfers: [] }; // Files › LocalSend-compatible devices
    state.googleMessages = googleMessages?.view() || null;
    state.chats = chats ? chats.view(state.googleMessages?.state === 'connected') : null; // Messages' WhatsApp, Instagram… conversations
    state.chatsMessaging = !!(chats && chats.messaging());
    if (svc) {
      const { secret, ...smb } = settings.smb; // never send the share password to the window
      state.smb = { ...smb, ...svc.smb.view };
      state.apps = { ...settings.apps, ...svc.apps.view };
      state.receive = { ...settings.receive, ...svc.pcView.view };
      state.papps = { ...settings.papps, ...svc.pcApps.view };
    }
    if (svc) state.wake = svc.wake.view;
    const ctlView = devctl ? devctl.view : null;
    const onPhone = !!(state.client && (state.client.os === 'android' || state.client.os === 'ios'));
    if (svc && svc.phone) state.phone = { ...svc.phone.view, settings: settings.phone, ctl: onPhone ? ctlView : null, qs: onPhone && ctlView ? ctlView.qs || null : null, top: onPhone && ctlView ? ctlView.top || [] : [] };
    state.peerCtl = !onPhone ? ctlView : null; // a computer's controls on Overview
    if (svc && svc.net) {
      const c = peer && peer.current;
      const hs = c && settings.net.hotspots[c.deviceId];
      state.net = { ...svc.net.view, ble: settings.net.ble !== false, blePc: settings.net.blePc === true, bleWifiOff: settings.net.bleWifiOff !== false, bleOff, radio: svc.ble.state, hotspotSsid: hs ? hs.ssid : '', hotspotSaved: !!(hs && hs.pass), lan: lanType(c && c.address), tailscale: settings.net.tailscale !== false, tailnet: require('../../shared/tailnet.js').mine(), bleInput: settings.net.bleInput === true };
    }
    // General › Advanced › Engines in use (shared/engines.js): the selected device's session.
    const sel = hub && hub.facade.session;
    state.engines = peer && sel && sel.connected ? require('../../shared/engines.js').snapshot({
      current: peer.current, il: sel.il, lane: sel.lane(), fx: peer.fx, fx2: hub.sessions.fxShared.fx2 ? hub.sessions.fxShared.fx2.fx2 : null, net: svc && svc.net ? svc.net.view : null,
      lan: state.net ? state.net.lan : '', screen: stream && stream.active ? stream.view : null,
    }) : null;
    // Calls, Messages and Photos: the settings alone until the hub is loaded (setupHub).
    state.hub = phoneHub ? phoneHub.view : { ...settings.hub, connected: false };
    if (svc && svc.phoneDrive) state.mount = { ...svc.phoneDrive.view, on: !!settings.mount.on };
    if (svc) state.drive = svc.drive ? svc.drive.view() : { on: false, folder: settings.drive.folder || require('path').join(require('os').homedir(), 'TwinDesk Drive'), custom: !!settings.drive.folder };
    state.folders = folders ? folders.view() : null; // File Sharing › Shared folders, and the Share folder sheet
    if (updates) state.updates = updates.view;
    snapshotPending = false;
}

// The ping time changes every second while connected: it goes alone, without rebuilding
// and cloning the state or re-rendering the page (mac/rtt-send.js).
const rttSend = new RttSend((m) => win.webContents.send('rtt', m));
function pushRtt(ctx) {
  if (!controlWatch.watching(win)) return rttSend.reset();
  const id = (ctx && ctx.deviceId) || (peer && peer.current && peer.current.deviceId) || '';
  const rtt = ctx && ctx.rttMs != null ? ctx.rttMs : peer && peer.current ? peer.current.rttMs : null;
  const ph = svc && svc.phone && svc.phone.view.connected;
  const lane = hub && hub.facade.session ? hub.facade.session.lane() : null;
  rttSend.push(rtt, ph ? ph.rttMs : null, id, lane && typeof lane.rttMs === 'number' ? Math.round(lane.rttMs) : null);
}

// Tell the viewer what we share, so it can show Start / Extend / Mirror itself
// (screen.state); only when something changed or the peer is new.
let screenStateKey = '';
let screenStateSockets = new Map();
let sharingBy = ''; // the device whose screen.ctl started our sharing ('' = this Mac's own menu): screen.state's by

// To every connected device (each may watch this Mac's screen; the facade told the selected one only), once
// per device and change.
function sendScreenState() {
  const ids = svc && hub && hub.bus.connectedIds();
  if (svc && hub && !settings.sharing.on) sharingBy = '';
  // No recipients: forget the last delivery before enumerating any displays.
  if (!ids?.length) {
    screenStateKey = '';
    screenStateSockets.clear();
    return;
  }
  // by: who asked for it. Only that device's Monitor 2 opens by itself; the others' would watch too, and
  // the picture went to whichever answered (a Monitor 2 on every computer of the mesh opened).
  const msg = { t: P.T.SCREEN_STATE, on: !!settings.sharing.on, mode: displayMode(), remote: settings.sharing.remote !== false, modes: ['extend', 'mirror'], extendFill: true, by: sharingBy };
  // Displays & desktops (#264), per device: the read covers every display (it never opens Mission Control
  // nor changes a desktop, mac-helper Spaces.swift); each device's spaces and desktops are for the display
  // that device is shown. New viewers also get the targets they may assign to themselves.
  const Spaces = require('../../shared/mac-spaces.js');
  const viewedBy = new Map(ids.map((pid) => {
    const st = svc.stream && svc.stream.byId ? svc.stream.byId.get(pid) : null;
    return [pid, st && st.viewedDisplay ? st.viewedDisplay() : null];
  }));
  // Read only while a device is shown a display: nobody watching, no helper call. The read is fenced on the
  // first such device's view (a read that raced its picture moving is not published); each device's own
  // screen.desktops ask is fenced on its own view (DesktopRefresh).
  const fenceId = [...viewedBy.keys()].find((pid) => viewedBy.get(pid));
  if (svc.spaceLook && fenceId != null) svc.spaceLook.refresh({
    view: () => {
      const st = svc.stream && svc.stream.byId ? svc.stream.byId.get(fenceId) : null;
      return st && st.viewedDisplay ? st.viewedDisplay() : null;
    },
  });
  const look = svc.spaceLook ? svc.spaceLook.current() : null;
  const legacyOffer = Spaces.catalogOffer(svc.displays.list(), { mesh: true });
  const spaceHold = Spaces.spaceHold(look);
  const per = [];
  const sockets = new Map();
  for (const pid of ids) {
    const st = svc.stream && svc.stream.byId ? svc.stream.byId.get(pid) : null;
    const session = hub.sessions.get(pid);
    const ios = session?.peerOs === P.OS.IOS;
    const extra = ios && st?.choice?.extra;
    const picker = st?.viewerUsesDisplayPicker === true;
    if (st?.scopedScreen && !extra && !picker) continue;
    const viewed = viewedBy.get(pid);
    const input = ios || st?.choice?.extra ? !!st?.inputGrant : !!svc.input.enabled();
    const state = extra || st?.scopedScreen ? st.screenView(input) : st
      ? { ...msg, on: st._sharing() && st.choice?.mode !== 'none' }
      : msg;
    const offer = picker ? svc.stream.viewerOffer(st) : legacyOffer;
    const desktopControl = st?.choice?.extra ? svc.stream.hasScreenGrant(st) : input;
    const m = { ...state, spaces: Spaces.offerSpaces(look, viewed), input };
    if (picker) {
      Object.assign(m, { displayPicker: offer.offerDisplays, desktopControl,
        mode: !st.choice?.headlessMirror && st._target()?.virtual && (st.choice?.mode === 'virtual' || !svc.displays.fallbackOnly()) ? 'extend' : 'mirror',
        modes: state.on ? svc.stream.viewerModes(st, offer) : state.modes });
      if (st.choice?.mode === 'none') Object.assign(m, { on: false, modes: [], remote: false });
    }
    const desktops = Spaces.desktopCatalog(look, viewed, offer.named, offer);
    if (desktops) m.desktops = desktops;
    if (spaceHold) m.spaceHold = spaceHold;
    // Its Apps row: only to that viewer, only while it is still the selected owner on its live
    // socket with the live picture, grant, Deck surface and accepted policy.
    const unit = svc.phone && svc.phone.byId ? svc.phone.byId.get(pid) : null;
    if (unit && unit.deckApps) {
      unit.deckApps.sync();
      if (unit.deckApps.offered()) m.dockApps = 1;
    }
    per.push([pid, m]);
    sockets.set(pid, st?.peer?.current?.conn);
  }
  const key = JSON.stringify(per);
  if (key === screenStateKey && per.every(([pid]) => sockets.get(pid) === screenStateSockets.get(pid))) return;
  screenStateKey = key;
  screenStateSockets = sockets;
  for (const [pid, m] of per) hub.bus.send(pid, m);
}

function displayPick(m) {
  return !!m && Object.prototype.hasOwnProperty.call(m, 'displayId') && m.displayId != null && m.displayId !== '';
}

// The viewer on the other computer starts/stops our sharing or switches Extend/Mirror.
function onScreenCtl(m, from) {
  // The phone viewer's Close stops sharing even when the viewer may not start and switch it.
  if (m.share === false && m.close === true) return void (settings.sharing.on && actions.setSharing(false, 'remote'));
  if (settings.sharing.remote === false) return void (screenStateKey = '', pushState()); // re-send: remote false
  // One-to-one only. Ignore it here so the owner's per-device off or display, and every other
  // viewer's picture, stay as they are. Stop (share false) still runs below.
  if (m.share !== false && displayPick(m)) return;
  // Multi-device: Extend or Mirror asked from a viewer is that device's own: Extend gives it TwinDesk Extend,
  // Mirror the screen Mirror shows (Share screen's main card); the other devices keep what they get.
  const own = typeof from === 'string' && svc && svc.stream && svc.stream.byId && svc.stream.byId.has(from);
  const displays = svc && svc.displays && typeof svc.displays.list === 'function' ? svc.displays : null;
  // A plain Start while sharing is off follows Default: the selected iPad gets the global share.
  // Pinning a per-device target there would keep a retired slot instead of the physical display.
  if ((m.mode === 'extend' || m.mode === 'mirror') && own && displays && settings.sharing.on) {
    const main = displays.list().find((d) => d.primary && !d.virtual);
    const src = settings.virtual.enabled || settings.sharing.displayId == null ? (main && main.id) : settings.sharing.displayId;
    svc.stream.setTarget(from, m.mode === 'extend' ? { mode: 'virtual' } : src != null ? { mode: 'mirror', displayId: src } : { mode: 'default' });
  } else if (m.mode === 'extend' || m.mode === 'mirror') {
    if (displayMode() !== m.mode) actions.setDisplayMode(m.mode);
  }
  if (typeof m.share === 'boolean' && m.share !== !!settings.sharing.on) {
    if (m.share) sharingBy = typeof from === 'string' ? from : '';
    actions.setSharing(m.share, 'remote');
  }
}

// alexfoxtm-twindesk://send?p=<path>&p=… from the Share menu extension: Send files to the peer.
function handleSendLink(url) {
  let u;
  try { u = new URL(url); } catch { return; }
  const paths = u.searchParams.getAll('p').filter((x) => x.startsWith('/')).slice(0, 1000);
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
  state.permissions.screen = systemPreferences.getMediaAccessStatus('screen');
  state.permissions.camera = systemPreferences.getMediaAccessStatus('camera');
  state.permissions.microphone = systemPreferences.getMediaAccessStatus('microphone');
  state.permissions.accessibility = systemPreferences.isTrustedAccessibilityClient(false);
  if (svc && svc.helper.running) {
    svc.helper.request('permissions').then((r) => {
      state.permissions.inputMonitoring = typeof r.inputMonitoring === 'boolean' ? r.inputMonitoring : null;
      state.permissions.location = r.location;
      setupSeen();
      armPermissions();
      pushState();
    }, () => {});
  }
  armPermissions();
  pushState();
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

// General › Appearance changed: the theme; the window's vibrancy only for Simple (Glass paints its
// gradient over the whole window, the sidebar a frosted pane on it, so a blur under it would show nothing).
function applyLook() {
  Look.applyTheme(nativeTheme, settings.ui.theme);
  if (win && !win.isDestroyed()) win.setVibrancy(Look.style(settings.ui.style) === 'glass' ? null : 'sidebar');
}

ipcMain.on('control-visible', (event, visible) => {
  if (!win || win.isDestroyed() || event.sender !== win.webContents) return;
  noteControlVisible(visible === true);
});

function createWindow() {
  if (quitting) return;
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
    vibrancy: Look.style(settings.ui.style) === 'glass' ? undefined : 'sidebar', // Simple's (applyLook)
    visualEffectState: 'active',
    backgroundColor: '#00000000',
    webPreferences: {
      preload: path.join(__dirname, 'preload-control.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  // Saved once the person stops moving or resizing it, and on hide or close: the next open,
  // even after the idle five minutes destroy this window, comes back here.
  windowBounds.track(win, (bounds) => {
    settings.ui.window = bounds;
    store.saveSettings(settings);
  });
  win.webContents.on('console-message', (e) => {
    if (e.level === 'warning' || e.level === 'error') console.log(`[window] ${e.level}: ${e.message}`);
  });
  if (svc?.iosSign) require('../../shared/iossign-host.js').watchWindow(svc.iosSign, win);
  win.loadFile(path.join(__dirname, 'control.html'), { query: { language: i18n.locale, look: Look.style(settings.ui.style), off: modulesAtStart.join(',') } });
  win.once('ready-to-show', () => {
    if (startHidden) startHidden = false; // started at login: stay in the menu bar
    else showWindow();
  });
  // In the Dock and ⌘-Tab only while the window is open; menu bar only otherwise.
  win.on('show', () => { dockIcon(); noteControlVisible(null); });
  win.on('hide', () => { dockIcon(); controlWatch.unsee(); onWatchEdge(); });
  win.on('minimize', () => { controlWatch.unsee(); onWatchEdge(); });
  win.on('restore', () => noteControlVisible(null));
  win.on('closed', () => { controlWatch.reset(); onWatchEdge(); dockIcon(); });
  win.on('focus', () => { refreshPermissions(); noteControlVisible(true); });
  win.on('close', (e) => {
    if (!quitting) {
      e.preventDefault();
      win.hide();
    }
  });
}

function noteControlVisible(visible) {
  const was = controlWatch.watching(win);
  const edge = controlWatch.note(win, visible);
  if (edge) pushState();
  if (edge || was !== controlWatch.watching(win)) onWatchEdge();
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

function showWindow() {
  if (quitting) return;
  if (!win || win.isDestroyed()) createWindow();
  else {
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

// File Sharing › File Shelf › Shake to open (shared/shelf-watch.js): made only once it has been on.
let shelfWatcher = null;
function applyShelfWatch() {
  if (!svc || (!shelfWatcher && settings.files.shelf !== true)) return;
  shelfWatcher ||= require('../../shared/shelf-watch.js').shelfWatch({ helper: () => svc && svc.helper,
    on: () => settings.files.shelf === true && !modulesAtStart.includes('files'), open: (at) => showFileShelf({ view: 'shelf', at }) });
  shelfWatcher.apply();
}

// Menu bar: the app mark as a template icon; its menu by kind (shared/traymenu.js), only connecting
// while nothing is connected.
// Kept for the whole run, not just while its window is open: the edge mark follows Recent too.
function ensureFileShelf() {
  if (!svc || modulesAtStart.includes('files')) return null;
  fileShelf ||= new (require('../file-shelf').FileShelf)({ drop: svc.drop, t });
  // The receipt source is part of the shelf from its creation, so a completed LocalSend receipt
  // leaves the edge mark even before the window ever opens.
  require('../file-shelf-receipts').attachReceipts(fileShelf, () => (localsend && localsend.receipts) || []);
  return fileShelf;
}

function showFileShelf() {
  ensureFileShelf()?.show();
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

function applyAppMenu(model, foundIds) {
  const template = appMenu.build(model, {
    isPackaged: app.isPackaged,
    about: () => goTab('about'),
    settings: () => openSettingsWindow(),
    sendFiles: () => actions.chooseSendFiles(),
    help: () => shell.openExternal(appMenu.HELP_URL),
    reportIssue: () => shell.openExternal(appMenu.ISSUE_URL),
    openLogs: () => require('../../shared/applog.js').open(),
    send: sendMenu,
  });
  // A different nearby device can have the same label. JSON omits its click handler.
  const key = JSON.stringify([template, foundIds]);
  if (key === appMenuKey) return;
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
  appMenuKey = key;
}

// Settings (#238): its own window, opened with Command-comma, one per run. The pane is remembered
// (settings.ui.settingsPane); the menu can ask for one.
let settingsWin = null;
function openSettingsWindow(pane) {
  if (quitting) return;
  if (!settingsWin) {
    settingsWin = require('../settings-window.js').createSettingsWindow({
      preload: path.join(__dirname, 'preload-control.js'),
      getSettings: () => settings,
      getLanguage: () => i18n.locale, // the window reads it from ?language=, as the main window does
      t,
      background: () => (nativeTheme.shouldUseDarkColors ? '#1e1e1f' : '#f2f2f5'),
      onVisibility: (who) => { dockIcon(who); onWatchEdge(); },
      onReady: () => pushState(), // the settings pages need the whole state
    });
  }
  settingsWin.open(pane);
  app.focus({ steal: true }); // opened from the menu bar, the app is not in front
  pushState();
}

function updateTray() {
  if (!tray) return;
  const c = state.client;
  const name = c ? c.name : t('the other computer');
  const k = settings.kvm;
  const where = svc?.kvm?.mode; // kvm.view also builds the window's portal list
  const found = (state.found || []).filter((d) => !c || d.id !== c.id);
  const mode = settings.sharing.on && displayMode();
  // Unrelated pushes must not close an open menu. Include the targets as well as their labels.
  const key = JSON.stringify([c && [c.id, c.name, c.os, c.rttMs], id.macName, where, k.linked,
    svc?.kvm?.locked, settings.keys.lockKeys, k.keyboard, k.driveOther, k.beDriven, settings.app.hud,
    settings.sharing.on, mode, svc?.pcView.isOpen, settings.clipboard.enabled, settings.audio.send,
    settings.files.dragEdge, settings.files.shortcuts, settings.files.copyKeys, settings.files.pasteKeys,
    found.map((d) => [d.id, d.name, d.os]), updates && updates.status.available && updates.status.latest]);
  if (key === trayKey) return;
  tray.setToolTip(c ? `TwinDesk Fork: ${c.name}` : 'TwinDesk Fork');
  const other = c ? name : t('Other Computer');
  const model = {
    off: modulesAtStart, // General › Modules: menus of modules that are off aren't there
    t,
    connected: !!c,
    status: c ? t('Connected to {name}', { name: c.name }) + (c.rttMs != null ? ' · ' + t('{ms} ms', { ms: c.rttMs }) : '') : t('Not connected'),
    home: where === 'driving' || where === 'driven' ? () => svc.kvm.home() : null,
    shared: { checked: k.linked !== false, set: (on) => actions.setKvm({ linked: on }) },
    lock: c ? { label: t('Lock Cursor on {name} ({key})', { name: where === 'driving' ? name : id.macName, key: CL.keysLabel(settings.keys.lockKeys, 'mac') }), checked: svc && svc.kvm.locked, set: (on) => svc.kvm.setLocked(on) } : null,
    keyboard: { checked: k.keyboard, set: (on) => actions.setKvm({ keyboard: on }) },
    drive: { label: t('Use Mouse and Keyboard on {name}', { name: other }), checked: k.driveOther, set: (on) => actions.setKvm({ driveOther: on }) },
    driven: { label: t('Let {name} Control {me}', { name: other, me: id.macName }), checked: k.beDriven, set: (on) => actions.setKvm({ beDriven: on }) },
    popup: { checked: settings.app.hud !== false, set: (on) => actions.setApp({ hud: on }) },
    screen: [
      { label: t('Share Screen'), checked: settings.sharing.on, set: (on) => actions.setSharing(on) }, // in the mode picked here
      { label: t('Extend'), checked: mode === 'extend', set: (on) => shareAs(on ? 'extend' : null) },
      { label: t('Mirror'), checked: mode === 'mirror', set: (on) => shareAs(on ? 'mirror' : null) },
      { sep: true },
      { label: t('Receive Screen'), checked: svc && svc.pcView.isOpen, set: (on) => (on ? actions.showPcView() : actions.closePcView()) },
    ],
    clipboard: { checked: settings.clipboard.enabled, set: (on) => actions.setClipboard({ enabled: on }) },
    sound: { checked: settings.audio.send, set: (on) => actions.setAudio({ send: on }) },
    drag: { checked: settings.files.dragEdge !== false, set: (on) => actions.setFiles({ dragEdge: on }) },
    shortcuts: { label: t('Copy and Paste Files ({copy}, {paste})', { copy: CL.keysLabel(settings.files.copyKeys, 'mac'), paste: CL.keysLabel(settings.files.pasteKeys, 'mac') }), checked: settings.files.shortcuts !== false, set: (on) => actions.setFiles({ shortcuts: on }) },
    found: found.map((d) => ({ label: `${d.name} (${d.os === 'mac' ? 'Mac' : d.os === 'linux' ? 'Linux' : 'PC'})`, click: () => actions.pairWith(d.id) })),
    disconnect: c ? { label: P.isPhoneOs(c.os) ? t('Disconnect Phone') : t('Disconnect {name}', { name }), click: () => actions.disconnect() } : null,
    byAddress: () => { actions.setTab('connection'); showWindow(); },
    lookAgain: () => actions.refreshDiscovery(),
    update: updates && updates.status.available ? { label: t('TwinDesk {version} available…', { version: updates.status.latest }), click: showUpdateWindow } : null,
    open: showWindow,
    settings: () => openSettingsWindow(), // Settings… ⌘, opens its own window (#238)
    fileShelf: () => actions.showFileShelf(),
    log: () => require('../../shared/applog.js').open(),
    quit: () => app.quit(),
  };
  // Electron toggles a checkbox before the action can refuse or defer it.
  // Reconcile both menus on the next push even if the settings stayed the same.
  for (const item of [...Object.values(model), ...model.screen]) {
    if (!item?.set) continue;
    const set = item.set;
    item.set = (on) => { trayKey = appMenuKey = ''; set(on); };
  }
  tray.setContextMenu(Menu.buildFromTemplate(trayMenu.template(model)));
  applyAppMenu(model, found.map((d) => d.id));
  trayKey = key;
}

app.whenReady().then(() => {
  if (app.dock) app.dock.hide();
  // Dev runs show Electron's icon otherwise; the built app has it in its bundle.
  if (app.dock && !app.isPackaged) app.dock.setIcon(path.join(__dirname, '..', '..', 'shared', 'icon', 'teindesk-dark-mac.png'));
  store.init(app.getPath('userData'));
  settings = store.loadSettings();
  // Dock app bundles nothing keeps any more (#389): a while after start, off the start path.
  setTimeout(() => { try { require('../dockstub').sweep().catch(() => {}); } catch {} }, 20000);
  modulesAtStart = require('../../shared/modules.js').normalize(settings.modules).off.filter((id) => id !== 'multi'); // General › Modules: fixed for this run (the window's scripts are)
  require('../../shared/inputlane.js').setLaneProtocol(settings.app.inputProtocol); // General › Advanced, before any lane binds
  // Quiet links (#143): an idle session stops pinging every second; General › Advanced › Keep pinging.
  require('../../shared/quiet.js').use(() => !!(settings && settings.app && settings.app.keepPinging === true));
  require('../../shared/tailnet.js').use(() => !(settings && settings.net && settings.net.tailscale === false)); // General › Tailscale (#161)
  i18n = I18n.create(I18n.resolveLanguage(settings.ui.language, app.getLocale()));
  id = identity.loadForStartup(settings);
  if (!id) return;
  Object.assign(state, { macName: id.macName, macId: id.macId, fp: id.fp, version: app.getVersion(), about: aboutInfo(app) });
  console.log(`[main] ${id.macName} (${id.macId}) fp ${id.fp}`);

  server = new Server(id);
  new (require('../fork-update').ForkUpdate)({ server, version: app.getVersion() });
  server.on('listening', () => console.log(`[server] listening on 0.0.0.0:${server.port}`));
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
  discovery = new Discovery(id, server.port, { rc: true });
  require('../../shared/sleepwake.js').sleepWake({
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
  mesh = new Mesh({ selfId: id.macId });
  pairing = new Pairing(server, id);
  proximityLock = installProximityLock({ server, pairing, settings, i18n, getHelper: () => svc && svc.helper,
    occupied: (ctx) => server.clients.has(ctx.deviceId) || [...server.clients.values()].some(isAuthenticatedPhone) || svc?.net?.state === 'joining',
  });
  pairing.on('change', pushState);
  pairing.on('request', showWindow);
  server.on('phoneFree', () => { links.poke(); pushState(); });
  links = new LinkManager({
    device: { id: id.macId, name: id.macName },
    hostPairing: pairing,
    resolveAddress: (macId) => discovery.get(macId),
  });
  // A host that just woke invites the guests it had: resume a link paused on its sleep.
  discovery.on('invite', (d) => { if (d) links.wake(d.id); });
  links.on('change', pushState);
  links.on('request', showWindow);
  hub = new Hub({ device: { id: id.macId, name: id.macName }, links, mesh, server, pairing });
  hub.on('change', pushState);
  // The other devices' logs, copied into this Mac's log folder (docs/peer-logs.md).
  new PeerLogs({ bus: hub.bus, nameOf: (pid) => { const x = hub.sessions.get(pid); return x ? x.displayName() : pid; }, dir: () => require('../../shared/applog.js').dir(), share: () => settings.mesh.shareLogs !== false, collect: () => settings.mesh.collectLogs !== false }).start();
  // Joining everyone (autojoin.js, shared/intro.js): the devices a connected device knows are linked by themselves.
  autoJoin = new AutoJoin({
    hub, mesh, pairing, links, identity: id, server,
    enabled: () => settings.mesh.autoJoin !== false,
    onJoin: () => pushState(),
  });
  // The shared layout (docs/mesh.md, "Shared layout"): where every device sits. The cursor's edges come from it.
  // A Mac from before the layout: its one PC on pcSide becomes the layout once (legacyEdges).
  let noteLayoutWrite = () => {};
  layoutSync = new LayoutSync({
    bus: hub.bus,
    mesh,
    selfId: id.macId,
    storage: { get: () => settings.layout, set: (l) => { settings.layout = l; noteLayoutWrite(); store.saveSettings(settings); } },
    knownIds: () => viewPeers ? [...viewPeers.keys()] : hub.peers().map((p) => p.id),
    canDrive: (pid) => { const s = hub.sessions.get(pid); return !!s && s.connected; }, // the Multi-device tab's reach
    endsChain: (pid) => { const s = hub.sessions.get(pid); return !!s && P.isPhoneOs(s.peerOs); },
    // The monitor map (#225): ours from Electron, the others' kept for when they are offline.
    online: (pid) => { const p = viewPeer(pid); return !!p && (p.state === 'connected' || p.state === 'via'); },
    myDisplays: () => require('../../shared/screen-mesh.js').fromElectron(require('electron').screen),
    // The phones connected here, at their real size and way round (#375; their phone.info display)
    phoneDisplays: () => {
      const out = {};
      for (const [id, u] of (svc.phone && svc.phone.byId) || []) if (u.link && u.link.current) out[id] = require('../../shared/screen-mesh.js').phoneDisplays(u.phone && u.phone.info);
      return out;
    },
    displaysStorage: { get: () => settings.layoutDisplays || null, set: (m) => { settings.layoutDisplays = m; store.saveSettings(settings); } },
    legacyEdges: () => {
      const k = settings.kvm || {};
      if (k.edges && Object.values(k.edges).some(Boolean)) return k.edges;
      const pcs = hub.peers().filter((p) => p.state !== 'via' && !P.isPhoneOs(p.os));
      return pcs.length === 1 && k.pcSide ? { [k.pcSide]: pcs[0].id } : null;
    },
    onChange: () => {
      if (svc) svc.kvm.layoutChanged();
      pushState();
    },
  });
  layoutWatch = require('../../shared/multi-layout-watch.js').watchMultiLayout({
    filePath: store.filePath('multi.json'),
    readLayout: () => (store.read('multi.json', {}) || {}).layout,
    layoutSync,
    onApplied: () => pushState(),
  });
  noteLayoutWrite = () => layoutWatch.noteWrite();
  layoutWatch.start();
  for (const ev of ['display-added', 'display-removed', 'display-metrics-changed']) require('electron').screen.on(ev, () => layoutSync.displaysChanged());
  // One-to-one features follow the SELECTED device; the phone follows the phone (see hub.js).
  peer = new Peer(hub.facade, server);
  hub.bus.onPeer('welcome', (pid) => {
    const x = hub.sessions.get(pid);
    if (x) console.log(`[peer] session with ${x.displayName()} (${x.peerOs}, ${x.role === 'host' ? 'we are its guest' : 'it is our guest'})`);
    screenStateKey = '';
    pushState();
  });
  hub.bus.onPeer('closed', () => pushState());
  hub.on('rtt', pushRtt); // every device's ping, sent alone: no state build, no page render
  // Overview's controls of the selected device, and this Mac's for it (shared/devctl.js).
  {
    const { DevCtl } = require('../../shared/devctl.js');
    const { DevLocal } = require('../../shared/devlocal.js');
    // A DevCtl per device (shared/devctl-mesh.js), each on its own peer: each device's Overview can reach
    // this Mac whichever device is selected here; Overview shows the selected device's.
    const { ScopedPhonePeer } = require('./phones');
    const watching = () => controlWatch.watching(win); // Overview may show the other side's controls (shared/devctl.js Looking)
    const devLocal = new DevLocal();
    // Low laptop battery on connected phones (shared/laptop-power.js): one sampler, one delivery
    // route per socket. The server's ordinary pings carry it.
    if (server) server.laptopPower = new (require('../../shared/laptop-power.js').LaptopPower)({ local: devLocal });
    devctl = require('../../shared/devctl-mesh.js').devCtlSet({
      selectedId: () => hub.selectedId, local: devLocal,
      make: (pid) => {
        const p = new ScopedPhonePeer(hub, server, null);
        const d = new DevCtl({
          watching: () => watching() && hub.selectedId === pid, // asks only for the device Overview shows
          link: {
            on: (ev, fn) => (ev === 'welcome' ? p.on('client', fn) : ev === 'closed' ? p.on('closed', fn) : p.on('t:' + ev, fn)),
            send: (m) => p.sendToClient(m),
            meshSession: () => p.route.session,
            get current() { return p.current; },
          },
          local: devLocal,
          sharedLocal: true,
          version: app.getVersion(),
          adb: () => { // the phone's wireless debugging, for that phone only
            if (hub.selectedId !== pid) return null;
            const br = svc && svc.phone && svc.phone.bridge;
            return br && br.state === 'ready' && br.serial ? { adb: br.adb, serial: br.serial } : null;
          },
        });
        p.bind(pid); // after it listens: its 'client' now
        return d;
      },
    });
    hub.bus.onPeer('welcome', (pid) => devctl.ensure(pid));
    for (const x of hub.sessions.list()) if (x.connected) devctl.ensure(x.id);
    hub.on('selected', () => devctl.look()); // Overview shows another device: its fresh state
    devctl.on('change', pushState);
    app.on('browser-window-focus', () => devctl && devctl.look()); // back on screen: a fresh state of the other side now
    // The selected device runs an older TwinDesk (shared/appinfo.js): say so once.
    devctl.on('outdated', (o) => {
      const { FEATURES } = require('../../shared/appinfo.js');
      const title = o.version ? t('{name} has an older TwinDesk ({version})', { name: o.name || t('The other device'), version: o.version })
        : t('{name} has an older TwinDesk', { name: o.name || t('The other device') });
      const body = o.missing.length ? t('Update it there for: {features}', { features: o.missing.map((k) => t(FEATURES[k])).join(', ') })
        : t('Update it there: some features need the same version on both');
      try { new Notification({ title, body }).show(); } catch {}
    });
    const { Chats } = require('../../shared/chats.js');
    chats = new Chats({ // every phone's conversations, each under its own id; the Messages page's phone answered (#313)
      mesh: { bus: hub.bus, isPhone: (id) => { const s = hub.sessions.get(id); return !!s && P.isPhoneOs(s.peerOs); } },
      who: () => (phonesLink.current && phonesLink.current.deviceId) || '',
      socket: () => phonesLink.current?.conn || null,
      dir: app.getPath('userData'), want: () => settings.ui.chats === true, onChange: pushState });
    googleMessages = require('../google-messages').setupGoogleMessages({
      app, ipcMain, window: () => win,
      current: () => {
        const phone = phonesLink.current;
        return phone?.os === P.OS.ANDROID ? phone.deviceId : '';
      },
      enabled: () => settings.hub.messages === true, change: pushState,
      onMessage: (ev) => svc && svc.notifs && svc.notifs.onGoogleMessage(ev, googleMessages),
      onReset: (owner) => svc && svc.notifs && svc.notifs.clearOtpSource('gmessages', owner),
    });
  }
  hub.start();

  // Each device's own two-way switches (shared/consent.js): the settings are the selected device's pair,
  // every other device's is its saved one. The clipboard, notifications and files serve them all at once.
  consent = require('../../shared/consent.js').consent({
    features: PAIR_FEATURES, settings: () => settings, selectedId: () => hub.selectedId,
    send: (to, m) => hub.bus.send(to, m), save: () => store.saveSettings(settings),
  });
  hub.consent = consent; // sound and the pointer read each device's own pair from the hub (shared/sound-mesh.js, kvm.js)
  svc = startServices({ server: peer, getSettings: () => settings, pushState, onHelperReady: refreshPermissions,
    onSpaceInvalidated: () => web?.hub._refreshScreenDesktops(100), hub, mesh, layoutSync, selfName: () => id.macName, consent });
  ensureFileShelf(); // its edge mark follows files received even before the shelf window opens
  consent.on('change', () => { // a device's pair: its policies (and its Terminal key) again
    svc.clipboard.applySettings();
    svc.notifs.applySettings();
    svc.terminal.applySettings();
    svc.sshClient.applySettings();
    svc.pcApps.applySettings();
    svc.apps.applySettings(); // this Mac's apps open there: their windows are withdrawn when its switch goes off
    svc.appSend.applySettings();
    pushState();
  });
  const shadow = new MeshShadow({ hub, kvm: () => svc.kvm, sound: () => svc.audio, mic: () => svc.mic, settings: () => settings, os: 'mac' }).start(); // the graph beside today's routing, logs only (docs/mesh-graph.md, step 1)
  dbg = startDebug({ // Debug: any device of the mesh, from here or the code agent's MCP server (docs/debug.md)
    // The Android phones connected here: Debug answers for them (shared/phone-debug.js).
    phones: () => ((svc.phone && svc.phone.all) || []).filter((u) => u.link.current && u.link.current.os === P.OS.ANDROID).map((u) => ({
      id: u.link.current.deviceId, name: u.link.current.name, info: u.phone.info || {},
      adb: () => (u.bridge.serial && u.bridge.state === 'ready' ? { bin: u.bridge.adb.bin, serial: u.bridge.serial } : null),
      bridge: { state: u.bridge.state, message: u.bridge.message },
    })),
    app, hub, device: { id: id.macId, name: id.macName }, settings, save: () => store.saveSettings(settings),
    kvm: () => svc.kvm, shadow, onChange: () => pushState(),
    updates: () => updates, // its SelfUpdate: an update sent through the mesh installs as the app's own would
  });
  { // General › Local API (shared/localapi.js): in Multi-device, Debug's too, for the code agent's MCP server (docs/debug.md)
    const { LocalApi } = require('../../shared/localapi.js');
    if (!taskAlerts) taskAlerts = new (require('../../shared/task-alerts.js').TaskAlerts)(server); // the phones' server is up by now
    localApi = new LocalApi({ dir: app.getPath('userData'), actions: {
      status: () => { const x = hub.selectedId && hub.sessions.get(hub.selectedId); return { connected: !!(x && x.connected), device: x && x.connected ? x.displayName() : '' }; },
      send: (paths) => svc.fileSend.send(paths), // the selected device, or kept for the last one connected (sendset.js)
      clipboard: (text) => require('electron').clipboard.writeText(text), // then Clipboard shares it by its rules
      debug: dbg.api,
      taskAlerts, // terminal task alerts to the phones (shared/task-alerts.js, bin/twindesk-notify)
    } });
    if (settings.app.localApi) applyLocalApi();
  }
  require('electron').powerMonitor.on('lock-screen', () => {
    svc.stream.lockInput(true);
  });
  require('electron').powerMonitor.on('unlock-screen', () => svc.stream.lockInput(false));
  // Audio › Microphone (shared/mic.js): loaded the first time one of its switches is on.
  svc.loadMic = () => {
    if (svc.mic || !(settings.audio.micSend || settings.audio.micReceive)) return svc.mic || null;
    const { Mic } = require('../../shared/mic.js');
    const askMic = () => (systemPreferences.getMediaAccessStatus('microphone') === 'granted' ? Promise.resolve(true) : systemPreferences.askForMediaAccess('microphone'));
    svc.mic = new Mic({ server: svc.audioPeer || peer, cfg: () => settings.audio, onChange: pushState, platform: 'mac', askMic, meshHub: hub });
    return svc.mic;
  };
  svc.loadMic();
  // File Sharing › TwinDesk Drive (shared/drive-host.js createMesh, docs/drive.md): one engine, synced
  // with every connected computer. Nothing of it is loaded until it's on.
  svc.loadDrive = () => {
    if (svc.drive) return svc.drive;
    const host = require('../../shared/drive-host.js');
    svc.drive = host.createMesh({
      settings, save: () => store.saveSettings(settings), me: id.macId, meName: id.macName, userData: app.getPath('userData'),
      trash: (p) => require('electron').shell.trashItem(p),
      mesh: host.hubAdapter(hub, () => server),
      onChange: pushState,
    });
    return svc.drive;
  };
  svc.getDrive = () => svc.drive || null;
  if (settings.drive.on || (settings.drive.folders || []).length) svc.loadDrive(); // Drive, or shared folders
  require('../../shared/drive-wake.js').driveWake((t, fn) => hub.bus.on(t, (m, from, source, ws) => {
    if (staleSocket(hub.bus, from, ws)) return; // a replaced socket never reaches Drive
    const s = hub.sessions.get(from);
    if (!s || !s.connected || P.isPhoneOs(s.peerOs)) return; // an authenticated computer, not a phone
    fn(m, from);
  }), () => svc.drive, svc.loadDrive); // a computer's shared folder offered here
  // Controller sharing (Camera & Controller). A Mac only sends.
  padShare = new (require('../../shared/pad-share.js').PadShare)({
    send: (to, m) => hub.bus.send(to, m),
    on: (t, fn) => hub.bus.on(t, (m, from, source, ws) => {
      if (staleSocket(hub.bus, from, ws)) return; // a replaced socket never reaches PadShare
      fn(m, from);
    }),
    connected: (to) => hub.bus.connectedIds().includes(to),
    devices: () => hub.peers({ indirect: true }),
    lane: (to) => { const s = hub.sessions && hub.sessions.get(to); return (s && s.lane && s.lane()) || null; },
    getSettings: () => settings, save: () => store.saveSettings(settings), loadPad: null, onChange: pushState,
  });
  hub.bus.onPeer('welcome', (pid) => padShare && padShare.hello(pid));
  // Shared folders (shared/folders-host.js): the File Sharing card, and the sheet Finder's Share folder opens.
  folders = require('../../shared/folders-host.js').foldersHost({
    settings: () => settings, save: () => store.saveSettings(settings), push: pushState, getDrive: () => svc.getDrive(), loadDrive: () => svc.loadDrive(),
    phoneShare: () => { const h = phoneHub || loadHub(); return h && h.share; },
    devices: () => (hub ? hub.peers() : []).map((d) => ({ id: d.id, name: d.name, os: d.os, connected: d.state === 'connected' })),
    pick: async () => { const r = await require('electron').dialog.showOpenDialog(win, { properties: ['openDirectory', 'createDirectory'] }); return r.canceled ? '' : r.filePaths[0] || ''; },
    show: () => goTab('files'),
    open: (f) => require('electron').shell.openPath(f),
  });
  for (const n of ['folderShare', 'folderSheet', 'folderAdd', 'folderRemove', 'folderDevices', 'folderAccept', 'folderDecline', 'folderOpen']) require('electron').ipcMain.on(n, (_e, a) => folders && folders.actions[n](a));
  // Apps › Move windows: a window grabbed with the move key crossed with the pointer. A
  // copy of the other computer's window goes home there (pcapps.js); one of this Mac's goes over (appsend.js).
  // In Multi-device it goes to the device the pointer went to, selected first, with what that
  // device said about taking windows (shared/mesh-movewin.js: #250, #251).
  const meshMoves = require('../../shared/mesh-movewin.js').meshMoves(hub, P.T);
  // General › Lock together (#322, shared/locksync.js): this Mac locked, every connected computer locks too.
  const isPc = (pid) => { const s = hub.sessions.get(pid); return !!s && s.connected && !P.isPhoneOs(s.peerOs); };
  const lockSync = new (require('../../shared/locksync.js').LockSync)({
    platform: 'mac', helper: svc.helper, enabled: () => settings.app.lockTogether === true,
    send: (m) => { for (const pid of hub.bus.connectedIds()) if (isPc(pid)) hub.bus.send(pid, m); },
  }).start();
  hub.bus.on('lock.now', (m, from, source, ws) => {
    if (!isPc(from)) return;
    const s = hub.sessions.get(from);
    if (ws && ws !== require('../../shared/hub-route.js').outboundOf(s)) return;
    lockSync.onMessage(s.displayName());
  });
  svc.kvm.onMoveWindow = (m, to) => {
    const wid = Number(m.moving);
    if (!wid || svc.pcApps.returnWindow(wid)) return;
    if (!settings.apps.moveWindows) return;
    const unit = svc.appSend.unit(to); // the device the pointer went to: its own AppSend (windows may be on others too)
    if (!unit) return;
    if (!meshMoves.ready(to, (v) => { unit.accepts = v; })) return;
    unit.moveOut(wid, Number(m.movingPid));
  };
  if (settings.app.openAtLogin !== login.isOn()) login.apply(settings.app.openAtLogin);

  // Every phone gets its own stack (phone.js, phone-bridge.js, phoneview.js) on a link bound to it (phones.js);
  // svc.phone is also the single-phone API for the active one. One adb for all of them.
  const adb = new Adb();
  const phoneDir = new PhoneDir(hub, server);
  svc.phoneDir = phoneDir;
  svc.wired = new Wired({ adb, raw: server, peer: phoneDir, getId: () => id.macId, getName: () => id.macName,
    hasPhone: () => pairing.list().some((x) => P.isPhoneOs(x.os)) });
  pairing.isWired = (nonce) => svc.wired.knows(nonce) || qrKnows(nonce); // the cable, or Connection's QR code (Allow only)
  pairing.isQr = qrKnows;
  const { EmbeddedTailnet } = require('../embedded-tailnet.js');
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
  sharedFolderSettings = require('../shared-folder-settings').installSharedFolders({
    ipcMain, dialog, pairing, getWindow: () => win, controlFile: path.join(__dirname, 'control.html'),
    getSettings: () => settings, save: () => store.saveSettings(settings),
    changed: () => {
      if (phoneHub?.share) void phoneHub.share.host().catch(() => {});
      else if (phonesLink.current?.os === P.OS.ANDROID) loadHub();
      pushState();
    },
  });
  dropRoom = require('../../shared/drop-host.js').start({
    selfId: id.macId, name: () => id.macName, os: P.OS.MAC,
    settings: () => settings, save: () => store.saveSettings(settings), push: pushState,
    controlURL: require('url').pathToFileURL(path.join(__dirname, 'control.html')).href,
    hub,
  }, () => win);
  if (embeddedTailnet.enabled) void embeddedTailnet.start();
  pairing.consumeQr = () => { qrPair = null; }; // a QR pairing that went through: the link is single-use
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
    const br = svc.phone && svc.phone.bridge; // the active phone's
    if (on && br && br.adb.available) {
      adbQr = require('../../shared/adbqr.js').startAdbQr({
        adb: br.adb,
        onPaired: () => br.pairedNow(),
        onEnd: (why) => { adbQr = null; state.adbQr = { done: why }; pushState(); },
      });
      state.adbQr = { text: adbQr.text };
    }
    pushState();
  };
  svc.wired.on('change', pushState);
  // An iPhone's or iPad's session through its USB cable (shared/iosnet.js: usbmuxd to the app's port):
  // this server and the WebRTC relay (wired.js), nothing else.
  svc.iosNet = new (require('../../shared/iosnet.js').IosNet)({
    getId: () => id.macId, getName: () => id.macName,
    allowed: (port) => port === server.port || port === svc.wired.turnPort || (!!server.fx2Port && port === server.fx2Port()),
  });
  svc.iosNet.on('change', () => { if (svc.iosNet.view.devices.some((d) => d.app)) svc.wired.relay(); pushState(); });
  // What plays on each phone, for the Overview's media controls (one shared/nowplaying.js per phone,
  // shared/perphone.js), while Audio › Media controls is on; the active phone's is shown.
  svc.nowPlaying = require('../../shared/perphone.js').phoneMedia({
    NowPlaying: require('../../shared/nowplaying.js').NowPlaying, cfg: () => settings.audio, onChange: pushState, phones: () => svc.phone,
  });
  svc.loadNowPlaying = () => svc.nowPlaying;
  // Each phone's Remote page drives this Mac (shared/phone-remote.js, one per phone), made once Remote
  // or Keyboard's voice typing is on; the Remote page shows the active phone's.
  svc.remotes = require('../../shared/perphone.js').phoneRemote({
    PhoneRemote: require('../../shared/phone-remote.js').PhoneRemote,
    opts: { helper: svc.helper, getSettings: () => settings, atHome: () => svc.kvm.mode === 'home', onChange: pushState,
      padNote: 'Real gamepad isn’t on the Mac. To use {name} as a gamepad, turn on Remote › As a Bluetooth gamepad on {name}, then pair it with this Mac in System Settings › Bluetooth' },
    wanted: () => !!(settings.remote.allow !== false || settings.kvm.keyboard),
    phones: () => svc.phone,
  });
  svc.loadRemote = () => (svc.remotes.load() ? svc.remotes : null);
  svc.remote = () => (svc.remotes.loaded ? svc.remotes : null);
  svc.kvm.on('where', () => svc.remotes.refresh()); // the phones' Remote is taken only with the mouse at home
  // The legacy Apple ID protocol still has one authenticated iOS session. The signer inventories
  // paired devices and schedules local installations independently of that session.
  svc.anyPhone = require('../../shared/perphone.js').anyPhone({ want: (c) => c.os === P.OS.IOS });
  if (!modulesAtStart.includes('iossign')) svc.iosSign = require('../../shared/iossign-host.js').create({
    app, powerMonitor: require('electron').powerMonitor, safeStorage: require('electron').safeStorage, link: svc.anyPhone.link,
    near: { list: () => (svc.ble ? svc.ble.list() : []), invite: (devId) => svc.ble && svc.ble.invite(devId) }, // iPhones linked over Bluetooth
    usbSerials: () => (svc.iosNet ? svc.iosNet.view.devices.filter((d) => d.app).map((d) => d.serial) : []),
    onChange: pushState,
    t, open: () => goTab('iossign'), // TwinDesk expired on the device: its notification opens this page
  });
  // The Deck (shared/deck.js): each phone's buttons run here, one Deck per phone (deck.add), and a web
  // device's (deck.web). Not loaded at all while its module is off (General › Modules).
  if (!modulesAtStart.includes('deck')) {
    const { clipboard: cb } = require('electron');
    svc.deck = require('../../shared/deck.js').startDeck({
      platform: 'mac', helper: svc.helper, server: null, settings: () => settings, saveSettings: () => store.saveSettings(settings),
      readClipboard: () => cb.readText(), onChange: pushState,
    });
  }
  const { PcNow } = require('../../shared/pcnow.js');
  // Phone battery on this Mac (shared/battery-alerts.js): each phone's phone.info already carries the level.
  {
    const { createPhoneBatteryWatch, showMacNotification } = require('../../shared/battery-alerts.js');
    svc.batteryAlerts = createPhoneBatteryWatch({
      getEnabled: () => !!(settings.notifs && settings.notifs.batteryAlerts),
      notify: (alert) => showMacNotification(alert, { Notification, t, onClick: () => showWindow() }),
    });
    // Notifications › Disconnect alerts (shared/disconnect-alerts.js): a phone that drops and stays away.
    const { createDisconnectWatch, showDisconnectNotification } = require('../../shared/disconnect-alerts.js');
    svc.disconnectAlerts = createDisconnectWatch({
      getEnabled: () => !!(settings.notifs && settings.notifs.disconnectAlerts),
      notify: (alert) => showDisconnectNotification(alert, { Notification, t, onClick: () => showWindow() }),
    });
  }
  svc.phone = new PhoneSet({
    hub, link: phoneDir, raw: server, discovery, pairing, wired: svc.wired,
    make: (scoped) => {
      const ph = new Phone({ server: scoped, raw: server, discovery, pairing });
      const bridge = new PhoneBridge({ server: scoped, phone: ph, getSettings: () => settings, clipboard: svc.clipboard, adb });
      ph.bridge = bridge;
      ph.wired = svc.wired;
      bridge.wired = svc.wired;
      // A drop on this phone's window goes to this phone, not to the selected device (#313).
      const fileSend = { sendBatch: (...a) => { const f = scoped.id && svc.fileSend.unit(scoped.id); return f ? f.sendBatch(...a) : null; } };
      const views = new PhoneViews({ bridge, phone: ph, getSettings: () => settings, server: scoped, fileSend,
        // The stored pairing, so a Forget retires a waiting click at once; the session's own value
        // when there is no stored entry.
        pairLive: (deviceId, pairId) => {
          const s = hub.sessions.get(deviceId);
          if (!s || !s.connected || !pairId || s.pairId !== pairId || !s.outbound()) return false;
          const stored = pairing && pairing.pairIdOf(deviceId);
          // The phone dialled us: only its stored entry proves the pairing (Forget removes it before the
          // socket closes), and a released context is not live. No session fallback here.
          if (s.hostUp) return !!stored && stored === pairId && s.ctx.released !== true;
          return stored ? stored === pairId : true; // a guest link we dialled: unchanged
        } });
      return { phone: ph, bridge, views };
    },
    onUnit: (u) => {
      u.phone.on('change', () => layoutSync && layoutSync.phonesChanged()); // turned, or came and went: its tile on the map (#375)
      u.phone.on('change', pushState);
      const batteryCtx = (view) => {
        const s = u.link && u.link.route && u.link.route.session;
        if (!s || !s.connected || !P.isPhoneOs(s.peerOs)) return null;
        if (view && view.deviceId && view.deviceId !== s.id) return null;
        const c = s.hostUp && s.ctx ? s.ctx : null;
        if (c && (c.authed === false || c.released === true)) return null;
        if (c) return c;
        return { deviceId: s.id, name: (view && view.name) || s.displayName(), os: s.peerOs, authed: true, session: s };
      };
      let activeBatteryCtx = null;
      u.link.on('client', (view) => {
        if (activeBatteryCtx) { svc.batteryAlerts.end(activeBatteryCtx); activeBatteryCtx = null; }
        const ctx = batteryCtx(view);
        if (ctx) { activeBatteryCtx = ctx; svc.batteryAlerts.begin(ctx); svc.disconnectAlerts.begin(ctx); }
      });
      u.link.on('closed', (view) => {
        const gone = activeBatteryCtx || view;
        if (activeBatteryCtx) { svc.batteryAlerts.end(activeBatteryCtx); activeBatteryCtx = null; }
        else if (view && view.deviceId) svc.batteryAlerts.end(view);
        if (!quitting && gone && gone.deviceId) svc.disconnectAlerts.end(gone);
      });
      u.link.on(`t:${P.T.PHONE_INFO}`, (msg, view) => {
        if (!view || view.authed === false) return;
        const ctx = batteryCtx(view);
        if (ctx) svc.batteryAlerts.info(msg, ctx);
      });
      // The phone's Keyboard page names this Mac's hotkey (double-tap = everything back here).
      u.link.on('client', () => u.link.sendToClient({ t: 'phone.mac', hotkey: P.hotkeyName(settings.keys.hotkey || P.HOTKEY_MAC) }));
      u.bridge.on('change', pushState);
      u.bridge.on('change', () => svc.onPhoneBridge && svc.onPhoneBridge());
      u.views.on('change', pushState);
      if (svc.vcam) u.views.vcam = svc.vcam; // a phone's camera feeds the virtual camera too
      u.bridge.on('popup', (kind, text) => hud.show(kind, text));
      u.bridge.on('save', () => store.saveSettings(settings));
      svc.nowPlaying.unit(u);
      svc.remotes.unit(u);
      svc.anyPhone.unit(u);
      if (svc.deck) {
        u.deck = svc.deck.add(u.link); // that phone's Deck runs here
        // Its Apps row (shared/deck-apps.js): that phone's Deck, capture and view.
        const { MeshDeckApps } = require('./deck-apps');
        u.deckApps = new MeshDeckApps({
          hub, id: () => u.link.id, deck: u.deck, stream: svc.stream, input: svc.input, kvm: svc.kvm,
          getSettings: () => settings, helper: svc.helper,
          isLocked: () => require('electron').powerMonitor.getSystemIdleState(1) === 'locked',
          spaceHold: () => require('../../shared/mac-spaces.js').spaceHold(svc.spaceLook ? svc.spaceLook.current() : null),
          permissionsOk: () => systemPreferences.isTrustedAccessibilityClient(false) && systemPreferences.getMediaAccessStatus('screen') === 'granted',
        });
      }
      // What plays on this Mac, for that phone's Media page and its media notification (shared/pcnow.js).
      const now = new PcNow({ server: u.link, key: (code) => {
        svc.helper.send('inject', { ev: { t: P.T.K_KEY_DOWN, code } });
        svc.helper.send('inject', { ev: { t: P.T.K_KEY_UP, code } });
      } });
      if (!pcNowRef) pcNowRef = now; // what plays here, for Calls › Pause what plays here (one is enough: it's this computer's)
    },
  });
  svc.phone.on('change', () => { chats?.sync(); pushState(); });
  chats?.sync();
  svc.phoneViews = svc.phone.viewsProxy; // the windows of the active phone
  // An iPhone with the app on a USB cable (shared/ios-mesh.js): linked to its app once, known to the
  // whole mesh, its screen through the cable on any computer (ours, or another's through it).
  svc.ios = require('../../shared/ios-mesh.js').iosMesh({
    hub, iosNet: svc.iosNet,
    store: { get: () => settings.iosLinks || {}, set: (l) => { settings.iosLinks = l; store.saveSettings(settings); } },
    dir: require('path').join(app.getPath('userData'), 'ios-ddi'),
    borrow: (udid) => svc.phoneViews.usbSession(udid), onChange: pushState,
  });
  // The Android phones connected here, their screen for the computers of the mesh; theirs here.
  // TwinDesk: only a phone connected straight to this Mac on its network or its cable (directPhone): one
  // on the embedded route, Tailscale or Bluetooth is neither offered nor served, its adb never held.
  {
    const { androidRelay, directPhone } = require('../../shared/android-relay.js');
    const direct = (u) => { const c = u.link.current; return !!c && c.os === P.OS.ANDROID && directPhone(c, u.bridge); };
    svc.android = androidRelay({
      hub,
      phones: () => (svc.phone.all || []).filter(direct).map((u) => ({
        id: u.link.current.deviceId, name: u.link.current.name,
        hold: (on) => u.bridge.relayHold(on), // adb up while another computer shows it
        ready: () => (direct(u) && u.bridge.serial && u.bridge.state === 'ready' ? { adb: u.bridge.adb, serial: u.bridge.serial, opts: u.bridge.sessionOpts('screen') } : null),
        why: () => u.bridge.message,
      })),
      Session: require('../scrcpy').Session,
      KeyState: require('../android-keys').KeyState,
      onChange: pushState,
    });
  }
  svc.phoneViews.cableFor = (phone) => svc.ios.cableFor(phone) || svc.android.cableFor(phone);
  svc.phoneViews.makeRelay = (r) => (r.os === 'android' ? svc.android.makeRelay(r) : svc.ios.makeRelay(r));
  svc.phoneViews.onUsbScreen = svc.ios.onUsbScreen;
  // Camera › Take a photo / Scan document (shared/phonephoto.js): the active Android phone.
  {
    const { PhonePhoto, copyPicture, captureTarget, captureContext, sendCapture, watchCapture } = require('../../shared/phonephoto.js');
    const pp = new PhonePhoto({
      send: (owner, m) => sendCapture(server, owner, m),
      live: (owner) => !!captureContext(server, owner),
      target: (mode) => captureTarget(svc.phone.active.link.current, svc.phone.info, mode),
      popup: (key, vars) => hud && hud.show('driven', { key, vars }),
      copy: (f, receipt) => copyPicture(require('electron'), f, receipt),
    });
    watchCapture(server, pp);
    svc.phonePhoto = pp;
    svc.takePhoto = () => pp.take();
    svc.scanDocument = () => pp.scan();
  }
  // ReZume (shared/rezume.js) with one device of the mesh, picked on the ReZume page and the same on
  // both (shared/rezume-solo.js, settings.rezume.with); a phone alone without a pick. Loaded the
  // first time it's turned on; its offers in the Dock (dockstub.js), the menu bar and a notification.
  const RzSolo = require('../../shared/rezume-solo.js');
  svc.rzSolo = RzSolo.soloLink({ bus: hub.bus, sessions: hub.sessions, partner: {
    get: () => settings.rezume.with,
    set: (v) => { settings.rezume.with = v; store.saveSettings(settings); pushState(); },
  } });
  hub.bus.on(P.T.RZ_POLICY, (m, from, source, ws) => {
    if (staleSocket(hub.bus, from, ws)) return;
    if (!svc.rz && from && from === svc.rzSolo.id()) hub.bus.send(from, { t: P.T.RZ_POLICY, on: false, web: false, docs: false, apps: false, push: false });
  }); // off here: the phone shows it off
  svc.loadRezume = () => {
    if (svc.rz || !settings.rezume.on) return svc.rz || null;
    const { shell } = require('electron');
    const { ReZume } = require('../../shared/rezume.js');
    const { ReZumeShelf } = require('../../shared/rezume-shelf.js');
    const { DockStub } = require('../dockstub');
    svc.rzAct = require('../activity').create({ cfg: () => settings.rezume });
    const solo = () => (svc.rzSolo.id() ? svc.phone.unit(svc.rzSolo.id()) : null);
    const name = () => { const p = svc.rzSolo.link.peer(); return p ? p.name : 'the phone'; };
    // A document goes through Files, which is the selected device's: the device ReZume is with is
    // selected for it (as crossing to it with the pointer does).
    const toPartner = () => { const to = svc.rzSolo.id(); return !!to && (hub.selectedId === to || !!hub.select(to)); };
    svc.rz = new ReZume({
      link: svc.rzSolo.link,
      cfg: () => settings.rezume,
      detect: () => svc.rzAct.detect(),
      // Looks only when the app or window in front changed (the helper's frontWatch).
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
      open: { url: (u) => shell.openExternal(u), file: (p) => shell.openPath(p), phoneApp: (pkg, n) => { const u = solo(); if (u) u.views.openApp(pkg, n || (u.phone.apps.find((a) => a.id === pkg) || {}).name); } },
      cacheDir: path.join(app.getPath('temp'), 'AlexfoxtmTwinDesk ReZume'),
      pick: (o, ways) => require('../../shared/rzpick.js').pick(o, ways, { peer: name(), language: i18n.locale }),
      adb: () => { const u = solo(); return RzSolo.phoneAdb(u && u.bridge); },
      phoneApps: () => { const u = solo(); return (u && u.phone.apps) || []; },
      sendFile: (p, batch) => toPartner() && !!svc.fileSend.sendBatch([p], 'rezume', batch),
      expectFile: (batch, dir) => { if (toPartner()) svc.drop.expectBatch(batch, dir || '', true); },
      save: () => store.saveSettings(settings),
    });
    svc.rz.on('change', pushState);
    svc.rz.on('opened', (o) => hud && hud.show('home', { key: o.how === 'sent' ? 'Sent to {name}: {title}' : 'From {name}: {title}', vars: { name: name(), title: o.title } }));
    let stub = null;
    const dock = {
      show(o, take, dismiss) {
        if (stub) stub.stop();
        stub = new DockStub({ id: 'rezume:' + (o.app || o.kind), name: (o.appName || 'ReZume') + ' (ReZume)', icon: o.icon }, (ev) => (ev === 'quit' ? dismiss() : take()));
        stub.menu([o.title || o.name || o.appName || '']);
      },
      hide() { if (stub) { stub.stop(); stub = null; } },
    };
    svc.rzShelf = new ReZumeShelf({ rezume: svc.rz, cfg: () => settings.rezume, peerName: name, dock, badge: path.join(__dirname, '..', 'assets', 'sidebar-icon@4x.png') });
    svc.rz.apply();
    return svc.rz;
  };
  svc.rezume = () => svc.rz || null;
  try { svc.loadRezume(); } catch (e) { console.error('[rezume] couldn’t start: ' + (e && e.stack || e)); svc.rz = null; }
  // Camera tab: the selected computer's camera here and this Mac's there (shared/camshare.js, over
  // peer: the selected device), a phone's through its own stack (phoneview.js openCamera), loaded
  // only while Camera is on. Camera › Virtual camera (shared/vcam.js, ../vcam.js): the running
  // camera's picture also goes to a camera apps can pick.
  const tellPhones = () => { for (const u of svc.phone.all || []) u.bridge._tellPhone(); }; // each phone's Camera page says so
  svc.loadVcam = () => {
    if (svc.vcam) return svc.vcam;
    const { VirtualCam } = require('../../shared/vcam.js');
    svc.vcam = new VirtualCam({
      driver: require('../vcam'),
      cfg: () => settings.camera,
      save: () => store.saveSettings(settings),
      onChange: pushState,
      onReady: tellPhones,
      ui: () => win,
    });
    for (const u of svc.phone.all || []) u.views.vcam = svc.vcam;
    svc.vcam.check();
    return svc.vcam;
  };
  svc.loadCamera = () => {
    if (svc.camShare || settings.camera.on === false) return svc.camShare || null;
    const { CamShare } = require('../../shared/camshare.js');
    svc.loadVcam();
    // One CamShare per connected device (shared/cam-multi.js): this Mac's camera goes to every computer it's
    // shared with that opens it, while the camera picked at the top of Camera (Receive) shows here.
    const { CamMulti } = require('../../shared/cam-multi.js');
    svc.camShare = new CamMulti({
      hub,
      CamShare,
      getLanguage: () => i18n.locale,
      cfg: () => settings.camera,
      save: () => store.saveSettings(settings),
      popup: (kind, text, presentation) => hud && hud.show(kind, presentation || text),
      onChange: pushState,
    });
    return svc.camShare;
  };
  svc.cam = () => ({ camShare: svc.camShare || null, vcam: svc.vcam || null });
  // Receive: whose camera shows here (Camera's picker at the top), whatever the sidebar selects.
  svc.setCameraFrom = (id) => {
    if (svc.camShare) return svc.camShare.setFrom(id);
    settings.camera.from = typeof id === 'string' ? id.slice(0, 80) : '';
    store.saveSettings(settings);
    pushState();
  };
  // Camera's switch: on loads it; off, whatever runs stops (every phone's camera too) and nothing is shared.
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
      for (const u of svc.phone.all || []) for (const v of u.views.list()) if (v.kind === 'camera') u.views.close(v.id);
    }
    tellPhones();
    pushState();
  };
  svc.loadCamera();
  // A phone notification clicked here: its app in a window (on the phone it came from).
  svc.clipboard.on('popup', (kind, text) => hud && hud.show(kind, text)); // a picture from another device
  svc.notifs.on('click', (m) => {
    // Only the phone that delivered this notification, never the active one: a missing sender refuses.
    const sender = m && m.from;
    if (!sender) return;
    const u = svc.phone.unit(sender);
    if (!u || !u.link.current || u.link.current.deviceId !== sender) return;
    // The pairing lifetime it arrived under: a click from before Forget + a fresh pairing refuses.
    if (!m.pairId || svc.notifs.pairIdOf(sender) !== m.pairId) return;
    // A relayed notification was not authenticated on this phone: it never opens.
    if (m.direct !== true || m.originId !== sender) return;
    // Only the phone's own user: a work or cloned app's notification never opens its personal copy.
    // An origin the phone couldn't name gets the truthful generic sentence, not a work-profile claim.
    const k = (m.origin || {}).kind;
    if (k !== 'own') return hud && hud.show('away', { key: k === 'other' || k === 'profile' ? 'This notification came from work or cloned apps on the phone. Open it on the phone.' : 'Couldn’t confirm the Android user for this app. Open it on the phone.' });
    u.views.openNotified(m.app, m.appName, { deviceId: sender, pairId: m.pairId, posterUser: m.posterUser });
  });
  // The phone in Finder, through adb (the cable, else wireless debugging): only when Mount is clicked.
  svc.phoneDrive = new PhoneDrive({ adb, bridge: svc.phone.bridgeProxy, phone: svc.phone });
  svc.phoneDrive.on('change', pushState);
  svc.kvm.attachLocal(svc.phone);
  setupNet();
  setupHub();
  const blockEdge = svc.kvm.blockEdge;
  svc.kvm.blockEdge = (side) => blockEdge(side) || svc.phone.blocksEdge(side); // moving inside the phone window never crosses
  svc.apps.setSharing = (on, by) => actions.setSharing(on, by);
  hub.bus.on(P.T.SCREEN_CTL, (m, from, source, ws) => {
    const st = svc.stream.byId.get(from);
    const session = hub.sessions.get(from);
    const ios = !!(session && session.peerOs === P.OS.IOS);
    if (st?.scopedScreen || (ios && st?.choice?.extra)) return;
    if (st?.hostSharing) {
      if (m.share === false && (m.close === true || settings.sharing.remote !== false) && ws &&
          session?.inbound()?.ws === ws && source?.ws === ws && st.peer.current?.conn === ws) st.stop();
      return;
    }
    // Injected messages have no socket: a computer still runs. An iPhone must be the live viewer on that socket.
    if (ios && (!st || !ws || session.inbound()?.ws !== ws || source?.ws !== ws ||
        st.peer.current?.conn !== ws || (m.share !== false && st.viewer !== true))) return;
    // A computer's message on a replaced socket changes nothing; a missing socket is an inject.
    if (staleSocket(hub.bus, from, ws)) return;
    onScreenCtl(m, from);
  });
  // Two-way switches shared with the other computer, per pair (pairsync.js).
  const SYNC_ACTIONS = {
    clipboard: (dir, on) => actions.setClipboard({ [dir === 'out' ? 'send' : 'receive']: on }),
    notifs: (dir, on) => actions.setNotifs({ [dir === 'out' ? 'send' : 'receive']: on }),
    apps: (dir, on) => (dir === 'out' ? actions.setApps({ offer: on }) : actions.setPcApps({ on })),
    audio: (dir, on) => actions.setAudio({ [dir === 'out' ? 'send' : 'receive']: on }),
    cursor: (dir, on) => actions.setKvm({ [dir === 'out' ? 'driveOther' : 'beDriven']: on }),
    terminal: (dir, on) => { actions.setTerminal({ [dir === 'out' ? 'allowPc' : 'connectPc']: on }); if (dir === 'in') svc.sshClient.applySettings(); }, // already set: setTerminal sees no change
    files: (dir, on) => actions.setFiles({ acceptDrops: on }),
  };
  // The Multi-device tab's switches (shared/mesh-edges.js): the features this app has an action for.
  const CONTROL_FEATURES = Object.fromEntries(Object.entries(PAIR_FEATURES).filter(([f]) => SYNC_ACTIONS[f]));
  // Per pair (shared/pairsync-mesh.js): every device's pair on its own session; the settings hold the pair of
  // the device the pages show (no ReZume or Remote here).
  {
    const features = CONTROL_FEATURES;
    const KVM_VALUES = ['gestures', 'keyboard', 'speed', 'reverseScroll', 'syncPads'];
    pairSync = require('../../shared/pairsync-mesh.js').pairSyncMesh({
      bus: hub.bus, hub, features, values: PAIR_VALUES, settings: () => settings, save: () => store.saveSettings(settings),
      setFeature: (f, dir, on) => SYNC_ACTIONS[f](dir, on),
      setValue: (k, v) => (k === 'res' ? actions.setStreamMaxHeight(v)
        : KVM_VALUES.includes(k) ? actions.setKvm({ [k]: v }) : actions.setSharingOpts({ [k]: v })),
      peerRole: (pid) => { const x = hub.sessions.get(pid); return x ? x.role : null; },
      peerOs: (pid) => { const x = hub.sessions.get(pid); return x ? x.peerOs : null; },
      onPair: (pid) => consent.changed(pid),
      onAsk: () => pushState(), // a computer asks for a shell here: the Terminal page answers
    });
    // Nicknames (shared/term-names.js): what each computer goes by in `ssh alexfoxtm-twindesk-<name>`, the mesh's list.
    termNames = require('../../shared/term-names.js').termNames({
      bus: hub.bus, mesh, selfId: id.macId, settings: () => settings, save: () => store.saveSettings(settings),
      scope: 'fork', // this Mac build. Windows and Linux omit scope and keep Host twindesk-<name>.
      isPhone: (pid) => { const x = hub.sessions.get(pid); return !!x && P.isPhoneOs(x.peerOs); },
      names: () => Object.fromEntries([[id.macId, id.macName], ...hub.peers({ indirect: true }).filter((d) => !P.isPhoneOs(d.os)).map((d) => [d.id, d.name || ''])]),
      onChange: (ids) => {
        for (const pid of ids) {
          const u = svc.sshClient.byId.get(pid);
          const x = hub.sessions.get(pid);
          if (u && x) u.rename(termNames.alias(pid, x.displayName()));
        }
        pushState();
      },
    });
    svc.setSshAlias((pid, name) => termNames.alias(pid, name));
    for (const [pid, u] of svc.sshClient.byId) { const x = hub.sessions.get(pid); if (x) u.rename(termNames.alias(pid, x.displayName())); }
  }
  // The whole mesh's two-way switches, every device telling the others (shared/mesh-edges.js): the
  // Multi-device tab's matrix. The features whose pair each device's features read (shared/consent.js).
  {
    const known = (pid) => viewPeer(pid) || mesh.known().find((x) => x.id === pid) || {};
    meshLayoutApi = require('../../shared/mesh-layout-api.js').createMeshLayoutApi({
      layoutSync: () => layoutSync,
      consent: () => consent,
      hub,
      syncAction: (f, dir, on) => SYNC_ACTIONS[f] && SYNC_ACTIONS[f](dir, on),
      selfId: id.macId,
      knownIds: () => [id.macId, ...hub.peers().map((p) => p.id)],
    });
    if (localApi) localApi.actions.layout = meshLayoutApi;
    // GET/POST /v1/pair, /v1/audio, /v1/kvm (shared/mesh-control-api.js): the same switches as the tab's
    // matrix, the selected device's through SYNC_ACTIONS and any other device's through consent.
    if (localApi) localApi.actions.control = require('../../shared/mesh-control-api.js').createMeshControlApi({
      hub, consent: () => consent, features: CONTROL_FEATURES,
      syncAction: (f, dir, on) => SYNC_ACTIONS[f] && SYNC_ACTIONS[f](dir, on),
      settings: () => settings, setAudio: (partial) => actions.setAudio(partial),
      kvm: () => svc.kvm, knownIds: () => [id.macId, ...hub.peers().map((p) => p.id)], selfId: id.macId,
    });
    edges = require('../../shared/mesh-edges.js').meshEdges({
      bus: hub.bus, mesh, selfId: id.macId, consent,
      features: ['clipboard', 'notifs', 'audio', 'files', 'cursor', 'terminal', 'apps'].map((key) => ({ key, dirs: { out: !!PAIR_FEATURES[key].out, in: !!PAIR_FEATURES[key].in } })),
      names: (pid) => (pid === id.macId ? id.macName : known(pid).name || ''),
      os: (pid) => (pid === id.macId ? P.OS.MAC : known(pid).os || ''),
      connected: (pid) => { const x = hub.sessions.get(pid); return !!x && x.connected; },
    });
    // The mesh's computers for a phone, read only (shared/mesh-view.js): names, connected, a laptop's battery.
    meshView = require('../../shared/mesh-view.js').onHub({ hub, mesh, selfId: id.macId, name: () => id.macName, os: P.OS.MAC, devLocal: devctl.local, onChange: pushState });
    // Mesh managers (shared/mesh-mgr.js): a Mac can be one (Touch ID unlocks the TwinDesk Professional computers that
    // accepted it) and can be managed for power; it is never unlocked by another.
    mgr = require('../../shared/mesh-mgr.js').onHub({
      hub, mesh, selfId: id.macId, name: () => id.macName, settings: () => settings, save: () => store.saveSettings(settings), devLocal: devctl.local, onChange: pushState,
      wake: (pid) => !!(svc && svc.wake && svc.wake.wake(pid)), wakes: () => Object.keys(((settings.wake || {}).peers) || {}),
    });
    // Touch ID unlocks the computers that accepted this Mac as their manager for Biometric unlock (shared/unlock-client.js).
    unlocker = require('../../shared/unlock-client.js').unlockClient({
      hub, signer: require('../../shared/unlock-client.js').macSigner(svc.helper), settings: () => settings, save: () => store.saveSettings(settings), push: pushState,
      name: (pid) => (pid ? ((hub.peers({ indirect: true }).find((x) => x.id === pid) || {}).name || '') : id.macName),
    });
  }
  // New releases on GitHub: a notification once per version, the menu bar item and About › Updates.
  updates = new Updates({
    // The installed build travels with the version: a tag with an older build (3.3.4-171 over an
    // installed 3.3.4-172) is not an update. ios/ForkBuild.xcconfig is the same build About shows.
    current: installedVersion(app.getVersion(), forkBuild()), platform: 'mac', repo: 'alexfoxtm/TwinDesk', getSettings: () => settings, getLanguage: () => i18n.locale,
    isBusy: () => !!(hub && hub.bus && hub.bus.connectedIds().length), // Install automatically waits until no device is connected
    save: () => store.saveSettings(settings), onChange: pushState,
    onShowModal: showUpdateWindow,
    notify: (title, body, onClick) => {
      if (!Notification.isSupported()) return;
      const n = new Notification({ title, body });
      n.on('click', onClick);
      n.show();
    },
  });
  updates.start();
  Look.applyTheme(nativeTheme, settings.ui.theme);
  nativeTheme.on('updated', () => pushState());
  try { systemPreferences.subscribeNotification('AppleColorPreferencesChangedNotification', () => pushState()); } catch {}
  localsend = require('../localsend.js').setupLocalSend({
    settings: () => settings, save: () => store.saveSettings(settings), pushState: () => { pushState(); fileShelf?.refresh(); }, t, window: () => win,
    name: () => id.macName, receivedDir: () => settings.files.folder || app.getPath('downloads'),
  });
  svc.onModulesChanged = () => localsend.apply();
  setupWeb();
  actions = setupIpc({ getControlWindow: () => win, iosScreen: (pid) => { const k = mesh.known().find((x) => x.id === pid); svc.phoneViews.openCable(pid, (k && k.name) || (k && k.os === P.OS.ANDROID ? 'Phone' : 'iPhone')); }, dbg: () => dbg, applyLocalApi, devctl: () => devctl, chats: () => chats, consent: () => consent, edges: () => edges, pairSync: () => pairSync, termNames: () => termNames, mgr: () => mgr, padShare: () => padShare, unlocker: () => unlocker,
    syncAction: (f, dir, on) => SYNC_ACTIONS[f] && SYNC_ACTIONS[f](dir, on), // the matrix: the selected device's cell is the settings
    // getState can arrive before ready-to-show, including a launch into the menu bar.
    get state() { if (snapshotPending) buildWindowState(); return state; },
    settings, pushState, onLanguage: changeLanguage, onLook: applyLook, t, server: peer, pairing, discovery, link: links, ...svc, hub, layoutSync, autoJoin, phoneHub: loadHub, showFileShelf, openSettingsWindow,
    // From the Settings window: bring the main window forward, on a page or for the tour.
    showMainWindow: (tab) => { if (tab) goTab(tab); else showWindow(); },
    showTour: (what) => {
      showWindow();
      if (!win || win.isDestroyed()) return;
      if (win.webContents.isLoading()) win.webContents.once('did-finish-load', () => !win.isDestroyed() && win.webContents.send('tour', what));
      else win.webContents.send('tour', what);
    },
    login, refreshPermissions, updates, proximityLock });
  tray = new Tray(nativeImage.createFromPath(path.join(__dirname, '..', 'assets', 'trayTemplate.png'))); // "Template": macOS tints it
  hud = new Hud(() => settings);
  for (const f of folderQueue.splice(0)) shareFolder(f); // Share this folder from Finder, before this was up
  if (app.isPackaged) require('../finder').install(); // Finder › Quick Actions › Share with phone
  svc.kvm.on('where', (mode) => {
    // The device the pointer is with (the input peer, docs/mesh-graph.md), not the selected one.
    const ps = svc.kvm.partner ? hub.sessions.get(svc.kvm.partner) : null;
    const name = ps ? ps.displayName() : peer.current ? peer.current.name : { key: 'the other computer' };
    if (mode === 'driving') hud.show('away', { key: settings.kvm.mouse ? 'Using {name}' : 'Typing on {name}', vars: { name } });
    else if (mode === 'driven') hud.show('driven', { key: '{name} is using {me}', vars: { name, me: id.macName } });
    else hud.show('home', { key: 'Back on {me}', vars: { me: id.macName } });
  });
  // Cursor lock: the popup goes where the pointer is (the other computer shows its own while we drive it).
  svc.kvm.on('lock', (on, mode) => {
    if (mode === 'driving' && !(svc.kvm.local && svc.kvm.local.drives(svc.kvm.partner))) return;
    const where = mode === 'driving' ? (peer.current ? peer.current.name : { key: 'the other computer' }) : id.macName;
    hud.show('lock', { key: on ? 'Cursor locked on {name}' : 'Cursor unlocked', vars: { name: where } });
  });
  // The lock key at home: a global shortcut, held while connected (pushState syncs it).
  lockKey = new CL.GlobalLockKey(globalShortcut, () => svc.kvm.toggleLock());
  jumpKeys = new (require('../../shared/jumpkeys.js').GlobalJumps)(globalShortcut, (id) => svc.kvm.jumpTo(id));
  // The ReZume shortcut is its own GlobalJumps (not in the jump map): the tray's Send to, exactly.
  rzKey = new (require('../../shared/jumpkeys.js').GlobalJumps)(globalShortcut, () => {
    const r = svc.rezume();
    if (r) r.push().catch((e) => console.error('[rezume] shortcut: ' + e.message));
  });

  svc.fileClip.on('popup', (kind, text) => hud.show(kind, text));
  svc.pcApps.on('popup', (kind, text) => hud.show(kind, text));
  if (app.isPackaged) app.setAsDefaultProtocolClient('alexfoxtm-twindesk');
  for (const url of linkQueue.splice(0)) handleLink(url);
  // The hotkey's double-tap: the big card "Cursor sharing on/off" (also when the other side switched it).
  svc.kvm.on('linked', (on, here) => {
    const name = peer.current ? peer.current.name : '';
    const key = P.hotkeyName(settings.keys.hotkey);
    const sub = !here && name ? { key: on ? 'Turned on on {name}' : 'Turned off on {name}', vars: { name } }
      : on ? { key: name ? 'With {name}. Double-tap {key} to turn it off' : 'Double-tap {key} to turn it off', vars: { name, key } }
        : { key: 'Double-tap {key} to turn it on', vars: { key } };
    hud.show(on ? 'linkOn' : 'linkOff', { key: on ? 'Cursor sharing on' : 'Cursor sharing off' }, sub);
  });
  svc.filesRelay.notify = (key, vars) => hud.show('driven', { key: key.replace('file(s)', vars.count === 1 ? 'file' : 'files'), vars });
  svc.drop.on('batch', (b) => {
    if (svc.filesRelay.done(b)) return; // a phone's batch for another device: passed on (shared/files-relay.js)
    if (b.kind === 'send' && svc.phonePhoto && svc.phonePhoto.arrived(b.placed, b)) return; // photo: copied; scan: the PDF stays in received files
    if (svc.rz && svc.rz.received(b)) return; // a document taken here with ReZume: it opens
    // The device it came from (dropset.js: b.from), not the selected one.
    const from = b.from ? hub.sessions.get(b.from) : null;
    if (b.kind === 'send') hud.show('driven', { key: b.files === 1 ? 'Received {count} file from {name}' : 'Received {count} files from {name}', vars: { count: b.files, name: from ? from.displayName() : peer.current ? peer.current.name : { key: 'the other computer' } } });
  });
  // Right-click in any window's text field: the standard edit menu (mac/context-menu.js).
  app.on('web-contents-created', (_e, contents) => {
    if (contents.getType && contents.getType() === 'devtools') return; // its own menu
    contextMenu.attach(contents, { Menu });
  });
  createWindow();
  refreshPermissions();
  if (process.env.MACSHARE_DEV_TEST) require('../dev/m2m')({ role: process.env.MACSHARE_DEV_TEST, svc, actions, link: links, pairing, peer });
  // Compare interfaces before spawning /sbin/route. Catch up on the first visible edge.
  let addrKey = '';
  let addrTimer = null;
  let permTimer = null;
  const watching = () => controlWatch.watching(win) || !!settingsWin?.isOpen();
  const noteAddresses = () => {
    const key = interfaces().map((i) => `${i.name}=${i.address}`).join(',');
    if (key === addrKey) return;
    addrKey = key;
    readDefaultIf();
    pushState();
  };
  armPermissions = () => {
    if (!wakePace.permShouldPoll({ visible: watching(), permissions: state.permissions })) {
      clearInterval(permTimer);
      permTimer = null;
    } else if (!permTimer) {
      permTimer = setInterval(refreshPermissions, 3000);
      permTimer.unref();
    }
  };
  onWatchEdge = () => {
    if (!wakePace.addrShouldPoll({ windowWatching: watching() })) {
      clearInterval(addrTimer);
      addrTimer = null;
    } else if (!addrTimer) {
      noteAddresses();
      addrTimer = setInterval(noteAddresses, 5000);
      addrTimer.unref();
    }
    armPermissions();
    refreshBlePace();
  };
  onWatchEdge();
});

// Not on one network: the session through Bluetooth (this Mac advertises; phones and PCs connect),
// and Wi-Fi for files and screens (netlink.js): this Mac joins the other side's Wi-Fi Direct group or
// access point for a while, or, for a phone's screen, its hotspot (the banner asks for it).
let bleOff = false; // General's Turn off Bluetooth on Wi-Fi connections, in effect (bleQuiet)
const bleQuiet = wifiQuiet();

// iPhones and iPads in a session (their Bluetooth link is held through quiet: BleHost hold).
const iosSessions = () => (hub ? hub.sessions.list().filter((s) => s.connected && s.peerOs === P.OS.IOS) : []);
const iosNow = () => iosSessions().length > 0;

// An iPhone or iPad linked over Bluetooth but not in a session (it links only to computers it's
// paired with): invited now and then, which wakes TwinDesk there to come back (its Ble.swift).
let iosInvitedAt = 0;
function inviteIos() {
  if (!svc.ble || bleOff || Date.now() - iosInvitedAt < 20000) return;
  const on = new Set(iosSessions().map((s) => s.id));
  for (const g of svc.ble.list()) {
    if (g.os !== P.OS.IOS || on.has(g.id)) continue;
    iosInvitedAt = Date.now();
    svc.ble.invite(g.id);
  }
}
function setupNet() {
  const { safeStorage } = require('electron');
  svc.companionAdvertise = new (require('../companion-advertise').CompanionAdvertise)({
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
    // …but advertising until every iPhone or iPad in a session has linked (another device's link
    // kept it silent: an iPhone paired over Wi-Fi never found it, and fell back to nothing).
    holdAds: () => iosSessions().some((s) => !svc.ble.list().some((g) => g.id === s.id)),
  });
  svc.ble.on('change', pushState);
  // PCs nearby that aren't on this network (not paired yet: they haven't connected to say hello).
  // Looked for only while there's no session; Invite asks one to connect.
  svc.bleLook = new BleLook({ helper: svc.helper, self: () => ({ id: id.macId, name: id.macName.slice(0, 40), os: P.OS.MAC }) });
  svc.bleLook.on('change', pushState);
  let bleTimer = null;
  let bleEvery = 0;
  refreshBlePace = () => {
    if (quitting) return;
    // The session on the same Wi-Fi a while (General's Turn off Bluetooth on Wi-Fi connections,
    // blepolicy.js wifiQuiet): no advertising, its pipes and the session's Bluetooth fallback closed;
    // back as it was when the session ends.
    // Cursor › Mouse and keyboard over Bluetooth (#158, shared/bleinput.js): the sessions we host send the
    // pointer and keys on their Bluetooth socket beside the network one, which then stays up. (The Mac
    // dials over the network only, so a session it dialled has no Bluetooth to use.)
    server.bleInput = settings.net.bleInput === true ? require('../../shared/bleinput.js') : null;
    const off = bleQuiet({ on: settings.net.bleWifiOff !== false && settings.net.bleInput !== true, current: () => peer.current, onGroup: () => !!svc.net && svc.net.onGroup });
    if (off !== bleOff) {
      bleOff = off;
      console.log(`[ble] ${off ? 'off: the session is on the same Wi-Fi' : 'on again'}`);
      svc.ble.apply();
      pushState();
    }
    else if (off) svc.ble.apply(); // an iPhone linked or gone while quiet: held or stopped (hold)
    svc.bleLook.look(settings.net.blePc === true && !peer.current);
    inviteIos();

    // Keep the short tick through wifiQuiet's settle period, even with no visible window.
    const c = peer.current;
    const settling = c && !bleOff && settings.net.bleWifiOff !== false && !server.bleInput
      && c.transport !== 'ble' && !svc.net?.onGroup && !/^(127\.|::1$|::ffff:127\.)/.test(String(c.address || ''));
    const ms = wakePace.bleIntervalMs({
      peerConnected: !!c, windowWatching: controlWatch.watching(win) || !!settingsWin?.isOpen(), bleSettled: !settling,
    });
    if (bleEvery === ms) return;
    clearInterval(bleTimer);
    bleEvery = ms;
    bleTimer = setInterval(refreshBlePace, ms);
    bleTimer.unref();
  };
  peer.on('client', refreshBlePace);
  peer.on('closed', refreshBlePace);
  peer.on('transport', refreshBlePace);
  discovery.extra = {
    list: () => {
      const out = svc.ble.list();
      for (const d of svc.bleLook.list()) if (d.os !== P.OS.MAC && !out.some((x) => x.id === d.id)) out.push(d); // a Mac can't come through Bluetooth to a Mac
      return out;
    },
    invite: (devId) => svc.ble.invite(devId) || svc.bleLook.invite(devId),
  };
  const wifi = (cmd, args, ms) => svc.helper.request(cmd, args, ms);
  // The net hook's own peer (not the facade): the selected device's, kept while Wi-Fi is being set up or
  // used for it, so a crossing doesn't cut a transfer through the network it was moved onto (hub.netId).
  const netPeer = new (require('./phones').ScopedPhonePeer)(hub, server, null);
  hub.netId = null;
  // Each device's last net.caps (what it can do to leave Bluetooth): the hook gets it when it binds there.
  const netCaps = new Map();
  hub.bus.on(P.T.NET_CAPS, (m, from, source, ws) => {
    if (staleSocket(hub.bus, from, ws)) return; // a replaced socket does not update the saved caps
    netCaps.set(from, m);
  });
  hub.bus.onPeer('closed', (pid) => netCaps.delete(pid));
  svc.net = new NetLink({
    os: P.OS.MAC,
    send: (m) => netPeer.sendNow(m),
    current: () => {
      const c = netPeer.current;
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
    hotspot: (why, peerOs) => peerOs === P.OS.ANDROID && why !== 'files' && why !== 'user',
    cable: () => {
      const c = netPeer.current;
      return !!c && c.os === P.OS.ANDROID && !!svc.wired && svc.wired.toCable(c.deviceId);
    },
  });
  svc.net.on('change', () => {
    if (svc.net.state === 'hotspot') showWindow();
    pushState();
  });
  svc.net.on('change', refreshBlePace);
  svc.net.on('dropped', () => settings.sharing.on && actions.setSharing(false)); // Bluetooth can't carry the screen
  hub.netHold = (m) => svc.net.holdOut(m, (x) => netPeer.sendNow(x)); // files wait for Wi-Fi, on any route to it
  hub.netTap = (m) => svc.net.onMessage(m); // every message of the net hook's device (net.*)
  netPeer.fx.active = () => svc.net.touch('files'); // fast files on a link made for them keep it up, as file.chunk does
  netPeer.on('client', () => svc.net.started());
  netPeer.on('closed', () => svc.net.ended());
  // Bound to a device: the selected one, unless it's busy with another (hosting, joining, asking).
  const netBusy = () => ['asking', 'hosting', 'joining', 'joined', 'hotspot'].includes(svc.net.state);
  const bindNet = (pid) => {
    if (netPeer.id === pid) return;
    netPeer.bind(pid); // 'closed' for the one it leaves, 'client' for the next
    hub.netId = pid;
    if (pid && netCaps.has(pid)) svc.net.onMessage(netCaps.get(pid));
  };
  hub.on('selected', (pid) => { if (!netBusy() || !netPeer.current) bindNet(pid || null); });
  svc.net.on('change', () => setImmediate(() => { if (!netBusy() && netPeer.id !== (hub.selectedId || null)) bindNet(hub.selectedId || null); })); // done: the selection's again
  hub.bus.onPeer('closed', (pid) => { if (pid === netPeer.id && hub.selectedId && hub.selectedId !== pid) bindNet(hub.selectedId); });
  bindNet(hub.selectedId || null);
  netPeer.on('transport', () => {
    pushState();
    if (!svc.smb.onBle) svc.smb.mountPc(); // on Wi-Fi now: the PC's folder too
  });
  svc.smb.wifi = (on) => (on ? svc.net.need('smb') : Promise.resolve(svc.net.release('smb')));
  // The phone's screen or an app window asked for while on Bluetooth: its hotspot, then the window.
  // The request is bound to the phone whose own views asked, never to whichever phone is active.
  let pendingView = null;
  const pendingLive = (p) => {
    const c = p && p.owner && p.owner.link && p.owner.link.current;
    if (!c || c.deviceId !== p.deviceId) return false;
    if (p.v.notified && p.owner.views.notified !== p.v.notified) return false; // that click already retired
    if (!p.pairId) return true; // an older session without a pairing value: still bound to the phone
    return c.pairId === p.pairId && p.owner.views.pairLive(p.deviceId, p.pairId) === true; // the same proof as the click
  };
  svc.phoneViews.onNoAdb = (v) => {
    const owner = v && v.deviceId ? svc.phone.unit(v.deviceId) : null;
    const c = owner && owner.link && owner.link.current;
    if (!c || c.transport !== 'ble' || c.os !== P.OS.ANDROID) return false;
    // svc.net asks netPeer's phone, so only that phone's own window may wait on it.
    const nc = netPeer.current;
    if (netPeer.id !== v.deviceId || !nc || nc.deviceId !== v.deviceId) return false;
    pendingView = { v, owner, deviceId: v.deviceId, pairId: c.pairId || '' };
    svc.net.need('phone').then((ok) => !ok && (pendingView = null));
    return true;
  };
  // The same click, resumed: its user check and launch binding run on its own phone's stack.
  const resumePending = () => {
    if (!pendingView || !pendingView.owner.bridge.serial) return;
    const p = pendingView;
    if (!pendingLive(p)) { pendingView = null; return; }
    pendingView = null;
    if (p.v.notified) p.owner.views.resumeNotified(p.v.notified);
    else if (p.v.kind === 'app') p.owner.views.openApp(p.v.app, p.v.title,
      p.v.appUser != null ? { deviceId: p.v.appDeviceId, pairId: p.v.appPairId, posterUser: p.v.appUser } : null);
    else p.owner.views.openScreen();
  };
  // A phone leaving, a takeover or a Forget cancels the wait at once, not at the next bridge event.
  svc.phone.on('change', () => { if (pendingView && !pendingLive(pendingView)) pendingView = null; else resumePending(); });
  pairing.on('change', () => {
    if (pendingView && !pendingLive(pendingView)) pendingView = null;
    for (const u of svc.phone.all) u.views.recheckNotified();
  });
  svc.onPhoneBridge = resumePending; // every phone's bridge (onUnit), not the one active at setup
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
// The phones' side of Calls, Messages and Media (shared/phonehub.js): what any phone says (PhoneDir), and
// what's sent goes to the active phone (the Phone pages' one), as Windows' and Linux's phone-link.js do.
// On the selected device's peer, a phone that wasn't selected rang, texted and played unheard (#313).
const phonesLink = {
  on: (ev, fn) => { svc.phoneDir.on(ev, fn); return phonesLink; },
  get current() { return svc?.phone?.active?.link.current || null; },
  sendToClient: (m) => { const u = svc?.phone?.active; return !!u?.link.current && u.link.sendToClient(m); },
};

function setupHub() {
  const anyOn = () => settings.hub.calls || settings.hub.messages || settings.hub.media || settings.hub.files || settings.hub.shareServe || settings.hub.tether || settings.hub.phoneNet || !!(settings.drive.folders || []).length || (Array.isArray(settings.hub.sharedFolders) && settings.hub.sharedFolders.some((s) => s?.devices?.length));
  phonesLink.on('client', (ctx) => P.isPhoneOs(ctx.os) && !phoneHub && anyOn() && loadHub());
  // The phone shares a folder: loaded for it (its listener comes with it, so this one passes it on).
  phonesLink.on(`t:${P.T.SHARE_OFFER}`, (m, ctx) => ctx && P.isPhoneOs(ctx.os) && !phoneHub && loadHub().share && phoneHub.share.onOffer(m));
  phonesLink.on(`t:${P.T.SHARE_SET}`, (m, ctx) => ctx && P.isPhoneOs(ctx.os) && !phoneHub && loadHub().share && phoneHub.share.act('serve', { on: !!m.serve }));
  const { phoneOwner, samePhoneOwner } = require('../../shared/phonehub-link.js');
  for (const [type, feature] of [['tether.state', 'tether'], ['phonenet.state', 'phoneNet']]) {
    phonesLink.on(`t:${type}`, (m, ctx, ws) => {
      if (!phoneHub && ctx?.os === P.OS.ANDROID && m.can === true
          && samePhoneOwner(phoneOwner(phonesLink.current), phoneOwner(ctx, ws))) {
        loadHub()[feature]?._state(m);
      }
    });
  }
}

let callwin = null;
// Share this folder from Finder's Quick Action (shared/foldermenu.js, mac/finder.js): alexfoxtm-twindesk://share-folder?h=….
function shareFolder(dir) {
  if (folders) folders.ask(dir); // the sheet: which devices (shared/folders-host.js)
}

function loadHub() {
  if (phoneHub) return phoneHub;
  const { PhoneHub } = require('../../shared/phonehub.js');
  // One phone at a time, the active one, kept while it has a call (shared/phonehub-link.js, step 4).
  const hubLink = require('../../shared/phonehub-link.js').hubLink({
    phones: phonesLink, ctxOf: (id) => svc.phoneDir.ctxOf(id), sendTo: (id, m) => svc.phoneDir.hub.bus.send(id, m), held: () => !!(phoneHub && phoneHub.call),
  });
  const hub = new PhoneHub({
    photoTempName: 'AlexfoxtmTwinDesk Photos',
    server: hubLink, getSettings: () => settings, save: () => store.saveSettings(settings),
    audio: (opts) => require('../callaudio.js').create({ helper: svc.helper, ...opts }), // the calls' sound over Bluetooth
    send: (paths, batch) => { // Files: into a folder on the phone (the one the page shows, not the selected device)
      const c = phonesLink.current;
      const f = svc.fileSend && c && svc.fileSend.unit(c.deviceId);
      return !!(f && f.sendBatch(paths, 'send', batch));
    },
    shareSheet: (paths) => new (require('electron').ShareMenu)({ filePaths: paths }).popup(win && !win.isDestroyed() ? { browserWindow: win } : {}), // Photos › Share
    savePhotoAs: require('../photo-save-as.js').action(svc.drop, () => win, t),
    choose: () => dialog.showOpenDialog(win && !win.isDestroyed() ? win : undefined, { properties: ['openFile', 'openDirectory', 'multiSelections'] })
      .then((r) => (r.canceled ? [] : r.filePaths)),
    mediaAlert: require('../photoalert.js').photoAlerts({ Notification, t, open: goTab }), // Photos › Notify about new photos and videos
    tether: { adb: svc && svc.phone.bridge.adb, cableSerial: (id) => svc && svc.wired && svc.wired.cableSerial(id) }, // Internet over USB (shared/tether.js)
    phoneNet: { sysProxy: null, stateFile: path.join(app.getPath('userData'), 'phonenet-proxy.json') }, // the phone's internet here (shared/phonenet.js, #361)
    // Photo backup (Photos › settings, off): loaded only while it's on (shared/photo-backup.js).
    backup: {
      file: path.join(app.getPath('userData'), 'photo-backup.json'), pictures: app.getPath('pictures'), receiver: () => svc.drop,
      trash: (p) => require('electron').shell.trashItem(p), reveal: (d) => require('electron').shell.openPath(d),
      chooseFolder: () => require('electron').dialog.showOpenDialog(win && !win.isDestroyed() ? win : undefined, { properties: ['openDirectory', 'createDirectory'] }).then((r) => (r.canceled ? '' : r.filePaths[0])),
    },
    share: { // shared folders with the phone (shared/foldershare.js)
      mounter: require('../phonedrive').mounter, adb: svc && svc.phone.bridge.adb, serialOf: (id) => svc && svc.wired && svc.wired.serialOf(id),
      chooseFolder: () => dialog.showOpenDialog(win && !win.isDestroyed() ? win : undefined, { properties: ['openDirectory', 'createDirectory'] }).then((r) => (r.canceled ? '' : r.filePaths[0])),
      defaultFolder: path.join(require('os').homedir(), 'AlexfoxtmTwinDesk'),
      tls: () => server && server.tls, // served with the session's certificate, which the phone pinned
      wifi: (on) => (!svc.net ? Promise.resolve(false) : on ? svc.net.need('folder') : Promise.resolve(svc.net.release('folder'))), // through Bluetooth
    },
  });
  phoneHub = hub;
  require('../../shared/asked-send.js').wireAsked(hub, svc.drop); // Photos/Files › Save comes back as one Send (#239)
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
    callwin = callwin || require('../../shared/callwin.js');
    callwin.update(hub, { corner: 'top', open: goTab, getLanguage: () => i18n.locale });
  };
  hub.on('call', popup);
  // CallMedia is the only call pause here. It checks who paused the music.
  // A notification sound pauses only while Calls › Pause is on, and it does not play over a call.
  const callHolds = () => settings.hub.calls && settings.hub.callPause === true && !!(hub.call && (hub.call.state === 'ringing' || hub.call.state === 'offhook'));
  const callPause = new (require('../../shared/callpause.js').CallPause)({ media: () => pcNowRef && pcNowRef.media, soundOn: () => settings.hub.callPause === true, blocked: callHolds });
  if (svc.notifs) svc.notifs.on('sound', () => callPause.onNotifSound());
  if (svc.notifs) svc.notifs.on('sound-shown', (id) => callPause.onNotifShown(id));
  if (svc.notifs) svc.notifs.on('sound-gone', (id) => callPause.onNotifGone(id));
  const callMedia = new (require('../../shared/callmedia.js').CallMedia)(hub);
  peer.route.onState(() => callMedia.refresh()); // also sees socket changes on the same route
  app.on('before-quit', () => callMedia.reset());
  hub.on('change', popup);
  hub.on('call', () => hubLink.refresh()); // a call that ended lets it go to the active phone
  if (svc.phone) svc.phone.on('change', () => hubLink.refresh()); // another phone active
  if (hubLink.current) hub.started();
  return hub;
}

// The window on one page (the call window's name opens Calls).
function goTab(tab) {
  if (TABS.includes(tab)) settings.ui.tab = tab; // a window made now opens there
  showWindow();
  if (win && !win.isDestroyed()) win.webContents.send('go', tab);
}

app.on('second-instance', showWindow);
// Finder's Share this folder (mac/finder.js); before the window and the services exist it waits.
let folderQueue = [];
// Finder › Send with TwinDesk (mac/finder.js): one URL per item; those that come together go together, and the
// window asks which devices (shared/ui-feed.js, UI.pickDevices).
let sendBatch = [];
let sendTimer = null;
function askSend() {
  sendTimer = null;
  const paths = sendBatch.splice(0);
  if (!paths.length || !win || win.isDestroyed()) return;
  showWindow();
  win.webContents.send('sendPick', paths);
}
app.on('open-url', (e, url) => {
  const item = FolderMenu.sendFromUrl(url);
  if (item !== null) {
    e.preventDefault();
    if (item) { sendBatch.push(item); clearTimeout(sendTimer); sendTimer = setTimeout(askSend, (!settings || !win) ? 3000 : 400); }
    return;
  }
  const folder = FolderMenu.fromUrl(url);
  if (folder === null) return;
  e.preventDefault();
  if (!folder) return;
  if (!settings || !hud) folderQueue.push(folder);
  else shareFolder(folder);
});
// TwinDesk Web in Multi-device: the same server, pairings and pages as the one-to-one app (one
// userData), with this Mac's screen mirrored (Extend stays the mesh's), its sound, input and the rest.
function setupWeb() {
  const { ipcMain, shell } = require('electron');
  const { SMB_USER, SMB_SHARE } = require('../smb');
  const { startWeb } = require('../../shared/web/webwire.js');
  const { Input } = require('../input');
  const { PhoneRemote } = require('../../shared/phone-remote.js');
  const { DevLocal } = require('../../shared/devlocal.js');
  const apple = (c) => !!c && ['ios', 'ipados', 'mac'].includes(c.os);
  const save = () => store.saveSettings(settings);
  web = startWeb({
    dir: app.getPath('userData'), root: path.join(__dirname, '..', '..'), t,
    settings: () => settings, save, pushState,
    self: () => ({ id: id.macId, name: id.macName, os: 'mac', version: app.getVersion() }),
    receivedDir: () => settings.files.folder || app.getPath('downloads'),
    reserveWrite: require('../drop.js').reserveFileWrite,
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
    capture: { audio: 'helper', hub: svc.hub, worklet: path.join(__dirname, '..', 'pcm-worklet.js') },
    extend: null,
    screenPicker: {
      offer: (allow) => svc.displays.viewerOffer(settings.sharing.remote !== false, allow.extend),
      look: () => svc.spaceLook.current(),
      refresh: (view, still) => svc.spaceLook.refresh({ view, still, force: true }),
      desktopControl: () => settings.web.control !== false && svc.input.enabled(),
      space: (msg, ctx) => svc.spaces.enqueue(msg, ctx),
      initialTarget: (id) => svc.displays.byId(id) || svc.displays.mirrorTarget(),
      unnamedSourceFence: (display) => svc.displays.unnamedSourceFence(display),
      target: (id, instance) => {
        const d = svc.displays.byId(id);
        return d?.extraInstance === instance ? d : null;
      },
      async resolve(choice, owner, still) {
        if (choice.mode === 'virtual') {
          await svc.displays.hold(owner, true, true);
          return svc.displays.virtualTarget();
        }
        if (choice.displaySlot != null) return svc.displays.startViewerSlot(choice.displaySlot, save, owner, still);
        return svc.displays.byId(choice.displayId);
      },
      release(owner) {
        svc.displays.holdExtra(owner, null);
        svc.displays.hold(owner, false);
      },
    },
    input: (bus, target) => new Input(bus, svc.helper, { target: () => target() }, {
      webScreen: true,
      enabled: () => settings.web.control !== false && (!svc.kvm || svc.kvm.mode === 'home'),
      swapKeys: () => !apple(bus.current) && settings.keys.swapCtrlCmd !== false,
    }),
    remote: (bus, getSettings) => new PhoneRemote({ server: bus, helper: svc.helper, getSettings, atHome: () => !svc.kvm || svc.kvm.mode === 'home', onChange: pushState,
      padNote: 'Real gamepad isn’t on the Mac: the gamepad’s buttons work as keys' }),
    deck: svc.deck ? (bus) => svc.deck.web(bus) : null, // the Deck module off: TwinDesk Web shows none
    notifs: svc.notifs,
    devLocal: (devctl && devctl.local) || new DevLocal(),
    smbInfo: () => {
      const c = settings.smb;
      const pw = c.sharing && svc.smb.password ? svc.smb.password() : '';
      if (!pw) return { on: false };
      const host = web ? web.hub.host : require('os').hostname();
      return { on: true, host, share: SMB_SHARE, user: SMB_USER, password: pw, path: c.folder || path.join(require('os').homedir(), 'AlexfoxtmTwinDesk'), url: `smb://${host}/${SMB_SHARE}` };
    },
    share: {
      view: () => {
        const v = svc.smb.view;
        return { on: !!settings.smb.sharing, busy: v.shareBusy ? 'setup' : '', error: v.shareError || '', folder: settings.smb.folder || v.defaultFolder, name: SMB_SHARE, user: SMB_USER };
      },
      set: (on) => (on ? svc.smb.startSharing() : svc.smb.stopSharing()),
      async choose(folder) {
        if (settings.smb.sharing) await svc.smb.stopSharing();
        settings.smb.folder = folder;
        save();
        svc.smb.startSharing(folder);
      },
    },
    key: (code) => {
      svc.helper.send('inject', { ev: { t: P.T.K_KEY_DOWN, code } });
      svc.helper.send('inject', { ev: { t: P.T.K_KEY_UP, code } });
    },
    fileClip: svc.fileClip && svc.fileClip.offerLocal ? svc.fileClip : null,
  });
  if (svc.smb.on) svc.smb.on('change', () => web.hub.running && web.hub._all(web.hub._mount()));
  for (const [name, fn] of Object.entries(web.actions)) ipcMain.on(name, (_e, arg) => fn(arg));
}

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
// window's menu has no Settings item.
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
app.on('before-quit', () => {
  if (!forceQuit) {
    forceQuit = setTimeout(() => { console.log(`[app] still running ${FORCE_QUIT_MS / 1000} s after quitting: exiting`); app.exit(0); }, FORCE_QUIT_MS);
    forceQuit.unref();
  }
  if (phoneHub && phoneHub.phoneNet) phoneHub.phoneNet.close(); // this computer's proxy as it was (shared/phonenet.js)
  proximityLock?.shutdown();
  if (web) web.shutdown();
  if (svc && svc.batteryAlerts) svc.batteryAlerts.reset();
  if (svc && svc.disconnectAlerts) svc.disconnectAlerts.reset();
  if (svc && svc.mic) svc.mic.shutdown();
  fileShelf?.shutdown();
  quitting = true;
  if (svc && svc.phone) svc.phone.shutdown();
  if (svc && svc.phoneDrive) svc.phoneDrive.shutdown();
  if (svc && svc.wired) svc.wired.stop();
  if (svc) svc.shutdown(); // KVM home first, so the helper releases input
  if (discovery) discovery.stop();
  if (links) links.close();
  if (server) server.close();
});
