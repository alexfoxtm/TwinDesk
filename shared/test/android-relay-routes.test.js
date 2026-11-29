// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// TwinDesk's own around shared/android-relay.js: an Android phone's screen goes to the mesh only on the
// routes where it's the same as upstream's. A phone on the Mac's embedded route, on Tailscale or on
// Bluetooth is neither offered nor served, and its adb is never held for the mesh; a computer on
// Tailscale or Bluetooth is told nothing, isn't shown and is refused. The sidebar gets no second tile
// and a nearby phone keeps its click; the state push is never re-entered; what each phone-bridge needed
// before is still needed; none of the phone log (held back) came with it.
// Run with: node --test shared/test/android-relay-routes.test.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { EventEmitter } = require('events');
const { test } = require('node:test');

const P = require('../protocol.js');
const { androidRelay, directPhone, directComputer } = require('../android-relay.js');
const { ScreenHost } = require('../phone-relay.js');
const M = require('../sidebar-model.js');
const { KeyState } = require('../../linux/android-keys.js');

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
  constructor() { super(); this.closed = false; FakeSession.made.push(this); }
  start() { return Promise.resolve(); }
  stop() { this.closed = true; }
}
FakeSession.made = [];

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
  for (const os of ['mac', 'linux', 'windows']) {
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
  for (const os of ['mac', 'linux', 'windows']) {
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
  const ipcMac = mac.slice(mac.indexOf('actions = setupIpc({'), mac.indexOf('actions = setupIpc({') + 900);
  for (const k of ['iosScreen:', 'dbg:', 'applyLocalApi', 'devctl:', 'chats:', 'consent:', 'edges:', 'manage:', 'unlocker:', 'syncAction:', '...svc', 'phoneHub: loadHub', 'refreshPermissions', 'updates']) assert.ok(ipcMac.includes(k), `mac setupIpc ${k}`);
  for (const os of ['linux', 'windows']) {
    const src = read(os, 'mesh', 'main.js');
    const ipc = src.slice(src.indexOf('const ipc = setupIpc({'), src.indexOf('const ipc = setupIpc({') + 2200);
    for (const k of ['iosScreen:', 'batteryAlerts', 'takePhoto:', 'scanDocument:', 'loadDrive', 'clearFiles:', 'history:', 'dbg:']) assert.ok(ipc.includes(k), `${os} setupIpc ${k}`);
  }
});

test('the phone log (held back) did not come with the screen', () => {
  for (const f of ['phone-debug.js', path.join('test', 'phone-debug.test.js')]) assert.ok(!fs.existsSync(path.join(ROOT, 'shared', f)), f);
  assert.ok(!fs.existsSync(path.join(ROOT, 'android', 'app', 'src', 'main', 'java', 'com', 'twindesk', 'android', 'DebugLog.kt')));
  const files = [
    ...['mac', 'linux', 'windows'].flatMap((os) => [[os, 'mesh', 'main.js'], [os, 'mesh', 'phone-bridge.js'], [os, 'phoneview.js']]),
    ['shared', 'android-relay.js'], ['shared', 'phone-relay.js'], ['shared', 'protocol.js'], ['shared', 'sidebar-model.js'],
  ];
  for (const f of files) assert.doesNotMatch(read(...f), /phone\.dbg|phone-debug|PHONE_DBG|debug\.log|DebugLog/, f.join('/'));
  assert.strictEqual(T.PHONE_SCREENS, 'phone.screens');
  assert.ok(!Object.values(T).some((v) => /^phone\.dbg/.test(v)));
});
