// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Standalone sound, both ways, independent of the screen:
//   m2w — this Mac's sound to the PC: sent when "Send this Mac's sound" is on, the PC accepts
//         (`audio.policy`) and the screen session isn't already carrying it.
//   w2m — the PC's sound here: we tell the PC with `audio.policy {accept}` and answer its offers.
//
// Events: 'change' — this.view changed.
'use strict';

const path = require('path');
const { BrowserWindow, ipcMain } = require('electron');
const { EventEmitter } = require('events');
const P = require('../shared/protocol.js');
const { Routes } = require('../shared/sound-route.js');

const DROP_MS = 30000;
const RETRY_MS = 2000;

class Audio extends EventEmitter {
  // capName: this one's consumer in the capture hub (audiohub.js); Multi-device has one Audio per device,
  // each its own (mesh/audioset.js).
  constructor({ server, hub, stream, getSettings, saveSettings = () => {}, meshHub = null, capName = 'audio' }) {
    super();
    Object.assign(this, { server, hub, stream, getSettings, meshHub, capName });
    // The mixer (shared/sound-route.js): which of our speakers its sound plays on, and its speakers ours.
    this.routes = new Routes({
      send: (m) => this.server.current && this.server.sendToClient(m), toWin: (m) => this._toWin('route', m), cfg: () => this.cfg,
      peerId: () => (this.server.current && this.server.current.deviceId) || '', save: saveSettings,
      onChange: () => this.emit('change'), onShared: () => this.evaluate(), receiving: () => !!(this.receiving && this.receiving.status === 'live'),
    });
    this.saidSync = null; // Keep speakers in sync, as last said to it while sending
    this.win = null;
    this.winReady = null; // the window's page load
    this.begun = { m2w: null, w2m: null }; // the session each direction's start was sent to the window for
    this.held = []; // the other computer's messages for a start not sent yet
    this.peerAccepts = false; // the PC plays our sound
    this.sendSession = 0;
    this.sending = null; // { session, status }
    this.sendPath = ''; // the path to the other computer that session was started on
    this.retryTimer = null; // a failed send waits here for its next start
    this._retryN = 0; // failed starts so far (_retrySend)
    this.receiving = null; // { session, status }

    server.on('client', () => {
      this.peerAccepts = false;
      this.routes.reset();
      this.saidSync = null;
      this._endRetry();
      this._policy();
      this.evaluate();
      this._syncAudioSticky();
      this.routes.hello(); // our speakers, said at once (the mixer lists them before any sound)
    });
    server.on('closed', () => {
      if (server.current) return;
      this._endRetry();
      this._stopSend(false);
      this._stopRecv();
      this.routes.reset();
      this.saidSync = null;
      this._idle();
      this._syncAudioSticky();
    });
    // The session moved (Bluetooth to Wi-Fi, another address): a send offered on the old path has no
    // candidates for the new one. Also said when only a spare socket went: the path is the same then.
    server.on('transport', () => {
      if ((!this.sending && !this.retryTimer) || this._path() === this.sendPath) return;
      this._endRetry();
      this._stopSend(true);
      this.evaluate();
    });
    const on = (t, fn) => server.on(`t:${t}`, (m, ctx) => this._fromLive(ctx) && fn(m));
    on(P.T.AUDIO_ROUTE, (m) => this.routes.onRoute(m)); // the sender's pick of our speakers, its sync
    on(P.T.AUDIO_OUTS, (m) => this.routes.onOuts(m)); // the receiver's speakers for our sound
    on(P.T.AUDIO_POLICY, (m) => {
      this.peerAccepts = m.accept === true;
      this.evaluate();
    });
    on(P.T.AUDIO_OFFER, (m) => m.dir === 'w2m' && this._onOffer(m));
    on(P.T.AUDIO_STOP, (m) => m.dir === 'w2m' && this._stopRecv());
    for (const t of [P.T.AUDIO_ANSWER, P.T.AUDIO_ICE]) on(t, (m) => this._remote(m));
    stream.on('change', () => this.evaluate()); // the screen may have started/stopped carrying sound

    ipcMain.on('audio:out', (e, m) => {
      if (!this._fromWin(e)) return;
      const ours = m.dir === 'm2w' ? this.sending : this.receiving;
      if (ours && m.session === ours.session) this.server.sendToClient(m);
    });
    ipcMain.on('audio:state', (e, s) => {
      if (!this._fromWin(e) || !s) return;
      if (s.info) return this.routes.onWin(s.info); // its speakers and the delay heard (shared/sound-outs.js)
      const ours = s.dir === 'm2w' ? this.sending : this.receiving;
      if (!ours || s.session !== ours.session) return;
      const started = s.dir === 'w2m' && s.status === 'connected' && ours.status !== 'live';
      ours.status = s.status === 'connected' ? 'live' : s.status;
      if (s.dir === 'm2w') {
        if (ours.status === 'live') this._retryN = 0;
        // The other computer starts its own sound again; ours is started here.
        else if (s.status === 'failed' || String(s.status).startsWith('error')) return this._retrySend();
      }
      if (started) this.routes.tell(true); // its sound plays here: our speakers to it
      this._syncAudioSticky();
      this.emit('change');
    });
  }

  get cfg() {
    return this.getSettings().audio;
  }

  // Send / Play for the device the sound is with. In the mesh the Audio page's switches are the selected
  // device's pair; sound that stays with another device (the sticky route) goes by that device's own (#245).
  _on(key) {
    const cur = !!this.cfg[key];
    if (!this.meshHub) return cur;
    const c = this.server.current;
    const consent = this.meshHub.consent; // this device's own pair (shared/consent.js)
    return consent && c ? !!consent.get(c.deviceId, 'audio', key === 'send' ? 'out' : 'in') : cur;
  }

  // Direct still delivers what a replaced socket sends (peer.js _deliver): only the live peer's sound
  // messages count. Multi-device does not need it: each Audio's route hears its one device only, and its
  // `current` is a new object on every read (shared/hub-route.js viewOf), so identity would drop them all.
  _fromLive(ctx) {
    return !!this.meshHub || (!!ctx && ctx === this.server.current);
  }

  _syncAudioSticky() {
    if (!this.meshHub) return;
    const c = this.server.current;
    const live = !!(this.sending || this.receiving);
    this.meshHub.setAudioSticky('sound', live && c ? c.deviceId : null);
  }

  _fromWin(e) {
    return this.win && !this.win.isDestroyed() && e.sender === this.win.webContents;
  }

  async _ensureWin() {
    clearTimeout(this.dropTimer);
    // The other direction may be loading it: a page still loading has no listeners, so wait for it too.
    if (this.win && !this.win.isDestroyed()) return this.winReady;
    const w = this.win = new BrowserWindow({
      show: false,
      webPreferences: { preload: path.join(__dirname, 'preload-audio.js'), contextIsolation: true, nodeIntegration: false, backgroundThrottling: false },
    });
    w.webContents.on('console-message', (e) => e.level === 'error' && console.log(`[audio-window] ${e.message}`));
    this.winReady = w.loadFile(path.join(__dirname, 'audio.html')).then(() => {
      if (this.win !== w) return;
      this._toWin('volume', this.cfg.volume);
      this.routes.push();
    }, (error) => {
      if (this.win === w) this._dropWin();
      throw error;
    });
    return this.winReady;
  }

  // The window for a start: false when its page did not load (_ensureWin dropped it).
  async _loadWin() {
    try {
      await this._ensureWin();
      return true;
    } catch (e) {
      console.error(`[audio] window: ${e.message}`);
      return false;
    }
  }

  _dropWin() {
    const w = this.win;
    this.win = null;
    this.winReady = null;
    if (!w.isDestroyed()) w.destroy();
    this.routes.onWin({ outs: [] }); // this renderer no longer observes default-device changes
  }

  _toWin(channel, msg) {
    if (this.win && !this.win.isDestroyed()) this.win.webContents.send(channel, msg);
  }

  // The other computer's answers and candidates. The window drops those of a session it has not
  // started, so they wait for that direction's start.
  _remote(m) {
    const dir = m.dir === 'm2w' ? 'm2w' : 'w2m'; // as the window reads it
    const ours = dir === 'm2w' ? this.sending : this.receiving;
    if (ours && ours.session === m.session && this.begun[dir] !== m.session) this.held.push({ dir, m });
    else this._toWin('remote', m);
  }

  _begin(dir, channel, msg) {
    this._toWin(channel, msg);
    const held = this.held.filter((h) => h.dir === dir && h.m.session === msg.session);
    this._unbegin(dir, msg.session);
    for (const h of held) this._toWin('remote', h.m);
  }

  // `dir` starts over or stopped: what waited for its last start is of no use.
  _unbegin(dir, session = null) {
    this.begun[dir] = session;
    this.held = this.held.filter((h) => h.dir !== dir);
  }

  _policy() {
    this.server.sendToClient({ t: P.T.AUDIO_POLICY, accept: this._on('receive') });
  }

  _path() {
    const c = this.server.current;
    return c ? `${c.transport || ''} ${c.address || ''}` : '';
  }

  // The send failed: stop it and start another in 2s, 4s, 8s, 16s, then 30s, as the screen does
  // (stream.js _scheduleRetry). The timer does not keep the process up.
  _retrySend() {
    this._stopSend(true);
    clearTimeout(this.retryTimer);
    const n = this._retryN;
    this._retryN = Math.min(n + 1, 4);
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      this.evaluate();
    }, Math.min(30000, RETRY_MS * 2 ** n));
    if (this.retryTimer.unref) this.retryTimer.unref();
  }

  // Send off, another session or another path: nothing left to wait for.
  _endRetry() {
    clearTimeout(this.retryTimer);
    this.retryTimer = null;
    this._retryN = 0;
  }

  // m2w: start or stop sending to match the switches.
  async evaluate() {
    const screenCarries = this.stream.audio.on;
    const want = !!(this._on('send') && this.peerAccepts && this.server.current && !screenCarries && !this.routes.duplicateSend());
    if (!want) this._endRetry();
    if (want && !this.sending && !this.retryTimer) {
      const session = ++this.sendSession;
      this.sendPath = this._path();
      this.sending = { session, status: 'starting' };
      this.emit('change');
      const loaded = await this._loadWin();
      if (!this.sending || this.sending.session !== session) return;
      if (!loaded) return this._retrySend();
      const ok = await this.hub.acquire(this.capName, this.win.webContents);
      // The switch may have gone off while the capture started: that wins. _stopSend already
      // released the capture, and a newer start under the same name keeps its own.
      if (!this.sending || this.sending.session !== session) return;
      if (!ok) return this._retrySend(); // view.error says why (audiohub.js)
      this._begin('m2w', 'send-start', { session, ice: this.server.current?.embeddedIce || this.server.current?.ice || null });
    } else if (!want && this.sending) {
      this._stopSend(true);
    }
    // Keep speakers in sync: said to it while we send, again when it changes.
    const sync = want ? !!this.cfg.sync : null;
    if (sync !== null && sync !== this.saidSync) this.routes.sayingSync(sync);
    this.saidSync = sync;
    this._syncAudioSticky();
    this.emit('change');
  }

  _stopSend(tell) {
    if (!this.sending) return;
    this.sending = null;
    this._unbegin('m2w');
    this.hub.release(this.capName);
    this._toWin('send-stop', {});
    if (tell && this.server.current) this.server.sendToClient({ t: P.T.AUDIO_STOP, dir: 'm2w' });
    this._syncAudioSticky();
    this.emit('change');
    this._idle();
  }

  // Nothing playing either way and nobody who would (no session, or both switches off): the hidden
  // window and its renderer go after DROP_MS; the next sound makes it again.
  _idle() {
    clearTimeout(this.dropTimer);
    if (!this.win) return;
    this.dropTimer = setTimeout(() => {
      if (this.sending || this.receiving || !this.win || (this.server.current && (this._on('send') || this._on('receive')))) return;
      this._dropWin();
    }, DROP_MS);
  }

  // w2m: the PC offers its sound.
  async _onOffer(m) {
    if (!this._on('receive')) return;
    const session = m.session;
    this.receiving = { session, status: 'connecting' };
    this._unbegin('w2m');
    const loaded = await this._loadWin();
    // Off, disconnected, or a newer offer while the window loaded: that wins, nothing starts here.
    if (!this.receiving || this.receiving.session !== session) return;
    if (!loaded) return this._stopRecv();
    this._begin('w2m', 'recv', { session, sdp: m.sdp, ice: this.server.current?.embeddedIce || this.server.current?.ice || null });
    this._syncAudioSticky();
    this.emit('change');
  }

  _stopRecv() {
    if (!this.receiving) return;
    this.receiving = null;
    this._unbegin('w2m');
    this._toWin('recv-stop', {});
    this._syncAudioSticky();
    this.emit('change');
    this._idle();
  }

  // After the Audio tab changed.
  applySettings() {
    this._policy();
    if (!this._on('receive')) this._stopRecv();
    this._toWin('volume', this.cfg.volume);
    this.routes.push();
    this.hub.applyMute();
    this.evaluate();
    this._idle();
  }

  get view() {
    return {
      peerAccepts: this.peerAccepts,
      screenCarries: this.stream.audio.on,
      sending: this.sending,
      receiving: this.receiving,
      error: this.hub.error,
      ...this.routes.view(),
    };
  }

  // The mixer: the receiver's speakers for our sound (From this Mac), or ours for its (To).
  // This Mac's speakers as its settings window lists them (shared/sound-route.js setOwn).
  setSpeakers(list) {
    this.routes.setOwn(list);
  }

  setRoute(dir, outs, owner) {
    if (outs === null) return dir === 'in' ? this.routes.clear(owner) : this.routes.clearRemote(owner); // System default
    return dir === 'in' ? this.routes.setLocal(outs, owner) : this.routes.setRemote(outs, owner);
  }
}

module.exports = { Audio };
