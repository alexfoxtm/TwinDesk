// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The CamShare link's on: only the live primary socket drives camera share. A newer client
// replaces the old context, and a resume keeps the old socket as the session's fallback; both
// can still deliver a message. A message the app injects itself carries no ws and is still
// decided by the live context. The callback is sliced out of mac/main.js and run with a stub
// peer: no Electron, no socket, no camera.
// Run: node mac/test/camshare-replaced-socket.js
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const main = fs.readFileSync(path.join(__dirname, '../main.js'), 'utf8');
// Anchor on CamShare's construction so an earlier adapter's peer.on slice is never picked.
const anchorText = 'svc.camShare = new CamShare(';
const anchor = main.indexOf(anchorText);
assert.ok(anchor > 0 && main.indexOf(anchorText, anchor + 1) === -1,
  'svc.camShare = new CamShare( occurs once in mac/main.js');
const start = main.indexOf('peer.on(`t:${t}`, (m, ctx, ws) => {', anchor);
const end = main.indexOf('})),', start);
assert.ok(start > anchor && end > start, 'the CamShare link on callback is in mac/main.js');

const delivered = [];
const handlers = {};
const peer = { current: null, on(ev, fn) { handlers[ev] = fn; } };
vm.runInNewContext(main.slice(start, end + 2), { peer, t: 'cam.frame', fn: (m) => delivered.push(m) });
const deliver = (m, ctx, ws) => handlers['t:cam.frame'](m, ctx, ws);

const socket = () => ({});
const ctx = (name, released = false) => ({ name, ws: socket(), released });
const msg = { t: 'cam.frame' };

// A newer client replaced the live one: its late message changes nothing.
const live = ctx('live');
const replaced = ctx('replaced', true);
peer.current = live;
deliver(msg, replaced, replaced.ws);
assert.deepEqual(delivered, [], 'a replaced context delivers nothing');

// The live session's own socket still acts.
deliver(msg, live, live.ws);
assert.deepEqual(delivered, [msg], 'the live primary socket delivers');

// A resumed session's fallback socket (the same context, the old ws) is not the primary.
deliver(msg, live, socket());
assert.deepEqual(delivered, [msg], 'the fallback socket delivers nothing');

// A message with no ws is still decided by the live context.
deliver(msg, live);
assert.deepEqual(delivered, [msg, msg], 'a message with no ws still applies to the live context');

// With no live session, a released context delivers nothing and an unreleased one still acts.
peer.current = null;
deliver(msg, ctx('released', true));
assert.deepEqual(delivered, [msg, msg], 'a released context delivers nothing without a live session');
deliver(msg, ctx('waiting'));
assert.deepEqual(delivered, [msg, msg, msg], 'an unreleased context still acts without a live session');

console.log('camshare replaced socket: only the live primary socket drives camera share');
