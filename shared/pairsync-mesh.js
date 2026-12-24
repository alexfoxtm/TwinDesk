// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Two-way switches per pair in Multi-device (step 5 of docs/mesh-graph.md), on the bus instead of the facade.
// The wire and its meaning are pairsync.js's (an older app speaks the same): `pair.sync {feature, dir, on}`,
// `{key, value}` (a shared value) and `{all}` (the host's, when the session starts), directions from the
// sender's side.
//
// Every device's pair is kept (settings.pairSync[id]) and told by its own session; the settings hold the
// pair of the device the pages show (the selected one), which is where they're read and changed. The facade
// did that on its welcome and closed (a crossing): PairSync adopted the new device's pair into the settings
// and a pair.sync from a device that wasn't selected was only stashed. Here the hub says so ('selected'):
// the pair of the device the pages showed is kept, the next one's goes into the settings; a pair.sync from
// any device is kept for it, and goes into the settings when it's the one shown.
//
//   pairSyncMesh({ bus, hub, features, values, settings(), save(), setFeature(f, dir, on), setValue(key, v),
//                  peerRole(id), peerOs(id), onPair(id) })
//     features / values: the platform's pairsync.js FEATURES / VALUES (only those this app syncs)
//     setFeature / setValue: apply one to the settings with its side effects (ipc.set, the Mac's actions)
//     check()   with every state push: what changed in the settings goes to the device shown, and is kept
//     byApp(fn) fn changes a setting for the app itself, not a person: with no device shown it is no device's
//
// With no device shown (nothing connected) a switch turned off on the pages is off for every paired device
// (hub.peers()): kept in each one's pair, or the first one back would undo it. Turned on it is on only for the
// devices that had it on before that off, and for the one shown last (settings.pairShown), whose value the page
// shows. A device switched off by itself stays off, and nothing waits for it. The shared on/off values (Share
// Keyboard) go the same way. A value that is no switch (Pace, Speed) lets nothing in: it is every device's.
// A device that dials us is told by our {all}. One we dial tells its {all}, from before the change: ours is the
// newer, so what changed goes over it once and is told to that device. It waits in settings.pairAway[id], saved,
// as `feature.dir` (or `values.key`) → { on, was, had?, own? } (pend()), until it is sent. A device's own switch
// set while it is away (shared/consent.js) waits there too. When the other end changed the same one while we
// were apart, off wins: the host says its waiting offs one by one before its {all} (_welcome()), and a single
// switch is taken as it is.
//
// Off at first (FRESH_OFF): Terminal and Sound start off for a device met for the first time, both ways.
//
// Asked, never taken (GUARD): a switch that lets another device in here (Terminal's "Let {name} open a
// terminal on {me}", our out) is turned on only on this computer. With several computers any of them may
// ask for a shell on any other, so a pair.sync from another device that would turn it on is kept as a
// request (settings.pairAsk[id][feature] = when), for this computer's Terminal page to answer; turning it
// off is always taken. A device met for the first time starts with it off, whatever the device shown has.
//     asks()               [{id, feature, at}] the requests waiting here
//     answer(id, f, yes)   Allow (the switch on for that device, told to it) or Decline (told it's off)
'use strict';

const P = require('./protocol.js');
const { outboundOf } = require('./hub-route.js');

const T = P.T;
const GUARD = { terminal: 'out' }; // feature → our direction that lets the other device in
// Off for a device met for the first time, both ways, whatever the device shown has: each one is turned on
// for that device only (Terminal; Sound, so turning sound on doesn't send it to every device of the mesh).
const FRESH_OFF = { terminal: ['out', 'in'], audio: ['out', 'in'] };
const ASK_MAX = 10;

// What a device that isn't connected is still to be told, for one switch. cur: the pair's value until now.
//   on, was   the new value, and what both sides had before: back to that is no change, and leaves what the
//             other side chose meanwhile (an off always waits)
//   had       only where it isn't `was`: the pair had it on when it was switched off with none shown
//   own       switched off for this device by itself: only turning it on for this device undoes that
function pend(settings, id, key, on, cur, { had, own } = {}) {
  if (!settings.pairAway || typeof settings.pairAway !== 'object') settings.pairAway = {};
  const all = settings.pairAway;
  const said = pending(settings, id, key, cur);
  const was = said ? said.was : cur;
  if (on === was && on !== false) return unpend(settings, id, key);
  const e = { on, was };
  if (on === false && had !== undefined && had !== (was !== false)) e.had = had;
  if (on === false && own) e.own = true;
  all[id] = { ...(all[id] || {}), [key]: e };
}

// What waits for that switch; one the pair no longer has (changed for the device since) says nothing.
function pending(settings, id, key, cur) {
  const e = ((settings.pairAway || {})[id] || {})[key];
  return e && e.on === cur ? e : null;
}

// What a page's switch, with none shown, goes by for one device: had (it was on before the off that waits), own
// (switched off for this device by itself), and what waits.
function before(settings, id, key, cur) {
  const said = pending(settings, id, key, cur);
  const had = said && said.on === false ? (said.had !== undefined ? said.had : said.was !== false) : cur !== false;
  return { said, had, own: !!(said && said.own) };
}

// The settings and the pair of the device shown last came to differ here, with none shown (Sound turned on for
// nobody, a link's Apps, a switch set for that device by itself): settings.pairLoose[key] = the settings' value,
// so that isn't taken for another device's (_showsLast()).
function loosen(settings, key, flat) {
  const pair = settings.pairShown && settings.pairSync[settings.pairShown];
  const [f, dir] = key.split('.');
  const v = pair && pair[f] ? pair[f][dir] : undefined;
  if (typeof v !== 'boolean') return;
  const loose = { ...(settings.pairLoose || {}) };
  delete loose[key];
  if (v !== flat) loose[key] = flat;
  if (Object.keys(loose).length) settings.pairLoose = loose;
  else delete settings.pairLoose;
}

function unpend(settings, id, key) {
  const all = settings.pairAway;
  if (!all || !all[id]) return;
  delete all[id][key];
  if (!Object.keys(all[id]).length) delete all[id];
}

class PairSyncMesh {
  constructor(o) {
    Object.assign(this, { guard: GUARD }, o);
    if (!this.settings().pairSync || typeof this.settings().pairSync !== 'object') this.settings().pairSync = {};
    if (!this.settings().pairAsk || typeof this.settings().pairAsk !== 'object') this.settings().pairAsk = {};
    if (!this.settings().pairAway || typeof this.settings().pairAway !== 'object') this.settings().pairAway = {};
    this.shownId = this.hub.selectedId || null; // whose pair the settings hold
    if (this.shownId) this.settings().pairShown = this.shownId;
    else if (!this._showsLast()) delete this.settings().pairShown;
    if (this.shownId || !this.settings().pairShown) delete this.settings().pairLoose;
    this.flatWas = this._snapshot(null, true); // the settings as last seen with no device shown
    this.mirroring = false;
    // Only the socket this device is reachable on now (hub.js passes the arrival's ws): a message
    // carried from a replaced or released socket is not the device's. No ws (inject) is heard.
    this.bus.on(T.PAIR_SYNC, (m, from, source, ws) => {
      if (ws && ws !== outboundOf(this.hub.sessions.get(from))) return;
      this._heard(m, from);
    });
    this.bus.onPeer('welcome', (id) => this._welcome(id));
    this.bus.onPeer('forgotten', (id) => {
      const last = this.settings().pairShown === id;
      if (!this._aways[id] && !last) return;
      delete this._aways[id];
      if (last) { delete this.settings().pairShown; delete this.settings().pairLoose; }
      this.save();
    });
    this.hub.on('selected', (id) => this._show(id || null));
  }

  get all() {
    return this.settings().pairSync;
  }

  _flat(f, dir) {
    const p = this.features[f] && this.features[f][dir];
    const sec = p && this.settings()[p[0]];
    return sec && typeof sec === 'object' ? !!sec[p[1]] : undefined;
  }

  // At start with none shown: do the settings still hold the pair of the device shown last? Not when another
  // one used them since (Direct mode): then an on is not that device's. A switch they came to differ in here
  // (loosen()) says nothing about the others, as long as the settings still have it so.
  _showsLast() {
    const id = this.settings().pairShown;
    const pair = id && this.all[id];
    if (!pair) return false;
    for (const f of Object.keys(this.features)) {
      for (const dir of ['out', 'in']) {
        const v = (pair[f] || {})[dir];
        const flat = this._flat(f, dir);
        if (typeof v !== 'boolean' || flat === undefined || v === flat) continue;
        if ((this.settings().pairLoose || {})[`${f}.${dir}`] !== flat) return false;
      }
    }
    return true;
  }

  _valuesFor(id, phone = !!(this.peerOs && P.isPhoneOs(this.peerOs(id)))) {
    return Object.fromEntries(Object.entries(this.values).filter(([, d]) => (phone || !d.phone) && (!d.feature || this.features[d.feature])));
  }

  // The settings as a pair (directions from our side), for the device shown.
  _snapshot(id, phone) {
    const out = { values: {} };
    for (const f of Object.keys(this.features)) out[f] = { out: this._flat(f, 'out'), in: this._flat(f, 'in') };
    for (const [k, d] of Object.entries(this._valuesFor(id, phone))) {
      let v = this.settings();
      for (const p of d.path) v = v == null ? undefined : v[p];
      out.values[k] = v;
    }
    return out;
  }

  // A device's pair: its saved one, else the settings (a device met for the first time takes them).
  pairOf(id) {
    return id === this.shownId ? this._snapshot(id) : this.all[id] || this._closed(this._snapshot(id));
  }

  // A pair for a device met for the first time: the guarded switches off, whatever the settings have.
  _closed(pair) {
    for (const [f, dirs] of Object.entries(FRESH_OFF)) {
      for (const dir of dirs) if (this.features[f] && this.features[f][dir]) pair[f] = { ...(pair[f] || {}), [dir]: false };
    }
    return pair;
  }

  // Our side of a guarded switch for that device now.
  _has(id, f, dir) {
    if (id === this.shownId) return !!this._flat(f, dir);
    const v = this.all[id] && this.all[id][f];
    return !!(v && v[dir] === true);
  }

  get _asks() {
    return this.settings().pairAsk;
  }

  _ask(id, f) {
    const a = this._asks;
    if (!a[id] && Object.keys(a).length >= ASK_MAX) return;
    a[id] = { ...(a[id] || {}), [f]: Date.now() };
    this.save();
    if (this.onAsk) this.onAsk(id, f);
  }

  _unask(id, f) {
    const a = this._asks;
    if (!a[id] || !a[id][f]) return false;
    delete a[id][f];
    if (!Object.keys(a[id]).length) delete a[id];
    this.save();
    return true;
  }

  asks() {
    const out = [];
    for (const [id, fs] of Object.entries(this._asks)) for (const [feature, at] of Object.entries(fs || {})) if (this.guard[feature] && !this._has(id, feature, this.guard[feature])) out.push({ id, feature, at: Number(at) || 0 });
    return out;
  }

  // This computer's answer to a request: Allow turns the switch on for that device (and tells it), Decline
  // tells it the switch is off (its own "open a terminal there" goes off with it).
  answer(id, f, yes) {
    const dir = this.guard[f];
    if (!dir || !this.features[f] || !this.features[f][dir]) return false;
    this._unask(id, f);
    if (id === this.shownId) {
      if (yes && !this._flat(f, dir)) { this.setFeature(f, dir, true); this.check(); }
      else if (!yes) this.bus.send(id, { t: T.PAIR_SYNC, feature: f, dir, on: false });
    } else {
      this._keep(id, { [f]: { [dir]: !!yes } });
      if (!this.shownId && id === this.settings().pairShown) { loosen(this.settings(), `${f}.${dir}`, this._flat(f, dir)); this.save(); }
      this.bus.send(id, { t: T.PAIR_SYNC, feature: f, dir, on: !!yes });
    }
    if (this.onAsk) this.onAsk(id, f);
    return true;
  }

  // Anything in a pair from another device that would let it in here: taken out, kept as a request.
  _screen(add, id) {
    for (const [f, dir] of Object.entries(this.guard)) {
      const v = add[f];
      if (!v || typeof v[dir] !== 'boolean') continue;
      if (v[dir] === false) { this._unask(id, f); continue; }
      if (this._has(id, f, dir)) continue; // already allowed: nothing new
      delete v[dir];
      if (!Object.keys(v).length) delete add[f];
      this._ask(id, f);
    }
    return add;
  }

  // A message as a pair to keep (our side's directions), or null.
  _fromWire(m, id) {
    const vals = this._valuesFor(id);
    if (vals[m.key] && vals[m.key].allowed.includes(m.value)) return { values: { [m.key]: m.value } };
    if (m.all && typeof m.all === 'object') {
      const mine = { values: {} };
      for (const [k, d] of Object.entries(vals)) if (m.all.values && d.allowed.includes(m.all.values[k])) mine.values[k] = m.all.values[k];
      for (const f of Object.keys(this.features)) {
        const v = m.all[f];
        if (v && typeof v === 'object') mine[f] = { out: v.in, in: v.out }; // their in = our out
      }
      return mine;
    }
    if (this.features[m.feature] && (m.dir === 'out' || m.dir === 'in') && typeof m.on === 'boolean') {
      return { [m.feature]: { [m.dir === 'out' ? 'in' : 'out']: m.on } };
    }
    return null;
  }

  _keep(id, add) {
    const cur = this.all[id] || { values: {} };
    if (!cur.values) cur.values = {};
    for (const [k, v] of Object.entries(add.values || {})) if (v !== undefined) cur.values[k] = v;
    for (const [f, v] of Object.entries(add)) {
      if (f === 'values' || !v || !this.features[f]) continue;
      cur[f] = { ...(cur[f] || {}) };
      for (const dir of ['out', 'in']) if (typeof v[dir] === 'boolean') cur[f][dir] = v[dir];
    }
    this.all[id] = cur;
    this.save();
    if (this.onPair) this.onPair(id);
  }

  // Into the settings, each with its side effects, without telling it back (check() sees no change).
  _mirror(pair, id) {
    this.mirroring = true;
    try {
      for (const f of Object.keys(this.features)) {
        const v = pair[f];
        if (!v) continue;
        for (const dir of ['out', 'in']) {
          if (typeof v[dir] === 'boolean' && this.features[f][dir] && this._flat(f, dir) !== v[dir]) this.setFeature(f, dir, v[dir]);
        }
      }
      const now = this._snapshot(id).values;
      for (const [k, d] of Object.entries(this._valuesFor(id))) {
        const v = pair.values && pair.values[k];
        if (v !== undefined && d.allowed.includes(v) && now[k] !== v) this.setValue(k, v);
      }
    } finally {
      this.mirroring = false;
    }
  }

  _heard(m, id) {
    const raw = this._fromWire(m, id);
    if (!raw) return;
    this._oursOver(raw, id, !!m.all);
    const add = this._screen(raw, id);
    this._keep(id, add);
    if (id === this.shownId) this._mirror(add, id);
  }

  // A device's session started: the host tells its pair (an older app adopts it as before).
  _welcome(id) {
    if (id === this.shownId || !this.shownId) this.check();
    if (this.peerRole && this.peerRole(id) !== 'guest') return;
    // Our waiting offs first, one by one: from {all} alone the guest can't tell an off made while we were apart
    // from an old one, and its own waiting on would go over it. An on needs none of this: off wins.
    const pair = this.pairOf(id);
    for (const [key, e] of Object.entries(this._aways[id] || {})) {
      const [f, k] = key.split('.');
      if (e.on === false && pair[f] && pair[f][k] === false) this.bus.send(id, this._single(f, k, false));
    }
    const sent = this.bus.send(id, { t: T.PAIR_SYNC, all: pair });
    if (sent !== false && this._aways[id]) { delete this._aways[id]; this.save(); } // told with it
  }

  // The pages show another device: the last one's pair kept as it is now, the next one's into the settings.
  _show(id) {
    if (id === this.shownId) return;
    this.check();
    this.shownId = id;
    if (id && this.settings().pairLoose) { delete this.settings().pairLoose; this.save(); } // the settings are its pair again
    if (!id) { this.flatWas = this._snapshot(null, true); return; } // the pages still show the last one's
    if (this.settings().pairShown !== id) { this.settings().pairShown = id; this.save(); }
    const saved = this.all[id];
    if (saved) { // a guarded switch its pair never had: off, not the device shown before
      const p = { ...saved };
      for (const [f, dirs] of Object.entries(FRESH_OFF)) {
        for (const dir of dirs) if (this.features[f] && this.features[f][dir] && !(p[f] && typeof p[f][dir] === 'boolean')) p[f] = { ...(p[f] || {}), [dir]: false };
      }
      this._mirror(p, id);
    } else { // met for the first time: the settings are its pair, but nothing that lets it in here
      const first = this._closed(this._snapshot(id));
      this._keep(id, first);
      this._mirror(first, id);
    }
  }

  // With every state push: a switch or value changed on the pages goes to the device shown, and is kept.
  check() {
    const id = this.shownId;
    if (this.mirroring) return;
    if (!id) return this._checkAway();
    const now = this._snapshot(id);
    const was = this.all[id];
    if (!was) return this._keep(id, now); // its first pair: the settings, nothing changed
    // One the pair never had (an older entry, a value added since) is the settings' now: kept, not told.
    let changed = false;
    let fresh = false;
    for (const f of Object.keys(this.features)) {
      for (const dir of ['out', 'in']) {
        const v = now[f][dir];
        const old = (was[f] || {})[dir];
        if (typeof v !== 'boolean' || v === old) continue;
        if (typeof old !== 'boolean') { fresh = true; continue; }
        changed = true;
        if (this.guard[f] === dir) this._unask(id, f); // answered on the pages themselves
        this._tell(id, f, dir, v, old);
      }
    }
    for (const [k, v] of Object.entries(now.values)) {
      const old = (was.values || {})[k];
      if (v === undefined || v === old) continue;
      if (old === undefined) { fresh = true; continue; }
      changed = true;
      this._tell(id, 'values', k, v, old);
    }
    if (changed || fresh) this._keep(id, now);
  }

  _single(f, k, v) {
    return { t: T.PAIR_SYNC, ...(f === 'values' ? { key: k, value: v } : { feature: f, dir: k, on: v }) };
  }

  // One switch or value to the device shown. Not sent (it is dropping, and the hub hasn't said so yet): it waits.
  // An off was for this device by itself, so an on with none shown isn't its unless it is still the one shown.
  _tell(id, f, k, v, old) {
    const key = `${f}.${k}`;
    const sent = this.bus.send(id, this._single(f, k, v));
    if (sent === false) pend(this.settings(), id, key, v, old, { had: false });
    else unpend(this.settings(), id, key);
  }

  // No device shown: what changed in the settings, for the paired devices.
  _checkAway(person = true) {
    const was = this.flatWas;
    const now = this.flatWas = this._snapshot(null, true);
    const changes = [];
    for (const [f, v] of Object.entries(now)) for (const k of Object.keys(v)) if (v[k] !== undefined && v[k] !== was[f][k]) changes.push([f, k, v[k]]);
    if (!changes.length) return;
    for (const p of this.hub.peers()) {
      const vals = this._valuesFor(p.id, P.isPhoneOs(p.os));
      for (const [f, k, v] of changes) if (f !== 'values' || vals[k]) this._keepAway(p.id, f, k, v, was, vals, person);
    }
    for (const [f, k, v] of changes) if (f !== 'values') loosen(this.settings(), `${f}.${k}`, v);
    this.save();
  }

  // A setting the app turns on by itself (a Dock icon's link turns Apps on). With a device shown it is that
  // device's as ever: the person opened the app from it. With none it is nobody's.
  byApp(fn) {
    if (this.shownId) return void fn();
    this.check(); // a person's change still waiting for its push
    fn();
    this._checkAway(false);
  }

  // One of them for one device: into its pair, and what is still to be said over its {all} (pend()).
  _keepAway(id, f, k, v, flat, vals, person) {
    const fresh = !!FRESH_OFF[f] && FRESH_OFF[f].includes(k);
    const saved = this.all[id];
    const old = saved && saved[f] ? saved[f][k] : undefined;
    const cur = old !== undefined ? old : f === 'values' ? flat[f][k] : !fresh && !!flat[f][k];
    if (!saved) this._keep(id, this._closed({ ...flat, values: Object.fromEntries(Object.keys(vals).map((x) => [x, flat.values[x]])) }));
    const key = `${f}.${k}`;
    const { said, had, own } = before(this.settings(), id, key, cur);
    // An on is this device's only when it had it on before the off made here, or is the one the page shows. Sound
    // and Terminal are turned on for one device only, so for them not even that one: a page with none connected
    // names nobody.
    const its = person && !own && (had || (!fresh && id === this.settings().pairShown));
    if (!person || (v === true && !its)) {
      if (old === undefined && typeof cur === 'boolean') this._keep(id, { [f]: { [k]: cur } }); // its own from now: with none the settings count
      if (person && said && !own && said.was === false) { unpend(this.settings(), id, key); this.save(); } // it was off before too: nothing to tell
      return;
    }
    pend(this.settings(), id, key, v, cur, { had, own });
    if (this.guard[f] === k) this._unask(id, f);
    this._keep(id, { [f]: { [k]: v } });
  }

  get _aways() {
    return this.settings().pairAway;
  }

  // The first a device says after a change made here while it was away. Its {all} is from before: ours goes over
  // it, and to the device. A single switch is a person's there, just now: that one is taken as it is.
  _oursOver(raw, id, all) {
    const away = this._aways[id];
    if (!away) return;
    const left = {};
    for (const [key, e] of Object.entries(away)) {
      const { on } = e;
      const [f, k] = key.split('.');
      const theirs = raw[f] && raw[f][k];
      if (theirs === undefined) { if (!all) left[key] = e; continue; }
      if (!all) continue;
      const mine = (this.all[id] && this.all[id][f]) || {};
      if (theirs === on || mine[k] !== on) continue; // the same, or changed for this device since
      raw[f][k] = on;
      const sent = this.bus.send(id, this._single(f, k, on));
      if (sent === false) left[key] = e; // gone again: for its next {all}
    }
    if (Object.keys(left).length) this._aways[id] = left;
    else delete this._aways[id];
    this.save();
  }
}

module.exports = { PairSyncMesh, pairSyncMesh: (o) => new PairSyncMesh(o), GUARD, FRESH_OFF, pend, unpend, before, loosen };
