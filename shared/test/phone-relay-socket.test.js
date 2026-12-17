// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The socket a phone relay's want and input arrived on (shared/phone-relay.js, ScreenHost): only the
// one its session sends on now is heard. A replaced socket opens nothing and delivers nothing; a
// message with no ws at all (inject) is not checked, as before.
// Run with: node --test shared/test/phone-relay-socket.test.js
'use strict';

const assert = require('assert');
const { EventEmitter } = require('events');
const { test } = require('node:test');

const P = require('../protocol.js');
const { ScreenHost } = require('../phone-relay.js');
const { HEADER } = require('../nativescreen.js');

const T = P.T;
const KEY_A = 'ab'.repeat(16);
const KEY_B = 'cd'.repeat(16);
const KEY_C = 'ef'.repeat(16);

function bus() {
  const handlers = new Map();
  const sent = [];
  return {
    sent,
    on: (t, fn) => { if (!handlers.has(t)) handlers.set(t, []); handlers.get(t).push(fn); },
    send: (to, m) => { sent.push([to, m]); return true; },
    // As the mesh hub calls a bus handler: (msg, fromId, source, ws).
    fire: (t, m, from, source, ws) => { for (const fn of handlers.get(t) || []) fn(m, from, source, ws); },
  };
}

function iosSession() {
  const s = new EventEmitter();
  s.calls = [];
  s.size = { width: 750, height: 1334 };
  s.touch = (a, p, x, y) => s.calls.push(['touch', a, x, y]);
  s.scroll = (x, y, w, h, hs, vs) => s.calls.push(['scroll', hs, vs]);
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

function host(sessions) {
  const b = bus();
  const s = iosSession();
  const used = [];
  new ScreenHost({ hub: { bus: b, sessions } }).add({
    find: (id) => (id === 'ios-usb-1' ? 'UDID1' : ''),
    use: (u) => { used.push(['use', u]); return s; },
    current: () => s,
    done: (u) => used.push(['done', u]),
  });
  return { h: ScreenHost.active, b, s, used };
}

test('a live outbound socket, and no ws at all, still open a view and deliver input', () => {
  const live = { readyState: 1 };
  const { h, b, s } = host(new Map([['ryzen', { outbound: () => live }]]));

  b.fire(T.IOS_SCREEN_WANT, { on: true, id: 'ios-usb-1', key: KEY_A, pull: true }, 'ryzen', live, live);
  assert.strictEqual(h.viewers.size, 1);
  const res = sink();
  assert.strictEqual(h.request({ url: '/twindesk/iosscreen', method: 'GET', headers: { [HEADER]: KEY_A } }, res), true);
  assert.strictEqual(res.code, 200);
  s.calls.length = 0;
  b.fire(T.IOS_INPUT, { key: KEY_A, op: 'touch', a: 0, x: 0.5, y: 0.5 }, 'ryzen', live, live);
  assert.deepStrictEqual(s.calls, [['touch', 0, 0.5, 0.5]]);

  // No ws (an injected message): the handlers run as they did before the check.
  b.fire(T.IOS_SCREEN_WANT, { on: true, id: 'ios-usb-1', key: KEY_B, pull: true }, 'ryzen');
  assert.strictEqual(h.viewers.size, 2);
  s.calls.length = 0;
  b.fire(T.IOS_INPUT, { key: KEY_B, op: 'key', code: 'KeyA', down: true }, 'ryzen');
  assert.deepStrictEqual(s.calls, [['key', 'KeyA', true]]);
});

test('a ws that is not the session\'s outbound socket opens nothing and delivers nothing', () => {
  const live = { readyState: 1 };
  const other = { readyState: 1 };
  let out = live;
  const { h, b, s } = host(new Map([['ryzen', { outbound: () => out }]]));

  b.fire(T.IOS_SCREEN_WANT, { on: true, id: 'ios-usb-1', key: KEY_C, pull: true }, 'ryzen', other, other);
  assert.strictEqual(h.viewers.size, 0);
  assert.deepStrictEqual(b.sent, []);

  b.fire(T.IOS_SCREEN_WANT, { on: true, id: 'ios-usb-1', key: KEY_A, pull: true }, 'ryzen', live, live);
  assert.strictEqual(h.viewers.size, 1);
  s.calls.length = 0;
  b.fire(T.IOS_INPUT, { key: KEY_A, op: 'touch', a: 0, x: 0.5, y: 0.5 }, 'ryzen', other, other);
  assert.deepStrictEqual(s.calls, []);

  // The session's outbound socket is replaced: the old one carries nothing, the new one does.
  out = other;
  b.fire(T.IOS_INPUT, { key: KEY_A, op: 'button', b: 3 }, 'ryzen', live, live);
  assert.deepStrictEqual(s.calls, []);
  b.fire(T.IOS_INPUT, { key: KEY_A, op: 'button', b: 3 }, 'ryzen', other, other);
  assert.deepStrictEqual(s.calls, [['tap', 3]]);

  // Its off from a socket that is not the live one does not close it.
  b.fire(T.IOS_SCREEN_WANT, { on: false, key: KEY_A }, 'ryzen', live, live);
  assert.strictEqual(h.viewers.size, 1);
  b.fire(T.IOS_SCREEN_WANT, { on: false, key: KEY_A }, 'ryzen', other, other);
  assert.strictEqual(h.viewers.size, 0);
});
