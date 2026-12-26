// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// TwinDesk Web permissions: buffered notifications respect allow.notifs and allow.muted on welcome,
// toggle and policy changes; dev.do and media.do require allow.control.
// Run with: node shared/test/webhub-permissions.js
'use strict';

const assert = require('assert');
const { createHash } = require('crypto');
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
  console.log('webhub-permissions: hub skipped (' + e.message + ')');
  process.exit(0);
}

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-webhub-perms-'));
const key = 'disposable-test-key';
const id = 'browser';
const sockets = [];

const flush = () => new Promise((r) => setImmediate(r));

function makeHub(allow) {
  const wants = [];
  const devCalls = [];
  const mediaCalls = [];
  const hub = new WebHub({
    dir: fs.mkdtempSync(path.join(dir, 'hub-')),
    getCfg: () => ({}),
    self: () => ({ id: 'pc', name: 'PC', os: 'mac' }),
    notifSource: Object.assign(new EventEmitter(), { want: (on) => wants.push(on) }),
    devLocal: {
      can: () => ({ lock: true, sleep: true, volume: true, ring: true }),
      state: async () => ({ volume: 0.5, ringing: false }),
      do: async (cmd) => { devCalls.push(cmd); },
    },
    media: Object.assign(new EventEmitter(), {
      state: () => ({ playing: false, title: 'Track' }),
      do: (cmd) => { mediaCalls.push(cmd); },
    }),
  });
  hub.devices.push({
    id, name: 'iPhone', os: 'ios', notifs: true,
    keyHash: createHash('sha256').update(key).digest('hex'),
    allow,
  });
  hub._notif({ id: 'sms-1', app: 'com.apple.MobileSMS', appName: 'Messages', title: 'OTP', body: '123456', at: 1000 });
  hub._notif({ id: 'mail-1', app: 'com.apple.mail', appName: 'Mail', title: 'Hello', body: 'World', at: 2000 });
  return { hub, wants, devCalls, mediaCalls };
}

function connect(hub) {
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
  assert.strictEqual(ws.dev, id, 'paired device is welcomed');
  return ws;
}

const sendMsg = (ws, msg) => ws.emit('message', JSON.stringify(msg));

async function blockedDevice() {
  const { hub, wants, devCalls, mediaCalls } = makeHub({ control: false, notifs: false });
  const ws = connect(hub);

  assert.strictEqual(
    ws.sent.filter((m) => m.t === 'notifs.all').length,
    0,
    'welcome does not send buffered notifications when allow.notifs is false'
  );
  assert.ok(!wants.includes(true), 'notifSource is not wanted when allow.notifs is false');

  sendMsg(ws, { t: 'notifs', on: true });
  assert.strictEqual(
    ws.sent.filter((m) => m.t === 'notifs.all').length,
    0,
    'notifs toggle does not leak buffered notifications when allow.notifs is false'
  );
  assert.strictEqual(wants[wants.length - 1], false, 'notifSource stays off');

  for (const msg of [
    { t: 'dev.do', do: 'lock' },
    { t: 'dev.do', do: 'sleep' },
    { t: 'dev.do', do: 'volume', level: 0.5 },
    { t: 'dev.do', do: 'ring' },
    { t: 'dev.do', do: 'ringStop' },
    { t: 'dev.do', do: 'bluetooth', on: false },
    { t: 'dev.do', do: 'dnd', on: true },
    { t: 'dev.do', do: 'mute', on: true },
  ]) {
    sendMsg(ws, msg);
  }
  for (const cmd of ['toggle', 'play', 'pause', 'next', 'previous']) {
    sendMsg(ws, { t: 'media.do', cmd });
  }
  await flush();
  assert.deepStrictEqual(devCalls, [], 'dev.do never invokes devLocal.do when allow.control is false');
  assert.deepStrictEqual(mediaCalls, [], 'media.do never invokes media.do when allow.control is false');

  // Read-only status query still works.
  const beforeDevState = ws.sent.filter((m) => m.t === 'dev.state').length;
  sendMsg(ws, { t: 'dev.get' });
  await flush();
  assert.strictEqual(
    ws.sent.filter((m) => m.t === 'dev.state').length,
    beforeDevState + 1,
    'dev.get still returns read-only status when allow.control is false'
  );

  // Reconnect also does not leak buffered notifications.
  ws.close();
  const ws2 = connect(hub);
  assert.strictEqual(
    ws2.sent.filter((m) => m.t === 'notifs.all').length,
    0,
    'reconnect welcome does not leak buffered notifications when allow.notifs is false'
  );
  ws2.close();
}

async function allowedAndMutedDevice() {
  const { hub, wants, devCalls, mediaCalls } = makeHub({
    control: true,
    notifs: true,
    muted: ['com.apple.MobileSMS'],
  });
  const ws = connect(hub);

  const welcomeNotifs = ws.sent.filter((m) => m.t === 'notifs.all');
  assert.strictEqual(welcomeNotifs.length, 1, 'welcome sends notifs.all when allow.notifs is true');
  assert.deepStrictEqual(
    welcomeNotifs[0].items.map((x) => x.id),
    ['mail-1'],
    'welcome notifs.all excludes muted app items and includes non-muted items'
  );
  assert.strictEqual(wants[wants.length - 1], true, 'notifSource is wanted');

  // Toggle off then on re-sends filtered list.
  sendMsg(ws, { t: 'notifs', on: false });
  sendMsg(ws, { t: 'notifs', on: true });
  const toggleNotifs = ws.sent.filter((m) => m.t === 'notifs.all');
  assert.strictEqual(toggleNotifs.length, 2, 'notifs toggle sends notifs.all when allowed');
  assert.deepStrictEqual(
    toggleNotifs[1].items.map((x) => x.id),
    ['mail-1'],
    'toggle notifs.all excludes muted app items'
  );

  // Control commands work when allow.control is true.
  sendMsg(ws, { t: 'dev.do', do: 'lock' });
  sendMsg(ws, { t: 'dev.do', do: 'sleep' });
  sendMsg(ws, { t: 'dev.do', do: 'volume', level: 0.4 });
  sendMsg(ws, { t: 'dev.do', do: 'ring' });
  sendMsg(ws, { t: 'media.do', cmd: 'toggle' });
  sendMsg(ws, { t: 'media.do', cmd: 'next' });
  await flush();
  assert.deepStrictEqual(
    devCalls.map((c) => c.do),
    ['lock', 'sleep', 'volume', 'ring'],
    'dev.do invokes devLocal.do when allow.control is true'
  );
  assert.strictEqual(devCalls[2].level, 0.4);
  assert.deepStrictEqual(mediaCalls, ['toggle', 'next'], 'media.do invokes media.do when allow.control is true');

  // Dynamic policy changes via setAllow update notifications and block subsequent control.
  // notifs.all must be emitted BEFORE policy so web/app.js clears/updates S.notifs before policy triggers renderPage().
  const assertNotifsBeforePolicy = (batch, label) => {
    const ni = batch.findIndex((m) => m.t === 'notifs.all');
    const pi = batch.findIndex((m) => m.t === 'policy');
    assert.ok(ni >= 0 && pi >= 0 && ni < pi, `${label}: expected notifs.all before policy, got ${JSON.stringify(batch.map((m) => m.t))}`);
  };
  let mark = ws.sent.length;
  hub.setAllow(id, { muted: ['com.apple.MobileSMS', 'com.apple.mail'] });
  assertNotifsBeforePolicy(ws.sent.slice(mark), 'muting via setAllow');
  assert.deepStrictEqual(
    ws.sent.filter((m) => m.t === 'notifs.all').pop().items,
    [],
    'muting an app via setAllow refreshes connected client without muted items'
  );

  mark = ws.sent.length;
  hub.setAllow(id, { muted: [] });
  assertNotifsBeforePolicy(ws.sent.slice(mark), 'unmuting via setAllow');
  assert.deepStrictEqual(
    ws.sent.filter((m) => m.t === 'notifs.all').pop().items.map((x) => x.id),
    ['mail-1', 'sms-1'],
    'unmuting via setAllow restores buffered items'
  );

  mark = ws.sent.length;
  hub.setAllow(id, { notifs: false, control: false });
  assertNotifsBeforePolicy(ws.sent.slice(mark), 'revoking notifs via setAllow');
  assert.deepStrictEqual(
    ws.sent.filter((m) => m.t === 'notifs.all').pop().items,
    [],
    'revoking notifs via setAllow clears buffered notifications on connected client'
  );
  assert.strictEqual(wants[wants.length - 1], false, 'revoking notifs stops notifSource');

  const countBefore = ws.sent.filter((m) => m.t === 'notifs.all').length;
  sendMsg(ws, { t: 'notifs', on: true });
  assert.strictEqual(
    ws.sent.filter((m) => m.t === 'notifs.all').length,
    countBefore,
    'notifs toggle after revocation does not leak buffered notifications'
  );

  sendMsg(ws, { t: 'dev.do', do: 'lock' });
  sendMsg(ws, { t: 'media.do', cmd: 'next' });
  await flush();
  assert.strictEqual(devCalls.length, 4, 'dev.do blocked after control revoked');
  assert.strictEqual(mediaCalls.length, 2, 'media.do blocked after control revoked');

  ws.close();
}

function broadcastDuringDrop() {
  const { hub } = makeHub({ notifs: true });
  const slow = connect(hub);
  const dropped = connect(hub);
  const first = connect(hub);
  const last = connect(hub);
  slow.bufferedAmount = 32 * 1024 * 1024;
  dropped.send = () => { throw new Error('connection lost'); };
  const denied = [];
  for (const policy of [{ notifs: false }, { allow: { notifs: false } }, { allow: { muted: ['mail'] } }]) {
    const other = { id: 'other-' + hub.devices.length, notifs: true, ...policy };
    hub.devices.push(other);
    hub.socks.set(other.id, new Set([{ readyState: 1, send: (raw) => denied.push(raw) }]));
  }
  hub._notif({ id: 'live', app: 'mail', title: 'New' });
  assert.strictEqual(slow.readyState, 3, 'a stalled page reconnects instead of queuing more history');
  assert.strictEqual(dropped.readyState, 3);
  assert.ok(!slow.sent.some((m) => m.t === 'notif'));
  assert.deepStrictEqual(denied, [], 'disabled and muted devices get no broadcast');
  for (const ws of [first, last]) assert.deepStrictEqual(ws.sent.filter((m) => m.t === 'notif').map((m) => m.item.id), ['live']);
  const reconnected = connect(hub);
  assert.strictEqual(reconnected.sent.find((m) => m.t === 'notifs.all').items[0].id, 'live');
  for (const ws of [first, last, reconnected]) ws.close();
}

async function corruptMutedGuard() {
  for (const badMuted of ['com.apple.mail', 'com.apple', 42, true, { app: 'com.apple.mail' }]) {
    const { hub } = makeHub({ control: true, notifs: true, muted: badMuted });
    const ws = connect(hub);
    const welcomeNotifs = ws.sent.filter((m) => m.t === 'notifs.all');
    assert.strictEqual(welcomeNotifs.length, 1, `welcome succeeds with non-array muted=${JSON.stringify(badMuted)}`);
    assert.deepStrictEqual(
      welcomeNotifs[0].items.map((x) => x.id),
      ['mail-1', 'sms-1'],
      `non-array muted=${JSON.stringify(badMuted)} does not throw or substring-match in _notifsFor`
    );

    hub._notif({ id: 'live-1', app: 'com.apple.mail', appName: 'Mail', title: 'Live', body: 'Ping', at: 3000 });
    const live = ws.sent.filter((m) => m.t === 'notif');
    assert.strictEqual(live.length, 1, `live _notif succeeds without throwing or substring-matching for muted=${JSON.stringify(badMuted)}`);
    assert.strictEqual(live[0].item.id, 'live-1');
    ws.close();
  }
}

(async () => {
  try {
    await blockedDevice();
    await allowedAndMutedDevice();
    await corruptMutedGuard();
    broadcastDuringDrop();
    console.log('webhub-permissions: notifs welcome/toggle/policy filtering and dev.do/media.do control gating verified');
  } finally {
    for (const ws of sockets) ws.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
