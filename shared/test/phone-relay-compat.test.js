// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/phone-relay.js took over from shared/ios-relay.js. A computer of the earlier build still
// speaks the old module's wire: these cases pin what it sends and what it understands, so an iPhone
// on a cable keeps relaying between the two builds in both directions.
// Run with: node --test shared/test/phone-relay-compat.test.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { EventEmitter } = require('events');
const { test } = require('node:test');

const P = require('../protocol.js');
const { RelayScreen, ScreenHost, PULL } = require('../phone-relay.js');
const { HEADER, PATH, live } = require('../nativescreen.js');

const ROOT = path.join(__dirname, '..', '..');
const KEY = 'ab'.repeat(16);

function bus() {
  const handlers = new Map();
  const sent = [];
  return {
    sent,
    handlers,
    on: (t, fn) => { if (!handlers.has(t)) handlers.set(t, []); handlers.get(t).push(fn); },
    send: (to, m) => { sent.push([to, m]); return true; },
    fire: (t, m, from) => { for (const fn of handlers.get(t) || []) fn(m, from); },
  };
}

function iosSession() {
  const s = new EventEmitter();
  s.calls = [];
  s.size = { width: 750, height: 1334 };
  s.closed = false;
  s.touch = (a, p, x, y, w, h) => s.calls.push(['touch', a, p, x, y, w, h]);
  s.scroll = (x, y, w, h, hs, vs) => s.calls.push(['scroll', x, y, hs, vs]);
  s.keyCode = (c, d) => s.calls.push(['key', c, d]);
  s.tap = (k) => s.calls.push(['tap', k]);
  s.simple = (t) => s.calls.push(['simple', t]);
  return s;
}

function sink() {
  const out = new EventEmitter();
  out.chunks = [];
  out.writableLength = 0;
  out.write = (b) => out.chunks.push(Buffer.from(b));
  out.end = () => { out.ended = true; };
  out.writeHead = (code) => { out.code = code; };
  return out;
}

test('the wire names and paths are the earlier build\'s', () => {
  assert.strictEqual(P.T.IOS_SCREEN_WANT, 'ios.screen.want');
  assert.strictEqual(P.T.IOS_SCREEN_STATE, 'ios.screen.state');
  assert.strictEqual(P.T.IOS_INPUT, 'ios.input');
  assert.strictEqual(PULL, '/twindesk/iosscreen');
  assert.strictEqual(PATH, '/twindesk/mirror');
  assert.strictEqual(HEADER, 'x-twindesk-mirror');
});

test('an earlier build\'s viewer is served: its want, its GET, its input, its off', () => {
  const b = bus();
  const s = iosSession();
  const used = [];
  const h = new ScreenHost({ hub: { bus: b, sessions: new Map() } }).add({
    find: (id) => (id === 'ios-usb-1' ? 'UDID1' : ''),
    use: (u) => { used.push(['use', u]); return s; },
    current: () => s,
    done: (u) => used.push(['done', u]),
  });
  // Exactly what ios-relay.js's IosRelayScreen sent.
  b.fire('ios.screen.want', { t: 'ios.screen.want', on: true, id: 'ios-usb-1', key: KEY, pull: true }, 'old');
  const res = sink();
  assert.strictEqual(h.request({ url: '/twindesk/iosscreen', method: 'GET', headers: { 'x-twindesk-mirror': KEY } }, res), true);
  assert.strictEqual(res.code, 200);
  assert.deepStrictEqual(b.sent.at(-1), ['old', { t: 'ios.screen.state', key: KEY, on: true }]);
  s.calls.length = 0;
  b.fire('ios.input', { t: 'ios.input', id: 'ios-usb-1', key: KEY, op: 'touch', a: 0, x: 0.25, y: 0.75 }, 'old');
  b.fire('ios.input', { t: 'ios.input', id: 'ios-usb-1', key: KEY, op: 'scroll', x: 0.5, y: 0.5, hs: 0, vs: -1 }, 'old');
  b.fire('ios.input', { t: 'ios.input', id: 'ios-usb-1', key: KEY, op: 'key', code: 'KeyA', down: true }, 'old');
  b.fire('ios.input', { t: 'ios.input', id: 'ios-usb-1', key: KEY, op: 'button', b: 3 }, 'old');
  assert.deepStrictEqual(s.calls, [
    ['touch', 0, -1, 0.25, 0.75, 1, 1], ['scroll', 0.5, 0.5, 0, -1], ['key', 'KeyA', true], ['tap', 3],
  ], 'an iPhone takes 0…1 of the picture, as it did');
  b.fire('ios.screen.want', { t: 'ios.screen.want', on: true, key: KEY, sync: true }, 'old');
  assert.deepStrictEqual(s.calls.at(-1), ['simple', 17]);
  b.fire('ios.screen.want', { t: 'ios.screen.want', on: false, key: KEY }, 'old');
  assert.deepStrictEqual(used, [['use', 'UDID1'], ['done', 'UDID1']]);
  assert.deepStrictEqual(b.sent.at(-1), ['old', { t: 'ios.screen.state', key: KEY, on: false }]);
});

test('an iPhone\'s window sends an earlier build\'s host only what that host knows', () => {
  const b = bus();
  const r = new RelayScreen({ hub: { bus: b, sessions: new Map() }, host: 'old', id: 'ios-usb-1' });
  assert.strictEqual(r.os, 'ios', 'no os given: an iPhone, as every relay was');
  r.touch(0, -2, 375, 667, 750, 1334);
  r.touch(1, -2, 375, 667, 750, 1334);
  r.scroll(375, 667, 750, 1334, 0, 1);
  r.keyCode('KeyB', true);
  r.tap(3);
  r.simple(17);
  const before = b.sent.length;
  // What only an Android phone's relay takes: never sent for an iPhone.
  r.backOrScreenOn(0);
  r.setDisplayPower(false);
  for (const type of [5, 6, 7, 11]) r.simple(type);
  r.key(0, 4, 0);
  r.text('x');
  assert.strictEqual(b.sent.length, before);
  assert.deepStrictEqual(b.sent.map(([to, m]) => [to, m.t, m.op || (m.sync ? 'sync' : '')]), [
    ['old', 'ios.input', 'touch'], ['old', 'ios.input', 'touch'], ['old', 'ios.input', 'scroll'],
    ['old', 'ios.input', 'key'], ['old', 'ios.input', 'button'], ['old', 'ios.screen.want', 'sync'],
  ]);
  r.stop();
  assert.deepStrictEqual(b.sent.at(-1), ['old', { t: 'ios.screen.want', on: false, key: r.secret }]);
});

test('an earlier build\'s host answers: on starts the window, its own error text ends it', async () => {
  const b = bus();
  const sessions = new Map([['old', { connected: true, transport: 'wifi', _fxSession: () => ({ host: true }) }]]);
  const hub = { bus: b, sessions };
  new ScreenHost({ hub }); // registers the state handler, as iosMesh does through ScreenHost.of
  const r = new RelayScreen({ hub, host: 'old', id: 'ios-usb-1' });
  const started = r.start();
  assert.deepStrictEqual(b.sent.at(-1), ['old', { t: 'ios.screen.want', on: true, id: 'ios-usb-1', key: r.secret, pull: false }]);
  assert.strictEqual(live.get(r.secret), r, 'the host POSTs the picture to /twindesk/mirror with this key');
  b.fire('ios.screen.state', { t: 'ios.screen.state', key: r.secret, on: true }, 'old');
  await started;
  r.stop();

  const r2 = new RelayScreen({ hub, host: 'old', id: 'ios-usb-2' });
  const closed = [];
  r2.on('closed', (why, meta) => closed.push([why, meta && meta.messageKey]));
  const failing = r2.start();
  b.fire('ios.screen.state', { t: 'ios.screen.state', key: r2.secret, on: false, error: 'The iPhone isn’t on this Mac’s cable any more' }, 'old');
  await assert.rejects(failing, /isn’t on this Mac’s cable any more/);
  assert.deepStrictEqual(closed, [['The iPhone isn’t on this Mac’s cable any more', 'The iPhone isn’t on this Mac’s cable any more']]);
});

test('one host per hub, however many kinds of phone it serves', () => {
  const b = bus();
  const hub = { bus: b, sessions: new Map(), on() {} };
  const a = ScreenHost.of(hub);
  assert.strictEqual(ScreenHost.of(hub), a);
  assert.strictEqual(ScreenHost.active, a, 'mesh/server.js routes the GET to this one');
  a.add({ find: () => '' }).add({ find: () => '' });
  for (const t of ['ios.screen.want', 'ios.input', 'ios.screen.state']) assert.strictEqual(b.handlers.get(t).length, 1, t);
  const other = ScreenHost.of({ bus: bus(), sessions: new Map() });
  assert.notStrictEqual(other, a);
});

test('nothing asks for the old module; every session server routes the GET to the new host first', () => {
  for (const os of ['mac', 'linux', 'windows']) {
    const src = fs.readFileSync(path.join(ROOT, os, 'mesh', 'server.js'), 'utf8');
    const relay = src.indexOf("require('../../shared/phone-relay.js').ScreenHost.active?.request(req, res)");
    const native = src.indexOf("require('../../shared/nativescreen.js').NativeScreen.request(req, res)");
    assert.ok(relay > 0 && native > relay, `${os}/mesh/server.js`);
  }
  assert.ok(!fs.existsSync(path.join(ROOT, 'shared', 'ios-relay.js')));
  const mesh = fs.readFileSync(path.join(ROOT, 'shared', 'ios-mesh.js'), 'utf8');
  assert.match(mesh, /require\('\.\/phone-relay\.js'\)/);
  assert.match(mesh, /new RelayScreen\(\{ hub, host: r\.host, id: r\.id, os: 'ios' \}\)/);
  assert.doesNotMatch(mesh, /ios-relay|IosScreenHost|IosRelayScreen/);
});
