// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
'use strict';

const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { EventEmitter, once } = require('node:events');
const fs = require('node:fs');
const http = require('node:http');
const https = require('node:https');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { WebSocket, WebSocketServer, createWebSocketStream } = require('ws');
const { EmbeddedTailnet } = require('../embedded-tailnet.js');
const { NativeScreen } = require('../../shared/nativescreen.js');
const { FolderShare } = require('../../shared/foldershare.js');

test('embedded control and TURN require a current engine witness and TURN follows the owning session', { timeout: 15000 }, async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-embedded-test-'));
  const key = path.join(dir, 'key.pem');
  const cert = path.join(dir, 'cert.pem');
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', key, '-out', cert,
    '-days', '1', '-subj', '/CN=TwinDesk Fixture', '-addext', 'subjectAltName=IP:127.0.0.1'], { stdio: 'ignore' });
  const wss = new WebSocketServer({ noServer: true });
  const server = Object.assign(new EventEmitter(), { wss, tls: { key: fs.readFileSync(key), cert: fs.readFileSync(cert) } });
  server.send = (ctx, msg) => { ctx.ws.send(JSON.stringify(msg)); return true; };
  const host = new EmbeddedTailnet({
    server, dir, identity: { macId: 'fixture-mac', macName: 'Fixture Mac', fp: 'a'.repeat(64) },
    openLogin() { assert.fail('no real login'); }, onChange() {}, remember() {},
  });
  t.after(() => {
    host.close();
    wss.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  let peer = null;
  let port;
  host._request = async (op, request) => {
    if (op === 'serve') {
      port = request.port;
      return { ok: true, generation: 'fixture' };
    }
    assert.equal(op, 'claimIngress');
    assert.equal(request.port, port);
    assert.equal(request.generation, 'fixture');
    assert.ok(request.sourcePort > 0);
    return peer ? { ok: true, peer } : { ok: false };
  };
  assert.equal(await host._serve(host.epoch), true);
  let accepted = 0;
  wss.on('connection', (ws, req) => {
    assert.equal(server.embeddedPeer(req.socket), 'fixture-phone');
    accepted++;
    server.current = { ws, authed: true, deviceId: 'fixture-pair', embeddedPeer: 'fixture-phone', embeddedMediaWanted: true };
    ws.ctx = server.current;
    ws.on('message', (data) => server.emit('message', JSON.parse(data), ws.ctx, ws));
    server.emit('client', server.current);
  });
  const dial = (route = '/', headers) => new WebSocket(`wss://127.0.0.1:${port}${route}`, { ca: server.tls.cert, headers });
  const rejected = dial();
  await assert.rejects(once(rejected, 'open'));
  assert.equal(accepted, 0);

  peer = 'fixture-phone';
  const ws = dial();
  const [ready] = await once(ws, 'message');
  const media = JSON.parse(ready.toString());
  assert.equal(media.t, 'embedded.media');
  assert.match(media.key, /^[0-9a-f]{64}$/);
  assert.equal(server.current.embeddedIce.iceTransportPolicy, 'relay');
  assert.equal(accepted, 1);

  const headers = { 'X-TwinDesk-Media': media.key };
  peer = 'other-fixture-phone';
  await assert.rejects(once(dial('/embedded/turn', headers), 'open'));
  peer = 'fixture-phone';
  const relay = dial('/embedded/turn', headers);
  await once(relay, 'open');
  const binding = Buffer.from('000100002112a4420102030405060708090a0b0c', 'hex');
  const reply = once(relay, 'message');
  relay.send(binding.subarray(0, 4));
  relay.send(binding.subarray(4));
  const [result, binary] = await reply;
  assert.equal(binary, true);
  assert.equal(result.readUInt16BE(0), 0x0101, 'the real TURN worker answered over the child');
  assert.deepEqual(result.subarray(8, 20), binding.subarray(8, 20));

  server.current.os = 'android';
  server.sendToClient = (msg) => server.send(server.current, msg);
  const screen = new NativeScreen(server);
  t.after(() => screen.stop());
  const sharing = screen.start();
  screen.state({ on: true, w: 100, h: 100 });
  await sharing;
  const upload = () => new Promise((resolve, reject) => {
    const req = https.request(`https://127.0.0.1:${port}/twindesk/mirror`, {
      method: 'POST', ca: server.tls.cert, headers: { 'x-twindesk-mirror': screen.secret },
    }, (res) => {
      res.resume();
      resolve(res.statusCode);
    });
    req.on('error', reject);
    const frame = Buffer.alloc(13);
    frame.writeUInt32BE(1, 8);
    frame[12] = 42;
    req.end(frame);
  });
  peer = 'other-fixture-phone';
  assert.equal(await upload(), 403);
  peer = 'fixture-phone';
  const frame = once(screen, 'video');
  assert.equal(await upload(), 200);
  assert.deepEqual((await frame)[0].data, Buffer.from([42]));

  const folder = path.join(dir, 'shared');
  fs.mkdirSync(folder);
  fs.writeFileSync(path.join(folder, 'fixture.txt'), 'shared file');
  const hub = { get phone() { return server.current; }, server, settings: { shareServe: true }, save() {} };
  const share = new FolderShare(hub, { defaultFolder: folder });
  t.after(() => share.stop());
  const offerMessage = once(ws, 'message');
  await share.host();
  const offer = JSON.parse((await offerMessage)[0]);
  assert.equal(offer.embedded, 1);
  const folderResponse = () => new Promise((resolve, reject) => {
    https.get(`https://127.0.0.1:${port}/embedded/folder/${offer.token}/file?p=fixture.txt`,
      { ca: server.tls.cert }, async (res) => {
        const chunks = [];
        for await (const data of res) chunks.push(data);
        resolve([res.statusCode, Buffer.concat(chunks).toString()]);
      }).on('error', reject);
  });
  peer = 'other-fixture-phone';
  assert.equal((await folderResponse())[0], 403);
  peer = 'fixture-phone';
  assert.deepEqual(await folderResponse(), [200, 'shared file']);

  const phone = https.createServer(server.tls, (_req, res) => res.end('phone folder'));
  phone.listen(0, '127.0.0.1');
  await once(phone, 'listening');
  t.after(() => phone.close());
  const phonePort = phone.address().port;
  const proxy = await share._proxy({
    host: '127.0.0.1', port: phonePort, cert: server.tls.cert,
    open: (callback) => server.current.openEmbeddedDav('fixture-share', callback),
  });
  const ticketMessage = once(ws, 'message');
  const listing = new Promise((resolve, reject) => {
    http.get(`http://127.0.0.1:${proxy}/fixture`, async (res) => {
      const chunks = [];
      for await (const data of res) chunks.push(data);
      resolve([res.statusCode, Buffer.concat(chunks).toString()]);
    }).on('error', reject);
  });
  const ticket = JSON.parse((await ticketMessage)[0]);
  assert.equal(ticket.t, 'embedded.dav.open');
  assert.equal(ticket.share, 'fixture-share');
  const headersDav = { 'X-TwinDesk-Dav': ticket.key };
  const reverse = dial('/embedded/dav', headersDav);
  // Attach the stream before waiting for open: the child writes its TLS hello as soon as the
  // upgrade lands, and a message emitted in the same tick as open would otherwise be lost.
  const reverseStream = createWebSocketStream(reverse);
  await once(reverse, 'open');
  const localDav = net.connect({ host: '127.0.0.1', port: phonePort });
  reverseStream.pipe(localDav).pipe(reverseStream);
  reverseStream.on('error', () => localDav.destroy());
  reverseStream.on('close', () => localDav.destroy());
  assert.deepEqual(await listing, [200, 'phone folder']);
  await assert.rejects(once(dial('/embedded/dav', headersDav), 'open'), 'a consumed ticket cannot open another socket');

  await t.test('ADB uses a single same-node child and closes it with the port grant', async () => {
    const owner = server.current.ws;
    const state = { t: 'adb.state', wifi: true, net: true, embeddedPort: 37123 };
    const sendState = async (report) => {
      const received = once(server, 'message');
      ws.send(JSON.stringify(report));
      await received;
    };
    server.emit('message', state, server.current, {});
    assert.equal(server.embeddedAdbGrant(owner), null);
    await sendState(state);
    const grant = server.embeddedAdbGrant(owner);
    assert.equal(grant.port, state.embeddedPort);
    let closed = 0;
    const tunnel = grant.open(() => true, () => { closed++; });
    const ticketMessage = once(ws, 'message');
    const tcp = net.connect({ host: '127.0.0.1', port: await tunnel.ready });
    const ticket = JSON.parse((await ticketMessage)[0]);
    assert.match(ticket.key, /^[0-9a-f]{64}$/);
    assert.deepEqual(ticket, { t: 'embedded.adb.open', key: ticket.key, port: state.embeddedPort });
    const headers = { 'X-TwinDesk-Adb': ticket.key };
    peer = 'other-fixture-phone';
    await assert.rejects(once(dial('/embedded/adb', headers), 'open'));
    peer = 'fixture-phone';
    const child = dial('/embedded/adb', headers);
    await once(child, 'open');
    await assert.rejects(once(dial('/embedded/adb', headers), 'open'));
    let size = 0;
    const payload = Buffer.alloc(65553, 42);
    const echoed = new Promise((resolve) => {
      const received = [];
      tcp.on('data', (chunk) => {
        received.push(chunk);
        size += chunk.length;
        if (size >= payload.length) resolve(Buffer.concat(received));
      });
    });
    child.on('message', (data, binary) => {
      assert.ok(binary && data.length >= 1 && data.length <= 32768);
      child.send(data);
    });
    tcp.write(payload);
    assert.deepEqual(await echoed, payload);
    const retired = Promise.all([once(tcp, 'close'), once(child, 'close')]);
    const cellular = { t: 'adb.state', wifi: false, net: false, embeddedPort: 5555, embeddedAdbMode: 'cellular' };
    server.emit('message', cellular, server.current, {});
    assert.equal(server.embeddedAdbGrant(owner), grant);
    await sendState(cellular);
    await retired;
    assert.equal(closed, 1);
    assert.equal(grant.open(() => true, assert.fail), null);

    const cellularGrant = server.embeddedAdbGrant(owner);
    assert.equal(cellularGrant.port, 5555);
    assert.equal(cellularGrant.mode, 'cellular');
    await sendState(cellular);
    assert.equal(server.embeddedAdbGrant(owner), cellularGrant);
    const cellularTunnel = cellularGrant.open(() => true, () => { closed++; });
    const cellularTicketMessage = once(ws, 'message');
    const cellularTcp = net.connect({ host: '127.0.0.1', port: await cellularTunnel.ready });
    const cellularTicket = JSON.parse((await cellularTicketMessage)[0]);
    assert.match(cellularTicket.key, /^[0-9a-f]{64}$/);
    assert.deepEqual(cellularTicket, { t: 'embedded.adb.open', key: cellularTicket.key, port: 5555, mode: 'cellular' });

    const cellularRetired = once(cellularTcp, 'close');
    for (const invalid of [
      { ...state, embeddedPort: 5555 },
      { ...cellular, embeddedPort: '5555' },
      { ...state, embeddedAdbMode: 'cellular' },
      { ...state, embeddedAdbMode: null },
    ]) {
      await sendState(invalid);
      assert.equal(server.embeddedAdbGrant(owner), null);
    }
    await cellularRetired;
    assert.equal(closed, 2);
    await assert.rejects(once(dial('/embedded/adb', { 'X-TwinDesk-Adb': cellularTicket.key }), 'open'));
  });

  const closing = Promise.all([once(ws, 'close'), once(relay, 'close'), once(reverse, 'close')]);
  host.close();
  await closing;
  assert.equal(server.current.embeddedIce, null);
});

test('support lines distinguish serving from signed in and report only authenticated phone routes', async (t) => {
  const server = new EventEmitter();
  const lines = [];
  t.mock.method(console, 'log', (...args) => lines.push(args.join(' ')));
  const host = new EmbeddedTailnet({ server, dir: '.', onChange() {} });
  t.after(() => host.close());
  let status = { ok: true, state: 'running' };
  host._request = async () => status;
  host._serve = async () => {
    host.generation = 'private-generation';
    host.backend = { close() {} };
    return true;
  };
  await host._refresh(0);
  status.selfID = 'private-node';
  await host._refresh(0);
  await host._refresh(0);
  const phone = { os: 'ios', name: 'private-name', deviceId: 'private-id', embeddedPeer: 'private-peer' };
  server.emit('client', phone);
  server.emit('client', { ...phone, authed: true });
  server.emit('client', { ...phone, authed: true, os: 'android', embeddedPeer: null, transport: 'embedded-tailnet' });
  server.emit('client', { ...phone, authed: true, os: 'private-value' });
  status = { ok: true, state: 'private-state' };
  await host._refresh(0);
  assert.deepEqual(lines, [
    '[network] state=running serveReady=false',
    '[network] state=running serveReady=true',
    '[network] phone=ios route=embedded-tailnet',
    '[network] phone=android route=ip',
    '[network] state=unknown serveReady=false',
  ]);
});

test('only the current paired local phone learns the serving Mac node, including late startup and moves', async () => {
  for (const mesh of [false, true]) {
    const server = new EventEmitter();
    const sent = [];
    server.send = (ctx, m) => sent.push([ctx.ws, m]);
    if (mesh) server.clients = new Map();
    const host = new EmbeddedTailnet({ server, dir: '.', identity: { macId: 'mac' }, onChange() {} });
    let node = 'new-mac';
    host._request = async () => ({ ok: true, state: 'running', selfID: node });
    host._serve = async () => { host.generation = 'serving'; return true; };
    let paired = true;
    const phone = { deviceId: 'phone', os: 'android', authed: true, ws: { OPEN: 1, readyState: 1 }, address: '127.0.0.1',
      transport: 'ble', canShareMacRoute: () => paired };
    const current = (ctx) => { if (mesh) server.clients.set('phone', ctx); else server.current = ctx; };
    const want = (ws, request = 'a'.repeat(32)) => server.emit('message', { t: 'embedded.route.want', request }, phone, ws);
    current(phone);
    want(phone.ws);
    assert.equal(sent.length, 0);
    await host._refresh(host.epoch);
    await host._refresh(host.epoch);
    assert.deepEqual(sent, [[phone.ws, { t: 'embedded.route', macId: 'mac', node, request: 'a'.repeat(32) }]]);
    const old = phone.ws;
    Object.assign(phone, { ws: { OPEN: 1, readyState: 1 }, transport: 'ip', address: '192.168.1.9' });
    want(old);
    node = 'rotated';
    await host._refresh(host.epoch);
    assert.equal(sent.length, 1);
    want(phone.ws, 'b'.repeat(32));
    assert.deepEqual(sent[1], [phone.ws, { t: 'embedded.route', macId: 'mac', node, request: 'b'.repeat(32) }]);
    node = 'rotated-again';
    await host._refresh(host.epoch);
    assert.equal(sent[2][1].node, node);
    for (const patch of [{ embeddedPeer: 'remote' }, { address: '100.64.0.1' }, { released: true },
      { expectedClose: true }, { authed: false }, { os: 'mac' }, { netemRequested: true }]) {
      const copy = { ...phone, ...patch };
      current(copy);
      server.emit('message', { t: 'embedded.route.want', request: 'a'.repeat(32) }, copy, copy.ws);
    }
    want(phone.ws);
    current(phone);
    paired = false;
    want(phone.ws);
    node = 'after-forget';
    await host._refresh(host.epoch);
    assert.equal(sent.length, 3);
    paired = true;
    node = 'next-session';
    const refreshing = host._refresh(host.epoch);
    const successor = { ...phone, ws: { OPEN: 1, readyState: 1 }, macRouteRequest: null };
    current(successor);
    await refreshing;
    assert.equal(sent.length, 3, 'a delayed refresh cannot follow a replaced session');
    server.emit('message', { t: 'embedded.route.want', request: 'c'.repeat(32) }, successor, successor.ws);
    assert.equal(sent.length, 4);
    assert.equal(sent[3][0], successor.ws);
    assert.equal(sent[3][1].node, node);
    host.close();
  }
});

test('iOS screen relay requires the exact viewer and never enables Android side channels', async (t) => {
  const { EmbeddedMedia, embeddedMediaAllowed } = require('../embedded-media.js');
  const ws = Object.assign(new EventEmitter(), { readyState: 1, OPEN: 1 });
  const ctx = { ws, authed: true, os: 'ios', embeddedPeer: 'fixture-node', embeddedScreenOnly: true,
    canShareMacRoute: () => true };
  const sent = [];
  const media = new EmbeddedMedia({ current: ctx, send: (_, message) => !!sent.push(message) });
  t.after(() => media.closeAll());
  await media.start(ctx);
  assert.equal(sent[0]?.t, 'embedded.media');
  assert.equal(ctx.embeddedIce.iceTransportPolicy, 'relay');
  assert.equal(ctx.openEmbeddedDav, undefined);
  assert.equal(ctx.embeddedMediaReady, undefined);
  const allow = (type, fields = {}, incoming = true, socket = ws) =>
    embeddedMediaAllowed(ctx, { t: type, ...fields }, socket, incoming);
  assert.equal(allow('rtc.offer', { session: 4 }, false), false);
  assert.equal(allow('screen.policy', { accept: true }, true, {}), false);
  assert.equal(allow('screen.policy', { accept: true }), true);
  assert.equal(allow('rtc.offer', { session: 4 }, false), true);
  assert.equal(allow('rtc.answer', { session: 4 }), true);
  assert.equal(allow('rtc.ice', { session: 3 }), false);
  for (const type of ['rtc.offer', 'rtc2.answer', 'in.mm', 'screen.space', 'phone.mirror.want', 'audio.policy', 'cam.offer']) {
    assert.equal(allow(type), false, type);
  }
  assert.equal(allow('screen.ctl', { share: false }), true);
  assert.equal(allow('rtc.offer', { session: 5 }, false), false);
  assert.equal(allow('screen.policy', { accept: false }), true);
  assert.equal(allow('rtc.answer', { session: 4 }), false);
  ctx.canShareMacRoute = () => false;
  assert.equal(allow('screen.policy', { accept: true }), false);
});

test('interactive iOS viewer binds Direct input and display requests to one live grant', async (t) => {
  const { EmbeddedMedia, embeddedMediaAllowed } = require('../embedded-media.js');
  const { Input } = require('../input.js');
  const ws = Object.assign(new EventEmitter(), { readyState: 1, OPEN: 1 });
  let allowed = true;
  const ctx = { ws, authed: true, os: 'ios', deviceId: 'pad', embeddedPeer: 'node',
    embeddedScreenOnly: true, embeddedScreenInput: true, canShareMacRoute: () => true };
  ws.ctx = ctx;
  const sent = [], injected = [];
  const server = Object.assign(new EventEmitter(), { current: ctx, send: (_, m) => {
    if (!embeddedMediaAllowed(ctx, m, ws, false)) return false;
    return !!sent.push(m);
  }, sendToClient: m => server.send(ctx, m) });
  const media = new EmbeddedMedia(server);
  t.after(() => media.closeAll());
  await media.start(ctx);
  const target = { id: 1, bounds: { x: 0, y: 0, width: 800, height: 600 }, session: 4 };
  const helper = { running: true, send: op => injected.push(op), request: async () => ({ text: true, secure: true }) };
  const input = new Input(server, helper, { target: () => target }, { enabled: () => allowed });
  const stream = Object.assign(new EventEmitter(), { session: 4, viewer: true, view: { status: 'starting' },
    lockLifetime: 0, noteLock() { this.lockLifetime++; this.emit('lock'); },
    active: { session: 4, socket: ws, width: 800, height: 600 },
    viewedDisplay: () => ({ ...target, pixelWidth: 800, pixelHeight: 600 }) });
  const powerMonitor = Object.assign(new EventEmitter(), { getSystemIdleState: () => 'active' });
  const wiring = fs.readFileSync(require.resolve('../services.js'), 'utf8');
  require('node:vm').runInNewContext(wiring.slice(wiring.indexOf('  let locked ='), wiring.indexOf('  const desktopGate =')), {
    stream, server, input, helper, powerMonitor, s: () => ({ sharing: { remote: true } }),
    systemPreferences: { isTrustedAccessibilityClient: () => true, getMediaAccessStatus: () => 'granted' },
  });
  const receive = (m, owner = ws) => {
    if (!embeddedMediaAllowed(ctx, m, owner, true)) return false;
    server.emit('t:' + m.t, m, ctx, owner);
    return true;
  };
  const click = { t: 'in.md', b: 0, x: 0.3, y: 0.5 };
  assert.equal(receive(click), false);
  assert.ok(receive({ t: 'screen.policy', accept: true, inputEpoch: true, displayPicker: true }));
  assert.ok(server.sendToClient({ t: 'rtc.offer', session: 4 }));
  assert.equal(receive(click), false);
  const sync = () => stream.emit('change');
  sync();
  assert.equal(sent.at(-1).t, 'rtc.offer', 'no grant before live capture');
  stream.view.status = 'live';
  sync();
  const grant = sent.at(-1);
  assert.equal(grant.t, 'stream.input');
  const scope = { session: grant.session, inputEpoch: grant.inputEpoch };
  for (const m of [{ ...click, wid: 2 }, { t: 'in.other' }, { t: 'screen.any' }, { t: 'audio.offer' }]) {
    assert.equal(receive({ ...m, ...scope }), false);
  }
  assert.equal(receive({ ...click, ...scope }, {}), false);
  assert.ok(receive({ t: 'screen.ctl', share: true, displayId: '2', ...scope }));
  assert.ok(receive({ t: 'screen.desktops', epoch: 1, ...scope }));
  assert.ok(receive({ ...click, ...scope }));
  assert.deepEqual(injected, ['input']);
  assert.ok(receive({ ...click, ...scope, t: 'in.mu', focus: 9, focusMiss: true }));
  await new Promise(resolve => setTimeout(resolve, 250));
  assert.deepEqual(sent.at(-1), { t: 'screen.textFocus', ...scope, focus: 9, secure: true });
  assert.ok(receive({ t: 'in.kd', code: 'KeyA', ...scope }));
  allowed = false;
  sync();
  assert.deepEqual(injected, ['input', 'input', 'input', 'releaseAll']);
  allowed = true;
  sync();
  assert.equal(receive({ ...click, ...scope }), false);
  const next = { ...click, session: 4, inputEpoch: sent.at(-1).inputEpoch };
  assert.ok(receive(next));
  assert.ok(server.sendToClient({ t: 'rtc.offer', session: 4 }));
  assert.equal(receive(next), false);
  assert.equal(injected.at(-1), 'releaseAll');
  sync();
  powerMonitor.emit('lock-screen');
  assert.equal(stream.lockLifetime, 1);
  assert.equal(sent.at(-1).on, false);
  powerMonitor.emit('unlock-screen');
  assert.equal(stream.lockLifetime, 2);
  assert.equal(sent.at(-1).on, true);
  ctx.canShareMacRoute = () => false;
  assert.equal(receive({ ...next, inputEpoch: sent.at(-1).inputEpoch }), false);
});

// A controller over a fake helper: every RPC is recorded, and a test decides
// when `start` answers.
function startupFixture(t) {
  const remembered = [];
  const host = new EmbeddedTailnet({
    server: new EventEmitter(), dir: os.tmpdir(), identity: { macId: 'fixture-mac', macName: 'Fixture Mac', fp: 'a'.repeat(64) },
    openLogin() { assert.fail('no real login'); }, onChange() {}, remember: (on) => remembered.push(on),
  });
  host.available = true;
  host._launch = () => { host.child = { stdin: { end() {} }, exitCode: 0, once() {}, kill() {} }; };
  const calls = [], starts = [];
  host._request = (op) => {
    calls.push(op);
    if (op === 'start') return new Promise((resolve) => starts.push(resolve));
    return Promise.resolve(op === 'status' ? { ok: true, state: 'needsLogin' } : { ok: true });
  };
  const tick = () => new Promise((resolve) => setImmediate(resolve));
  const answer = async (reply = { ok: true }) => {
    await tick();
    assert.ok(starts.length, 'no start is waiting for an answer');
    starts.shift()(reply);
    await tick();
  };
  const count = (op) => calls.filter((name) => name === op).length;
  t.after(() => host.close());
  return { host, calls, count, answer, tick, remembered };
}

test('only a stable serving generation polls slowly and activity restores fast checks', async t => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const { host, tick } = startupFixture(t);
  let status = { ok: true, state: 'running', selfID: 'node' };
  let polls = 0;
  host._request = async op => {
    if (op !== 'status') return { ok: true };
    polls++;
    return status;
  };
  host._serve = async () => {
    host.backend = { close() {} };
    host.generation = 'serving';
    return true;
  };
  const next = async ms => {
    const before = polls;
    t.mock.timers.tick(ms - 1);
    assert.equal(polls, before);
    t.mock.timers.tick(1);
    await tick();
    assert.equal(polls, before + 1);
  };
  await host.start();
  await next(1200);
  await next(15000);
  status = null;
  await next(15000);
  assert.equal(host.state, 'error');
  status = { ok: true, state: 'running', selfID: 'node' };
  await next(1200);
  await next(1200);
  status.selfID = 'rotated';
  await next(15000);
  await next(1200);
  host.pairingQr();
  await next(1200);
  host.server.emit('client', { authed: true, os: 'ios' });
  await next(1200);
  await host.stop();
  const stopped = polls;
  t.mock.timers.tick(30000);
  assert.equal(polls, stopped);
});

for (const [name, first] of [['start(false) and start(true)', false], ['two start(true) calls', true]]) {
  test(`overlapping ${name} send one start and one login`, async (t) => {
    const f = startupFixture(t);
    const a = f.host.start(first);
    const b = f.host.start(true);
    await f.answer();
    await Promise.all([a, b]);
    assert.equal(f.count('start'), 1);
    assert.equal(f.count('login'), 1);
  });
}

test('two start(true) calls joining a background start after its login point send one login', async (t) => {
  const f = startupFixture(t);
  const status = [];
  const request = f.host._request;
  f.host._request = (op) => op === 'status'
    ? (f.calls.push(op), new Promise((resolve) => status.push(resolve)))
    : request(op);
  const background = f.host.start(false);
  await f.answer();
  const a = f.host.start(true), b = f.host.start(true);
  f.host._request = request;
  status.shift()({ ok: true, state: 'needsLogin' });
  await Promise.all([background, a, b]);
  assert.equal(f.count('login'), 1);
});

for (const [name, end] of [['stop()', (host) => host.stop()], ['close()', (host) => host.close()]]) {
  test(`${name} during a startup leaves no retry or login behind`, async (t) => {
    const f = startupFixture(t);
    const a = f.host.start(false);
    const b = f.host.start(true);
    await f.tick();
    await end(f.host);
    await f.answer(null);
    await Promise.all([a, b]);
    await f.tick();
    assert.equal(f.count('start'), 1);
    assert.equal(f.count('login'), 0);
  });
}

for (const [name, reply] of [['failed', { ok: false, error: 'logout-state' }], ['timed-out', null]]) {
  test(`a ${name} sign-out keeps Sign out available without restarting at launch`, async (t) => {
    const f = startupFixture(t);
    f.host.enabled = true;
    f.host._request = async () => reply;
    const view = await f.host.stop(true);
    assert.equal(view.state, 'error');
    assert.equal(view.enabled, true);
    assert.equal(f.remembered.at(-1), false);
  });
}

test('a completed sign-out hides Sign out, including when revocation is unconfirmed', async (t) => {
  const f = startupFixture(t);
  f.host.enabled = true;
  f.host._request = async () => ({ ok: true, remoteRevoked: false, warning: 'remote-revocation-unconfirmed' });
  const view = await f.host.stop(true);
  assert.equal(view.enabled, false);
  assert.equal(view.warning, 'remote-revocation-unconfirmed');
});

test('sign-out waits 20 seconds for the helper and other requests 8', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const f = startupFixture(t);
  delete f.host._request;
  f.host.child = { stdin: { write() {}, end() {} }, exitCode: 0, once() {}, kill() {} };
  for (const [op, ms] of [['logout', 20000], ['status', 8000]]) {
    let settled = false;
    const request = f.host._request(op).then(() => { settled = true; });
    t.mock.timers.tick(ms - 1);
    await f.tick();
    assert.equal(settled, false, `${op} gave up early`);
    t.mock.timers.tick(1);
    await request;
  }
});
