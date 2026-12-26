// TwinDesk — Copyright (C) 2026 inukaasith, Erdoğan Yeşil. GPL-3.0, see LICENSE.
// Screen sharing: hidden capture window (getDisplayMedia + RTCPeerConnection, the offerer),
// session numbering, rtc.* relay between the capture window and the Windows client, stats.
// We capture only while a viewer is open on the other side (its `screen.policy
// {accept}`); a peer that never sends one is an older app and always gets the picture.
//
// Events: 'change' — this.view changed (pushed to the control window as state.stream).
'use strict';

const path = require('path');
const { BrowserWindow, ipcMain, session, desktopCapturer, webContents, systemPreferences, powerMonitor } = require('electron');
const { EventEmitter } = require('events');
const P = require('../../shared/protocol.js');
const ScreenCodec = require('../../shared/screencodec.js');
const { loopback } = require('../audiohub.js');
const { PointerFeed } = require('../pointer-feed.js');

const RETRY_MS = 2000;

// Slot 0 (TwinDesk's own display) takes the shape of one device's pane (decision 3): among the phone and tablet
// viewers whose share runs on slot 0 (Stream._onSlot0), the one used last; the others show the same picture
// filled, with pan. A viewer on a real display or an app display, one stopped from its toolbar, or one on Bluetooth
// (its picture waits for Wi-Fi) never shapes it. Coming onto slot 0, however (its own pick, As set above, the
// Mac's menu, its share started again, back on Wi-Fi), counts
// as that viewer's latest use; several at once keep their order. With none on slot 0 it keeps its shape while
// the device that gave it is still connected (Mirror and back does not reshape it twice), and takes
// settings.virtual's size once that device has gone.
function shapeSlot0(displays) {
  const viewers = [...(paneViewers.get(displays) || [])].filter((st) => st.pane);
  const on = new Set(viewers.filter((st) => st._onSlot0()));
  const entered = viewers.filter((st) => on.has(st) && !st.wasOnSlot0).sort((a, b) => a.pane.at - b.pane.at);
  for (const st of viewers) st.wasOnSlot0 = on.has(st);
  for (const st of entered) st.pane.at = ++paneClock;
  let last = null;
  for (const st of on) if (!last || st.pane.at > last.pane.at) last = st;
  if (last) {
    shapedBy.set(displays, last);
    displays.setOverride?.({ width: last.pane.width, height: last.pane.height });
    return;
  }
  if (shapedBy.get(displays)?.pane) return;
  shapedBy.delete(displays);
  displays.setOverride?.(null);
}

// One display-media handler for the session, shared by every Stream (one per target device): the
// request tells which capture window asked, so each Stream gives its own source.
const byCapture = new Map(); // webContents id -> Stream
const paneViewers = new WeakMap(); // Displays -> Set of Streams whose phone or tablet viewer sent its pane
const shapedBy = new WeakMap(); // Displays -> the Stream whose pane slot 0 has now
let paneClock = 0; // orders the panes: a higher stamp is a device used more recently
const screenAudioOwner = new WeakMap(); // AudioHub -> Stream holding its screen consumer
let handlerSet = false;
function setHandler() {
  if (handlerSet) return;
  handlerSet = true;
  session.defaultSession.setDisplayMediaRequestHandler(async (req, cb) => {
    // Electron's one-shot callback throws when it refuses: video was asked for and none is
    // given, or the frame is gone. That is the refusal, not a source failure, so answer once
    // and keep its throw out of the catch below, which would otherwise answer a second time.
    const answer = (streams) => {
      try { cb(streams); } catch (e) { console.error(`[stream] display request not answered: ${e.message}`); }
    };
    try {
      const wc = req.frame ? webContents.fromFrame(req.frame) : null;
      const st = wc && byCapture.get(wc.id);
      if (!st?.active || st.active.session !== st.session || st.win?.webContents !== wc || !st._sharing()) return answer({});
      // The sound, when asked for: Chromium's loopback (audiohub.js loopback()).
      const active = st.active, win = st.win;
      const target = st._target();
      if (!st._captures(target, active)) return answer({});
      const source = await st._source(target);
      answer(st.active === active && active.session === st.session && st.win === win && st._sharing() && st._captures(st._target(), active) ? { video: source, ...(req.audioRequested ? { audio: 'loopback' } : {}) } : {});
    } catch (e) {
      console.error(`[stream] no capture source: ${e.message}`);
      answer({});
    }
  });
  // Chromium gave no sound (capture.js): that window's Stream takes the helper's capture instead.
  ipcMain.handle('capture:helperAudio', (e) => {
    const st = byCapture.get(e.sender.id);
    return st ? st._helperAudio(e) : false;
  });
}

class Stream extends EventEmitter {
  constructor(server, displays, getSettings, hub) {
    super();
    this.server = server;
    this.displays = displays;
    this.getSettings = getSettings;
    this.hub = hub; // shared system-audio capture (audiohub.js)
    this.audio = { on: false, error: null }; // sound travelling with the screen
    this.win = null;
    this.windowReady = null;
    this.session = 0;
    this.active = null; // {session, displayId, width, height} while a session runs
    this.retryTimer = null;
    this.viewer = null; // the peer's screen.policy accept; null = never said (older app: always watching)
    this.viewerFull = false; // its viewer fills the screen (screen.policy full): it wants the pointer overlay
    // Its viewer offered the Apps row (screen.policy dockApps:1). The opt-in belongs to the exact
    // primary socket and outbound tenure it arrived on: a move needs a fresh one (dockAppsViewer).
    this._dockPolicy = null; // {socket, epoch} while the opt-in is accepted
    this._dockSeen = false; // the effective opt-in last announced (policyEpoch, 'change')
    this.policyEpoch = 0; // every change of the viewer's accepted policy: an Apps snapshot of another one is dead
    this.pointer = new PointerFeed(() => (this.active ? this._target() : null), (m) => {
      if (this.server.current) this.server.sendToClient(m);
    });
    this.view = { status: 'off', display: null, width: 0, height: 0, fps: 0, mbps: 0, encoder: '', codec: '' };

    this.choice = null; // this target's own choice {mode: 'none'|'mirror'|'virtual', displayId?}; null = the shared settings
    this.audioOk = () => true; // StreamSet: only the active target's stream carries the sound
    this.scopeReason = null;
    this.scopedShare = false;
    this.scopedStop = false;
    this.hostShareSocket = null;
    this.screenState = null;
    setHandler();

    // A new peer says within moments whether its viewer is open (screen.policy); an older app never
    // does. So wait up to 1.5 s before sending anything, then treat silence as "watching".
    server.on('client', () => {
      this.viewer = null;
      this.viewerFull = false;
      this._dockPolicy = null;
      this._dockSeen = false;
      this.policyEpoch++;
      this.pointer.stop();
      this.viewerSocket = null;
      this.viewerUsesInputEpoch = false;
      this.viewerUsesDisplayPicker = false;
      this.waitingPolicy = true;
      clearTimeout(this.policyTimer);
      this.policyTimer = setTimeout(() => {
        this.waitingPolicy = false;
        if (this.viewer === null && !server.ch) this.restart('older viewer'); // an extra stream (ch) waits for its viewer
      }, 1500);
      this._stopWindow(this.getSettings().sharing.on ? 'no viewer' : 'off');
    });
    server.on(`t:${P.T.SCREEN_POLICY}`, (msg, ctx) => {
      const c = this.server.current;
      // A message from a socket the session has replaced changes no viewer state. No socket at all
      // is not that: it keeps the old rule below.
      if (ctx?.conn != null && ctx.conn !== c?.conn) return;
      if ((c?.os === P.OS.IOS || msg.displayPicker === true) && !this._currentViewerMessage(ctx)) return;
      const on = !!msg.accept;
      const moved = on && this.viewerSocket !== c?.conn;
      const usesInputEpoch = on && (msg.inputEpoch === true || (!moved && this.viewerUsesInputEpoch));
      const onChanged = on !== this.viewer || moved;
      const epochChanged = usesInputEpoch !== this.viewerUsesInputEpoch;
      const picker = on && msg.displayPicker === true;
      const pickerChanged = picker !== this.viewerUsesDisplayPicker;
      this.viewerSocket = on ? c?.conn : null;
      this.viewerUsesInputEpoch = usesInputEpoch;
      this.viewerUsesDisplayPicker = picker;
      // A phone or tablet viewer: slot 0 is its own while it shows it (displays.js phoneOnSlot0).
      this.displays.phoneView?.(this, c && P.isPhoneOs(c.os) && on ? () => (this.active ? this.active.displayId : null) : null);
      // Its pane is kept whatever it is shown (a real display too), so it applies once this viewer is on slot 0;
      // each new pane makes it the device used last (shapeSlot0).
      if (c && P.isPhoneOs(c.os) && on && msg.width > 0 && msg.height > 0) {
        this.pane = { width: msg.width | 0, height: msg.height | 0, at: ++paneClock };
        if (!paneViewers.has(this.displays)) paneViewers.set(this.displays, new Set());
        paneViewers.get(this.displays).add(this);
      }
      this.waitingPolicy = false;
      clearTimeout(this.policyTimer);
      this.viewerFull = on && msg.full === true; // only a full-screen viewer gets the pointer overlay
      // Its Apps row: only an Android viewer that says it has one, on the primary socket it arrived on.
      const dock = on && msg.dockApps === 1 && !!c && c.os === P.OS.ANDROID && this._currentViewerMessage(ctx);
      this._dockPolicy = dock ? { socket: c.conn, epoch: this._outboundEpoch() } : null;
      this._syncDock();
      this._syncPointer();
      if (!onChanged) {
        shapeSlot0(this.displays);
        if (epochChanged || pickerChanged) this.emit('change');
        return;
      }
      this.viewer = on;
      shapeSlot0(this.displays);
      if (on) this.restart('viewer open');
      else {
        this.hostShareSocket = null;
        this.scopedShare = false;
        this._stopWindow(this._sharing() ? 'no viewer' : 'off');
      }
    });
    server.on(`t:${P.T.SCREEN_CTL}`, (msg, ctx) => this._scopedControl(msg, ctx));
    server.on('closed', () => {
      clearTimeout(this.policyTimer);
      this.viewerFull = false;
      this._dockPolicy = null;
      this._dockSeen = false;
      this.policyEpoch++;
      this.pointer.stop();
      this.displays.phoneView?.(this, null);
      this.viewer = null;
      this.viewerSocket = null;
      this.viewerUsesInputEpoch = false;
      this.viewerUsesDisplayPicker = false;
      this.waitingPolicy = false;
      this._releasePane();
      if (!server.current) this._stopWindow('nothing connected');
      this.scopeReason = null;
      this.scopedShare = this.scopedStop = false;
      this.hostShareSocket = null;
      this.screenState = null;
    });
    // The session moved (Bluetooth -> a Wi-Fi Direct link, or back): a session offered on the old
    // path has no candidates for the new one and never connects. Start again on this one.
    server.on('transport', () => {
      this._syncDock(); // a move is a new tenure: the Apps opt-in waits for a fresh one
      const c = server.current;
      if (!c) return;
      shapeSlot0(this.displays); // onto Bluetooth it shows no picture, back on Wi-Fi it does
      const retiredHostShare = this.hostShareSocket && this.hostShareSocket !== c.conn;
      if (retiredHostShare) this.hostShareSocket = null;
      if (this.pendingDisplayPick?.ws !== c.conn) this.cancelDisplayPick();
      const moved = this.active ? this.active.transport !== c.transport : this.view.status === 'waiting for Wi-Fi' && c.transport !== 'ble';
      if (retiredHostShare && !this._sharing()) this._stopWindow('off');
      else if (moved) this.restart(`moved to ${c.transport === 'ble' ? 'Bluetooth' : 'Wi-Fi'}`);
    });
    for (const type of [P.T.RTC_ANSWER, P.T.RTC_ICE]) {
      server.on(`t:${type}`, (msg, ctx) => {
        // Never relay a replaced socket's RTP. No socket at all keeps the old rule.
        if (ctx?.conn != null && ctx.conn !== server.current?.conn) return;
        if (server.current?.os === P.OS.IOS &&
            (!this._currentViewerMessage(ctx) || msg.session !== this.active?.session)) return;
        this._toWindow('remote', msg);
      });
    }
    server.on(`t:${P.T.RTC_DETAIL}`, (msg, ctx) => {
      const owner = this.active?.detailOwner;
      if (!owner || ctx?.source?.() !== owner || server.current?.conn !== owner ||
          msg.session !== this.session || msg.session !== this.active.session ||
          !this.getSettings().sharing.on || !this._captures(this._target())) return;
      this._toWindow('remote', { t: P.T.RTC_DETAIL, session: msg.session, height: msg.height });
    });
    displays.on('change', () => this._displaysChanged());

    ipcMain.on('capture:out', (e, msg) => {
      if (!this._fromCapture(e) || msg.session !== this.active?.session || msg.session !== this.session) return;
      if (!this._sharing() || !this._captures(this._target())) return;
      if (msg.t === P.T.RTC_OFFER && process.env.TWINDESK_DEBUG_STREAM) console.log(`[stream] offer #${msg.session} -> ${server.current ? server.current.name : 'nobody'}`);
      if (msg.t === P.T.RTC_OFFER || msg.t === P.T.RTC_ICE) server.sendToClient(msg);
    });
    ipcMain.on('capture:stats', (e, s) => {
      if (!this._fromCapture(e) || s.session !== this.active?.session || s.session !== this.session) return;
      const { fps, mbps, encoder, codec, qp, encodeMs, limit, targetMbps } = s;
      Object.assign(this.view, { fps, mbps, encoder, codec, qp, encodeMs, limit, targetMbps });
      if (process.env.MACSHARE_DEBUG_STATS) console.log(`[stream] ${JSON.stringify(s)}`);
      if (s.width) Object.assign(this.view, { width: s.width, height: s.height });
      this.emit('change');
    });
    ipcMain.on('capture:state', (e, s) => {
      if (!this._fromCapture(e) || s.session !== this.active?.session || s.session !== this.session) return;
      this._setStatus(s.status);
      if (s.status === 'failed' || s.status.startsWith('error')) this._scheduleRetry();
    });
  }

  _currentViewerMessage(ctx) {
    const socket = this.server.current?.conn;
    return !!socket && ctx?.conn === socket;
  }

  // The outbound tenure of this viewer's session: every actual socket change advances it.
  _outboundEpoch() {
    const session = this.server && this.server.route ? this.server.route.session : null;
    return (session && session.outboundEpoch) || 0;
  }

  // The Apps opt-in, only while it still belongs to the primary socket and tenure it arrived on.
  _dockNow() {
    const p = this._dockPolicy;
    if (!p) return false;
    const c = this.server.current;
    return !!c && p.socket === c.conn && p.epoch === this._outboundEpoch();
  }

  get dockAppsViewer() {
    return this._dockNow();
  }

  // Announce a change of the effective opt-in once: a held Apps snapshot sees a new policy epoch.
  _syncDock() {
    const on = this._dockNow();
    if (on === this._dockSeen) return;
    this._dockSeen = on;
    this.policyEpoch++;
    this.emit('change');
  }

  _sharing() {
    const sharing = this.getSettings().sharing;
    return !this.scopedStop && (sharing.on || this.hostSharing || (this.scopedShare && sharing.remote !== false));
  }

  get hostSharing() {
    return this.hostShareSocket !== null && this.hostShareSocket === this.server.current?.conn;
  }

  // A click on this Mac authorizes one live recipient, without arming the default share.
  startFromHost(socket) {
    if (!socket || this.server.current?.conn !== socket || this.choice?.mode === 'none') return false;
    this.hostShareSocket = socket;
    this.scopedStop = false;
    this.restart('host share here');
    this.emit('change');
    return true;
  }

  _scopedMode(target) {
    if (this.choice?.headlessMirror) return 'mirror';
    if (this.choice?.mode === 'virtual') return 'extend';
    if (this.getSettings().sharing.on && (target === undefined ? this._target() : target)?.virtual) return 'extend';
    return 'mirror';
  }

  get scopedScreen() {
    return this.scopeReason !== null || (this.hostSharing && this.server.current?.os === P.OS.IOS);
  }

  // The device left: its pane no longer shapes slot 0; the slot 0 viewer used most recently does.
  _releasePane() {
    this.pane = null;
    this.wasOnSlot0 = false;
    paneViewers.get(this.displays)?.delete(this);
    shapeSlot0(this.displays);
  }

  // This phone or tablet is shown TwinDesk's own display (slot 0) by a share that runs: its viewer is open, its
  // share is on (not stopped from its toolbar, not Off for it), and the display it gets is slot 0, however it got
  // there: its own Extend, As set above while the shared display is slot 0 (global Extend, the apps-open hold),
  // or the Mac's menu's Mirror of TwinDesk's display. Before slot 0 is made, only a viewer going there counts.
  _onSlot0() {
    if (this.viewer !== true || !this._phone() || !this._sharing() || !this._linkCarriesPicture()) return false;
    if (this.choice?.mode === 'none' || this.choice?.headlessMirror) return false;
    const virtual = this.displays.list().find((d) => d.virtual);
    if (!virtual) return this._goingToSlot0();
    const target = this._target();
    return !!target && target.id === virtual.id && !target.extra;
  }

  // The session's link can carry the picture: Bluetooth can't, its share waits for Wi-Fi (restart). A viewer on
  // Bluetooth gets no picture, so it does not shape slot 0 until it is back on Wi-Fi ('transport').
  _linkCarriesPicture() {
    const c = this.server.current;
    return !!c && c.transport !== 'ble';
  }

  // Slot 0 is not made yet. This viewer goes there when it picked Extend (or the owner gave it the virtual
  // display), or when it follows the shared display and global Extend makes slot 0 the shared one (no physical
  // display picked instead), so slot 0 is made in its shape at once. Another hold (a Web picker, an app) makes
  // slot 0 without moving this viewer there, so it gives no shape.
  _goingToSlot0() {
    if (this.choice) return this.choice.mode === 'virtual';
    const s = this.getSettings();
    if (!s.virtual.enabled || !s.sharing.on) return false;
    const want = s.sharing.displayId;
    return want == null || !this.displays.list().some((d) => d.id === want && !d.virtual && !d.extra);
  }

  targetChanged(unselected, fromViewer) {
    this.viewerPicked = fromViewer;
    // A device given slot 0 (its own Extend, or the owner's choice) is the one used last. One the owner gave an
    // app display no longer keeps slot 0 in its shape.
    if (this.pane && this.choice?.mode === 'virtual') this.pane.at = ++paneClock;
    if (this.choice?.extra && !fromViewer && shapedBy.get(this.displays) === this) shapedBy.delete(this.displays);
    shapeSlot0(this.displays);
    if ((!this.choice || (fromViewer && !this.choice.extra)) && this.scopeReason === 'extra' && !unselected) {
      this.scopeReason = null;
      this.scopedShare = this.scopedStop = false;
      this.screenState = null;
    }
    this.syncScopedScreen(unselected, false);
  }

  // Viewers offered scoped controls because they were unselected keep them for the connection.
  // An extra alone scopes the selected viewer until the host chooses Default.
  syncScopedScreen(unselected, input) {
    const c = this.server.current;
    if (c?.os !== P.OS.IOS || !c.conn || (!unselected && !this.scopedScreen && !this.choice?.extra)) return;
    if (unselected) this.scopeReason = 'unselected';
    else if (!this.scopeReason && this.choice?.extra) this.scopeReason = 'extra';
    const m = this.screenView(input);
    const allowed = m.remote;
    if (!allowed && this.scopedShare) {
      this.stop();
      return;
    }
    if (this.choice?.extra || this.viewerUsesDisplayPicker) return; // sendScreenState adds the catalog.
    const key = JSON.stringify(m);
    if (this.screenState?.socket === c.conn && this.screenState.key === key) return;
    if (this.server.sendToClient(m)) this.screenState = { socket: c.conn, key };
  }

  screenView(input) {
    // One screen.state describes one inventory, including a missing extra display.
    const target = this.choice?.headlessMirror && !this.choice.extra ? null : this._target();
    const mode = this._scopedMode(target);
    const sharing = this.getSettings().sharing;
    const available = this.choice?.mode !== 'none' && (!this.choice?.extra || !!target);
    return {
      t: P.T.SCREEN_STATE,
      on: this._sharing() && available,
      mode: !this.choice?.headlessMirror && target?.virtual ? 'extend' : 'mirror',
      remote: sharing.remote !== false && available,
      modes: [mode],
      extendFill: true, // as the selected device's screen.state (mesh/main.js): slot 0 takes this pane, in place
      input,
    };
  }

  _scopedControl(msg, ctx) {
    if ((!this.scopedScreen && !this.choice?.extra) || !this._currentViewerMessage(ctx) ||
        this.server.route.session?.inbound()?.ws !== ctx.conn) return;
    const sharing = this.getSettings().sharing;
    if (msg.share === false) {
      if (this.hostSharing || msg.close === true || sharing.remote !== false) this.stop('off', !!sharing.on);
      return;
    }
    const mode = this._scopedMode();
    if (msg.share !== true || !mode || (msg.mode && msg.mode !== mode) || msg.displayId != null ||
        sharing.remote === false || this.choice?.mode === 'none' || (this.choice?.extra && !this._target()) || this.viewer !== true) return;
    if (this._sharing()) return;
    this.scopedStop = false;
    this.scopedShare = !sharing.on;
    this.restart('viewer start');
  }

  // The display this target gets: its own choice, else what the shared settings say.
  _target() {
    const c = this.choice;
    if (c?.extra) return this.displays.extraDisplay(c.extra);
    if (c?.headlessMirror) return this.displays.mirrorTarget();
    if (c?.mode === 'mirror') return this.displays.list().find((d) => !d.extra && d.id === c.displayId) || null;
    if (c?.mode === 'virtual') return this.displays.list().find((d) => d.virtual) || null;
    if (this.scopedShare && !this.getSettings().sharing.on) {
      return this.displays.list().find((d) => d.primary && !d.virtual) || null;
    }
    return this.displays.target();
  }

  inputTarget() {
    const c = this.server.current;
    if (c?.embeddedPeer && c.os === P.OS.IOS) {
      const ctx = c.conn?.ctx, relay = ctx?.screenRelay;
      if (!ctx?.embeddedScreenInput || !this.viewerUsesInputEpoch || !relay?.viewing ||
          !relay.current() || relay.capture !== this.session || powerMonitor.getSystemIdleState(1) === 'locked' ||
          !systemPreferences.isTrustedAccessibilityClient(false) ||
          systemPreferences.getMediaAccessStatus('screen') !== 'granted') return null;
    }
    if (!c?.conn || this.active?.socket !== c.conn || this.active.session !== this.session ||
        this.view.status !== 'live' || !this._sharing() || this.choice?.mode === 'none' ||
        this.viewer === false || this.waitingPolicy) return null;
    if (c.os === P.OS.IOS && (this.viewer !== true || this.viewerSocket !== c.conn ||
        this.getSettings().sharing.remote === false)) return null;
    const target = this._target();
    return this._captures(target) ? target : null;
  }

  _captures(target, active = this.active) {
    return !!target && !!active && target.id === active.displayId && target.extraInstance === active.extraInstance &&
      target.pixelWidth === active.width && target.pixelHeight === active.height;
  }

  _releaseAudio() {
    if (screenAudioOwner.get(this.hub) !== this) return;
    screenAudioOwner.delete(this.hub);
    this.hub.release('screen');
    this.hub.loopback('screen', false);
  }

  async _helperAudio(e) {
    if (!this._fromCapture(e) || !this.active || !this.audioOk()) return false;
    const active = this.active;
    screenAudioOwner.set(this.hub, this);
    this.hub.loopback('screen', false);
    const ok = await this.hub.acquire('screen', this.win.webContents);
    if (this.active !== active || screenAudioOwner.get(this.hub) !== this) return false;
    this.audio.error = ok ? null : this.hub.error;
    this.audio.on = ok;
    this.emit('change');
    return ok;
  }

  _fromCapture(e) {
    return this.win && !this.win.isDestroyed() && e.sender === this.win.webContents;
  }

  async _source(target = this._target()) {
    let unverified = false;
    for (let attempt = 0; attempt < 6; attempt++) {
      const fence = target ? this.displays.unnamedSourceFence?.(target) : null;
      const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 0, height: 0 } });
      const unnamed = sources.length === 1 && !sources[0].display_id;
      const src = target && (sources.find((s) => s.display_id === String(target.id)) ||
        (unnamed && fence != null &&
          fence === this.displays.unnamedSourceFence(target) ? sources[0] : null));
      if (src) return src;
      if (unnamed && target && !target.extra) unverified = true;
      if (systemPreferences.getMediaAccessStatus('screen') !== 'granted') throw new Error('Screen Recording permission required');
      if (attempt < 5) await new Promise((resolve) => setTimeout(resolve, 200));
    }
    const error = new Error('no display to share');
    // A temporarily ambiguous source does not make the ordinary display permanently uncapturable.
    error.code = unverified ? 'UNVERIFIED_DISPLAY' : 'NO_DISPLAY';
    throw error;
  }

  _ensureWindow() {
    if (this.win && !this.win.isDestroyed()) return this.windowReady;
    this.win = new BrowserWindow({
      show: false,
      webPreferences: {
        preload: path.join(__dirname, '..', 'preload-capture.js'),
        contextIsolation: true,
        nodeIntegration: false,
        backgroundThrottling: false,
      },
    });
    const win = this.win;
    const captureId = win.webContents.id;
    byCapture.set(captureId, this);
    const forget = () => {
      byCapture.delete(captureId);
      if (this.win !== win) return false;
      this.win = null;
      this.windowReady = null;
      return true;
    };
    const lost = () => {
      if (!forget()) return;
      this._stopWindow('error: capture unavailable', true);
      if (this.server.current && this._sharing()) this._scheduleRetry();
    };
    win.once('closed', lost);
    win.webContents.on('render-process-gone', (_e, d) => {
      console.error(`[stream] capture window gone: ${d.reason}`);
      lost();
      if (!win.isDestroyed()) win.destroy();
    });
    this.win.webContents.on('console-message', (e) => console.log(`[capture] ${e.message}`));
    this.windowReady = win.loadFile(path.join(__dirname, '..', 'capture.html')).catch((error) => {
      if (forget() && !win.isDestroyed()) win.destroy();
      throw error;
    });
    return this.windowReady;
  }

  _toWindow(channel, msg) {
    if (this.win && !this.win.isDestroyed()) this.win.webContents.send(channel, msg);
  }

  _setStatus(status) {
    this.view.status = status;
    if (status.startsWith('error') && this.server.current && this._sharing()) {
      this.server.sendToClient({ t: P.T.STREAM_STOP, reason: 'capture-unavailable' });
    }
    this.emit('change');
  }

  _scheduleRetry() {
    clearTimeout(this.retryTimer);
    this.retryTimer = setTimeout(() => this.restart('retry'), RETRY_MS);
  }

  // Start a fresh WebRTC session (or stop, if sharing is off or no PC is connected).
  async restart(reason) {
    clearTimeout(this.retryTimer);
    this.retryTimer = null;
    shapeSlot0(this.displays); // Extend or Mirror, sharing on or off: who is on slot 0 may have changed
    if (!this._sharing()) {
      if (!this.scopedScreen) return this.stop('off');
      return this._stopWindow('off');
    }
    if (!this.server.current) return this._stopWindow('nothing connected');
    if (this.server.current.embeddedPeer && (!this.server.current.embeddedIce ||
        (this.server.current.os === P.OS.IOS && this.viewer !== true))) return this._stopWindow('no viewer');
    if (this.viewer === false || this.waitingPolicy || (this.scopedScreen && this.viewer !== true)) {
      return this._stopWindow('no viewer');
    }
    if (this.choice?.mode === 'none') {
      if (this.active) this.server.sendToClient({ t: P.T.STREAM_STOP });
      return this._stopWindow('off for this device');
    }
    // Bluetooth can't carry the picture: it starts once the session is on Wi-Fi (netlink.js, 'transport').
    if (this.server.current && this.server.current.transport === 'ble') return this._stopWindow('waiting for Wi-Fi');
    this.displays.hold?.(this, this.choice?.mode === 'virtual', this.viewerPicked);
    this.displays.captureWanted?.(this, true);
    const target = this._target();
    if (!target) return this._waitDisplay();
    if (this.active && (target.extra || this.active.extraInstance != null) && !this._captures(target)) {
      this.server.sendToClient({ t: P.T.STREAM_STOP });
      this._stopWindow('starting', true);
    }

    const socket = this.server.current.conn;
    const s = ++this.session;
    if (this.active) this.emit('change'); // Revoke the old input grant before waiting for audio.
    const { width, height } = this._outSize(target);
    try {
      // Sound goes with the screen only when "Share sound with the screen" is on (else: none, for latency):
      // 'loopback' (Chromium captures it; the helper's if it can't), else the helper's capture.
      const videoOnly = this.server.current.embeddedPeer && this.server.current.os === P.OS.IOS;
      let audio = false;
      if (!videoOnly && this.getSettings().sharing.audio && this.audioOk() && loopback()) {
        screenAudioOwner.set(this.hub, this);
        this.hub.release('screen');
        this.hub.loopback('screen', true);
        this.audio.error = null;
        audio = 'loopback';
      } else if (!videoOnly && this.getSettings().sharing.audio && this.audioOk()) {
        await this._ensureWindow();
        if (this.session !== s || !this._sharing() || this.server.current?.conn !== socket) return;
        if (this.audioOk()) {
          screenAudioOwner.set(this.hub, this);
          this.hub.loopback('screen', false);
          audio = await this.hub.acquire('screen', this.win.webContents);
          if (this.session !== s) return;
          if (!this.audioOk()) this._releaseAudio();
          audio = audio && screenAudioOwner.get(this.hub) === this;
          this.audio.error = audio ? null : this.hub.error;
        }
      } else {
        this._releaseAudio();
      }
      this.audio.on = !!audio;
      if (this.session !== s || !this._sharing() || this.server.current?.conn !== socket) return;
      if (target.extra) {
        const current = this._target();
        if (current?.extraInstance !== target.extraInstance || current.pixelWidth !== target.pixelWidth ||
            current.pixelHeight !== target.pixelHeight) return this.restart('display changed');
      }
      const detailOwner = this.server.current.os === P.OS.ANDROID ? this.server.current.conn : null;
      this.active = { session: s, displayId: target.id, extraInstance: target.extraInstance, width: target.pixelWidth, height: target.pixelHeight, transport: this.server.current.transport, detailOwner, socket };
      Object.assign(this.view, { display: target.label, width, height, fps: 0, mbps: 0 });
      this._setStatus('starting');
      console.log(`[stream] session ${s} (${reason}): ${target.label} ${target.pixelWidth}x${target.pixelHeight} -> ${width}x${height}`);
      this.server.sendToClient({ t: P.T.STREAM_INFO, name: target.label, width, height, audio: !!audio });
      this._syncPointer();
      await this._ensureWindow();
      if (this.session !== s || this.active?.session !== s) return;
      const src = await this._source(target);
      if (this.session !== s || this.active?.session !== s || !this._sharing() || this.server.current?.conn !== socket) return;
      if (!this._captures(this._target())) return this.restart('display changed');
      const set = this.getSettings();
      // The TURN worker can retire while capture sources are being resolved.
      if (this.server.current?.embeddedPeer && !this.server.current.embeddedIce) return this._stopWindow('no viewer');
      this._toWindow('start', {
        session: s, bitrateMbps: set.bitrateMbps, // Share screen › Quality, for phones too
        sourceId: src.id, width, height, audio,
        detailSource: detailOwner ? { width: target.pixelWidth, height: target.pixelHeight } : null,
        ice: this.server.current?.netemIce || this.server.current?.embeddedIce || this.server.current?.ice || null, // USB relay (ice), embedded Tailscale, or netem
        fps: ScreenCodec.fps(target.hz, set.sharing && set.sharing.fps), // Share screen › Frame rate
        steady: !!(set.sharing && set.sharing.pace === 'steady'), // Playback › Steady (shared/screencodec.js)
      });
    } catch (e) {
      if (this.session !== s || !this._sharing() || this.server.current?.conn !== socket) return;
      if (e?.code === 'NO_DISPLAY') {
        if (!this._captures(this._target())) return this.restart('display changed');
        this.displays.uncapturable?.(target.id);
        return this._waitDisplay();
      }
      const why = e?.message || String(e);
      console.error(`[stream] start failed: ${why}`);
      if (this.win) this._setStatus(`error: ${why}`);
      else this._stopWindow(`error: ${why}`, true);
      this._scheduleRetry();
    }
  }

  // Capture size: the display's pixels, scaled down to settings.streamMaxHeight if that is smaller.
  // Encoding 4K costs ~30 ms of latency on an M3; a GPU downscale to 1440p costs almost nothing.
  // A phone too: its Receive screen page has the same Resolution (pair.sync 'res').
  _outSize(d) {
    const max = this.getSettings().streamMaxHeight;
    const k = max && d.pixelHeight > max ? max / d.pixelHeight : 1;
    if (k >= 1) return { width: d.pixelWidth, height: d.pixelHeight };
    return { width: Math.round((d.pixelWidth * k) / 2) * 2, height: Math.round((d.pixelHeight * k) / 2) * 2 };
  }

  _phone() {
    return !!(this.server.current && P.isPhoneOs(this.server.current.os));
  }

  // Advances when this device's picture or choice mode changes, including a return
  // to an id that was current earlier. Mode is part of the key: _target() still
  // names the shared display while this device's picture is off, and off then on
  // must not look like the same selection. A desktop switch captured the previous number.
  noteViewIdentity() {
    const Spaces = require('../../shared/mac-spaces.js');
    if (!this.viewSlot) this.viewSlot = { key: null, generation: 0 };
    const mode = this.choice && this.choice.mode ? this.choice.mode : 'default';
    let display = '';
    try {
      const want = this._target();
      if (want) display = `${want.id}:${want.extraInstance ?? ''}`;
    } catch (_) { display = 'err'; }
    return Spaces.noteGeneration(this.viewSlot, `${mode}:${display}:${this.session}`);
  }

  // This device's picture, including a per-device choice that is not the shared input display.
  // Null while that picture is off or the capture has not caught up, so a desktop switch cannot
  // land on a display this viewer is not being shown.
  // generation is the selection epoch above, so A→B→A does not look unchanged.
  viewedDisplay() {
    const generation = this.noteViewIdentity();
    const target = this._target();
    if (this.viewerUsesDisplayPicker && (!this.active || this.active.session !== this.session ||
        this.active.socket !== this.server.current?.conn)) return null;
    if (this.choice?.extra && (!this._captures(target) || this.active.session !== this.session ||
        this.active.socket !== this.server.current?.conn || this.view.status !== 'live' || !this._sharing())) return null;
    const view = require('../../shared/mac-spaces.js').viewedDisplay({
      viewer: this.viewer,
      waitingPolicy: this.waitingPolicy,
      sharing: this._sharing(),
      choiceMode: this.choice && this.choice.mode,
      activeId: this.active ? this.active.displayId : null,
      want: target,
    });
    if (!view) return null;
    // session is the capture that active names. It is assigned before a frame is decoded.
    const session = this.active && this.active.session;
    return { ...view, generation, session };
  }

  _displaysChanged() {
    this.noteViewIdentity();
    shapeSlot0(this.displays); // slot 0 made or gone: who is on it may have changed
    if (!this.active) {
      if (this.awaitingDisplay && this._target()) this.restart('display available');
      return;
    }
    const t = this._target();
    if (!this._captures(t)) {
      this.restart('display changed');
    } else this.emit('change'); // Bounds may have moved while the capture size stayed the same.
  }

  _waitDisplay() {
    if (this.choice?.extra && this.active) this.server.sendToClient({ t: P.T.STREAM_STOP });
    this._stopWindow('no display to share', true);
    this.awaitingDisplay = true;
  }

  cancelDisplayPick() {
    const pick = this.pendingDisplayPick;
    this.pendingDisplayPick = null;
    if (pick?.holdsExtra) this.displays.holdExtra(pick, null);
  }

  // The pointer overlay runs only for a full-screen viewer with a picture.
  _syncPointer() {
    this.pointer.set(!!this.active && this.viewerFull);
  }

  _stopWindow(status, waiting = false) {
    if (!waiting) this.cancelDisplayPick();
    this.session++;
    this.awaitingDisplay = false;
    this.pointer.stop();
    if (!waiting) {
      this.displays.hold?.(this, false);
      this.displays.captureWanted?.(this, false);
    }
    const extraHold = !waiting && this.extraPickHold;
    if (extraHold) this.extraPickHold = null;
    if (!waiting && this.viewerPicked && this.choice?.extra && (extraHold || !this.getSettings().sharing.on)) {
      this.choice = null;
      this.viewerPicked = false;
      this.onViewerExtraReleased?.();
    }
    clearTimeout(this.retryTimer);
    this.retryTimer = null;
    this._releaseAudio();
    this.audio.on = false;
    this.active = null;
    this._toWindow('stop', {});
    Object.assign(this.view, { fps: 0, mbps: 0 });
    this._setStatus(status);
    if (extraHold) this.displays.holdExtra(extraHold, null);
  }

  // Sharing off: tell Windows too, so it shows "Mac is not sharing".
  stop(status = 'off', scopedStop = false) {
    this.hostShareSocket = null;
    this.scopedShare = false;
    this.scopedStop = scopedStop;
    if (this.server.current) this.server.sendToClient({ t: P.T.STREAM_STOP });
    this._stopWindow(status);
    shapeSlot0(this.displays); // stopped (its toolbar's Stop too): the slot 0 viewer used last shapes it now
  }
}

module.exports = { Stream };
