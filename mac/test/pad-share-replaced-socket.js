// A controller state that arrives on a replaced socket must not reach PadShare.
// PadShare.link drops the socket and applies the message to whoever is current,
// so the controller-sharing link keeps only the live session's primary socket,
// and a carried ws must be that same socket. mac/main.js is sliced and never
// required here, so no Electron is involved.
// Run: node mac/test/pad-share-replaced-socket.js
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const main = fs.readFileSync(path.join(__dirname, '../main.js'), 'utf8');

// Only the on arm of the link in the Camera & Controller block, just before PadShare.
function loadLinkOn(peer) {
  const marker = 'const link = { on: ';
  const start = main.indexOf(marker);
  const end = main.indexOf(', send: (m) => peer.sendToClient(m)', start);
  assert.ok(start > 0 && end > start, 'controller-sharing link');
  return vm.runInNewContext('(' + main.slice(start + marker.length, end) + ')', { peer });
}

function fakePeer(current = null) {
  const handlers = new Map();
  return {
    current,
    on(ev, fn) { handlers.set(ev, fn); },
    emit(ev, ...args) { const fn = handlers.get(ev); if (fn) fn(...args); },
  };
}

function check() {
  // The welcome arm is unchanged: it listens on the client event.
  {
    const peer = fakePeer();
    const linkOn = loadLinkOn(peer);
    const got = [];
    linkOn('welcome', (ctx) => got.push(ctx));
    assert.equal(peer.emit('welcome'), undefined, 'welcome is not a t: event');
    const ctx = { deviceId: 'phone' };
    peer.emit('client', ctx);
    assert.deepEqual(got, [ctx], 'welcome still comes from client');
  }

  const live = { ws: { id: 'live' }, deviceId: 'desk' };
  const replaced = { ws: { id: 'replaced' }, deviceId: 'desk' };
  const msg = { t: 'pad.state', n: 1 };

  // A live session accepts its primary socket, with or without a carried ws.
  {
    const peer = fakePeer(live);
    const linkOn = loadLinkOn(peer);
    const got = [];
    linkOn('pad.state', (m) => got.push(m));
    peer.emit('t:pad.state', msg, live, undefined);
    peer.emit('t:pad.state', msg, live, live.ws);
    assert.deepEqual(got, [msg, msg], 'the live primary socket reaches fn');
  }

  // A replaced socket must not reach fn, whether the context or the ws is stale.
  {
    const peer = fakePeer(live);
    const linkOn = loadLinkOn(peer);
    const got = [];
    linkOn('pad.state', (m) => got.push(m));
    peer.emit('t:pad.state', msg, replaced, replaced.ws); // old context
    peer.emit('t:pad.state', msg, live, replaced.ws); // live context, old carried ws
    peer.emit('t:pad.state', msg, undefined, undefined); // no context
    assert.deepEqual(got, [], 'a replaced socket is dropped');
  }

  // With no live session, an unreleased context is kept and a released one skipped.
  {
    const peer = fakePeer(null);
    const linkOn = loadLinkOn(peer);
    const got = [];
    linkOn('pad.state', (m) => got.push(m));
    peer.emit('t:pad.state', msg, { ws: { id: 'old' }, released: false }, undefined);
    peer.emit('t:pad.state', msg, { ws: { id: 'gone' }, released: true }, undefined);
    assert.deepEqual(got, [msg], 'only the unreleased context reaches fn');
  }
}

try {
  check();
  console.log('pad-share replaced socket: ok');
} catch (e) {
  console.error(e && e.message ? e.message : e);
  process.exit(1);
}
