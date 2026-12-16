// A phone's Remote page opening (REMOTE_HELLO) is answered only for the live session's own
// primary socket. A replaced socket, or a fallback that is no longer the primary, must not get
// the "Remote is off" state; a message with no socket for the live context still does.
// Run: node mac/test/remote-hello-replaced-socket.js
'use strict';

const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const vm = require('node:vm');
const P = require('../../shared/protocol.js');

const source = fs.readFileSync(require.resolve('../main.js'), 'utf8');
const start = source.indexOf('peer.on(`t:${P.T.REMOTE_HELLO}`');
const end = source.indexOf('\n  svc.loadRemote();', start);
assert.ok(start >= 0 && end > start, 'the REMOTE_HELLO listener is in mac/main.js');

function setup({ phoneRemote = null, current = null } = {}) {
  const peer = new EventEmitter();
  peer.current = current;
  const sent = [];
  peer.sendToClient = (m) => { sent.push(m); return true; };
  vm.runInNewContext(source.slice(start, end), { peer, svc: { phoneRemote }, P });
  return { peer, sent };
}

function hello(peer, ctx, ws) {
  peer.emit(`t:${P.T.REMOTE_HELLO}`, { t: P.T.REMOTE_HELLO }, ctx, ws);
}

const phone = (ws) => ({ os: P.OS.ANDROID, ws });

// The live phone's own hello on its primary socket is answered with the off state.
{
  const ws = { name: 'primary' };
  const ctx = phone(ws);
  const { peer, sent } = setup({ current: ctx });
  hello(peer, ctx, ws);
  assert.equal(sent.length, 1, 'the live phone’s own hello is answered');
  assert.equal(sent[0].t, P.T.REMOTE_STATE);
  assert.equal(sent[0].allowed, false);
  assert.equal(sent[0].off, true);
}

// A message with no ws for the live context still applies (peer.inject).
{
  const ctx = phone({ name: 'primary' });
  const { peer, sent } = setup({ current: ctx });
  hello(peer, ctx, null);
  assert.equal(sent.length, 1, 'a no-socket message from the live context is answered');
}

// The session's old fallback socket is not the live primary: no answer.
{
  const primary = { name: 'primary' };
  const fallback = { name: 'fallback' };
  const ctx = phone(primary);
  const { peer, sent } = setup({ current: ctx });
  hello(peer, ctx, fallback);
  assert.equal(sent.length, 0, 'a fallback socket gets no answer');
}

// A replaced socket's context is no longer peer.current: no answer, with or without a socket.
{
  const oldWs = { name: 'old' };
  const old = phone(oldWs);
  const liveWs = { name: 'live' };
  const live = phone(liveWs);
  const { peer, sent } = setup({ current: live });
  hello(peer, old, oldWs);
  assert.equal(sent.length, 0, 'a replaced session gets no answer');
  hello(peer, old, null);
  assert.equal(sent.length, 0, 'a no-socket message from a replaced session gets no answer');
}

// No current session: nothing, as before.
{
  const ws = { name: 'primary' };
  const ctx = phone(ws);
  const { peer, sent } = setup({ current: null });
  hello(peer, ctx, ws);
  assert.equal(sent.length, 0, 'no current session sends nothing');
}

// A computer session is not a phone: no answer.
{
  const ws = { name: 'primary' };
  const ctx = { os: P.OS.MAC, ws };
  const { peer, sent } = setup({ current: ctx });
  hello(peer, ctx, ws);
  assert.equal(sent.length, 0, 'a computer session sends nothing');
}

// The Remote page is already loaded: the phone hears from it, not from this listener.
{
  const ws = { name: 'primary' };
  const ctx = phone(ws);
  const { peer, sent } = setup({ current: ctx, phoneRemote: { refresh() {} } });
  hello(peer, ctx, ws);
  assert.equal(sent.length, 0, 'a loaded Remote page sends nothing');
}

console.log('remote-hello-replaced-socket ok');
