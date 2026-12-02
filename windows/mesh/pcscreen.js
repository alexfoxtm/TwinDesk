// TwinDesk — Copyright (C) 2026 inukaasith, Erdoğan Yeşil. GPL-3.0, see LICENSE.
// Display › PC → Mac: this PC's screen in a window on the Mac.
// Mirror = one existing monitor; Extend = the virtual monitor (vdd.js). Sharing starts off every
// time the app starts. We offer an `rtc2` session (kind `screen` / `screen+audio`) while sharing is
// on and the Mac's `screen.policy` accepts (sender.js); `in.*` without `wid` from the Mac are
// injected by the helper (remote-input.js).
// `screen.policy` means "a viewer is open and watching" (any peer); nothing is captured
// while it is false. A peer that never sends one (an older app) counts as watching, after a moment
// for its first policy to arrive. We tell the viewer what we share (`screen.state`) and, when
// "Let <peer> start and switch this screen" is on (pcScreen.remote), obey its `screen.ctl`.
const { desktopCapturer, screen: displays } = require('electron');
const P = require('../../shared/protocol.js');
const RemoteInput = require('../remote-input');
const encoder = require('../encoder');
const NativeScreen = require('../native-screen');
const { StallWatch } = encoder;

const T = P.T;
const sameRect = (a, b) => !!a && !!b && ['x', 'y', 'width', 'height'].every((k) => a[k] === b[k]);

class PcScreen {
  // opts: link, helper, sender, vdd, settings (shared), inputAllowed() (KVM at home), onChange(), needDriver?() (Extend asked, no driver)
  constructor(opts) {
    Object.assign(this, opts);
    this.mode = 'off'; // 'off' | 'mirror' | 'extend' — never saved
    this.mac = { accept: false, width: 0, height: 0, told: false }; // the viewer's screen.policy (told: it sent one)
    this.sending = null; // {session, displayId, rect (physical px), key}
    this.status = { status: 'off', error: '', name: '', width: 0, height: 0 };
    this.input = new RemoteInput(opts);
    this.busy = false;
    this.monitorId = null; // an explicitly assigned Mirror monitor
    this.mirrorPin = null; // the shared default captured for the current Mirror run
    this.lastMode = 'mirror'; // what screen.ctl {share:true} starts (the last mode used)
    this.inputEpoch = 0;
    this.modeRequest = 0;
    this.pendingViewerMirror = null; // the requesting socket while physical displays are unavailable
    this.displayRevision = 0;
    this.stateKey = ''; // the last screen.state sent on this connection

    const link = this.link;
    link.on('welcome', () => this.welcome());
    link.on('closed', () => { this.invalidateModeRequest(); clearTimeout(this.policyTimer); this.mac.accept = false; this.policySocket = null; this.stateKey = ''; this.stopDisplay(); this.apply(); });
    // The session moved (Bluetooth -> a Wi-Fi Direct link, or back): a session offered on the old path
    // never connects on the new one; the transport is part of the key, so apply() starts again.
    link.on('transport', () => {
      const socket = this.link.outbound();
      if (this.pendingViewerMirror !== socket) this.pendingViewerMirror = null;
      if (this.sending?.socket !== socket) this.stopDisplay();
      this.apply();
    });
    link.on(T.SCREEN_CTL, (m, ws) => { if (ws && ws === link.outbound()) this._onCtl(m, ws); });
    link.on(T.SCREEN_POLICY, (m, ws) => {
      if (!ws || ws !== link.outbound()) return;
      if (!m.accept || (this.mac.inputEpoch && m.inputEpoch !== true)) this._revokeInput();
      const n = (v) => (Number.isInteger(v) && v >= 320 && v <= 7680 ? v : 0);
      const size = this.mac.width + 'x' + this.mac.height;
      // A viewer that only says accept keeps the size it told before (Windows viewers send no size).
      const width = n(m.width) || (m.width === undefined ? this.mac.width : 0);
      const height = n(m.height) || (m.height === undefined ? this.mac.height : 0);
      const inputEpoch = m.inputEpoch === true || (m.accept !== true && this.policySocket === ws && this.mac.inputEpoch === true);
      this.mac = { accept: m.accept === true, width, height, told: true, inputEpoch };
      this.policySocket = ws;
      if (this.mode === 'extend' && this.cfg.extendSize === 'mac' && size !== this.mac.width + 'x' + this.mac.height) this.sizeExtend();
      else this.apply();
    });
    for (const t of RemoteInput.TYPES) link.on(t, (m, ws) => this._input(m, ws));

    this.sender.on('state', (session, s) => {
      if (!this.sending || session !== this.sending.session) return;
      Object.assign(this.status, s);
      if (s.status === 'ended' || s.status === 'failed') this._stopSend(true); // apply() retries on the next change
      this._syncInput();
      this.onChange();
    });
    this.sender.on('stats', (session, st) => {
      if (!this.sending || session !== this.sending.session) return;
      this.stats = st;
      // The hardware encoder stalled (#133): the software one (OpenH264) from the next start.
      if (!this.stall || this.stall.session !== session) this.stall = Object.assign(new StallWatch(), { session });
      if (this.stall.feed(st) && encoder.fallBack('stalled')) {
        console.warn(`[pcscreen] the hardware encoder (${st.encoder || '?'}) stalled: software encoding (OpenH264) after a restart`);
        this.status.error = 'The hardware encoder stopped sending. Restart TwinDesk to use the software encoder (General › Advanced)';
      }
      this.onChange();
    });
    // A monitor came or went (or changed size): the shared one may be different now.
    for (const ev of ['display-added', 'display-removed', 'display-metrics-changed']) displays.on(ev, () => {
      this.displayRevision++;
      this.stopDisplay();
      this.apply();
    });
  }

  // The device is there (a link event, or the set that made this one for a device already connected).
  welcome() {
    this.pendingViewerMirror = null;
    this.stopDisplay();
    this.mac = { accept: false, width: 0, height: 0, told: false };
    this.policySocket = null;
    this.stateKey = '';
    clearTimeout(this.policyTimer);
    this.policyTimer = setTimeout(() => { // never told: an older app, always watching
      if (!this.mac.told && !this.link.ch) { this.mac.accept = true; this.apply(); } // an extra stream (ch) waits for its viewer
    }, 1500);
    this.apply();
  }

  get cfg() {
    return this.settings.pcScreen;
  }

  invalidateModeRequest() {
    this.pendingViewerMirror = null;
    return ++this.modeRequest;
  }

  async setMode(mode, prepare, assign) {
    if (this.closing || (this.vdd.closing && mode !== 'off')) return;
    // 'last': this side's own Share switch, in the mode last picked here (the viewer's start is Mirror: _onCtl).
    if (mode === 'last') return this.lastMode === 'extend' ? this.extend(prepare) : this.setMode('mirror', prepare);
    if (!['off', 'mirror', 'extend'].includes(mode)) return;
    const request = this.invalidateModeRequest();
    if (prepare && (!await prepare() || request !== this.modeRequest || this.closing || this.vdd.closing)) return;
    if (this.busy && mode !== 'off') return;
    if (mode === 'extend' && !this.vdd.state.installed) mode = this.virtualTarget ? 'off' : 'mirror'; // no virtual display driver
    if (mode === 'extend' && this.extendFree && !this.extendFree()) { // one virtual display, another target has it
      this.status.error = 'The virtual display is already used by another device';
      return this.onChange();
    }
    if (assign && !assign()) return;
    const was = this.mode;
    if (mode !== was && mode !== 'last') this._stopSend(true);
    if (mode === 'extend' && this.virtualTarget) {
      this.virtualTarget = null;
      this.monitorId = null;
    }
    if (mode === 'mirror' && this.virtualTarget && !this.vdd.extras.some((v) =>
      v.slot === this.virtualTarget.slot && v.instance === this.virtualTarget.instance)) {
      this.status.error = 'That choice isn’t possible now';
      this.onChange();
      return;
    }
    if (mode !== 'mirror') this.mirrorPin = null;
    else if (!this.virtualTarget && !this.monitorId && !this.mirrorPin) {
      const display = displays.getAllDisplays().find((d) => String(d.id) === this.cfg.monitor) || displays.getPrimaryDisplay();
      this.mirrorPin = String(display.id);
    }
    if (mode !== 'off') this.lastMode = mode;
    this.mode = mode;
    this.status.error = '';
    this.onChange();
    if (mode === 'extend' && was !== 'extend') {
      this.busy = true;
      this.onChange();
      const size = this._extendSize();
      try {
        const [w, h] = size;
        this.vdd.addMode(w, h);
        const mon = await this.vdd.setOn(true);
        if (this.mode === 'extend' && mon?.name) await this.vdd.setMode(mon, w, h);
        if (!mon && this.mode === 'extend') {
          this.mode = 'off';
          this.status.error = this.vdd.state.message || 'The virtual monitor didn’t appear';
          this.vdd.setOn(false).catch(() => {});
        }
      } catch (error) {
        if (this.mode === 'extend') {
          this.mode = 'off';
          this.status.error = 'Starting Extend: ' + error.message;
          this.vdd.setOn(false).catch(() => {});
        }
      } finally {
        this.busy = false;
      }
      // The viewer told its size meanwhile (sizeExtend doesn't wait while busy): that size now.
      if (this.mode === 'extend' && String(this._extendSize()) !== String(size)) return this.sizeExtend();
    } else if (was === 'extend' && mode !== 'extend') {
      this.vdd.setOn(false).catch((e) => { this.status.error = e.message; this.onChange(); });
    }
    return this.apply();
  }

  // The virtual monitor's size: chosen, or what the Mac asks for (else 1920 × 1080).
  _extendSize() {
    const m = /^(\d+)x(\d+)$/.exec(this.cfg.extendSize);
    if (m) return [Number(m[1]), Number(m[2])];
    if (!this.mac.width) return [1920, 1080];
    // A phone tells its pixels: a monitor half that size, so text is readable there (the Mac's
    // Extend for a phone has the same size in points).
    // Windows takes no monitor with a side under 640 × 480 (a portrait phone's half is ~540 wide):
    // grown to a short side of at least 720, keeping the phone's shape.
    if (P.isPhoneOs(this.link.peerOs)) {
      const [w, h] = [this.mac.width / 2, this.mac.height / 2];
      const k = Math.max(1, 720 / Math.min(w, h));
      return [Math.round((w * k) / 2) * 2, Math.round((h * k) / 2) * 2];
    }
    return [this.mac.width, this.mac.height];
  }

  // Extend size changed while Extend is on: a size the driver doesn't know yet needs a device restart.
  async sizeExtend() {
    if (this.mode !== 'extend' || this.busy) return this.apply();
    this.busy = true;
    this.onChange();
    const size = this._extendSize();
    try {
      const [w, h] = size;
      if (this.vdd.addMode(w, h)) {
        this._stopSend(true);
        await this.vdd.restart(); // off and on again; the added monitors (Add virtual display) with it
      }
      const mon = await this.vdd.find().catch(() => null);
      if (mon && this.mode === 'extend') await this.vdd.setMode(mon, w, h);
    } catch (error) {
      if (this.mode === 'extend') this.status.error = 'Resizing Extend: ' + error.message;
    } finally {
      this.busy = false;
    }
    if (this.mode === 'extend' && String(this._extendSize()) !== String(size)) return this.sizeExtend(); // changed again meanwhile
    this.apply();
  }

  // Stream size: scale down (on the GPU, by the capturer) to at most maxHeight, keeping the shape,
  // or ('extend') to fit Size, so the picture follows the virtual screen's custom size. With our own
  // capture (Share screen › Capture, native-screen.js) the encoder scales it, after the pointer is drawn.
  _streamSize(rect) {
    const max = this.cfg.maxHeight;
    if (max === 'extend') {
      const [w, h] = this._extendSize();
      const scale = Math.min(1, w / rect.width, h / rect.height);
      return [Math.max(2, Math.floor(rect.width * scale / 2) * 2), Math.max(2, Math.floor(rect.height * scale / 2) * 2)];
    }
    if (!max || rect.height <= max) return [rect.width, rect.height];
    return [Math.round((rect.width * max) / rect.height / 2) * 2, max];
  }

  get mirrorMonitor() {
    return this.monitorId || this.mirrorPin || this.cfg.monitor;
  }

  // The display to share: Extend → the virtual monitor; Mirror → the chosen one (else the main one).
  _boundSource(mode, target) {
    if (mode === 'extend' || target) {
      const slot = this.vdd.liveSlot(target, mode === 'extend');
      return slot && { display: slot.display, virtual: slot };
    }
    const display = displays.getAllDisplays().find((d) => String(d.id) === this.mirrorMonitor) ||
      (!this.monitorId && !this.mirrorPin ? displays.getPrimaryDisplay() : null);
    if (!display || this.vdd.blocksMirror(display)) return null;
    return { display, physical: this.vdd.physicalMonitor?.(display) };
  }

  async _target(mode, target) {
    if (this.vdd.pending) return null;
    await this.vdd.find();
    return this._boundSource(mode, target);
  }

  _bindingCurrent({ mode, target, virtual, physical, displayId, displayRect }) {
    if (this.mode !== mode || this.virtualTarget !== target) return false;
    const current = this._boundSource(mode, target);
    return current?.display.id === displayId && sameRect(displayRect, displays.dipToScreenRect(null, current.display.bounds)) &&
      (virtual ? current.virtual?.topology === virtual.topology && current.virtual.monitor.identity === virtual.monitor.identity
        : current.physical === physical);
  }

  validateDisplay() {
    if (this.sending && !this._bindingCurrent(this.sending)) this.stopDisplay();
    if (this.mode === 'extend' && !this.vdd.pending && this.vdd.extendLost) {
      this.setMode('off');
      this.status.error = this.vdd.state.installed ? 'The virtual monitor didn’t appear'
        : 'Virtual display driver not installed. Install it to use Extend.';
      return true;
    }
  }

  virtualDisplayId() {
    const d = this.virtualTarget && this.vdd.liveSlot(this.virtualTarget)?.display;
    return d ? String(d.id) : '';
  }

  // After welcome, a policy, a settings or display change.
  async apply() {
    if (this.applying) { this.again = true; return; }
    this.applying = true;
    try {
      do {
        this.again = false;
        await this._applyOnce();
      } while (this.again);
    } finally {
      this.applying = false;
    }
    this.onChange();
  }

  async _applyOnce() {
    const socket = this.link.outbound();
    const connected = !!socket && this.link.status.state === 'connected';
    if (this.pendingViewerMirror) {
      if (!connected || this.pendingViewerMirror !== socket || !this.cfg.remote || this.mode !== 'off' ||
          this.closing || this.vdd.closing) {
        this.pendingViewerMirror = null;
      } else if (!this.vdd.pending && !this.vdd.observingPhysicalDisplays) {
        // Topology changes reapply the screen. Resolve the source again before assigning it.
        const start = this.mirrorFromViewer();
        if (start) {
          this.pendingViewerMirror = null;
          await start;
          return;
        }
      }
    }
    // Bluetooth can't carry the picture: it starts once the session is on Wi-Fi (netlink.js).
    const transport = socket?.transport || 'ip';
    const want = !this.closing && !this.vdd.closing && connected && this.mode !== 'off' && !this.busy && this.mac.accept && transport !== 'ble';
    // Why nothing is sent, once per change (#256: "the virtual screen is there, the other side shows nothing").
    this._why(!want && this.mode !== 'off' ? (!connected ? 'its device isn’t connected' : this.busy ? 'the screen is starting'
      : !this.mac.accept ? 'nobody watches there (its viewer’s screen.policy)' : 'the session is on Bluetooth') : '');
    if (!want) return this._stopSend(connected);
    const mode = this.mode;
    const target = this.virtualTarget;
    const revision = this.displayRevision;
    const monitorId = this.mirrorMonitor;
    const source = await this._target(mode, target).catch(() => null);
    const d = source?.display;
    if (!d) this._why(this.mode === 'extend' ? 'the virtual monitor isn’t among the displays (its position as the helper sees it didn’t match any)' : 'no display to share');
    if (!d) return this._stopSend(true);
    const virtual = source.virtual;
    const stillCurrent = () => !this.closing && !this.vdd.closing && this.mode === mode && !this.busy && this.virtualTarget === target &&
      this.mirrorMonitor === monitorId && this.link.outbound() === socket &&
      this.mac.accept && this.displayRevision === revision;
    if (!stillCurrent()) return this._stopSend(true);
    const displayRect = displays.dipToScreenRect(null, d.bounds);
    const { x, y, width: monitorWidth, height: monitorHeight } = virtual?.monitor || displayRect;
    const rect = { x, y, width: monitorWidth, height: monitorHeight };
    const binding = { mode, target, virtual, physical: source.physical, displayId: d.id, rect, displayRect };
    const [width, height] = this._streamSize(rect);
    const fps = PcScreen.fps(d, this.cfg.fps);
    // Playback › Steady is set up per session (shared/screencodec.js steady()): a change starts a new one.
    const steady = !!(this.settings.monitor && this.settings.monitor.pacing === 'steady');
    const key = [virtual?.topology, d.id, rect.x, rect.y, rect.width, rect.height, width, this.cfg.mbps, this.cfg.sound, fps, transport, steady, this.cfg.capture].join(',');
    if (this.sending?.socket === socket && this.sending.key === key && this._bindingCurrent(this.sending)) { this._syncInput(); return; }
    this._stopSend(true);
    let sources;
    try {
      sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 0, height: 0 } });
    } catch {
      if (stillCurrent()) this.status.error = 'Windows didn’t offer that monitor for capture';
      return;
    }
    if (!stillCurrent()) return;
    const src = sources.find((s) => s.display_id === String(d.id));
    if (!src) {
      this.status.error = 'Windows didn’t offer that monitor for capture';
      return this._stopSend(true);
    }
    const checkSource = async () => {
      try {
        const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 0, height: 0 } });
        await this.vdd.find();
        return stillCurrent() && this._bindingCurrent(binding) &&
          sources.some((s) => s.id === src.id && s.display_id === String(d.id));
      } catch { return false; }
    };
    if (!stillCurrent() || !this._bindingCurrent(binding)) return;
    const mbps = this.cfg.mbps; // Share screen › Quality, for phones too
    const native = NativeScreen.mode() !== 'chromium' ? { captureRect: rect, captureWidth: rect.width, captureHeight: rect.height } : {};
    const session = this.sender.start({ sourceId: src.id, ...native, detailSource: { width: rect.width, height: rect.height }, width, height, mbps, fps, steady, audio: this.cfg.sound, offer: { kind: 'screen', width, height } }, checkSource); // its size: a viewer shapes its window to it (#255)
    this.sending = { ...binding, session, key, socket };
    this.stats = null;
    Object.assign(this.status, { status: 'starting', error: '', name: d.label || src.name, width: rect.width, height: rect.height });
  }

  // What we offer the viewer: Extend only with the virtual display driver.
  // Extend from a menu or the viewer. Without the display driver: Mirror for now, and the Share
  // screen tab here, where Install is (needDriver; never an administrator prompt from afar).
  extend(prepare) {
    if (this.vdd.state.checked && !this.vdd.state.installed) {
      if (this.needDriver) this.needDriver();
      return this.virtualTarget ? this.setMode('off') : this.setMode('mirror', prepare);
    }
    return this.setMode('extend', prepare);
  }

  _modes() {
    if (this.mainMirror) {
      const monitor = this.mode === 'mirror' ? this.mirrorMonitor : this.monitorId;
      if (this.virtualTarget || (this.mode !== 'extend' && monitor && monitor !== this.mainMirror())) return [];
    }
    return ['extend', 'mirror'];
  }

  // screen.state after welcome and whenever any of it changes (called with every state push).
  sendState() {
    if (this.link.status.state !== 'connected') return void (this.stateKey = '');
    this._syncInput();
    const input = this.virtualTarget || this.mac.inputEpoch ? !!this.inputGrant : !!this.input.allowed;
    const msg = { t: T.SCREEN_STATE, on: this.mode !== 'off', mode: this.mode, remote: this.cfg.remote, input, modes: this._modes(), touch: true };
    const key = JSON.stringify(msg);
    if (key === this.stateKey) return;
    this.stateKey = key;
    this.link.send(msg);
  }

  // The viewer starts/stops our sharing or switches Extend/Mirror, if we let it.
  _onCtl(m, socket) {
    if (m.share === false) this.pendingViewerMirror = null;
    // The phone viewer's Close stops sharing even when the viewer may not start and switch it.
    if (m.share === false && m.close === true) return this.setMode('off');
    if (!this.cfg.remote) {
      this.stateKey = ''; // re-send: remote false
      return this.onChange();
    }
    const mode = m.mode === 'extend' || m.mode === 'mirror' ? m.mode : null;
    if (m.share === false) return this.setMode('off');
    const canSwitch = this._modes().length > 0;
    const mirror = () => {
      if (!canSwitch || !this.mirrorFromViewer) return this.setMode('mirror');
      if ((this.vdd.pending || this.vdd.observingPhysicalDisplays) && this.mode === 'off' && !this.monitorId && !this.virtualTarget) {
        this.pendingViewerMirror = socket;
        return;
      }
      return this.mirrorFromViewer();
    };
    if (mode && !canSwitch) {
      // Older viewers can send Mirror when opening an assigned screen. Resume only that assignment.
      if (mode === 'mirror' && m.share === true && this.mode === 'off') return mirror();
      return;
    }
    if (mode && (m.share === true || this.mode !== 'off')) return mode === 'extend' ? this.extend() : mirror();
    if (mode) { this.invalidateModeRequest(); this.lastMode = mode; return this.onChange(); }
    // Started from the viewer: Mirror (a virtual display doesn't always start); Extend is its switch.
    if (m.share === true && this.mode === 'off') return mirror();
  }

  // Frames per second to send: the display's refresh rate (30–120), so motion is never decimated.
  // cap: Share screen › Frame rate (30 or 60; 0 = the display's).
  static fps(d, cap = 0) {
    const hz = Math.min(120, Math.max(30, Math.round((d && d.displayFrequency) || 60)));
    return cap === 30 || cap === 60 ? Math.min(cap, hz) : hz;
  }

  // Logged once per change: why this target sends nothing ('' = it may send).
  _why(reason) {
    if (reason === (this.whyNot || '')) return;
    this.whyNot = reason;
    const who = (this.link.current && this.link.current.name) || this.link.id || '';
    if (reason) console.log(`[pcscreen] ${this.mode} for ${who}: not sending, ${reason}`);
  }

  _stopSend(tellMac) {
    this._revokeInput();
    this.input.release();
    if (!this.sending) return;
    const { session } = this.sending;
    this.sending = null;
    this.stats = null;
    this.status.status = 'off';
    this.sender.stop(session, tellMac);
    this._syncInput();
  }

  _revokeInput() {
    if (this.inputGrant) this.input.release();
    this.inputGrant = null;
  }

  _syncInput() {
    if (!this.input.allowed) this.input.release();
    const s = this.sending;
    const socket = this.link.outbound();
    const negotiated = !!socket && this.policySocket === socket && this.mac.inputEpoch;
    const tagged = !!this.virtualTarget || this.mac.inputEpoch;
    const backend = s?.target ? this.vdd.guardedInputBackend : null;
    const allowed = !!((!s?.target || backend) && negotiated && s?.socket === socket && this.mac.accept && this.input.allowed &&
      this.status.status === 'live' && this._bindingCurrent(s));
    if (!allowed || this.inputGrant?.sending !== s || this.inputGrant?.backend !== backend) this._revokeInput();
    if (allowed && !this.inputGrant) this.inputGrant = { sending: s, backend, epoch: ++this.inputEpoch, point: null, clicked: false };
    if (!socket || (!tagged && this.lastInputState?.socket !== socket)) return;
    const grant = this.inputGrant;
    const msg = { t: T.STREAM_INPUT, on: tagged ? !!grant : !!this.input.allowed };
    if (tagged) {
      msg.session = grant?.sending.session ?? null;
      msg.inputEpoch = grant?.epoch ?? null;
      if (this.link.peerOs === P.OS.IOS && this.policySocket !== socket) msg.refreshViewer = true;
    }
    const key = JSON.stringify(msg);
    if (this.lastInputState?.socket !== socket || this.lastInputState.key !== key) {
      if (this.link.send(msg)) this.lastInputState = tagged ? { socket, key } : null;
    }
  }

  _input(m, ws) {
    const s = this.sending;
    if (!s || m.wid != null || !ws || ws !== s.socket || ws !== this.link.outbound() ||
        this.status.status !== 'live' || !this.mac.accept || !this.input.allowed) return;
    if (!this._bindingCurrent(s)) return;
    let guard, grant;
    if (s.target || this.mac.inputEpoch) {
      this._syncInput();
      grant = this.inputGrant;
      if (!grant || m.session !== s.session || m.inputEpoch !== grant.epoch) return;
    } else if (m.session != null || m.inputEpoch != null) return;
    if (s.target) {
      const { monitor } = s.virtual;
      guard = { screenName: monitor.name, screenIdentity: monitor.identity, screenX: monitor.x,
        screenY: monitor.y, screenWidth: monitor.width, screenHeight: monitor.height };
      const xy = Number.isFinite(m.x) && Number.isFinite(m.y);
      if (xy) grant.point = [Math.max(0, Math.min(1, m.x)), Math.max(0, Math.min(1, m.y))];
      if ((m.t === T.IN_DOWN || m.t === T.IN_UP) && !xy) return;
      if (m.t === T.IN_KEY_DOWN && !grant.clicked) return;
      if (m.t === T.IN_KEY_UP && !this.input.keyCodes.has(m.code)) return;
      if (m.t === T.IN_WHEEL && !grant.point) return;
    }
    const r = s.rect;
    const at = (x, y) => ({ x: Math.round(r.x + x * (r.width - 1)), y: Math.round(r.y + y * (r.height - 1)) });
    const move = (x, y) => this.helper.send('moveTo', { ...at(x, y), ...guard });
    const before = s.target && (m.t === T.IN_DOWN || m.t === T.IN_TOUCH) ? () => { grant.clicked = true; } : null;
    this.input.handle(m, move, before, (x, y, pen) => this.helper.send('pen', { ...at(x, y), pen, ...guard }),
      false, (list) => this.helper.send('touch', { ...RemoteInput.touchCmd(list, at), ...guard }), guard, grant?.point);
  }

  applyInput() {
    if (!this.cfg.remote) this.pendingViewerMirror = null;
    if (!this.input.allowed) this.input.release();
    this._syncInput();
  }

  // Monitors for the Mirror picker.
  monitors() {
    const primary = displays.getPrimaryDisplay().id;
    return displays.getAllDisplays()
      .map((d) => ({ d, r: displays.dipToScreenRect(null, d.bounds) }))
      .filter(({ d }) => !this.vdd.blocksMirror(d))
      .map(({ d, r }, i) => {
        // The monitor's own name; a laptop panel often has none (real names, not 'Monitor').
        const name = d.label || (d.internal ? 'Built-in screen' : 'Monitor ' + (i + 1));
        return { id: String(d.id), label: name + ', ' + r.width + ' × ' + r.height + (d.id === primary ? ' (main)' : '') };
      });
  }

  stopDisplay() {
    this._stopSend(true);
  }

  // Sharing ends with the app; the virtual monitor too.
  shutdown() {
    this.closing = true;
    this.invalidateModeRequest();
    clearTimeout(this.policyTimer);
    this.mode = 'off';
    this._stopSend(true);
  }

  view() {
    return { ...this.cfg, monitor: this.mirrorMonitor, virtualTarget: this.virtualTarget || null, mode: this.mode, busy: this.busy, mac: this.mac, ...this.status, stats: this.stats || null, extendPx: this._extendSize(), sending: !!this.sending, monitors: this.monitors(), vdd: this.vdd.view() };
  }
}


// This computer's displays as the screen-mesh model (shared/screen-mesh.js): ids are Electron's,
// positions relative to the main display (negative x and y are normal), physical pixels.
PcScreen.displayModel = () => {
  const primary = displays.getPrimaryDisplay();
  const rects = displays.getAllDisplays().map((d) => ({ d, r: displays.dipToScreenRect(null, d.bounds) }));
  const o = rects.find(({ d }) => d.id === primary.id);
  const ox = o ? o.r.x : 0;
  const oy = o ? o.r.y : 0;
  return rects.map(({ d, r }, i) => ({
    id: String(d.id), name: d.label || (d.internal ? 'Built-in screen' : 'Monitor ' + (i + 1)),
    x: r.x - ox, y: r.y - oy, w: r.width, h: r.height, scale: d.scaleFactor || 1, primary: d.id === primary.id,
  }));
};

module.exports = PcScreen;
