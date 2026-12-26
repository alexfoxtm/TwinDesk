// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The phone's screen without wireless debugging (Mirroring › Native, shared/phonemodes.js): the
// phone captures it itself (Mirror.kt: Android's screen capture, Start tapped there once for the
// screen and its sound) and sends H.264 to this computer. A NativeScreen does what a scrcpy Session
// does for a phone window (phoneview.js): the same events ('size', 'video', 'closed') and the same
// input calls, which go to the phone as phone.in (TwinDesk's Accessibility service there applies
// them, as for the mouse and keyboard without wireless debugging: shared/phoneinput.js).
//
//   phone.mirror.want {on, key, maxSize, bitrate, fps}  computer -> phone: share it (key: a secret
//                                                       of this window, for the stream)
//   phone.mirror.want {on: true, sync: true}            a keyframe now (the window skipped frames)
//   phone.mirror.want {..., airplay: name}              an iPhone or iPad: this computer's AirPlay
//                                                       receiver, on (or being turned on), by the name
//                                                       Screen Mirroring lists it under, for when its
//                                                       Share Screen can't start (the app shows where)
//   phone.mirror.state {on: false, airplay: true}       it mirrors over AirPlay instead: this window closes
//   phone.mirror.state {on, waiting, error, w, h, sw, sh}  phone -> computer: sharing, waiting for
//                                                       Start there, or why not; the picture's
//                                                       size, and the screen's (phone.in's pixels)
//   POST /twindesk/mirror (x-twindesk-mirror: key)      phone -> computer, on the session's HTTPS
//                                                       port: the picture, in scrcpy's packets
//                                                       (12-byte headers: a session packet, top
//                                                       bit set, with w and h; or pts+flags u64 and
//                                                       size u32, then the frame, Annex B)
// Never through Bluetooth: too much for it (the window says so).
'use strict';

const crypto = require('crypto');
const { EventEmitter } = require('events');
const P = require('./protocol.js');
const { PhoneInput } = require('./phoneinput.js');

const T = P.T;
const PATH = '/twindesk/mirror';
const HEADER = 'x-twindesk-mirror';
const START_MS = 120000; // how long Start on the phone may take
const MAX_FRAME = 8 * 1024 * 1024;
const ACTION = { DOWN: 0, UP: 1, MOVE: 2, HOVER_MOVE: 7, HOVER_EXIT: 10 };
const TYPE = { EXPAND_NOTIFICATIONS: 5, EXPAND_SETTINGS: 6, RESET_VIDEO: 17 }; // scrcpy's, as phoneview.js sends them
const KEYCODE_NOTIFICATION = 83;

const live = new Map(); // key -> NativeScreen, while it waits for or takes its stream

// The AirPlay receiver an iPhone or iPad can mirror to instead: () → its name ('' for none), turning
// it on. A PC or Linux computer sets it (its web.js: TwinDesk's receiver); the Mac's is its own
// (System Settings › AirDrop & Handoff › AirPlay Receiver, listed under the Mac's name), opened
// there when it's off, and the phone says to turn it on (want.airplayOff).
let macAir = null;
async function macAirplay(current) {
  const { execFile } = require('child_process');
  const read = (file, args) => new Promise((resolve, reject) => {
    execFile(file, args, { encoding: 'utf8', timeout: 2000 }, (error, stdout) => {
      if (error) reject(error);
      else resolve(stdout.trim());
    });
  });
  let airplayOff = parseInt(require('os').release(), 10) < 21; // before macOS 12: no receiver to turn on
  try {
    const on = await read('defaults', ['read', 'com.apple.controlcenter', 'AirplayRecieverEnabled']);
    if (on === '0' && current()) {
      airplayOff = true;
      execFile('open', ['x-apple.systempreferences:com.apple.AirDrop-Handoff-Settings.extension'], () => {});
    }
  } catch (_) { /* never set: on (macOS's default) */ }
  // Share the name lookup between simultaneous windows. Receiver state is per request.
  macAir ??= read('scutil', ['--get', 'ComputerName']).catch(() => require('os').hostname().replace(/\.local$/, ''));
  return { airplay: await macAir, airplayOff };
}

class NativeScreen extends EventEmitter {
  // server: the session's (sendToClient, current); opts: {maxSize, videoBitRate, maxFps, audio}
  constructor(server, opts = {}, owns = null) {
    super();
    this.server = server;
    this.opts = opts;
    this.owns = owns;
    this.closed = false;
    this.secret = crypto.randomBytes(16).toString('hex');
    this.size = null; // the picture's
    this.packetSized = false;
    this.screen = null; // the phone's screen, for phone.in: {w, h}
    this.on_ = false;
    this.input = new PhoneInput((m) => this._send(m));
    this.req = null;
  }

  _send(m) {
    if (!this.owns || this.owns()) return this.server.sendToClient(m);
    return false;
  }

  // Resolves once the phone shares its screen (after Start there), rejects if it can't.
  start() {
    const c = this.server.current;
    const unavailable = !c || !P.isPhoneOs(c.os) || (this.owns && !this.owns());
    if (unavailable || c.transport === 'ble') {
      const error = err(unavailable ? 'the connection closed' : 'Screens need Wi-Fi: the phone is connected through Bluetooth');
      this._close(error.message, { messageKey: error.messageKey });
      return Promise.reject(error);
    }
    live.set(this.secret, this);
    return new Promise((resolve, reject) => {
      this._started = { resolve, reject };
      this._request(c).catch((e) => this._fail(e));
    });
  }

  async _request(c) {
    let airplay = '', airplayOff = false;
    if (c.os === 'ios') {
      const current = () => {
        const phone = this.server.current;
        return phone?.os === 'ios' && phone.transport !== 'ble' && (this.owns ? this.owns() : phone === c);
      };
      try {
        if (NativeScreen.airplay) airplay = NativeScreen.airplay();
        else if (process.platform === 'darwin') {
          ({ airplay, airplayOff } = await macAirplay(() => !this.closed && current()));
        }
      } catch (_) { /* offer native mirroring without AirPlay */ }
      if (!this._started) return; // stopped while probing
      if (!current()) throw err('the connection closed');
    }
    this._timer = setTimeout(() => {
      if (this.owns) this._send({ t: T.PHONE_MIRROR_WANT, on: false, key: this.secret });
      this._fail(err('Start wasn’t tapped on the phone'));
    }, START_MS);
    const sent = this._send({
      t: T.PHONE_MIRROR_WANT, on: true, key: this.secret,
      maxSize: this.opts.maxSize || 0, bitrate: this.opts.videoBitRate || 8000000, fps: this.opts.maxFps || 60,
      ...(airplay ? { airplay: String(airplay).slice(0, 100) } : {}),
      ...(airplay && airplayOff ? { airplayOff: true } : {}),
    });
    if (this.owns && sent === false) this._fail(err('the connection closed'));
  }

  _fail(e) {
    const s = this._started;
    this._started = null;
    clearTimeout(this._timer);
    if (s) s.reject(e);
    this._close(e.message, { messageKey: e.messageKey, messageVars: e.messageVars });
  }

  // phone.mirror.state, for this window (phone-bridge.js hands it to the open native screen).
  state(m) {
    if (this.closed) return;
    const display = screenSize(m.sw, m.sh);
    if (display) this.screen = { w: display.width, h: display.height };
    if (m.waiting) this.emit('waiting');
    if (m.airplay && !m.on) return this._fail(err('Mirroring over AirPlay instead'));
    if (typeof m.error === 'string' && m.error && !m.on) return this._fail(err(m.error.slice(0, 200)));
    if (m.on) {
      this.on_ = true;
      // Start with ReplayKit's announcement. Once packets arrive, their session header is ordered
      // with the video, while the separate state message may arrive late during rotation.
      if (this.owns && !this.packetSized) this._size(screenSize(m.w, m.h) || display);
      if (this._started) {
        const s = this._started;
        this._started = null;
        clearTimeout(this._timer);
        s.resolve();
      }
    } else if (this.on_ || (this.owns && !m.waiting)) this._close('stopped');
  }

  _size(size) {
    if (!size || (size.width === this.size?.width && size.height === this.size?.height)) return;
    this.size = size;
    this.emit('size', size);
  }

  // The stream arrived (request()).
  _stream(req, res, routeCurrent) {
    if (this.req) this.req.destroy(); // a newer one replaces it
    this.req = req;
    const hdrBuf = Buffer.allocUnsafe(12);
    let hdrPos = 0, framePos = 0;
    let frameBuf = null, flags, pts;
    req.on('data', (chunk) => {
      if (this.closed || this.req !== req || (this.owns && !this.owns()) ||
          (routeCurrent && !routeCurrent())) return req.destroy();
      let off = 0;
      while (off < chunk.length) {
        if (!frameBuf) {
          const take = Math.min(hdrBuf.length - hdrPos, chunk.length - off);
          chunk.copy(hdrBuf, hdrPos, off, off + take);
          off += take;
          hdrPos += take;
          if (hdrPos < hdrBuf.length) return;
          hdrPos = 0;
          if (hdrBuf[0] & 0x80) {
            const size = screenSize(hdrBuf.readUInt32BE(4), hdrBuf.readUInt32BE(8));
            if (size) {
              this.packetSized = true;
              this._size(size);
            }
            continue;
          }
          const size = hdrBuf.readUInt32BE(8);
          if (size > MAX_FRAME) return req.destroy();
          // The high word carries the flags and 29 timestamp bits. Scale before
          // adding the low word so even a 61-bit PTS rounds only once.
          flags = hdrBuf.readUInt32BE(0);
          pts = (flags & 0x1fffffff) * 0x100000000 + hdrBuf.readUInt32BE(4);
          frameBuf = Buffer.allocUnsafe(size);
          framePos = 0;
        }
        const take = Math.min(frameBuf.length - framePos, chunk.length - off);
        chunk.copy(frameBuf, framePos, off, off + take);
        off += take;
        framePos += take;
        if (framePos < frameBuf.length) return;
        const data = frameBuf; // the window owns this complete frame
        frameBuf = null;
        this.emit('video', { config: !!(flags & 0x40000000), key: !!(flags & 0x20000000), pts, data });
      }
    });
    const ended = () => {
      if (this.req !== req) return;
      this.req = null;
      res.end();
    };
    req.on('end', ended);
    req.on('close', ended);
    req.on('error', () => {});
  }

  _close(why, metadata) {
    if (this.closed) return;
    this.closed = true;
    const started = this._started;
    this._started = null;
    if (started) started.reject(err(why));
    live.delete(this.secret);
    clearTimeout(this._timer);
    if (this.input) this.input.stop();
    if (this.req) this.req.destroy();
    this.req = null;
    this.emit('closed', why, metadata);
  }

  stop() {
    if (!this.closed && this.server.current && P.isPhoneOs(this.server.current.os)) this._send({ t: T.PHONE_MIRROR_WANT, on: false, key: this.secret });
    this._close('stopped');
  }

  // ---- input (phone.in, in the phone's screen pixels) ----

  _at(x, y, w, h) {
    const s = this.screen || this.size || { w, h };
    const sw = s.w || s.width || w;
    const sh = s.h || s.height || h;
    return [x * sw / Math.max(1, w), y * sh / Math.max(1, h), sw, sh];
  }

  touch(action, pointerId, x, y, w, h) {
    if (pointerId >= 0 && pointerId !== 0) return; // a second finger (pinch): Accessibility plays one
    this.mouse(action, x, y, w, h, 1, action === ACTION.UP ? 0 : 1);
  }

  mouse(action, x, y, w, h, actionButton, buttons) {
    if (action === ACTION.HOVER_MOVE || action === ACTION.HOVER_EXIT) return;
    const [px, py, sw, sh] = this._at(x, y, w, h);
    this.input.mouse(action, px, py, sw, sh, action === ACTION.MOVE ? 0 : 1, buttons);
  }

  scroll(x, y, w, h, hs, vs) {
    const [px, py, sw, sh] = this._at(x, y, w, h);
    this.input.scroll(px, py, sw, sh, hs, vs);
  }

  key(action, keycode, meta = 0) { this.input.key(action, keycode, meta); }
  tap(keycode, meta = 0) { this.input.tap(keycode, meta); }
  backOrScreenOn(action) { this.input.backOrScreenOn(action); }
  text() {} // typing goes key by key

  simple(type) {
    if (type === TYPE.RESET_VIDEO) this._send({ t: T.PHONE_MIRROR_WANT, on: true, key: this.secret, sync: true });
    else if (type === TYPE.EXPAND_NOTIFICATIONS) this.tap(KEYCODE_NOTIFICATION);
    else if (type === TYPE.EXPAND_SETTINGS) this.input.send({ t: T.PHONE_IN, a: 'qs' });
  }

  // What only scrcpy does: nothing here.
  setDisplayPower() {}
  resizeDisplay() {}
  startApp() {}
  setClipboard() {}

  // The stream's HTTPS request on the session's server (peer.js): true when it was one.
  static request(req, res, claim) {
    if (!String(req.url || '').startsWith(PATH)) return false;
    const s = live.get(String(req.headers[HEADER] || ''));
    if (req.method !== 'POST' || !s || s.closed || (s.owns && !s.owns())) {
      res.writeHead(403);
      res.end();
      return true;
    }
    const routeCurrent = claim?.(s);
    if (claim && !routeCurrent) {
      res.writeHead(403).end();
      return true;
    }
    res.writeHead(200, { 'content-type': 'application/octet-stream' });
    if (res.flushHeaders) res.flushHeaders();
    s._stream(req, res, routeCurrent);
    return true;
  }

  // phone.mirror.state from the phone: to the window it's for (the newest asked).
  static state(m, server) {
    const all = [...live.values()].filter((s) => !server || s.server === server);
    const s = m.key ? all.find((x) => x.secret === m.key) : all.at(-1);
    if (s && (!s.owns || (s.secret === m.key && s.owns()))) s.state(m);
  }

  // The session ended: every native screen with it.
  static closeAll(why = 'the connection closed') {
    for (const s of [...live.values()]) s._close(why);
  }
}

function screenSize(width, height) {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 2 || height < 2
      || width >= 16384 || height >= 16384 || width > 8 * height || height > 8 * width) return null;
  return { width, height };
}

function err(messageKey, messageVars) {
  return Object.assign(new Error(messageKey), { messageKey, messageVars });
}

module.exports = { NativeScreen, PATH, HEADER, live, screenSize };
