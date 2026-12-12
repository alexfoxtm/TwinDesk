// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The other device's controls on Overview, and this computer's for it (Mac, PC and Linux; a phone
// or a computer, whichever the session is with):
//   dev.do    {do, on?, level?, mode?, id?, stream?}  ask the other side (ring, ringStop, lock, sleep,
//             bluetooth, dnd, volume; a phone also qs {id, on} and ringer {mode})
//   dev.state {can: {ring, lock, …}, ringing, bluetooth?, dnd?, volume?, battery?, charging?, qs?: {wifi, bluetooth, …,
//             detail: {id: text}, panel: {id: true}, volume, ringer}, top?: [package]}
// Sent at the start of every session and whenever something changed. A side that doesn't know them
// (an older TwinDesk) never answers: Overview then leaves the controls out.
// Looking (asks: 1 in our dev.state): this side's window shows the other side's controls only while
// it's on screen (watching()), and then asks (ask: true) at once and every POLL_MS. A side whose peer
// says asks reads its own volume, Bluetooth… (processes: PowerShell on Windows) only while asked
// within ASKED_MS, instead of every POLL_MS for the whole session. A peer without asks (an older
// TwinDesk or iOS): every POLL_MS as before.
// link: on(type | 'welcome' | 'closed', fn), send(msg), current? (the session's ctx: os),
// outbound?(ctx), onMoved?(fn) (Direct), meshSession?() (the live session behind a per-device Mesh link)
// local: DevLocal (shared/devlocal.js); adb() → {adb, serial} while a phone's wireless debugging is
// ready (what an app can't switch on the phone goes that way: shared/devadb.js), else null.
// Events: 'change'.
'use strict';

const { EventEmitter } = require('events');
const { connectionOf } = require('./asked-send.js');
const { viaAdb } = require('./devadb.js');
const AppInfo = require('./appinfo.js');

const T = { DO: 'dev.do', STATE: 'dev.state' };
const DOS = ['ring', 'ringStop', 'lock', 'sleep', 'bluetooth', 'dnd', 'volume', 'qs', 'ringer', 'mediaHere'];
const QS = ['wifi', 'bluetooth', 'data', 'hotspot', 'torch', 'dnd', 'rotate', 'saver'];
const POLL_MS = 60000;
const ASKED_MS = 150000; // a peer that asks: our state stays fresh this long after its last ask
const str = (v, n) => (typeof v === 'string' ? v.slice(0, n) : '');
const bool = (v) => (typeof v === 'boolean' ? v : undefined);
const level = (v) => (Number.isFinite(Number(v)) ? Math.max(0, Math.min(1, Number(v))) : undefined);

// What the other side said, kept to known fields and sizes.
function clean(m) {
  const can = {};
  for (const k of DOS) if (m.can && m.can[k] === true) can[k] = true;
  const out = { can, ringing: m.ringing === true, bluetooth: bool(m.bluetooth), dnd: bool(m.dnd), volume: level(m.volume) };
  if (m.qs && typeof m.qs === 'object') {
    const q = { detail: {}, panel: {} };
    for (const k of QS) {
      if (typeof m.qs[k] !== 'boolean') continue;
      q[k] = m.qs[k];
      if (m.qs.detail && typeof m.qs.detail[k] === 'string') q.detail[k] = str(m.qs.detail[k], 40);
      if (m.qs.panel && m.qs.panel[k] === true) q.panel[k] = true;
    }
    q.volume = level(m.qs.volume);
    q.ringer = ['ring', 'vibrate', 'silent'].includes(m.qs.ringer) ? m.qs.ringer : undefined;
    out.qs = q;
  }
  if (m.info && typeof m.info === 'object') { // a phone's storage, network and signal (Overview's card)
    const i = m.info;
    const n = (v) => (Number.isFinite(Number(v)) && Number(v) >= 0 ? Math.round(Number(v)) : undefined);
    out.info = { storageUsed: n(i.storageUsed), storageTotal: n(i.storageTotal), wifi: str(i.wifi, 64), cell: str(i.cell, 64), signal: str(i.signal, 20) };
  }
  out.app = AppInfo.clean(m.app); // which TwinDesk it runs (null: older than 2.5)
  if (m.asks === 1) out.asks = 1; // it asks while it looks (see Looking above)
  // A laptop's battery (a computer's dev.state; phones send theirs in phone.info).
  if (Number.isInteger(m.battery) && m.battery >= 0 && m.battery <= 100) { out.battery = m.battery; out.charging = m.charging === true; }
  if (Array.isArray(m.top)) out.top = m.top.filter((x) => typeof x === 'string').slice(0, 12).map((x) => x.slice(0, 200));
  return out;
}

class DevCtl extends EventEmitter {
  // version: this app's (sent as dev.state's app, checked against the other side's: 'outdated').
  // peerName(): the other side's name for that message (else link.current.name).
  // watching(): this side's window is on screen (so it asks the other side); null: never asks.
  // sharedLocal: one DevLocal for every device's DevCtl (devctl-mesh.js): a device going stops only a
  // ring it started, and DevCtlSet hears the ring stopping by itself.
  constructor({ link, local, adb, version = '', peerName = null, watching = null, sharedLocal = false }) {
    super();
    Object.assign(this, { link, local, adb: adb || (() => null), version, peerName, watching, sharedLocal });
    this.rang = false; // this device started a ring here
    this.told = new Set(); // device|version already told about this run
    this._reset(null);
    link.on('welcome', () => {
      if (this.stopped) return;
      // One shared DevLocal (Mesh): only this device's ring stops here, never another phone's watch.
      if (this.rang) { if (this.sharedLocal) this._stopRing(); else this.local.stop(); }
      this.rang = false;
      this._reset(this._route());
      this._sendState(true);
      this.emit('change');
    });
    link.on('closed', (ctx) => {
      if (this.stopped) return;
      // Direct can finish closing the displaced client after its replacement welcomed.
      if (ctx && ctx.ws && !('conn' in ctx) && link.current && ctx !== link.current) return;
      this._reset(null);
      // The departing route's lease is retired by the server; a shared sampler must keep the others.
      if (this.sharedLocal) { if (this.rang) this._stopRing(); }
      else this.local.stop();
      this.rang = false;
      this.emit('change');
    });
    link.onMoved?.(() => {
      const owner = this._owner();
      if (!owner?.pendingReply || owner.waiting) return;
      const { ask } = owner.pendingReply;
      owner.pendingReply = null;
      this._sendState(true, ask && this._looking());
    });
    link.on(T.STATE, (m, ctx, ws) => {
      if (!this._accepts(ctx, ws)) return;
      const owner = this._owner();
      const first = !this.remote;
      if (m && m.ask === true) this.askedAt = Date.now();
      this.remote = clean(m || {});
      this.emit('change');
      if (!owner || owner !== this._owner()) return;
      // The other side's first word in a session: ours again, so the two always have each other's
      // (one sent before the other side listened is otherwise never sent again: only changes are).
      // A window already open asks in that same reply. Without it, a peer that reads sensors only
      // while asked idles them until the next minute poll.
      if (first || (m && m.ask === true)) this._sendState(true, first && this._looking()); // asked: it hasn't got ours
      if (first) this._checkApp();
    });
    link.on(T.DO, (m, ctx, ws) => {
      if (this._accepts(ctx, ws)) this._asked(m || {});
    });
    if (local && !sharedLocal) local.onStop = () => this._sendState(true); // ringing stopped by itself
    this.timer = setInterval(() => {
      const owner = this._owner();
      if (!owner || owner.waiting) return;
      // A state poll reads the battery anyway, so the low laptop battery watch fills its gaps
      // here only when this tick will not poll (shared/devlocal.js): never two commands a tick.
      if (this.polls) this._sendState(false);
      else if (this.local && this.local.powerTick) {
        const cur = this.link.current;
        this.local.powerTick(!!(cur && (cur.os === 'android' || cur.os === 'ios')));
      }
      if (this._looking()) this._ask();
    }, POLL_MS);
  }

  _reset(session) {
    this.session = session;
    this.remote = null;
    this.mine = null;
    this.askedAt = -Infinity;
  }

  // Both Mesh adapters expose fresh views. Bind work to the underlying session
  // and its send socket, even when the view has no socket fields.
  _route() {
    const c = this.link.current;
    if (this.link.meshSession) {
      const peer = this.link.meshSession();
      if (!peer?.connected || peer.id !== c?.deviceId) return null;
      const socket = require('./hub-route.js').outboundOf(peer);
      return { peer, socket, epoch: peer.outboundEpoch };
    }
    if (c === null || c?.released || c?.detached || c?.authed === false) return null;
    // Legacy links supply only metadata and signal each replacement with welcome.
    if (!c || !('ws' in c || 'conn' in c)) return { peer: c?.deviceId };
    // Server still delivers on alt while the primary is CLOSING, but socketFor
    // cannot send until the close handler promotes that exact fallback.
    const waiting = c.ws?.readyState === 2 && !!c.alt;
    const socket = connectionOf(c, waiting ? c.alt : this.link.outbound?.(c))?.conn;
    return { peer: c, socket: socket && !socket.detached ? socket : null, waiting };
  }

  _accepts(ctx, ws) {
    const owner = this._owner();
    if (!owner) return false;
    if (this.link.meshSession) {
      // A scoped bus can deliver just the message. Route.deliver stamps
      // the actual ingress, including null when the source failed validation.
      if (ctx === undefined && ws === undefined) return true;
      if (ctx?.deviceId !== owner.peer.id || ctx.released || ctx.authed === false) return false;
      const socket = 'ingress' in ctx ? ctx.ingress : ctx.conn;
      if (ws !== undefined && ws !== socket) return false;
      return !!socket && require('./hub-route.js').ingressOf(owner.peer, socket) === socket;
    }
    if (owner.socket === undefined) return ctx === undefined && ws === undefined;
    return ctx === owner.peer && !!ws && !ws.detached && !!connectionOf(ctx, ws);
  }

  // A resume can change sockets without a new welcome. Keep peer capabilities, but
  // retire the old socket's cached report, demand and outstanding work.
  _owner() {
    if (!this.session) return null;
    const route = this._route();
    if (!route || route.peer !== this.session.peer) {
      this._reset(null);
      return null;
    }
    // Only promotion continues the fallback's work. A new primary can also
    // select alt for non-input traffic when Bluetooth input is enabled.
    const sameSocket = this.session.socket === route.socket;
    if (sameSocket && this.session.waiting && !route.waiting && route.socket && route.peer.ws === route.socket) {
      this.session.waiting = false;
    } else if (!sameSocket || this.session.epoch !== route.epoch || this.session.waiting !== route.waiting) {
      this.session = route;
      this.mine = null;
      this.askedAt = -Infinity;
    }
    // A closing primary can be replaced by a live fallback without another welcome.
    return route.socket === null ? null : this.session;
  }

  // Our own state is read every POLL_MS only while someone may be looking at it.
  get polls() {
    return !(this.remote && this.remote.asks) || Date.now() - this.askedAt < ASKED_MS;
  }

  _looking() {
    return !!(this.watching && this.watching() && this.session && this.remote && this.remote.asks);
  }

  // Ask the other side for a fresh state: ours again (as last sent, nothing read) with ask.
  _ask() {
    const owner = this._owner();
    if (!owner || owner.waiting) return;
    if (!this.mine) return this._sendState(true, true);
    this.link.send({ ...JSON.parse(this.mine), ask: true });
  }

  // The main window came on screen (main.js): a fresh state now rather than at the next minute.
  look() {
    if (this._looking()) this._ask();
  }

  // Overview's buttons: to the other side. A guess is shown at once; its dev.state corrects it.
  async do(cmd) {
    const c = cmd || {};
    const owner = this._owner();
    if (!DOS.includes(c.do) || !owner || owner.waiting) return;
    const msg = { t: T.DO, do: c.do };
    if (typeof c.on === 'boolean') msg.on = c.on;
    if (c.level != null) msg.level = level(c.level);
    if (typeof c.id === 'string') msg.id = str(c.id, 20);
    if (typeof c.mode === 'string') msg.mode = str(c.mode, 10);
    if (typeof c.stream === 'string') msg.stream = str(c.stream, 10);
    // A phone: what only opens a panel there (or Lock without its Accessibility) over ADB, when ready.
    const r0 = this.remote;
    const a = this.adb();
    const adbFirst = a && ((msg.do === 'qs' && r0 && r0.qs && r0.qs.panel[msg.id]) || (msg.do === 'lock' && !(r0 && r0.can.lock)));
    const handled = adbFirst && await viaAdb(a.adb, a.serial, msg);
    if (owner !== this._owner()) return;
    if (!handled) this.link.send(msg);
    else if (msg.do === 'qs' && r0 && r0.qs) r0.qs.panel[msg.id] = false; // it switched: show it at once
    const r = this.remote;
    if (!r) return;
    if (c.do === 'ring') r.ringing = true;
    else if (c.do === 'ringStop') r.ringing = false;
    else if (c.do === 'qs' && r.qs && msg.id in r.qs && !r.qs.panel[msg.id]) r.qs[msg.id] = !!msg.on;
    else if (c.do === 'ringer' && r.qs) r.qs.ringer = msg.mode;
    else if (c.do === 'volume') { if (r.qs && msg.stream === 'media') r.qs.volume = msg.level; else r.volume = msg.level; }
    else if (c.do === 'bluetooth' || c.do === 'dnd') r[c.do] = msg.on;
    this.emit('change');
  }

  _name(m) {
    try {
      const n = this.peerName && this.peerName(m);
      if (n) return String(n);
    } catch (_) { /* fall back */ }
    const cur = this.link.current;
    return (cur && cur.name) || '';
  }

  async _asked(m) {
    const owner = this._owner();
    if (!owner || !this.local || !DOS.includes(m.do)) return;
    if (m.do === 'ring') this.local.ringFrom = this._name(m);
    if (m.do === 'ring' || m.do === 'ringStop') this.rang = m.do === 'ring';
    try {
      await this.local.do(m);
    } catch (e) {
      console.log('[devctl] ' + m.do + ': ' + e.message);
    }
    setTimeout(() => {
      if (owner === this._owner()) this._sendState(true);
    }, m.do === 'bluetooth' ? 1500 : 300); // the radio takes a moment
  }

  // force: send even when nothing changed. ask: the copy we send says ask; this.mine stays the
  // state alone, which dedupe and _ask() read.
  async _sendState(force, ask = false) {
    const owner = this._owner();
    if (!this.local || !owner) return;
    if (owner.waiting) {
      // Keep only the request. Read fresh after promotion, never on a replacement.
      owner.pendingReply = { ask: ask || owner.pendingReply?.ask === true };
      return;
    }
    const st = await this.local.state();
    if (owner !== this._owner()) return;
    const msg = { t: T.STATE, can: this.local.can(), ...st, ...(this.version ? { app: { v: this.version, f: AppInfo.mine() } } : {}), ...(this.watching ? { asks: 1 } : {}) };
    const k = JSON.stringify(msg);
    if (!force && k === this.mine) return;
    this.mine = k;
    this.link.send(ask ? { ...msg, ask: true } : msg);
  }

  // The other side's TwinDesk against this one ({version, older, newer, missing}), null until it says.
  get app() {
    if (!this.remote || !this.version) return null;
    const cur = this.link.current;
    return AppInfo.check(this.version, this.remote.app, { phone: !!(cur && (cur.os === 'android' || cur.os === 'ios')) });
  }

  // Once a session (and once per device and version while the app runs): 'outdated' {name, version,
  // missing, phone} when the other side is older than this one.
  _checkApp() {
    const a = this.app;
    if (!a || !a.older) return;
    const cur = this.link.current || {};
    const k = (cur.deviceId || cur.name || '') + '|' + a.version;
    if (this.told.has(k)) return;
    this.told.add(k);
    this.emit('outdated', { name: (this.peerName && this.peerName()) || cur.name || '', version: a.version, missing: a.missing, phone: cur.os === 'android' || cur.os === 'ios' });
  }

  // For the state: the other side's (null until it says), with app: the version check.
  get view() {
    return this.remote ? { ...this.remote, appCheck: this.app } : null;
  }

  // Stop the ring this device may have started, without touching the shared sampler's watches.
  _stopRing() {
    if (this.local && this.local.stopRing) this.local.stopRing();
  }

  stop() {
    this.stopped = true;
    clearInterval(this.timer);
    this._reset(null);
    // A shared DevLocal outlives this device: DevCtlSet stops it once at shutdown.
    if (this.local) { if (this.sharedLocal) this._stopRing(); else this.local.stop(); }
  }
}

module.exports = { DevCtl, T };
