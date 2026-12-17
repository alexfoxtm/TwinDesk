// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Multi-device input: mac/input.js listens for every IN_* type and CLIP_REQUEST on the bus,
// which delivers them with the peer, the live connection it stamped and the socket the message
// arrived on. Only the socket that peer replies on may inject input or release what it holds:
// after a reconnect or a resume, an older socket's queued messages change nothing. A message the
// app injects itself carries no ws and is still decided by the old body.
// Offline: a fake bus (EventEmitter plus replySocket) and a stub helper record the injections.
// Run with: node mac/test/input-mesh-socket.test.js
'use strict';

const assert = require('assert');
const { EventEmitter } = require('events');
const { Input } = require('../input.js');

const BOUNDS = { x: 0, y: 0, width: 1512, height: 982 };

function fixture() {
  const bus = new EventEmitter();
  const peers = new EventEmitter();
  const sockets = new Map();
  bus.onPeer = (event, fn) => peers.on(event, fn);
  bus.replySocket = (id) => sockets.get(id) ?? null;
  const sends = [];
  const helper = { send(name, args) { sends.push([name, args]); } };
  const displays = { target: () => ({ bounds: BOUNDS }) };
  new Input(bus, helper, displays, { enabled: () => true, swapKeys: () => false, bus });
  const emit = (t, msg, from, ws) => bus.emit(t, msg, from, null, ws);
  const injections = () => sends.filter(([name]) => name === 'input').map(([, args]) => args.ev);
  const releases = () => sends.filter(([name]) => name === 'releaseAll');
  return { bus, sockets, emit, injections, releases };
}

// IN_*: the socket a device replies on injects, and so does a message with no ws. A different
// socket injects nothing, and a carried ws is dropped when replySocket is missing or returns null.
{
  const f = fixture();
  const socket = {};
  f.sockets.set('phone', socket);

  f.emit('in.md', { t: 'in.md', x: 1, y: 2 }, 'phone', socket);
  assert.deepStrictEqual(f.injections(), [{ t: 'in.md', x: 1, y: 2, b: 0 }], 'the live socket injects');

  f.emit('in.md', { t: 'in.md', x: 2, y: 3 }, 'phone');
  assert.strictEqual(f.injections().length, 2, 'a message with no ws still applies');

  f.emit('in.md', { t: 'in.md', x: 3, y: 4 }, 'phone', {});
  assert.strictEqual(f.injections().length, 2, 'a different socket injects nothing');

  f.sockets.delete('phone');
  f.emit('in.md', { t: 'in.md', x: 4, y: 5 }, 'phone', socket);
  assert.strictEqual(f.injections().length, 2, 'a carried ws is dropped when replySocket is null');

  delete f.bus.replySocket;
  f.emit('in.md', { t: 'in.md', x: 5, y: 6 }, 'phone', socket);
  assert.strictEqual(f.injections().length, 2, 'a carried ws is dropped when replySocket is missing');
}

// CLIP_REQUEST (Monitor 2 lost focus): the same rule decides which socket releases what the
// device holds. Each in.md below holds something again, so a release is only skipped by the guard.
{
  const f = fixture();
  const socket = {};
  f.sockets.set('phone', socket);

  f.emit('in.md', { t: 'in.md', x: 1, y: 2 }, 'phone', socket); // this.from = phone, something held
  f.emit('clip.request', { t: 'clip.request' }, 'phone', socket);
  assert.strictEqual(f.releases().length, 1, 'the live socket releases');

  f.emit('in.md', { t: 'in.md', x: 2, y: 3 }, 'phone', socket);
  f.emit('clip.request', { t: 'clip.request' }, 'phone');
  assert.strictEqual(f.releases().length, 2, 'a message with no ws still releases');

  f.emit('in.md', { t: 'in.md', x: 3, y: 4 }, 'phone', socket);
  f.emit('clip.request', { t: 'clip.request' }, 'phone', {});
  assert.strictEqual(f.releases().length, 2, 'a different socket releases nothing');

  f.sockets.delete('phone');
  f.emit('clip.request', { t: 'clip.request' }, 'phone', socket);
  assert.strictEqual(f.releases().length, 2, 'a carried ws is dropped when replySocket is null');

  delete f.bus.replySocket;
  f.emit('clip.request', { t: 'clip.request' }, 'phone', socket);
  assert.strictEqual(f.releases().length, 2, 'a carried ws is dropped when replySocket is missing');
}

console.log('mac mesh input socket ok');
