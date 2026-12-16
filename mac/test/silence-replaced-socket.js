// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Silence together link forwards a message only from the live session's primary socket.
// A replaced socket, or a resumed session's fallback, must not reach shared/silence.js, which
// checks the context it is given but has no fallback socket of its own.
// Run: node mac/test/silence-replaced-socket.js
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const main = fs.readFileSync(path.join(__dirname, '../main.js'), 'utf8');

// Slice only the SilenceSync link.on: other links in main.js have the same shape.
const sync = main.indexOf('new SilenceSync({');
const start = main.indexOf('on: (ev, fn) =>', sync);
const end = main.indexOf('send: (m) => peer.sendToClient(m)', start);
assert.ok(sync > 0 && start > sync && end > start, 'the SilenceSync link.on is in mac/main.js');

const handlers = new Map();
const peer = {
  current: null,
  on(type, fn) {
    if (!handlers.has(type)) handlers.set(type, []);
    handlers.get(type).push(fn);
    return peer;
  },
};
const emit = (type, ...args) => { for (const fn of handlers.get(type) || []) fn(...args); };

const link = vm.runInNewContext(`({ ${main.slice(start, end)} })`, { peer });

// welcome and closed keep their own arms.
link.on('welcome', () => {});
link.on('closed', () => {});
assert.equal(handlers.get('client')?.length, 1, 'welcome goes to the client event');
assert.equal(handlers.get('closed')?.length, 1, 'closed goes to the closed event');

// One message type, subscribed the way shared/silence.js subscribes to it.
const got = [];
link.on('silence.hello', (m, ctx) => got.push([m, ctx]));
const say = (m, ctx, ws) => emit('t:silence.hello', m, ctx, ws);

const first = { ws: {}, deviceId: 'first' };
const second = { ws: {}, deviceId: 'second' };
const m = { t: 'silence.hello' };

peer.current = first;
say(m, first, first.ws);
assert.deepEqual(got, [[m, first]], 'the live session’s own socket passes, with its context');
got.length = 0;

peer.current = second;
say(m, first, first.ws);
assert.deepEqual(got, [], 'a replaced socket does not');
say(m, second);
assert.deepEqual(got, [[m, second]], 'a message with no ws still passes for the live context');
got.length = 0;
say(m, second, { alt: true });
assert.deepEqual(got, [], 'the resumed session’s fallback socket does not');
say(m, second, second.ws);
assert.deepEqual(got, [[m, second]], 'the newer session’s own socket passes');
got.length = 0;

const unreleased = { released: false };
peer.current = null;
say(m, unreleased);
assert.deepEqual(got, [[m, unreleased]], 'with no live session an unreleased context still passes');
got.length = 0;
say(m, { released: true });
assert.deepEqual(got, [], 'a released context does not');
