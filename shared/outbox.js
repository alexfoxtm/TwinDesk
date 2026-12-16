// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Files waiting to go (Files › Send files), for the senders (mac/filesend.js, windows|linux/filedrop.js):
//   · sent while nothing is connected: they go when that device connects again;
//   · paused (Pause on a batch on its way): the files that hadn't arrived wait for Resume;
//   · cut off (the connection dropped mid-batch): the files that hadn't arrived go again on reconnect.
// Only paths are kept (no copies); a file that's gone by then is skipped. An entry that waited longer
// than Files › Keep files to send (settings.files.outboxHours, 0 = off) is dropped.
//
// Light: no timers, nothing polls. It's looked at when a device connects, when something is added,
// and when the Files page asks for its view. Kept in a small JSON file, so it outlives a restart.
//
// A continued batch (paused or cut off) is sent with cont: the first batch's id, and a receiver
// that knows it puts the rest into the same folders instead of "Photos 2" (mac/drop.js,
// windows|linux/filerecv.js). Older receivers ignore it.
'use strict';
const AtomicFile = require('./atomicfile.js');

const fs = require('fs');
const crypto = require('crypto');
const { EventEmitter } = require('events');

const MAX_ENTRIES = 50;
const MAX_FILES = 10000;
const DEFAULT_HOURS = 24;
const HOURS = [0, 1, 24, 168]; // the choices on the Files page
const PAUSED_MS = 7 * 86400000;

class Outbox extends EventEmitter {
  // file: where it's kept (null: memory only, the tests). hours(): settings.files.outboxHours.
  // send(entry): hands an entry to the sender while connected → true when it went.
  // peer(): {id, name, pair?} of the device connected now, or null (pair: its pairing lifetime id, a
  // saved value that survives a token grant, so an entry never goes to another pairing that takes the
  // same device id). paired(): {id, name} of the device this one is paired with, for before any has
  // connected since (just updated): files then wait for it. pairOf(id): that device's saved pairing
  // lifetime id, or '' when it is not paired (or two saved directions disagree); absent: no pairing
  // identity here.
  constructor({ file = null, hours = () => DEFAULT_HOURS, send, peer, paired = () => null, pairOf = null, pairKnown = null, now = Date.now } = {}) {
    super();
    Object.assign(this, { file, hours, sendFn: send, peer, paired, pairOf, pairKnown, now });
    this.entries = [];
    this.last = null; // the last device connected {id, name}: where files sent while offline go
    this._resuming = new Set(); // ids whose explicit resume is being sent (no second copy on reentry)
    this._load();
  }

  get keepMs() {
    const h = Number(this.hours());
    return (Number.isFinite(h) && h >= 0 ? h : DEFAULT_HOURS) * 3600 * 1000;
  }

  _load() {
    if (!this.file) return;
    try {
      const j = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      if (Array.isArray(j.entries)) this.entries = j.entries.filter((e) => e && typeof e.id === 'string' && (Array.isArray(e.paths) || Array.isArray(e.list))).slice(0, MAX_ENTRIES);
      if (j.last && typeof j.last.id === 'string') this.last = { id: j.last.id, name: String(j.last.name || ''), ...(typeof j.last.pair === 'string' && j.last.pair ? { pair: j.last.pair } : {}) };
    } catch (_) { /* none yet */ }
    this._prune();
  }

  _save() {
    if (!this.file) return;
    try {
      if (!this.entries.length && !this.last) return fs.rmSync(this.file, { force: true });
      AtomicFile.write(this.file, JSON.stringify({ entries: this.entries, last: this.last }));
    } catch (e) { console.error('[outbox] ' + e.message); }
  }

  _prune() {
    const keep = this.keepMs;
    const before = this.entries.length;
    // Paused ones wait for the user (even with Keep files to send off), but not forever either.
    this.entries = this.entries.filter((e) => this.now() - e.at < (e.state === 'paused' ? Math.max(keep, PAUSED_MS) : keep));
    return before !== this.entries.length;
  }

  _changed() {
    this._save();
    this.emit('change');
  }

  // A device connected (or the sender is ready again): remember it, send what waits for it.
  connected() {
    const p = this.peer();
    if (p && p.id) {
      const known = this.last && this.last.id === p.id && this.last.name === p.name && (this.last.pair || '') === (p.pair || '');
      this.last = { id: p.id, name: String(p.name || ''), ...(p.pair ? { pair: p.pair } : {}) };
      if (!known) this._save();
    }
    this.flush();
  }

  // Off-line (or right now while connected: then it simply goes). paths: what Send files got.
  // Returns 'sent' | 'queued' | null (nothing to keep: off, or no device ever connected).
  // chosen: a device chosen explicitly (Multi-device), which must be the one queued for, never `last`.
  add(paths, chosen = null) {
    const p = this.peer();
    if (p && p.id && this.sendFn({ paths })) return 'sent';
    const from = chosen || ((p && p.id) ? p : this.last || this._paired());
    if (!from || this.keepMs <= 0) return null;
    // A tagged last whose lifetime no saved record can open any more is not promised a delivery.
    // Only a NEW send: an existing entry is never moved.
    if (!chosen && this.last && from === this.last && from.pair && typeof this.pairKnown === 'function' && !this.pairKnown(from.id, from.pair)) {
      this.last = null;
      this._changed();
      return null;
    }
    const to = this._proven(from);
    // Nothing can prove that old last device any more: it stops being where away files wait, rather
    // than the page promising a delivery that will never happen.
    if (!to && this.last && from.id === this.last.id) { this.last = null; this._changed(); }
    if (!to) return null;
    const list = paths.filter((x) => typeof x === 'string').slice(0, MAX_FILES);
    if (!list.length) return null;
    this._push({ id: crypto.randomUUID(), state: 'waiting', paths: list, name: nameOf(list), peer: to.id, peerName: to.name, ...(to.pair ? { pair: to.pair } : {}), at: this.now() });
    return 'queued';
  }

  // A batch that didn't finish: list [{path, rel, size}] of the files that didn't arrive.
  // why: 'paused' (waits for Resume) or 'cut' (goes again on reconnect). cont: the first batch's id.
  keep(list, { why, cont, name, peer }) {
    const files = list.filter((f) => f && typeof f.path === 'string' && typeof f.rel === 'string').slice(0, MAX_FILES);
    const to = this._proven(peer || this.peer() || this.last || this._paired());
    if (!files.length || !to || !to.id) return null;
    if (why !== 'paused' && this.keepMs <= 0) return null;
    const e = { id: crypto.randomUUID(), state: why === 'paused' ? 'paused' : 'waiting', list: files, name: name || nameOf(files.map((f) => f.path)), cont, peer: to.id, peerName: to.name || '', ...(to.pair ? { pair: to.pair } : {}), at: this.now() };
    this._push(e);
    return e.id;
  }

  _paired() {
    const p = this.paired && this.paired();
    return p && typeof p.id === 'string' && p.id ? { id: p.id, name: String(p.name || ''), ...(p.pair ? { pair: p.pair } : {}) } : null;
  }

  // A destination saved before pairing was recorded (an upgraded `last`, or a session with no
  // pairing value) is proven by the pairing store's saved lifetime id. No store here (Mesh), or
  // one that still has no pairing identity, keeps the old rule; a store that says it is gone (or
  // has two directions that disagree) proves nothing, and the send is not promised.
  _proven(to) {
    if (!to || !to.id || to.pair) return to;
    if (typeof this.pairOf !== 'function') return to;
    const pair = this.pairOf(to.id);
    return typeof pair === 'string' && pair ? { ...to, pair } : null;
  }

  // An entry is for one device and one pairing lifetime: an id alone is no proof, since a new
  // pairing (or a restored install) can take the same id in the session slot. An entry saved
  // before the pairing was recorded keeps the old by-id rule only where the session has no
  // pairing identity to tell it apart.
  _for(e, p) {
    if (!p || !p.id || !e.peer || e.peer !== p.id) return false;
    if (!e.pair) return !p.pair;
    return e.pair === p.pair;
  }

  _push(e) {
    this.entries.push(e);
    while (this.entries.length > MAX_ENTRIES) this.entries.shift();
    this._changed();
  }

  resume(id) {
    // An entry past its expiry is dropped first, here too: a resume never sends what the view
    // would have pruned (at the deadline it is already too old).
    if (this._prune()) this._changed();
    const e = this.entries.find((x) => x.id === id);
    if (!e || e.state !== 'paused') return false;
    // Keep files to send off: nothing can be kept, so a resumed entry can only go now, explicitly.
    // Otherwise it is left paused, its expiry untouched, for the user to try again or remove.
    if (this.keepMs <= 0) return this._resumeNow(e);
    // Another lifetime of the SAME device id holds it right now: it is not this entry's, so Resume
    // reports no success and leaves it paused, visibly waiting, for the connection it belongs to.
    // Another device connected changes nothing: the entry becomes waiting for its own, as on main.
    const now = this.peer();
    if (now && now.id && now.id === e.peer && !this._for(e, now)) return false;
    e.state = 'waiting';
    e.at = this.now(); // its wait starts again
    this._changed();
    this.flush();
    return true;
  }

  // A resumed entry with no retention: one explicit delivery to the device connected now, if it is
  // the one this entry is for. The same files that still exist are sent; it is removed only when the
  // sender accepted it, so a refusal or a missing device loses nothing and never sends on its own.
  _resumeNow(e) {
    if (this._resuming.has(e.id)) return false; // reentrant: the attempt already running decides
    const p = this.peer();
    if (!this._for(e, p)) return false;
    const entry = e.list ? { ...e, list: e.list.filter((f) => exists(f.path)) } : { ...e, paths: e.paths.filter(exists) };
    if (!(entry.list || entry.paths).length) return false;
    this._resuming.add(e.id);
    let ok = false;
    try { ok = !!this.sendFn(entry); } finally { this._resuming.delete(e.id); }
    if (!ok) return false;
    this.entries = this.entries.filter((x) => x !== e);
    this._changed();
    return true;
  }

  remove(id) {
    const n = this.entries.length;
    this.entries = this.entries.filter((x) => x.id !== id);
    if (n !== this.entries.length) this._changed();
  }

  // Entries saved before they carried a pairing lifetime (168): stamp each with the lifetime the
  // store proves for its device now, once, and only when exactly one record exists for it
  // (lifetimeOf returns '' when there is none, or two directions disagree). No record: it stays
  // unsent, as it was: nothing is promised to a device that cannot be told apart.
  stampSaved(lifetimeOf) {
    if (typeof lifetimeOf !== 'function') return;
    let changed = false;
    for (const e of this.entries) {
      if (e.pair || typeof e.peer !== 'string' || !e.peer) continue;
      const pair = lifetimeOf(e.peer);
      if (typeof pair !== 'string' || !pair) continue;
      e.pair = pair;
      changed = true;
    }
    if (changed) this._changed();
  }

  // The device was forgotten: nothing it queued may go to it, or to a later device that takes its
  // id, and it is no longer where files sent while away wait. Its entries' paths leave the file.
  // pair: the lifetime of the direction forgotten; another direction's entries under the same id
  // have another lifetime and stay. No pair (an old entry), or none given: all of that id go.
  forgetDevice(id, pair = '') {
    if (typeof id !== 'string' || !id) return;
    const n = this.entries.length;
    this.entries = this.entries.filter((e) => e.peer !== id || (!!pair && !!e.pair && e.pair !== pair));
    const hadLast = !!(this.last && this.last.id === id);
    if (hadLast) this.last = null;
    if (n !== this.entries.length || hadLast) this._changed();
  }

  // Everything waiting for the device connected now goes, oldest first.
  flush() {
    const pruned = this._prune();
    const p = this.peer();
    if (!p || !p.id) { if (pruned) this._changed(); return; }
    let changed = pruned;
    for (const e of [...this.entries]) {
      if (e.state !== 'waiting' || !this._for(e, p)) continue;
      const entry = e.list ? { ...e, list: e.list.filter((f) => exists(f.path)) } : { ...e, paths: e.paths.filter(exists) };
      if (!(entry.list || entry.paths).length) { this.entries = this.entries.filter((x) => x !== e); changed = true; continue; }
      if (!this.sendFn(entry)) break; // the sender can't now: next time
      this.entries = this.entries.filter((x) => x !== e);
      changed = true;
    }
    if (changed) this._changed();
  }

  // For the Files page: [{id, state, name, files, peerName, at}].
  get view() {
    if (this._prune()) this._changed();
    return this.entries.map((e) => ({ id: e.id, state: e.state, name: e.name, files: (e.list || e.paths).length, peerName: e.peerName, at: e.at }));
  }
}

function exists(p) {
  try { fs.accessSync(p); return true; } catch (_) { return false; }
}

function nameOf(paths) {
  if (paths.length !== 1) return '';
  const s = String(paths[0]);
  return s.slice(Math.max(s.lastIndexOf('/'), s.lastIndexOf('\\')) + 1);
}

module.exports = { Outbox, HOURS, DEFAULT_HOURS };
