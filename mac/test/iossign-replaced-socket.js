// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The iOS signing link in mac/main.js: only the live session's primary socket may hand a
// message to shared/iossign.js. A replaced socket can still deliver, and the signer decides
// from link.current (the live iPhone), so a stale socket's message would act on the live
// phone. No Electron and no main.js: just that one link.on expression in a vm.
// Run: node mac/test/iossign-replaced-socket.js
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { EventEmitter } = require('node:events');

const main = fs.readFileSync(path.join(__dirname, '../main.js'), 'utf8');

// The iossign service's create({...}), then its link.on. Other links (devctl, silence, chats)
// have the same shape, so the slice starts at this create and takes the next link.on.
const create = main.indexOf("svc.iosSign = require('../shared/iossign-host.js').create({");
assert.ok(create > 0, 'mac/main.js creates the iOS signing service');
const onAt = main.indexOf('on: (ev, fn) =>', create);
assert.ok(onAt > create, 'the iOS signing link has an on');

// Balance the arrow body's parentheses, so a one-line arm and a multi-line one both slice.
const start = onAt + 'on: '.length;
const body = main.indexOf('(', main.indexOf('=>', start));
let depth = 0;
let end = -1;
for (let i = body; i < main.length; i++) {
  if (main[i] === '(') depth++;
  else if (main[i] === ')' && --depth === 0) { end = i + 1; break; }
}
assert.ok(end > body, 'the link.on expression is balanced');
const expr = main.slice(start, end);

function load() {
  const peer = new EventEmitter();
  peer.current = null;
  const on = vm.runInNewContext(`(${expr})`, { peer });
  return { peer, on };
}

// welcome and closed keep their mapping: client and closed.
{
  const { peer, on } = load();
  const fn = () => {};
  on('welcome', fn);
  on('closed', fn);
  assert.deepEqual(peer.listeners('client'), [fn], 'welcome is the client event');
  assert.deepEqual(peer.listeners('closed'), [fn], 'closed is the closed event');
}

const { peer, on } = load();
const calls = [];
on('ios.state', (m) => calls.push(m));

const live = { ws: {}, authed: true };
const replaced = { ws: {}, authed: true };
const msg = (ctx, ws) => peer.emit('t:ios.state', { from: calls.length }, ctx, ws);

peer.current = live;
msg(live, live.ws);
assert.equal(calls.length, 1, 'the live context on its own socket acts');
msg(live);
assert.equal(calls.length, 2, 'no carried ws still acts for the live context');
msg(replaced, replaced.ws);
assert.equal(calls.length, 2, 'a replaced context does not act');
msg(live, replaced.ws);
assert.equal(calls.length, 2, 'a stale carried socket does not act');

peer.current = null;
msg({ released: false });
assert.equal(calls.length, 3, 'with no live session an unreleased context still acts');
msg({ released: true });
assert.equal(calls.length, 3, 'a released context does not');

console.log('iossign replaced socket: only the live session’s primary socket acts');
