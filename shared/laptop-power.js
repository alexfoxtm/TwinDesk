// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Low laptop battery on an already connected phone (docs/capabilities.md, docs/protocol.md): no new
// packet. A Mac with an internal battery adds `laptopPowerV: 1` to its ordinary numeric ping. A phone
// that opts in answers that ping's pong with `laptopWatch {v, on, epoch}`. While that watch is live the
// Mac may add one `laptopPower` sample to a ping that was due anyway. The decision and the
// notification are the phone's (shared/devlocal.js supplies the strict sample).
//
// One watch belongs to one socket: a resume, a promotion, a replacement, Stop or a close drops it and
// the phone negotiates again. A pong only counts when its ts matches the ping this socket last sent.
// Nothing here waits: a ping is never delayed.
'use strict';

const P = require('./protocol.js');

const V = 1;
const SAMPLE_MAX_AGE_MS = 75000; // a sample older than this is not attached (clock skew can suppress it)
const EPOCH_MAX = 64;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const isInt = (v, lo, hi) => Number.isSafeInteger(v) && v >= lo && v <= hi;

function epochOf(m) {
  return typeof m.epoch === 'string' && m.epoch.length <= EPOCH_MAX && UUID.test(m.epoch) ? m.epoch : null;
}

// A watch we may keep: true, a known version and a canonical UUID epoch (echoed literally).
function readWatch(m) {
  if (!isObj(m) || m.v !== V || m.on !== true) return null;
  const epoch = epochOf(m);
  return epoch ? { epoch } : null;
}

// An explicit withdrawal. A missing field withdraws too (see LaptopPower.pong).
function watchOff(m) {
  return isObj(m) && m.v === V && m.on === false;
}

// A sample the phone could act on: strict JSON types, a consistent power state and a current time.
// Strings, booleans standing in for numbers, fractions, overflow, contradictions, future and stale
// readings are all refused.
function readSample(m, now = Date.now()) {
  if (!isObj(m) || m.v !== V) return null;
  const epoch = epochOf(m);
  if (!epoch) return null;
  if (!isInt(m.seq, 1, Number.MAX_SAFE_INTEGER)) return null;
  if (!isInt(m.atMs, 1, Number.MAX_SAFE_INTEGER)) return null;
  if (!isInt(m.level, 0, 100)) return null;
  if (m.source !== 'battery' && m.source !== 'ac') return null;
  if (typeof m.charging !== 'boolean' || typeof m.discharging !== 'boolean') return null;
  if (m.source === 'battery' && (m.charging !== false || m.discharging !== true)) return null;
  if (m.source === 'ac' && m.discharging !== false) return null;
  if (m.atMs > now) return null;
  if (now - m.atMs > SAMPLE_MAX_AGE_MS) return null;
  return { epoch, seq: m.seq, atMs: m.atMs, level: m.level, source: m.source, charging: m.charging, discharging: m.discharging };
}

class LaptopPower {
  // local: DevLocal (shared/devlocal.js): powerSupported(), batterySnapshot(), watchPower(owner, on).
  constructor({ local, now = () => Date.now() } = {}) {
    this.local = local || null;
    this._now = now;
    this._routes = new WeakMap(); // socket -> {watch, pingTs, seq, sampleAt}
  }

  _route(ws) {
    let r = this._routes.get(ws);
    if (!r) { r = { watch: null, pingTs: null, seq: 0, sampleAt: 0 }; this._routes.set(ws, r); }
    return r;
  }

  // A phone's current primary socket of an authenticated, unreleased session.
  _live(ctx, ws) {
    if (!this.local || !ctx || !ws) return false;
    if (!ctx.authed || ctx.released || ws !== ctx.ws) return false;
    if ((ws.readyState ?? 1) !== (ws.OPEN ?? 1)) return false;
    return P.isPhoneOs(ctx.os);
  }

  // An outgoing numeric ping: advertise support once a battery is known, and attach one new sample
  // per watch. Synchronous, so the heartbeat is never delayed.
  ping(ctx, ws, msg) {
    if (!msg || msg.t !== P.T.PING || typeof msg.ts !== 'number') return msg;
    const r = this._route(ws);
    r.pingTs = msg.ts;
    r.advertised = this._live(ctx, ws) && this.local.powerSupported();
    if (!r.advertised) return msg;
    const out = { ...msg, laptopPowerV: V };
    const w = r.watch;
    if (!w) return out;
    const sample = this.local.batterySnapshot();
    if (!sample) return out;
    const now = this._now();
    // A read that started before this watch, an already attached sample, and a stale or future one
    // are all refused. The sample keeps its own acquisition time: it is never restamped.
    if (sample.startedAt < w.since || sample.atMs <= r.sampleAt) return out;
    if (sample.atMs > now || now - sample.atMs > SAMPLE_MAX_AGE_MS) return out;
    const seq = r.seq + 1;
    if (!Number.isSafeInteger(seq)) return out;
    r.seq = seq;
    r.sampleAt = sample.atMs;
    out.laptopPower = {
      v: V, epoch: w.epoch, seq, atMs: sample.atMs, level: sample.level,
      source: sample.source, charging: sample.charging, discharging: sample.discharging,
    };
    return out;
  }

  // The pong to our last ping: grant or renew a watch, or withdraw it. A pong for another ping, a
  // malformed grant or a route that is no longer live changes nothing (a non-live route is dropped).
  pong(ctx, ws, msg) {
    if (!msg || msg.t !== P.T.PONG || typeof msg.ts !== 'number') return false;
    const r = this._route(ws);
    if (r.pingTs !== msg.ts) return false;
    r.pingTs = null;
    if (!this._live(ctx, ws)) { this.drop(ws); return true; }
    const m = msg.laptopWatch;
    const grant = readWatch(m);
    if (grant) {
      if (!r.advertised) return true; // it answered a ping that offered nothing
      if (!r.watch || r.watch.epoch !== grant.epoch) {
        r.watch = { epoch: grant.epoch, since: this._now() };
        r.seq = 0;
        r.sampleAt = 0;
        if (this.local.watchPower) this.local.watchPower(ws, true, r.watch.since);
      }
      return true;
    }
    if (m === undefined || watchOff(m)) this.drop(ws);
    return true;
  }

  // One socket's watch goes: a close, a resume, a promotion, Stop or a release.
  drop(ws) {
    if (!ws) return;
    const r = this._routes.get(ws);
    if (!r) return;
    if (r.watch && this.local && this.local.watchPower) this.local.watchPower(ws, false);
    r.watch = null;
    r.pingTs = null;
    r.advertised = false;
    r.seq = 0;
    r.sampleAt = 0;
  }

  dropCtx(ctx) {
    if (!ctx) return;
    this.drop(ctx.ws);
    this.drop(ctx.alt);
  }
}

module.exports = {
  LaptopPower, readWatch, watchOff, readSample,
  LAPTOP_POWER_V: V, SAMPLE_MAX_AGE_MS,
};
