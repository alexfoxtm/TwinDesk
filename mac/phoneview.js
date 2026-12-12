// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The phone in windows on the Mac: its screen (mirror, with its sound), and phone apps each in a
// window of their own on a virtual display of the window's size (scrcpy new_display + flex, so
// resizing the window resizes the app). One scrcpy session per window (scrcpy.js); the window
// decodes the H.264 itself (phoneview-renderer.js) and sends touches, keys and scrolls back.
// A phone app with windows here has a Dock icon of its own (dockstub.js, like a PC app), and pin()
// keeps it in the Dock: opened from there, it asks TwinDesk for alexfoxtm-twindesk://pc-app/phone:<package>.
//
// A phone notification clicked on the Mac opens its app here (openNotified): the phone wakes and
// asks for its unlock first if it's locked (Wake.kt), as the app's window would show the lock screen.
//
// Events: 'change' — the window list changed.
'use strict';

const path = require('path');
const { randomUUID } = require('node:crypto');
const { existsSync } = require('node:fs');
const { app, BrowserWindow, ipcMain, nativeImage, screen } = require('electron');
const { EventEmitter } = require('events');
const P = require('../shared/protocol.js');
const { iosPhoneWindow } = require('../shared/phone-scroll.js');
const I18n = require('../shared/i18n.js');
const { Session, ACTION, TYPE } = require('./scrcpy');
const { NativeScreen, screenSize } = require('../shared/nativescreen.js');
const iosusb = require('./iosusb.js'); // an iPhone's screen over its cable
const { uhidKey } = require('../shared/uhidkbd.js');
const { KeyState, ANDROID } = require('./android-keys');
const chat = require('../shared/phonechat.js');
const { MirrorSave } = require('../shared/mirror-save.js');
const { MirrorDrag } = require('../shared/mirror-drag.js');
const { DockStub, addToDock } = require('./dockstub');
const { AppPanel } = require('./app-panel.js');
const { displayIdOf, startApp } = require('../shared/appstart.js');
const { identKey, makeIdent, sameIdent, stubId } = require('../shared/app-window-ident.js');
const { checkProfile, sentenceOf, startAppAs, verifyPlaced, placedOnDisplay, profileUser, COMMANDS } = require('../shared/profile-launch.js');
const { pairedIPad, matchesIPad, stopIPad, handleIPad, installIPadQuitDrain } = require('./phoneview-ipad');
const { runnerTemplate } = require('./iosctl-xctest');

const T = P.T;
const PHONEVIEW_BAR = 32; // #stage inset in phoneview.css
const BOTTOM_NAV = 36; // #bottom-nav height in phoneview.css
const NOTIFIED_MS = 60000; // how long a clicked notification waits for the unlock and wireless debugging
const PROFILE_VIDEO_MS = 6000; // a profile window waits this long for its first permitted video frame before closing
const PROFILE_PLACE_MS = 30000; // while a profile window is active, re-prove its app and user on its display this often
// One sentence for every click whose Android user cannot be proven or bound, never a claim about
// work profiles it cannot see. A work or clone origin keeps its own sentence (shared/notif-origin.js).
const NOTIF_USER_KEY = 'Couldn’t confirm the Android user for this app. Open it on the phone.';
const NOTIF_WORK_KEY = 'This notification came from work or cloned apps on the phone. Open it on the phone.';
const PROFILE_KINDS = new Set(['managed', 'clone']);
// The navigation a profile window keeps: the app's own Back/Home/Recents on its display. The
// notification shade, rotation, screen power and volume are the phone's, not that display's.
const PROFILE_NAV = new Set(['back', 'home', 'recents']);
// Keys that act on the phone as a whole rather than on the selected app's display: volume,
// media transport and power. A profile window refuses them before either the keycode or the
// HID keyboard backend, and the renderer does not send them.
const PHONE_WIDE_KEYS = new Set(['AudioVolumeUp', 'AudioVolumeDown', 'AudioVolumeMute',
  'MediaPlayPause', 'MediaTrackNext', 'MediaTrackPrevious', 'MediaStop', 'MediaRecord',
  'Power', 'Sleep', 'WakeUp', 'PrintScreen']);
let nextId = 1;
let quitting = false; // a camera's window hides on close, but not on quit
app.on('before-quit', () => { quitting = true; });
installIPadQuitDrain(app);

class PhoneViews extends EventEmitter {
  constructor({ bridge, phone, getSettings, server, fileSend, pairLive = null, profileWindows = false }) {
    super();
    Object.assign(this, { bridge, phone, getSettings, server, fileSend, profileWindows });
    // (deviceId, pairId) -> is that pairing still the device's? Direct reads the pairing store and
    // Mesh the phone's session, so a Forget retires a waiting click at once, not at socket close.
    this.pairLive = typeof pairLive === 'function' ? pairLive : null;
    this.appPanel = new AppPanel(bridge, server);
    this.views = new Map(); // id -> {id, kind, app, title, win, session, keys, size}
    this.stubs = new Map(); // app identity -> DockStub, while that app has a window here
    this.profileEpoch = 0;
    // The exact inventory retired after a negative profile check. It stays retired until the
    // phone publishes a fresh snapshot (a new object), so a late reply cannot revive it.
    this._catalogRetired = null;
    // Identity key -> generation. A profile window's Close retires every request that started
    // before it for that exact identity, including concurrent opens that had no window yet.
    this.profileFences = new Map();
    this._shuttingDown = false; // terminal: only a recording's last parts may still arrive
    this._ipcRetired = false;
    bridge.views = this;
    this.on('change', () => bridge._tellPhone()); // its Screen and Camera pages follow the windows here
    this.on('change', () => bridge._sound()); // a Native screen window with its sound takes the phone's own capture
    // {pkg, name, deviceId, pairId, posterUser, at, unlocked, answered, woken, handoff, launched,
    //  timer, fallback}: a clicked notification's app, waiting to open. It stays here until the one
    // bound launch is dispatched, so every wait and read can be cancelled by a newer click or Forget.
    this.notified = null;
    this._notifSeq = 0;
    // The app in front on the phone, which its Accessibility says (the full app): Return in a chat
    // app sends (shared/phonechat.js); a11y: the phone clicks Send itself.
    this.activeApp = '';
    this.a11y = false;
    this.multipleApps = true;
    server.on(`t:${T.PHONE_ACTIVE_APP}`, (m) => {
      if (!m || typeof m.pkg !== 'string') return;
      if ((this.activeApp !== m.pkg || m.multi !== false) && this.bridge.pan) this.bridge.pan.end();
      this.activeApp = m.pkg.slice(0, 200);
      this.multipleApps = m.multi !== false;
      this.a11y = true;
    });
    server.on('closed', () => {
      for (const v of this.views.values()) stopIPad(v, 'lost');
      this.closeStaleProfiles();
      this.activeApp = '';
      this.multipleApps = true;
      this.a11y = false;
      if (!this.appPanel.owns(this.appPanel.current)) this.releaseAppPanel();
    });
    const checkIPads = () => {
      for (const v of this.views.values()) {
        if (v.ipadLease && !matchesIPad(this, v.ipadOwner)) stopIPad(v, 'lost');
      }
    };
    server.on('client', checkIPads);
    server.on('transport', checkIPads);
    server.on(`t:${T.PHONE_MIRROR_STATE}`, (m, ctx, ws) => {
      const socket = this.server.route ? ctx?.conn : ws;
      for (const v of this.views.values()) {
        if (!v.ipadOwner || !m || m.key !== v.session?.secret || ctx?.authed !== true || ctx.deviceId !== v.ipadOwner.pair.id
            || socket !== v.ipadOwner.socket || !v.session.owns() || !matchesIPad(this, v.ipadOwner) || !m.on || !Number.isInteger(m.sw) || !Number.isInteger(m.sh)) continue;
        if (v.ipadGeometry?.w !== m.sw || v.ipadGeometry?.h !== m.sh) v.ipadGeometry = { w: m.sw, h: m.sh };
      }
    });
    server.on(`t:${T.PHONE_AWAKE}`, (m, ctx, ws) => this._awake(m, ctx, ws));
    // The phone's own Show and Close (its Screen page): its screen in a window here (openScreen
    // decides how: wireless debugging, Wi-Fi first when on Bluetooth, or a popup saying what's
    // missing), or its windows here closed (not the hidden ones playing its sound).
    // The phone's own Camera page: its camera running here (the Camera tab's picture, the virtual
    // camera), back or front, or stopped.
    server.on(`t:${T.PHONE_CAMERA}`, (m) => {
      if (m && m.open === false) {
        for (const v of this.list()) if (v.kind === 'camera') this.close(v.id);
      } else this.openCamera({ facing: m && m.facing });
    });
    server.on(`t:${T.PHONE_MIRROR}`, (m, ctx, ws) => {
      if (ctx?.os === P.OS.IOS && !this._currentIosMessage(ctx)) return;
      if (m && m.open === false) {
        // Direct has one phone. Its Close also retires profile preflights with no window yet.
        // Either authenticated socket of that context counts, including the fallback kept after a
        // resume; a stale, released or unrelated socket does not.
        const owned = !server.route && ctx === server.current && ctx?.os === P.OS.ANDROID && ctx.authed === true
          && ctx.released !== true && ws && (ws === (server.outbound ? server.outbound(ctx) : ctx.ws) || ws === ctx.alt);
        if (owned) this.profileEpoch++;
        this.openingIos = null;
        // ReplayKit sends a keyed state before this legacy close message.
        for (const v of this.views.values()) {
          if (['sound', 'netsound', 'mic'].includes(v.kind)) continue;
          // A profile window is bound to the exact context it was opened for: a released former
          // context's late Close cannot close an allocated replacement.
          if (v.profileLaunch && !owned) continue;
          if (ctx?.os === P.OS.IOS && (!v.ios || !v.session?.closed)) continue;
          this.close(v.id);
        }
      } else this.openScreen(ctx?.os === P.OS.IOS);
    });
    bridge.on('change', () => {
      this.closeStaleProfiles();
      if (this.appPanel.current && !this.appPanel.owns(this.appPanel.current)) this.releaseAppPanel();
      if (this.notified) {
        // Bluetooth dropped then came back, or wireless debugging returned after unlock: retry the
        // same click under its owner, never a newer one.
        this._notifCheck(this.notified);
        this._openNotified();
      }
    });
    server.on(`t:${T.PHONE_INFO}`, (m, ctx, ws) => this._followAppPhone(m, ctx, ws));
    server.on('closed', () => this._notifDrop());
    // A takeover makes another phone current before the old socket closes: drop the old click.
    server.on('client', () => this.recheckNotified());
    // A replaced session or transport can invalidate a profile window's route before any input
    // arrives: retire it then, not at the next keystroke.
    server.on('client', () => this.closeStaleProfiles());
    server.on('transport', () => this.closeStaleProfiles());
    if (phone.profileInventory) phone.on('change', () => this.closeStaleProfiles());
    // The side rail's Screenshot and Record (shared/mirror-rail.js): copied and saved here.
    this.saver = new MirrorSave({
      electron: require('electron'),
      popup: (key, vars) => this.bridge.emit('popup', 'away', { key, vars }),
      name: () => (this.server.current && this.server.current.name) || this._i18n().t('Phone'),
    });
    // A file dragged out of the mirror: only the one the phone names (phone.drag.file) starts a
    // native drag here. shared/mirror-drag.js keeps it apart from the phone's file offers.
    this.mirrorDrag = new MirrorDrag({ nativeImage, icon: path.join(__dirname, 'assets/sidebar-icon@2x.png') });
    server.on(`t:${T.PHONE_DRAG_FILE}`, (m) => this.mirrorDrag.note(m));
    server.on('closed', () => this.mirrorDrag.clear());
    this._ipcIn = (e, m) => {
      const v = [...this.views.values()].find((x) => x.win && !x.win.isDestroyed() && x.win.webContents === e.sender);
      if (!v || (v.ipadOwner && (v.ending || e.senderFrame !== e.sender.mainFrame))) return;
      // After shutdown a closing window may still send its recording's last parts, which the saver
      // writes before the window's closed event ends the file. Touches, keys and drags are dropped.
      if (this._shuttingDown && !(m && m.t === 'rec')) return;
      // A profile window is a view of one Android display: copy, recording, drag-out and file drops
      // are the person's own files or the phone globally, so they never run from here.
      if (v.profileLaunch) {
        if (e.senderFrame !== e.sender.mainFrame || !m || typeof m !== 'object' || m.t === 'shot' || m.t === 'rec' || m.t === 'dragOut') return;
        // While presentation waits, the decoded-frame receipt is the only message that may arrive:
        // it proves this page decoded a post-placement keyframe for this exact window and session.
        if (!this._profileUsable(v)) {
          if (m.t === 'appFrame' && v.appFrame?.profile) this._input(v, m);
          return;
        }
        this._input(v, m);
        return;
      }
      if (m && m.t === 'dragOut') { this.mirrorDrag.drag(v.win.webContents); return; }
      if (this.saver.handle(v.id, m)) return;
      if (m && typeof m === 'object') this._input(v, m);
    };
    ipcMain.on('phoneview:in', this._ipcIn);
    // Files dropped on a phone window go to the phone (its Downloads).
    this._ipcDrop = (e, paths) => {
      // Only this phone's windows: in Multi-device every phone has a PhoneViews listening here.
      if (this._shuttingDown) return; // a file dropped on a quitting window is not sent
      // A profile window's display has no file channel of its own: its sender is the phone's own
      // Downloads, not the selected app, so it is refused even while usable.
      if (![...this.views.values()].some((x) => x.win && !x.win.isDestroyed() && x.win.webContents === e.sender && !x.profileLaunch)) return;
      if (!Array.isArray(paths) || !paths.length || !this.server.current) return;
      const b = this.fileSend.sendBatch(paths.filter((p) => typeof p === 'string' && p.startsWith('/')).slice(0, 1000), 'send');
      if (b) this.bridge.emit('popup', 'away', `Sending ${b.name} to ${this.server.current.name}`);
    };
    ipcMain.on('phoneview:drop', this._ipcDrop);
  }

  // The phone's sound on its own (no screen window): an audio-only session in a hidden window.
  sound(on) {
    const open = [...this.views.values()].find((v) => v.kind === 'sound');
    if (on && !open && this.bridge.serial) {
      this._open({ kind: 'sound', title: this._i18n().t('Phone sound'), titleKey: 'Phone sound', width: 200, height: 100, hidden: true, opts: { video: false, audio: true, control: false, audioSource: 'output' } });
    } else if (!on && open) this.close(open.id);
  }

  // The phone's microphone as a microphone here (Audio › Microphone, Android 11 or later): an
  // audio-only session capturing the phone's mic, in a hidden window that plays it into the
  // TwinDesk Microphone (Linux) or a virtual audio cable (phoneview-renderer.js picks it).
  mic(on, out = '') {
    const open = [...this.views.values()].find((v) => v.kind === 'mic' && !v.net);
    if (open && on && open.sink !== out) this.close(open.id); // another output picked: start again
    else if (open && on) return;
    if (on && this.bridge.serial) {
      this._open({ kind: 'mic', title: this._i18n().t('Phone microphone'), titleKey: 'Phone microphone', width: 200, height: 100, hidden: true, sink: out, opts: { video: false, audio: true, control: false, audioSource: 'mic' } });
    } else if (!on && open) this.close(open.id);
  }

  // The phone's sound captured by the phone itself (no wireless debugging, phone-bridge.js): a
  // hidden window with no adb session, fed what comes through the session.
  netSound(on) {
    const open = [...this.views.values()].find((v) => v.kind === 'netsound');
    if (on && !open) this._open({ kind: 'netsound', title: this._i18n().t('Phone sound'), titleKey: 'Phone sound', width: 200, height: 100, hidden: true });
    else if (!on && open) this.close(open.id);
  }

  // An iPhone's microphone (its app captures it, phone.mic.want): the same hidden window as the
  // Android one above, fed what comes through the session (netMicAudio) instead of an adb session.
  netMic(on, out = '') {
    const open = [...this.views.values()].find((v) => v.kind === 'mic' && v.net);
    if (open && on && open.sink !== out) this.close(open.id);
    else if (open && on) return;
    if (on) this._open({ kind: 'mic', net: true, title: this._i18n().t('Phone microphone'), titleKey: 'Phone microphone', width: 200, height: 100, hidden: true, sink: out });
    else if (open) this.close(open.id);
  }

  netMicAudio(m) {
    const p = { codec: 'pcm', p: Array.isArray(m.p) ? m.p.filter((x) => typeof x === 'string').slice(0, 20) : [] };
    for (const v of this.views.values()) if (v.kind === 'mic' && v.net) this._send(v, 'phoneview:netaudio', p);
  }

  netAudio(m) {
    const p = { codec: m.codec === 'pcm' ? 'pcm' : 'opus', p: Array.isArray(m.p) ? m.p.filter((x) => typeof x === 'string').slice(0, 10) : [] };
    for (const v of this.views.values()) if (v.kind === 'netsound' || (v.native && v.session && v.session.opts.audio)) this._send(v, 'phoneview:netaudio', p);
  }

  // A Native screen window (Mirroring › Native) that plays the phone's sound: phone-bridge.js asks
  // the phone for it (phone.sound.want).
  get nativeScreenSound() {
    return [...this.views.values()].some((v) => v.kind === 'screen' && v.native && v.session && !v.session.closed && v.session.opts.audio);
  }

  list() {
    let appWindow;
    return [...this.views.values()]
      // A profile window that is hidden, retiring or no longer usable is not a public row: its
      // real app name stays on the authorized Dock surface.
      .filter((v) => !v.profileLaunch || (this._profileUsable(v) && v.win.isVisible()))
      .filter((v) => v.kind !== 'sound' && v.kind !== 'netsound' && v.kind !== 'mic').map((v) => ({
      id: v.id, kind: v.kind,
      // A profile window's package is not public state: it gets a generic title and its identity
      // stays in the opaque Dock group and the main process.
      app: v.profileLaunch ? null : (v.app || null),
      title: v.profileLaunch ? (appWindow ??= this._i18n().t('App window')) : v.title, facing: v.facing || null, torch: !!v.torch, quality: v.kind === 'camera' ? this.camMax || 1920 : undefined, screenOff: !!v.screenOff, native: !!v.native, relay: v.relay ? (v.relay.os === 'android' ? 'android' : 'ios') : '', usb: !!v.usb, shown: !!(v.win && !v.win.isDestroyed() && v.win.isVisible()), error: v.error || '' }));
  }

  get focused() {
    // Only a window that shows the phone (its picture came, its session runs): one that waits or
    // says why it closed has nothing to move in.
    return [...this.views.values()].some((v) => this._live(v) && v.win.isFocused());
  }

  _live(v) {
    return !!(v.win && !v.win.isDestroyed() && v.size && v.session && !v.session.closed);
  }

  // Multi-device: the pointer reached `side` of its screen; moving in a focused phone window never
  // crosses, so that side is held only when such a window reaches it (the pointer can be in the
  // window there). Anywhere else it crosses as always. Read from the windows, not the pointer: the
  // helper has the pointer by then. No side: any focused one.
  blocksEdge(side) {
    if (!side) return this.focused;
    return [...this.views.values()].some((v) => {
      if (!this._live(v) || !v.win.isFocused()) return false;
      const b = v.win.getBounds();
      const d = screen.getDisplayMatching(b).bounds;
      const near = 3;
      if (side === 'left') return b.x <= d.x + near;
      if (side === 'right') return b.x + b.width >= d.x + d.width - near;
      if (side === 'top') return b.y <= d.y + near;
      if (side === 'bottom') return b.y + b.height >= d.y + d.height - near;
      return false;
    });
  }

  _iosOwner(c = this.server.current) {
    if (c?.os !== P.OS.IOS || !c.authed || c.released) return null;
    const routed = this.server.route?.session;
    if (!this.server.route) return c;
    // The hosting context survives a transport resume. A newly authenticated context replaces it.
    return c.conn ? (routed?.linkUp ? c.conn : routed?.ctx) || null : null;
  }

  _currentIosMessage(ctx) {
    const c = this.server.current;
    return !!this._iosOwner(c) && (this.server.route ? !!ctx.conn && ctx.deviceId === c.deviceId : ctx === c);
  }

  _focusScreen(o = {}) {
    const v = [...this.views.values()].find((v) => v.kind === 'screen' && !v.ending && !v.win.isDestroyed());
    if (!v) return false;
    if (v.ios && (v.failed || v.session?.closed || v.ios.owner !== this._iosOwner())) {
      const owner = this._iosOwner();
      this.close(v.id);
      if (!owner) return false;
      this._openIosNative(o, owner);
    } else {
      v.win.show();
      v.win.focus();
    }
    return true;
  }

  openScreen(fromIos = false) {
    if (this._focusScreen()) return;
    const current = this.server.current;
    if (current?.os === P.OS.IOS) {
      const owner = this._iosOwner(current);
      if (!owner) return;
      if (fromIos === true) return this._openIosNative({}, owner);
      return void this.openIosScreen();
    }
    const info = this.phone.info || {};
    const d = info.display || { w: 1080, h: 2400 };
    const work = screen.getPrimaryDisplay().workAreaSize;
    const h = Math.min(860, work.height - 80);
    const w = Math.round(h * Math.min(d.w, d.h) / Math.max(d.w, d.h));
    const name = (this.server.current && this.server.current.name) || this._i18n().t('Phone');
    const titleKey = (this.server.current && this.server.current.name) ? '' : 'Phone';
    // Mirroring › Native (or Automatic without wireless debugging): the phone shares it itself.
    const native = this.bridge.mirrorVia === 'native';
    this._open({ kind: 'screen', native, title: name, titleKey, width: w, height: h, opts: this.bridge.sessionOpts('screen') });
  }

  // An iPhone whose USB cable is on a computer of the mesh (shared/ios-mesh.js cableFor), whichever
  // computer its app is connected to: its screen through that cable. False: none.
  openCable(phone, name) {
    const c = this.cableFor ? this.cableFor(phone) : null;
    if (!c) return false;
    const open = [...this.views.values()].find((v) => (c.relay ? v.relay && v.relay.id === phone : v.usb === c.udid));
    if (open) { open.win.show(); open.win.focus(); return true; }
    const h = Math.min(860, screen.getPrimaryDisplay().workAreaSize.height - 80);
    const w = Math.round(h * 9 / 19.5);
    // _open adds the Bottom bar below the picture when the window has navigation: take it out of
    // the picture first, so the window content stays within the work area's budget.
    const bar = (navigation) => (this._controls(navigation) === 'bottom' ? BOTTOM_NAV : 0);
    if (c.relay) return void this._open({ kind: 'screen', relay: { ...c.relay, name }, title: name || 'iPhone', titleKey: '', width: w, height: h - bar(true), opts: {} }) || true;
    if (this.onUsbScreen) this.onUsbScreen(c.udid);
    // A USB cable without control is view-only: _open gives it no navigation and no bar.
    this._open({ kind: 'screen', usb: c.udid, title: name || 'iPhone', titleKey: '', width: w, height: h - bar(!!c.control), opts: { maxSize: 0, videoBitRate: 12000000, control: c.control } });
    return true;
  }

  // The session of the open window of the iPhone on the cable `udid` (mesh/ios-attached.js drives
  // through it rather than opening a second stream), or null.
  usbSession(udid) {
    const v = [...this.views.values()].find((x) => x.usb === udid && x.session && !x.session.closed);
    return v ? v.session : null;
  }

  // A direct open can use a cable. ReplayKit notifications and retries stay with their exact peer.
  // An iPad with its Wi-Fi runner skips the USB list so that runner stays the screen.
  async openIosScreen(o = {}) {
    if (this._focusScreen(o) || this.openingIos) return;
    const cur = this.server.current;
    const ios = cur && cur.os === 'ios';
    if (this.cableFor && ios) {
      const c = this.cableFor(cur.deviceId);
      if (c && c.relay) {
        const { width, height } = this._iosSize(o);
        // _open adds the Bottom bar below the picture: take it out of the picture first, so the
        // window content stays within the work area's budget (min(860, work.height - 80)).
        const bar = this._controls(true) === 'bottom' ? BOTTOM_NAV : 0;
        return void this._open({ kind: 'screen', relay: { ...c.relay, name: cur.name }, title: o.title || cur.name, titleKey: o.titleKey || '', width, height: o.height || height - bar, opts: {} });
      }
      if (c) {
        if (this.onUsbScreen) this.onUsbScreen(c.udid);
        const { width, height } = this._iosSize(o);
        return void this._open({ kind: 'screen', usb: c.udid, title: o.title || cur.name || 'iPhone', titleKey: '', width, height, opts: { maxSize: 0, videoBitRate: 12000000, control: c.control } });
      }
      return this._openIosNative(o, this._iosOwner());
    }
    if (this.cableFor && !ios) return; // mesh: do not scan a USB device that is not this peer's
    const owner = this._iosOwner();
    const ipadOwner = pairedIPad(this);
    const pending = this.openingIos = {};
    const usb = ipadOwner && existsSync(this.ipadRunnerTemplate()) ? [] : await iosusb.list();
    if (this.openingIos !== pending) return;
    this.openingIos = null;
    if (this._iosOwner() !== owner || (ipadOwner && !matchesIPad(this, ipadOwner)) || this._focusScreen(o)) return;
    if (usb.length) {
      const { width, height } = this._iosSize(o, usb[0].model);
      if (this.onUsbScreen) this.onUsbScreen(usb[0].id);
      // _open adds the Bottom bar below the picture when the USB screen has control: take it out
      // first, as the cable branches do, so the window content stays within the work area.
      const bar = this._controls(!!usb[0].control) === 'bottom' ? BOTTOM_NAV : 0;
      return void this._open({ kind: 'screen', usb: usb[0].id, title: o.title || usb[0].name, width, height: o.height || height - bar, opts: { maxSize: 0, videoBitRate: 12000000, control: usb[0].control } });
    }
    if (owner) this._openIosNative(o, owner);
  }

  _iosSize(o, usbModel = '') {
    const height = o.height || Math.min(860, screen.getPrimaryDisplay().workAreaSize.height - 80);
    const info = this.phone.info;
    const pad = info?.platform === 'ipados' || /^iPad/i.test(info?.model || usbModel);
    const iphone = !pad && (info?.platform === 'ios' || /^iPhone/i.test(info?.model || usbModel));
    const display = screenSize(info?.display?.w, info?.display?.h);
    const aspect = display ? display.width / display.height : iphone ? 9 / 19.5 : 3 / 4;
    return { pad, height, width: o.width || Math.round((height - PHONEVIEW_BAR) * aspect) };
  }

  _openIosNative(o, owner) {
    const c = this.server.current;
    if (!owner || owner !== this._iosOwner(c)) return;
    this.openingIos = null;
    const ipadOwner = pairedIPad(this, c);
    const { pad, width, height } = this._iosSize(o);
    return this._open({ kind: 'screen', native: true, ipadOwner, ios: { owner, pad, deviceId: c.deviceId }, title: c.name || this._i18n().t('Phone'),
      width, height, opts: this.bridge.sessionOpts('screen') });
  }

  _retryIos(v) {
    if (!v.ios?.pad || v.ending || v.ios.owner !== this._iosOwner() || !(v.failed || v.session?.closed)) return;
    const owner = v.ios.owner;
    this.close(v.id);
    this._openIosNative({}, owner);
  }

  ipadRunnerTemplate() {
    return runnerTemplate(app.getPath('userData'));
  }

  // The phone's camera (Camera's switch, or the phone's Camera page; scrcpy's camera source, Android
  // 12 or later): facing 'back' or 'front'; the camera picks its best size up to 1920 on the long
  // side (a size it doesn't have would fail), at 30 fps. Its window opens hidden: the picture goes
  // to the Camera tab and the virtual camera (shared/vcam.js); show: the window too (Camera ›
  // Window), its light and zoom from the window's buttons. Closing the window only hides it. The other facing with it
  // running: the same window switches (_flip).
  openCamera(opts) {
    if (!this.cameraOn) return; // Camera is off here: the phone's Camera page says so (cameraState)
    opts = opts && typeof opts === 'object' ? opts : {};
    const want = opts.facing === 'front' || opts.facing === 'back' ? opts.facing : null;
    const open = [...this.views.values()].find((v) => v.kind === 'camera' && !v.ending);
    if ([1280, 1920, 3840].includes(opts.quality)) { // Camera › Quality: the long side (restarts a running one)
      const was = this.camMax || 1920;
      this.camMax = opts.quality;
      if (open && was !== opts.quality) this._flip(open, open.facing);
      this.emit('change');
      return;
    }
    if (open && opts.do) return this._camDo(open, opts.do);
    if (opts.do) return;
    if (open) {
      if (want && want !== open.facing) this._flip(open, want);
      if (opts.show) {
        open.win.show();
        open.win.focus();
      }
      return;
    }
    const facing = want || 'back';
    const titleName = (this.server.current && this.server.current.name) || '';
    const titleKey = titleName ? '{name} Camera' : 'Phone Camera';
    const name = this._i18n().t(titleKey, { name: titleName });
    const v = this._open({ kind: 'camera', title: name, titleKey, titleName, width: 854, height: 512, opts: this._cameraOpts(facing, opts.size), hidden: !opts.show });
    if (!v) return;
    v.facing = facing;
    this.emit('change'); // with its facing, for the tab and the phone
  }

  // Camera page's buttons for a running phone camera: its light and zoom (as its window's).
  _camDo(v, what) {
    const s = v.session;
    if (!s) return;
    if (what === 'torch') {
      v.torch = !v.torch;
      s.setTorch(v.torch);
      this._send(v, 'phoneview:opts', { torch: v.torch });
      this.emit('change');
    } else if (what === 'zoomIn') s.zoomIn();
    else if (what === 'zoomOut') s.zoomOut();
  }

  _cameraOpts(facing, size) {
    const cam = { videoSource: 'camera', cameraFacing: facing, cameraFps: 30, maxSize: this.camMax || 1920 };
    if (/^\d{2,5}x\d{2,5}$/.test(String(size || ''))) cam.cameraSize = size;
    return this.bridge.sessionOpts('camera', cam);
  }

  // Front or back in the same window: the phone lets go of one camera a moment after its session
  // ends, and a session started before that can't open the other (it ended, and its window with it).
  async _flip(v, facing) {
    v.facing = facing;
    v.error = '';
    const token = (v.flips = (v.flips || 0) + 1);
    const old = v.session;
    v.session = null; // first: its end isn't the window's
    if (old) old.stop();
    this.bridge._tellPhone();
    this.emit('change');
    for (let attempt = 0; attempt < 3; attempt++) {
      await new Promise((r) => setTimeout(r, 1200 + attempt * 1000));
      if (v.flips !== token || v.win.isDestroyed()) return;
      try {
        await this._start(v, this._cameraOpts(facing));
        return;
      } catch (e) {
        v.error = e.message;
      }
    }
    this.emit('change');
  }

  // For the phone's Camera page (phone-bridge.js): its camera here, which one, and the virtual camera.
  // The Camera tab's switch (settings.camera.on): off, no camera runs here.
  get cameraOn() {
    const c = this.getSettings().camera;
    return !c || c.on !== false;
  }

  cameraState() {
    if (!this.cameraOn) return { on: false, facing: null, error: 'Camera is off on this computer: turn it on in TwinDesk’s Camera tab there', virtual: false };
    const v = [...this.views.values()].find((x) => x.kind === 'camera' && !x.ending);
    return { on: !!v, facing: v ? v.facing : null, error: v ? v.error || '' : '', virtual: !!(this.vcam && this.vcam.ready) };
  }

  _showApp(view) {
    if (view.win.isMinimized()) view.win.restore();
    view.win.show();
    view.win.focus();
  }

  _appPhoneDisplay() {
    const phone = this.server.current;
    const socket = phone?.conn || phone?.ws;
    return phone?.os === P.OS.ANDROID && phone.authed === true && !phone.released
      && socket?.readyState === 1 && phone.deviceId && this.phone.infoId === phone.deviceId
      ? this.phone.info?.display : null;
  }

  _followAppPhone(message, context, ws) {
    const phone = this.server.current;
    const socket = context?.conn || ws || context?.ws;
    if (!phone?.deviceId || context?.os !== P.OS.ANDROID || context.authed !== true || context.released
        || context.deviceId !== phone?.deviceId || phone.os !== P.OS.ANDROID || phone.authed !== true
        || phone.released || !socket || socket !== (phone.conn || phone.ws) || socket.readyState !== 1) return;
    const display = message?.display;
    if (require('../shared/appturn.js').phoneAspect(display) == null) return;
    for (const v of this.views.values()) this._fitAppPhone(v, display);
  }

  _fitAppPhone(v, display = v.phoneDisplay) {
    const phone = this.server.current;
    const socket = phone?.conn || phone?.ws;
    if (v.kind !== 'app' || v.ending || !v.session || v.session.closed || v.win.isDestroyed()
        || phone?.os !== P.OS.ANDROID || phone.authed !== true || phone.released || socket?.readyState !== 1
        || !phone.deviceId || v.appPhoneOwner?.id !== phone.deviceId || v.appPhoneOwner.socket !== socket
        || v.appPhoneOwner.serial !== this.bridge.serial || v.session.serial !== this.bridge.serial) return;
    v.phoneDisplay = display;
    const work = screen.getDisplayMatching(v.win.getBounds()).workArea;
    require('../shared/appturn.js').appPhoneSized(v, display, work);
  }

  _profileUsable(v) {
    return !!v.profileReady && !v.placing && v.profileSession === v.session && this._profileCurrent(v);
  }

  _profileCurrent(v) {
    return this.views.get(v.id) === v && !v.retired && !v.ending && !v.win.isDestroyed()
      && !!v.session && !v.session.closed && v.profileLaunch.live();
  }

  // Placement is proven and the page may receive frames, but interaction stays off until it
  // decodes one and answers the receipt.
  _profileArmed(v) {
    return v.profileArmed === true && v.profileSession === v.session && this._profileCurrent(v);
  }

  // The accepted snapshot is still the live one and was not retired for a negative result.
  _profileCatalogLive(inventory = this.phone.profileApps) {
    return !!inventory && this._catalogRetired !== inventory && this.phone.profileLive(inventory);
  }

  // A negative check for a known identity loses the whole snapshot it came from: every window and
  // pending open bound to it retires now. The phone owns the publication (its method stops the old
  // checks and bumps the assets version); until that method lands on this parent, the projection
  // itself remembers the retired object so a late reply cannot revive it.
  _retireProfileCatalog(inventory = this.phone.profileApps) {
    if (!inventory) return false;
    if (typeof this.phone.retireProfileCatalog === 'function') this.phone.retireProfileCatalog(inventory);
    else if (this.phone.profileApps === inventory) {
      // The gap shim until the phone's method lands: stop publishing this object, make the
      // control page refetch its assets, and let the phone's own change listeners retire windows.
      this._catalogRetired = inventory;
      this.phone.assets++;
      this.phone.emit('change');
    }
    if (this._catalog?.inventory === inventory) this._catalog = null;
    for (const v of [...this.views.values()]) {
      if (v.profileLaunch?.request?.inventory === inventory) this.close(v.id);
    }
    this.emit('change');
    return true;
  }

  // A result that says the profile is gone or unavailable, not a transient shell failure.
  _profileLost(result) {
    return result === 'locked' || result === 'paused' || result === 'denied'
      || result === 'unsupported' || result === 'gone';
  }

  _profileResult(result) {
    const key = sentenceOf(result);
    if (key) this.bridge.emit('popup', 'away', { key });
    return false;
  }

  closeStaleProfiles() {
    for (const v of this.views.values()) {
      if (v.profileLaunch && !v.profileLaunch.live()) this.close(v.id);
    }
  }

  // Stop everything a profile window still has scheduled: swipe ticks and their release, a wait for
  // video and media queued for a page that is not loaded yet. Revalidation and Close both
  // retire the current generation before any more callbacks can reach its session or page.
  _stopProfileWork(v) {
    if (v.swipeTimer) { clearInterval(v.swipeTimer); v.swipeTimer = null; }
    if (v.swipeRelease) { clearTimeout(v.swipeRelease); v.swipeRelease = null; }
    v.swiping = false;
    v.pendingSwipe = null;
    v.profileArmed = false;
    if (v.appFrame?.profile) v.appFrame = null;
    this._clearProfilePlacement(v);
    if (v.videoWait) v.videoWait.finish(false);
    v.videoConfig = null;
    v.profileGeneration = null;
    v.queue = v.queue.filter(([channel]) => channel !== 'phoneview:video' && channel !== 'phoneview:audio');
  }

  // After placement the page gets a keyframe request and must decode one: a picture the phone
  // sent before the app was placed is discarded, and a config or delta alone never counts.
  _waitForProfileFrame(v, s, live) {
    return new Promise((resolve) => {
      const finish = (ok) => {
        if (v.videoWait?.finish !== finish) return;
        clearTimeout(v.videoWait.timer);
        v.videoWait = null;
        resolve(ok);
      };
      const timer = setTimeout(() => finish(false), PROFILE_VIDEO_MS);
      if (timer.unref) timer.unref();
      v.videoWait = { timer, finish };
      v.profileSession = s;
      v.profileGeneration = randomUUID();
      v.profileArmed = true;
      v.appFrame = { capture: s.scid, receipt: v.profileGeneration, profile: true, key: false };
      // Fence bytes before requesting the reset. Cached decoder metadata alone cannot
      // release a picture from the reader or satisfy the receipt.
      if (s.video) s.fenceVideo();
      s.simple(TYPE.RESET_VIDEO);
      this._send(v, 'phoneview:status', { appFrame: v.appFrame.receipt, freshAppFrame: true });
      if (v.videoConfig) this._send(v, 'phoneview:video', v.videoConfig);
      if (!live()) finish(false);
    });
  }

  // Decode and Electron readiness can arrive in either order. Publish only after both,
  // including when this is the first window and Android needs the viewed transition.
  _presentProfile(v) {
    if (!this._profileCurrent(v) || v.profileSession !== v.session || v.profileReady) return;
    v.win.show();
    v.profileReady = true;
    this._stubs();
    this.emit('change');
    this._armProfilePlacement(v);
  }

  // While the window is active, prove again that the selected app and Android user are still on
  // the display this window launched into. A bounded single read, never a manual serial.
  _armProfilePlacement(v) {
    this._clearProfilePlacement(v);
    if (!this._profileUsable(v)) return;
    const timer = setTimeout(() => { v.placementTimer = null; this._revalidateProfilePlacement(v); }, PROFILE_PLACE_MS);
    if (timer.unref) timer.unref();
    v.placementTimer = timer;
  }

  _clearProfilePlacement(v) {
    if (v.placementTimer) { clearTimeout(v.placementTimer); v.placementTimer = null; }
  }

  // Reuse, Dock focus and the active timer all suspend delivery before the first await.
  // Only initial launch may poll through a negative placement answer.
  async _revalidateProfilePlacement(v, focus = false) {
    if (!this._profileUsable(v)) return false;
    const profile = v.profileLaunch;
    const { route, request, preflight } = profile;
    const displayId = v.profileDisplayId;
    const user = profileUser(preflight);
    const s = v.session;
    const live = () => this._profileCurrent(v) && v.session === s && v.profileDisplayId === displayId;
    v.placing = true;
    this._stopProfileWork(v);
    this._send(v, 'phoneview:status', { suspendProfile: true });
    if (focus) v.win.hide?.();
    this.emit('change');
    try {
      const activities = COMMANDS.activities.replace('${pkg}', v.appIdent.pkg);
      const resolve = COMMANDS.resolve.replace('${N}', user).replace('${pkg}', v.appIdent.pkg);
      const shell = async (command, options) => {
        // A serial remapped to another Android user cannot inherit the running display.
        if (command.startsWith('cmd package resolve-activity ') && command !== resolve) throw new Error('Changed profile user');
        const reply = await route.adb.shell(route.serial, command, options);
        // Keep verifyPlaced's checked shell (including policy and stderr) and launch-user
        // mapping. Turn an unproven active display into a read failure, never another poll.
        if (command === activities && !placedOnDisplay(reply?.out,
          { displayId, user, comp: request.comp, pkg: v.appIdent.pkg })) throw new Error('Lost profile placement');
        return reply;
      };
      const result = await verifyPlaced({ ident: v.appIdent, kind: request.kind, comp: request.comp, displayId, shell, live });
      if (!live()) return false;
      if (result !== 'ok') {
        this._retireProfileCatalog(request.inventory);
        return this._profileResult(result);
      }
      // Discard the old decoder and any packets that arrived during the check. A fresh
      // picture is required even when the window stayed on screen for a timer check.
      if (!await this._waitForProfileFrame(v, s, live) || !live()) return false;
      v.profileArmed = false;
      if (focus) {
        app.focus({ steal: true });
        this._showApp(v);
      }
      v.placing = false;
      this._stubs();
      this.emit('change');
      this._armProfilePlacement(v);
      return true;
    } finally {
      if (v.placing && !v.ending) this.close(v.id);
    }
  }

  // Retire an identity once, when its window begins closing, so a pending open started before the
  // Close cannot outlive it. Electron emits 'close' now and 'closed' after the page's beforeunload
  // round trip; the flag makes the later event, and a programmatic close, one generation.
  _endProfile(v) {
    if (!v.profileLaunch) return;
    v.ending = true;
    v.retired = true;
    this._stopProfileWork(v);
    if (v.fenceRetired) return;
    v.fenceRetired = true;
    this._retireProfileFence(v.appIdent);
    if (v.profileReady) {
      v.profileReady = false;
      if (!v.win.isDestroyed()) v.win.hide?.();
      this._stubs();
      this.emit('change');
    }
  }

  _profileFence(ident) {
    return this.profileFences.get(identKey(ident)) || 0;
  }

  // A closed profile window retires older pending opens for that exact identity. A request that
  // starts after the Close reads the new generation and still works.
  _retireProfileFence(ident) {
    if (!ident) return;
    const key = identKey(ident);
    this.profileFences.set(key, (this.profileFences.get(key) || 0) + 1);
  }

  // A sanitized projection for the current control page only: display names, kind/state and an
  // opaque handle per exact row. No package, profile serial or device identifier crosses here, and
  // nothing is published unless the phone's consented catalog is still live on this pairing.
  profileCatalog() {
    if (!this.profileWindows) return null;
    const inventory = this.phone.profileApps;
    if (!this._profileCatalogLive(inventory)) return null;
    if (this._catalog?.inventory !== inventory) {
      const byHandle = new Map();
      const byRow = new Map();
      for (const profile of inventory.profiles) {
        for (const app of profile.apps) {
          // A row without a display name of its own is not offered: the accepted name falls back
          // to the package, which must never reach the page or a window title.
          const name = typeof app.name === 'string' ? app.name.trim() : '';
          if (!name || name === app.id) continue;
          const key = identKey({ device: inventory.device, pair: inventory.pair, profile: profile.key, pkg: app.id });
          if (byRow.has(key)) continue;
          const handle = randomUUID();
          byRow.set(key, handle);
          byHandle.set(handle, Object.freeze({ profile: profile.key, pkg: app.id }));
        }
      }
      this._catalog = { inventory, byHandle, byRow };
    }
    const catalog = this._catalog;
    return {
      snapshot: inventory.requestId,
      groups: inventory.profiles.map((profile) => ({
        kind: profile.kind,
        state: profile.state,
        apps: profile.state === 'ready' ? profile.apps.map((app) => ({
          name: app.name,
          handle: catalog.byRow.get(identKey({ device: inventory.device, pair: inventory.pair, profile: profile.key, pkg: app.id })),
        })).filter((app) => app.handle) : [],
      })),
    };
  }

  // Only the two catalog-bound fields: no caller-supplied package, component, profile serial or
  // name. The handle must belong to the snapshot still accepted for this pairing.
  profileRow(arg) {
    const inventory = this.phone.profileApps;
    if (!this.profileWindows || !arg || typeof arg !== 'object' || Array.isArray(arg) ||
        typeof arg.profile !== 'string' || !arg.profile || arg.profile.length > 64 ||
        typeof arg.profileSnapshot !== 'string' || inventory?.requestId !== arg.profileSnapshot ||
        Object.keys(arg).some((key) => key !== 'profile' && key !== 'profileSnapshot') ||
        !this._profileCatalogLive(inventory)) return null;
    const row = this._catalog?.inventory === inventory ? this._catalog.byHandle.get(arg.profile) : null;
    if (!row) return null;
    return this.phone.profileRequest(inventory, row.pkg, row.profile);
  }

  async openProfileApp(request, originalRoute = null) {
    if (!this.profileWindows) return false;
    if (!request) return this._profileResult('unsupported');
    const { inventory, ident, kind, comp, posterUser } = request;
    const row = this.phone.profileApp(inventory, ident, request);
    if (!row || this.server.route || this._shuttingDown) return false;
    const peer = this.server.current;
    const pairId = peer?.pairId;
    const paired = () => !!pairId && peer === this.server.current && peer.pairId === pairId &&
      this._notifOwnerCurrent({ deviceId: ident.device, pairId }, peer);
    if (!paired()) return false;
    const route = originalRoute || this.bridge.captureProfileRoute(peer);
    if (!route?.live()) return this._profileResult(originalRoute ? 'stale' : 'unsupported');
    const epoch = this.profileEpoch;
    let fence = this._profileFence(ident);
    const findOpen = () => [...this.views.values()].find((v) => v.profileLaunch && !v.ending && sameIdent(v.appIdent, ident));
    const existing = findOpen();
    // Once preflight is checking a window for reuse, closing it ends that request.
    const reuse = existing?.profileLaunch.live() && !existing.session?.closed ? existing : null;
    const live = () => this.profileWindows && !this._shuttingDown && epoch === this.profileEpoch && fence === this._profileFence(ident) && paired() && route.live() &&
      this._profileCatalogLive(inventory) &&
      (!reuse || (this.views.get(reuse.id) === reuse && !reuse.ending && !reuse.session?.closed && reuse.profileLaunch.live())) &&
      !!this.phone.profileApp(inventory, ident, request);
    if (reuse?.profileReady) {
      if (!live() || (posterUser != null && posterUser !== profileUser(reuse.profileLaunch.preflight))) return false;
      return await this._revalidateProfilePlacement(reuse, true) ? reuse : false;
    }
    const preflight = await checkProfile({ ident, kind, comp, posterUser, live, allowKinds: PROFILE_KINDS,
      shell: (command, options) => route.adb.shell(route.serial, command, options) });
    if (!live()) return this._profileResult('stale');
    if (preflight.result !== 'ok') {
      // A known identity answered with a lock/pause/policy refusal: the copy already open is no
      // longer usable either, so the whole snapshot retires before this request returns.
      if (this._profileLost(preflight.result)) this._retireProfileCatalog(inventory);
      return this._profileResult(preflight.result);
    }
    const open = reuse || findOpen();
    if (open?.profileLaunch.live() && !open.session?.closed) {
      if (open.profileReady && !await this._revalidateProfilePlacement(open, true)) return false;
      return open;
    }
    if (open) {
      this.close(open.id);
      fence = this._profileFence(ident); // this request's own replacement is not a newer Close
    }
    try {
      return this._openAppWindow(ident.pkg, row.name, { appIdent: ident,
        profileLaunch: Object.freeze({ request, preflight, route, live, maker: this.phone.info?.maker }) });
    } catch {
      return this._profileResult('failed');
    }
  }

  // ident: {deviceId, pairId, posterUser, serial} for a notification's app, or null for an ordinary open.
  // A bound open may reuse or replace only a window bound to the same device and Android user: a
  // package name alone is not the identity of a window (a work and a personal copy share it).
  openApp(pkg, name, ident = null) {
    if (ident && Object.hasOwn(ident, 'profile')) return false;
    const bound = ident && Number.isSafeInteger(ident.posterUser) && ident.posterUser >= 0 ? ident : null;
    const user = bound ? bound.posterUser : null;
    const device = bound ? bound.deviceId || '' : '';
    const peer = this.server.current;
    const appIdent = peer?.authed === true && !peer.released ? makeIdent({ device: peer.deviceId, pair: peer.appsPair, pkg }) : null;
    const copies = [...this.views.values()].filter((v) => v.kind === 'app' && !v.profileLaunch && v.app === pkg);
    const sameOwner = (v) => !v.appIdent || !appIdent || sameIdent(v.appIdent, appIdent);
    const open = copies.find((v) => sameOwner(v) &&
      (user === null || (v.appUser === user && v.appPairId === (bound.pairId || '') && v.appPhoneOwner && v.appPhoneOwner.id === device)));
    if (open) {
      const dark = this.getSettings().phone?.keepPanelOff === true;
      if (!open.session?.closed && open.keepPanelOff === dark && !(open.started && !open.session?.videoStarted)) {
        this._showApp(open);
        if (dark) this._resumeDarkApp(open);
        return;
      }
      this.close(open.id);
    }
    // One personal window per package. A profile copy has a separate identity and lifetime.
    for (const v of copies) if (v !== open && (user !== null || !sameOwner(v))) this.close(v.id);
    this._openAppWindow(pkg, name, {
      appIdent, appUser: user, appDeviceId: device, appPairId: bound ? bound.pairId || '' : '', appSerial: bound ? bound.serial || '' : '',
    });
  }

  _openAppWindow(pkg, name, identity) {
    const aspect = require('../shared/appturn.js').phoneAspect(this._appPhoneDisplay());
    const followsPhone = aspect != null;
    const work = screen.getPrimaryDisplay().workAreaSize;
    const h = followsPhone ? Math.min(860, work.height - 80) : 860;
    const w = followsPhone ? Math.min(work.width - 80, Math.round((h - PHONEVIEW_BAR) * aspect)) : 412;
    // At least 2 pixels per point (sharp at 100% scaling); the dpi keeps 1 dp = 1 point, so the
    // app's text is as big as this computer's. The window's resizes use the same rule.
    const scale = Math.max(2, screen.getPrimaryDisplay().scaleFactor || 1);
    const [dw, dh] = require('../shared/appsize.js').appSize(w * scale, (h - PHONEVIEW_BAR) * scale); // a phone-like size (shared/appsize.js)
    const newDisplay = `${dw}x${dh}/${Math.round(160 * scale)}`;
    // A profile window is titled by the catalog's display name only: the package is never a title.
    const title = identity.profileLaunch ? (name || '') : (name || pkg);
    const view = this._open({ kind: 'app', app: pkg, title, width: w, height: h,
      opts: this.bridge.sessionOpts('app', { newDisplay, ...(identity.profileLaunch ? { powerOn: false, direct: false } : {}) }), ...identity });
    if (view) view.phoneAspect = aspect;
    return view;
  }

  // A notification from the phone was clicked: wake it (unlocked: it answers at once), then open
  // the app once the phone is unlocked and wireless debugging is back (MIUI drops it while locked).
  // owner: {deviceId, pairId, posterUser} from the click. Every wait rechecks it, and the launch is
  // bound to the posting user by am start --user, never by a check followed by a package-only start.
  // Profile clicks instead take openProfileApp with the catalog captured at posting.
  openNotified(pkg, name, owner = {}) {
    if (!pkg || !this.server.current) return;
    if (owner.profile) return this._refuseNotif(null, 'work');
    const n = { seq: ++this._notifSeq, pkg, name, deviceId: owner.deviceId || '', pairId: owner.pairId || '',
      posterUser: owner.posterUser, at: Date.now(), unlocked: false, answered: false, woken: false,
      handoff: false, launched: false, timer: null, fallback: null };
    if (!this._notifOwnerCurrent(n)) return;
    if (!Number.isSafeInteger(n.posterUser) || n.posterUser < 0) { this._notifDrop(); return this._refuseNotif(null, 'user'); }
    this._notifDrop(); // a newer click replaces the older wait
    this.notified = n;
    // The wait has its own deadline: no click stays pending past NOTIFIED_MS, whatever the phone does.
    n.timer = setTimeout(() => { if (this.notified === n) this._refuseNotif(n, 'user'); }, NOTIFIED_MS);
    if (n.timer && n.timer.unref) n.timer.unref();
    this._notifCheck(n);
  }

  // The step that needs adb: prove the posting user is in front, then wake (or open at once with the
  // screen-off setting). Without adb the click stays pending and wakes: Bluetooth brings Wi-Fi up
  // through the existing handoff, and wireless debugging returns after unlock. Only the deadline,
  // a changed user or a lost owner refuses.
  async _notifCheck(n) {
    if (this.notified !== n || n.launched) return;
    if (!this._notifOwnerCurrent(n)) return this._notifDrop(n);
    const adbReady = this.bridge.state === 'ready' && !!this.bridge.serial;
    if (!adbReady) {
      this._wakeNotif(n);
      if (!n.handoff && this.server.current && this.server.current.transport === 'ble' && this.onNoAdb) {
        n.handoff = true;
        this.onNoAdb({ kind: 'app', app: n.pkg, title: n.name, deviceId: n.deviceId, notified: n });
      }
      return;
    }
    const serial = this.bridge.serial;
    const state = await this._notifUserCurrent(n);
    if (this.notified !== n || n.launched) return;
    if (this.bridge.serial !== serial) return; // the bridge change that moved it retries this step
    if (state === 'mismatch') return this._refuseNotif(n, 'user');
    if (state !== 'ok') { this._wakeNotif(n); return; } // unreadable: retry on a bridge change, refuse at the deadline
    if (!this._notifOwnerCurrent(n)) return this._notifDrop(n);
    if (this.getSettings().phone?.keepPanelOff) {
      n.launched = true;
      const ident = this._notifIdent(n, serial);
      const name = this._info(n.pkg, n.name).name;
      this._notifDrop(n);
      return this.openApp(n.pkg, name, ident);
    }
    this._wakeNotif(n);
    if (!n.answered && !n.fallback) {
      // An older app doesn't answer: open it after 2 s, under the same owner and user checks.
      n.fallback = setTimeout(() => {
        n.fallback = null;
        if (this.notified !== n) return;
        n.unlocked = true;
        this._openNotified();
      }, 2000);
      if (n.fallback.unref) n.fallback.unref();
    }
  }

  // The click's phone and pairing are still the live ones. A reconnect of the same pairing passes;
  // another device, a replaced session or a fresh pairing after Forget does not.
  _notifOwnerCurrent(n, c = this.server.current) {
    if (!n || !c || c.authed !== true || c.released === true || !n.deviceId || c.deviceId !== n.deviceId || !n.pairId) return false;
    if (this.pairLive) return this.pairLive(n.deviceId, n.pairId) === true;
    return c.pairId === n.pairId;
  }

  recheckNotified() {
    if (this.notified && !this._notifOwnerCurrent(this.notified)) this._notifDrop();
  }

  _notifIdent(n, serial = '') {
    return { deviceId: n.deviceId, pairId: n.pairId, posterUser: n.posterUser, serial };
  }

  _wakeNotif(n) {
    if (this.notified !== n || n.woken) return;
    if (!this._notifOwnerCurrent(n)) return this._notifDrop(n);
    n.woken = true;
    this.server.sendToClient({ t: T.PHONE_WAKE });
  }

  _notifDrop(n = this.notified) {
    if (!n || this.notified !== n) return;
    if (n.timer) clearTimeout(n.timer);
    if (n.fallback) clearTimeout(n.fallback);
    n.timer = null;
    n.fallback = null;
    this.notified = null;
  }

  // The launch still targets the user the notification named. The key's user narrows an `own`
  // notification; it never authorizes one by itself. 'ok' | 'mismatch' | 'unreadable'.
  _notifUserCurrent(n) {
    const adb = this.bridge && this.bridge.adb;
    const serial = this.bridge && this.bridge.serial;
    if (!adb || typeof adb.shell !== 'function' || !serial
        || !Number.isSafeInteger(n.posterUser) || n.posterUser < 0) return Promise.resolve('unreadable');
    return Promise.resolve(adb.shell(serial, 'am get-current-user', { timeout: 5000 })).then((r) => {
      if (!r || r.code !== 0) return 'unreadable'; // a failed command's output is not evidence
      const m = /^\s*(\d{1,10})\s*$/.exec(r.out || '');
      if (!m) return 'unreadable';
      return Number(m[1]) === n.posterUser ? 'ok' : 'mismatch';
    }).catch(() => 'unreadable');
  }

  _refuseNotif(n, kind = 'work') {
    if (n) this._notifDrop(n);
    this.bridge.emit('popup', 'away', { key: kind === 'work' ? NOTIF_WORK_KEY : NOTIF_USER_KEY });
  }

  _awake(m, ctx) {
    const n = this.notified;
    if (!n) return;
    if (!this._notifOwnerCurrent(n, ctx)) return this._notifDrop(n);
    n.answered = true;
    if (n.fallback) { clearTimeout(n.fallback); n.fallback = null; }
    if (!m.unlocked) {
      const phone = (this.server.current && this.server.current.name) || 'the phone';
      return void (m.waiting && this.bridge.emit('popup', 'away', `Unlock ${phone} to open ${n.name || 'the app'}`));
    }
    n.unlocked = true;
    this._openNotified();
  }

  // The one final step: prove the user again, keep the record until the bound open is dispatched,
  // and only then clear it. Every callback compares the same record, so a newer click, a Forget or
  // a takeover can never be completed by an older read.
  _openNotified() {
    const n = this.notified;
    if (!n || !n.unlocked || n.launched) return;
    if (Date.now() - n.at > NOTIFIED_MS) return this._refuseNotif(n, 'user');
    if (!this._notifOwnerCurrent(n)) return this._notifDrop(n);
    if (this.bridge.state !== 'ready' || !this.bridge.serial) {
      const ble = this.server.current && this.server.current.transport === 'ble'; // Wi-Fi first: onNoAdb
      if (ble && this.onNoAdb && !n.handoff) {
        n.handoff = true;
        this.onNoAdb({ kind: 'app', app: n.pkg, title: n.name, deviceId: n.deviceId, notified: n });
      }
      return; // the bridge change, the awake answer or the deadline decides
    }
    const serial = this.bridge.serial;
    this._notifUserCurrent(n).then((state) => {
      if (this.notified !== n || n.launched) return; // a newer click, Forget or a takeover owns the wait now
      if (Date.now() - n.at > NOTIFIED_MS) return this._refuseNotif(n, 'user');
      if (this.bridge.serial !== serial) return; // another transport answered nothing yet: its bridge change retries
      if (state === 'mismatch') return this._refuseNotif(n, 'user');
      if (state !== 'ok') return; // unreadable now: a bridge change retries, the deadline refuses
      if (!this._notifOwnerCurrent(n)) return this._notifDrop(n);
      n.launched = true;
      const ident = this._notifIdent(n, serial);
      const name = this._info(n.pkg, n.name).name;
      this._notifDrop(n);
      this.openApp(n.pkg, name, ident);
    }, () => {});
  }

  // The Wi-Fi handoff resumed this click after the hotspot came up (mac/mesh/main.js).
  resumeNotified(n) {
    if (this.notified !== n) return;
    if (!this._notifOwnerCurrent(n)) return this._notifDrop(n);
    this._notifCheck(n);
    this._openNotified();
  }

  // Mirroring's settings: the open phone screen window's Rotate and screen off ('rotate' | 'screenPower').
  screenAct(key) {
    if (key !== 'rotate' && key !== 'screenPower') return;
    const v = [...this.views.values()].find((x) => x.kind === 'screen' && !x.ending);
    if (!v) return;
    this._input(v, { t: 'nav', key });
    this.emit('change');
  }

  close(id) {
    const v = this.views.get(id);
    if (!v || !v.win || v.win.isDestroyed()) return;
    v.ending = true;
    this._endProfile(v);
    stopIPad(v, 'off', quitting);
    v.win.close();
  }

  closeAll() {
    this.profileEpoch++;
    this.openingIos = null;
    this.releaseAppPanel();
    for (const v of [...this.views.values()]) this.close(v.id);
  }

  get screenWithSound() {
    return [...this.views.values()].some((v) => v.kind === 'screen' && v.session && v.session.opts.audio);
  }

  _i18n() {
    const settings = this.getSettings();
    return I18n.create(I18n.resolveLanguage(settings.ui && settings.ui.language, app.getLocale()));
  }

  _open({ kind, app, title, titleKey = '', titleName = '', width, height, opts, hidden = false, sink = '', native = false, net = false, usb = '', relay = null, ios = null, ipadOwner = null, appUser = null, appDeviceId = '', appPairId = '', appSerial = '', appIdent = null, profileLaunch = null }) {
    if (profileLaunch && !profileLaunch.live()) return;
    if (!this.bridge.serial && kind !== 'netsound' && !net && !native && !usb && !relay) {
      // Through Bluetooth: the phone's hotspot first (main.js), then this window. The asking phone
      // is named, so the handoff can never be bound to whichever phone is active later.
      if (kind !== 'mic' && this.onNoAdb && this.onNoAdb({ kind, app, title, titleKey, titleName, width, height, opts, hidden,
        deviceId: this.server.current?.deviceId || '', appUser, appDeviceId, appPairId, appSerial })) return;
      return this.bridge.emit('popup', 'home', 'Set up wireless debugging on the Phone page first');
    }
    const id = nextId++;
    const iosScreen = ios || (usb && !opts?.control);
    const iosPicture = iosPhoneWindow({ usb, ios, native: native && kind === 'screen', os: this.server.current?.os, relay });
    // View-only captures and windows without phone navigation have no bar to move.
    const hasNavigation = (kind === 'screen' || kind === 'app') && !iosScreen;
    const controls = this._controls(hasNavigation);
    const bottomNav = controls === 'bottom' ? BOTTOM_NAV : 0;
    // backgroundThrottling stays off: a window that is only unfocused still decodes and plays
    // sound.
    const win = new BrowserWindow({
      width, height: height + bottomNav, minWidth: 220, minHeight: 300, title, show: false,
      titleBarStyle: 'hiddenInset', backgroundColor: '#000000',
      webPreferences: { preload: path.join(__dirname, 'preload-phoneview.js'), contextIsolation: true, nodeIntegration: false, backgroundThrottling: false },
    });
    const v = { id, kind, app, title, win, sink, native, net, usb, relay, ios, ipadOwner, hasNavigation, bottomNav,
      appUser, appDeviceId, appPairId, appSerial, appIdent, profileLaunch,
      session: null, keys: new KeyState(), size: null, ready: false, queue: [], screenOff: false, eaten: new Set() };
    this._send(v, 'phoneview:opts', this._opts(v));
    this.views.set(id, v);
    if (kind === 'app') setImmediate(() => this._stubs());
    const tellMinimized = () => this._send(v, 'phoneview:opts', { minimized: win.isMinimized() });
    win.loadFile(path.join(__dirname, 'phoneview.html'), { query: { kind, title, titleKey, titleName, controls, deviceId: this.server.current?.deviceId || '', ...(profileLaunch ? { profile: '1' } : {}), ...(iosScreen ? { screenOS: P.OS.IOS } : {}), ...(iosPicture ? { phoneOS: P.OS.IOS } : {}), ...(kind === 'mic' ? { sink, virtual: process.platform === 'linux' ? '1' : '' } : {}), language: this._i18n().locale } });
    if (!hidden) win.once('ready-to-show', () => {
      v.readyToShow = true;
      if (!profileLaunch) win.show();
      else if (v.started) this._presentProfile(v);
    });
    win.webContents.once('did-finish-load', () => {
      v.ready = true;
      for (const [ch, m] of v.queue.splice(0)) {
        // A retired profile window gets no media, even from a queue filled before the Close; one
        // waiting for its receipt still gets what it must decode.
        const media = v.profileLaunch && (ch === 'phoneview:video' || ch === 'phoneview:audio');
        if (media && (v.ending || !v.profileLaunch.live() || !(this._profileUsable(v) || this._profileArmed(v)))) continue;
        win.webContents.send(ch, m);
      }
      tellMinimized();
    });
    win.on('minimize', tellMinimized);
    win.on('restore', tellMinimized);
    win.on('show', tellMinimized);
    if (hasNavigation) {
      for (const event of ['restore', 'unmaximize', 'leave-full-screen']) win.on(event, () => this._fitControls(v));
    }
    if (kind === 'app') {
      for (const event of ['restore', 'unmaximize', 'leave-full-screen']) win.on(event, () => this._fitAppPhone(v));
    }
    if (profileLaunch) {
      win.on('close', () => this._endProfile(v));
      // A later hide or show can change Android's Close even without a new launch.
      for (const event of ['hide', 'show']) win.on(event, () => {
        if (this._profileUsable(v)) this.emit('change');
      });
    }
    if (kind === 'screen') {
      const refit = () => {
        if (v.size && (v.ios || v.usb || require('../shared/appturn.js').autoRotate(this.getSettings()))) this._fitScreen(v, v.size);
      };
      for (const ev of ['restore', 'unmaximize', 'leave-full-screen']) win.on(ev, refit);
    }
    if (ipadOwner) {
      win.on('close', () => stopIPad(v, 'off', quitting));
      win.webContents.on('did-start-navigation', (_e, _url, inPlace, mainFrame) => {
        if (mainFrame && !inPlace) stopIPad(v, 'off', quitting);
      });
      win.webContents.on('render-process-gone', () => stopIPad(v, 'lost'));
    }
    // A camera's window: closed, it only hides (the camera stops with Camera's switch).
    if (kind === 'camera') {
      win.on('close', (e) => {
        if (v.ending || quitting) return;
        e.preventDefault();
        win.hide();
        this.emit('change');
      });
      win.on('show', () => this.emit('change'));
    }
    win.on('closed', () => {
      if (profileLaunch) { v.ending = true; this._endProfile(v); }
      if (v.swipeTimer) clearInterval(v.swipeTimer);
      if (this.appPanel.remove(v)) this._sendOpts();
      if (v.screenOff && v.session && !v.session.closed) {
        try { v.session.setDisplayPower(true); } catch {}
      }
      if (v.session) v.session.stop();
      this.saver.closed(id); // a recording keeps what it has
      this.views.delete(id);
      if (this._shuttingDown && !this.views.size) this._retireIpc(); // the last window: nothing can arrive now
      this._stubs();
      this.emit('change');
    });
    this.emit('change');
    if (kind !== 'netsound' && !net) this._start(v, opts).catch((e) => {
      if (profileLaunch) {
        if (this.views.get(v.id) === v && !v.ending && profileLaunch.live()) this._profileResult('failed');
        return this.close(v.id);
      }
      if (v.ios && (v.ending || this.views.get(v.id) !== v || v.win.isDestroyed())) return;
      if (this.appPanel.remove(v)) this._sendOpts();
      if (v.kind === 'app') v.session?.stop();
      if (v.ios) v.failed = true;
      console.log(`[phone] ${kind} window: ${e.message}`);
      this._send(v, 'phoneview:status', { error: e.message, errorKey: e.messageKey, errorVars: e.messageVars,
        retryIpad: !!v.ios?.pad && v.ios.owner === this._iosOwner() });
    });
    return v;
  }

  _send(v, ch, m) {
    if (!v.win || v.win.isDestroyed()) return;
    if (v.profileLaunch && v.ending && (ch === 'phoneview:video' || ch === 'phoneview:audio')) return;
    if (!v.ready) return v.queue.push([ch, m]);
    v.win.webContents.send(ch, m);
  }

  async _start(v, opts) {
    const { adb, serial } = this.bridge;
    const profile = v.profileLaunch;
    if (profile && (!profile.live() || profile.route.adb !== adb || profile.route.serial !== serial)) return this.close(v.id);
    // Profile windows use the explicit-user launch below, outside the physical panel workflow.
    const dark = !profile && v.kind === 'app' && !v.native && this.getSettings().phone?.keepPanelOff === true;
    const appOwner = !profile && v.app && !v.native && !dark ? this.appPanel.capture() : null;
    v.keepPanelOff = dark;
    const owns = v.ios ? () => v.ios.owner === this._iosOwner() : null;
    const s = v.relay ? this.makeRelay(v.relay) : v.usb ? new iosusb.IosUsbScreen({ ...opts, id: v.usb }) : v.native ? new NativeScreen(this.server, opts, owns)
      : new Session(adb, serial, dark ? { ...opts, powerOn: false, keepActive: true } : opts);
    const current = () => this.views.get(v.id) === v && v.session === s && !v.ending && !s.closed
      && this.bridge.serial === serial && !v.win.isDestroyed();
    const tunneledAdb = serial && this.bridge.embeddedAdb?.attempt?.serial === serial;
    const via = v.native || v.usb || v.relay ? null : tunneledAdb ? 'embedded' : this.bridge.via;
    if (v.native && !v.usb) setImmediate(() => this.bridge._sound()); // its sound, when it plays it
    if (v.native) s.on('waiting', () => {
      const errorKey = v.ios?.pad ? 'On the iPad tap Share Screen, then Start Broadcast with TwinDesk selected' : 'Tap Start on the phone to share its screen';
      this._send(v, 'phoneview:status', { error: errorKey, errorKey });
    });
    v.session = s;
    if (v.kind === 'app') {
      const phone = this.server?.current;
      v.appPhoneOwner = { id: phone?.deviceId, socket: phone?.conn || phone?.ws, serial };
      // A click's window belongs to the exact phone and pairing it was opened for: a replaced session
      // or another phone never inherits it (its launch would name a stale identity).
      if (v.appUser !== null && v.appUser !== undefined
          && (!phone || phone.deviceId !== v.appDeviceId || (v.appSerial && v.appSerial !== serial)
            || (v.appPairId && !this._notifOwnerCurrent({ deviceId: v.appDeviceId, pairId: v.appPairId }, phone)))) {
        this.close(v.id);
        return;
      }
    }
    s.on('size', (size) => {
      v.size = size;
      this._send(v, 'phoneview:size', size);
      const auto = require('../shared/appturn.js').autoRotate(this.getSettings());
      if (v.kind === 'app') require('../shared/appturn.js').appSized(v, size, auto); // the app turned its display round (#258)
      else if (v.kind === 'screen' && (v.ios || v.usb || auto)) this._fitScreen(v, size);
      else if ((v.kind === 'camera' || !v.shaped) && v.win && !v.win.isDestroyed()) {
        const aspect = size.width / size.height;
        if (v.kind === 'screen' && v.bottomNav) v.win.setAspectRatio(aspect, { width: 0, height: this._chromeHeight(v) });
        else v.win.setAspectRatio(aspect); // Auto-rotate off: the window keeps its shape
      }
      v.shaped = true;
    });
    s.on('video', (p) => {
      if (profile) {
        if (!current() || v.retired) return;
        if (!this._profileUsable(v)) {
          if (p.config) v.videoConfig = p;
          // Pictures from before placement are no evidence and are never delivered. Once armed,
          // frames go to the page for its receipt only; input stays off until it answers.
          if (!this._profileArmed(v)) return;
          if (v.appFrame?.profile) {
            if (p.config) v.appFrame.key = false;
            else if (p.key) v.appFrame.key = true;
          }
        }
      }
      if (v.lockedAppDisplay && (!current() || !this.appPanel.owns(v.panelLease))) return;
      if (v.blockLockedVideo) {
        if (p.config) v.lockedVideoConfig = p;
        return;
      }
      this._send(v, 'phoneview:video', p);
    });
    s.on('audio', (p) => !p.config && (!profile || (current() && this._profileUsable(v))) && this._send(v, 'phoneview:audio', p.data));
    s.on('closed', (why, metadata) => {
      if (v.session !== s) return; // one a flip replaced
      if (profile && !v.ending) {
        if (!v.profileReady && profile.live()) this._profileResult('failed');
        return this.close(v.id);
      }
      stopIPad(v, 'lost', quitting);
      v.appFrame = null;
      if (this.appPanel.remove(v)) this._sendOpts();
      if (v.ios) v.failed = true;
      this._send(v, 'phoneview:status', { closed: why, closedKey: metadata && metadata.messageKey, closedVars: metadata && metadata.messageVars,
        retryIpad: !!v.ios?.pad && !v.ending && v.ios.owner === this._iosOwner() });
      if (v.kind === 'camera' && why !== 'stopped') {
        v.error = why;
        this.emit('change');
      }
    });
    if (profile) {
      const live = () => current() && profile.live();
      if (v.appPhoneOwner.id !== v.appIdent.device || !live()) return this.close(v.id);
      await s.start();
      if (!live()) return this.close(v.id);
      if (!await this.appPanel.waitForVirtualDisplay(s, live) || !live()) {
        if (live()) this._profileResult('failed');
        return this.close(v.id);
      }
      const displayId = displayIdOf(s.log);
      v.profileDisplayId = displayId;
      const shell = (command, options) => profile.route.adb.shell(profile.route.serial, command, options);
      const result = await startAppAs({ preflight: profile.preflight, displayId, maker: profile.maker, live });
      if (result !== 'ok' || !live()) {
        // A definitive loss of this profile at start retires the whole snapshot: another app of
        // the same profile already open is no longer usable either.
        if (live()) {
          if (this._profileLost(result)) this._retireProfileCatalog(profile.request.inventory);
          this._profileResult(result);
        }
        return this.close(v.id);
      }
      // "Starting" proves neither placement nor capture: the exact app and Android user must be on
      // this session's own display, and the page must decode a post-placement keyframe, before the
      // window shows a frame, takes input or gets a Dock icon.
      const placed = await verifyPlaced({ ident: v.appIdent, kind: profile.request.kind, comp: profile.request.comp, displayId, shell, live });
      if (placed !== 'ok' || !live()) {
        if (live()) {
          if (this._profileLost(placed)) this._retireProfileCatalog(profile.request.inventory);
          this._profileResult(placed);
        }
        return this.close(v.id);
      }
      if (!await this._waitForProfileFrame(v, s, live) || !live()) {
        if (live()) this._profileResult('failed');
        return this.close(v.id);
      }
      v.profileArmed = false;
      v.started = true;
      this._send(v, 'phoneview:status', { ready: true, via });
      if (v.readyToShow) this._presentProfile(v);
      return;
    }
    const panel = dark ? this.appPanel.begin(v) : null;
    v.panelLease = panel;
    const live = () => current() && (!dark || this.appPanel.owns(panel));
    // A click's window waits for the unlock instead: the locked-display start names no Android user.
    v.lockedAppDisplay = dark && v.appUser == null && !v.relay && !v.usb && !!opts.newDisplay &&
      !!panel?.id && panel.id === this.phone?.infoId && this.phone?.info?.sdk >= 33 &&
      /^[A-Za-z][\w]*(?:\.[\w]+)+$/.test(v.app);
    const lockedStart = v.lockedAppDisplay && (await this.appPanel.deviceLocked(panel, live) === true ||
      await this.appPanel.keyguardShowing(panel, live) === true);
    v.blockLockedVideo = !!lockedStart;
    const waitForUnlock = async () => {
      const errorKey = 'Wake and unlock the phone to open this app.';
      const waiting = () => this._showUnlock(v);
      if (panel && await this.appPanel.waitUnlocked(panel, live, waiting)) return true;
      if (panel ? live() : current()) throw Object.assign(new Error(errorKey), { messageKey: errorKey });
      return false;
    };
    if (dark && !lockedStart && !await waitForUnlock()) return;
    if (v.app && !live()) return;
    if (appOwner && !this.appPanel.wake(appOwner)) { s.stop(); return; }
    await s.start();
    if (v.ios && (v.ending || v.session !== s || s.closed || !owns() || v.win.isDestroyed())) return;
    if (v.app && !live()) { s.stop(); return; }
    v.started = true;
    if (!lockedStart) this._send(v, 'phoneview:status', { ready: true, via });
    if (!v.app) return;

    if (lockedStart) {
      if (await this.appPanel.waitForVirtualDisplay(s, live) && live()) {
        s.startApp(v.app);
        if (await this._showLockedApp(v, s, panel, live, via)) return;
      }
      if (!live() || v.win.isMinimized()) { s.stop(); return; }
      v.blockLockedVideo = true;
    }

    // Give scrcpy time to announce the app display for the HyperOS full-screen launch.
    if (!dark && !v.native && !appOwner) s.tap(ANDROID.WAKEUP);
    const maker = this.phone?.info?.maker;
    await new Promise((resolve) => setTimeout(resolve, 300));
    if (!live() || (dark && !await waitForUnlock()) || !live()) { s.stop(); return; }
    // A click's window rechecks its phone and pairing immediately before the launch: the launch
    // names the user, and this keeps it from ever naming one for a retired pairing.
    if (v.appUser !== null && v.appUser !== undefined
        && !this._notifOwnerCurrent({ deviceId: v.appDeviceId, pairId: v.appPairId })) { s.stop(); return; }
    // A click's launch also re-proves its phone and pairing at each step inside the launcher: a Forget
    // during activity resolution stops the start (startApp calls live() after each await).
    const launchLive = v.appUser !== null && v.appUser !== undefined
      ? () => live() && this._notifOwnerCurrent({ deviceId: v.appDeviceId, pairId: v.appPairId })
      : live;
    const started = await startApp(s, { adb, serial, maker, app: v.app, user: v.appUser, live: launchLive });
    if (!live()) { s.stop(); return; }
    if (v.appUser !== null && v.appUser !== undefined && started === false) {
      // The launch could not be bound to the posting user: open nothing rather than the copy that
      // happens to be in front.
      this.bridge.emit('popup', 'away', { key: NOTIF_USER_KEY });
      s.stop();
      this.close(v.id);
      return;
    }
    if (dark) await this._blankAfterAppFrame(v, s, panel, live);
  }

  _fitScreen(v, size) {
    const win = v.win;
    if (!screenSize(size.width, size.height) || v.ending || win.isDestroyed() || !win.isNormal()) return;
    const aspect = size.width / size.height;
    // The encoder rounds scaled dimensions to even pixels.
    if (v.videoAspect && Math.abs(aspect / v.videoAspect - 1) < 0.01) return;
    const bounds = win.getBounds();
    const content = win.getContentBounds();
    const work = screen.getDisplayMatching(bounds).workArea;
    const extraW = bounds.width - content.width;
    const chromeHeight = this._chromeHeight(v);
    const extraH = bounds.height - content.height + chromeHeight;
    const [minW, minH] = win.getMinimumSize();
    const long = Math.max(content.width, content.height - chromeHeight);
    const w = aspect >= 1 ? long : long * aspect;
    const h = w / aspect;
    const maxScale = Math.min((work.width - extraW) / w, (work.height - extraH) / h);
    const minScale = Math.max((minW - extraW) / w, (minH - extraH) / h);
    const scale = Math.min(maxScale, Math.max(1, minScale));
    const width = Math.min(work.width, Math.max(minW, Math.round(w * scale + extraW)));
    const height = Math.min(work.height, Math.max(minH, Math.round(h * scale + extraH)));
    const x = Math.max(work.x, Math.min(work.x + work.width - width, bounds.x + Math.round((bounds.width - width) / 2)));
    const y = Math.max(work.y, Math.min(work.y + work.height - height, bounds.y + Math.round((bounds.height - height) / 2)));
    v.videoAspect = aspect;
    win.setAspectRatio(aspect, { width: 0, height: chromeHeight });
    if (bounds.x !== x || bounds.y !== y || bounds.width !== width || bounds.height !== height) {
      win.setBounds({ x, y, width, height });
    }
  }

  _showUnlock(v) {
    const errorKey = 'Wake and unlock the phone to open this app.';
    this._send(v, 'phoneview:status', { error: errorKey, errorKey });
  }

  _unblockAppVideo(v) {
    v.blockLockedVideo = false;
    if (v.lockedVideoConfig) this._send(v, 'phoneview:video', v.lockedVideoConfig);
    v.lockedVideoConfig = null;
  }

  async _showLockedApp(v, s, panel, live, via) {
    if (!live() || v.win.isMinimized() || !await this.appPanel.waitForApp(s, v.app, live, true) || !live()) return false;
    const frame = { panel, capture: s.scid, receipt: randomUUID() };
    const received = new Promise((resolve) => { frame.complete = resolve; });
    v.appFrame = frame;
    const timeout = setTimeout(() => frame.complete(false), 1500);
    this._send(v, 'phoneview:status', { ready: true, via, appFrame: frame.receipt, freshAppFrame: true });
    this._unblockAppVideo(v);
    s.simple(TYPE.RESET_VIDEO);
    try {
      return await received && live();
    } finally {
      clearTimeout(timeout);
      if (v.appFrame === frame) v.appFrame = null;
    }
  }

  async _blankAfterAppFrame(v, s, panel, live) {
    if (!live() || (this.appPanel.off && !v.blockLockedVideo) ||
        !await this.appPanel.waitForApp(s, v.app, live) || !live()) return false;
    this._unblockAppVideo(v);
    if (this.appPanel.off) {
      this._send(v, 'phoneview:status', { ready: true });
      s.simple(TYPE.RESET_VIDEO);
      return true;
    }
    v.appFrame = { panel, capture: s.scid };
    this._send(v, 'phoneview:status', { ready: true, appFrame: s.scid });
    s.simple(TYPE.RESET_VIDEO);
    return true;
  }

  async _resumeDarkApp(v) {
    const { session: s, panelLease: panel } = v;
    const live = () => this.views.get(v.id) === v && v.session === s && !v.ending && !s?.closed
      && this.appPanel.owns(panel);
    if (!live()) return;
    this.appPanel.retry(panel);
    // Before the first picture, the existing startup routine will notice the retry.
    if (!s?.videoStarted || v.resuming) return;
    v.appFrame = null;
    v.resuming = true;
    try {
      if (v.lockedAppDisplay && (await this.appPanel.deviceLocked(panel, live) === true ||
          await this.appPanel.keyguardShowing(panel, live) === true) &&
          await this._showLockedApp(v, s, panel, live)) return;
      if (!live() || (v.lockedAppDisplay && v.win.isMinimized())) return;
      if (!await this.appPanel.waitUnlocked(panel, live, () => this._showUnlock(v))) {
        if (live()) this._showUnlock(v);
        return;
      }
      if (!await this._blankAfterAppFrame(v, s, panel, live) && live()) s.simple(TYPE.RESET_VIDEO);
    } catch (_) {
      if (live()) this._showUnlock(v);
    } finally {
      v.resuming = false;
    }
  }

  releaseAppPanel() {
    if (this.appPanel?.release()) this._sendOpts();
  }

  _controls(hasNavigation) {
    return hasNavigation && this.getSettings().phone?.controls === 'bottom' ? 'bottom' : 'top';
  }

  _chromeHeight(v) {
    return PHONEVIEW_BAR + (v.bottomNav || 0) + (v.toolbarHeight || 0);
  }

  applyControls() {
    for (const v of this.views.values()) {
      if (!v.hasNavigation || v.ending || v.win.isDestroyed()) continue;
      this._fitControls(v);
      this._send(v, 'phoneview:opts', { controls: this._controls(v.hasNavigation) });
    }
  }

  _fitControls(v) {
    if (v.ending || v.win.isDestroyed() || !v.win.isNormal()) return;
    const height = this._controls(v.hasNavigation) === 'bottom' ? BOTTOM_NAV : 0;
    const delta = height - v.bottomNav;
    if (!delta) return;
    v.bottomNav = height;
    this._resizeChrome(v, delta);
  }

  _resizeChrome(v, delta) {
    const win = v.win;
    if (v.kind === 'screen' && v.size) {
      const aspect = v.videoAspect || v.size.width / v.size.height;
      win.setAspectRatio(aspect, { width: 0, height: this._chromeHeight(v) });
    }
    if (!delta || !win.isNormal()) return;
    const bounds = win.getBounds();
    const work = screen.getDisplayMatching(bounds).workArea;
    const [, minHeight] = win.getMinimumSize();
    const height = Math.min(work.height, Math.max(minHeight, bounds.height + delta));
    const y = Math.max(work.y, Math.min(bounds.y, work.y + work.height - height));
    if (height !== bounds.height || y !== bounds.y) win.setBounds({ ...bounds, y, height });
  }

  // The window's switches as they are now (its buttons light up).
  _opts(v) {
    const ph = this.getSettings().phone || {};
    const mirrorPreview = v.ios && this.phone.pairing?.previews?.owner(v.ios.owner) ? v.id : null;
    return { mirrorPreview, enterSends: ph.enterSends !== false, autoRotate: ph.autoRotate !== false, arrowSwipe: ph.arrowSwipe === true, screenOff: !!v.screenOff || (!v.native && (v.kind === 'app' || v.kind === 'screen') && this.appPanel?.off === true), pinned: !!(v.win && !v.win.isDestroyed() && v.win.isAlwaysOnTop()) };
  }

  // Return sends / Arrow keys swipe changed (here, or on the Phone page): every window shows it.
  applyOpts() {
    if (!this.getSettings().phone?.keepPanelOff) this.appPanel?.release();
    this._sendOpts();
  }

  panelPreferenceChanged() {
    this.applyOpts();
    if (this.getSettings().phone?.keepPanelOff !== true) return;
    // A black window has no app session to preserve. Retry it with Keep panel off enabled.
    for (const v of [...this.views.values()]) {
      if (v.kind === 'app' && !v.keepPanelOff && (v.session?.closed || (v.started && !v.session?.videoStarted))) {
        if (v.profileLaunch) this.reopenProfile(v);
        else if (v.appUser == null) this.openApp(v.app, v.title, null);
        else this._retryBound(v);
      }
    }
  }

  reopenProfile(v) {
    if (!v.profileLaunch || !v.profileLaunch.live() || this.views.get(v.id) !== v || v.ending) return false;
    const { request, route } = v.profileLaunch;
    this.close(v.id);
    return this.openProfileApp(request, route);
  }

  // A settings retry has no fresh click. Keep the original socket and verified ADB serial, and
  // confirm the user again without starting the notification wake or handoff or touching its wait.
  async _retryBound(v) {
    if (v.retrying || v.ending || v.win.isDestroyed()) return;
    const s = v.session;
    const owner = v.appPhoneOwner;
    const serial = v.appSerial;
    const n = { deviceId: v.appDeviceId, pairId: v.appPairId, posterUser: v.appUser };
    const bindingCurrent = () => {
      const phone = this.server.current;
      return owner?.socket?.readyState === 1 && owner.id === n.deviceId
        && owner.socket === (phone?.conn || phone?.ws) && serial && owner.serial === serial
        && this.bridge.state === 'ready' && this.bridge.serial === serial;
    };
    const refuse = () => { this.close(v.id); this._refuseNotif(null, 'user'); };
    if (!this._notifOwnerCurrent(n)) return this.close(v.id);
    if (!bindingCurrent()) return refuse();

    v.retrying = true;
    let state = 'unreadable';
    try { state = await this._notifUserCurrent(n); } catch {} // an ADB error cannot prove the user
    v.retrying = false;
    if (this.views.get(v.id) !== v || v.session !== s || v.ending || v.win.isDestroyed()
        || this.getSettings().phone?.keepPanelOff !== true || !(s?.closed || (v.started && !s?.videoStarted))) return;
    if (!this._notifOwnerCurrent(n)) return this.close(v.id);
    if (!bindingCurrent() || state !== 'ok') return refuse();
    this.openApp(v.app, v.title, this._notifIdent(n, serial));
  }

  _sendOpts() {
    for (const v of this.views.values()) if (v.kind !== 'sound' && v.kind !== 'netsound' && v.kind !== 'mic') this._send(v, 'phoneview:opts', this._opts(v));
  }

  // Return in a chat app, an arrow that swipes (shared/phonechat.js): done here, the key (and its
  // release) left out. True when the key was used up.
  _special(v, code, down) {
    if (!down) return v.eaten.delete(code);
    if (v.eaten.has(code)) return true; // held: once
    const ph = this.getSettings().phone || {};
    const s = v.session;
    let done = false;
    const dir = chat.swipeOf(code, ph.arrowSwipe === true, v.keys.held);
    if (dir) {
      this._swipe(v, dir);
      done = true;
    } else if (chat.isEnter(code)) {
      const generation = v.profileGeneration;
      done = chat.enter({
        on: ph.enterSends !== false,
        all: ph.enterAll === true,
        pkg: v.app || this.activeApp,
        shift: v.keys.held.has('ShiftLeft') || v.keys.held.has('ShiftRight'),
        // A profile window may use only what its own display carries: the phone's Accessibility
        // Send acts on whatever app is in front there, so it is never used from here.
        a11y: v.profileLaunch ? false : this.a11y,
        phoneSend: (all) => this.server.sendToClient(all ? { t: T.PHONE_SEND, all: true } : { t: T.PHONE_SEND }),
        // A delayed key (Instagram's Tab then Enter) must still find the original usable view and
        // session when it runs: a withdrawal or Close in between cancels it.
        tap: (k) => v.profileLaunch
          ? v.profileGeneration === generation && v.session === s && this._profileUsable(v) && s.tap(k)
          : !s.closed && s.tap(k),
        text: (t) => s.text(t),
      });
    }
    if (done) v.eaten.add(code);
    return done;
  }

  _saveIosPreview(v, m) {
    const s = v.session;
    if (!v.ios || v.ending || v.id !== m.capture || !v.started || !s?.on_ || !s.req || s.closed || !s.owns?.()) return;
    const size = s.size;
    if (!size) return;
    const sw = s.screen?.w, sh = s.screen?.h;
    const display = sw && sh && Math.abs((sw / sh) / (size.width / size.height) - 1) < 0.01
      ? { width: sw, height: sh } : size;
    const info = this.phone.infoId === v.ios.deviceId ? this.phone.info : null;
    if (this.phone.pairing?.previews?.save(v.ios.owner, m.jpeg, display, info)) this.phone.emit('change');
  }

  _input(v, m) {
    if (quitting && v.ipadOwner) return;
    if (v.profileLaunch) {
      // Only operations this window's own display can carry. Copy, recording, drag-out, the
      // notification shade, rotation, screen power and the volume/media keys act on the phone or
      // the person's files, not on the selected app's display.
      if (m.t === 'shot' || m.t === 'rec' || m.t === 'dragOut') return;
      if (m.t === 'nav' && !PROFILE_NAV.has(m.key)) return;
      if (m.t === 'key' && PHONE_WIDE_KEYS.has(m.code)) return;
    }
    if (m.t === 'mirrorPreview') return this._saveIosPreview(v, m);
    if (m.t === 'retryIpad') return this._retryIos(v);
    if (m.t === 'toolbarHeight') {
      if ((v.kind !== 'screen' && v.kind !== 'app') || v.ios || !Number.isInteger(m.height) || m.height < 0 || m.height > 200) return;
      const delta = m.height - (v.toolbarHeight || 0);
      v.toolbarHeight = m.height;
      if (v.kind === 'screen' && v.size && !v.win.isDestroyed()) this._resizeChrome(v, delta);
      return;
    }
    if (handleIPad(this, v, m)) return;
    // Keep on top (the title bar's pin): the window's own, no phone needed. 'floating': over other
    // apps' windows, under menus and the Dock.
    if (m.t === 'pin') {
      const on = !v.win.isAlwaysOnTop();
      v.win.setAlwaysOnTop(on, 'floating');
      return this._send(v, 'phoneview:opts', { pinned: on });
    }
    if (m.t === 'toggle' && (m.what === 'enterSends' || m.what === 'arrowSwipe' || m.what === 'autoRotate')) {
      const ph = this.getSettings().phone;
      ph[m.what] = m.what === 'arrowSwipe' ? ph.arrowSwipe !== true : ph[m.what] === false; // the others are on unless switched off
      this.bridge.emit('save');
      this.applyOpts();
      return this.emit('change');
    }
    const s = v.session;
    const size = v.size;
    if (!s || s.closed || (v.lockedAppDisplay && !this.appPanel.owns(v.panelLease))) return;
    // A camera's picture isn't the phone's screen: touches and keys there would land on whatever the screen shows.
    if (v.kind === 'camera' && (m.t === 'touch' || m.t === 'scroll' || m.t === 'key' || m.t === 'text')) return;
    const num = (x) => (Number.isFinite(x) ? x : 0);
    switch (m.t) {
      case 'appFrame': {
        const frame = v.appFrame;
        if (v.kind !== 'app' || v.ending || !frame || m.capture !== (frame.receipt || s.scid) || frame.capture !== s.scid) break;
        if (frame.profile && (frame.receipt !== v.profileGeneration || !frame.key || !this._profileArmed(v))) break;
        v.appFrame = null;
        if (frame.profile) {
          // This page decoded a post-placement keyframe for this exact window and session.
          v.videoWait?.finish(true);
          break;
        }
        if (frame.complete) {
          frame.complete(this.appPanel.owns(frame.panel) && !v.win.isMinimized());
          break;
        }
        if (this.getSettings().phone?.keepPanelOff && ![...this.views.values()].some((window) => window.screenOff)
            && this.appPanel.blank(frame.panel, v)) this._sendOpts();
        break;
      }
      case 'touch': // a finger (pointer ≥ 0) or the mouse (-1) at video coordinates
        // A gesture holds a file only while it lasts: the phone names it again for the next one.
        if (m.action === ACTION.DOWN || m.action === ACTION.UP) this.mirrorDrag.clear();
        if (!size || (m.action === ACTION.HOVER_MOVE && (this.getSettings().phone || {}).hover === false)) return; // Phone › Hover off (#330)
        s.touch(m.action | 0, Math.max(-3, Math.min(9, m.pointer | 0)), num(m.x), num(m.y), size.width, size.height,
          m.action === ACTION.UP ? 0 : 1, m.actionButton | 0, m.buttons | 0);
        break;
      case 'scroll':
        if (!size) return;
        s.scroll(num(m.x), num(m.y), size.width, size.height, num(m.hs), num(m.vs), 0);
        break;
      case 'key': {
        if (typeof m.code !== 'string') return;
        if (typeof s.keyCode === 'function') { // an iPhone on the cable: a HID keyboard, its own layout (iosusb.js); a phone through another computer (phone-relay.js)
          const swapR = s.os === 'android' && P.keySwapNeeded(P.OS.MAC, P.OS.ANDROID) && this.getSettings().keys?.swapCtrlCmd !== false;
          s.keyCode(swapR ? P.mapKeyFromOtherPlatform(m.code) : m.code, !!m.down);
          break;
        }
        const swap = P.keySwapNeeded(P.OS.MAC, P.OS.ANDROID) && this.getSettings().keys?.swapCtrlCmd !== false;
        let code = swap ? P.mapKeyFromOtherPlatform(m.code) : m.code;
        if (this._special(v, code, !!m.down)) break;
        const uhid = (this.getSettings().phone || {}).uhid === true;
        if (!uhid) { // by what the key types here, not its place on Android's QWERTY (shared/phonetype.js, #260)
          const r = (v.type || (v.type = new (require('../shared/phonetype.js').PhoneType)())).fromWindow({ code, down: !!m.down, repeat: !!m.repeat, key: m.key, shift: !!m.shift, ctrl: !!m.ctrl, meta: !!m.meta, altGr: !!m.altGr });
          if (r.text) { s.text(r.text); break; }
          if (!r.code) break;
          code = r.code;
        }
        const e = v.keys.event(code, !!m.down);
        if (uhidKey(s, uhid, code, !!m.down)) break; // a HID keyboard (#123)
        if (e) s.key(m.down ? ACTION.DOWN : ACTION.UP, e.keycode, e.meta, m.repeat ? 1 : 0);
        break;
      }
      case 'text': // what this computer's IME composed (phoneview-renderer.js, #447)
        if (typeof m.text !== 'string' || !m.text || m.text.length > 1000) return;
        // scrcpy types only what Android's virtual keyboard map has (Latin letters and their accents);
        // Hangul, Han characters, kana go through the phone's clipboard and a paste, as Ctrl+V does.
        // A profile window never touches the phone's clipboard: text it cannot type is dropped.
        if (/^[\x20-\x7e -ɏ]*$/.test(m.text) || typeof s.setClipboard !== 'function') { if (typeof s.text === 'function') s.text(m.text); }
        else if (!v.profileLaunch) s.setClipboard(m.text, true);
        break;
      case 'nav': {
        const k = { back: ANDROID.BACK, home: ANDROID.HOME, recents: ANDROID.APP_SWITCH, power: ANDROID.POWER, volumeUp: ANDROID.VOLUME_UP, volumeDown: ANDROID.VOLUME_DOWN }[m.key];
        if (m.key === 'back') { s.backOrScreenOn(ACTION.DOWN); s.backOrScreenOn(ACTION.UP); } else if (k) s.tap(k);
        if (m.key === 'notifications') s.simple(TYPE.EXPAND_NOTIFICATIONS);
        if (m.key === 'rotate') s.simple(TYPE.ROTATE);
        // The phone's own screen off, its picture still here (scrcpy's display power).
        if (m.key === 'screenPower' && (v.kind === 'screen' || v.kind === 'app') && !v.native) { // an app window too: its app runs with the phone dark (#247)
          const relayed = !!v.relay && v.relay.os === 'android'; // another computer's phone: this phone's panel isn't its
          if (!relayed && ![...this.views.values()].some((window) => window.screenOff) && this.appPanel?.toggle()) {
            this._sendOpts();
            break;
          }
          v.screenOff = !v.screenOff;
          s.setDisplayPower(!v.screenOff);
          this._send(v, 'phoneview:opts', { screenOff: v.screenOff });
        }
        break;
      }
      case 'resetVideo': // the window skipped frames: a keyframe now
        s.simple(TYPE.RESET_VIDEO);
        break;
      case 'cameraTorch':
        if (v.kind === 'camera') { v.torch = !!m.on; s.setTorch(v.torch); }
        break;
      case 'cameraZoomIn':
        if (v.kind === 'camera') s.zoomIn();
        break;
      case 'cameraZoomOut':
        if (v.kind === 'camera') s.zoomOut();
        break;
      case 'cameraSwitch': { // the other camera: a session of its own
        if (v.kind !== 'camera') break;
        this._flip(v, v.facing === 'front' ? 'back' : 'front');
        break;
      }
      case 'resize': // an app window changed size: its virtual display follows (flex)
        if (v.kind === 'app' && m.w > 50 && m.h > 50) {
          s.resizeDisplay(...require('../shared/appturn.js').appResized(v, m)); // a phone-like size (shared/appsize.js), swapped back while the app has it turned (#258)
          this._fitAppPhone(v);
        }
        break;
      case 'swipe':
        if (typeof m.dir === 'string') this._swipe(v, m.dir);
        break;
      default: break;
    }
  }

  _swipe(v, dir) {
    const s = v.session;
    const size = v.size;
    if (!s || s.closed || v.ending || !size) return;
    if (v.swiping) {
      // Buffer at most 1 subsequent swipe so rapid taps are never dropped
      v.pendingSwipe = dir;
      return;
    }
    v.swiping = true;

    const w = size.width;
    const h = size.height;
    let startX, startY, endX, endY;

    // Inverted directional swipe for natural navigation:
    // ArrowDown -> content moves down (finger swipes UP from bottom to top)
    // ArrowUp -> content moves up (finger swipes DOWN from top to bottom)
    // ArrowRight -> content moves right (finger swipes LEFT from right to left)
    // ArrowLeft -> content moves left (finger swipes RIGHT from left to right)
    switch (dir) {
      case 'down':
        startX = Math.round(w * 0.5);
        startY = Math.round(h * 0.78);
        endX = Math.round(w * 0.5);
        endY = Math.round(h * 0.22);
        break;
      case 'up':
        startX = Math.round(w * 0.5);
        startY = Math.round(h * 0.22);
        endX = Math.round(w * 0.5);
        endY = Math.round(h * 0.78);
        break;
      case 'right':
        startX = Math.round(w * 0.82);
        startY = Math.round(h * 0.5);
        endX = Math.round(w * 0.18);
        endY = Math.round(h * 0.5);
        break;
      case 'left':
        startX = Math.round(w * 0.18);
        startY = Math.round(h * 0.5);
        endX = Math.round(w * 0.82);
        endY = Math.round(h * 0.5);
        break;
      default:
        v.swiping = false;
        return;
    }

    const duration = 160; // ms: natural flick duration
    const startTime = Date.now();
    const dx = endX - startX;
    const dy = endY - startY;

    // Send touch down directly over control socket (pointer: -2 = FINGER)
    s.touch(ACTION.DOWN, -2, startX, startY, w, h, 1, 0, 0);

    const timer = setInterval(() => {
      if (s.closed || v.ending || this.views.get(v.id) !== v || (v.profileLaunch && !this._profileUsable(v))) {
        clearInterval(timer);
        v.swiping = false;
        v.swipeTimer = null;
        v.pendingSwipe = null;
        return;
      }

      const elapsed = Date.now() - startTime;
      const progress = Math.min(1, elapsed / duration);

      if (progress < 1) {
        // Mild ease-in curve (t^1.15): starts cleanly without jerk and maintains brisk velocity
        // right through release (ACTION.UP), ensuring Android's VelocityTracker detects a
        // natural fling and triggers a smooth inertia scroll.
        const ease = Math.pow(progress, 1.15);
        const curX = Math.round(startX + dx * ease);
        const curY = Math.round(startY + dy * ease);
        s.touch(ACTION.MOVE, -2, curX, curY, w, h, 1, 0, 0);
      } else {
        clearInterval(timer);
        v.swipeTimer = null;
        // Liftoff at terminal position with authentic release velocity
        s.touch(ACTION.UP, -2, endX, endY, w, h, 0, 0, 0);
        v.swipeRelease = setTimeout(() => {
          v.swipeRelease = null;
          if (v.ending || this.views.get(v.id) !== v || (v.profileLaunch && !this._profileUsable(v))) { v.swiping = false; v.pendingSwipe = null; return; }
          v.swiping = false;
          if (v.pendingSwipe) {
            const next = v.pendingSwipe;
            v.pendingSwipe = null;
            this._swipe(v, next);
          }
        }, 30);
      }
    }, 10);
    v.swipeTimer = timer;
  }

  shutdown() {
    // Terminal: both quit paths call this once and never reuse the instance. Input stops now, but
    // this instance's two IPC callbacks stay until its last window has closed, so a recording
    // running at quit still writes the parts the window sends while it tears down; the window's
    // closed event ends the file. Every other PhoneViews keeps its own (Multi-device: one per phone).
    this._shuttingDown = true;
    this.closeAll();
    for (const st of this.stubs.values()) st.stop();
    this.stubs.clear();
    if (!this.views.size) this._retireIpc(); // nothing left that could deliver a part
  }

  _retireIpc() {
    if (this._ipcRetired) return;
    this._ipcRetired = true;
    ipcMain.removeListener('phoneview:in', this._ipcIn);
    ipcMain.removeListener('phoneview:drop', this._ipcDrop);
  }

  // ---- the Dock ----

  _info(pkg, name) {
    const a = (this.phone.apps || []).find((x) => x.id === pkg);
    return { id: `phone:${pkg}`, name: (a && a.name) || name || pkg, icon: (a && a.icon) || '' };
  }

  // One Dock icon per phone app with windows here: click brings them up, Quit closes them.
  _stubs() {
    const open = new Map();
    const eligible = (v) => v.kind === 'app' && !v.ending && v.win && !v.win.isDestroyed()
      && (!v.profileLaunch || this._profileUsable(v));
    const groupOf = (v) => v.appIdent ? identKey(v.appIdent) : v.app;
    for (const v of this.views.values()) {
      if (!eligible(v)) continue;
      const key = groupOf(v);
      open.set(key, [...(open.get(key) || []), v]);
    }
    for (const [key, st] of this.stubs) if (!open.has(key)) { st.stop(); this.stubs.delete(key); }
    for (const [key, vs] of open) {
      if (!this.stubs.has(key)) {
        const { app: pkg, appIdent, title, profileLaunch } = vs[0];
        const row = profileLaunch && this.phone.profileApp(profileLaunch.request.inventory, appIdent, profileLaunch.request);
        if (profileLaunch && !row) continue;
        const info = row ? { id: stubId(appIdent), name: row.name, icon: row.icon, transientGroup: key } : this._info(pkg, title);
        const stub = new DockStub(info, (ev, i) => {
          if (this.stubs.get(key) !== stub) return;
          const ws = [...this.views.values()].filter((v) => eligible(v) && groupOf(v) === key);
          if (ev === 'quit') return ws.forEach((v) => v.win.close());
          const w = ws[ev === 'focus' ? i : 0];
          if (w?.profileLaunch) return this._revalidateProfilePlacement(w, true);
          if (w) {
            app.focus({ steal: true }); // TwinDesk has no Dock icon of its own
            w.win.show();
            w.win.focus();
          }
        });
        this.stubs.set(key, stub);
      }
      this.stubs.get(key).menu(vs.map((v) => v.title));
    }
  }

  // Phone page › an app › Add to Dock (kept in ~/Applications/MacShare Apps, for Launchpad and Spotlight).
  async pin(pkg, name) {
    if (typeof pkg !== 'string' || !/^[\w.]{1,200}$/.test(pkg)) return false;
    const info = this._info(pkg, name);
    const ok = await addToDock(info);
    this.bridge.emit('popup', ok ? 'home' : 'driven', ok ? `${info.name} is in the Dock` : `Couldn’t add ${info.name} to the Dock`);
  }
}

module.exports = { PhoneViews };
