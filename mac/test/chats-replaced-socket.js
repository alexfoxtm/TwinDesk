// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Chats messages from the phone: mac/main.js gives shared/chats.js a link whose t: arm must
// deliver only the live session's primary socket. A newer client replaces the old context, a
// resumed session keeps the old socket as a fallback, and both drop the ctx the old arm threw
// away: a picture message from either then ignored the socket it came from. Messages the app
// injects itself carry no ws and are still decided by the live context.
// Slices just that arm out of main.js; no Electron and no mac/main.js require.
// Run with: node mac/test/chats-replaced-socket.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const main = fs.readFileSync(path.join(__dirname, '../main.js'), 'utf8');
const chats = main.indexOf('svc.chats = new Chats({ link: {');
assert.ok(chats >= 0, 'the chats facade link');
const start = main.indexOf('on: (ev, fn) => ', chats);
const end = main.indexOf('send: (m)', start);
assert.ok(start > chats && end > start, 'the chats link.on');

function load() {
  const handlers = new Map();
  const peer = {
    current: null,
    on(ev, fn) { handlers.set(ev, fn); return peer; },
  };
  const src = main.slice(start + 'on: '.length, end).trim().replace(/,$/, '');
  const on = vm.runInNewContext(src, { peer });
  const got = [];
  on('chat.conv', (m, ws) => got.push([m, ws]));
  return { peer, handlers, got, fire: (m, ctx, ws) => handlers.get('t:chat.conv')(m, ctx, ws) };
}

const WS = { id: 'primary' };
const OLD = { id: 'fallback' };

// The live session's primary socket is heard, and carries its ws through.
{
  const f = load();
  const live = { deviceId: 'phone', ws: WS };
  f.peer.current = live;
  const m = { t: 'chat.conv' };
  f.fire(m, live, WS);
  assert.deepStrictEqual(f.got, [[m, WS]], 'the live primary socket is heard');
}

// A resumed session's fallback socket (the same context, the old ws) is not the live primary.
{
  const f = load();
  const live = { deviceId: 'phone', ws: WS };
  f.peer.current = live;
  f.fire({}, live, OLD);
  assert.deepStrictEqual(f.got, [], 'a carried fallback socket is not heard');
}

// No ws: the app's own message, still decided by the live context.
{
  const f = load();
  const live = { deviceId: 'phone', ws: WS };
  f.peer.current = live;
  const m = { t: 'chat.conv' };
  f.fire(m, live);
  assert.deepStrictEqual(f.got, [[m, undefined]], 'a message with no socket still reaches the live context');
}

// A newer client replaced the context that was live: its queued messages change nothing.
{
  const f = load();
  const old = { deviceId: 'phone', ws: WS };
  const newer = { deviceId: 'tablet', ws: OLD };
  f.peer.current = newer;
  f.fire({}, old, WS);
  assert.deepStrictEqual(f.got, [], 'a context replaced later is not heard');
  f.fire({}, newer, OLD);
  assert.strictEqual(f.got.length, 1, 'the new live session is heard');
}

// No live session: an unreleased context is still decided on, a released one is not.
{
  const f = load();
  f.peer.current = null;
  f.fire({}, { released: false, ws: WS }, WS);
  assert.strictEqual(f.got.length, 1, 'with no live session an unreleased context is heard');
  f.fire({}, { released: true, ws: WS }, WS);
  assert.strictEqual(f.got.length, 1, 'a released context is not heard');
}

console.log('mac chats replaced-socket ok');
