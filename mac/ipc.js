// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Actions from the control window (and the menu bar): validate, save settings, apply.
'use strict';

const { ipcMain, shell, app, dialog, clipboard, Menu, systemPreferences } = require('electron');
const { pathToFileURL } = require('node:url');
const P = require('../shared/protocol.js');
const CL = require('../shared/cursorlock.js');
const emergencyShortcut = require('./emergency-shortcut');
const Portals = require('../shared/cursor-portals.js');
const { LINKS: ABOUT_LINKS } = require('../shared/about.js');
const LINKS = {
  ...ABOUT_LINKS,
  github: 'https://github.com/alexfoxtm/TwinDesk',
  releases: 'https://github.com/alexfoxtm/TwinDesk/releases',
  upstream: 'https://github.com/InukaAsith/TwinDesk/releases',
};
const store = require('./store');
const { isIPv4 } = require('./discovery');
const { historyOpenItem } = require('./clipboard-history.js');
const { createLocationRequest } = require('./location-permission');
const { planConnect, settleConnect, sessionIsUp } = require('./connect-plan');

const INVITE_WAIT_MS = 1500; // an invited Mac dials when idle; if it doesn't, a two-way pair follows up with an authenticated dial
const PRESS_MS = 15 * 1000; // matches mac/link.js: a Connect press expires by the wall clock across sleep

const SETTINGS_URLS = {
  camera: 'x-apple.systempreferences:com.apple.preference.security?Privacy_Camera',
  microphone: 'x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone',
  screen: 'x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture',
  accessibility: 'x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility',
  inputMonitoring: 'x-apple.systempreferences:com.apple.preference.security?Privacy_ListenEvent',
  localNetwork: 'x-apple.systempreferences:com.apple.preference.security?Privacy_LocalNetwork',
  automation: 'x-apple.systempreferences:com.apple.preference.security?Privacy_Automation',
  fullDisk: 'x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles',
  bluetooth: 'x-apple.systempreferences:com.apple.preference.security?Privacy_Bluetooth',
  location: 'x-apple.systempreferences:com.apple.preference.security?Privacy_LocationServices',
  extensions: 'x-apple.systempreferences:com.apple.ExtensionsPreferences?Sharing',
};
const TABS = ['phone', 'overview', 'connection', 'mirror', 'papps', 'calls', 'messages', 'media', 'pfiles', 'share', 'receive', 'cursor', 'keyboard', 'activity', 'clipboard', 'notifications', 'files', 'mount', 'terminal', 'audio', 'camera', 'remote', 'deck', 'apps', 'rezume', 'multi', 'web', 'airplay', 'iossign', 'drop', 'general', 'about'];

const bool = (v) => !!v;
const clamp = (lo, hi, dflt) => (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : dflt;
};
const oneOf = (list, dflt) => (v) => (list.includes(v) ? v : dflt);
const devId = (v) => (typeof v === 'string' ? v.slice(0, 200) : ''); // an audio device's id (shared/mic.js)
// A global shortcut: at least Control, Option or Command, plus one key (Electron accelerator).
const KEY = /^(?:(?:Control|Alt|Shift|Command)\+){1,4}(?:[A-Z0-9]|F(?:[1-9]|1[0-9]|2[0-4])|Space|Tab|Backspace|Delete|Enter|Up|Down|Left|Right|[`\-=[\];',./\\])$/;
const accel = (dflt) => (v) => (typeof v === 'string' && KEY.test(v) && /Control|Alt|Command/.test(v) ? v : dflt);

// Allowed keys and their validators, per settings group.
const SCHEMA = {
  virtual: { enabled: bool, width: (v) => Math.round(clamp(640, 3840, 1920)(v)), height: (v) => Math.round(clamp(480, 2160, 1080)(v)), hiDPI: bool, hz: oneOf([30, 60], 60) },
  kvm: {
    pcSide: oneOf(P.SIDES, 'right'), mouse: bool, keyboard: bool, driveOther: bool, beDriven: bool,
    scrollSpeed: store.validScrollSpeed, resistancePx: (v) => Math.round(clamp(0, 400, 120)(v)), crossingModifier: oneOf(['', 'Command', 'Control', 'Alt', 'Shift'], ''), stayFullscreen: bool, speed: clamp(0.25, 4, 1), reverseScroll: bool, hotkeySwitch: bool, linked: bool, gestures: bool, ble: bool, syncPads: bool, shakeHome: bool, portalsOn: bool,
  },
  keys: { swapCtrlCmd: bool, hotkey: oneOf(P.HOTKEYS, 'AltRight'), lockKeys: (v) => CL.validKeys(v, CL.DEFAULT_KEYS.mac), emergencyKeys: emergencyShortcut.valid, modMap: v => require('../shared/modmap.js').clean(v, true), presets: require('../shared/key-presets').clean },
  app: { openAtLogin: bool, keepAwake: bool, keepAwakeAlways: bool, hud: bool, inputProtocol: oneOf(['udp', 'tcp'], 'udp'), keepPinging: bool, localApi: bool, lockTogether: bool },
  updates: { auto: bool, skipped: (v) => (typeof v === 'string' ? v.slice(0, 40) : ''), install: bool },
  audio: { send: bool, receive: bool, muteLocal: bool, engine: oneOf(['helper', 'system'], 'helper'), volume: clamp(0, 1, 1), phoneMedia: bool, playOne: bool, micSend: bool, micReceive: bool, micDevice: devId, micOut: devId, routes: (v) => require('../shared/sound-route.js').normRoutes(v), sync: bool }, // mic*: shared/mic.js; routes, sync: the mixer (shared/sound-route.js)
  terminal: { allowPc: bool, connectPc: bool },
  files: { acceptDrops: bool, reveal: bool, dragEdge: bool, shelf: bool, outboxHours: oneOf([0, 1, 24, 168], 24), clipReceived: bool, plain: bool, shortcuts: bool, copyKeys: accel('Control+Alt+C'), pasteKeys: accel('Control+Alt+V') },
  notifs: { send: bool, receive: bool, hideText: bool, batteryAlerts: bool, disconnectAlerts: bool, otpShortcut: require('./otp-shortcut.js').validOtpShortcut, typeKeys: (v) => CL.validKeys(v, '') },
  smb: { connectPc: bool },
  apps: { offer: bool, onVirtual: bool, moveWindows: bool, moveKey: oneOf(['ControlRight', 'ControlLeft', 'ShiftRight', 'ShiftLeft', 'AltRight', 'AltLeft', 'MetaRight', 'MetaLeft'], 'MetaRight') }, // moveWindows: Apps › Move windows (movewin.js)
  receive: { on: bool, fullScreen: bool, input: bool, framegen: bool },
  sharing: { remote: bool, pace: oneOf(['fast', 'smooth', 'steady'], 'fast'), codec: oneOf(['h264', 'h265'], 'h264'), fps: oneOf([0, 30, 60], 0) },
  papps: { on: bool },
  phone: { controls: oneOf(['top', 'bottom'], 'top'), sound: bool, bitrateMbps: (v) => Math.round(clamp(2, 40, 8)(v)), maxSize: oneOf([0, 1920, 1600, 1280, 1024], 0), wallpaper: bool, input: oneOf(['adb', 'phone'], 'adb'), inputPicked: bool, mirror: oneOf(['auto', 'adb', 'native'], 'auto'), soundVia: oneOf(['auto', 'adb', 'native'], 'auto'), enterSends: bool, enterAll: bool, arrowSwipe: bool, hover: bool, uhid: bool, direct: bool, lowLatency: bool, keepPanelOff: bool },
  mount: { on: bool },
  clipboard: {
    enabled: bool, send: bool, receive: bool, mode: oneOf(['switch', 'instant'], 'instant'),
    skipConcealed: bool, skipApps: require('./skip-apps.js').cleanSkipApps, maxKB: oneOf([16, 64, 256], 256), historySize: (v) => Math.round(clamp(0, 100, 20)(v)), historyPaused: bool, historyToTop: bool, images: bool, queue: bool, queueLatest: bool, // historyPaused, historyToTop: Recent's rules (mac/clipboard-history.js)
  },
};

// The saved host (link.js) whose word Connect / Take over shows: in use, asleep, or it let us go. None after
// our own Disconnect, which is about no host in particular, nor once that host is forgotten.
function shownHost(link) {
  const said = link.stopped ? link.stopped.why !== 'local' : link.asleep || link.busyBy;
  return (said && link.hosts.find((h) => h.id === link.saidBy)) || null;
}

function setupIpc(ctx) {
  require('../shared/preset-input').registerRecorder(ipcMain, ctx.kvm);
  const { settings, pushState } = ctx;
  const t = ctx.t || ((text) => text);

  function save() {
    store.saveSettings(settings);
    pushState();
  }

  function setGroup(group, partial) {
    const schema = SCHEMA[group];
    for (const [k, v] of Object.entries(partial || {})) if (schema[k]) {
      const value = schema[k](v);
      const remoteChanged = group === 'sharing' && k === 'remote' && (settings.sharing.remote !== false) !== value;
      settings[group][k] = value;
      // Remote off and on can share one queued publication. Report each change at the write.
      if (remoteChanged) ctx.stream.emit('sharing-remote', value);
    }
    save();
  }

  // "Connect by address" / Pair on a found device: a computer that dials us is invited,
  // a computer this Mac dials (a Mac, Windows or Linux host) is dialled.
  const connect = ctx.state.connect;
  const report = (message, error = false, pending = null, messageKey = '', messageVars = {}) => {
    Object.assign(connect, { busy: false, message, error, pending, messageKey, messageVars });
    pushState();
  };
  const up = (id) => sessionIsUp(id, {
    current: ctx.server && ctx.server.current,
    guest: ctx.link && ctx.link.ctx,
  });
  // The pending "Asked … / Connecting …" hint ends when that device's session is up.
  // One tracked timer and sequence number cover both discovery lookup and the invite follow-up,
  // preserving pressedAt so a superseded, interrupted, or slept-past Connect never fires late.
  let pendingConnect = null; // { id, timer }
  let connectSeq = 0;
  const pressLive = (at) => { const age = Date.now() - at; return age >= 0 && age < PRESS_MS; };
  const dropPending = (id) => {
    connectSeq++;
    if (!id || (ctx.pairing && ctx.pairing.expected && ctx.pairing.expected.id === id)) ctx.pairing?.clearExpect?.();
    if (connect.busy) report(''); // connectSeq just cancelled its lookup, whoever this was for
    if (ctx.link && !ctx.link.authed && ctx.link.takeover && (!id || ctx.link.pressedId === id)) {
      ctx.link.takeover = false;
      ctx.link.pressedId = null;
      ctx.link.given = null;
      ctx.link.retired = null;
    }
    if (!pendingConnect || (id && pendingConnect.id !== id)) return;
    clearTimeout(pendingConnect.timer);
    pendingConnect = null;
  };
  const dialHost = (prefer, pressedAt = Date.now(), expectedCurrent = undefined) => {
    dropPending();
    if (!pressLive(pressedAt)) return;
    // Switching from a device connected to us: release it and reserve the chosen host on link at once,
    // so link.poke() on the close dials that host rather than whichever discovery sees first.
    const srv = ctx.server && ctx.server.server;
    const cur = (srv && srv.current) || null;
    if (expectedCurrent !== undefined && cur && cur !== expectedCurrent) return;
    if (cur) srv.release();
    ctx.link.connect(true, prefer, pressedAt);
  };
  // Its hello is taken, but the welcome still waits for our files engine (server.js authenticate, up to 1.5 s).
  const arriving = (id) => [...(ctx.server.server?.sockets || [])].some((c) => !c.authed && !c.released && c.pendingId === id);
  const dialAfterInvite = (target, pressedAt, hadCurrent, waits = 2) => {
    const { id } = target;
    if (pendingConnect) { clearTimeout(pendingConnect.timer); pendingConnect = null; }
    const timer = setTimeout(() => {
      if (!pendingConnect || pendingConnect.timer !== timer) return;
      pendingConnect = null;
      if (!pressLive(pressedAt)) return;
      if (up(id) || ctx.link.pairState || !ctx.link.hosts.some((h) => h.id === id)) return;
      const cur = (ctx.server && ctx.server.server && ctx.server.server.current) || null;
      const guest = (ctx.link && ctx.link.ctx) || null;
      if ((cur && cur !== hadCurrent.server) || (guest && guest !== hadCurrent.guest)) return;
      if (waits > 0 && arriving(id)) return dialAfterInvite(target, pressedAt, hadCurrent, waits - 1);
      dialHost(target, pressedAt, hadCurrent.server);
    }, INVITE_WAIT_MS);
    if (timer.unref) timer.unref();
    pendingConnect = { id, timer };
  };
  ctx.server.on('client', (client) => {
    dropPending(); // any session taking ownership (the invited peer or another device) cancels a pending dial
    const next = settleConnect(connect, client);
    if (!next) return;
    Object.assign(connect, next);
    pushState();
  });
  if (ctx.link && typeof ctx.link.on === 'function') ctx.link.on('welcome', () => dropPending());
  async function connectTo(dev, address, pressedAt = Date.now()) {
    const { link, discovery, pairing } = ctx;
    const hadCurrent = {
      server: (ctx.server && ctx.server.server && ctx.server.server.current) || null,
      guest: (link && link.ctx) || null,
    };
    dropPending();
    if (!pressLive(pressedAt)) return report('');
    const plan = planConnect({
      dev,
      address,
      pairedIds: pairing.list().map((p) => p.id),
      hosts: link.hosts,
    });
    // Already on this socket: leave the live session alone (the hint was stuck on "Asked …").
    if (plan.id && up(plan.id)) return report('');
    if (plan.action === 'phone') {
      report('');
      return ctx.phone.connect(plan.id);
    }
    if (plan.action === 'invite') {
      if (plan.expect) pairing.expect(plan.id, pressedAt + PRESS_MS);
      discovery.invite(plan.address);
      // A two-way pair: if the peer is hosting a phone or locally disconnected, it ignores the
      // unauthenticated invite (mac/main.js), so follow up with an authenticated dial.
      if (plan.expect && link.hosts.some((h) => h.id === plan.id)) {
        dialAfterInvite({ id: plan.id, address: plan.address, port: (dev && dev.port) || undefined }, pressedAt, hadCurrent);
      }
      if (plan.inviting) { // the popup says Pair has to be pressed on the phone, for a minute at most
        const inv = { id: plan.id, name: plan.name };
        connect.inviting = inv;
        setTimeout(() => { if (connect.inviting === inv) { connect.inviting = null; pushState(); } }, 60 * 1000);
      }
      return report(plan.message, false, plan.pending, plan.messageKey, plan.messageVars);
    }
    if (plan.action === 'dial') {
      dialHost({ id: plan.id, address: plan.address, port: plan.port }, pressedAt, hadCurrent.server);
      return report(plan.message, false, plan.pending, plan.messageKey, plan.messageVars);
    }
    report('');
    link.startPairing({ address: plan.address, port: plan.port || P.PORT, name: plan.name });
  }

  const fork = ctx.fork || {};
  const requestLocation = createLocationRequest(ctx, pushState, () => shell.openExternal(SETTINGS_URLS.location));
  const actions = {
    // Biometric unlock from this Mac (shared/unlock-client.js): Unlock other computers, and Unlock.
    unlocker(o) {
      const u = ctx.unlocker && ctx.unlocker();
      if (!u || !o || typeof o !== 'object') return;
      const { op, arg } = o;
      if (op === 'on') u.setOn(arg === true);
      else if (op === 'unlock') u.want(String(arg));
    },
    async connectAddress(text) {
      const address = String(text || '').trim();
      if (!isIPv4(address)) return report('Type an address like 192.168.1.20.', true);
      if (ctx.state.addresses.includes(address)) return report('That’s this Mac.', true);
      dropPending();
      const seq = connectSeq;
      const pressedAt = Date.now();
      Object.assign(connect, { busy: true, message: `Looking at ${address}…`, error: false, messageKey: 'Looking at {address}…', messageVars: { address } });
      pushState();
      const dev = await ctx.discovery.ask(address);
      if (seq !== connectSeq) return; // superseded by another connect, disconnect, or a session taking ownership
      connectTo(dev, address, pressedAt); // no answer: try the WSS port directly (a Mac host answers there)
    },
    connectPhone(deviceId) {
      dropPending();
      ctx.proximityLock?.cancel();
      ctx.phone.connect(String(deviceId));
    },
    disconnectPhone() {
      dropPending();
      ctx.proximityLock?.cancel();
      ctx.phone.disconnect();
    },
    // Disconnect the session (phone or computer); Connect again / Take over the Mac we're a guest of.
    disconnect() {
      const wasReserved = !!(ctx.link && ctx.link.takeover && !ctx.link.authed);
      dropPending();
      ctx.proximityLock?.cancel();
      // Cancel a reserved switch waiting for a released session to finish closing so poke() does not dial.
      if (wasReserved) ctx.link.disconnect();
      if (ctx.server.current && P.isPhoneOs(ctx.server.current.os)) return ctx.phone.disconnect();
      ctx.server.disconnect();
    },
    // hostId: the one the menu bar item or Overview Take over button names. Take over only when it is clear
    // whose session ends: that one, the one the page shows, or the only one saved. Else whichever is seen first,
    // which is only asked.
    connectAgain(hostId) {
      dropPending();
      const { hosts } = ctx.link;
      // A named one that was forgotten meanwhile is nobody, never the next one.
      const host = hostId ? hosts.find((h) => h.id === hostId) : shownHost(ctx.link) || (hosts.length === 1 ? hosts[0] : null);
      ctx.link.connect(!!host, host ? host.id : null);
    },
    setPhone(partial) {
      setGroup('phone', partial);
      if (partial && 'input' in partial) ctx.phone.bridge.tellVia();
      if (partial && ('input' in partial || 'mirror' in partial || 'soundVia' in partial)) ctx.phone.bridge.modesChanged(); // ADB or Native (shared/phonemodes.js)
      if (partial && 'controls' in partial) ctx.phoneViews?.applyControls();
      if (partial && ('enterSends' in partial || 'arrowSwipe' in partial) && ctx.phoneViews) ctx.phoneViews.applyOpts(); // the open phone windows light their buttons
      if (partial && 'keepPanelOff' in partial) ctx.phoneViews?.panelPreferenceChanged();
    },
    phonePair(arg) {
      if (arg && typeof arg === 'object') ctx.phone.bridge.pair(arg.code, arg.where);
    },
    phoneScreen(open) {
      if (open === false) {
        for (const v of ctx.phoneViews.list()) if (v.kind === 'screen') ctx.phoneViews.close(v.id);
      } else ctx.phoneViews.openScreen();
    },
    phoneCamera(m) {
      const { open, opts } = m && typeof m === 'object' ? m : { open: m }; // preload-control: {open, opts}
      if (open === false) {
        for (const v of ctx.phoneViews.list()) if (v.kind === 'camera') ctx.phoneViews.close(v.id);
      } else ctx.phoneViews.openCamera(opts);
    },
    takePhoto() { // Camera › Take a photo with the phone (shared/phonephoto.js)
      return !!ctx.takePhoto && ctx.takePhoto();
    },
    scanDocument() { // Camera › Scan document: the phone builds a PDF (shared/phonephoto.js)
      return !!ctx.scanDocument && ctx.scanDocument();
    },
    phoneListCameras() {
      return ctx.phone && ctx.phone.bridge ? ctx.phone.bridge.listCameras() : [];
    },
    phoneOpenApp(arg) {
      if (arg && Object.hasOwn(arg, 'profile')) {
        return ctx.phoneViews.openProfileApp?.(ctx.phoneViews.profileRow(arg)) ?? false;
      }
      if (typeof arg?.id === 'string' && /^[\w.]{1,200}$/.test(arg.id)) ctx.phoneViews.openApp(arg.id, String(arg.name || '').slice(0, 100));
    },
    phoneAppInfo(arg) {
      require('../shared/phone-app-info.js').openPhoneAppInfo(ctx.phone, arg);
    },
    phoneCloseView(id) {
      ctx.phoneViews.close(Number(id));
    },
    phoneScreenAct(key) {
      if (key === 'rotate' || key === 'screenPower') ctx.phoneViews.screenAct(key);
    },
    // Right-click on a phone app: open it, or keep it in the Dock (phoneview.js).
    phoneAppMenu(arg) {
      if (!arg || typeof arg.id !== 'string' || !/^[\w.]{1,200}$/.test(arg.id)) return;
      if (Object.hasOwn(arg, 'profile')) {
        const request = ctx.phoneViews.profileRow?.(arg);
        if (request) Menu.buildFromTemplate([
          { label: t('Open in a Window'), click: () => ctx.phoneViews.openProfileApp(request) },
        ]).popup();
        return;
      }
      const name = String(arg.name || arg.id).slice(0, 100);
      Menu.buildFromTemplate([
        { label: t('Open in a Window'), click: () => ctx.phoneViews.openApp(arg.id, name) },
        { label: t('Add to Dock'), click: () => ctx.phoneViews.pin(arg.id, name) },
      ]).popup();
    },
    phoneInstallFull() {
      ctx.phone.bridge.installFull();
    },
    // Phone › Apps › Install Apps: .apk files picked here, installed over ADB (shared/apkinstall.js).
    phoneInstallApps() {
      if (ctx.phone) return require('../shared/apkinstall.js').choose(ctx.phone.bridge, t);
    },
    phoneRetry() {
      ctx.phone.bridge.retry(); // also Set Up, when nothing used wireless debugging
    },
    // The phone in Finder (phonedrive.js).
    phoneMount() {
      if (settings.mount.on) ctx.phoneDrive.mount();
    },
    // The Mount page's switch: off unmounts and stops everything (nothing runs until Mount anyway).
    setMount(partial) {
      setGroup('mount', partial);
      if (!settings.mount.on) ctx.phoneDrive.stop();
    },
    phoneUnmount() {
      ctx.phoneDrive.unmount();
    },
    pairWith(deviceId) {
      const dev = ctx.discovery.get(String(deviceId));
      if (dev) connectTo(dev);
    },
    confirmGuestCode() {
      ctx.link.confirmCode();
    },
    cancelGuestPair() {
      connect.inviting = null;
      pushState();
      ctx.link.cancelPair();
    },
    forgetHost(hostId) {
      dropPending(String(hostId));
      ctx.terminal.forget(String(hostId));
      ctx.link.forget(String(hostId));
    },
    refreshDiscovery() {
      ctx.discovery.refresh();
    },
    copyText(text) {
      if (typeof text === 'string' && text.length < 200) {
        require('../shared/otp.js').invalidateQuietCopy();
        clipboard.writeText(text);
      }
    },
    // Activity copies a notification or a call. Text only, capped, never a path and never a shell.
    copyLiteral(text) {
      if (typeof text !== 'string' || !text || text.length > 256 * 1024 || !clipboard) return;
      require('../shared/otp.js').invalidateQuietCopy();
      clipboard.writeText(text);
    },
    // Ask first (that puts TwinDesk in the System Settings list), then open the pane.
    async allowPermission(kind) {
      if (!SETTINGS_URLS[kind]) return;
      if (kind === 'location') return requestLocation();
      let granted = false;
      if (kind === 'screen') {
        try { granted = ctx.notifs.nativePermission.requestScreen(); }
        catch (err) { console.warn(`[permissions] Screen Recording request failed: ${err.message}`); }
      } else if (kind === 'accessibility') {
        try { granted = systemPreferences.isTrustedAccessibilityClient(true); }
        catch (err) { console.warn(`[permissions] Accessibility request failed: ${err.message}`); }
      } else if (kind === 'camera' || kind === 'microphone') {
        const status = systemPreferences.getMediaAccessStatus(kind);
        try { granted = status === 'granted' || (status === 'not-determined' && await systemPreferences.askForMediaAccess(kind)); }
        catch (err) { console.warn(`[permissions] ${kind} request failed: ${err.message}`); }
      } else if (kind === 'inputMonitoring' && ctx.helper.running) {
        try {
          granted = !!(await ctx.helper.request('requestAccess', { kind })).granted;
        } catch {}
      }
      if (!granted) shell.openExternal(SETTINGS_URLS[kind]);
      ctx.refreshPermissions();
    },
    skipSetup(missing) {
      settings.ui.setupSkipped = String(missing || '').slice(0, 200);
      settings.ui.setupDone = true;
      save();
    },
    // by: 'apps' when Mac apps on the PC turned it on/off by themselves; a person's switch ends that.
    setSharing(on, by) {
      if (by !== 'apps' && ctx.apps) ctx.apps.autoShare = false;
      settings.sharing.on = !!on;
      save();
      // Through Bluetooth the picture needs Wi-Fi first (netlink.js); it starts once the session is on it.
      if (on) ctx.net.need('share').then(() => settings.sharing.on && ctx.displays.applyVirtual().then(() => ctx.stream.restart('sharing on')));
      else {
        ctx.net.release('share');
        ctx.stream.stop('off');
        ctx.input.releaseAll();
        ctx.displays.applyVirtual(); // removes the virtual display
      }
    },
    // Who may start our sharing, and smoothness vs. sharpness.
    setSharingOpts(partial) {
      const was = { steady: settings.sharing.pace === 'steady', fps: settings.sharing.fps || 0 };
      setGroup('sharing', partial);
      ctx.stream?.syncEmbeddedInput?.();
      ctx.pcView.applySettings(); // playback pace in the open viewer
      // Steady is set up per session (the viewer's answer, pcview-renderer.js), the frame rate too: a new one.
      if (ctx.stream && ctx.stream.active && (was.steady !== (settings.sharing.pace === 'steady') || was.fps !== (settings.sharing.fps || 0))) ctx.stream.restart('playback changed');
    },
    // Start/stop the other computer's sharing or switch its Extend/Mirror from here.
    remoteScreen(arg) {
      ctx.pcView.control(arg || {});
    },
    wakePeer(id) {
      ctx.wake.wake(String(id));
      setTimeout(() => ctx.link.poke(), 8000); // a Mac host: try again once it had time to wake
    },
    setWakeOnLan(on) {
      ctx.wake.setWomp(!!on);
    },
    setStreamInput(on) {
      settings.streamInput = !!on;
      save();
      if (!on) ctx.input.releaseAll();
      if (ctx.server.current?.embeddedScreenInput) return ctx.stream.syncEmbeddedInput();
      ctx.server.sendToClient({ t: P.T.STREAM_INPUT, on: !!on }); // Windows goes view-only when off
    },
    // null = the TwinDesk virtual display
    selectDisplay(displayId) {
      settings.sharing.displayId = displayId == null ? null : Number(displayId);
      save();
      if (typeof ctx.stream.noteViewIdentity === 'function') ctx.stream.noteViewIdentity();
      ctx.stream.restart('display selected');
    },
    // Extend: Monitor 2 is the TwinDesk virtual display. Mirror: it shows this Mac's main screen.
    setDisplayMode(mode) {
      if (mode === 'mirror') {
        const primary = ctx.displays.list().find((d) => d.primary && !d.virtual);
        // A placeholder or temporary virtual primary is not a physical mirror preference.
        if (primary) settings.sharing.displayId = primary.id;
        settings.virtual.enabled = false;
      } else {
        settings.sharing.displayId = null;
        settings.virtual.enabled = true;
      }
      save();
      if (typeof ctx.stream.noteViewIdentity === 'function') ctx.stream.noteViewIdentity();
      ctx.displays.applyVirtual().then(() => ctx.stream.restart(`mode ${mode}`));
    },
    setVirtual(partial) {
      setGroup('virtual', partial);
      ctx.displays.applyVirtual();
    },
    setStreamMaxHeight(h) {
      settings.streamMaxHeight = [0, 1080, 1440, 2160].includes(Number(h)) ? Number(h) : 1080;
      save();
      ctx.stream.restart('stream size changed');
    },
    setBitrate(mbps) {
      settings.bitrateMbps = clamp(2, 100, 20)(mbps);
      save();
      ctx.stream.restart('bitrate changed');
    },
    moveKvm(arg) {
      if (arg && typeof arg === 'object') ctx.kvm.moveTo(arg.side, Number(arg.along));
    },
    identifyDisplays() {
      ctx.kvm.map.identify();
    },
    setPortals(arg) { // [rules], or {rules, peer} as the shared editor sends it (the one peer here)
      const value = Array.isArray(arg) ? arg : arg && arg.rules;
      const peer = ctx.server.current;
      const rules = Portals.normalize(value);
      if (!peer || !rules || ctx.kvm.mode !== 'home') return;
      // Keep an unchanged missing-display rule while removing another; never add or edit an invalid one.
      let previous;
      for (const r of rules) {
        if (Portals.usableSource(ctx.kvm.map.mine, r) && Portals.usableTarget(ctx.kvm.map.theirs, r.target)) continue;
        if (!previous) {
          const saved = Portals.normalize((settings.kvm.portalsByPeer || {})[peer.deviceId]) || [];
          previous = new Map(saved.map(p => [p.id, p])); // normalize requires unique IDs
        }
        const old = previous.get(r.id);
        if (!old || JSON.stringify(old) !== JSON.stringify(r)) return;
      }
      settings.kvm.portalsByPeer = { ...(settings.kvm.portalsByPeer || {}), [peer.deviceId]: rules };
      save();
      ctx.kvm.config();
    },
    setKvm(partial) {
      const prev = { ...settings.kvm };
      setGroup('kvm', partial);
      ctx.kvm.settingsChanged(prev);
      if (partial && typeof partial.shared === 'boolean') ctx.kvm.setShared(partial.shared); // the Cursor tab's switch (Over Bluetooth through it)
      if (partial && typeof partial.locked === 'boolean') ctx.kvm.setLocked(partial.locked); // cursor lock: not a setting
      if (partial && 'keyboard' in partial) (ctx.remote() ? ctx.remote().refresh() : ctx.loadRemote()); // voice typing follows Keyboard
    },
    setTerminal(partial) {
      const prev = settings.terminal.connectPc;
      setGroup('terminal', partial);
      ctx.terminal.applySettings();
      if (settings.terminal.connectPc !== prev) ctx.sshClient.applySettings();
    },
    openPcShell() {
      ctx.sshClient.openShell();
    },
    openSharingSettings() {
      shell.openExternal('x-apple.systempreferences:com.apple.Sharing-Settings.extension');
    },
    setFiles(partial) {
      setGroup('files', partial);
      if (partial && 'plain' in partial) ctx.server.setPlain(settings.files.plain === true); // Encrypt file transfers
      if (partial && ('shortcuts' in partial || 'copyKeys' in partial || 'pasteKeys' in partial)) ctx.fileClip.apply();
      ctx.fileSend.sendPolicy();
      ctx.kvm.config();
    },
    // File Sharing › TwinDesk Drive (shared/drive-host.js): loaded when turned on, and only then.
    setDrive(on) {
      const d = on ? ctx.loadDrive() : ctx.getDrive();
      if (d) d.setOn(!!on).then(ctx.pushState, ctx.pushState);
      else { settings.drive.on = false; save(); }
    },
    async pickDriveFolder() {
      const r = await dialog.showOpenDialog({ properties: ['openDirectory', 'createDirectory'], buttonLabel: t('Use This Folder') });
      if (r.canceled || !r.filePaths[0]) return;
      actions.setDriveFolder(r.filePaths[0]);
    },
    resetDriveFolder() {
      actions.setDriveFolder('');
    },
    setDriveFolder(f) {
      const d = ctx.getDrive();
      if (d) d.setFolder(f).then(ctx.pushState, ctx.pushState);
      else { settings.drive.folder = f; save(); }
    },
    openDriveFolder() {
      const d = ctx.getDrive();
      if (d) shell.openPath(d.folder());
    },
    // Send files (paths from the drop zone or the Choose… dialog).
    sendFiles(paths) {
      if (!Array.isArray(paths)) return;
      const list = [];
      for (const p of paths) {
        if (typeof p === 'string' && p.startsWith('/')) list.push(p);
        if (list.length === 1000) break;
      }
      if (list.length) ctx.fileSend.send(list); // now, or when the device is back (shared/outbox.js)
    },
    pauseSend(batch) { if (typeof batch === 'string') ctx.fileSend.pause(batch); },
    resumeSend(id) { if (typeof id === 'string') ctx.fileSend.resume(id); },
    forgetSend(id) { if (typeof id === 'string') ctx.fileSend.forget(id); },
    async chooseSendFiles() {
      const r = await dialog.showOpenDialog({ properties: ['openFile', 'openDirectory', 'multiSelections'], buttonLabel: t('Send') });
      if (!r.canceled) actions.sendFiles(r.filePaths);
    },
    setNotifs(partial) {
      setGroup('notifs', partial);
      Object.assign(settings.notifs, require('../shared/notifrules.js').clean(partial, settings.notifs)); // style, otpCopy, quiet, phoneApps
      save();
      ctx.notifs.applySettings();
      if (ctx.batteryAlerts) ctx.batteryAlerts.setting(!!settings.notifs.batteryAlerts);
      if (ctx.disconnectAlerts && !settings.notifs.disconnectAlerts) ctx.disconnectAlerts.reset();
    },
    // Notifications › Showing here › Pause pop-ups: this session only, never saved. History, the
    // per-app choices, the quiet schedule and open pop-ups are left exactly as they are.
    setNotifPause(on) {
      require('../shared/notifrules.js').setPaused(on);
      pushState();
    },
    muteNotifApp(arg) {
      if (arg && typeof arg.app === 'string') ctx.notifs.setMuted(arg.app.slice(0, 200), !!arg.muted);
    },
    // Notifications › Silence together (shared/silence.js): this pair's two switches (the phone
    // in the session), each this Mac's own choice.
    setSilence(arg) {
      if (!require('../shared/modules.js').isOn(settings.modules, 'notifications')) return;
      const c = ctx.server.current;
      if (!fork.silence || !c || !c.deviceId || c.os !== P.OS.ANDROID) return;
      const cur = { send: false, follow: false, ...(settings.silence.peers[c.deviceId] || {}) };
      for (const k of ['send', 'follow']) if (arg && typeof arg[k] === 'boolean') cur[k] = arg[k];
      settings.silence.peers[c.deviceId] = { send: cur.send === true, follow: cur.follow === true };
      save();
      if ((cur.send === true || cur.follow === true) && !fork.silence.mac.list) fork.silence.mac.loadShortcuts(); // switched on: the shortcuts to pick from
      fork.silence.refresh();
    },
    // … and this Mac's setup, each on a click (silence-mac.js): the list of shortcuts, the three
    // picked, the person's word that the two that set a Focus are TwinDesk's alone, and the check
    // that runs them. No shortcut is run before that click.
    silenceDo(arg) {
      if (!require('../shared/modules.js').isOn(settings.modules, 'notifications')) return;
      const a = arg || {};
      const mac = fork.silence && fork.silence.mac;
      if (!mac) return;
      if (a.do === 'shortcuts') mac.loadShortcuts().then(() => fork.silence.refresh());
      else if (a.do === 'openShortcuts') shell.openExternal('shortcuts://');
      else if (a.do === 'pick' && ['on', 'off', 'probe'].includes(a.which)) { mac.pick(a.which, typeof a.id === 'string' ? a.id.slice(0, 40) : ''); fork.silence.refresh(); }
      else if (a.do === 'dedicated') { mac.setDedicated(a.on === true); fork.silence.refresh(); }
      else if (a.do === 'check') mac.check().then(() => fork.silence.refresh());
    },
    async allowNativeNotifications() {
      const permission = await ctx.notifs.nativePermission.request();
      if (permission.authorization !== 'authorized' || permission.alerts !== 'enabled') {
        const id = permission.bundleId ? '?id=' + encodeURIComponent(permission.bundleId) : '';
        shell.openExternal('x-apple.systempreferences:com.apple.Notifications-Settings.extension' + id);
      }
    },
    // Full Disk Access has no request API: open the pane and show TwinDesk in Finder to drag in.
    allowFullDisk() {
      shell.openExternal(SETTINGS_URLS.fullDisk);
      const bundle = process.execPath.replace(/\/Contents\/MacOS\/[^/]+$/, '');
      if (bundle.endsWith('.app')) shell.showItemInFolder(bundle);
    },
    async pickDropFolder() {
      const r = await dialog.showOpenDialog({ properties: ['openDirectory', 'createDirectory'], buttonLabel: t('Use This Folder') });
      if (r.canceled || !r.filePaths[0]) return;
      settings.files.folder = r.filePaths[0];
      save();
    },
    // File Sharing › Folder sync: one Galaxy folder into one Mac folder (mac/drop.js).
    // {do: 'folder'} picks the destination, {do: 'on', on, pair, sel} applies to the
    // pairing and source selection shown by the control window, {do: 'forget'}.
    async folderSync(arg) {
      const d = ctx.drop;
      if (!d || typeof d.folderSyncChanged !== 'function') return;
      const a = arg && typeof arg === 'object' ? arg : {};
      const cur = settings.folderSync;
      const c = ctx.server && ctx.server.current;
      if (a.do === 'folder') {
        const r = await dialog.showOpenDialog({ properties: ['openDirectory', 'createDirectory'], buttonLabel: t('Use This Folder') });
        if (r.canceled || !r.filePaths[0]) return;
        cur.folder = r.filePaths[0];
        // A new destination is a new consent: each Galaxy turns it on again.
        for (const p of Object.values(cur.peers)) p.on = false;
        save();
        d.folderSyncChanged();
      } else if (a.do === 'on' && c && c.deviceId && typeof c.folderSyncPair === 'string') {
        const approval = d.folderSyncApproval();
        if (!approval || a.pair !== approval.pair || a.sel !== approval.sel ||
            typeof a.on !== 'boolean' || (a.on && (!cur.folder || !approval.sel))) return pushState();
        cur.peers[c.deviceId] = { pair: c.folderSyncPair, on: a.on, sel: a.on ? approval.sel : null };
        save();
        d.folderSyncChanged();
      } else if (a.do === 'forget' && c && c.deviceId) {
        delete cur.peers[c.deviceId];
        save();
        d.folderSyncChanged();
      }
    },
    resetDropFolder() {
      settings.files.folder = '';
      save();
    },
    revealDrop(index) {
      ctx.drop.reveal(Number(index));
    },
    clearFiles() {
      ctx.drop.clearRecent();
      if (ctx.fileSend) ctx.fileSend.clearRecent();
    },
    showFileShelf() {
      ctx.showFileShelf();
    },
    cancelSend() {
      if (ctx.fileSend) ctx.fileSend.cancelSending();
    },
    setSmb(partial) {
      setGroup('smb', partial);
      if (settings.smb.connectPc) ctx.smb.mountPc();
      else ctx.smb.unmountPc();
    },
    // One switch: on = share the chosen folder (default ~/TwinDesk); off = stop sharing.
    setShareMac(on) {
      if (on) ctx.smb.startSharing();
      else ctx.smb.stopSharing();
    },
    async chooseShareFolder() {
      const r = await dialog.showOpenDialog({ properties: ['openDirectory', 'createDirectory'], buttonLabel: t('Share This Folder') });
      if (r.canceled || !r.filePaths[0]) return;
      if (settings.smb.sharing) await ctx.smb.stopSharing();
      settings.smb.folder = r.filePaths[0];
      save();
      ctx.smb.startSharing(r.filePaths[0]);
    },
    stopSharingFolder() {
      ctx.smb.stopSharing();
    },
    openPcShare() {
      ctx.smb.openPc();
    },
    setApps(partial) {
      setGroup('apps', partial);
      ctx.apps.applySettings();
      ctx.appSend.applySettings();
      if (ctx.pcApps) ctx.pcApps.applySettings(); // Move windows: it takes moved windows too
    },
    setReceive(partial) {
      setGroup('receive', partial);
      ctx.pcView.applySettings();
    },
    setPcApps(partial) {
      setGroup('papps', partial);
      ctx.pcApps.applySettings();
    },
    listPcApps() {
      ctx.pcApps.list();
    },
    openPcApp(id) {
      ctx.pcApps.open(String(id)); // Wi-Fi first through Bluetooth (main.js)
    },
    keepPcAppInDock(id) {
      ctx.pcApps.keepInDock(String(id));
    },
    showPcView() {
      ctx.net.need('view').then(() => ctx.pcView.show());
    },
    closePcView() {
      ctx.pcView.close();
      ctx.net.release('view');
    },
    // Bluetooth when not on one network (netlink.js, blepipe.js).
    setNet(partial) {
      if (partial?.ble === false && settings.net.ble !== false) ctx.proximityLock?.reset();
      if (typeof partial.ble === 'boolean') settings.net.ble = partial.ble;
      if (typeof partial.blePc === 'boolean') settings.net.blePc = partial.blePc;
      if (typeof partial.bleWifiOff === 'boolean') settings.net.bleWifiOff = partial.bleWifiOff; // blepolicy.js wifiQuiet
      if (typeof partial.tailscale === 'boolean') settings.net.tailscale = partial.tailscale; // shared/tailnet.js
      if (typeof partial.bleInput === 'boolean') settings.net.bleInput = partial.bleInput; // shared/bleinput.js
      if (typeof partial.fallback === 'boolean') settings.net.fallback = partial.fallback; // Network fallback (shared/netlink.js)
      if (partial.relay !== undefined) settings.net.relay = require('../shared/relay.js').clean(partial.relay); // your own relay
      save();
      if (partial.relay !== undefined && ctx.applyRelay) ctx.applyRelay();
      ctx.ble.apply();
      if (partial.blePc === false && ctx.bleLook) ctx.bleLook.look(false); // computers off: stop looking now, not at the next tick
      pushState();
    },
    // The banner: the phone's hotspot is on; join it (remembered for that phone).
    netJoinHotspot(arg) {
      const c = ctx.server.current;
      const ssid = String((arg && arg.ssid) || '').trim().slice(0, 32);
      let pass = String((arg && arg.pass) || '').slice(0, 63);
      const saved = c && settings.net.hotspots[c.deviceId];
      if (!pass && saved && saved.ssid === ssid) pass = ctx.netSecret.open(saved.pass);
      if (!ssid || !c) return;
      settings.net.hotspots[c.deviceId] = { ssid, pass: pass ? ctx.netSecret.seal(pass) : '' };
      save();
      ctx.net.joinHotspot(ssid, pass);
    },
    netCancel() {
      ctx.net.cancel();
    },
    // Connect with Wi-Fi Direct (a session on Bluetooth), or with the phone's hotspot (on =
    // 'hotspot'), or back to Bluetooth: the link ends whatever it was made for (the screen too:
    // Bluetooth can't carry it).
    netWifi(on) {
      if (on) return void ctx.net.need(on === 'hotspot' ? 'hotspot' : 'user');
      ctx.net.drop();
      if (settings.sharing.on) actions.setSharing(false);
    },
    setAudio(partial) {
      setGroup('audio', partial);
      ctx.audio.applySettings();
      const mic = ctx.loadMic && ctx.loadMic(); // Microphone: loaded when first on
      if (mic) mic.apply();
      if (partial && ('micReceive' in partial || 'micOut' in partial) && ctx.phone && ctx.phone.bridge && ctx.phone.bridge._sound) ctx.phone.bridge._sound(); // a phone's microphone, now
      // Loaded when first turned on; off, the loaded one stops.
      const np = partial && 'phoneMedia' in partial && ctx.loadNowPlaying ? ctx.loadNowPlaying() : null;
      if (np) np.apply();
    },
    // The phone's media controls on the Overview (shared/nowplaying.js).
    phoneMedia(m) {
      const np = ctx.loadNowPlaying ? ctx.loadNowPlaying() : null;
      if (m && np) np.control(String(m.a || ''), m.pos);
    },
    phoneBtPick() {}, // no Bluetooth speaker mode on macOS
    // Camera tab: the other computer's camera here, this Mac's there (shared/camshare.js). macOS
    // asks for the camera when sharing is first turned on.
    // Camera & Controller › Controller (shared/pad-share.js): the states read in the window, and its settings.
    padState(st) { const p = ctx.padShare && ctx.padShare(); if (p) p.fromWindow(st); },
    setPads(o) { const p = ctx.padShare && ctx.padShare(); if (p && o && typeof o === 'object') p.set(o); },
    camera(m) {
      if (m && m.do === 'on') return ctx.setCamera(m.on === true); // Camera's switch: loads it, or stops it
      const { camShare: c, vcam } = ctx.cam();
      if (!c || !m || typeof m !== 'object') return;
      const allowed = async () => {
        const st = systemPreferences.getMediaAccessStatus('camera');
        return st === 'granted' || (st === 'not-determined' && systemPreferences.askForMediaAccess('camera'));
      };
      if (m.do === 'view') c.view(m.show === true); // show: its window too
      else if (m.do === 'close') c.closeView();
      else if (m.do === 'share') c.setShare(m.on === true, allowed);
      else if (m.do === 'device') c.setDevice(m.id);
      else if (m.do === 'stop') c.stopSending();
      else if (m.do === 'devices') c.listDevices();
      // Camera › Virtual camera (shared/vcam.js).
      else if (m.do === 'virtual' && vcam) vcam.setOn(m.on === true);
      else if (m.do === 'vcamRemove' && vcam) vcam.remove();
      else if (m.do === 'vcamTarget' && vcam) vcam.setTarget(m.target);
      else if (m.do === 'rotate' && vcam) vcam.turn();
      else if (m.do === 'mirror' && vcam) vcam.setMirror(m.on === true);
    },
    // ReZume tab (shared/rezume.js): loaded when it's first turned on.
    setRezume(m) {
      if (!m || typeof m !== 'object') return;
      settings.rezume = require('../shared/rezume.js').normalize({ ...settings.rezume, ...m });
      save();
      const r = ctx.rezume();
      if (r) r.apply();
      else ctx.loadRezume();
    },
    rezumeDo(m) {
      const r = ctx.rezume();
      if (!r || !m) return;
      if (m.a === 'take') r.take();
      else if (m.a === 'dismiss') r.dismiss();
      else if (m.a === 'push') r.push();
      // ReZume › Allowed apps: one app let through or not, or forgotten (no app: the whole list).
      else if (m.a === 'allow' && typeof m.app === 'string') r.allow(m.list, m.app, m.on === true);
      else if (m.a === 'forget') r.forget(m.list, typeof m.app === 'string' ? m.app : '');
    },
    // Remote tab: the phone's Remote page here (shared/phone-remote.js).
    setRemote(m) {
      if (!m || typeof m !== 'object') return;
      // Off at start: not loaded; turned on, it loads (and answers the phone).
      const r = ctx.remote();
      if ('allow' in m && !r && m.allow === true) { settings.remote.allow = true; ctx.loadRemote(); }
      else if ('allow' in m && r) r.setAllow(m.allow === true);
      save();
      ctx.pushState();
    },
    // "Share sound with the screen" (Display › Mac → PC).
    setScreenSound(on) {
      settings.sharing.audio = !!on;
      save();
      ctx.stream.restart('screen sound');
    },
    setApp(partial) {
      setGroup('app', partial);
      ctx.login.apply(settings.app.openAtLogin);
      ctx.updateAwake();
      if (ctx.applyLocalApi) ctx.applyLocalApi();
    },
    setProximityLock(on) {
      if (typeof on !== 'boolean') return;
      settings.app.proximityLock = on;
      if (!on) ctx.proximityLock?.cancel();
      save();
    },
    setUpdates(partial) {
      setGroup('updates', partial);
      if (partial && typeof partial.install === 'boolean') ctx.updates.setInstall(partial.install);
      ctx.updates.start();
    },
    skipUpdate(version) {
      if (ctx.updates && ctx.updates.skip) ctx.updates.skip(version);
    },
    unskipUpdate() {
      if (ctx.updates && ctx.updates.unskip) ctx.updates.unskip();
    },
    checkUpdates() {
      ctx.updates.check(true);
    },
    openUpdate() {
      ctx.updates.open();
    },
    openLink(key) { // About page: only its own links, and the log folder
      if (key === 'logs') require('../shared/applog.js').open();
      else if (key === 'downloadUpdate') ctx.updates.openDownload();
      else if (key === 'updateRelease') ctx.updates.openDownload({ releasePage: true });
      else if (Object.hasOwn(LINKS, key)) shell.openExternal(LINKS[key]);
    },
    setKeys(partial) {
      setGroup('keys', partial);
      ctx.kvm.config(); // the hotkey lives in the helper
    },
    setClipboard(partial) {
      setGroup('clipboard', partial);
      ctx.clipboard.applySettings();
    },
    copyHistory(request) {
      if (request && typeof request === 'object') ctx.clipboard.copyHistory(request);
    },
    pinHistory(request) {
      ctx.clipboard.pinHistory(request);
    },
    removeHistory(request) {
      if (request && typeof request === 'object') ctx.clipboard.removeHistory(request);
    },
    // Recent's Open / Email / Call (shared/clipact.js): the row the page displayed, by its local
    // history ID, classified again from the app's own copy of the text.
    openClip(request) {
      const h = historyOpenItem(ctx.clipboard.history, request);
      const a = h && require('../shared/clipact.js').of(h.text);
      if (a) shell.openExternal(a.url);
    },
    clearHistory() {
      ctx.clipboard.clearHistory();
    },
    // Keep history: {do: 'set', save, days} | {do: 'unlock', what} | {do: 'clear'} (shared/histkeeper.js).
    history(r) {
      if (ctx.history && r && typeof r === 'object') ctx.history.act(r);
    },
    // Calls, Messages and Photos (shared/phonehub.js, loaded the first time it's used).
    hub(r) {
      ctx.hub().act(r);
    },
    // Photos: back up new camera photos into a folder on this Mac (mac/photobackup.js).
    async photoBackup(arg) {
      const pb = fork.photoBackup;
      if (!pb || !arg || (arg.do !== 'folder' && arg.do !== 'on')) return;
      const target = pb.target(arg.generation);
      if (!target) return;
      const on = arg.do === 'on' ? arg.on === true : undefined;
      const view = pb.view();
      if (on === false || (on === true && view.folder)) { await pb.update(target, { on }); return; }
      if (!view.available) return;
      try {
        const r = await dialog.showOpenDialog({ properties: ['openDirectory', 'createDirectory'], buttonLabel: t('Choose…') });
        if (!r.canceled && r.filePaths[0]) await pb.update(target, { on, folder: r.filePaths[0] });
      } finally { ctx.pushState(); }
    },
    // TwinDesk iPhone (shared/iossign.js): one action, and Choose an IPA….
    iosSign(o) {
      require('../shared/iossign-host.js').act(ctx.iosSign, dialog, o, ctx.getControlWindow?.(), t);
    },
    iosSignIpa() {
      require('../shared/iossign-host.js').pickIpa(ctx.iosSign, dialog);
    },
    // Overview: the other device's controls (shared/devctl.js): ring, lock, quick settings…
    deviceDo(c) {
      if (c && typeof c === 'object' && ctx.devctl) ctx.devctl.do(c);
    },
    // General › Overview: what Overview shows.
    setOverview(o) {
      if (!o || typeof o !== 'object') return;
      const cur = settings.ui.overview || {};
      for (const k of ['media', 'qs', 'notifs', 'apps', 'clipboard', 'files']) if (typeof o[k] === 'boolean') cur[k] = o[k];
      settings.ui.overview = cur;
      store.saveSettings(settings);
      ctx.pushState();
    },
    // Messages: WhatsApp, Telegram and Instagram there too.
    setChats(on) {
      settings.ui.chats = on === true;
      store.saveSettings(settings);
      if (ctx.chats) ctx.chats.sync();
      ctx.pushState();
    },
    // Connection › Wireless debugging › Pair with a QR code: on while shown.
    adbQr(on) {
      if (ctx.adbQr) ctx.adbQr(on === true);
    },
    // General › Appearance: { style }, { theme }, { accent } ('' follows the system), { font } ('' the
    // system font) and/or { bigText }; local only.
    setLook(o) {
      if (!o || typeof o !== 'object') return;
      const Look = require('../shared/look.js');
      const AppFont = require('../shared/app-font.js');
      if (typeof o.style === 'string') settings.ui.style = Look.style(o.style);
      if (typeof o.theme === 'string') settings.ui.theme = Look.theme(o.theme);
      if (typeof o.accent === 'string') settings.ui.accent = Look.accent(o.accent);
      if (typeof o.font === 'string') settings.ui.font = AppFont.font(o.font);
      if (typeof o.bigText === 'boolean') settings.ui.bigText = AppFont.big(o.bigText);
      store.saveSettings(settings);
      if (ctx.onLook) ctx.onLook();
      ctx.pushState();
    },
    setLanguage(language) {
      if (!require('../shared/i18n.js').savedLanguage(language) || settings.ui.language === language) return;
      settings.ui.language = language;
      save();
      if (ctx.onLanguage) ctx.onLanguage();
    },
    setTab(tab) {
      if (!TABS.includes(tab)) return;
      settings.ui.tab = tab;
      store.saveSettings(settings); // no state push needed; the window already shows it
    },
    pairRespond(allow) {
      ctx.pairing.respond(!!allow);
    },
    forget(deviceId) {
      dropPending(String(deviceId));
      if (ctx.batteryAlerts && deviceId != null && deviceId !== '') ctx.batteryAlerts.forget(String(deviceId));
      if (ctx.disconnectAlerts && deviceId != null && deviceId !== '') ctx.disconnectAlerts.forget(String(deviceId));
      // The device can be a saved host, a paired client or both: both go.
      ctx.proximityLock?.forget(String(deviceId));
      ctx.terminal.forget(String(deviceId)); // its SSH key: installed for a computer in either role
      if (ctx.link.hosts.some((h) => h.id === String(deviceId))) ctx.link.forget(String(deviceId));
      ctx.pairing.forget(String(deviceId));
    },
    openSettings(kind) {
      if (SETTINGS_URLS[kind]) shell.openExternal(SETTINGS_URLS[kind]);
    },
    // The Settings window (#238): open it, on a pane when one is named.
    openSettingsWindow(pane) {
      if (ctx.openSettingsWindow) ctx.openSettingsWindow(typeof pane === 'string' ? pane : '');
    },
    // The pane it reopens on: remembered across runs.
    setSettingsPane(pane) {
      if (typeof pane !== 'string' || !pane || settings.ui.settingsPane === pane) return;
      settings.ui.settingsPane = pane;
      save();
    },
    // A page of the main window, from the Settings window (its Debug card, the tour).
    showMainWindow(tab) {
      if (ctx.showMainWindow) ctx.showMainWindow(typeof tab === 'string' ? tab : '');
    },
    tour(what) {
      if (ctx.showTour) ctx.showTour(what === 'news' ? 'news' : 'start');
    },
    relaunch() {
      app.relaunch();
      app.quit(); // not exit: before-quit sends the cursor home and lets the helper release input
    },
    setMulti(on) {
      require('./multi').set(on === true); // Multi-device: TwinDesk restarts
    },
    // The Deck page (shared/ui-deck.js): the layout, and Try (runs a button here).
    deckSave(layout) {
      if (ctx.deck && layout && typeof layout === 'object') ctx.deck.save(layout);
    },
    deckTry(action) {
      if (ctx.deck && action && typeof action === 'object') ctx.deck.exec(action).catch(() => {});
    },
    // General › Modules (shared/modules.js): {id, on, wasOn} a switch, {restored: id} its page is back on.
    setModules(m) {
      if (!m || typeof m !== 'object') return;
      const Mods = require('../shared/modules.js');
      settings.modules = typeof m.restored === 'string' ? Mods.restored(settings.modules, m.restored) : Mods.set(settings.modules, String(m.id), m.on === true, m.wasOn === true);
      save();
      if (ctx.onModulesChanged) ctx.onModulesChanged();
    },
  };

  ipcMain.handle('getState', () => ctx.state);
  const controlURL = pathToFileURL(`${__dirname}/control.html`).href;
  const { registerSessionCheck, directSession } = require('../shared/connection-doctor-session.js');
  registerSessionCheck(ipcMain, ctx.getControlWindow, () => directSession(ctx.server), controlURL);
  const fromControl = ({ sender, senderFrame }) =>
    senderFrame && senderFrame === sender.mainFrame && senderFrame.url.split(/[?#]/, 1)[0] === controlURL;
  const fromCurrentControl = (event) => fromControl(event) && event.sender === ctx.getControlWindow?.()?.webContents;
  ipcMain.handle('videoHandoff', (event, request) => {
    if (!fromControl(event)) return { ok: false };
    return require('../shared/video-handoff.js').sendVideo(ctx.server, request);
  });
  ipcMain.handle('notifReply', (event, r) => {
    if (!fromControl(event)) return false;
    if (!r || typeof r !== 'object') return false;
    if (r.chat) {
      return typeof r.chat === 'string' && ctx.chats?.reply?.(r.chat, r.text, r.image, r.remove === true, r.from, r.replySession) === true;
    }
    if (typeof r.id !== 'string' || !r.id) return false;
    if (r.dismiss) return ctx.notifs?.dismiss?.(r.id, r.from) === true;
    if (Number.isInteger(r.act)) return ctx.notifs?.act?.(r.id, r.act, r.from) === true;
    return ctx.notifs?.reply?.(r.id, r.text, r.from, r.replySession) === true;
  });
  ipcMain.handle('copyNotif', (event, arg) => {
    if (!fromControl(event)) return false;
    if (!arg || typeof arg.id !== 'string' || typeof arg.from !== 'string' || typeof arg.copySession !== 'string') return false;
    return ctx.notifs?.copyText?.(arg.id, arg.from, arg.copySession, arg.includeTitle === true) === true;
  });
  ipcMain.handle('copyOtp', (event, code) => {
    if (!fromControl(event)) return false;
    if (typeof code !== 'string' || !/^\d{4,8}$/.test(code.trim())) return false;
    return ctx.notifs?.copyOtp ? ctx.notifs.copyOtp(code.trim()) === true : require('../shared/otp.js').quietCopy(code.trim()) === true;
  });
  ipcMain.handle('useOtp', (event, id) => {
    if (!fromControl(event)) return { ok: false, mode: 'refused' };
    if (typeof id !== 'string' || !id || !ctx.notifs?.useOtp) return { ok: false, mode: 'refused' };
    return ctx.notifs.useOtp(id);
  });
  ipcMain.handle('deckApps', () => (ctx.deck ? ctx.deck.apps().catch(() => []) : [])); // the Deck page's app picker
  ipcMain.handle('deckPick', (_e, o) => (async () => { // the Deck page: a file, folder or script for a tile (its path stays here)
    const { dialog, BrowserWindow } = require('electron');
    const kind = o && o.kind;
    const r = await dialog.showOpenDialog(BrowserWindow.getFocusedWindow() || undefined, {
      properties: kind === 'folder' ? ['openDirectory'] : kind === 'any' ? ['openFile', 'openDirectory'] : ['openFile'],
      ...(kind === 'script' ? { title: 'Choose a script', buttonLabel: 'Choose' } : {}),
    });
    return r.canceled || !r.filePaths.length ? '' : r.filePaths[0];
  })(o));
  ipcMain.handle('deckRun', (event, a) => (fromDeckWindow(event) && ctx.deck && a && typeof a === 'object' ? ctx.deck.exec(a).then(() => ({ ok: true }), (e) => ({ ok: false, why: e.message })) : { ok: false })); // Try
  // Audio › the mixer (shared/ui-sound-mix.js): a device's speakers for our sound (out) or ours for its (in);
  // this Mac's own speakers' volume (read with no level).
  ipcMain.handle('soundRoute', (_e, o) => { if (o && typeof o === 'object' && typeof o.id === 'string' && (Array.isArray(o.outs) || o.outs === null)) ctx.audio.setRoute(o.dir === 'in' ? 'in' : 'out', o.outs, o.owner); pushState(); });
  ipcMain.handle('soundSpeakers', (_e, list) => { if (Array.isArray(list) && list.length <= 32 && ctx.audio && ctx.audio.setSpeakers) ctx.audio.setSpeakers(list); }); // this Mac's speakers, from the settings window
  ipcMain.handle('soundOwn', (_e, v) => { const o = ctx.ownSound; if (!o) return; if (Array.isArray(v) && v.length <= 8) o.set(v); else if (v && typeof v === 'object' && typeof v.mode === 'string') o.mode(v.mode); else if (v && typeof v === 'object' && typeof v.def === 'string') o.setDefault(v.def); }); // This Mac: System default or Choose devices (shared/own-sound.js)
  ipcMain.handle('soundVolume', (_e, level) => require('../shared/sound-local.js').volume('darwin', ctx.helper, level).catch(() => ({ volume: null })));
  const fromDeckWindow = (event) => {
    const win = ctx.getControlWindow?.();
    return win && !win.isDestroyed() && event.sender === win.webContents && fromControl(event);
  };
  ipcMain.handle('deckState', async (event, mode) => {
    const d = fromDeckWindow(event) && ctx.deck;
    if (!d) return {};
    const state = await d.state(mode === true, mode === 'mix').catch(() => ({}));
    return fromDeckWindow(event) && ctx.deck === d ? state : {};
  });
  ipcMain.handle('deckGitHub', (event, value) => {
    const d = fromDeckWindow(event) && ctx.deck;
    return d ? d.gitHub(value) : { hasToken: false, refused: true };
  });
  ipcMain.handle('deckObs', (event) => {
    const d = fromDeckWindow(event) && ctx.deck;
    return d ? d.obsConfig() : null;
  });
  ipcMain.handle('deckSetObs', (event, v) => {
    if (!fromDeckWindow(event) || !require('../shared/obs.js').validObsSettings(v)) return { on: false };
    return ctx.deck?.setObs(v) ?? { on: false };
  });
  ipcMain.handle('phoneAssets', () => ctx.phone.assetsView());
  ipcMain.handle('textBackup', () => ctx.hub().textBackup()); // Messages › Back up texts and calls (shared/textbackup.js)
  // Connection › the phone's preinstalled apps (shared/sysapps.js): list, Remove, Restore, over wireless debugging.
  let sysApps = null;
  ipcMain.handle('sysApps', async (_e, o) => {
    if (!sysApps) {
      const { SysApps } = require('../shared/sysapps.js');
      sysApps = new SysApps({
        adb: () => ctx.phone && ctx.phone.bridge && ctx.phone.bridge.adb,
        serial: () => { const b = ctx.phone && ctx.phone.bridge; return b && b.state === 'ready' && b.serial ? b.serial : null; },
      });
    }
    const a = o && o.a;
    if (a === 'remove') return sysApps.remove(String(o.pkg || ''));
    if (a === 'restore') return sysApps.restore(String(o.pkg || ''));
    return sysApps.list();
  });
  ipcMain.handle('phoneRetryApps', (event, id) => fromControl(event) && ctx.phone.retryApps(id));
  ipcMain.handle('qrPair', (event, route) => {
    if (!ctx.qrPair || (route === 'embedded-tailnet' && !fromControl(event))) return { url: '' };
    return ctx.qrPair(route);
  });
  ipcMain.handle('embeddedTailnet', (event, op) => {
    const net = fromControl(event) ? ctx.embeddedTailnet : null;
    if (!net) return { available: false, state: 'stopped' };
    if (op === 'login') return net.start(true);
    if (op === 'stop') return net.stop();
    if (op === 'logout') return net.stop(true);
    return net.view();
  }); // Connection: the phone pairing QR code's link
  const setNotifs = actions.setNotifs;
  actions.setNotifs = (partial) => {
    setNotifs(partial);
    if (partial && partial.receive === true) void ctx.notifs.nativePermission.request();
  };
  const disconnectPhone = actions.disconnectPhone;
  actions.disconnectPhone = () => {
    if (ctx.notifs?.clearOtp) ctx.notifs.clearOtp();
    if (fork.silence) fork.silence.stop(); // a Focus turned on for the phone ends with the session
    return disconnectPhone();
  };
  const disconnect = actions.disconnect;
  actions.disconnect = () => {
    if (ctx.notifs?.clearOtp) ctx.notifs.clearOtp();
    if (fork.silence) fork.silence.stop();
    return disconnect();
  };
  const forget = actions.forget;
  actions.forget = (deviceId) => {
    if (ctx.notifs?.clearOtp) ctx.notifs.clearOtp();
    if (fork.photoBackup) fork.photoBackup.forget(String(deviceId)); // consent for this phone; archived photos stay
    if (fork.silence) { // Silence together: its lease and its switches go with the pairing
      fork.silence.forget(String(deviceId));
      delete settings.silence.peers[String(deviceId)];
      store.saveSettings(settings);
    }
    return forget(deviceId);
  };
  for (const [name, fn] of Object.entries(actions)) {
    ipcMain.on(name, (event, arg) => {
      if ((name === 'deckSave' || name === 'deckTry') && !fromDeckWindow(event)) return;
      if ((name === 'phoneOpenApp' || name === 'phoneAppMenu') && arg && Object.hasOwn(arg, 'profile')
          && !fromCurrentControl(event)) return;
      if (name === 'pinHistory' && !fromControl(event)) return;
      if ((name === 'iosSign' || name === 'copyHistory' || name === 'openClip' || name === 'removeHistory') && !fromCurrentControl(event)) return;
      fn(arg);
    });
  }  return actions;
}

module.exports = { setupIpc, TABS, shownHost };
