// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Real held Server/Pairing routing and commit gates; no listening sockets or devices.
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { EventEmitter } = require('node:events');
const { mock } = require('node:test');
const { sleepWake } = require('../sleepwake');
const { execFileSync } = require('child_process');
process.env.NODE_PATH = [process.env.NODE_PATH, path.join(__dirname, '../../mac/node_modules')].filter(Boolean).join(path.delimiter);
require('module').Module._initPaths();
const P = require('../protocol');
const { Discovery } = require('../../mac/discovery');
const store = require('../../mac/store');
const { Pairing } = require('../../mac/pairing');
const { Server } = require('../../mac/server');
const { Phone } = require('../../mac/phone');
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
function hello(server, reclaim = false, id = ANDROID, extra = {}) {
  const sock = socket(server);
  send(server, sock, { t: 'hello', v: P.PROTOCOL_VERSION, id, name: id, os: id === ANDROID ? P.OS.ANDROID : P.OS.WIN, token: TOKEN,
    ...(reclaim ? { rc: 1, resume: '0', fx: 1, fx2: 1 } : {}), ...extra });
  return sock;
}
function error(sock) { return sock.sent.find((m) => m.t === P.T.ERROR); }
function closed(server, sock) { sock.ws.close(); server._onSocketClose(sock.ws); }
function bye(server, sock, retry = false) { send(server, sock, { t: 'bye', ...(retry ? { retry: true } : {}) }); server._onSocketClose(sock.ws); }
function host(dir, tls, initialize = true) {
  store.init(dir);
  if (initialize) store.write('paired.json', [ANDROID, DESKTOP].map((id) => ({ id, name: id, os: id === ANDROID ? P.OS.ANDROID : P.OS.WIN, tokenHash: P.sha256Hex(TOKEN) })));
  const server = new Server(tls, { hold: true });
  let busy = false;
  const yields = [];
  const pairing = new Pairing(server, ID, { busy: () => busy, yieldTo: () => yields.push(true) });
  return { server, pairing, yields, busy(on) { busy = on; } };
}
async function deferred(server, mutate) {
  let release;
  const wait = new Promise((resolve) => { release = resolve; });
  server.fxOn = true;
  server.fx2Wait = () => wait;
  const sock = hello(server, true);
  assert.strictEqual(sock.ctx.authed, false);
  assert.strictEqual(sock.sent.length, 0);
  mutate(sock);
  release();
  await wait;
  await new Promise(setImmediate);
  return sock;
}

async function mainPath(dir, tls) {
  const beacon = new Discovery(ID, P.PORT, { rc: true })._beaconMsg();
  assert.strictEqual(beacon.rc, 1);
  assert.strictEqual(new Discovery(ID)._beaconMsg().rc, undefined);
  let h = host(dir, tls);
  try {
    const { server } = h;
    const powerMonitor = new EventEmitter();
    const invites = [];
    const ended = [];
    const closeEvents = [];
    let noReclaim = 0;
    assert.strictEqual(typeof server.sleep, 'function', 'Mac server handles suspend and resume');
    const sleep = server.sleep.bind(server);
    server.sleep = (on) => {
      const id = sleep(on);
      if (on) ended.push(id);
      return id;
    };
    server.on('closed', (ctx, unexpected = false, ...extra) => closeEvents.push([ctx, unexpected, ...extra]));
    server.on('noreclaim', () => noReclaim++);
    mock.timers.enable({ apis: ['setInterval'] });
    sleepWake({ powerMonitor, server: () => server, discovery: () => ({
      get: (id) => id === ANDROID ? { address: '192.0.2.1' } : null,
      invite: (address) => invites.push(address),
    }) });
    const first = hello(server);
    first.ws.close = function () { this.readyState = 2; };
    assert.strictEqual(first.ctx.authed, true);
    assert.strictEqual(first.sent[0].rc, 1);
    assert.strictEqual(h.pairing.returnPhone, ANDROID);
    powerMonitor.emit('suspend');
    assert.deepStrictEqual(ended, [ANDROID]);
    assert.strictEqual(server.current, null);
    assert.strictEqual(server.phoneGrace, null);
    assert.strictEqual(noReclaim, 0);
    assert.strictEqual(error(first).code, P.E.ASLEEP);
    assert.strictEqual(error(hello(h.server)).code, P.E.ASLEEP);
    assert.strictEqual(error(hello(h.server, true)).code, P.E.ASLEEP);
    assert.deepStrictEqual(store.read('phone-return.json', null), { id: ANDROID });
    powerMonitor.emit('resume');
    mock.timers.tick(2000);
    mock.timers.reset();
    assert.deepStrictEqual(invites, ['192.0.2.1']);
    const awake = hello(h.server, true);
    assert.strictEqual(awake.ctx.authed, true);
    server._onSocketClose(first.ws, 1006);
    assert.deepStrictEqual(closeEvents, [[first.ctx, false]]);
    assert.strictEqual(server.current, awake.ctx);
    closed(h.server, awake);
    h.server.endPhoneGrace();
    assert.strictEqual(h.server.current, null);
    // Restart with the persisted last-owner consent, after the legacy grace is gone.
    h.server.close();
    h = host(dir, tls, false);
    const returned = await deferred(h.server, () => {});
    assert.strictEqual(returned.ctx.authed, true);
    assert.strictEqual(h.server.current, returned.ctx);
    assert.deepStrictEqual(h.yields, []);
    // Background pause after the Mac committed welcome: no stale grace, and no durable Stop.
    bye(h.server, returned, true);
    assert.strictEqual(h.server.current, null);
    assert.strictEqual(h.server.phoneGrace, null);
    assert.strictEqual(h.pairing.returnPhone, ANDROID);
    const again = await deferred(h.server, () => {});
    assert.strictEqual(again.ctx.authed, true);
    const newest = await deferred(h.server, () => {});
    bye(h.server, again);
    assert.strictEqual(h.server.current, newest.ctx, 'superseded same-phone BYE cannot end the replacement');
    assert.strictEqual(h.pairing.returnPhone, ANDROID, 'superseded BYE cannot revoke the new session consent');
    bye(h.server, newest);
    assert.strictEqual(h.pairing.returnPhone, null);
    assert.strictEqual(h.server.phoneGrace, null);
    assert.strictEqual(error(hello(h.server, true)).code, P.E.RELEASED);
    const restored = hello(h.server);
    assert.strictEqual(restored.ctx.authed, true, 'explicit Connect restores consent');
    restored.ws.close = first.ws.close;
    h.server.sleep(true);
    h.server.sleep(false);
    assert.strictEqual(hello(h.server, false, DESKTOP).ctx.authed, true);
  } finally { mock.timers.reset(); h.server.close(); }
}

async function failurePath(dir, tls) {
  const h = host(dir, tls);
  const { server, pairing } = h;
  const free = () => { server.current = null; server.endPhoneGrace(); };
  try {
    hello(server);
    free();
    const slept = await deferred(server, () => {
      server.sleep(true);
      server.sleep(false);
    });
    assert.strictEqual(error(slept).code, P.E.ASLEEP);
    assert.strictEqual(slept.ctx.authed, false);
    assert.strictEqual(pairing.returnPhone, ANDROID);
    const raced = await deferred(server, () => { hello(server, false, DESKTOP); });
    assert.strictEqual(error(raced).code, P.E.RELEASED);
    assert.strictEqual(server.current.deviceId, DESKTOP);
    assert.deepStrictEqual(h.yields, []);
    free();
    assert.strictEqual(error(hello(server, true)).code, P.E.RELEASED, 'replacement durably revokes old owner');
    hello(server);
    free();
    h.busy(true);
    assert.strictEqual(error(hello(server, true)).code, P.E.BUSY);
    h.busy(false);
    const phone = new Phone({ server, raw: server, pairing, discovery: { list() { return []; }, get() { return null; } } });
    assert.strictEqual(server.phoneGrace, null);
    assert.deepStrictEqual(phone.view.returning, { id: ANDROID, name: ANDROID }, 'return stays visible after grace expires');
    let phoneChanges = 0;
    phone.on('change', () => phoneChanges++);
    const stopped = await deferred(server, () => { phone.disconnect(); });
    assert.ok(phoneChanges > 0, 'Disconnect refreshes the pending return UI');
    assert.strictEqual(stopped.ctx.released, true);
    assert.strictEqual(stopped.ctx.authed, false);
    assert.ok(!stopped.sent.some((m) => m.t === P.T.WELCOME));
    assert.strictEqual(store.read('phone-return.json', null), null);
    assert.strictEqual(phone.view.returning, null, 'Disconnect clears the visible pending return');
    assert.strictEqual(error(hello(server, true)).code, P.E.RELEASED);
    hello(server);
    free();
    const cancelled = await deferred(server, (sock) => { bye(server, sock); });
    assert.strictEqual(cancelled.ctx.authed, false);
    assert.strictEqual(pairing.returnPhone, null);
    hello(server);
    free();
    const superseded = await deferred(server, (pending) => {
      server.fxOn = false;
      const newer = hello(server, true);
      assert.strictEqual(newer.ctx.authed, true);
      closed(server, newer);
      server.endPhoneGrace();
      bye(server, pending);
    });
    assert.strictEqual(superseded.ctx.authed, false);
    assert.strictEqual(pairing.returnPhone, ANDROID, 'pending old BYE cannot revoke a newer disconnected session');
    pairing.forget(ANDROID);
    assert.strictEqual(error(hello(server, true)).code, P.E.BAD_TOKEN);
    assert.strictEqual(store.read('phone-return.json', null), null);
    const write = store.write;
    store.write('phone-return.json', { id: ANDROID });
    pairing.returnPhone = ANDROID;
    try {
      store.write = (name, value) => { if (name === 'phone-return.json') throw Object.assign(Error('disk full'), { code: 'ENOSPC' }); return write(name, value); };
      assert.doesNotThrow(() => pairing.clearReturn(), 'storage failure cannot escape into Disconnect');
      assert.strictEqual(pairing.returnPhone, null);
      assert.strictEqual(fs.existsSync(store.filePath('phone-return.json')), false, 'failed atomic clear removes positive consent');
      assert.doesNotThrow(() => pairing.rememberReturn({ os: P.OS.ANDROID, deviceId: ANDROID }));
      assert.strictEqual(pairing.returnPhone, null, 'failed write cannot authorize return');
    } finally { store.write = write; }
    store.write('phone-return.json', { id: ANDROID });
    pairing.returnPhone = ANDROID;
    const unlink = fs.unlinkSync;
    try {
      store.write = (name, value) => { if (name === 'phone-return.json') throw Object.assign(Error('read only'), { code: 'EROFS' }); return write(name, value); };
      fs.unlinkSync = () => { throw Object.assign(Error('read only'), { code: 'EROFS' }); };
      assert.strictEqual(pairing.clearReturn(ANDROID), false);
      assert.strictEqual(pairing.returnPhone, null);
    } finally { store.write = write; fs.unlinkSync = unlink; }
    assert.strictEqual(pairing.clearReturn(ANDROID), true, 'retry durable revocation when storage recovers');
    assert.strictEqual(store.read('phone-return.json', 'missing'), null);
  } finally { server.close(); }
}

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'reclaim-'));
execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=test', '-keyout', path.join(root, 'key'), '-out', path.join(root, 'cert')], { stdio: 'ignore' });
const tls = { keyPem: fs.readFileSync(path.join(root, 'key')), certPem: fs.readFileSync(path.join(root, 'cert')) };

function netemWithoutTestTurn() {
  const { server } = host(path.join(root, 'netem'), tls);
  const usbIce = { iceServers: [{ urls: 'turn:127.0.0.1:47802?transport=tcp', credential: 'fixture' }] };
  server.iceFor = () => usbIce;
  try {
    const testPhone = hello(server, false, ANDROID, { netem: 1 });
    assert.strictEqual(testPhone.sent[0].t, P.T.WELCOME);
    assert.strictEqual(testPhone.ctx.ice, null);
    for (const t of [P.T.RTC_OFFER, P.T.AUDIO_OFFER]) {
      assert.ok(server.send(testPhone.ctx, { t }));
      assert.strictEqual(testPhone.sent.find(m => m.t === t).ice, undefined);
    }
    const usbPhone = hello(server);
    assert.strictEqual(usbPhone.sent[0].t, P.T.WELCOME);
    assert.strictEqual(usbPhone.ctx.ice, usbIce);
    assert.ok(server.send(usbPhone.ctx, { t: P.T.RTC_OFFER }));
    assert.deepStrictEqual(usbPhone.sent.find(m => m.t === P.T.RTC_OFFER).ice, usbIce);
  } finally { server.close(); }
}

// A computer's hello can wait for the files engine too. What refused it at its hello refuses it at the
// commit: a phone that connected meanwhile is not evicted.
async function computerWaits(dir, tls) {
  const h = host(dir, tls);
  const { server, pairing } = h;
  const SECOND = 'desktop-2';
  pairing.paired.push({ id: SECOND, name: SECOND, os: P.OS.WIN, tokenHash: P.sha256Hex(TOKEN) });
  const free = () => { server.current = null; server.endPhoneGrace(); };
  const waiting = async (extra, meanwhile) => {
    let release;
    const wait = new Promise((resolve) => { release = resolve; });
    server.fxOn = true;
    server.fx2Wait = () => wait;
    const sock = hello(server, false, DESKTOP, { fx: 1, fx2: 1, ...extra });
    assert.strictEqual(sock.sent.length, 0, 'the welcome waits');
    const other = meanwhile();
    release();
    await wait;
    await new Promise(setImmediate);
    return { sock, other };
  };
  const refused = (sock, why) => {
    assert.strictEqual(error(sock)?.code, P.E.BUSY, why);
    assert.strictEqual(sock.ctx.authed, false, why);
    assert.ok(!sock.sent.some((m) => m.t === P.T.WELCOME), why);
  };
  try {
    const raced = await waiting({}, () => hello(server));
    refused(raced.sock, 'a phone connected meanwhile');
    assert.strictEqual(server.current, raced.other.ctx, 'the phone keeps the session');
    assert.strictEqual(error(raced.other), undefined, 'the phone is not told it was replaced');
    free();
    refused((await waiting({}, () => closed(server, hello(server)))).sock, 'a phone that dropped may come back');
    free();
    refused((await waiting({}, () => h.busy(true))).sock, 'this Mac became a guest meanwhile');
    h.busy(false);
    const second = await waiting({}, () => hello(server, false, SECOND));
    refused(second.sock, 'another computer connected meanwhile');
    assert.strictEqual(server.current, second.other.ctx);
    free();
    const alone = await waiting({}, () => {});
    assert.strictEqual(alone.sock.ctx.authed, true, 'nobody came: it connects');
    const again = await waiting({}, () => {});
    assert.strictEqual(server.current, again.sock.ctx, 'its own older session does not refuse it');
    free();
    const took = await waiting({ takeover: true }, () => hello(server));
    assert.strictEqual(server.current, took.sock.ctx, 'an explicit Take over still takes the session');
    free();
    const phone = await deferredPhone(server, () => hello(server, false, SECOND));
    assert.strictEqual(server.current, phone.ctx, 'a phone still takes it from a computer');
  } finally { server.close(); }
}

async function deferredPhone(server, meanwhile) {
  let release;
  const wait = new Promise((resolve) => { release = resolve; });
  server.fx2Wait = () => wait;
  const sock = hello(server, false, ANDROID, { fx: 1, fx2: 1 });
  meanwhile();
  release();
  await wait;
  await new Promise(setImmediate);
  return sock;
}

// Forget and Disconnect end the session at once: its resume key is no way back while the old socket
// is still closing (up to 30 s on a dead path).
function resumeAfterForget(dir, tls) {
  for (const [why, end] of [['Forget', (h) => h.pairing.forget(ANDROID)], ['Disconnect', (h) => h.server.release()]]) {
    const h = host(path.join(dir, why), tls);
    const { server } = h;
    try {
      const old = hello(server);
      const resume = old.sent[0].resume;
      const comeBack = (key) => {
        const sock = socket(server);
        send(server, sock, { t: 'hello', v: P.PROTOCOL_VERSION, id: ANDROID, resume: key });
        return sock;
      };
      const moved = comeBack(resume);
      assert.strictEqual(moved.sent[0].resumed, true, 'a live session still moves');
      assert.strictEqual(server.current.ws, moved.ws);

      end(h);
      assert.strictEqual(server.current, old.ctx, 'its close event has not come yet');
      const late = comeBack(resume);
      assert.strictEqual(error(late)?.code, P.E.BAD_MESSAGE, why);
      assert.ok(!late.sent.some((m) => m.t === P.T.WELCOME), why);
      assert.notStrictEqual(old.ctx.ws, late.ws, why);
      server._onSocketClose(moved.ws);
      assert.strictEqual(server.current, null, why);
    } finally { server.close(); }
  }
}

(async () => {
  try { netemWithoutTestTurn(); await computerWaits(path.join(root, 'computer'), tls); resumeAfterForget(path.join(root, 'resume'), tls); await mainPath(path.join(root, 'main'), tls); await failurePath(path.join(root, 'fail'), tls); console.log('reclaim: ok'); }
  finally { fs.rmSync(root, { recursive: true, force: true }); }
})().catch((e) => { console.error(e); process.exitCode = 1; });
