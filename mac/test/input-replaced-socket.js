// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Direct mode input: mac/input.js listens for every IN_* type and CLIP_REQUEST on the server,
// which delivers them for any authenticated socket. Only the live session's primary socket may
// inject input or release what it holds: after a newer client replaced an older one, or after a
// resume left the old socket as a fallback, what it still had queued changes nothing. Messages
// the app injects itself carry no ws and are still decided by the live context.
// Offline: a stub helper records the injections and releases.
// Run with: node mac/test/input-replaced-socket.js
'use strict';

const assert = require('assert');
const { EventEmitter } = require('events');
const { Input } = require('../input.js');

const BOUNDS = { x: 0, y: 0, width: 1512, height: 982 };

function fixture() {
  const server = new EventEmitter();
  const sends = [];
  const helper = { send(name, args) { sends.push([name, args]); } };
  const displays = { target: () => ({ bounds: BOUNDS }) };
  new Input(server, helper, displays, { enabled: () => true, swapKeys: () => false });
  const ctx = (deviceId, released = false) => ({ deviceId, os: 'android', authed: true, ws: {}, released });
  const send = (msg, from, ws = from.ws) => server.emit(`t:${msg.t}`, msg, from, ws);
  const inject = (msg, from) => server.emit(`t:${msg.t}`, msg, from); // the app's own inject: no ws
  const injections = () => sends.filter(([name]) => name === 'input').map(([, args]) => args.ev);
  const releases = () => sends.filter(([name]) => name === 'releaseAll');
  return { server, ctx, send, inject, injections, releases };
}

// IN_*: a replaced context injects nothing; the live primary still applies, and so does a
// message injected with no socket for the live context. A resumed session's fallback socket
// (the same context, the old ws) is not the live primary either.
{
  const f = fixture();
  const live = f.ctx('phone');
  const replaced = f.ctx('phone', true);
  f.server.current = live;

  f.send({ t: 'in.md', x: 10, y: 20 }, replaced);
  assert.deepStrictEqual(f.injections(), [], 'a replaced socket injects nothing');

  f.send({ t: 'in.md', x: 10, y: 20 }, live);
  assert.deepStrictEqual(f.injections(), [{ t: 'in.md', x: 10, y: 20, b: 0 }], 'the live session injects its own input');

  f.send({ t: 'in.md', x: 11, y: 21 }, live, {}); // its old socket, kept as the fallback
  assert.strictEqual(f.injections().length, 1, 'the fallback socket injects nothing');

  f.inject({ t: 'in.md', x: 12, y: 22 }, live);
  assert.strictEqual(f.injections().length, 2, 'an injected message with no socket still applies to the live context');

  // A newer client replaced the one that was live: its queued input changes nothing either,
  // even though this fixture never marked it released.
  const newer = f.ctx('tablet');
  f.server.current = newer;
  f.send({ t: 'in.md', x: 13, y: 23 }, live);
  assert.strictEqual(f.injections().length, 2, 'a context replaced later injects nothing');
  f.send({ t: 'in.md', x: 14, y: 24 }, newer);
  assert.strictEqual(f.injections().length, 3, 'the new live session applies');
}

// CLIP_REQUEST (Monitor 2 lost focus): a replaced or fallback socket releases nothing it no
// longer holds; the live primary releases the held input.
{
  const f = fixture();
  const live = f.ctx('phone');
  const replaced = f.ctx('phone', true);
  f.server.current = live;

  f.send({ t: 'in.md', x: 1, y: 2 }, live); // something is held
  f.send({ t: 'clip.request' }, replaced);
  assert.deepStrictEqual(f.releases(), [], 'a replaced socket releases nothing');

  f.send({ t: 'clip.request' }, live, {}); // the fallback
  assert.deepStrictEqual(f.releases(), [], 'the fallback socket releases nothing');

  f.send({ t: 'clip.request' }, live);
  assert.strictEqual(f.releases().length, 1, 'the live session releases its held input');
}

// With no tracked session (the input tests' stub server), a released context is still refused.
{
  const f = fixture();
  f.send({ t: 'in.md', x: 1, y: 2 }, f.ctx('phone', true));
  assert.deepStrictEqual(f.injections(), [], 'a released context injects nothing without a current session');
}

console.log('mac replaced-socket input ok');
