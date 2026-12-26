// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Screen sharing: hidden capture window (getDisplayMedia + RTCPeerConnection, the offerer),
// session numbering, rtc.* relay between the capture window and the Windows client, stats.
// We capture only while a viewer is open on the other side (its `screen.policy
// {accept}`); a peer that never sends one is an older app and always gets the picture.
//
// Events: 'change' — this.view changed (pushed to the control window as state.stream).
'use strict';

const path = require('path');
const ScreenCodec = require('../shared/screencodec.js');
const Spaces = require('../shared/mac-spaces.js');
const { loopback } = require('./audiohub.js');
const { PointerFeed } = require('./pointer-feed.js');
const util = require('util');
const { BrowserWindow, ipcMain, session, desktopCapturer, systemPreferences, powerMonitor } = require('electron');
const { EventEmitter } = require('events');
const P = require('../shared/protocol.js');

const RETRY_MS = 2000;
// Stopped with nobody to share to (no session, or sharing off): the hidden capture window goes after
// this long. While a session is on and sharing is on it stays, so a viewer that opens again starts at once.
const DROP_MS = 30000;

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
    this._retryN = 0; // failed starts so far; the wait doubles up to 30s. Live frames or a new request clear it; sending start does not
    this._statsWindow = false; // the settings window is on screen and can show fps
    this._statsGate = null; // last on/off told to the capture window
    this.viewer = null; // the peer's screen.policy accept; null = never said (older app: always watching)
    this.viewerFull = false; // its viewer fills the screen (screen.policy full): it wants the pointer overlay
    // Its Apps row opt-in, and the receipt it belongs to: the primary socket and the outbound
    // tenure it arrived on. A policy from an alternate socket, or from before a transport move,
    // is not a grant for the session as it is now.
    this.dockAppsViewer = false;
    this.dockAppsEpoch = null;
    this.policyEpoch = 0; // every change of the viewer's accepted policy: an Apps snapshot of another one is dead
    this.lockLifetime = 0; // every real lock or unlock event (noteLock): work from before it is dead
    this.pointer = new PointerFeed(() => (this.active ? this.displays.target() : null), (m) => {
      if (this.server.current) this.server.sendToClient(m);
    });
    this.view = { status: 'off', display: null, width: 0, height: 0, fps: 0, mbps: 0, encoder: '', codec: '' };

    session.defaultSession.setDisplayMediaRequestHandler(async (_req, cb) => {
      // Electron's one-shot callback throws when it refuses: video was asked for and none is
      // given, or the frame is gone. That is the refusal, not a source failure, so answer once
      // and keep its throw out of the catch below, which would otherwise answer a second time.
      const answer = (streams) => {
        try { cb(streams); } catch (e) { console.error(`[stream] display request not answered: ${e.message}`); }
      };
      try {
        if (!this.active) return answer({});
        // The sound, when asked for: Chromium's loopback (audiohub.js loopback()).
        const active = this.active, win = this.win;
        const target = this.displays.target();
        if (!target || target.id !== active.displayId) return answer({});
        const source = await this._source(target);
        answer(this.active === active && this.win === win && this.displays.target()?.id === target.id ? { video: source, ...(_req.audioRequested ? { audio: 'loopback' } : {}) } : {});
      } catch (e) {
        console.error(`[stream] no capture source: ${e.message}`);
        answer({});
      }
    });

    // A new peer says within moments whether its viewer is open (screen.policy); an older app never
    // does. So wait up to 1.5 s before sending anything, then treat silence as "watching".
    server.on('client', () => {
      this.viewer = null;
      this.viewerFull = false;
      this.dockAppsViewer = false;
      this.dockAppsEpoch = null;
      this.policyEpoch++;
      this.pointer.stop();
      this.waitingPolicy = true;
      clearTimeout(this.policyTimer);
      this.policyTimer = setTimeout(() => {
        this.waitingPolicy = false;
        if (this.viewer === null) this.restart('older viewer');
      }, 1500);
      this._stopWindow(this.getSettings().sharing.on ? 'no viewer' : 'off');
    });
    server.on(`t:${P.T.SCREEN_POLICY}`, (msg, ctx, ws) => {
      // A replaced socket carries no policy: only the session's live socket may set the viewer,
      // the phone size or the pointer overlay, or restart or stop the capture. A message with no
      // ws (the app's own) still acts, and with no session an unreleased context is accepted.
      if (!live(ctx, ws)) return;
      const on = !!msg.accept;
      // A phone's viewer says how big it is: Extend becomes a screen of that shape.
      const c = this.server.current;
      // A phone or tablet viewer: slot 0 is its own while it shows it (displays.js phoneOnSlot0).
      this.displays.phoneView?.(this, c && P.isPhoneOs(c.os) && on ? () => (this.active ? this.active.displayId : null) : null);
      if (c && P.isPhoneOs(c.os) && on && msg.width > 0 && msg.height > 0) {
        this.phoneSize = { width: msg.width | 0, height: msg.height | 0 };
        this.displays.setOverride(this.phoneSize);
      }
      this.waitingPolicy = false;
      clearTimeout(this.policyTimer);
      this.viewerFull = on && msg.full === true; // only a full-screen viewer gets the pointer overlay
      // Its Apps row: only while it says it has one (dockApps:1 on an accepted policy), and only
      // from the session's primary ingress and outbound socket. An alternate socket neither
      // grants it nor takes the primary's grant away; the recorded tenure makes a policy from
      // before a transport move stale until a fresh one arrives.
      const primary = !!c && ctx === c && ws === c.ws && this.server.outbound?.(c) === c.ws;
      const wasDock = this.dockAppsViewer;
      if (primary) {
        this.dockAppsViewer = on && msg.dockApps === 1;
        this.dockAppsEpoch = this.dockAppsViewer ? (c.outboundEpoch || 0) : null;
      }
      if (wasDock !== this.dockAppsViewer) { this.policyEpoch++; this.emit('change'); }
      this._syncPointer();
      if (on === this.viewer) return;
      this.viewer = on;
      if (on) this.restart('viewer open');
      else this._stopWindow(this.getSettings().sharing.on ? 'no viewer' : 'off');
    });
    server.on('closed', () => {
      this.viewerFull = false;
      this.dockAppsViewer = false;
      this.dockAppsEpoch = null;
      this.policyEpoch++;
      this.pointer.stop();
      this.displays.phoneView?.(this, null);
      if (!server.current || !P.isPhoneOs(server.current.os)) {
        this.phoneSize = null;
        this.displays.setOverride(null);
      }
      if (!server.current) this._stopWindow('nothing connected');
    });
    // The session moved (Bluetooth -> a Wi-Fi Direct link, or back): a session offered on the old
    // path has no candidates for the new one and never connects. Start again on this one.
    server.on('transport', (c) => {
      const moved = this.active ? this.active.transport !== c.transport : this.view.status === 'waiting for Wi-Fi' && c.transport !== 'ble';
      if (moved) this.restart(`moved to ${c.transport === 'ble' ? 'Bluetooth' : 'Wi-Fi'}`);
    });
    // The answer and the candidates reach the capture only from the session's own live socket.
    // A replaced socket, or a fallback that is not the primary, has no claim on it. A message
    // the app injects itself carries no ws; the live context still decides those. With no
    // session (the stream tests' stub server) an unreleased context is accepted, as before.
    const live = (ctx, ws) => {
      const c = server.current;
      if (!c) return !ctx?.released;
      return !!ctx && !ctx.released && ctx.ws === c.ws && (ws == null || ws === c.ws);
    };
    server.on(`t:${P.T.RTC_ANSWER}`, (msg, ctx, ws) => {
      if (live(ctx, ws)) this._toWindow('remote', msg);
    });
    server.on(`t:${P.T.RTC_ICE}`, (msg, ctx, ws) => {
      if (live(ctx, ws)) this._toWindow('remote', msg);
    });
    server.on(`t:${P.T.RTC_DETAIL}`, (msg, ctx, socket) => {
      const owner = this.active?.detailOwner;
      if (!owner || socket !== owner || server.outbound(ctx) !== owner ||
          msg.session !== this.session || msg.session !== this.active.session ||
          !this.getSettings().sharing.on || this.displays.target()?.id !== this.active.displayId) return;
      this._toWindow('remote', { t: P.T.RTC_DETAIL, session: msg.session, height: msg.height });
    });
    displays.on('change', () => this._displaysChanged());

    ipcMain.on('capture:out', (e, msg) => {
      if (!this._fromCapture(e) || !this.active || msg.session !== this.active.session) return;
      if (msg.t === P.T.RTC_OFFER && process.env.TWINDESK_DEBUG_STREAM) console.log(`[stream] offer #${msg.session} -> ${server.current ? server.current.name : 'nobody'}`);
      if (msg.t === P.T.RTC_OFFER || msg.t === P.T.RTC_ICE) server.sendToClient(msg);
    });
    ipcMain.on('capture:stats', (e, s) => {
      if (!this._fromCapture(e) || !this.active || s.session !== this.active.session) return;
      const { fps, mbps, encoder, codec, qp, encodeMs, limit, targetMbps } = s;
      const frames = (fps || 0) > 0 || (mbps || 0) > 0;
      // A zero sample is the timer starting, not a picture. A late packet must not
      // cancel a retry that a failure already scheduled (_captureReady leaves that timer).
      if (frames) this._captureReady();
      // Hidden and not live: keep a frames sample for the next push, and do not
      // rebuild state. Zeros are dropped. A watched window or a live stream still emits.
      if (!this._statsOn()) {
        if (!frames) return;
        Object.assign(this.view, { fps, mbps, encoder, codec, qp, encodeMs, limit, targetMbps });
        if (s.width) Object.assign(this.view, { width: s.width, height: s.height });
        return;
      }
      Object.assign(this.view, { fps, mbps, encoder, codec, qp, encodeMs, limit, targetMbps });
      if (process.env.MACSHARE_DEBUG_STATS) console.log(`[stream] ${JSON.stringify(s)}`);
      if (s.width) Object.assign(this.view, { width: s.width, height: s.height });
      this.emit('change');
    });
    // Chromium gave no sound (capture.js): the helper's capture instead.
    ipcMain.handle('capture:helperAudio', async (e) => {
      if (!this._fromCapture(e) || !this.active) return false;
      this.hub.loopback('screen', false);
      const ok = await this.hub.acquire('screen', this.win.webContents);
      this.audio.error = ok ? null : this.hub.error;
      this.audio.on = ok;
      this.emit('change');
      return ok;
    });
    ipcMain.on('capture:state', (e, s) => {
      if (!this._fromCapture(e) || !this.active || s.session !== this.active.session) return;
      this._setStatus(s.status);
      if (s.status === 'live' || s.status === 'streaming') this._captureReady();
      else if (s.status === 'failed' || s.status.startsWith('error')) this._scheduleRetry();
    });
    // Tests stub electron without powerMonitor. A real one retries at once after sleep or
    // unlock, and only while a retry is already waiting (a live capture is left alone).
    if (powerMonitor && typeof powerMonitor.on === 'function') {
      const wake = () => this.nudge('wake');
      powerMonitor.on('resume', wake);
      powerMonitor.on('unlock-screen', wake);
    }
  }

  _releaseAudio() {
    this.hub.release('screen');
    this.hub.loopback('screen', false);
  }

  _fromCapture(e) {
    return this.win && !this.win.isDestroyed() && e.sender === this.win.webContents;
  }

  async _source(target = this.displays.target()) {
    for (let attempt = 0; attempt < 6; attempt++) {
      const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 0, height: 0 } });
      const listed = this.displays.list?.() || [];
      const src = target && (sources.find((s) => s.display_id === String(target.id)) ||
        (sources.length === 1 && !sources[0].display_id && listed.length === 1 && String(listed[0].id) === String(target.id) ? sources[0] : null));
      if (src) return src;
      if (systemPreferences.getMediaAccessStatus('screen') !== 'granted') throw new Error('Screen Recording permission required');
      if (attempt < 5) await new Promise((resolve) => setTimeout(resolve, 200));
    }
    const error = new Error('no display to share');
    error.code = 'NO_DISPLAY';
    throw error;
  }

  _ensureWindow() {
    clearTimeout(this.dropTimer);
    if (this.win && !this.win.isDestroyed()) return this.windowReady;
    this._statsGate = null; // this window has not been told a gate yet
    const w = this.win = new BrowserWindow({
      show: false,
      webPreferences: {
        preload: path.join(__dirname, 'preload-capture.js'),
        contextIsolation: true,
        nodeIntegration: false,
        backgroundThrottling: false,
      },
    });
    w.webContents.on('render-process-gone', (_e, d) => {
      if (this.win !== w) return;
      console.error(`[stream] capture window gone: ${d.reason}`);
      this._discardWindow();
      if (this.server.current && this.getSettings().sharing.on && this.viewer !== false && !this.waitingPolicy) {
        this._stopWindow('error: capture unavailable', true);
        this._scheduleRetry();
      }
    });
    w.webContents.on('console-message', (e) => console.log(`[capture] ${e.message}`));
    this.windowReady = w.loadFile(path.join(__dirname, 'capture.html')).catch((error) => {
      if (this.win === w) this._discardWindow();
      throw error;
    });
    return this.windowReady;
  }

  _toWindow(channel, msg) {
    if (this.win && !this.win.isDestroyed()) {
      this.win.webContents.send(channel, msg);
      return true;
    }
    return false;
  }

  // Sending start is not success: the capture window can still answer failed.
  // Frames, or a live capture, are. Only those clear a retry that is still waiting.
  _captureReady() {
    this._retryN = 0;
    if (this.view.status === 'live' || this.view.status === 'streaming') {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
  }

  _setStatus(status) {
    this.view.status = status;
    if (status.startsWith('error') && this.server.current && this.getSettings().sharing.on) {
      this.server.sendToClient({ t: P.T.STREAM_STOP, reason: 'capture-unavailable' });
    }
    if (typeof this._syncStatsGate === 'function') this._syncStatsGate();
    this.emit('change');
  }

  // The settings window can show fps, or the capture is live (fps may fall to 0).
  _statsOn() {
    return this._statsWindow === true || this.view.status === 'live' || this.view.status === 'streaming';
  }

  setStatsWindow(on) {
    const next = !!on;
    if (next === !!this._statsWindow) return;
    this._statsWindow = next;
    this._syncStatsGate();
  }

  _syncStatsGate() {
    if (!this.win || this.win.isDestroyed()) return;
    const on = this._statsOn();
    if (on === this._statsGate) return;
    this._statsGate = on;
    this._toWindow('stats-gate', { on });
  }

  // 2s, 4s, 8s, 16s, then 30s. The timer does not keep the process up.
  _scheduleRetry() {
    clearTimeout(this.retryTimer);
    const n = this._retryN || 0;
    const delay = Math.min(30000, RETRY_MS * 2 ** n);
    this._retryN = Math.min(n + 1, 4);
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      this.restart('retry');
    }, delay);
    if (this.retryTimer.unref) this.retryTimer.unref();
  }

  // Permission granted, or wake: try again now when a retry is what we're waiting on.
  nudge(reason) {
    if (!this._retryN && !this.retryTimer) return;
    return this.restart(reason);
  }

  // The Mac locked or unlocked, from the real powerMonitor event (services.js), not a sampled
  // idle state: every one is a new lifetime, so work granted before it is dead even when a
  // later sample already reads unlocked. The Apps exchange and the embedded view recheck it.
  noteLock() {
    this.lockLifetime++;
    this.emit('lock');
  }

  // Start a fresh WebRTC session (or stop, if sharing is off or no PC is connected).
  async restart(reason) {
    clearTimeout(this.retryTimer);
    this.retryTimer = null;
    if (reason !== 'retry') this._retryN = 0; // the user asked, the display changed, or the Mac woke
    if (!this.getSettings().sharing.on) return this.stop('off');
    if (!this.server.current) return this._stopWindow('nothing connected');
    if (this.server.current.embeddedPeer && (!this.server.current.embeddedIce ||
        (this.server.current.os === P.OS.IOS && this.viewer !== true))) return this._stopWindow('no viewer');
    if (this.viewer === false || this.waitingPolicy) return this._stopWindow('no viewer');
    // Bluetooth can't carry the picture: it starts once the session is on Wi-Fi (netlink.js, 'transport').
    if (this.server.current.transport === 'ble') return this._stopWindow('waiting for Wi-Fi');
    this.displays.captureWanted?.(this, true);
    const target = this.displays.target();
    if (!target) return this._waitDisplay();

    const s = ++this.session;
    const { width, height } = this._outSize(target);
    const peer = this.server.current;
    try {
      // Sound goes with the screen only when "Share sound with the screen" is on (else: none, for latency):
      // 'loopback' (Chromium captures it; the helper's if it can't), else the helper's capture.
      const videoOnly = this.server.current.embeddedPeer && this.server.current.os === P.OS.IOS;
      let audio = false;
      if (!videoOnly && this.getSettings().sharing.audio && loopback()) {
        this.hub.release('screen');
        this.hub.loopback('screen', true);
        this.audio.error = null;
        audio = 'loopback';
      } else if (!videoOnly && this.getSettings().sharing.audio) {
        await this._ensureWindow();
        if (this.session !== s || this.server.current !== peer) return;
        audio = await this.hub.acquire('screen', this.win.webContents);
        if (this.session !== s || this.server.current !== peer) return;
        this.audio.error = audio ? null : this.hub.error;
      } else {
        this._releaseAudio();
      }
      this.audio.on = !!audio;
      if (this.session !== s || this.server.current !== peer) return;
      const detailOwner = this.server.current.os === P.OS.ANDROID ? this.server.outbound?.(this.server.current) : null;
      this.active = { session: s, socket: peer.ws, displayId: target.id, width: target.pixelWidth, height: target.pixelHeight, transport: this.server.current.transport, detailOwner };
      Object.assign(this.view, { display: target.label, width, height, fps: 0, mbps: 0 });
      this._setStatus('starting');
      console.log(`[stream] session ${s} (${reason}): ${target.label} ${target.pixelWidth}x${target.pixelHeight} -> ${width}x${height}`);
      this.server.sendToClient({ t: P.T.STREAM_INFO, name: target.label, width, height, audio: !!audio });
      this._syncPointer();
      await this._ensureWindow();
      if (this.session !== s || this.server.current !== peer) return;
      const src = await this._source(target);
      if (this.session !== s || this.server.current !== peer) return;
      const current = this.displays.target();
      if (current?.id !== target.id || current.pixelWidth !== target.pixelWidth ||
          current.pixelHeight !== target.pixelHeight) return this.restart('display changed');
      const set = this.getSettings();
      // The window answering live, or frames, clears the wait. Sending this does not.
      // start is the gate this window has. Remember it, or a later live looks unchanged
      // and never sends stats-gate (the previous window may have crashed on true).
      const stats = this._statsOn();
      this._statsGate = stats;
      // The TURN worker can retire while capture sources are being resolved.
      if (this.server.current?.embeddedPeer && !this.server.current.embeddedIce) return this._stopWindow('no viewer');
      this._toWindow('start', {
        session: s, bitrateMbps: set.bitrateMbps, // Share screen › Quality, for phones too
        sourceId: src.id, width, height, audio,
        detailSource: detailOwner ? { width: target.pixelWidth, height: target.pixelHeight } : null,
        ice: this.server.current?.netemIce || this.server.current?.embeddedIce || this.server.current?.ice || null, // USB relay ice; embedded tailnet, then netem test TURN
        fps: ScreenCodec.fps(target.hz, set.sharing && set.sharing.fps), // Share screen › Frame rate
        steady: !!(set.sharing && set.sharing.pace === 'steady'), // Playback › Steady (shared/screencodec.js)
        codec: ScreenCodec.mode(set.sharing && set.sharing.codec), // Share screen › Encoder
        stats, // false: the capture window posts only samples that have frames
      });
    } catch (e) {
      if (this.session !== s || this.server.current !== peer) return;
      if (e?.code === 'NO_DISPLAY') { this.displays.uncapturable?.(target.id); return this._waitDisplay(); }
      // The rejection isn't always an Error (Screen Recording not allowed): say what it was.
      const why = (e && e.message) || util.inspect(e);
      console.error(`[stream] start failed: ${why} (Screen Recording: ${systemPreferences.getMediaAccessStatus('screen')})`);
      if (this.win) this._setStatus(`error: ${why}`);
      else this._stopWindow(`error: ${why}`, true);
      this._scheduleRetry();
    }
  }

  // The pointer overlay runs only for a full-screen viewer with a picture.
  _syncPointer() {
    this.pointer.set(!!this.active && this.viewerFull);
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

  // Advances when the selected display id changes, including a return to an id
  // that was current earlier. A desktop switch captured the previous number.
  noteViewIdentity() {
    return this._viewSelection().generation;
  }

  // Use the same display inventory for the generation and the picture it describes.
  _viewSelection() {
    if (!this.viewSlot) this.viewSlot = { key: null, generation: 0 };
    let want;
    let id = '';
    try {
      want = this.displays.target();
      if (want && want.id != null) id = String(want.id);
    } catch (_) { id = 'err'; want = undefined; }
    return { want, generation: Spaces.noteGeneration(this.viewSlot, `default:${id}:${this.session}`) };
  }

  // The display this viewer is being shown, or null while the picture is off or still catching
  // up with a newly picked screen. A desktop switch uses this and no other display.
  // generation is the selection epoch above, so A→B→A does not look unchanged.
  viewedDisplay() {
    const { want, generation } = this._viewSelection();
    const view = Spaces.viewedDisplay({
      viewer: this.viewer,
      waitingPolicy: this.waitingPolicy,
      sharing: this.getSettings().sharing.on === true,
      activeId: this.active ? this.active.displayId : null,
      // A failed identity probe still gets the usual second attempt. Null means no display.
      want: want === undefined ? this.displays.target() : want,
    });
    if (!view) return null;
    // session is the capture that active names. It is assigned before a frame is decoded.
    const session = this.active && this.active.session;
    return { ...view, generation, session };
  }

  _displaysChanged() {
    this.noteViewIdentity();
    if (!this.active) {
      if (this.awaitingDisplay && this.displays.target()) this.restart('display available');
      return;
    }
    const t = this.displays.target();
    if (!t || t.id !== this.active.displayId || t.pixelWidth !== this.active.width || t.pixelHeight !== this.active.height) {
      this.restart('display changed');
    }
  }

  _waitDisplay() {
    this._stopWindow('no display to share', true);
    this.awaitingDisplay = true;
  }

  _stopWindow(status, waiting = false) {
    this.session++;
    this.awaitingDisplay = false;
    this.pointer.stop();
    if (!waiting) this.displays.captureWanted?.(this, false);
    clearTimeout(this.retryTimer);
    this.retryTimer = null;
    this._releaseAudio();
    this.audio.on = false;
    this.active = null;
    this._toWindow('stop', {});
    Object.assign(this.view, { fps: 0, mbps: 0 });
    this._setStatus(status);
    clearTimeout(this.dropTimer);
    if (this.win) this.dropTimer = setTimeout(() => this._drop(), DROP_MS);
  }

  // The capture window and its renderer, gone while there's nobody to share to.
  _drop() {
    if (this.active || !this.win || (this.server.current && this.getSettings().sharing.on)) return;
    this._discardWindow();
  }

  _discardWindow() {
    const w = this.win;
    this.win = null;
    this.windowReady = null;
    this._statsGate = null; // the dropped window's last gate must not stick
    if (!w.isDestroyed()) w.destroy();
  }

  // Sharing off: tell Windows too, so it shows "Mac is not sharing".
  stop(status = 'off') {
    if (this.server.current) this.server.sendToClient({ t: P.T.STREAM_STOP });
    this._stopWindow(status);
  }
}

module.exports = { Stream };
