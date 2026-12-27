// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Sound routing per edge (Audio › the mixer): on which of a computer's speakers another computer's
// sound plays, and how loud on each, several at once. One copy per edge, inside each platform's sound
// class (windows/sound.js, linux/sound.js, mac/audio.js); one-to-one is the same with one edge.
//
// The receiver owns the route: settings.audio.routes[sender id] = [{id, vol}] (its speakers, by the
// sound window's device ids). Either side edits it: the receiver on its own page, the sender from its
// mixer with `audio.route {outs}`. The receiver keeps it, plays it and tells the sender what it has:
// `audio.outs {outs: [{id, name}], route, lat, liveDefault?}` (its speakers, the route, the delay heard, ms). No
// route: the default speakers at the Volume, as before. An older app ignores both messages.
//
// Keep speakers in sync: the sender says `audio.route {sync: ms}` to every receiver; each holds its
// playback to that total delay (sound-outs.js), so speakers of several computers in one room play
// together instead of echoing. Off: as little delay as each can.
'use strict';

const P = require('./protocol.js');

const T = P.T;
const MAX_OUTS = 8;
const MAX_LIST = 16;
const MAX_ROUTES = 32;
const SYNC_MS = 200;

const str = (v, n) => (typeof v === 'string' ? v.slice(0, n) : '');
const vol = (v) => Math.round(Math.max(0, Math.min(1, Number(v) || 0)) * 100) / 100;

// [{id, vol}] or null (not a route).
function normOuts(v) {
  if (!Array.isArray(v)) return null;
  const seen = new Set();
  const out = [];
  for (const o of v) {
    if (!o || typeof o !== 'object') continue;
    const id = str(o.id, 200);
    if (seen.has(id)) continue;
    seen.add(id);
    const delay = Math.max(0, Math.min(1000, Math.round(Number(o.delay) || 0)));
    out.push({ id, vol: vol(o.vol), ...(delay ? { delay } : {}) });
    if (out.length >= MAX_OUTS) break;
  }
  return out;
}

// The speakers a sound window lists: [{id, name}].
function normList(v) {
  if (!Array.isArray(v)) return [];
  return v.filter((o) => o && typeof o.id === 'string').slice(0, MAX_LIST).map((o) => ({ id: str(o.id, 200), name: str(o.name, 120) || 'Speaker', ...(o.def ? { def: true } : {}) }));
}

// settings.audio.routes: {sender id: [{id, vol}]}
function normRoutes(v) {
  const out = {};
  if (!v || typeof v !== 'object' || Array.isArray(v)) return out;
  for (const [k, outs] of Object.entries(v).slice(0, MAX_ROUTES)) {
    const n = normOuts(outs);
    if (k && k.length <= 200 && n) out[k] = n;
  }
  return out;
}

// One Bluetooth headset connected to both devices (#764). Each side names it its own way ("Headphones (WH-1000XM5) (Bluetooth)"
// here, "WH-1000XM5" on the phone): the same words but for the general ones, and both sides identify it as Bluetooth
// (Chromium says so on Windows and the Mac; a phone by its id, android:<type>:…). Wired headphones and speakers have the same
// name on many computers ("Headphones (Realtek(R) Audio)"), so they never count.
const GENERAL = new Set(['headphones', 'headphone', 'headset', 'speaker', 'speakers', 'default', 'bluetooth', 'stereo', 'hands', 'free', 'handsfree', 'ag', 'audio', 'a2dp', 'le']);
const BT = /\(bluetooth\)\s*$/i;
const kind = (o) => { const m = /^android:(\d+):/.exec(o.id); return m ? (m[1] === '8' ? 'bt' : 'wired') : BT.test(o.name) ? 'bt' : ''; };
const words = (name) => String(name || '').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w && !GENERAL.has(w)).join(' ');
function sameHeadset(a, b) {
  const ka = kind(a), kb = kind(b);
  return ka === 'bt' && kb === 'bt' && words(a.name).length >= 3 && words(a.name) === words(b.name);
}

function normSync(v) {
  const n = Number(v);
  return Number.isFinite(n) ? Math.max(0, Math.min(1000, Math.round(n))) : 0;
}

class Routes {
  // send(m): to the peer; toWin(m): to the sound window; peerId(): the peer's device id ('' unknown);
  // cfg(): settings.audio; save(); onChange(); onShared(): duplicateSend() changed; receiving(): its sound plays here now.
  constructor({ send, toWin, peerId, cfg, save = () => {}, onChange = () => {}, onShared = () => {}, receiving = () => false }) {
    Object.assign(this, { send, toWin, peerId, cfg, save, onChange, onShared, receiving });
    this.remote = null; // what the receiver told us: {outs, route, lat}
    this.local = { outs: [], lat: 0 }; // what our window plays the peer's sound on
    this.own = []; // this computer's speakers as its settings window lists them (shown before any sound plays)
    this.sync = 0; // the sender's Keep speakers in sync (ms), for its sound here
    this.told = '';
  }

  // The route of the peer's sound here, or null (the default speakers at the Volume).
  route() {
    const id = this.peerId();
    const r = id && this.cfg().routes && this.cfg().routes[id];
    return Array.isArray(r) ? r : null;
  }

  // What plays: the route, else the default speaker at the Volume (so the sender's mixer shows it).
  playing() {
    const r = this.route();
    if (r) return r;
    const list = this.speakers();
    const def = list.find((o) => o.def) || list[0];
    return def ? [{ id: def.id, vol: Math.round((Number(this.cfg().volume) || 0) * 100) / 100 }] : [];
  }

  // The window: where and when to play the peer's sound.
  push() {
    this.toWin({ t: 'route', outs: this.route(), sync: this.sync, volume: this.cfg().volume });
  }

  // audio.route from the sender: its pick of our speakers, and/or its sync.
  onRoute(m) {
    if (!m || typeof m !== 'object') return;
    if ('sync' in m) this.sync = normSync(m.sync);
    if (m.clear === true && this.clear()) return; // System default again (an older receiver takes the outs below instead)
    const outs = 'outs' in m ? normOuts(m.outs) : null;
    if (outs && this.setLocal(outs)) return; // kept, played and said
    this.push();
    this.tell(true);
  }

  // A mixer edit names the device it was made on: 'peer' is Direct's routing sentinel, no identity.
  // Never apply it to another device; without a name (an older app) it applies as before.
  owns(owner) {
    if (!owner) return true;
    return (owner === 'peer' ? '' : owner) === (this.peerId() || '');
  }

  // Our own page's pick (To this computer), or the sender's: kept, played, said.
  setLocal(outs, owner) {
    if (!this.owns(owner)) return false;
    const id = this.peerId();
    const n = normOuts(outs);
    if (!id || !n) return false;
    const c = this.cfg();
    c.routes = { ...normRoutes(c.routes), [id]: n };
    this.save();
    this.push();
    this.tell(true);
    this.onChange();
    return true;
  }

  // System default: no route of ours for its sound, the default speaker at the Volume (as before the mixer).
  // A mixer edit names the device it was made on (owns), so a stale click never clears another device's.
  clear(owner) {
    if (!this.owns(owner)) return false;
    const id = this.peerId();
    if (!id) return false;
    const c = this.cfg();
    const r = normRoutes(c.routes);
    delete r[id];
    c.routes = r;
    this.save();
    this.push();
    this.tell(true);
    this.onChange();
    return true;
  }

  // audio.outs from the receiver.
  onOuts(m) {
    if (!m || typeof m !== 'object') return;
    const before = this.duplicateSend();
    this.remote = { liveDefault: m.liveDefault === true, outs: normList(m.outs), route: normOuts(m.route), lat: Math.max(0, Math.min(5000, Math.round(Number(m.lat) || 0))), custom: m.custom === true, choose: typeof m.custom === 'boolean' };
    this.onChange();
    if (before !== this.duplicateSend()) this.onShared();
  }

  // The window's speakers and delay heard (it lists them when it plays).
  onWin(info) {
    if (!info || typeof info !== 'object') return;
    const next = { outs: normList(info.outs), lat: Math.max(0, Math.round(Number(info.lat) || 0)) };
    const before = this.duplicateSend();
    const was = this.local;
    this.local = next;
    const listChanged = JSON.stringify(was.outs) !== JSON.stringify(next.outs);
    if (listChanged || Math.abs(was.lat - next.lat) >= 3) {
      this.tell(listChanged);
      this.onChange();
    }
    if (listChanged && before !== this.duplicateSend()) this.onShared();
  }

  // Our speakers as the settings window lists them: the sender's mixer shows them before any sound plays.
  setOwn(list) {
    const next = normList(list);
    if (JSON.stringify(next) === JSON.stringify(this.own)) return;
    this.own = next;
    this.tell();
    this.onChange();
  }

  // Our speakers: the sound window's while it plays, else the settings window's list.
  speakers() {
    return this.local.outs.length ? this.local.outs : this.own;
  }

  // Sending would only bring our sound a second time, late, to a headset it reaches from here already (#764). Each side decides
  // for its own sound, by the speakers its sound window sees now (it stays while sending is on, and hears them change).
  // Not when it's muted here meanwhile, nor when someone picked the receiver's speakers: then the copy is what they want.
  duplicateSend() {
    // Older phones infer a default from the available devices only at connect time.
    if (!this.remote?.liveDefault || this.remote.custom || this.cfg().muteLocal) return false;
    const here = this.local.outs.filter((o) => o.def);
    const { outs, route } = this.remote;
    const there = outs.filter((o) => o.def);
    if (here.length !== 1 || there.length !== 1 || route?.length !== 1 || route[0].id !== there[0].id) return false;
    return sameHeadset(here[0], there[0]);
  }

  // To the sender: our speakers, its route and the delay. Whenever connected, so its mixer lists them
  // all before its sound plays here (said again when they change).
  tell(force) {
    const list = this.speakers();
    if (!list.length && !this.told) return;
    const route = this.playing();
    const m = { t: T.AUDIO_OUTS, outs: list, route, liveDefault: this.local.outs.length > 0, lat: this.receiving() ? this.local.lat : 0, custom: !!this.route() };
    const key = JSON.stringify(m);
    if (!force && key === this.told) return;
    this.told = key;
    this.send(m);
  }

  // From the sender's mixer: the receiver's speakers for our sound. `owner` is the device the edit
  // was made on, so a delayed one is never applied after the peer behind this Routes changed.
  setRemote(outs, owner) {
    if (!this.owns(owner)) return false;
    const n = normOuts(outs);
    if (!n) return false;
    const before = this.duplicateSend();
    if (this.remote) this.remote = { ...this.remote, route: n, custom: true }; // shown at once; the receiver confirms
    this.send({ t: T.AUDIO_ROUTE, outs: n });
    if (before) this.onShared();
    this.onChange();
    return true;
  }

  // From the sender's mixer: the receiver back on its system default. An older receiver ignores clear and
  // takes its default speaker as the route (the same sound, only pinned to that speaker). As with
  // setRemote, an edit named for another device is refused.
  clearRemote(owner) {
    if (!this.owns(owner)) return false;
    const def = this.remote && (this.remote.outs.find((o) => o.def) || this.remote.outs[0]);
    const before = this.duplicateSend();
    if (this.remote) this.remote = { ...this.remote, custom: false, route: def ? [{ id: def.id, vol: 1 }] : [] };
    this.send({ t: T.AUDIO_ROUTE, clear: true, ...(def ? { outs: [{ id: def.id, vol: 1 }] } : {}) });
    if (before !== this.duplicateSend()) this.onShared();
    this.onChange();
    return true;
  }

  // Ours to send: Keep speakers in sync, said to the receiver while we send.
  sayingSync(on) {
    this.send({ t: T.AUDIO_ROUTE, sync: on ? SYNC_MS : 0 });
  }

  // The link went: what the peer said is gone.
  reset() {
    this.remote = null;
    this.sync = 0;
    this.local = { outs: [], lat: 0 };
    this.told = '';
  }

  // The link is up again: what we have, said once more.
  hello() {
    this.told = '';
    this.tell(true);
  }

  view() {
    return { remote: this.remote, local: { outs: this.speakers(), lat: this.local.lat, route: this.playing(), custom: !!this.route() } };
  }
}

module.exports = { Routes, normOuts, normList, normRoutes, normSync, SYNC_MS, MAX_OUTS };
