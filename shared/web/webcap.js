// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// TwinDesk Web's screen and sound for one web device at a time (shared/web/webhub.js): a hidden
// window of its own (webcap.html) in a session of its own, so it runs beside the TwinDesk session's
// capture (a computer watching this screen) without touching it.
//
// new WebCap({audio: 'loopback'|'helper'|'source', hub?: {acquire(name, webContents), release(name)},
//   source?: {acquire() → Promise<label>, release()} (audio 'source': a capture device by its label,
//   Linux's loopback.js),
//   worklet: file URL of the platform's pcm-worklet.js, display?(mode, dev) → electron Display,
//   release?(mode, dev): after a stream with that mode (Extend: the platform's screen of its own goes)})
// start({video, audio, mode: 'mirror'|'extend', dev {id, name, w, h}, maxH, fps, mbps}); stop(); remote(msg)
// Events: 'out' (rtc.offer / rtc.ice for the page), 'status' (text)
'use strict';

const path = require('path');
const { EventEmitter } = require('events');
const { BrowserWindow, ipcMain, session, desktopCapturer, screen } = require('electron');

const PARTITION = 'twindesk-webcap';

class WebCap extends EventEmitter {
  constructor({ audio = 'loopback', hub = null, source = null, worklet, display = null, release = null, muteLoopback = null, unnamedSourceFence = null }) {
    super();
    // audio: the mode, or a function giving it (the engine picked in Audio, at each start). muteLoopback():
    // Chromium's loopback silences this computer while it captures (Windows: loopbackWithMute).
    Object.assign(this, { audioModeOf: audio, hub, source, worklet, display, releaseDisplay: release, muteLoopback, unnamedSourceFence });
    this.win = null;
    this.session = 0;
    this.active = null;
    this.ses = session.fromPartition(PARTITION);
    this.ses.setDisplayMediaRequestHandler(async (req, cb) => {
      // Electron consumes the callback even when refusing the requested video throws.
      const answer = (streams) => {
        try { cb(streams); } catch (e) { console.warn('[webcap] display request ended:', e.message); }
      };
      try {
        const a = this.active;
        if (!a) return answer({});
        const want = a.displayBinding ? a.displayBinding.target()
          : (this.display && (await this.display(a.mode, a.dev))) || screen.getPrimaryDisplay();
        if (!want) return answer({});
        const fence = this.unnamedSourceFence?.(want);
        const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 0, height: 0 } });
        const current = a.displayBinding?.target();
        if (this.active !== a || (a.displayBinding && (current?.id !== want.id ||
            current.extraInstance !== want.extraInstance))) return answer({});
        const named = sources.find((s) => s.display_id === String(want.id));
        const unnamed = !named && sources.length === 1 && !sources[0].display_id && fence != null &&
          fence === this.unnamedSourceFence(want);
        const src = named || (unnamed ? sources[0] : (!a.displayBinding && !this.unnamedSourceFence && sources[0]));
        if (!src) throw new Error('no screens (Screen Recording permission?)');
        a.target = named || unnamed ? want : null;
        a.unnamedFence = unnamed ? fence : null;
        answer({ video: src, ...(req.audioRequested ? { audio: this.muteLoopback && this.muteLoopback() ? 'loopbackWithMute' : 'loopback' } : {}) });
      } catch (e) {
        console.warn('[webcap]', e.message);
        answer({});
      }
    });
    const mine = (e) => this.win && !this.win.isDestroyed() && e.sender === this.win.webContents;
    ipcMain.on('webcap:out', (e, m) => {
      if (!mine(e) || !this.active || m.session !== this.active.session) return;
      this.emit('out', m); // with its session: the viewer (the phone app's viewer.js) matches it
    });
    ipcMain.on('webcap:state', (e, s) => {
      if (!mine(e) || !this.active || s.session !== this.active.session) return;
      this.emit('status', s.status);
    });
  }

  viewTarget() {
    const a = this.active;
    if (!a?.target) return null;
    const d = a.displayBinding ? a.displayBinding.target() : a.target;
    if (d?.id !== a.target.id || d.extraInstance !== a.target.extraInstance) return null;
    return a.unnamedFence == null || a.unnamedFence === this.unnamedSourceFence(d) ? d : null;
  }

  get audioMode() {
    return typeof this.audioModeOf === 'function' ? this.audioModeOf() : this.audioModeOf;
  }

  _window() {
    if (this.win && !this.win.isDestroyed()) return this.ready;
    this.win = new BrowserWindow({
      show: false, width: 320, height: 200,
      webPreferences: { preload: path.join(__dirname, 'preload-webcap.js'), partition: PARTITION, backgroundThrottling: false, contextIsolation: true },
    });
    this.win.webContents.on('console-message', (e) => { const m = e.message || ''; if (m) console.log('[webcap]', m); });
    this.ready = this.win.loadFile(path.join(__dirname, 'webcap.html')).then(() => this.win);
    return this.ready;
  }

  async start({ video = true, audio = false, mode = 'mirror', dev = null, maxH = 1080, fps = 60, mbps = 12, displayBinding = null }) {
    this.stop();
    const session = ++this.session;
    this.active = { session, audio, mode: video ? mode : 'mirror', dev, displayBinding };
    this.emit('status', 'starting');
    const win = await this._window();
    if (!this.active || this.active.session !== session) return;
    let sound = audio ? this.audioMode : false;
    this.active.sound = sound;
    let label = '';
    if (sound === 'helper' && this.hub) {
      const ok = await this.hub.acquire('web', win.webContents);
      if (this.active?.session !== session) return;
      if (!ok) console.warn('[webcap] no system sound from the helper');
    }
    if (sound === 'source' && this.source) {
      try {
        label = await this.source.acquire();
        this.active.sourceHeld = true;
      } catch (e) {
        console.warn('[webcap] no system sound:', e.message);
        sound = false;
      }
      if (!this.active || this.active.session !== session) { if (label) this.source.release(); return; }
    }
    win.webContents.send('start', { session, video, audio: sound, label, maxH, fps, mbps, worklet: this.worklet });
  }

  stop() {
    if (!this.active) return;
    const was = this.active;
    this.active = null;
    if (this.hub) this.hub.release('web');
    if (was.sourceHeld && this.source) this.source.release();
    if (this.releaseDisplay) { try { this.releaseDisplay(was.mode, was.dev); } catch (_) {} }
    if (this.win && !this.win.isDestroyed()) this.win.webContents.send('stop');
    this.emit('status', 'off');
    // The window goes after a while unused (it holds a renderer process).
    clearTimeout(this.idle);
    this.idle = setTimeout(() => {
      if (this.active || !this.win || this.win.isDestroyed()) return;
      this.win.destroy();
      this.win = null;
    }, 60000);
  }

  remote(m) {
    if (this.active && this.win && !this.win.isDestroyed()) this.win.webContents.send('remote', m);
  }
}

module.exports = { WebCap };
