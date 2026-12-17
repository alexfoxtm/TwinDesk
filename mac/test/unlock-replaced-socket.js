// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Biometric unlock messages: only the live session's primary socket reaches the unlock client.
// A resume keeps the old socket as the session's fallback (ctx.alt) and a newer client replaces
// the old context; both can still deliver a message. The link object is sliced out of
// mac/main.js and run against a fake peer, so no Electron starts and main.js is not required.
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const main = fs.readFileSync(path.join(__dirname, '../main.js'), 'utf8');
const anchor = main.indexOf('// Biometric unlock from this Mac (shared/unlock-client.js)');
const start = main.indexOf('link: { on:', anchor);
const end = main.indexOf(', send: (m) => peer.sendToClient(m), get current()', start);
assert.ok(anchor > 0 && start > anchor && end > start, 'the unlock link is in mac/main.js');
const linkSource = main.slice(start + 'link: { '.length, end);

const handlers = new Map();
const peer = {
  current: null,
  on(ev, fn) { handlers.set(ev, fn); return peer; },
};
const link = vm.runInNewContext('({' + linkSource + '})', { peer });

const seen = [];
const fn = (m) => seen.push(m);
const on = (m, ctx, ws) => handlers.get('t:unlock.ask')(m, ctx, ws);

link.on('unlock.ask', fn);
assert.equal(typeof handlers.get('t:unlock.ask'), 'function', 'the t: arm is registered');
assert.equal(handlers.has('t:unlock.ask'), true);

const live = { ws: { id: 'live' }, deviceId: 'peer' };
const old = { id: 'old' };
const other = { ws: { id: 'other' }, deviceId: 'peer' };
peer.current = live;

on({ n: 1 }, live, live.ws);
assert.deepEqual(seen, [{ n: 1 }], 'the live session’s own socket reaches the client');
seen.length = 0;

on({ n: 2 }, other, other.ws);
assert.deepEqual(seen, [], 'a replaced session does not');

on({ n: 3 }, live, old);
assert.deepEqual(seen, [], 'the resumed session’s fallback socket does not');

on({ n: 4 }, live);
assert.deepEqual(seen, [{ n: 4 }], 'a message with no ws still applies for the live context');
seen.length = 0;

peer.current = null;
on({ n: 5 }, { released: false });
assert.deepEqual(seen, [{ n: 5 }], 'with no live session an unreleased context still applies');
seen.length = 0;

on({ n: 6 }, { released: true });
assert.deepEqual(seen, [], 'a released context does not');

// The other arms keep their events.
const welcome = () => {};
const closed = () => {};
handlers.clear();
link.on('welcome', welcome);
link.on('closed', closed);
assert.equal(handlers.get('client'), welcome, 'welcome stays on client');
assert.equal(handlers.get('closed'), closed, 'closed stays on closed');

console.log('unlock replaced socket: ok');
