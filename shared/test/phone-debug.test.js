'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { EventEmitter } = require('node:events');
const { MeshDebug } = require('../meshdebug.js');
const { phoneDebug } = require('../phone-debug.js');
const { OS, T } = require('../protocol.js');

const LOG = Buffer.from('1000 APP_STARTED\n2000 COMPUTER_CONNECTED\n');

function node(id, deliver) {
  const events = new EventEmitter();
  const sessions = new Map();
  const allowed = [];
  let revision = 0;
  const routes = new Map();
  const pairs = new Map();
  const hub = {
    sessions,
    server: { clients: new Map() },
    pairing: { list: () => [...pairs].map(([id, os]) => ({ id, os })) },
    bus: {
      on: (type, fn) => events.on(type, fn),
      onPeer: (type, fn) => events.on(type, fn),
      send: (to, message) => deliver(id, to, message),
    },
  };
  const phone = phoneDebug(hub, {
    cableKnows: (nonce) => nonce === 'fixture-cable',
    interfaces: () => ({ en0: [{ family: 'IPv4', address: '192.168.1.10', netmask: '255.255.255.0' }] }),
  });
  const debug = new MeshDebug({
    bus: hub.bus, self: id, phone: phone.tools, phoneHop: phone.computerSocket,
    isAndroid: (target) => target === 'phone', route: (target) => routes.get(target),
    allowed: () => allowed, phonePermissionRevision: () => revision, log: () => {},
  }).start();

  function connect(peer, os) {
    const ws = { readyState: 1, _socket: { remoteAddress: '192.168.1.20', localAddress: '192.168.1.10' } };
    const ctx = { authed: true, os, ws, address: '192.168.1.20' };
    pairs.set(peer, os);
    hub.server.clients.set(peer, ctx);
    sessions.set(peer, { connected: true, hostUp: true, peerOs: os, ctx, outbound: () => ctx.ws });
    routes.set(peer, peer);
    return ws;
  }
  function receive(peer, message, ws = sessions.get(peer)?.outbound()) {
    // Mac bus handlers get the authenticated ctx, then the exact ingress socket.
    // Linux and Windows pass the same socket as the third argument.
    if (id === 'C') events.emit(message.t, message, peer, sessions.get(peer)?.ctx, ws);
    else events.emit(message.t, message, peer, ws);
  }
  const revoke = () => { allowed.pop(); revision++; };
  return { debug, connect, receive, routes, allowed, revoke, pairs, phone };
}

test('Android logs cross the authorized mesh hops and stop when a grant or socket retires', async () => {
  const requests = [];
  const nodes = {};
  let handlePhone;
  function deliver(from, to, m) {
    if (to === 'phone') {
      requests.push(m);
      if (handlePhone) handlePhone(m);
    } else {
      assert.ok(nodes[to]);
      nodes[to].receive(from, m);
    }
    return true;
  }
  for (const id of ['A', 'B', 'C']) nodes[id] = node(id, deliver);
  const { A, B, C } = nodes;
  A.connect('B', OS.LINUX);
  B.connect('A', OS.WIN);
  B.connect('C', OS.MAC);
  C.connect('B', OS.LINUX);
  const oldSocket = C.connect('phone', OS.ANDROID);
  A.routes.set('phone', 'B');
  B.routes.set('phone', 'C');
  C.allowed.push('A');
  const cap = { t: T.PHONE_INFO, caps: ['mirror.native', 'debug.log.safe'] };
  C.receive('phone', { t: T.PHONE_INFO, caps: ['mirror.native', 'debug.log'] });
  assert.equal(C.phone.tools('phone'), null, 'upstream raw log capability is insufficient');
  C.receive('phone', cap);
  oldSocket._socket.remoteAddress = '192.168.8.20';
  assert.equal(C.phone.tools('phone'), null, 'private router addresses alone do not prove local access');
  oldSocket._socket.remoteAddress = '127.0.0.1';
  oldSocket._socket.localAddress = '127.0.0.1';
  assert.equal(C.phone.tools('phone'), null, 'loopback also needs live USB evidence');
  C.receive('phone', { t: 'phone.wired', nonce: 'fixture-cable' }, { readyState: 1 });
  assert.equal(C.phone.tools('phone'), null, 'another socket cannot supply USB evidence');
  C.receive('phone', { t: 'phone.wired', nonce: 'fixture-cable' });
  assert.ok(C.phone.tools('phone'));
  oldSocket._socket.remoteAddress = '192.168.1.20';
  oldSocket._socket.localAddress = '192.168.1.10';
  const args = { file: 'TwinDesk.log', grep: 'COMPUTER' };
  assert.equal((await A.debug.ask('phone', 'hello')).data.allowed, false);
  await assert.rejects(A.debug.ask('phone', 'log', args), { code: 'not allowed' });
  assert.equal(requests.length, 0);

  C.allowed.push('B');
  handlePhone = (m) => {
    const answer = m.op === 'files' ? { files: [{ name: args.file, size: LOG.length }] }
      : { size: LOG.length, data: LOG.subarray(m.from, m.from + m.len).toString('base64') };
    C.receive('phone', { t: T.PHONE_DBG_RES, req: m.req, ...answer });
  };
  assert.deepEqual((await A.debug.ask('phone', 'hello')).data.ops, ['hello', 'files', 'log']);
  assert.equal((await A.debug.ask('phone', 'log', args)).bin.toString(), '2000 COMPUTER_CONNECTED\n');
  await assert.rejects(A.debug.ask('phone', 'shot'), { code: 'unknown op' });

  handlePhone = null;
  const pending = C.debug.ask('phone', 'files');
  const request = requests.at(-1);
  C.receive('phone', { t: T.PHONE_INFO, caps: ['mirror.native'] });
  C.receive('phone', cap);
  C.receive('phone', { t: T.PHONE_DBG_RES, req: request.req, files: [] });
  await assert.rejects(pending, { code: 'unreachable' });

  let readStarted;
  const holdRead = () => new Promise((resolve) => {
    readStarted = resolve;
    handlePhone = (m) => {
      if (m.op === 'read') readStarted(m);
      else C.receive('phone', { t: T.PHONE_DBG_RES, req: m.req, files: [{ name: args.file, size: LOG.length }] });
    };
  });
  const answer = (m, socket, data = LOG) => {
    C.receive('phone', { t: T.PHONE_DBG_RES, req: m.req, size: LOG.length, data: data.toString('base64') }, socket);
  };

  let started = holdRead();
  const overrun = C.debug.ask('phone', 'log', args);
  answer(await started, oldSocket, Buffer.alloc(LOG.length + 1));
  await assert.rejects(overrun, { code: 'log unavailable' });

  started = holdRead();
  const revoking = A.debug.ask('phone', 'log', args);
  const revokedRead = await started;
  C.revoke();
  C.allowed.push('B');
  answer(revokedRead, oldSocket);
  await assert.rejects(revoking, { code: 'unreachable' });

  started = holdRead();
  const replacing = C.debug.ask('phone', 'log', args);
  const readOnOld = await started;
  const newSocket = C.connect('phone', OS.ANDROID);
  C.receive('phone', cap, oldSocket);
  assert.equal(C.phone.tools('phone'), null, 'a retired socket cannot grant sharing to its replacement');
  C.receive('phone', cap, newSocket);
  answer(readOnOld, newSocket);
  answer(readOnOld, oldSocket);
  await assert.rejects(replacing, { code: 'unreachable' });

  started = holdRead();
  const forgetting = C.debug.ask('phone', 'log', args);
  const forgottenRead = await started;
  C.pairs.delete('phone');
  answer(forgottenRead, newSocket);
  await assert.rejects(forgetting, { code: 'unreachable' });
});
