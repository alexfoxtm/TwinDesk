// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/ws-close-info.js: watch keeps the opened time, a matching uppercase socket error code
// (anything else is '-') and a peer end; mark keeps the first cause; log writes one line per ws
// with the code's name, yes/no for the peer text, the cause, the route, and elapsed up/rx.
// Run with: node shared/test/ws-close-info.js
'use strict';

const assert = require('assert');
const EventEmitter = require('events');
const { watch, mark, log } = require('../ws-close-info.js');

function wsWith(props = {}) {
  return Object.assign(new EventEmitter(), props);
}

// Only the two events watch subscribes to. No real socket, no connection.
function socketWithOnce() {
  const handlers = new Map();
  return {
    once(event, fn) {
      if (!handlers.has(event)) handlers.set(event, []);
      handlers.get(event).push(fn);
    },
    emit(event, value) {
      for (const fn of handlers.get(event) || []) fn(value);
    },
  };
}

function watched(now, props = {}) {
  const ws = wsWith(props);
  const socket = socketWithOnce();
  watch(ws, socket, now);
  return { ws, socket };
}

// Capture the close line(s) one call writes, and always restore console.log.
function lines(run) {
  const out = [];
  const original = console.log;
  console.log = (...args) => out.push(args.join(' '));
  try { run(); } finally { console.log = original; }
  return out;
}

function expectLine(ws, args, expected) {
  assert.deepStrictEqual(lines(() => log(ws, ...args)), [expected]);
}

// watch stores the opened time, and up is measured from it.
{
  const { ws } = watched(1000);
  expectLine(ws, [1000, '', 1250],
    '[server] session socket closed code=1000 reason=normal peerText=no by=close-frame tcp=- ws=- via=lan up=250ms rx=-');
}

// A matching uppercase socket error code is kept; peer end is remembered.
{
  const { ws, socket } = watched(0);
  socket.emit('error', { code: 'ECONNRESET' });
  socket.emit('end');
  expectLine(ws, [1006, '', 10],
    '[server] session socket closed code=1006 reason=abnormal peerText=no by=socket-error tcp=ECONNRESET ws=- via=lan up=10ms rx=-');
}

// A lowercase or empty code is stored as '-'.
for (const code of ['econnreset', '']) {
  const { ws, socket } = watched(0);
  socket.emit('error', { code });
  expectLine(ws, [1006, '', 0],
    '[server] session socket closed code=1006 reason=abnormal peerText=no by=socket-error tcp=- ws=- via=lan up=0ms rx=-');
}

// Peer end alone is peer-fin.
{
  const { ws, socket } = watched(0);
  socket.emit('end');
  expectLine(ws, [1006, '', 5],
    '[server] session socket closed code=1006 reason=abnormal peerText=no by=peer-fin tcp=- ws=- via=lan up=5ms rx=-');
}

// A ws error is kept too.
{
  const { ws } = watched(0);
  ws.emit('error', { code: 'EPIPE' });
  expectLine(ws, [1006, '', 0],
    '[server] session socket closed code=1006 reason=abnormal peerText=no by=ws-error tcp=- ws=EPIPE via=lan up=0ms rx=-');
}

// mark keeps the first cause; a second mark does not replace it.
{
  const { ws } = watched(0);
  mark(ws, 'first');
  mark(ws, 'second');
  expectLine(ws, [1006, '', 0],
    '[server] session socket closed code=1006 reason=abnormal peerText=no by=first tcp=- ws=- via=lan up=0ms rx=-');
}

// The marked cause wins over an observed socket error.
{
  const { ws, socket } = watched(0);
  socket.emit('error', { code: 'ECONNRESET' });
  mark(ws, 'marked');
  expectLine(ws, [1006, '', 0],
    '[server] session socket closed code=1006 reason=abnormal peerText=no by=marked tcp=ECONNRESET ws=- via=lan up=0ms rx=-');
}

// One line per ws: the second log prints nothing.
{
  const { ws } = watched(0);
  assert.deepStrictEqual(lines(() => { log(ws, 1000, '', 0); log(ws, 1001, '', 0); }), [
    '[server] session socket closed code=1000 reason=normal peerText=no by=close-frame tcp=- ws=- via=lan up=0ms rx=-',
  ]);
}

// An unknown close code has reason '-'; 1005 is not a framed cause.
{
  const { ws } = watched(0);
  expectLine(ws, [4000, '', 0],
    '[server] session socket closed code=4000 reason=- peerText=no by=close-frame tcp=- ws=- via=lan up=0ms rx=-');
}
{
  const { ws } = watched(0);
  expectLine(ws, [1005, '', 0],
    '[server] session socket closed code=1005 reason=no-status peerText=no by=transport tcp=- ws=- via=lan up=0ms rx=-');
}

// Peer text is recorded as yes/no, and the text itself is not logged.
{
  const { ws } = watched(0);
  const out = lines(() => log(ws, 1000, 'peer said bye', 0));
  assert.deepStrictEqual(out, [
    '[server] session socket closed code=1000 reason=normal peerText=yes by=close-frame tcp=- ws=- via=lan up=0ms rx=-',
  ]);
  assert.ok(!out[0].includes('peer said bye'));
}

// via: transport first, then Tailnet.isTailnet(address), then loopback, else lan.
function expectVia(props, expected) {
  const { ws } = watched(0, props);
  assert.deepStrictEqual(lines(() => log(ws, 1000, '', 0)), [
    `[server] session socket closed code=1000 reason=normal peerText=no by=close-frame tcp=- ws=- via=${expected} up=0ms rx=-`,
  ]);
}
expectVia({ transport: 'embedded-tailnet', address: '192.168.1.5' }, 'embedded-tailscale');
expectVia({ transport: 'ble', address: '100.64.0.1' }, 'bluetooth');
expectVia({ address: '100.64.0.1' }, 'tailscale');
expectVia({ address: '100.127.255.255' }, 'tailscale');
expectVia({ address: '100.63.0.1' }, 'lan');
expectVia({ address: '100.128.0.1' }, 'lan');
expectVia({ address: 'fd7a:115c:a1e0::1' }, 'tailscale');
expectVia({ address: '127.0.0.1' }, 'loopback');
expectVia({ address: '::1' }, 'loopback');
expectVia({ address: '192.168.1.5' }, 'lan');

// up and rx print elapsed milliseconds, or '-' when the timestamp is not finite.
{
  const ws = wsWith();
  expectLine(ws, [1000, '', 1000],
    '[server] session socket closed code=1000 reason=normal peerText=no by=close-frame tcp=- ws=- via=lan up=- rx=-');
}
{
  const { ws } = watched(Infinity);
  expectLine(ws, [1000, '', 0],
    '[server] session socket closed code=1000 reason=normal peerText=no by=close-frame tcp=- ws=- via=lan up=- rx=-');
}
{
  const { ws } = watched(0, { lastRx: 500 });
  expectLine(ws, [1000, '', 900],
    '[server] session socket closed code=1000 reason=normal peerText=no by=close-frame tcp=- ws=- via=lan up=900ms rx=400ms');
}
{
  const { ws } = watched(0, { lastRx: 2000 });
  expectLine(ws, [1000, '', 1000],
    '[server] session socket closed code=1000 reason=normal peerText=no by=close-frame tcp=- ws=- via=lan up=1000ms rx=0ms');
}
{
  const { ws } = watched(0, { lastRx: Infinity });
  expectLine(ws, [1000, '', 0],
    '[server] session socket closed code=1000 reason=normal peerText=no by=close-frame tcp=- ws=- via=lan up=0ms rx=-');
}

console.log('ws-close: ok');
