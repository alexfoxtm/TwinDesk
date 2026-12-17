// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Lock together (shared/locksync.js): mac/main.js's t:lock.now listener locks this Mac when
// another computer locks. A phone never may. A resume keeps the session's old socket as the
// fallback (ctx.alt), and a newer client replaces the old context; both can still deliver a
// message, and neither may lock this Mac. The live session must, including a message that
// carries no ws. With no live session, a context that is not released and is not a phone still
// applies; a released one does not.
// Only the listener is sliced out of mac/main.js with fs and vm: no Electron, no socket.
// Run: NODE_PATH=<mac node_modules> node mac/test/lock-now-replaced-socket.js
// A copy of main.js with the socket guard removed must exit 1:
//   LOCK_NOW_MAIN=/tmp/main-noguard.js node mac/test/lock-now-replaced-socket.js
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { EventEmitter } = require('node:events');
const P = require('../../shared/protocol.js');

const main = fs.readFileSync(process.env.LOCK_NOW_MAIN || path.join(__dirname, '../main.js'), 'utf8');

function listenerSource() {
  const start = main.indexOf("peer.on('t:lock.now'");
  const end = main.indexOf('svc.kvm.onMoveWindow', start);
  assert.ok(start > 0 && end > start, 'the t:lock.now listener');
  return main.slice(start, end);
}

// peer is the Mac's session; lockSync records every lock it is asked for.
function fixture() {
  const peer = new EventEmitter();
  peer.current = null;
  const locks = [];
  const lockSync = { onMessage: (from) => locks.push(from || '') };
  vm.runInNewContext(listenerSource(), { peer, P, lockSync });
  const send = (msg, ctx, ws) => peer.emit('t:lock.now', msg, ctx, ws);
  return { peer, locks, send };
}

// A phone never locks this Mac, live or not.
{
  const f = fixture();
  const phone = { name: 'Phone', os: P.OS.ANDROID, ws: {}, authed: true };
  f.peer.current = phone;
  f.send({ t: 'lock.now' }, phone, phone.ws);
  assert.deepEqual(f.locks, [], 'a phone never locks this Mac');

  const g = fixture();
  g.send({ t: 'lock.now' }, { name: 'Phone', os: P.OS.IOS });
  assert.deepEqual(g.locks, [], 'a phone never locks this Mac without a live session either');
}

// The live computer session locks, with or without a ws on the message.
{
  const f = fixture();
  const live = { name: 'Desk', os: P.OS.MAC, ws: {}, authed: true };
  f.peer.current = live;
  f.send({ t: 'lock.now' }, live); // an injected message: no ws
  f.send({ t: 'lock.now' }, live, live.ws);
  assert.deepEqual(f.locks, ['Desk', 'Desk'], 'the live computer session locks, with or without ws');
}

// A context a newer client replaced locks nothing.
{
  const f = fixture();
  const live = { name: 'New', os: P.OS.MAC, ws: {}, authed: true };
  const replaced = { name: 'Old', os: P.OS.MAC, ws: {}, authed: true, released: true };
  f.peer.current = live;
  f.send({ t: 'lock.now' }, replaced, replaced.ws);
  assert.deepEqual(f.locks, [], 'a replaced socket locks nothing');
}

// The session's fallback socket (the old ws a resume kept) locks nothing; its primary still does.
{
  const f = fixture();
  const live = { name: 'Desk', os: P.OS.MAC, ws: {}, alt: {}, authed: true };
  f.peer.current = live;
  f.send({ t: 'lock.now' }, live, live.alt);
  assert.deepEqual(f.locks, [], 'the resumed session’s fallback socket locks nothing');
  f.send({ t: 'lock.now' }, live, live.ws);
  assert.deepEqual(f.locks, ['Desk'], 'the session’s own socket still locks');
}

// A message with no context locks nothing while a session is live.
{
  const f = fixture();
  f.peer.current = { name: 'Desk', os: P.OS.MAC, ws: {}, authed: true };
  f.send({ t: 'lock.now' });
  assert.deepEqual(f.locks, [], 'a message with no context locks nothing while a session is live');
}

// With no live session, a context that is not released and is not a phone still applies.
{
  const f = fixture();
  f.send({ t: 'lock.now' }, { name: 'Other', os: P.OS.WIN, ws: {}, released: false });
  assert.deepEqual(f.locks, ['Other'], 'with no live session an unreleased computer still locks');
}

// With no live session, a released context does not.
{
  const f = fixture();
  f.send({ t: 'lock.now' }, { name: 'Gone', os: P.OS.WIN, released: true });
  assert.deepEqual(f.locks, [], 'a released context locks nothing');
}

console.log('lock.now replaced socket: ok');
