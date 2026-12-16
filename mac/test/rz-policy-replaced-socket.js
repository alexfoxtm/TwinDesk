// ReZume's off policy is answered once, for the live session only: the primary socket it
// sends through, or a message with no socket while its context is current. A replaced
// socket, the fallback while it is not the primary, a stale context, no session, or ReZume
// already loaded here sends nothing. The listener is sliced out of mac/main.js and run in a
// vm, as mac/test/control-visible.js does; Electron is never booted.
// Run: node mac/test/rz-policy-replaced-socket.js
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { EventEmitter } = require('node:events');
const { test } = require('node:test');

const main = fs.readFileSync(path.join(__dirname, '../main.js'), 'utf8');
const TYPE = 'rz.policy';
const POLICY = { t: TYPE, on: true, web: true, docs: true, apps: true, push: true };
const OFF = { t: TYPE, on: false, web: false, docs: false, apps: false, push: false };

function loadListener({ rz = false } = {}) {
  const start = main.indexOf('peer.on(`t:${P.T.RZ_POLICY}`');
  const end = main.indexOf('// The other side runs an older TwinDesk', start);
  assert.ok(start > 0 && end > start, 'RZ_POLICY listener in mac/main.js');
  const peer = new EventEmitter();
  const sent = [];
  peer.current = null;
  peer.sendToClient = (m) => { sent.push(m); return true; };
  const svc = {};
  if (rz) svc.rz = {};
  vm.runInNewContext(main.slice(start, end), { peer, svc, P: { T: { RZ_POLICY: TYPE } } });
  return { peer, sent };
}

const socket = (label) => ({ label, readyState: 1 });
const session = (ws) => ({ ws, alt: null, authed: true, released: false, deviceId: 'phone', os: 'android' });

test('the live primary socket gets the off policy', () => {
  const { peer, sent } = loadListener();
  const ws = socket('primary');
  peer.current = session(ws);
  peer.emit(`t:${TYPE}`, POLICY, peer.current, ws);
  assert.deepEqual(sent.map((m) => ({ ...m })), [OFF]);
});

test('a message with no socket still applies to the live session', () => {
  const { peer, sent } = loadListener();
  peer.current = session(socket('primary'));
  peer.emit(`t:${TYPE}`, POLICY, peer.current);
  assert.deepEqual(sent.map((m) => ({ ...m })), [OFF]);
});

test('the fallback socket, while it is not the primary, gets nothing', () => {
  const { peer, sent } = loadListener();
  const ws = socket('primary');
  const alt = socket('fallback');
  peer.current = session(ws);
  peer.current.alt = alt;
  peer.emit(`t:${TYPE}`, POLICY, peer.current, alt);
  assert.deepEqual(sent.map((m) => ({ ...m })), []);
  peer.emit(`t:${TYPE}`, POLICY, peer.current, ws);
  assert.deepEqual(sent.map((m) => ({ ...m })), [OFF], 'the primary still counts');
});

test('a replaced socket, and its old context, get nothing', () => {
  const { peer, sent } = loadListener();
  const oldWs = socket('replaced');
  const oldCtx = session(oldWs);
  peer.current = session(socket('primary'));
  peer.emit(`t:${TYPE}`, POLICY, oldCtx, oldWs);
  peer.emit(`t:${TYPE}`, POLICY, oldCtx);
  assert.deepEqual(sent.map((m) => ({ ...m })), []);
});

test('no live session sends nothing', () => {
  const { peer, sent } = loadListener();
  const ws = socket('primary');
  peer.current = null;
  peer.emit(`t:${TYPE}`, POLICY, session(ws), ws);
  assert.deepEqual(sent.map((m) => ({ ...m })), []);
});

test('ReZume loaded here sends nothing', () => {
  const { peer, sent } = loadListener({ rz: true });
  const ws = socket('primary');
  peer.current = session(ws);
  peer.emit(`t:${TYPE}`, POLICY, peer.current, ws);
  assert.deepEqual(sent.map((m) => ({ ...m })), []);
});
