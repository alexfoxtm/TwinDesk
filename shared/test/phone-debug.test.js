'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const path = require('node:path');
const { Mesh } = require('../mesh.js');
const { Heard } = require('../peerstate.js');
const { startDebug } = require('../debug-start.js');
const { guestPair, hostPair } = require('../debug-pair.js');
const { lanVerifier, physicalInterface } = require('../phone-debug-lan.js');
const { OS, T, PROTOCOL_VERSION, sha256Hex } = require('../protocol.js');
const applog = require('../applog.js');

const LOG = Buffer.from('1000 APP_STARTED\n2000 COMPUTER_CONNECTED\n');
const FILE = 'TwinDesk.log';
const PHONE = '../test/phone';
const GRANT = 'a'.repeat(32);
const NEXT_GRANT = 'b'.repeat(32);
const CABLE = '0123456789abcdef';
const IFACES = { en0: [{ family: 'IPv4', address: '192.168.1.10', netmask: '255.255.255.0' }] };

function desktop(id, deliver) {
  const { Session } = require('../../mac/mesh/session.js');
  const { Hub } = require('../../mac/mesh/hub.js');
  const device = { id, name: id };
  const pairs = new Map();
  const server = { clients: new Map(), send: (p, m) => deliver(id, p.deviceId, m) };
  const hub = Object.assign(Object.create(Hub.prototype), {
    device, server, sessions: new Map(), routes: [], forgotten: new Set(),
    links: { get: () => null, list: () => [] },
    pairing: {
      list: () => [...pairs.values()],
      diagnosticPair: peer => {
        const p = pairs.get(peer);
        return p ? { identity: hostPair(p), os: p.diagnosticOs } : null;
      },
    },
    mesh: new Mesh({ selfId: id }), heard: new Heard(),
    _peerHandlers: new Map(), _busHandlers: new Map(),
  });
  hub.sessions.list = () => [...hub.sessions.values()];
  hub.bus = hub._makeBus();
  let physical = flow => flow.socket.fixtureInterface;
  const settings = { mesh: {} };
  let saves = 0;
  const service = startDebug({ app: { getVersion: () => 'fixture' }, hub, device, settings,
    save: () => { saves++; },
    phoneLan: lanVerifier(() => IFACES, flow => physical(flow)),
  });
  function connect(peer, os) {
    const ws = { readyState: 1, bufferedAmount: 0, _socket: {
      remoteAddress: '192.168.1.20', localAddress: '192.168.1.10', localPort: 47800, remotePort: 59001, fixtureInterface: 'en0',
    } };
    const pair = pairs.get(peer) || { id: peer, os, diagnosticOs: os, tokenHash: sha256Hex('fixture-' + peer) };
    pairs.set(peer, pair);
    const ctx = { authed: true, os, ws, address: ws._socket.remoteAddress,
      deviceId: peer, name: peer, mesh: true, diagnosticPair: hostPair(pair) };
    server.clients.set(peer, ctx);
    const session = new Session(peer, { server });
    session.setCtx(ctx);
    hub.sessions.set(peer, session);
    session.tap((m, source) => hub._fromDevice(session, m, source));
    hub.mesh.addPeer({ id: peer, name: peer, os, mesh: true, send: m => session.send(m) });
    hub.emit('change');
    return ws;
  }
  function receive(peer, msg, ws) {
    const s = hub.sessions.get(peer);
    // The guest link is the live socket once it is up. A host-ctx delivery is the
    // replaced one, and mesh debug drops it. Arrive on the link instead.
    if (s.linkUp) {
      const live = typeof s.outbound === 'function' ? s.outbound() : (s.link && s.link.ws);
      s._fromLink(msg, ws || live);
      return;
    }
    s.fromHost(msg, s.ctx, ws || s.ctx.ws);
  }
  const allow = (...ids) => { settings.mesh.debug = service.next({ allow: ids }); };
  const forget = id => {
    hub._peerEvent('forgotten', id);
    pairs.delete(id);
    hub.emit('change');
  };
  return { hub, service, connect, receive, allow, forget, pairs, physicalWith: fn => { physical = fn; }, get saves() { return saves; } };
}

function setup(requesterRole = OS.MAC) {
  let intercept = m => m;
  let answer;
  const traffic = [];
  const nodes = {};
  const deliver = (from, to, msg) => {
    traffic.push({ from, to, msg });
    if (to === PHONE) answer?.(msg);
    else {
      const m = intercept(msg);
      if (m) nodes[to].receive(from, m);
    }
    return true;
  };
  nodes.A = desktop('A', deliver);
  nodes.B = desktop('B', deliver);
  nodes.C = desktop('C', deliver);
  const { A, B, C } = nodes;
  A.connect('B', requesterRole);
  B.connect('A', OS.MAC);
  B.connect('C', OS.MAC);
  const requesterSocket = C.connect('B', requesterRole);
  const phoneSocket = C.connect(PHONE, OS.ANDROID);
  C.connect('other', OS.MAC);
  for (const [id, node] of Object.entries(nodes)) {
    for (const peer of node.hub.mesh.peers()) nodes[peer.id]?.receive(id, node.hub.mesh.rosterMessage());
  }
  const grant = (value, ws) => C.receive(PHONE, { t: T.PHONE_DBG_GRANT, grant: value }, ws);
  const respond = (m, fields) => C.receive(PHONE, { t: T.PHONE_DBG_RES, req: m.req, grant: m.grant, op: m.op, ...fields });
  const good = (m) => {
    if (m.t !== T.PHONE_DBG) return;
    if (m.op === 'files') respond(m, { files: [{ name: FILE, size: LOG.length }] });
    else respond(m, { name: m.name, from: m.from, len: m.len, size: LOG.length,
      data: LOG.subarray(m.from, m.from + m.len).toString('base64') });
  };
  answer = good;
  return { ...nodes, traffic, requesterSocket, phoneSocket, grant, respond, good,
    answerWith: fn => { answer = fn; }, interceptWith: fn => { intercept = fn; } };
}

test('production rosters expose the one-owner relay, backed by verified LAN and a current paired grant', async () => {
  const x = setup();
  const { A, B, C, phoneSocket, grant, traffic } = x;
  const ask = (node, op, args) => node.service.debug.ask(PHONE, op, args);
  assert.deepEqual(A.hub.mesh.known().map(p => p.id), ['B', 'C']);
  assert.deepEqual(B.hub.mesh.known().find(p => p.id === PHONE).via, ['C']);
  await assert.rejects(ask(A, 'log', { file: FILE }), { code: 'unreachable' });
  C.receive(PHONE, { t: T.PHONE_INFO, caps: ['mirror.native', 'debug.log.safe', 'debug.log'] });
  await assert.rejects(ask(C, 'files'), { code: 'unreachable' });
  grant(GRANT);
  assert.equal((await ask(B, 'hello')).data.allowed, false);
  await assert.rejects(ask(B, 'files'), { code: 'not allowed' });
  assert.equal(traffic.filter(x => x.msg.t === T.PHONE_DBG).length, 0);
  C.allow('B', 'other');
  assert.equal((await ask(B, 'hello')).data.allowed, true);
  assert.equal((await ask(B, 'log', { file: FILE, grep: 'COMPUTER' })).bin.toString(), '2000 COMPUTER_CONNECTED\n');
  await assert.rejects(ask(B, 'shot'), { code: 'unknown op' });

  // The owner asks only its current authenticated phone with the Android pairing-time role.
  const phoneCtx = C.hub.sessions.get(PHONE).ctx;
  phoneCtx.authed = false;
  await assert.rejects(ask(C, 'files'), { code: 'unreachable' });
  phoneCtx.authed = true;
  grant(GRANT); // the unauthenticated tenure was retired with its consent
  C.pairs.get(PHONE).diagnosticOs = OS.WIN;
  await assert.rejects(ask(C, 'files'), { code: 'unreachable' });
  C.pairs.get(PHONE).diagnosticOs = OS.ANDROID;
  assert.deepEqual((await ask(C, 'files')).data, [{ name: FILE, size: LOG.length }]);

  // Both Macs verify the live TCP flow on their own side of the requester link.
  const requesterSide = B.hub.sessions.get('C').ctx.ws._socket;
  const beforeHop = traffic.length;
  requesterSide.fixtureInterface = 'wg0';
  await assert.rejects(ask(B, 'files'), { code: 'unreachable' });
  assert.equal(traffic.slice(beforeHop).some(({ msg }) => msg.t === 'dbg.phone.req'), false);
  requesterSide.fixtureInterface = 'en0';
  x.requesterSocket._socket.fixtureInterface = 'wg0';
  await C.service.debug._onPhoneReq({ req: '56'.repeat(16), from: 'B', to: PHONE, hops: 0, op: 'files', args: {} },
    'B', x.requesterSocket);
  assert.equal(traffic.slice(beforeHop).some(({ msg }) => msg.t === T.PHONE_DBG || msg.t === 'dbg.phone.res'), false);
  x.requesterSocket._socket.fixtureInterface = 'en0';
  assert.deepEqual((await ask(B, 'files')).data, [{ name: FILE, size: LOG.length }]);

  const flow = { iface: 'en0', local: '192.168.1.10', remote: '192.168.1.20', localPort: 40370, remotePort: 47800 };
  const sample = (row, hardware = 'Wi-Fi') => async (bin, args) => {
    if (bin === '/usr/bin/nettop') {
      assert.deepEqual(args, ['-L', '1', '-n', '-m', 'tcp', '-p', '120', '-J', 'interface,state']);
      return `,interface,state,\nnode.120,,,\n${row}\n`;
    }
    if (bin === '/sbin/route') {
      assert.deepEqual(args, ['-n', 'get', '-inet', '-ifscope', 'en0', flow.remote]);
      return 'interface: en0\nflags: <UP,HOST,LLINFO>\n';
    }
    assert.equal(bin, '/usr/sbin/networksetup');
    return `Hardware Port: ${hardware}\nDevice: en0\n`;
  };
  const row = 'tcp4 192.168.1.10:40370<->192.168.1.20:47800,en0,Established,';
  assert.equal(await physicalInterface('darwin', flow, sample(row), 120), 'en0');
  assert.equal(await physicalInterface('darwin', flow, sample(row.replace('40370', '40371')), 120), null);
  assert.equal(await physicalInterface('darwin', flow, sample(row.replace('en0', 'utun0')), 120), null);
  assert.equal(await physicalInterface('darwin', flow, sample(row, 'Bluetooth PAN'), 120), null);
  assert.equal(await physicalInterface('linux', flow, sample(row), 120), null);
  assert.equal(await physicalInterface('win32', flow, sample(row), 120), null);

  phoneSocket._socket.fixtureInterface = 'wg0';
  await assert.rejects(ask(C, 'files'), { code: 'unreachable' });
  assert.equal(C.hub.sessions.get(PHONE).connected, true, 'inconclusive interface evidence keeps the session');
  phoneSocket._socket.fixtureInterface = 'en0';
  phoneSocket._socket.remoteAddress = '192.168.2.20'; // private but off-link
  await assert.rejects(ask(C, 'files'), { code: 'unreachable' });
  IFACES.en0[0].address = '203.0.113.10'; // on-link but public
  Object.assign(phoneSocket._socket, { localAddress: '203.0.113.10', remoteAddress: '203.0.113.20' });
  await assert.rejects(ask(C, 'files'), { code: 'unreachable' });
  IFACES.en0[0].address = '192.168.1.10';
  Object.assign(phoneSocket._socket, { localAddress: '192.168.1.10', remoteAddress: '192.168.1.20' });
  assert.deepEqual((await ask(C, 'files')).data, [{ name: FILE, size: LOG.length }]);

  // Logs stop without route evidence while the session keeps carrying ordinary messages.
  const ordinary = (text) => {
    const before = traffic.length;
    assert.equal(C.hub.bus.send(PHONE, { t: T.CLIP, text }), true);
    assert.ok(traffic.slice(before).some(({ to, msg }) => to === PHONE && msg.t === T.CLIP && msg.text === text));
  };
  C.physicalWith(() => Promise.reject(new Error('interface evidence unavailable')));
  await assert.rejects(ask(C, 'files'), { code: 'unreachable' });
  ordinary('unavailable evidence');
  C.physicalWith(flow => flow.socket.fixtureInterface);
  // USB (ADB reverse) arrives on loopback.
  Object.assign(phoneSocket._socket, { remoteAddress: '127.0.0.1', localAddress: '127.0.0.1' });
  await assert.rejects(ask(C, 'files'), { code: 'unreachable' });
  ordinary('adb reverse');
  C.receive(PHONE, { t: 'phone.wired', nonce: CABLE }, { readyState: 1 });
  await assert.rejects(ask(C, 'files'), { code: 'unreachable' });
  C.receive(PHONE, { t: 'phone.wired', nonce: CABLE });
  assert.equal(C.hub.sessions.get(PHONE).connected, true);
  await assert.rejects(ask(C, 'files'), { code: 'unreachable' });

  // Direct diagnostic copies use a hash of the whole peer ID, even when roster IDs contain slashes.
  Object.assign(phoneSocket._socket, { remoteAddress: '192.168.1.20', localAddress: '192.168.1.10', fixtureInterface: 'en0' });
  const tmp = fs.mkdtempSync(path.join(process.env.TMPDIR || require('os').tmpdir(), 'phone-debug-test-'));
  const original = applog.dir;
  applog.dir = () => tmp;
  try {
    const copied = await C.service.ask(PHONE, 'log', { file: FILE, tail: 1048576 });
    assert.equal(copied.ok, true, copied.error);
    assert.match(path.basename(path.dirname(copied.path)), new RegExp(sha256Hex(PHONE) + '$'));
    assert.equal(path.dirname(path.dirname(copied.path)), path.join(tmp, 'peers'));
    assert.deepEqual(fs.readFileSync(copied.path), LOG);
  } finally {
    applog.dir = original;
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('the Mac owner refuses Windows and Linux phone logs on either pairing path but keeps ordinary Debug', async () => {
  for (const os of [OS.WIN, OS.LINUX]) {
    const { B, C, grant, requesterSocket, traffic } = setup(os);
    grant(GRANT);
    const session = C.hub.sessions.get('B');
    const pairing = { macId: 'B', os, diagnosticOs: os, fp: 'fixture', token: 'fixture' };
    const guest = Object.assign(new EventEmitter(), {
      authed: true, transport: 'ip', ws: { ...requesterSocket }, pairing, diagnosticPair: guestPair(pairing),
      send: m => B.receive('C', m),
      onState() {},
    });
    C.hub.links.get = id => id === 'B' ? guest : null;
    C.allow('B');
    for (const socket of [requesterSocket, guest.ws]) {
      if (socket === guest.ws) session.setLink(guest);
      assert.equal((await B.service.debug.ask('C', 'hello')).data.allowed, true);
      const before = traffic.length;
      await C.service.debug._onPhoneReq({
        req: (socket === requesterSocket ? '12' : '34').repeat(16), from: 'B', to: PHONE,
        hops: 0, op: 'log', args: { file: FILE, from: 0, len: 1 },
      }, 'B', socket);
      assert.equal(traffic.slice(before).some(({ msg }) => msg.t === T.PHONE_DBG), false,
        `refuse ${os} log reads through the authenticated ${socket === requesterSocket ? 'host' : 'guest'} socket`);
    }
  }
});

test('phone log validation and queued sends reject malformed or retired grants, pairs and socket tenures', async () => {
  for (const platform of ['mac']) {
    const { Pairing } = require('../../mac/mesh/pairing.js');
    const server = new EventEmitter();
    server.authenticate = () => {};
    const token = '42'.repeat(32);
    const saved = { id: 'fixture-peer', os: OS.WIN, pairedOs: OS.WIN, tokenHash: sha256Hex(token), oldHashes: [sha256Hex('84'.repeat(32))] };
    const storage = { read: (file, fallback) => file === 'paired.json' ? [saved] : fallback, write: () => {} };
    const pairing = new Pairing(server, { id: 'owner', macId: 'owner' }, { storage });
    const hello = { v: PROTOCOL_VERSION, id: saved.id, token, os: OS.ANDROID };
    const ctx = {};
    pairing._hello(ctx, hello);
    assert.equal(saved.os, OS.ANDROID);
    assert.equal(ctx.diagnosticPair, null);
    assert.equal(pairing.diagnosticPair(saved.id).os, null);
    pairing._hello(ctx, { ...hello, os: OS.WIN });
    assert.equal(ctx.diagnosticPair, null, 'ordinary hello cannot establish a missing pairing-time role');
    saved.diagnosticOs = OS.WIN; // fixture for a newly confirmed explicit role
    pairing._hello(ctx, { ...hello, os: OS.WIN, token: '84'.repeat(32) });
    assert.equal(ctx.diagnosticPair, null, 'old credentials may still connect for ordinary features');
    pairing._hello(ctx, { ...hello, os: OS.WIN });
    assert.equal(ctx.diagnosticPair, pairing.diagnosticPair(saved.id).identity);
    const introduced = 'cd'.repeat(16); // a device id: 32 lowercase hex
    pairing.grantFor({ id: introduced, name: 'introduced', os: OS.MAC });
    assert.equal(pairing.diagnosticPair(introduced).identity, null, 'a mesh introduction records no pairing-time role');
  }
  assert.equal(guestPair({ macId: 'owner', fp: 'fixture', token: '42'.repeat(32), diagnosticOs: null }), null,
    'the guest side also needs a recorded pairing-time role');

  const x = setup();
  const { B, C, grant, traffic, respond, good, requesterSocket } = x;
  const ask = (op, args) => B.service.debug.ask(PHONE, op, args);
  grant(GRANT);
  C.allow('B', 'other');
  for (const mutate of [
    m => ({ ...m, op: 'hello' }),
    m => ({ ...m, from: 'other' }),
    m => ({ ...m, bin: 'AB==' }), // incorrect pad bits
    m => ({ ...m, bin: Buffer.alloc(3).toString('base64') }),
    m => ({ ...m, data: { ...m.data, from: 0 } }),
    m => ({ ...m, data: { ...m.data, file: '../TwinDesk.log' } }),
  ]) {
    x.interceptWith(m => m.t === 'dbg.phone.res' ? mutate(m) : m);
    await assert.rejects(ask('log', { file: FILE, from: 1, len: 2 }), { code: 'log unavailable' });
  }
  x.interceptWith(m => m.t === 'dbg.phone.res' ? { ...m, bin: 'AA==', data: [{ name: FILE, size: 65_537 }] } : m);
  await assert.rejects(ask('files'), { code: 'log unavailable' });
  x.interceptWith(m => m);
  const beforeRange = traffic.length;
  await assert.rejects(ask('log', { file: FILE, from: 1, len: 0 }), { code: 'log unavailable' });
  await assert.rejects(ask('log', { file: FILE, tail: 0 }), { code: 'log unavailable' });
  assert.equal(traffic.length, beforeRange);
  x.answerWith(m => m.op === 'read'
    ? respond(m, { name: 'TwinDesk.log.1', from: m.from + 1, len: m.len, size: LOG.length, data: 'MDA=' })
    : good(m));
  await assert.rejects(ask('log', { file: FILE, from: 1, len: 2 }), { code: 'log unavailable' });
  await assert.rejects(ask('log', { file: FILE + '\n' }), { code: 'log unavailable' });
  x.answerWith(m => respond(m, { files: [{ name: FILE, size: LOG.length, path: '/fixture' }] }));
  assert.deepEqual((await ask('files')).data, [{ name: FILE, size: LOG.length }]);

  let release;
  function hold(wanted) {
    return new Promise(resolve => x.answerWith(m => {
      if (m.op === wanted) { release = () => good(m); resolve(); }
      else good(m);
    }));
  }
  let admitted = hold('read');
  let pending = ask('log', { file: FILE });
  await admitted;
  C.allow('B');
  release();
  assert.deepEqual((await pending).bin, LOG, 'an unrelated grant does not cancel this requester');

  admitted = hold('read');
  pending = ask('log', { file: FILE });
  await admitted;
  grant(NEXT_GRANT);
  release();
  await assert.rejects(pending, { code: 'unreachable' });

  admitted = hold('read');
  pending = ask('log', { file: FILE });
  await admitted;
  C.forget('B');
  C.connect('B', OS.MAC);
  release();
  B.hub._peerEvent('closed', 'C');
  await assert.rejects(pending, { code: 'unreachable' });
  assert.ok(C.saves);
  assert.equal((await ask('hello')).data.allowed, false);

  C.allow('B');
  const pair = C.pairs.get('B');
  pair.tokenHash = sha256Hex('fixture-replacement');
  C.hub.emit('change');
  C.connect('B', OS.MAC);
  assert.equal((await ask('hello')).data.allowed, false);

  C.allow('B');
  x.answerWith(good);
  const ctx = C.hub.sessions.get('B').ctx;
  ctx.ws.bufferedAmount = 1024 * 1024;
  const before = traffic.length;
  pending = ask('files');
  await new Promise(resolve => setImmediate(resolve));
  const primary = ctx.ws;
  ctx.ws = { ...requesterSocket };
  C.hub.emit('change');
  ctx.ws = primary;
  C.hub.emit('change');
  primary.bufferedAmount = 0;
  await new Promise(resolve => setTimeout(resolve, 75));
  assert.equal(traffic.slice(before).some(({ msg }) => msg.t === 'dbg.phone.res'), false);
  B.hub._peerEvent('closed', 'C');
  await assert.rejects(pending, { code: 'unreachable' });
});


test('an asynchronous LAN probe is shared only for the observed socket and cannot outlive consent or route revision', async () => {
  const { C, grant, traffic, phoneSocket } = setup();
  let release;
  let probes = 0;
  let started;
  const checking = new Promise(resolve => { started = resolve; });
  C.physicalWith(() => {
    probes++;
    started();
    return new Promise(resolve => { release = resolve; });
  });
  grant(GRANT);
  const ask = () => C.service.debug.ask(PHONE, 'files');
  const one = assert.rejects(ask(), { code: 'unreachable' });
  const two = assert.rejects(ask(), { code: 'unreachable' });
  await checking;
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(probes, 1);
  grant(NEXT_GRANT);
  release('en0');
  await Promise.all([one, two]);
  assert.equal(traffic.filter(({ msg }) => msg.t === T.PHONE_DBG).length, 0);

  let obsolete;
  C.physicalWith(() => new Promise(resolve => { obsolete = resolve; }));
  const moved = assert.rejects(ask(), { code: 'unreachable' });
  await new Promise(resolve => setImmediate(resolve));
  phoneSocket._socket = { ...phoneSocket._socket, remotePort: 59002 };
  C.physicalWith(flow => flow.socket.fixtureInterface);
  assert.deepEqual((await ask()).data, [{ name: FILE, size: LOG.length }]);
  obsolete('en0');
  await moved;
});
