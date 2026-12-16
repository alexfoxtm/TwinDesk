// TwinDesk (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// What a Web Hub leaves when a device is forgotten while its work is still running: a Shortcuts
// clipboard read answers nothing, a clipboard alert does not fire, a download is cut and records
// nothing, another device's download still finishes, and waiting work commits nothing.
// Run with: node shared/test/web-forget.js [shortcut|shortcutPost|alert|alertPush|download|range|other|devState|chatAdd|uploadPublish|uploadCut]
'use strict';

const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { EventEmitter } = require('events');
const { Readable, Writable } = require('stream');

let WebHub;
try {
  ({ WebHub } = require(process.env.WEBHUB || '../web/webhub.js'));
} catch (e) {
  // Only a missing ws (installed by the hosted job; a bare checkout may lack it) skips. Anything
  // else - the hub gone, a syntax error, a missing fork module - is a failure, never a skip.
  if (e.code !== 'MODULE_NOT_FOUND' || !/'ws'/.test(e.message)) throw e;
  console.log('web-forget: hub skipped (' + e.message + ')');
  process.exit(0);
}

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-webforget-'));
const tick = () => new Promise((r) => setImmediate(r));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// Wait for the real condition, not a fixed sleep: a loaded machine only delays it.
const waitFor = async (what, cond, ms = 30000) => {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await sleep(10);
  }
};

function hubWith(opts = {}) {
  const hub = new WebHub({
    dir: fs.mkdtempSync(path.join(dir, 'hub-')),
    getCfg: () => ({}),
    self: () => ({ id: 'pc', name: 'PC', os: 'mac' }),
    ...opts,
  });
  const key = 'disposable-test-key';
  const dev = { id: 'browser', name: 'browser', os: 'ios', keyHash: crypto.createHash('sha256').update(key).digest('hex') };
  hub.devices.push(dev);
  return { hub, dev };
}

function fileFor(hub, dev, name, size) {
  const file = path.join(fs.mkdtempSync(path.join(dir, 'file-')), name);
  fs.writeFileSync(file, Buffer.alloc(size, 7));
  return hub._chatAdd(dev.id, { from: 'pc', kind: 'files', file: { name, size, path: file } });
}

// The real _download over a real HTTP server on 127.0.0.1, as a browser reaches it.
function serve(hub, fid) {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => hub._download(req, res, new URL(req.url, 'http://x'), fid));
    server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port }));
  });
}

function get(port, token, fid, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = http.get({ host: '127.0.0.1', port, path: `/api/f/${fid}`, headers: { 'x-twindesk-token': token, ...headers } }, (res) => resolve({ req, res }));
    req.on('error', reject);
  });
}

// The end of a response: what was received, whether it was complete, and whether it never ended.
// The guard is long: what matters is the close the destroyed stream sends, and a loaded machine
// may take a while to deliver it, so it is not mistaken for a cut that never came.
function drain(res) {
  return new Promise((resolve) => {
    let n = 0, done = false;
    const end = (timeout) => { if (!done) { done = true; resolve({ received: n, complete: res.complete, timeout }); } };
    res.on('data', (c) => { n += c.length; });
    res.on('end', () => end(false));
    res.on('close', () => end(false));
    res.on('error', () => end(false));
    res.resume();
    setTimeout(() => end(true), 30000);
  });
}

// 1: a Shortcuts clipboard read that is waiting when the device is forgotten answers no clipboard.
async function shortcut() {
  const { hub, dev } = hubWith();
  let answer;
  hub._readClip = () => new Promise((r) => { answer = r; });
  const req = { method: 'GET', headers: { 'x-twindesk-token': hub._token(dev) }, url: '/api/clip' };
  const res = { writeHead(code) { this.code = code; }, end(body) { this.body = String(body || ''); } };
  const pending = hub._shortcut(req, res, '/api/clip');
  hub.forget(dev.id);
  answer('the clipboard secret');
  await pending;
  await tick();
  assert.strictEqual(res.code, 401, 'a forgotten device gets no clipboard');
  assert.ok(!res.body.includes('secret'), 'and not the text either');
}

// 5: the POST body arriving after Forget writes no clipboard.
async function shortcutPost() {
  const { hub, dev } = hubWith();
  const wrote = [];
  hub.clipboard = { writeText: (t) => wrote.push(t), readText: async () => '' };
  const req = new EventEmitter();
  req.method = 'POST';
  req.headers = { 'x-twindesk-token': hub._token(dev) };
  req.url = '/api/clip';
  const res = { writeHead(code) { this.code = code; }, end(body) { this.body = String(body || ''); } };
  hub._shortcut(req, res, '/api/clip');
  req.emit('data', Buffer.from('half'));
  hub.forget(dev.id);
  req.emit('data', Buffer.from(' rest'));
  req.emit('end');
  await tick();
  assert.strictEqual(res.code, 401, 'the late body is refused');
  assert.deepStrictEqual(wrote, [], 'nothing reaches the clipboard');
}

// 3: a clipboard alert is a burst with a timer: forgetting the device clears it.
async function alert() {
  const { hub, dev } = hubWith();
  const pushed = [];
  hub.push = { send: (...a) => { pushed.push(a); return Promise.resolve({ ok: true }); } };
  hub._alert(dev, 'clip', { title: 'Copied', body: 'x', go: 'copy' });
  hub.forget(dev.id);
  assert.strictEqual(hub.alertTimers.size, 0, 'the waiting alert is cleared at Forget');
  await sleep(1300);
  assert.strictEqual(pushed.length, 0, 'and it does not fire');
}

// 5: a push answer that arrives after Forget is not acted on.
async function alertPush() {
  const { hub, dev } = hubWith();
  let answer;
  dev.push = { endpoint: 'https://push.example/x', keys: {} };
  dev.alerts = { notifs: true };
  hub.push = { send: () => new Promise((r) => { answer = r; }) };
  const sent = [];
  const real = hub._send.bind(hub);
  hub._send = (id, m) => { sent.push(m); return real(id, m); };
  hub._alert(dev, 'notifs', { title: 'x', body: 'y' });
  hub.forget(dev.id);
  answer({ ok: false, gone: true });
  await tick();
  assert.ok(!sent.some((m) => m.t === 'alerts'), 'no alert is sent for a forgotten device');
}

// 4: a download is cut at Forget, and its response stays tracked until the slow client is done.
async function download() {
  const { hub, dev } = hubWith();
  const item = fileFor(hub, dev, 'big.bin', 4 << 20);
  const { server, port } = await serve(hub, item.file.fid);
  const realCrs = fs.createReadStream;
  let rs;
  fs.createReadStream = (...a) => (rs = realCrs(...a));
  try {
    const { res } = await get(port, hub._token(dev), item.file.fid);
    await new Promise((r) => res.once('data', () => { res.pause(); r(); }));
    assert.ok(rs, 'the read stream is open');
    assert.strictEqual(hub.streams.size, 1, 'the response is tracked while the client is slow');
    hub.forget(dev.id);
    assert.strictEqual(rs.destroyed, true, 'the read stream is destroyed');
    const end = await drain(res);
    assert.strictEqual(end.timeout, false, 'the slow client is not left waiting');
    assert.strictEqual(end.complete, false, 'its response is cut, not finished');
  } finally {
    fs.createReadStream = realCrs;
    server.close();
  }
}

// 5: a range download is tracked and cut too.
async function range() {
  const { hub, dev } = hubWith();
  const item = fileFor(hub, dev, 'video.bin', 4 << 20);
  const { server, port } = await serve(hub, item.file.fid);
  const realCrs = fs.createReadStream;
  let rs;
  fs.createReadStream = (...a) => (rs = realCrs(...a));
  try {
    const { res } = await get(port, hub._token(dev), item.file.fid, { range: 'bytes=0-' });
    await new Promise((r) => res.once('data', () => { res.pause(); r(); }));
    assert.strictEqual(res.statusCode, 206);
    assert.strictEqual(hub.streams.size, 1, 'a range response is tracked too');
    hub.forget(dev.id);
    assert.strictEqual(rs.destroyed, true, 'and cut at Forget');
    const end = await drain(res);
    assert.strictEqual(end.timeout, false, 'the client is not left waiting');
    assert.strictEqual(end.complete, false, 'its range is cut, not finished');
  } finally {
    fs.createReadStream = realCrs;
    server.close();
  }
}

// 5: Forget cuts only that device's download; another device's finishes whole.
async function other() {
  const { hub, dev } = hubWith();
  const otherDev = { id: 'other', name: 'other', os: 'ios', keyHash: crypto.createHash('sha256').update('other-key').digest('hex') };
  hub.devices.push(otherDev);
  const a = fileFor(hub, dev, 'a.bin', 4 << 20);
  const b = fileFor(hub, otherDev, 'b.bin', 4 << 20);
  const { server, port } = await serve(hub, b.file.fid);
  try {
    const { res } = await get(port, hub._token(otherDev), b.file.fid);
    const chunks = [];
    // Slow, so the other download is still running when A is forgotten.
    const first = new Promise((r) => {
      res.once('data', (c) => { chunks.push(c); res.pause(); r(); });
    });
    await first;
    assert.strictEqual(hub.streams.size, 1, 'the other download is still running');
    hub.forget(dev.id); // not this download's device
    await new Promise((r) => {
      res.on('data', (c) => chunks.push(c));
      res.on('end', r);
      res.on('close', r);
      res.resume();
    });
    assert.strictEqual(Buffer.concat(chunks).length, 4 << 20, 'the other device gets its whole file');
    await sleep(50);
    assert.strictEqual(hub.streams.size, 0, 'and it is done');
  } finally {
    server.close();
  }
  assert.ok(a);
}

// 4: the response stays tracked until IT finishes, not when the file has been read: a read stream
// that closed while bytes still wait for a slow client is still that device's response.
async function flush() {
  const { hub, dev } = hubWith();
  const rs = new EventEmitter();
  rs.pipe = () => {};
  const res = new EventEmitter();
  res.destroy = () => { res.destroyed = true; };
  hub._streamFile(dev, rs, res);
  rs.emit('close');
  assert.strictEqual(hub.streams.size, 1, 'a closed read stream is still a live response');
  hub.forget(dev.id);
  assert.strictEqual(res.destroyed, true, 'and Forget cuts it');
  assert.strictEqual(hub.streams.size, 0, 'and it is no longer tracked');
}

// Older: a file that vanished between stat and open answers with a close, not a throw.
async function streamError() {
  const { hub, dev } = hubWith();
  const rs = new EventEmitter();
  rs.pipe = () => {};
  const res = new EventEmitter();
  res.destroy = () => { res.destroyed = true; };
  hub._streamFile(dev, rs, res);
  rs.emit('error', new Error('ENOENT'));
  assert.strictEqual(res.destroyed, true, 'a read error closes the response');
  assert.strictEqual(hub.streams.size, 0, 'and it is no longer tracked');
}

// 5: a subscription the push service says is gone is dropped; a temporary error keeps it.
async function pushResult() {
  const { hub, dev } = hubWith();
  dev.alerts = { notifs: true };
  dev.push = { endpoint: 'https://push.example/x', keys: {} };
  hub.push = { send: () => Promise.resolve({ ok: false, gone: true, status: 410 }) };
  hub._alert(dev, 'notifs', { title: 'x' });
  await tick();
  assert.strictEqual(dev.push, undefined, 'a gone subscription is dropped');
  dev.push = { endpoint: 'https://push.example/x', keys: {} };
  hub.push = { send: () => Promise.resolve({ ok: false, gone: false, status: 503 }) };
  hub._alert(dev, 'notifs', { title: 'x' });
  await tick();
  assert.ok(dev.push, 'a temporary error keeps it');
}

// A2: a forgotten device is not back after the hub restarts, and its token matches nothing.
async function restart() {
  const { hub, dev } = hubWith();
  const token = hub._token(dev);
  dev.push = { endpoint: 'https://push.example/x', keys: {} };
  hub._saveDevices();
  hub.forget(dev.id);
  const again = new WebHub({ dir: hub.dir, getCfg: () => ({}), self: () => ({ id: 'pc', name: 'PC', os: 'mac' }) });
  assert.strictEqual(again.devices.length, 0, 'the forgotten device is not back after a restart');
  assert.strictEqual(again._byToken(token), null, 'and its token matches nothing');
}

// 5: a device state read that answers after Forget is not sent.
async function devState() {
  const { hub, dev } = hubWith();
  const answers = [];
  hub.devLocal = { can: () => ({}), state: () => new Promise((r) => answers.push(r)), do: async () => {} };
  const sentWs = [];
  hub._sendWs = (ws, m) => sentWs.push(m);
  const sent = [];
  hub._send = (id, m) => { sent.push(m); return true; };
  const ws = { readyState: 1, send() {}, dev: dev.id };
  hub._welcome(ws, dev, {});
  hub._message(ws, { t: 'dev.get' });
  hub._message(ws, { t: 'dev.do', do: 'ring' });
  assert.ok(answers.length >= 2, 'two state reads are waiting');
  hub.forget(dev.id);
  // dev.do asks for its state after 400 ms: wait for that read, however loaded the machine is.
  await waitFor('the dev.do state read', () => answers.length >= 3);
  for (const answer of answers) answer({ t: 'dev.state', can: {}, state: {} });
  await sleep(100);
  assert.strictEqual(sentWs.filter((m) => m.t === 'dev.state').length, 0, 'no state to the waiting socket');
  assert.strictEqual(sent.filter((m) => m.t === 'dev.state').length, 0, 'and none to the device');
}

// 5: a conversation cannot be written for a device that is gone.
async function chatAdd() {
  const { hub, dev } = hubWith();
  hub.forget(dev.id);
  const item = hub._chatAdd(dev.id, { from: 'phone', text: 'x' });
  assert.strictEqual(item, null, 'no item');
  assert.ok(!fs.existsSync(hub._chatFile(dev.id)), 'no chat file written back');
}

// 5: an upload whose publish answers after Forget commits nothing.
async function uploadPublish() {
  const { hub, dev } = hubWith();
  const recv = fs.mkdtempSync(path.join(dir, 'recv-'));
  hub.receivedDir = () => recv;
  const realLink = fs.link;
  let held = null;
  fs.link = (a, b, cb) => { held = () => realLink(a, b, cb); };
  try {
    const req = new Readable({ read() {} });
    req.headers = { 'x-twindesk-token': hub._token(dev), 'content-type': 'text/plain' };
    req.url = '/api/upload?name=late.txt';
    const res = { headersSent: false, writeHead(code) { this.code = code; this.headersSent = true; }, end(body) { this.body = String(body || ''); this.done = true; } };
    hub._upload(req, res, new URL('http://x' + req.url));
    req.push(Buffer.from('payload'));
    req.push(null);
    await waitFor('the publish', () => held);
    hub.forget(dev.id);
    held();
    await waitFor('the refusal', () => res.done);
    assert.notStrictEqual(res.code, 200, 'the late upload is refused');
    assert.ok(!fs.existsSync(path.join(recv, 'late.txt')), 'and its file is not kept');
  } finally {
    fs.link = realLink;
  }
}

// 4: an upload still coming at Forget is cut: its request and file stream stop, its part file is
// cleared, nothing is delivered, and the answer is a refusal.
async function uploadCut() {
  const { hub, dev } = hubWith();
  const recv = fs.mkdtempSync(path.join(dir, 'recv-'));
  hub.receivedDir = () => recv;
  const req = new Readable({ read() {} });
  req.headers = { 'x-twindesk-token': hub._token(dev), 'content-type': 'text/plain' };
  req.url = '/api/upload?name=cut.txt';
  const res = { headersSent: false, writeHead(code) { this.code = code; this.headersSent = true; }, end(body) { this.body = String(body || ''); this.done = true; }, destroy() { this.destroyed = true; } };
  hub._upload(req, res, new URL('http://x' + req.url));
  req.push(Buffer.from('payload'));
  const part = path.join(recv, 'cut.txt.twindesk-part');
  await waitFor('the part file', () => fs.existsSync(part));
  assert.strictEqual(hub.uploads.size, 1, 'the upload is in flight');
  hub.forget(dev.id);
  assert.strictEqual(req.destroyed, true, 'its request is destroyed at Forget');
  await waitFor('the answer', () => res.done || res.destroyed);
  assert.notStrictEqual(res.code, 200, 'the cut upload is refused');
  assert.ok(!fs.existsSync(path.join(recv, 'cut.txt')), 'nothing is delivered');
  await waitFor('the part file to go', () => !fs.existsSync(part));
  assert.strictEqual(hub.uploads.size, 0, 'and nothing stays tracked');
}

(async () => {
  const all = { shortcut, shortcutPost, alert, alertPush, pushResult, restart, download, range, flush, other, devState, chatAdd, uploadPublish, uploadCut, streamError };
  const pick = process.argv[2];
  if (pick && !all[pick]) throw new Error(`unknown test ${pick}`);
  for (const [name, fn] of Object.entries(all)) if (!pick || pick === name) { await fn(); console.log(`web-forget ${name}: ok`); }
})().catch((e) => { console.error(e); process.exit(1); });
