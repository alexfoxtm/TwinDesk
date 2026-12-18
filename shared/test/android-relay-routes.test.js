// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// TwinDesk's own around shared/android-relay.js: an Android phone's screen goes to the mesh only on the
// routes where it's the same as upstream's. A phone on the Mac's embedded route, on Tailscale or on
// Bluetooth is neither offered nor served, and its adb is never held for the mesh; a computer on
// Tailscale or Bluetooth is told nothing, isn't shown and is refused, and a window that was open when
// its computer left this network closes (here and there), nothing more taken from it or sent to it. The
// sidebar gets no second tile
// and a nearby phone keeps its click; the state push is never re-entered; what each phone-bridge needed
// before is still needed; diagnostic log access is separate from screen relay.
// Run with: node --test shared/test/android-relay-routes.test.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { EventEmitter } = require('events');
const { test } = require('node:test');

const P = require('../protocol.js');
const { androidRelay, directPhone, directComputer } = require('../android-relay.js');
const { ScreenHost, RelayScreen, PULL } = require('../phone-relay.js');
const { HEADER, live } = require('../nativescreen.js');
const M = require('../sidebar-model.js');
const { KeyState } = require('../../mac/android-keys.js');

const T = P.T;
const ROOT = path.join(__dirname, '..', '..');
const KEY = 'cd'.repeat(16);
const PIXEL = 'android-pixel-1';
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), 'utf8');

const lan = (address = '192.168.1.20') => ({ connected: true, peerOs: 'win', transport: 'wifi', _fxSession: () => ({ host: false, address, port: 1, fp: 'x' }) });

function hub(sessions) {
  const handlers = new Map();
  const peer = new Map();
  const sent = [];
  return {
    device: { id: 'nitro' },
    sessions,
    sent,
    bus: {
      on: (t, fn) => handlers.set(t, fn),
      onPeer: (ev, fn) => peer.set(ev, fn),
      send: (to, m) => { sent.push([to, m]); return true; },
      connectedIds: () => [...sessions.keys()],
    },
    fire: (t, m, from) => handlers.get(t)(m, from),
    peer: (ev, id) => peer.get(ev)(id),
  };
}

class FakeSession extends EventEmitter {
  constructor() { super(); this.closed = false; this.calls = []; FakeSession.made.push(this); }
  start() { return Promise.resolve(); }
  stop() { this.closed = true; }
  touch(...a) { this.calls.push(['touch', ...a]); }
  key(...a) { this.calls.push(['key', ...a]); }
  tap(k) { this.calls.push(['tap', k]); }
  simple(t) { this.calls.push(['simple', t]); }
}
FakeSession.made = [];

function sink() {
  const out = new EventEmitter();
  out.chunks = [];
  out.writableLength = 0;
  out.write = (b) => out.chunks.push(Buffer.from(b));
  out.end = () => { out.ended = true; };
  out.writeHead = (code) => { out.code = code; };
  return out;
}

const GONE = 'The phone isn’t on this computer any more';
const want = (h, key, from, more = { id: PIXEL, pull: true }) => h.fire(T.IOS_SCREEN_WANT, { t: T.IOS_SCREEN_WANT, on: true, key, ...more }, from);
const get = (h, key) => { const res = sink(); ScreenHost.of(h).request({ url: PULL, method: 'GET', headers: { [HEADER]: key } }, res); return res; };
const frame = (s) => s.emit('video', { key: true, pts: 1, data: Buffer.from([1, 2, 3]) });
const ended = (h, key, from) => h.sent.filter(([to, m]) => to === from && m.t === T.IOS_SCREEN_STATE && m.key === key && m.on === false);
// How a computer that was on this network stops being one for it.
const LEAVES = {
  'onto Tailscale': (m, id) => m.set(id, lan('100.100.1.1')),
  'onto Bluetooth': (m, id) => m.set(id, { ...lan(), transport: 'ble' }),
  'its session down': (m, id) => m.set(id, { ...lan(), connected: false }),
  'gone': (m, id) => m.delete(id),
};

function phoneOf(id, name) {
  const p = { id, name, holds: 0, held: 0 };
  p.hold = (on) => { p.holds += on ? 1 : -1; if (on) p.held++; };
  p.ready = () => ({ adb: {}, serial: 'S1', opts: {} });
  p.why = () => '';
  return p;
}

test('a phone is for the mesh only when it is connected straight here, on this network or its cable', () => {
  const bridge = (o = {}) => ({ serial: '192.168.1.7:5555', phone: { adb: { address: '192.168.1.7' } }, adbAddress: () => '192.168.1.7', ...o });
  assert.strictEqual(directPhone({ address: '192.168.1.7', transport: 'ip' }, bridge()), true);
  assert.strictEqual(directPhone({ address: '::ffff:192.168.1.7' }, bridge({ serial: 'R58M123ABC' })), true, 'its cable');
  assert.strictEqual(directPhone({ address: '192.168.1.7', transport: 'ip' }, { serial: 'adb-R58M._adb-tls-connect._tcp', adbAddress: () => '192.168.1.7' }), true);
  assert.strictEqual(directPhone(null, bridge()), false);
  // The Mac's embedded route.
  assert.strictEqual(directPhone({ address: '192.168.1.7', transport: 'ip', embeddedPeer: {} }, bridge()), false);
  assert.strictEqual(directPhone({ address: '192.168.1.7', transport: 'embedded-tailnet' }, bridge()), false);
  assert.strictEqual(directPhone({ address: '192.168.1.7', transport: 'ip' }, bridge({ embeddedAdb: { active: true } })), false);
  assert.strictEqual(directPhone({ address: '192.168.1.7', transport: 'ip' }, bridge({ embeddedAdb: { active: false, attempt: { serial: 'x' } } })), false);
  assert.strictEqual(directPhone({ address: '192.168.1.7', transport: 'ip' }, bridge({ embeddedAdb: { active: false, attempt: null } })), true, 'the Mac, on its network');
  // Tailscale, wherever it shows: the session, wireless debugging's address, the serial.
  assert.strictEqual(directPhone({ address: '100.101.102.103', transport: 'ip' }, bridge()), false);
  assert.strictEqual(directPhone({ address: '::ffff:100.101.102.103', transport: 'ip' }, bridge()), false);
  assert.strictEqual(directPhone({ address: 'fd7a:115c:a1e0::1', transport: 'ip' }, bridge()), false);
  assert.strictEqual(directPhone({ address: '192.168.1.7' }, bridge({ adbAddress: () => '100.64.0.9' })), false);
  assert.strictEqual(directPhone({ address: '192.168.1.7' }, bridge({ phone: { adb: { address: '100.64.0.9' } } })), false);
  assert.strictEqual(directPhone({ address: '192.168.1.7' }, bridge({ serial: '100.64.0.9:5555' })), false);
  assert.strictEqual(directPhone({ address: '192.168.1.7' }, bridge({ serial: '[fd7a:115c:a1e0::9]:5555' })), false);
  assert.strictEqual(directPhone({ address: '192.168.1.7' }, bridge({ adbAddress: () => { throw new Error('gone'); } })), false);
  assert.strictEqual(directPhone({ address: '100.63.0.1' }, bridge({ serial: '100.128.0.1:5555' })), true, 'beside 100.64/10, not in it');
  // Bluetooth.
  assert.strictEqual(directPhone({ address: '127.0.0.1', transport: 'ble' }, bridge()), false);
});

test('a computer is one for it only on this network', () => {
  assert.strictEqual(directComputer(lan()), true);
  assert.strictEqual(directComputer({ connected: true }), true, 'no address known: nothing goes any other way');
  assert.strictEqual(directComputer(lan('100.100.1.1')), false);
  assert.strictEqual(directComputer(lan('::ffff:100.100.1.1')), false);
  assert.strictEqual(directComputer(lan('fd7a:115c:a1e0::5')), false);
  assert.strictEqual(directComputer({ ...lan(), transport: 'ble' }), false);
  assert.strictEqual(directComputer({ ...lan(), ctx: { embeddedPeer: {} } }), false);
  assert.strictEqual(directComputer({ ctx: { address: '100.100.1.1' } }), false);
  assert.strictEqual(directComputer({ link: { fxAddress: '100.100.1.1', pairing: { address: '192.168.1.3' } } }), false);
  assert.strictEqual(directComputer({ _fxSession: () => { throw new Error('gone'); } }), false);
  assert.strictEqual(directComputer(null), false);
});

test('a computer on Tailscale or Bluetooth is told nothing, not shown, and refused', () => {
  FakeSession.made.length = 0;
  const sessions = new Map([['ryzen', lan()], ['away', lan('100.100.1.1')], ['blue', { ...lan(), transport: 'ble' }]]);
  const h = hub(sessions);
  const p = phoneOf(PIXEL, 'Pixel');
  const changes = [];
  const r = androidRelay({ hub: h, phones: () => [p], Session: FakeSession, KeyState, onChange: () => changes.push(1) });
  r.refresh();
  assert.deepStrictEqual(h.sent.map(([to]) => to), ['ryzen']);
  for (const id of ['away', 'blue', 'ryzen']) h.peer('welcome', id);
  assert.deepStrictEqual(h.sent.map(([to]) => to), ['ryzen', 'ryzen']);
  // What they say is kept but not shown, nor is Show Phone Screen sent their way.
  h.fire(T.PHONE_SCREENS, { phones: [{ id: 'android-far-0001', name: 'Far' }] }, 'away');
  h.fire(T.PHONE_SCREENS, { phones: [{ id: 'android-blue-001', name: 'Blue' }] }, 'blue');
  assert.deepStrictEqual(r.screens(), []);
  assert.strictEqual(r.cableFor('android-far-0001'), null);
  assert.strictEqual(r.cableFor('android-blue-001'), null);
  // What they ask is refused before anything is asked of the phone.
  for (const id of ['away', 'blue']) {
    h.sent.length = 0;
    h.fire(T.IOS_SCREEN_WANT, { t: T.IOS_SCREEN_WANT, on: true, id: PIXEL, key: KEY, pull: true }, id);
    assert.deepStrictEqual(h.sent, [[id, { t: T.IOS_SCREEN_STATE, key: KEY, on: false, error: 'The phone isn’t on this computer any more' }]]);
  }
  assert.strictEqual(p.held, 0, 'its adb was never held');
  assert.strictEqual(FakeSession.made.length, 0);
  // The same computer back on this network: told what we serve, shown, served.
  sessions.set('away', lan('192.168.1.30'));
  h.sent.length = 0;
  r.refresh();
  assert.deepStrictEqual(h.sent, [['away', { t: T.PHONE_SCREENS, phones: [{ id: PIXEL, name: 'Pixel' }] }]]);
  assert.deepStrictEqual(r.cableFor('android-far-0001'), { relay: { host: 'away', id: 'android-far-0001', os: 'android' } });
  // And off it again: what it was told is taken back, once.
  sessions.set('away', lan('100.100.1.1'));
  h.sent.length = 0;
  r.refresh();
  r.refresh();
  assert.deepStrictEqual(h.sent, [['away', { t: T.PHONE_SCREENS, phones: [] }]]);
  ScreenHost.of(h).stop?.();
});

test('a phone that leaves this network is taken back from the mesh, its session and its adb let go', () => {
  FakeSession.made.length = 0;
  const h = hub(new Map([['ryzen', lan()]]));
  const p = phoneOf(PIXEL, 'Pixel');
  const list = [p];
  const r = androidRelay({ hub: h, phones: () => list, Session: FakeSession, KeyState });
  r.refresh();
  h.fire(T.IOS_SCREEN_WANT, { t: T.IOS_SCREEN_WANT, on: true, id: PIXEL, key: KEY, pull: true }, 'ryzen');
  assert.strictEqual(p.holds, 1);
  assert.strictEqual(FakeSession.made.length, 1);
  list.length = 0; // main.js's phones() leaves it out: embedded, Tailscale, Bluetooth, or gone
  h.sent.length = 0;
  r.refresh();
  assert.deepStrictEqual(h.sent[0], ['ryzen', { t: T.PHONE_SCREENS, phones: [] }]);
  assert.strictEqual(p.holds, 0);
  assert.strictEqual(FakeSession.made[0].closed, true);
  h.sent.length = 0;
  h.fire(T.IOS_SCREEN_WANT, { t: T.IOS_SCREEN_WANT, on: true, id: PIXEL, key: 'ef'.repeat(16), pull: true }, 'ryzen');
  assert.strictEqual(h.sent[0][1].on, false);
  assert.strictEqual(p.held, 1, 'not held again');
});

test('refresh is never re-entered and never asks for another state', () => {
  const h = hub(new Map([['ryzen', lan()]]));
  let depth = 0, deepest = 0, calls = 0;
  const changes = [];
  let r = null;
  const p = phoneOf(PIXEL, 'Pixel');
  const phones = () => {
    calls++;
    depth++;
    deepest = Math.max(deepest, depth);
    if (r && depth === 1) r.refresh(); // as a state push from within would
    depth--;
    return [p];
  };
  r = androidRelay({ hub: h, phones, Session: FakeSession, KeyState, onChange: () => changes.push(1) });
  r.refresh();
  assert.strictEqual(deepest, 1);
  assert.strictEqual(calls, 1);
  assert.strictEqual(h.sent.length, 1);
  assert.deepStrictEqual(changes, [], 'what we serve is not what the state shows');
  // A source that throws leaves it usable.
  let bad = true;
  const r2 = androidRelay({ hub: hub(new Map([['ryzen', lan()]])), phones: () => { if (bad) throw new Error('boom'); return [p]; }, Session: FakeSession, KeyState });
  assert.throws(() => r2.refresh(), /boom/);
  bad = false;
  assert.doesNotThrow(() => r2.refresh());
});

test('the sidebar: one tile per phone, and a nearby Android phone keeps its click', () => {
  const cables = [{ id: PIXEL, name: 'Pixel', os: 'android' }];
  const only = (tiles) => tiles.filter((t) => t.name === 'Pixel');
  const none = M.buildTiles({ cables });
  assert.deepStrictEqual([none.length, none[0].cable, none[0].state, none[0].os, none[0].action], [1, PIXEL, 'via', 'android', 'none']);
  const on = M.buildTiles({ peers: [{ id: PIXEL, name: 'Pixel', os: 'android', state: 'connected', connected: true, selected: true }], cables });
  assert.deepStrictEqual([on.length, on[0].cable, on[0].action], [1, undefined, 'select'], 'connected here: its own tile, nothing added');
  const via = M.buildTiles({ peers: [{ id: PIXEL, name: 'Pixel', os: 'android', state: 'via', via: ['Ryzen9'] }], cables });
  assert.deepStrictEqual([via.length, via[0].cable], [1, PIXEL], 'the tile that had no click opens it');
  const off = M.buildTiles({ peers: [{ id: PIXEL, name: 'Pixel', os: 'android', state: 'offline' }], cables });
  assert.deepStrictEqual([off.length, off[0].cable, off[0].forget], [1, PIXEL, [PIXEL]]);
  for (const d of [{ id: PIXEL, name: 'Pixel', os: 'android' }, { id: 'ble-1', name: 'Pixel', os: 'android' }, { id: PIXEL, name: 'Pixel', os: 'android', connecting: true }]) {
    const near = M.buildTiles({ phones: [d], cables });
    assert.deepStrictEqual([only(near).length, near[0].cable, near[0].action], [1, undefined, 'connect'], 'nearby: it connects here, as before');
  }
  const both = M.buildTiles({ phones: [{ id: PIXEL, name: 'Pixel', os: 'android' }], peers: [{ id: PIXEL, name: 'Pixel', os: 'android', state: 'via', via: ['Ryzen9'] }], cables });
  assert.strictEqual(only(both).length, 1);
  // An iPhone on a cable: as it was, with or without os.
  for (const c of [{ id: 'i', name: 'iPhone' }, { id: 'i', name: 'iPhone', os: 'ios' }]) {
    const near = M.buildTiles({ phones: [{ id: 'ble', name: 'iPhone', os: 'ios' }], cables: [c] });
    assert.deepStrictEqual([near.length, near[0].cable], [1, 'i']);
    const own = M.buildTiles({ cables: [c] });
    assert.deepStrictEqual([own[0].os, own[0].sub, own[0].name], ['ios', 'USB', 'iPhone']);
  }
  // An Android phone and an iPhone of one name stay two.
  const two = M.buildTiles({ peers: [{ id: 'i', name: 'Phone', os: 'ios', state: 'offline' }], cables: [{ id: PIXEL, name: 'Phone', os: 'android' }] });
  assert.deepStrictEqual(two.map((t) => [t.os, t.cable]).sort(), [['android', PIXEL], ['ios', undefined]]);
});

test('each phone-bridge needs what it needed, and a window of another computer\'s phone asks nothing of this one', () => {
  for (const os of ['mac']) {
    const src = read(os, 'mesh', 'phone-bridge.js');
    const need = src.slice(src.indexOf('const adbOnly ='), src.indexOf('return Modes.need('));
    assert.ok(need.length > 0, os);
    assert.match(need, /v\.kind === 'app' \|\| v\.kind === 'camera'/, os);
    assert.match(need, /!!audio\.micReceive/, os);
    assert.match(need, /this\.install && this\.install\.state === 'installing'/, os);
    assert.match(need, /this\.mirrorVia === 'adb' && views\.some\(\(v\) => v\.kind === 'screen' && v\.relay !== 'android'\)/, os);
    assert.match(need, os === 'mac' ? /this\.relayHeld > 0 && !this\.embeddedAdb\.active/ : /this\.relayHeld > 0\n/, os);
    const view = read(os, 'phoneview.js');
    assert.match(view, /relay: v\.relay \? \(v\.relay\.os === 'android' \? 'android' : 'ios'\) : '',/, os);
  }
  // The Mac's app panel is this phone's: a window of another computer's phone leaves it alone.
  assert.match(read('mac', 'phoneview.js'), /const relayed = !!v\.relay && v\.relay\.os === 'android';[^\n]*\n\s+if \(!relayed && !\[\.\.\.this\.views\.values\(\)\]\.some\(\(window\) => window\.screenOff\) && this\.appPanel\?\.toggle\(\)\)/);
});

test('each main.js: only direct phones are offered, the state push is guarded, and what was there stays', () => {
  for (const os of ['mac']) {
    const src = read(os, 'mesh', 'main.js');
    assert.match(src, /const \{ androidRelay, directPhone \} = require\('\.\.\/\.\.\/shared\/android-relay\.js'\);/, os);
    assert.match(src, /const direct = \(u\) => \{ const c = u\.link\.current; return !!c && c\.os === P\.OS\.ANDROID && directPhone\(c, u\.bridge\); \};/, os);
    assert.match(src, /\.filter\(direct\)\.map\(\(u\) => \(\{/, os);
    assert.match(src, /ready: \(\) => \(direct\(u\) && u\.bridge\.serial && u\.bridge\.state === 'ready' \? /, os);
    assert.match(src, /try \{ (svc\?\.android\?\.refresh\(\)|if \(android\) android\.refresh\(\)); \} catch \(e\) \{/, os);
    assert.strictEqual(src.split(os === 'mac' ? 'android?.refresh()' : 'android.refresh()').length, 2, `${os}: one call, in the queued push`);
    const push = src.slice(src.indexOf('function pushState()'), src.indexOf('function pushState()') + 600);
    assert.match(push, /if \(pushQueued\) return;\s+pushQueued = true;\s+setImmediate\(\(\) => \{\s+pushQueued = false;/, os);
    assert.ok(push.includes('android.refresh()') || push.includes('android?.refresh()'), os);
    assert.match(src, /onUsbScreen/, os);
    assert.match(src, /phonePhoto/, os);
    assert.match(src, /os: 'ios' \}\)\) : \[\]\), \.\.\.\((svc && svc\.android \? svc\.android|android \? android)\.screens\(\) : \[\]\)\]/, os);
  }
  const mac = read('mac', 'mesh', 'main.js');
  // The whole setupIpc({ ... }) argument, to its matching brace: the Mac menus and Settings added
  // keys past a fixed window, so a key passed late still counts (#261).
  const at = mac.indexOf('actions = setupIpc({');
  let depth = 0, quote = '', end = -1;
  for (let i = at < 0 ? -1 : mac.indexOf('{', at); i >= 0 && i < mac.length && end < 0; i++) {
    const c = mac[i];
    if (quote) { if (c === '\\') i += 1; else if (c === quote) quote = ''; }
    else if (c === '/' && mac[i + 1] === '/') { i = mac.indexOf('\n', i); if (i < 0) break; }
    else if (c === '"' || c === "'" || c === '`') quote = c;
    else if (c === '{') depth += 1;
    else if (c === '}' && --depth === 0) end = i + 1;
  }
  assert.ok(at >= 0 && end > 0 && mac[end] === ')', 'mac setupIpc object found and closed');
  const ipcMac = mac.slice(at, end);
  for (const k of ['iosScreen:', 'dbg:', 'applyLocalApi', 'devctl:', 'chats:', 'consent:', 'edges:', 'unlocker:', 'syncAction:', '...svc', 'phoneHub: loadHub', 'refreshPermissions', 'updates']) assert.ok(ipcMac.includes(k), `mac setupIpc ${k}`);
});

test('the Android screen relay stays independent of diagnostic log sharing', () => {
  const files = [
    ...['mac'].flatMap((os) => [[os, 'mesh', 'main.js'], [os, 'mesh', 'phone-bridge.js'], [os, 'phoneview.js']]),
    ['shared', 'android-relay.js'], ['shared', 'phone-relay.js'], ['shared', 'sidebar-model.js'],
  ];
  const relay = files.filter((f) => f[f.length - 1] !== 'main.js');
  for (const f of relay) assert.doesNotMatch(read(...f), /phone\.dbg|phone-debug|PHONE_DBG|debug\.log|DebugLog/, f.join('/'));
  for (const os of ['mac']) {
    const src = read(os, 'mesh', 'main.js');
    assert.match(src, /shared\/phone-debug\.js/, `${os}: Debug answers for a phone connected here`);
    assert.match(src, /startDebug\(\{/, `${os}: phone debug is wired beside the screen relay`);
  }
  const protocol = read('shared', 'protocol.js');
  assert.match(protocol, /PHONE_DBG:\s*'phone\.dbg'/);
  assert.match(protocol, /PHONE_DBG_GRANT:\s*'phone\.dbg\.grant'/);
  // The phone's log is authorized by the live grant DebugLog.kt publishes on the primary socket,
  // not by a phone.info capability: caps carries only what an older computer can act on, and a
  // legacy advertisement alone cannot authorize a read (shared/test/phone-debug.test.js).
  const android = (...p) => read('android', 'app', 'src', 'main', 'java', 'com', 'twindesk', 'android', ...p);
  assert.doesNotMatch(android('PhoneInfo.kt'), /debug\.log/);
  assert.match(android('DebugLog.kt'), /PHONE_DBG_GRANT/);
  assert.match(android('DebugLog.kt'), /fun onRequest\(/);
  assert.strictEqual(T.PHONE_SCREENS, 'phone.screens');
});

test('a window open from a computer that leaves this network closes: no more input, no more picture, adb let go', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  // What comes first after the route changed: each ends it, none is served.
  const NEXT = {
    'its input': ({ h }) => h.fire(T.IOS_INPUT, { key: KEY, op: 'button', b: 3 }, 'ryzen'),
    'a frame for it': ({ s }) => frame(s),
    'the picture\'s size': ({ s }) => s.emit('size', { width: 720, height: 1600 }),
    'its keyframe request': ({ h }) => want(h, KEY, 'ryzen', { sync: true }),
    'the state push': ({ r }) => r.refresh(),
  };
  for (const [how, leave] of Object.entries(LEAVES)) {
    for (const [what, next] of Object.entries(NEXT)) {
      const at = `${how}, then ${what}`;
      FakeSession.made.length = 0;
      const sessions = new Map([['ryzen', lan()]]);
      const h = hub(sessions);
      const p = phoneOf(PIXEL, 'Pixel');
      const r = androidRelay({ hub: h, phones: () => [p], Session: FakeSession, KeyState });
      r.refresh();
      want(h, KEY, 'ryzen');
      const s = FakeSession.made[0];
      s.emit('size', { width: 1080, height: 2400 });
      const res = get(h, KEY);
      assert.strictEqual(res.code, 200, at);
      h.fire(T.IOS_INPUT, { key: KEY, op: 'button', b: 3 }, 'ryzen');
      frame(s);
      assert.deepStrictEqual(s.calls.at(-1), ['tap', 3], `${at}: served on this network`);
      const before = res.chunks.length;
      assert.ok(before >= 2, at);
      // Its computer leaves this network while the window is open; no state push yet (but where it's the one tried).
      leave(sessions, 'ryzen');
      s.calls.length = 0;
      h.sent.length = 0;
      next({ h, s, r });
      assert.deepStrictEqual(ended(h, KEY, 'ryzen').map(([, m]) => m.error), [GONE], `${at}: the window is told, once`);
      assert.strictEqual(res.ended, true, `${at}: its stream ended`);
      h.fire(T.IOS_INPUT, { key: KEY, op: 'button', b: 3 }, 'ryzen');
      h.fire(T.IOS_INPUT, { key: KEY, op: 'touch', a: 0, x: 0.5, y: 0.5 }, 'ryzen');
      h.fire(T.IOS_INPUT, { key: KEY, op: 'key', code: 'KeyA', down: true }, 'ryzen');
      want(h, KEY, 'ryzen', { sync: true });
      frame(s);
      s.emit('size', { width: 720, height: 1600 });
      r.refresh();
      assert.deepStrictEqual(s.calls, [], `${at}: nothing more on the phone`);
      assert.strictEqual(res.chunks.length, before, `${at}: no more of its picture`);
      assert.strictEqual(get(h, KEY).code, 403, `${at}: its stream isn't taken again`);
      assert.strictEqual(ended(h, KEY, 'ryzen').length, 1, at);
      // The session is kept the while any is (a window from this network may take it), then let go with its adb.
      assert.strictEqual(p.holds, 1, at);
      t.mock.timers.tick(14999);
      assert.ok(!s.closed, at);
      t.mock.timers.tick(1);
      assert.ok(s.closed, `${at}: scrcpy let go`);
      assert.strictEqual(p.holds, 0, `${at}: adb let go`);
      assert.strictEqual(p.held, 1, `${at}: never held again`);
      assert.strictEqual(FakeSession.made.length, 1, at);
    }
  }
});

test('only the windows of the computer that left close: another computer\'s stays, and an iPhone\'s is as it was', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  FakeSession.made.length = 0;
  const K1 = '11'.repeat(16), K2 = '22'.repeat(16), K3 = '33'.repeat(16);
  const sessions = new Map([['ryzen', lan()], ['mini', lan('192.168.1.21')]]);
  const h = hub(sessions);
  const p = phoneOf(PIXEL, 'Pixel');
  const r = androidRelay({ hub: h, phones: () => [p], Session: FakeSession, KeyState });
  // An iPhone on our cable, as shared/ios-mesh.js adds it: a source that says nothing of routes.
  const ios = Object.assign(new EventEmitter(), { size: { width: 750, height: 1334 }, calls: [], tap: (k) => ios.calls.push(['tap', k]), simple: () => {} });
  let iosDone = 0;
  ScreenHost.of(h).add({ find: (id) => (id === 'iphone-0000-0001' ? 'udid' : ''), use: () => ios, current: () => ios, done: () => iosDone++ });
  r.refresh();
  want(h, K1, 'ryzen');
  want(h, K2, 'mini');
  want(h, K3, 'ryzen', { id: 'iphone-0000-0001', pull: true });
  const s = FakeSession.made[0];
  s.emit('size', { width: 1080, height: 2400 });
  const [r1, r2, r3] = [K1, K2, K3].map((k) => get(h, k));
  assert.deepStrictEqual([r1.code, r2.code, r3.code], [200, 200, 200]);
  assert.strictEqual(p.holds, 1);
  LEAVES['onto Tailscale'](sessions, 'ryzen');
  h.sent.length = 0;
  r.refresh();
  assert.deepStrictEqual(ended(h, K1, 'ryzen').map(([, m]) => m.error), [GONE]);
  assert.strictEqual(r1.ended, true);
  assert.deepStrictEqual([ended(h, K2, 'mini').length, ended(h, K3, 'ryzen').length], [0, 0], 'no other window closed');
  assert.ok(!r2.ended && !r3.ended);
  // The other computer's window: its input and picture as before.
  const n2 = r2.chunks.length;
  s.calls.length = 0;
  h.fire(T.IOS_INPUT, { key: K1, op: 'button', b: 4 }, 'ryzen');
  h.fire(T.IOS_INPUT, { key: K2, op: 'button', b: 3 }, 'mini');
  frame(s);
  assert.deepStrictEqual(s.calls, [['tap', 3]]);
  assert.strictEqual(r2.chunks.length, n2 + 1);
  // The iPhone's, from the computer now on Tailscale: nothing of it changed.
  const n3 = r3.chunks.length;
  h.fire(T.IOS_INPUT, { key: K3, op: 'button', b: 3 }, 'ryzen');
  ios.emit('video', { key: true, pts: 1, data: Buffer.from([9]) });
  assert.deepStrictEqual(ios.calls, [['tap', 3]]);
  assert.strictEqual(r3.chunks.length, n3 + 1);
  assert.strictEqual(iosDone, 0);
  // The phone's session and its adb: held while the window from this network is open, let go after it.
  t.mock.timers.tick(60000);
  assert.ok(!s.closed);
  assert.strictEqual(p.holds, 1);
  h.fire(T.IOS_SCREEN_WANT, { on: false, key: K2 }, 'mini');
  t.mock.timers.tick(15000);
  assert.ok(s.closed);
  assert.strictEqual(p.holds, 0);
  assert.strictEqual(p.held, 1);
});

test('off this network nothing is started or taken up again between state pushes', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  for (const [how, leave] of Object.entries(LEAVES)) {
    // Asked on this network, its stream fetched after the route changed: refused, the phone not touched.
    FakeSession.made.length = 0;
    let sessions = new Map([['ryzen', lan()]]);
    let h = hub(sessions);
    let p = phoneOf(PIXEL, 'Pixel');
    androidRelay({ hub: h, phones: () => [p], Session: FakeSession, KeyState });
    want(h, KEY, 'ryzen');
    let s = FakeSession.made[0];
    leave(sessions, 'ryzen');
    assert.strictEqual(get(h, KEY).code, 403, how);
    assert.deepStrictEqual(ended(h, KEY, 'ryzen').map(([, m]) => m.error), [GONE], how);
    assert.deepStrictEqual(s.calls, [], `${how}: no keyframe asked of the phone`);
    want(h, 'ef'.repeat(16), 'ryzen');
    assert.strictEqual(FakeSession.made.length, 1, `${how}: a new window is refused`);
    assert.strictEqual(p.held, 1, how);
    t.mock.timers.tick(15000);
    assert.ok(s.closed, how);
    assert.strictEqual(p.holds, 0, how);

    // The phone's session ended under an open window (it's started again for one on this network):
    // not for one whose computer left it, and adb isn't held again.
    FakeSession.made.length = 0;
    sessions = new Map([['ryzen', lan()]]);
    h = hub(sessions);
    p = phoneOf(PIXEL, 'Pixel');
    androidRelay({ hub: h, phones: () => [p], Session: FakeSession, KeyState });
    want(h, KEY, 'ryzen');
    s = FakeSession.made[0];
    const res = get(h, KEY);
    leave(sessions, 'ryzen');
    s.emit('closed', 'gone');
    assert.strictEqual(p.holds, 0, how);
    t.mock.timers.tick(500);
    assert.strictEqual(FakeSession.made.length, 1, `${how}: no session started again`);
    assert.strictEqual(p.held, 1, `${how}: adb not held again`);
    assert.deepStrictEqual(ended(h, KEY, 'ryzen').map(([, m]) => m.error), [GONE], how);
    assert.strictEqual(res.ended, true, how);
    t.mock.timers.tick(60000);
    assert.strictEqual(p.holds, 0, how);
    assert.strictEqual(FakeSession.made.length, 1, how);
  }
});

test('a window here of a phone on a computer that leaves this network closes, and nothing more goes there', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const FAR = 'android-far-0001';
  const host = (address = '192.168.1.30') => ({ connected: true, peerOs: 'win', transport: 'wifi', _fxSession: () => ({ host: true, address }) }); // it sends the picture: nothing dialled here
  const OFF = {
    'onto Tailscale': (m) => m.set('away', host('100.100.1.1')),
    'onto Bluetooth': (m) => m.set('away', { ...host(), transport: 'ble' }),
    'its session down': (m) => m.set('away', { ...host(), connected: false }),
    'gone': (m) => m.delete('away'),
  };
  const USE = {
    'a click': (v) => v.tap(3),
    'a touch': (v) => v.touch(0, -2, 10, 10, 100, 100),
    'a key': (v) => v.keyCode('KeyA', true),
    'a keyframe request': (v) => v.simple(17),
    'a panel': (v) => v.simple(5),
    'the state push': (v, r) => r.refresh(),
  };
  const inputs = (h) => h.sent.filter(([, m]) => m.t === T.IOS_INPUT || (m.t === T.IOS_SCREEN_WANT && m.on !== false));
  for (const [how, leave] of Object.entries(OFF)) {
    for (const [what, use] of Object.entries(USE)) {
      const at = `${how}, then ${what}`;
      const sessions = new Map([['away', host()]]);
      const h = hub(sessions);
      const r = androidRelay({ hub: h, phones: () => [], Session: FakeSession, KeyState });
      h.fire(T.PHONE_SCREENS, { phones: [{ id: FAR, name: 'Far' }] }, 'away');
      const v = r.makeRelay(r.cableFor(FAR).relay);
      assert.ok(v instanceof RelayScreen, at);
      assert.strictEqual(v.os, 'android', at);
      const closed = [];
      v.on('closed', (why, meta) => closed.push([why, meta && meta.messageKey]));
      const started = v.start();
      h.fire(T.IOS_SCREEN_STATE, { key: v.secret, on: true }, 'away');
      await started;
      v.tap(3);
      assert.deepStrictEqual(h.sent.at(-1), ['away', { t: T.IOS_INPUT, id: FAR, key: v.secret, op: 'button', b: 3 }], `${at}: used on this network`);
      r.refresh();
      assert.ok(!v.closed, `${at}: a state push on this network leaves it open`);
      leave(sessions);
      h.sent.length = 0;
      use(v, r);
      assert.strictEqual(v.closed, true, at);
      assert.deepStrictEqual(closed, [[GONE, GONE]], at);
      v.tap(3);
      v.touch(0, -2, 10, 10, 100, 100);
      v.keyCode('KeyA', true);
      v.simple(17);
      v.simple(5);
      r.refresh();
      assert.deepStrictEqual(inputs(h), [], `${at}: no input or request went there`);
      assert.deepStrictEqual(h.sent.filter(([, m]) => m.t === T.IOS_SCREEN_WANT), [['away', { t: T.IOS_SCREEN_WANT, on: false, key: v.secret }]], `${at}: it's told once that it's not shown`);
      assert.ok(!live.has(v.secret), `${at}: its stream isn't taken any more`);
      // And none is opened that way while it's off this network.
      h.sent.length = 0;
      const again = r.makeRelay({ host: 'away', id: FAR, os: 'android' });
      await assert.rejects(again.start(), { 'onto Tailscale': /isn’t on this computer any more/, 'onto Bluetooth': /^Error: Screens need Wi-Fi/ }[how] || /The computer the phone is on isn’t connected/, at);
      assert.deepStrictEqual(h.sent, [], `${at}: nothing asked of it`);
      assert.ok(!live.has(again.secret), at);
      // One closed before it started (its computer left meanwhile) isn't started after.
      sessions.set('away', host());
      await assert.rejects(v.start(), /isn’t on this computer any more/, at);
      assert.deepStrictEqual(h.sent, [], at);
    }
  }
});
