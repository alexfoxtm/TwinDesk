// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// TwinDesk Web windows: a device's pages (tabs) opening, closing and reopening. One device keeps its
// session while any window is open, and a reopened window gets the same session back.
// Run with: node shared/test/web-windows.js
'use strict';

const assert = require('assert');
const crypto = require('crypto');
const { EventEmitter } = require('events');
const fs = require('fs');
const os = require('os');
const path = require('path');

let WebHub;
try {
  ({ WebHub } = require('../web/webhub.js'));
} catch (e) {
  // Only a missing ws (installed by the hosted job; a bare checkout may lack it) skips. Anything
  // else - the hub gone, a syntax error, a missing fork module - is a failure, never a skip.
  if (e.code !== 'MODULE_NOT_FOUND' || !/'ws'/.test(e.message)) throw e;
  console.log('web-windows: hub skipped (' + e.message + ')');
  process.exit(0);
}

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-windows-'));
const key = 'disposable-test-key';
const id = 'browser';

function hubWith(opts = {}) {
  const hub = new WebHub({
    dir: fs.mkdtempSync(path.join(dir, 'hub-')),
    getCfg: () => ({}),
    self: () => ({ id: 'pc', name: 'PC', os: 'mac' }),
    ...opts,
  });
  hub.devices.push({ id, name: 'browser', os: 'ios', notifs: true, keyHash: crypto.createHash('sha256').update(key).digest('hex') });
  return hub;
}

const sockets = [];
function open(hub) {
  const sent = [];
  const ws = Object.assign(new EventEmitter(), {
    readyState: 1, sent,
    send: (m) => sent.push(JSON.parse(m)),
    close() { if (this.readyState === 1) { this.readyState = 3; this.emit('close'); } },
    ping() {},
    terminate() { this.close(); },
  });
  sockets.push(ws);
  hub._socket(ws, { socket: { remoteAddress: '127.0.0.1', localAddress: '127.0.0.1' } });
  ws.emit('message', JSON.stringify({ t: 'hello', id, key }));
  assert.strictEqual(ws.dev, id, 'the window is welcomed');
  return ws;
}

// Two windows on one device: closing one leaves the device and its session; the last ends it.
function secondWindow() {
  const wants = [];
  const hub = hubWith({ notifSource: Object.assign(new EventEmitter(), { want: (on) => wants.push(on) }) });
  hub.remoteBus.dev = id;
  hub.remoteBus.current = { id, name: 'browser', os: 'android' };
  let closed = 0;
  hub.remoteBus.on('closed', () => closed++);
  const first = open(hub);
  const second = open(hub);
  assert.strictEqual(hub.socks.get(id).size, 2, 'two windows, one device');
  assert.strictEqual(hub._primary(id), second, 'the newest window speaks for the device');
  first.close();
  assert.strictEqual(hub.socks.get(id).size, 1, 'the other window stays');
  assert.strictEqual(closed, 0, 'one window closing does not end the device session');
  assert.strictEqual(hub.remoteBus.dev, id);
  assert.strictEqual(wants[wants.length - 1], true, 'notifications are still wanted');
  second.close();
  assert.ok(!hub.socks.has(id), 'the last window closes the device');
  assert.strictEqual(closed, 1, 'the last window ends the session');
  assert.strictEqual(hub.remoteBus.dev, null);
  assert.strictEqual(wants[wants.length - 1], false, 'notifications stop with the last window');
}

// Reopening after every window closed reuses the device: the same session token and the same chat.
function reopen() {
  const hub = hubWith();
  hub._chatAdd(id, { from: 'phone', text: 'kept while closed' });
  const first = open(hub);
  const token = first.sent.find((m) => m.t === 'welcome').token;
  first.close();
  const again = open(hub);
  const welcome = again.sent.find((m) => m.t === 'welcome');
  assert.strictEqual(welcome.token, token, 'the reopened window gets the same session');
  assert.strictEqual(hub.devices.filter((d) => d.id === id).length, 1, 'the device is reused, not paired again');
  const chat = again.sent.find((m) => m.t === 'chat.all');
  assert.deepStrictEqual(chat.items.map((x) => x.text), ['kept while closed'], 'the chat comes back with it');
  assert.strictEqual(hub._send(id, { t: 'ping' }), true);
  assert.ok(again.sent.some((m) => m.t === 'ping'), 'messages reach the reopened window');
  again.close();
}

// A hidden page gets each public item in order, but only one alert and unread badge.
function sendFiles() {
  const hub = hubWith();
  const ws = open(hub);
  ws.hidden = true;
  const paths = Array.from({ length: 100 }, (_, i) => {
    const file = path.join(dir, `file-${i}.txt`);
    fs.writeFileSync(file, 'example');
    return file;
  });
  let changes = 0;
  hub.on('change', () => changes++);
  for (const n of [1, 100]) {
    const kind = n === 1 ? 'drop' : 'files';
    const files = paths.slice(0, n);
    ws.sent.length = 0;
    changes = 0;
    let writes = 0;
    const rename = fs.renameSync;
    fs.renameSync = (src, dest) => {
      if (dest === hub._chatFile(id)) writes++;
      return rename(src, dest);
    };
    try {
      assert.strictEqual(hub.sendFiles(id, [dir, ...files, path.join(dir, 'missing')], kind), n);
    } finally { fs.renameSync = rename; }
    assert.strictEqual(writes, 1);
    assert.strictEqual(changes, 1);
    const saved = JSON.parse(fs.readFileSync(hub._chatFile(id), 'utf8')).slice(-n);
    assert.deepStrictEqual(saved.map((x) => x.file.path), files);
    const items = ws.sent.filter((m) => m.t === 'chat.add').map((m) => m.item);
    assert.deepStrictEqual(items.map((x) => x.id), saved.map((x) => x.id));
    assert.strictEqual(new Set(items.map((x) => x.file.fid)).size, n);
    assert.ok(items.every((x) => x.kind === kind && x.file.fid && !('path' in x.file)));
    const alerts = ws.sent.filter((m) => m.t === 'alert');
    assert.strictEqual(alerts.length, 1);
    assert.strictEqual(alerts[0].kind, 'files');
    assert.strictEqual(alerts[0].go, kind);
    assert.strictEqual(alerts[0].title, n === 1 ? 'PC sent a file' : 'PC sent 100 files');
    if (n === 1) assert.strictEqual(alerts[0].body, 'file-0.txt');
  }
  assert.strictEqual(JSON.parse(fs.readFileSync(hub.files, 'utf8'))[0].unread, 2);
  ws.close();
}

// Warm the cache before pairing. Old credentials must stop working on rotation or forget.
function tokens() {
  const hub = hubWith({ getCfg: () => ({ on: true }), say() {} });
  const first = hub.devices[0];
  const old = hub._token(first);
  assert.ok(hub._byToken(old) === first);
  const ws = { readyState: 1, send() {}, close() {} };
  hub._message(ws, { t: 'pair', code: hub.code, name: 'new' });
  const dev = hub.devices.find((d) => d.id === ws.dev);
  const token = hub._token(dev);
  assert.ok(hub._byToken({ headers: { 'x-twindesk-token': token } }) === dev);
  assert.ok(hub._byToken(old) === first);
  const invalid = token.slice(0, -1) + (token.endsWith('0') ? '1' : '0');
  assert.strictEqual(hub._byToken(Buffer.from(token)), null);
  assert.strictEqual(hub._byToken('é'.repeat(40)), null);
  const equal = crypto.timingSafeEqual;
  const hmac = crypto.createHmac;
  try {
    crypto.createHmac = () => assert.fail('a warm lookup recomputed a token');
    let comparisons = 0;
    crypto.timingSafeEqual = (a, b) => { comparisons++; return equal(a, b); };
    for (const [input, expected] of [[invalid, null], [old, first], [{ headers: {}, url: '/?t=' + token }, dev]]) {
      comparisons = 0;
      assert.ok(hub._byToken(input) === expected);
      assert.strictEqual(comparisons, hub.devices.length, 'every lookup must compare with every device');
    }
    crypto.timingSafeEqual = () => false;
    assert.strictEqual(hub._byToken(token), null, 'a failed comparison must deny a matching entry');
  } finally {
    crypto.timingSafeEqual = equal;
    crypto.createHmac = hmac;
  }
  hub._saveDevices();
  assert.ok(!fs.readFileSync(hub.files, 'utf8').includes(token));
  hub.secret = crypto.randomBytes(32).toString('hex');
  assert.strictEqual(hub._byToken(token), null);
  const rotated = hub._token(dev);
  assert.ok(hub._byToken(rotated) === dev);
  hub.forget(dev.id);
  assert.strictEqual(hub._byToken(rotated), null);
  assert.ok(hub._byToken(hub._token(first)) === first);
}

// Direct edits to the public device list must take effect even after a lookup.
function tokenMutations() {
  const hub = hubWith();
  const first = hub.devices[0];
  const old = hub._token(first);
  assert.ok(hub._byToken(old) === first);
  hub.devices.splice(0, 1);
  assert.strictEqual(hub._byToken(old), null);
  const dev = { id: 'other', keyHash: first.keyHash };
  hub.devices.push(dev);
  let token = hub._token(dev);
  assert.ok(hub._byToken(token) === dev);
  for (const field of ['keyHash', 'id']) {
    dev[field] = crypto.randomBytes(32).toString('hex');
    assert.strictEqual(hub._byToken(token), null);
    token = hub._token(dev);
    assert.ok(hub._byToken(token) === dev);
  }
  hub.devices = [{ ...dev }];
  assert.ok(hub._byToken(token) === hub.devices[0]);
}

try {
  secondWindow();
  reopen();
  sendFiles();
  tokens();
  tokenMutations();
  console.log('web-windows: window sessions, file batches and token lifetime verified');
} finally {
  for (const ws of sockets) ws.close();
  fs.rmSync(dir, { recursive: true, force: true });
}
