// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The session through Bluetooth LE, for two devices that aren't on one network (P.BLE). The native
// helper does the radio; this joins it to the session as a plain byte pipe, so TLS, the pinned
// certificate, the token and every message work exactly as over the network:
//   BleHost  — we host (Mac, a PC that hosts): advertise, and give each guest that opens a pipe a
//              TCP connection to our server on 127.0.0.1. Its local port marks the session as
//              Bluetooth (server.blePorts), so it gets the longer timeout and no USB relay.
'use strict';

const net = require('net');
const { EventEmitter } = require('events');
const P = require('./protocol.js');
const { advertiseBleLan } = require('./blelan.js');

const HIGH_WATER = 64 * 1024; // bytes handed to the helper and not sent yet: stop reading the socket
const LOW_WATER = 16 * 1024;
const FOUND_STALE_MS = 15000; // a host not seen in a scan for this long is gone

const str = (v, n = 100) => (typeof v === 'string' ? v.slice(0, n) : '');

const livePipes = new Set(); // every live Pipe, for backlog()

// Bytes handed to the radio and not sent yet, on the busiest pipe: kvm holds cursor moves back
// while it's high, so they don't queue up behind each other (the cursor would lag seconds).
function backlog() {
  let n = 0;
  for (const p of livePipes) if (p.inflight > n) n = p.inflight;
  return n;
}

// One pipe: a TCP socket on one side, the helper on the other, with flow control both ways.
class Pipe {
  constructor(helper, dev, sock) {
    this.helper = helper;
    this.dev = dev;
    this.sock = sock;
    this.inflight = 0;
    livePipes.add(this);
    sock.on('close', () => livePipes.delete(this));
    sock.setNoDelay(true);
    sock.on('data', (buf) => {
      helper.send('bleSend', { dev, data: buf.toString('base64') });
      this.inflight += buf.length;
      if (this.inflight > HIGH_WATER) sock.pause();
    });
  }

  sent(bytes) {
    this.inflight = Math.max(0, this.inflight - bytes);
    if (this.inflight < LOW_WATER && this.sock.isPaused()) this.sock.resume();
  }

  data(b64) {
    const b = Buffer.from(b64, 'base64');
    if (!this.sock.destroyed) this.sock.write(b);
  }

  close() {
    this.sock.destroy();
  }
}

// Events: 'change' (guests nearby or the radio changed), 'state' (state).
class BleHost extends EventEmitter {
  // info() -> this device's beacon {id, name, os, port, fp}; server: ours (server.blePorts is set here);
  // accept({id, name, os}) -> false: that guest is turned away (Linux: Bluetooth with computers off).
  // hold() -> true while not enabled(): quiet, but the links that are up stay (the Mac helper's bleHold:
  // no advertising, a slow interval; an iPhone's link, which wakes TwinDesk there). Helpers without it: off.
  // holdAds() -> true: held, but still advertising (an iPhone in the session isn't linked yet: without
  // it, any other device's link kept this computer silent and the iPhone never found it).
  constructor({ helper, server, info, enabled = () => true, accept = () => true, hold = () => false, holdAds = () => false }) {
    super();
    Object.assign(this, { helper, server, info, enabled, accept, hold, holdAds });
    this.state = 'off';
    this.wanted = false; // advertising asked for (enabled(): blepolicy.js)
    this.guests = new Map(); // dev -> {id, name, os, at}
    this.refused = new Set(); // devs turned away (accept)
    this.pipes = new Map(); // dev -> Pipe
    server.blePorts = new Map(); // local port -> when bytes last came through it
    advertiseBleLan(server);
    helper.on('event', (name, m) => this._event(name, m));
    helper.on('ready', () => { this.applied = null; this.apply(); });
    this.apply();
  }

  // Start or stop advertising (enabled() changed, the name changed, the helper restarted).
  apply() {
    if (!this.helper.running) return;
    const on = !!this.enabled();
    const hold = !on && !!this.applied && !!this.hold(); // only from up: a stopped service has no links to keep
    const ads = hold && !!this.holdAds();
    const key = on ? JSON.stringify(this.info()) : hold ? (ads ? 'hold+ads' : 'hold') : '';
    if (on !== this.wanted) {
      this.wanted = on;
      this.emit('change');
    }
    if (key === this.applied) return;
    const wasHeld = this.applied === 'hold' || this.applied === 'hold+ads';
    this.applied = key;
    if (on) {
      clearTimeout(this.retry);
      this.helper.request('bleStart', { info: key }).then(() => { this.fails = 0; }, (e) => {
        console.log(`[ble] ${e.message}`);
        // BlueZ refusing one advertisement (busy controller, a registration still going away: "Failed to
        // register advertisement") isn't for good: start again in 10 s, 30 s, … up to 5 min. Not with the
        // radio off or missing (its own state change brings the next apply) or once stopped meanwhile.
        if (/stopped|Bluetooth is off|no Bluetooth/.test(e.message) || this.applied !== key) return;
        this.fails = (this.fails || 0) + 1;
        const wait = Math.min(300000, 10000 * 3 ** Math.min(4, this.fails - 1));
        this.retry = setTimeout(() => { if (this.applied === key) { this.applied = null; this.apply(); } }, wait);
        if (this.retry.unref) this.retry.unref();
      });
    }
    else if (hold) {
      this.helper.request('bleHold', { advertise: ads }).catch(() => {});
      // Into hold, the session is on Wi-Fi: links idle, guests kept. Only advertising changing within
      // it (the iPhone just linked) leaves a pipe it may be opening alone.
      if (!wasHeld) for (const dev of [...this.pipes.keys()]) this._closePipe(dev);
      this.emit('change');
    } else {
      this.helper.request('bleStop').catch(() => {});
      for (const dev of [...this.pipes.keys()]) this._closePipe(dev);
      this.guests.clear();
      this.emit('change');
    }
  }

  // For General: the radio's state while we advertise; 'idle' while Bluetooth isn't needed (blepolicy.js),
  // unless it can't work at all.
  get radio() {
    if (this.wanted) return this.state;
    return ['unsupported', 'denied', 'unauthorized'].includes(this.state) ? this.state : 'idle';
  }

  // Guests that are near (said hello on Bluetooth): [{id, name, os, address: 'ble:<dev>', ble: true}].
  list() {
    const out = [];
    for (const [dev, g] of this.guests) {
      out.push({ id: g.id, name: g.name, os: g.os, address: `ble:${dev}`, port: 0, fp: '', ble: true });
    }
    return out;
  }

  // Ask a guest (by device id) to connect, as discovery's invite does over the network.
  invite(deviceId) {
    for (const [dev, g] of this.guests) {
      if (g.id === deviceId) {
        this.helper.send('bleCtrl', { dev, msg: JSON.stringify({ op: 'invite' }) });
        return true;
      }
    }
    return false;
  }

  _event(name, m) {
    if (!name.startsWith('ble.')) return;
    const dev = str(m.dev, 64);
    switch (name) {
      case 'ble.state':
        if (str(m.state, 20) !== this.state) console.log(`[ble] advertising here: ${str(m.state, 20)}`); // on, off (Windows gave up: Aborted), unsupported
        this.state = str(m.state, 20);
        if (this.state !== 'on') {
          for (const d of [...this.pipes.keys()]) this._closePipe(d);
          this.guests.clear();
        }
        this.emit('state', this.state);
        return this.emit('change');
      case 'ble.guest': {
        const h = m.hello || {};
        if (typeof h.id !== 'string' || !h.id) return;
        const old = this.guests.get(dev);
        const g = { id: h.id.slice(0, 64), name: str(h.name, 64) || 'Device', os: Object.values(P.OS).includes(h.os) ? h.os : P.OS.ANDROID, at: Date.now() };
        if (!this.accept(g)) {
          if (!this.refused.has(dev)) console.log(`[ble] ${g.name} turned away: Bluetooth with ${P.isPhoneOs(g.os) ? 'phones' : 'computers'} is off`);
          this.refused.add(dev);
          this._closePipe(dev);
          if (this.guests.delete(dev)) this.emit('change');
          return;
        }
        this.refused.delete(dev);
        this.guests.set(dev, g);
        if (!old || old.id !== h.id) { console.log(`[ble] ${g.name} (${g.os}) linked over Bluetooth`); this.emit('change'); }
        return;
      }
      case 'ble.open':
        if (this.refused.has(dev)) return this.helper.send('bleCtrl', { dev, msg: JSON.stringify({ op: 'closed' }) });
        return this._open(dev);
      case 'ble.data': {
        const g = this.guests.get(dev);
        if (g) g.at = Date.now();
        const p = this.pipes.get(dev);
        if (p) {
          p.data(m.data);
          if (p.localPort) this.server.blePorts.set(p.localPort, Date.now()); // a big message takes a while: its bytes count as alive
        }
        return;
      }
      case 'ble.sent': {
        const p = this.pipes.get(dev);
        if (p) p.sent(Number(m.bytes) || 0);
        return;
      }
      case 'ble.close': return this._closePipe(dev);
      case 'ble.gone': {
        this._closePipe(dev);
        this.refused.delete(dev);
        const g = this.guests.get(dev);
        if (this.guests.delete(dev)) { console.log(`[ble] ${g.name}'s Bluetooth link went`); this.emit('change'); }
        return;
      }
    }
  }

  _open(dev) {
    this._closePipe(dev);
    const sock = net.connect({ host: '127.0.0.1', port: this.server.port });
    const p = new Pipe(this.helper, dev, sock);
    this.pipes.set(dev, p);
    sock.on('connect', () => {
      p.localPort = sock.localPort;
      this.server.blePorts.set(sock.localPort, Date.now());
      const g = this.guests.get(dev);
      console.log(`[ble] pipe open for ${g ? g.name : dev}`);
    });
    const done = () => {
      if (p.localPort) this.server.blePorts.delete(p.localPort);
      if (this.pipes.get(dev) !== p) return;
      this.pipes.delete(dev);
      this.helper.send('bleCtrl', { dev, msg: JSON.stringify({ op: 'closed' }) });
    };
    sock.on('close', done);
    sock.on('error', () => {});
  }

  _closePipe(dev) {
    const p = this.pipes.get(dev);
    if (!p) return;
    this.pipes.delete(dev);
    if (p.localPort) setTimeout(() => this.server.blePorts.delete(p.localPort), 1000);
    p.close();
  }
}

// The host side looking around (a Mac, whose guests can't be found otherwise until they connect):
// computers that advertise, shown in its list, and asked to connect (they open a pipe to us).
// Helper: bleLook {on}, bleInvite {dev, msg}; event ble.seen {dev, info}. Events: 'change'.
class BleLook extends EventEmitter {
  // self() -> {id, name, os}: who we are, for the invite.
  constructor({ helper, self }) {
    super();
    Object.assign(this, { helper, self });
    this.on_ = false;
    this.seen = new Map(); // id -> {dev, id, name, os, lastSeen}
    helper.on('event', (name, m) => {
      if (name !== 'ble.seen') return;
      let info;
      try { info = JSON.parse(m.info); } catch { return; }
      if (!info || typeof info.id !== 'string' || !info.id) return;
      const old = this.seen.get(info.id);
      const d = { dev: str(m.dev, 64), id: info.id.slice(0, 64), name: str(info.name, 64) || 'Computer', os: Object.values(P.OS).includes(info.os) ? info.os : P.OS.WIN, lastSeen: Date.now() };
      this.seen.set(d.id, d);
      if (!old || old.name !== d.name || old.dev !== d.dev) this.emit('change');
    });
    helper.on('ready', () => this.on_ && helper.request('bleLook', { on: true }).catch(() => {}));
    setInterval(() => {
      let changed = false;
      for (const [id, d] of this.seen) if (Date.now() - d.lastSeen > FOUND_STALE_MS) changed = this.seen.delete(id);
      if (changed) this.emit('change');
    }, 5000).unref();
  }

  look(on) {
    if (this.on_ === !!on) return;
    this.on_ = !!on;
    this.helper.request('bleLook', { on: this.on_ }).catch(() => {});
    if (!on && this.seen.size) {
      this.seen.clear();
      this.emit('change');
    }
  }

  list() {
    return [...this.seen.values()].map(({ id, name, os, dev }) => ({ id, name, os, address: `ble:${dev}`, port: 0, fp: '', ble: true }));
  }

  invite(id) {
    const d = this.seen.get(id);
    if (!d) return false;
    this.helper.request('bleInvite', { dev: d.dev, msg: JSON.stringify({ op: 'invite', ...this.self() }) }).catch(() => {});
    return true;
  }
}

module.exports = { BleHost, BleLook, backlog };
