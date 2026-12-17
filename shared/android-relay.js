// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// An Android phone's screen on any computer of the mesh, through the computer it's connected to
// (shared/phone-relay.js), the same on the Mac, Windows and Linux (each mesh/main.js calls it once):
//   - the Android phones connected here go to every computer of the mesh, and come from theirs:
//       phone.screens {phones: [{id, name}]}   the phones the sender serves now
//   - Show Phone Screen of one connected to another computer: through that computer;
//   - ours, for the computers that show one: wireless debugging (or the cable) held up while it's
//     watched (phone-bridge.js relayHold: whatever the modes here are), a scrcpy session of its own
//     on it (several may run on a phone), kept while it's watched, the window's input on it.
'use strict';

const { EventEmitter } = require('events');
const P = require('./protocol.js');
const { ScreenHost, RelayScreen, ACTION, PANELS } = require('./phone-relay.js');
const { isTailnet } = require('./tailnet.js');
const { outboundOf } = require('./hub-route.js');

const T = P.T;
const ID = /^[0-9A-Za-z_-]{8,128}$/;
const IDLE_MS = 15000; // our own session, unwatched this long: closed (a window opened again soon takes it)
const ADB_MS = 30000; // wireless debugging coming up for it: at most this long
const ADB_POLL_MS = 500;

// ---- TwinDesk: the routes this is for ----
// Only where it's the same as upstream's: a phone connected straight to this computer on its network or
// its cable, for a computer reached on that network. A phone on the Mac's embedded route (embedded ADB,
// embedded-tailnet), on Tailscale or on Bluetooth keeps exactly what it had: it's neither offered to the
// mesh nor served there, and its adb is never held for the mesh. The same for a computer on Tailscale or
// Bluetooth: it's told nothing, what it says isn't shown and what it asks is refused. A window that was
// open when its computer left this network (onto Tailscale or Bluetooth, or its session ended) closes,
// here and there: the route is looked at each time it's used, not only at the state push.
const bare = (a) => String(a == null ? '' : a).trim().replace(/^\[|\]$/g, '').replace(/^::ffff:/i, '');
const tailnet = (a) => isTailnet(bare(a));
const hostOf = (serial) => { const m = /^\[?([0-9A-Fa-f:.]+?)\]?:\d+$/.exec(String(serial || '')); return m ? m[1] : ''; };
const GONE = 'The phone isn’t on this computer any more'; // as the computer that has it says (phone-relay.js)
const said = (text) => Object.assign(new Error(text), { messageKey: text });

// c: the phone's session here (server.current); bridge: its phone-bridge.js.
function directPhone(c, bridge) {
  if (!c || c.embeddedPeer || (c.transport || 'ip') !== 'ip') return false;
  const b = bridge || {};
  const e = b.embeddedAdb;
  if (e && (e.active || e.attempt)) return false;
  let adb = '';
  try { adb = typeof b.adbAddress === 'function' ? b.adbAddress() : ''; } catch { return false; }
  return ![c.address, adb, b.phone && b.phone.adb && b.phone.adb.address, hostOf(b.serial)].some(tailnet);
}

// s: a computer's session of the hub.
function directComputer(s) {
  if (!s || s.transport === 'ble' || (s.ctx && s.ctx.embeddedPeer)) return false;
  let fx = null;
  try { fx = typeof s._fxSession === 'function' ? s._fxSession() : null; } catch { return false; }
  const at = fx ? [fx.address] : [s.ctx && s.ctx.address, s.link && (s.link.fxAddress || (s.link.pairing && s.link.pairing.address))];
  return !at.some(tailnet);
}

// A phone's screen for the mesh as soon as adb is up for it: the events and input calls of scrcpy.js's
// Session (phone-relay.js's host takes it as it is, before there's a picture).
class PhoneScreen extends EventEmitter {
  // phone: {name, hold(on), ready() -> {adb, serial, opts} | null, why() -> the bridge's message}
  constructor(phone, Session) {
    super();
    this.phone = phone;
    this.Session = Session;
    this.s = null;
    this.closed = false;
    this.width = 0;
    this.height = 0;
    phone.hold(true);
    this._wait(Date.now());
  }

  _wait(since) {
    if (this.closed) return;
    const r = this.phone.ready();
    if (r) return this._start(r);
    if (Date.now() - since > ADB_MS) return this._close(this.phone.why() || 'Wireless debugging on the phone isn’t ready');
    this.timer = setTimeout(() => this._wait(since), ADB_POLL_MS);
  }

  _start(r) {
    const s = new this.Session(r.adb, r.serial, { ...(r.opts || {}), audio: false, control: true });
    this.s = s;
    s.on('size', (z) => { this.width = z.width; this.height = z.height; this.emit('size', z); });
    s.on('video', (p) => this.emit('video', p));
    s.on('closed', (why, meta) => this._close(why, meta));
    s.start().then(() => console.log(`[relay] ${this.phone.name}: its screen goes to the mesh`),
      (e) => { console.log(`[relay] ${this.phone.name}: ${e.message}`); s._close(e.message); });
  }

  _close(why, meta) {
    if (this.closed) return;
    this.closed = true;
    clearTimeout(this.timer);
    this.phone.hold(false);
    if (this.s && !this.s.closed) this.s.stop();
    console.log(`[relay] ${this.phone.name}: its screen for the mesh ended (${why})`);
    this.emit('closed', why, meta);
  }

  stop() { this._close('stopped'); }
  _on(fn) { if (this.s && !this.s.closed) fn(this.s); }
  touch(...a) { this._on((s) => s.touch(...a)); }
  scroll(...a) { this._on((s) => s.scroll(...a)); }
  key(...a) { this._on((s) => s.key(...a)); }
  tap(k) { this._on((s) => s.tap(k)); }
  backOrScreenOn(a) { this._on((s) => s.backOrScreenOn(a)); }
  setDisplayPower(on) { this._on((s) => s.setDisplayPower(on)); }
  simple(t) { this._on((s) => s.simple(t)); }
}

// TwinDesk: a window here of an Android phone on another computer, only while that computer is on this
// network (direct()): off it, it isn't started, nothing more of it goes there, and it closes.
class FarScreen extends RelayScreen {
  constructor(o, direct) {
    super({ ...o, os: 'android' });
    this.direct = direct;
  }

  start() {
    const s = this.hub.sessions.get(this.host);
    // Not connected, or on Bluetooth: said as it always is, nothing sent.
    if (!this.closed && (this.direct() || !s || !s.connected || s.transport === 'ble')) return super.start();
    return Promise.reject(said(GONE));
  }

  // false once its computer is off this network: closed then, that computer told it isn't shown any more.
  admitted() {
    if (this.closed) return false;
    if (this.direct()) return true;
    this._send({ t: T.IOS_SCREEN_WANT, on: false, key: this.secret });
    this._fail(said(GONE));
    return false;
  }

  _input(op, m) { if (this.admitted()) super._input(op, m); }
  simple(type) { if (this.admitted()) super.simple(type); }
}

// hub: the mesh hub; phones(): the Android phones connected here, [{id, name, hold(on): adb wanted for
// the mesh or not, ready(): {adb, serial, opts (phone-bridge.js sessionOpts('screen'))} once adb is up,
// else null, why(): what the bridge says}]; Session: the platform's scrcpy.js Session; KeyState: its
// android-keys.js one; onChange(): which phones others serve changed.
function androidRelay({ hub, phones, Session, KeyState, onChange = () => {} }) {
  const selfId = hub.device.id;
  const theirs = new Map(); // computer id -> [{id, name}]
  const own = new Map(); // phone id -> { s, idle, keys }
  const shown = new Set(); // the windows here of another computer's phone (FarScreen)
  const host = ScreenHost.of(hub);
  let mine = '[]'; // what we serve now
  const told = new Map(); // computer id -> what we said to it last
  let busy = false;
  const computer = (id) => { const s = hub.sessions.get(id); return !!s && s.connected && !P.isPhoneOs(s.peerOs) && directComputer(s); };

  const ours = () => (phones() || []).filter((p) => p && ID.test(String(p.id || '')));
  const list = () => ours().map((p) => ({ id: p.id, name: String(p.name || '').slice(0, 80) }));
  const tell = (id, l) => { told.set(id, JSON.stringify(l)); hub.bus.send(id, { t: T.PHONE_SCREENS, phones: l }); };

  // What we serve now, to every computer when it changed (main.js calls it with each state it shows):
  // also to one whose route changed (TwinDesk: it's told our phones on its network, none off it; the
  // windows it has open on one, and ours on one of its phones, close with that). Never from within
  // itself, and it never calls onChange (the state that's being shown is the one it's for).
  function refresh() {
    if (busy) return;
    busy = true;
    try {
      const l = list();
      const j = JSON.stringify(l);
      if (j !== mine) {
        mine = j;
        console.log(`[relay] our Android screens for the mesh: ${l.map((p) => p.name || p.id).join(', ') || 'none'}`);
      }
      for (const id of hub.bus.connectedIds()) {
        const was = told.get(id) || '[]';
        if (computer(id)) { if (was !== j) tell(id, l); } else if (was !== '[]') tell(id, []);
      }
      host.check(src);
      for (const v of [...shown]) v.admitted();
      // One no longer here: its session goes.
      for (const pid of [...own.keys()]) if (!l.some((p) => p.id === pid)) stopOwn(pid);
    } finally { busy = false; }
  }

  hub.bus.onPeer('welcome', (id) => { if (computer(id)) tell(id, JSON.parse(mine)); });
  hub.bus.onPeer('closed', (id) => { told.delete(id); if (theirs.delete(id)) onChange(); });
  hub.bus.on(T.PHONE_SCREENS, (m, from, source, ws) => {
    // A message on a socket that isn't this computer's live outbound one is not taken (a reconnect
    // replaces link.ws). Without a carried socket (older bus), the list is recorded as before.
    if (ws && ws !== outboundOf(hub.sessions.get(from))) return;
    const l = (Array.isArray(m && m.phones) ? m.phones : []).slice(0, 20)
      .filter((p) => p && ID.test(String(p.id || '')))
      .map((p) => ({ id: p.id, name: String(p.name || '').slice(0, 80) }));
    if (JSON.stringify(l) === JSON.stringify(theirs.get(from) || [])) return;
    theirs.set(from, l);
    console.log(`[relay] Android screens of ${from}: ${l.map((p) => p.name || p.id).join(', ') || 'none'}`);
    onChange();
  });

  // ---- ours, for the others ----

  function session(pid) {
    let o = own.get(pid);
    if (o && o.s && !o.s.closed) return o.s;
    const p = ours().find((x) => x.id === pid);
    if (!p) return null;
    if (!o) own.set(pid, (o = { s: null, idle: null, keys: new KeyState() }));
    o.s = new PhoneScreen({ ...p, name: p.name || pid }, Session);
    return o.s;
  }

  function stopOwn(pid) {
    const o = own.get(pid);
    if (!o) return;
    own.delete(pid);
    clearTimeout(o.idle);
    if (o.s && !o.s.closed) o.s.stop();
  }

  const n = (x, w) => Math.round(x * w);
  // TwinDesk: only for a computer on this network (directComputer), as the phones it was told: when it
  // asks (find), and each time a window it has open is used (live: phone-relay.js ends one it isn't for).
  const admitted = (pid, from) => computer(from) && ours().some((p) => p.id === pid);
  const src = {
    find: (pid, from) => (admitted(pid, from) ? pid : ''),
    live: admitted,
    // A window on it (however many there are: phone-relay.js says done once, after the last): not closed under it.
    use: (pid) => {
      const s = session(pid);
      const o = own.get(pid);
      if (o) clearTimeout(o.idle);
      return s;
    },
    current: (pid) => session(pid),
    // Its last window closed: kept a while, then closed.
    done: (pid) => {
      const o = own.get(pid);
      if (!o) return;
      o.keys.clear();
      clearTimeout(o.idle);
      o.idle = setTimeout(() => stopOwn(pid), IDLE_MS);
      if (o.idle.unref) o.idle.unref();
    },
    // 0…1 of the picture -> its pixels (scrcpy takes a touch only on the size it sends); a finger, the
    // keys by their place (US QWERTY, as the phone's window does with Phone › HID keyboard off).
    input: (s, m, z) => {
      const o = [...own.values()].find((x) => x.s === s);
      switch (m.op) {
        case 'touch':
          if (z && [ACTION.DOWN, ACTION.MOVE, ACTION.UP].includes(m.a)) s.touch(m.a, -2, n(m.x, z.width), n(m.y, z.height), z.width, z.height, m.a === ACTION.UP ? 0 : 1);
          break;
        case 'scroll':
          if (z) s.scroll(n(m.x, z.width), n(m.y, z.height), z.width, z.height, Number(m.hs) || 0, Number(m.vs) || 0);
          break;
        case 'key': {
          if (typeof m.code !== 'string' || m.code.length > 32 || !o) break;
          const e = o.keys.event(m.code, !!m.down);
          if (e) s.key(m.down ? ACTION.DOWN : ACTION.UP, e.keycode, e.meta);
          break;
        }
        case 'button': s.tap(m.b | 0); break;
        case 'back': s.backOrScreenOn(m.a === ACTION.UP ? ACTION.UP : ACTION.DOWN); break;
        case 'power': s.setDisplayPower(!!m.on); break;
        case 'simple': if (PANELS.includes(m.type)) s.simple(m.type); break;
        default: break;
      }
    },
  };
  host.add(src);

  return {
    refresh,
    // Show Phone Screen of the Android phone `pid` connected to another computer: {relay: {host, id, os}}, or null.
    cableFor(pid) {
      for (const [at, l] of theirs) if (at !== selfId && computer(at) && l.some((p) => p.id === pid)) return { relay: { host: at, id: pid, os: 'android' } };
      return null;
    },
    // The Android phones whose screen another computer serves now ([{id, name, os}]: the sidebar opens it).
    screens() {
      const out = new Map();
      for (const [at, l] of theirs) if (computer(at)) for (const p of l) if (!out.has(p.id)) out.set(p.id, { id: p.id, name: p.name, os: 'android' });
      return [...out.values()];
    },
    makeRelay: (r) => {
      const v = new FarScreen({ hub, host: r.host, id: r.id }, () => computer(r.host));
      shown.add(v);
      v.on('closed', () => shown.delete(v));
      return v;
    },
  };
}

module.exports = { androidRelay, PhoneScreen, directPhone, directComputer };
