// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Forget ends a phone's reconnect grace instead of holding the Mac against computers.
// The real held Server and Pairing route and commit; no listening sockets or devices.
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { test, mock } = require('node:test');
const { execFileSync } = require('child_process');
process.env.NODE_PATH = [process.env.NODE_PATH, path.join(__dirname, '../../mac/node_modules')].filter(Boolean).join(path.delimiter);
require('module').Module._initPaths();
const P = require('../../shared/protocol');
const store = require('../store');
const { Pairing } = require('../pairing');
const { Server } = require('../server');

const ID = { macId: 'mac', macName: 'Mac', fp: 'ab'.repeat(32) };
const ANDROID = 'android', DESKTOP = 'desktop', TOKEN = 'test-token';

function socket(server) {
  const sent = [];
  const ws = { OPEN: 1, readyState: 1, send(raw) { sent.push(JSON.parse(raw)); }, close() { this.readyState = 3; }, terminate() { this.readyState = 3; } };
  const ctx = { ws, authed: false, address: '127.0.0.1', transport: 'ip', connectedAt: Date.now(), lastRx: Date.now(), released: false, alt: null };
  ws.ctx = ctx;
  server.sockets.add(ctx);
  return { ws, ctx, sent };
}
function send(server, sock, msg) { server._onMessage(sock.ctx, Buffer.from(JSON.stringify(msg)), false, sock.ws); }
function hello(server, id = ANDROID, extra = {}) {
  const sock = socket(server);
  send(server, sock, { t: 'hello', v: P.PROTOCOL_VERSION, id, name: id, os: id === ANDROID ? P.OS.ANDROID : P.OS.WIN, token: TOKEN, ...extra });
  return sock;
}
function error(sock) { return sock.sent.find((m) => m.t === P.T.ERROR); }
function closed(server, sock) { sock.ws.close(); server._onSocketClose(sock.ws); }
function host(dir, tls) {
  store.init(dir);
  store.write('paired.json', [ANDROID, DESKTOP].map((id) => ({ id, name: id, os: id === ANDROID ? P.OS.ANDROID : P.OS.WIN, tokenHash: P.sha256Hex(TOKEN) })));
  const server = new Server(tls, { hold: true });
  const pairing = new Pairing(server, ID, { busy: () => false, yieldTo: () => {} });
  return { server, pairing };
}
// A phone hello held on the fast-files v2 wait, so Forget can land while it is still connecting.
async function deferred(server, mutate) {
  let release;
  const wait = new Promise((resolve) => { release = resolve; });
  server.fxOn = true;
  server.fx2Wait = () => wait;
  const sock = hello(server, ANDROID, { fx: 1, fx2: 1 });
  assert.strictEqual(sock.ctx.authed, false);
  assert.strictEqual(sock.sent.length, 0);
  mutate(sock);
  release();
  await wait;
  await new Promise(setImmediate);
  return sock;
}

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'forget-phone-'));
execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=test', '-keyout', path.join(root, 'key'), '-out', path.join(root, 'cert')], { stdio: 'ignore' });
const tls = { keyPem: fs.readFileSync(path.join(root, 'key')), certPem: fs.readFileSync(path.join(root, 'cert')) };
let n = 0;
function nextDir() { return path.join(root, String(++n)); }

test('Forget while the phone is connected leaves no grace, and a computer connects', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const h = host(nextDir(), tls);
  try {
    const phone = hello(h.server);
    assert.strictEqual(phone.ctx.authed, true);
    let terminated = 0;
    phone.ws.terminate = () => { terminated++; phone.ws.readyState = 3; };
    h.pairing.forget(ANDROID);
    assert.strictEqual(h.server.phoneGrace, null, 'a forgotten phone gets no grace');
    assert.strictEqual(terminated, 0);
    mock.timers.tick(1000);
    assert.strictEqual(terminated, 1, 'a phone that never answers the close is terminated after 1 s');
    closed(h.server, phone);
    assert.strictEqual(h.server.phoneHolds(), false);
    const desktop = hello(h.server, DESKTOP);
    assert.strictEqual(desktop.ctx.authed, true);
    assert.strictEqual(error(desktop), undefined);
  } finally { mock.timers.reset(); h.server.close(); }
});

test('Forget while the phone is already in its grace ends the grace', () => {
  const h = host(nextDir(), tls);
  try {
    const phone = hello(h.server);
    closed(h.server, phone);
    assert.strictEqual(h.server.phoneGrace.id, ANDROID);
    h.pairing.forget(ANDROID);
    assert.strictEqual(h.server.phoneGrace, null);
    assert.strictEqual(h.server.phoneHolds(), false);
    const desktop = hello(h.server, DESKTOP);
    assert.strictEqual(desktop.ctx.authed, true);
    assert.strictEqual(error(desktop), undefined);
  } finally { h.server.close(); }
});

test('A drop that is not a Forget still holds the grace and refuses a computer', () => {
  const h = host(nextDir(), tls);
  try {
    const phone = hello(h.server);
    closed(h.server, phone);
    assert.strictEqual(h.server.phoneGrace.id, ANDROID);
    const desktop = hello(h.server, DESKTOP);
    assert.strictEqual(desktop.ctx.authed, false);
    assert.strictEqual(error(desktop).code, P.E.BUSY);
    assert.strictEqual(h.server.phoneGrace.id, ANDROID);
  } finally { h.server.close(); }
});

test('Forgetting another device leaves the phone grace', () => {
  const h = host(nextDir(), tls);
  try {
    const phone = hello(h.server);
    closed(h.server, phone);
    h.pairing.forget(DESKTOP);
    assert.strictEqual(h.server.phoneGrace.id, ANDROID);
    assert.strictEqual(h.server.phoneHolds(), true);
  } finally { h.server.close(); }
});

test('Forget during the fast-files wait ends the pending phone hello', async () => {
  const h = host(nextDir(), tls);
  try {
    hello(h.server); // a committed phone session sets the return consent the reclaim later reads
    h.server.current = null;
    h.server.endPhoneGrace();
    const pending = await deferred(h.server, () => { h.pairing.forget(ANDROID); });
    assert.strictEqual(pending.ctx.authed, false);
    assert.strictEqual(h.server.current, null);
    assert.strictEqual(h.server.phoneGrace, null);
    const desktop = hello(h.server, DESKTOP);
    assert.strictEqual(desktop.ctx.authed, true);
    assert.strictEqual(error(desktop), undefined);
  } finally { h.server.close(); }
});
