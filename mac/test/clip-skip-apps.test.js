// TwinDesk — GPL-3.0, see LICENSE.
// Clipboard › Skip these apps on the Mac: a copy from an excluded app is neither kept in Recent
// nor sent, in Direct and Multi-device mode. The front app is injected in the helper event; no
// real Mac app is looked at. Run: node --test mac/test/clip-skip-apps.test.js
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const Module = require('node:module');
const P = require('../../shared/protocol.js');
const { Mesh } = require('../../shared/mesh.js');

let clipText = '';
const electron = {
  clipboard: {
    readText: async () => clipText,
    writeText: async (value) => { clipText = String(value); },
  },
  nativeImage: { createFromBuffer: () => ({ isEmpty: () => true }) },
};
const load = Module._load;
Module._load = function (id, ...args) {
  if (id === 'electron') return electron;
  return load.call(this, id, ...args);
};
const { Clipboard } = require('../clipboard.js');
const { Clip } = require('../mesh/clipboard.js');
test.after(() => { Module._load = load; });

const settle = async (n = 12) => { for (let i = 0; i < n; i++) await new Promise((resolve) => setImmediate(resolve)); };
const until = async (check, n = 50) => {
  for (let i = 0; i < n; i++) { if (check()) return true; await new Promise((resolve) => setImmediate(resolve)); }
  return check();
};
const copy = (changeCount, front, extra = {}) => ({ changeCount, remote: false, concealed: false, initial: false, front, ...extra });

function directSetup({ skipApps = [], mode = 'instant', holdInfo = 0, connected = true, queue } = {}) {
  const sent = [];
  const socket = { readyState: 1 };
  const ctx = { name: 'PC', os: P.OS.WINDOWS, ws: socket };
  const server = Object.assign(new EventEmitter(), {
    current: connected ? ctx : null,
    outbound: () => socket,
    sendToClient: (m) => { sent.push(m); return true; },
  });
  server.send = (ctx, m) => ctx === server.current && server.sendToClient(m);
  let info = { changeCount: 0, remote: false, concealed: false };
  let infoCalls = 0;
  let releaseInfo = null;
  const watches = [];
  const helper = Object.assign(new EventEmitter(), {
    running: true,
    send(cmd, args) { if (cmd === 'clipboardWatch') watches.push(args); },
    async request(cmd) {
      if (cmd === 'clipboardInfo') {
        infoCalls++;
        if (holdInfo && infoCalls === holdInfo) return await new Promise((resolve) => { releaseInfo = () => resolve({ ...info }); });
        return { ...info };
      }
      if (cmd === 'clipboardText') return { text: clipText, changeCount: info.changeCount, files: [] };
      if (cmd === 'fileSource') return { front: '', files: [] };
      return {};
    },
  });
  const settings = { clipboard: { enabled: true, send: true, receive: true, mode, skipConcealed: true, skipApps, maxKB: 256, historySize: 20, ...(queue === undefined ? {} : { queue }) } };
  const pair = {};
  const clip = new Clipboard(server, helper, () => settings, (peer) => peer === ctx ? pair : null);
  const seen = (n, front, extra) => {
    info = { changeCount: n, remote: false, concealed: !!extra?.concealed };
    helper.emit('event', 'clipboard', copy(n, front, extra));
  };
  const pairAndDisconnect = () => {
    server.current = ctx;
    server.emit('client', ctx);
    server.current = null;
    server.emit('closed', ctx);
  };
  return {
    clip, seen, sent, settings, watches, pairAndDisconnect,
    connect: () => { server.current = ctx; }, infoCalls: () => infoCalls,
    releaseInfo: () => { const release = releaseInfo; releaseInfo = null; if (release) release(); },
    sentTexts: () => sent.filter((m) => m.t === P.T.CLIP).map((m) => m.text),
  };
}

function meshSetup({ skipApps = [], mode = 'instant', connected = ['peer'], holdInfo = 0 } = {}) {
  const published = [];
  const mesh = new Mesh({ selfId: 'mac' });
  mesh.addPeer({ id: 'peer', name: 'Phone', mesh: true, send: (msg) => { published.push(msg); return true; } });
  const session = { connected: true, hostUp: true, ctx: { authed: true, ws: { readyState: 1 } }, outbound() { return this.ctx.ws; } };
  const bus = { on() {}, onPeer() {}, send() { return true; }, connectedIds: () => connected.slice(), selectedId: () => connected[0] || null };
  const clipboard = { readText: async () => clipText, writeText: async (value) => { clipText = String(value); } };
  let info = { changeCount: 0, remote: false, concealed: false };
  let infoCalls = 0;
  let releaseInfo = null;
  const watches = [];
  const helper = Object.assign(new EventEmitter(), {
    running: true,
    send(cmd, args) { if (cmd === 'clipboardWatch') watches.push(args); },
    async request(cmd) {
      if (cmd === 'clipboardInfo') {
        infoCalls++;
        if (holdInfo && infoCalls === holdInfo) return await new Promise((resolve) => { releaseInfo = () => resolve({ ...info }); });
        return { ...info };
      }
      if (cmd === 'clipboardText') return { text: clipText, changeCount: info.changeCount, files: [] };
      return {};
    },
  });
  const settings = { clipboard: { enabled: true, send: true, receive: true, mode, skipConcealed: true, skipApps, maxKB: 256, historySize: 20 } };
  const clip = new Clip({ bus, mesh, getSettings: () => settings, clipboard, helper, session: (id) => (id === 'peer' ? session : null) });
  const seen = (n, front, extra) => {
    info = { changeCount: n, remote: false, concealed: !!extra?.concealed };
    clip.onLocalCopy(copy(n, front, extra));
  };
  return {
    clip, seen, settings, watches, infoCalls: () => infoCalls,
    releaseInfo: () => { const release = releaseInfo; releaseInfo = null; if (release) release(); },
    sentTexts: () => published.filter((m) => m.t === P.T.CLIP).map((m) => m.text),
  };
}

test('Direct: an excluded app adds no history row and sends nothing; another app still does', async () => {
  const { clip, seen, sentTexts } = directSetup({ skipApps: ['com.excluded'] });
  clipText = 'private note';
  seen(7, 'com.excluded');
  await settle();
  assert.deepEqual(sentTexts(), []);
  assert.deepEqual(clip.history, []);

  clipText = 'hello';
  seen(8, 'com.allowed');
  await settle();
  assert.deepEqual(sentTexts(), ['hello']);
  assert.equal(clip.history.length, 1);
});

test('Direct: skipConcealed still skips a password with an empty list', async () => {
  const { clip, seen, sentTexts } = directSetup();
  clipText = 'secret';
  seen(9, 'com.allowed', { concealed: true });
  await settle();
  assert.deepEqual(sentTexts(), []);
  assert.deepEqual(clip.history, []);
});

test('Direct: switch mode does not send an excluded copy when it reads it later', async () => {
  const { clip, seen, sentTexts } = directSetup({ skipApps: ['com.excluded'], mode: 'switch' });
  clipText = 'private note';
  seen(10, 'com.excluded');
  await clip.sendIfChanged('request');
  assert.deepEqual(sentTexts(), []);
  assert.deepEqual(clip.history, []);

  clipText = 'public note';
  seen(11, 'com.allowed');
  await clip.sendIfChanged('request');
  assert.deepEqual(sentTexts(), ['public note']);
});

test('Multi-device: an excluded app adds no history row and sends nothing; another app still does', async () => {
  const { clip, seen, sentTexts } = meshSetup({ skipApps: ['com.excluded'] });
  clipText = 'private note';
  seen(7, 'com.excluded');
  await settle();
  assert.deepEqual(sentTexts(), []);
  assert.deepEqual(clip.history, []);

  clipText = 'hello';
  seen(8, 'com.allowed');
  await settle();
  assert.deepEqual(sentTexts(), ['hello']);
  assert.equal(clip.history.length, 1);
});

test('Multi-device: skipConcealed still skips a password with an empty list', async () => {
  const { clip, seen, sentTexts } = meshSetup();
  clipText = 'secret';
  seen(9, 'com.allowed', { concealed: true });
  await settle();
  assert.deepEqual(sentTexts(), []);
  assert.deepEqual(clip.history, []);
});

test('Multi-device: switch mode does not send an excluded copy when it reads it later', async () => {
  const { clip, seen, sentTexts } = meshSetup({ skipApps: ['com.excluded'], mode: 'switch' });
  clipText = 'private note';
  seen(10, 'com.excluded');
  await clip.sendIfChanged('request');
  assert.deepEqual(sentTexts(), []);
  assert.deepEqual(clip.history, []);

  clipText = 'public note';
  seen(11, 'com.allowed');
  await clip.sendIfChanged('request');
  assert.deepEqual(sentTexts(), ['public note']);
});

test('Direct: a sample read before the watcher event does not send while apps are skipped', async () => {
  const { clip, sentTexts } = directSetup({ skipApps: ['com.excluded'] });
  clipText = 'unattributed note';
  await clip.sendIfChanged('request');
  assert.deepEqual(sentTexts(), []);
  assert.deepEqual(clip.history, []);
});

test('Multi-device: a sample read before the watcher event does not send while apps are skipped', async () => {
  const { clip, sentTexts } = meshSetup({ skipApps: ['com.excluded'] });
  clipText = 'unattributed note';
  await clip.sendIfChanged('request');
  assert.deepEqual(sentTexts(), []);
  assert.deepEqual(clip.history, []);
});

test('Multi-device: the away poll does not queue an unattributed copy while apps are skipped', async () => {
  const { clip } = meshSetup({ skipApps: ['com.excluded'] });
  clip.away.known.set('gone', 'pair');
  clip.away.seen = 'older note'; // a baseline, so a different copy would be queued
  clipText = 'unattributed note';
  await clip.away._look();
  assert.equal(clip.away.size, 0);
  clip.away.destroy();
});

test('An empty skip list still sends a sample the watcher has not reported', async () => {
  const { clip, sentTexts } = directSetup();
  clipText = 'no watcher';
  await clip.sendIfChanged('request');
  assert.deepEqual(sentTexts(), ['no watcher']);
});

test('The front app kept for a change count is the first one seen, not a later one', async () => {
  const { clip, seen, sentTexts } = directSetup({ skipApps: ['com.excluded'] });
  clipText = 'private note';
  seen(12, 'com.excluded');
  seen(12, 'com.allowed');
  await settle();
  assert.deepEqual(sentTexts(), []);
  assert.deepEqual(clip.history, []);
});

test('Direct: an initial watcher event does not attribute a copy already on the pasteboard', async () => {
  const { clip, seen, sentTexts } = directSetup({ skipApps: ['com.excluded'] });
  clipText = 'existing secret';
  seen(20, 'com.allowed', { initial: true }); // the watcher restarted with an allowed app in front
  await clip.sendIfChanged('request');
  assert.deepEqual(sentTexts(), []);
  assert.deepEqual(clip.history, []);
});

test('Direct: an empty bundle id does not attribute a copy', async () => {
  const { clip, seen, sentTexts } = directSetup({ skipApps: ['com.excluded'] });
  clipText = 'existing secret';
  seen(21, '');
  await clip.sendIfChanged('request');
  assert.deepEqual(sentTexts(), []);
  assert.deepEqual(clip.history, []);
});

test('Direct: with a skip list and nobody connected the watcher stays on, so a new allowed copy is attributed', async () => {
  const s = directSetup({ skipApps: ['com.excluded'], connected: false, queue: false });
  s.clip._watch(true);
  assert.deepEqual(s.watches.at(-1), { on: true, every: 0.25 }, 'each copy must be seen to learn its front app');

  clipText = 'existing secret';
  s.seen(40, 'com.allowed', { initial: true }); // the item already there when watching started
  s.seen(41, ''); // no bundle id
  s.seen(42, 'com.excluded'); // an excluded app
  await settle();
  assert.deepEqual(s.sentTexts(), []);
  assert.deepEqual(s.clip.history, []);

  clipText = 'hello';
  s.seen(43, 'com.allowed'); // a new copy from an allowed app, still away
  await settle();
  assert.deepEqual(s.sentTexts(), [], 'nothing is sent with nobody connected');

  s.connect();
  await s.clip.sendIfChanged('request');
  assert.deepEqual(s.sentTexts(), ['hello'], 'the attributed copy goes on the next request');
  assert.equal(s.clip.history.length, 1);
});

test('Direct: a front-app switch before the first watcher tick leaves the copy unattributed', async () => {
  const s = directSetup({ skipApps: ['com.excluded'], connected: false, queue: false });
  s.clip._watch(true);
  clipText = 'private note';
  // Copied in the excluded app, then switched to an allowed one before the tick that saw it.
  s.seen(50, 'com.allowed', { frontBefore: 'com.excluded' });
  await settle();
  assert.deepEqual(s.sentTexts(), []);
  assert.deepEqual(s.clip.history, []);

  s.connect();
  await s.clip.sendIfChanged('request');
  assert.deepEqual(s.sentTexts(), [], 'the copy is not sent after reconnect');
  assert.deepEqual(s.clip.history, [], 'and adds no Recent row');
});

test('Direct: a copy from an app already in front on the previous tick is still attributed', async () => {
  const s = directSetup({ skipApps: ['com.excluded'], connected: false, queue: false });
  s.clip._watch(true);
  clipText = 'hello';
  s.seen(51, 'com.allowed', { frontBefore: 'com.allowed' });
  await settle();
  s.connect();
  await s.clip.sendIfChanged('request');
  assert.deepEqual(s.sentTexts(), ['hello']);
  assert.equal(s.clip.history.length, 1);
});

test('Direct: Queue while away skips a front-app switch and keeps a stable allowed copy', async () => {
  const s = directSetup({ skipApps: ['com.excluded'], connected: false, queue: true });
  s.pairAndDisconnect();

  clipText = 'copy between apps';
  s.seen(55, 'com.b', { frontBefore: 'com.a' });
  await settle();
  assert.equal(s.clip.queue.size, 0, 'a copy between apps leaves the queue empty');

  clipText = 'copy from a stable app';
  s.seen(56, 'com.b', { frontBefore: 'com.b' });
  await settle();
  assert.deepEqual(s.clip.queue.take()?.items.map(({ text }) => text), ['copy from a stable app']);
});

test('Direct: a switch between two allowed apps leaves the copy unattributed', async () => {
  // Sol r3: in com.a, switch to com.excluded, copy, switch to com.b before the next tick. The
  // helper samples only the two ticks, so this looks the same as a plain switch from com.a to com.b.
  const s = directSetup({ skipApps: ['com.excluded'], connected: false, queue: false });
  s.clip._watch(true);
  clipText = 'private note';
  s.seen(52, 'com.b', { frontBefore: 'com.a' });
  await settle();
  assert.deepEqual(s.sentTexts(), []);
  assert.deepEqual(s.clip.history, []);
  s.connect();
  await s.clip.sendIfChanged('request');
  assert.deepEqual(s.sentTexts(), [], 'the unchanged item is not sent on a later request');
  assert.deepEqual(s.clip.history, [], 'and adds no Recent row');
});

test('Direct: an empty previous-tick id leaves the copy unattributed', async () => {
  const s = directSetup({ skipApps: ['com.excluded'], connected: false, queue: false });
  s.clip._watch(true);
  clipText = 'private note';
  s.seen(54, 'com.allowed', { frontBefore: '' }); // the helper had no bundle id on the tick before
  await settle();
  s.connect();
  await s.clip.sendIfChanged('request');
  assert.deepEqual(s.sentTexts(), []);
  assert.deepEqual(s.clip.history, []);
});

test('Direct: a skip list saved after a switched copy refuses it at use time', async () => {
  const s = directSetup({ skipApps: [], connected: false, queue: false });
  s.clip._watch(true);
  clipText = 'private note';
  s.seen(53, 'com.allowed', { frontBefore: 'com.excluded' }); // not on the list yet
  await settle();
  s.settings.clipboard.skipApps = ['com.excluded'];
  s.connect();
  await s.clip.sendIfChanged('request');
  assert.deepEqual(s.sentTexts(), []);
  assert.deepEqual(s.clip.history, []);
});

test('Direct: an empty skip list still watches only for a session or the queue', () => {
  const s = directSetup({ connected: false, queue: false });
  s.clip._watch(true);
  assert.equal(s.watches.at(-1)?.on, false, 'nobody connected, no queue, no list');
  s.settings.clipboard.skipApps = ['com.excluded'];
  s.clip._watch(true);
  assert.equal(s.watches.at(-1)?.on, true, 'the list needs the watcher to attribute copies');
  s.settings.clipboard.skipApps = [];
  s.clip._watch(true);
  assert.equal(s.watches.at(-1)?.on, false, 'emptying the list restores the old rule');
});

test('Direct: saving the skip list keeps a queued copy', () => {
  const s = directSetup();
  assert.equal(s.clip.queue.add('held note', 256), true);
  s.settings.clipboard.skipApps = ['com.excluded'];
  s.clip.applySettings();
  assert.equal(s.clip.queue.size, 1);
});

test('Multi-device: an initial watcher event does not attribute a copy already on the pasteboard', async () => {
  const { clip, seen, sentTexts } = meshSetup({ skipApps: ['com.excluded'] });
  clipText = 'existing secret';
  seen(22, 'com.allowed', { initial: true });
  await clip.sendIfChanged('request');
  assert.deepEqual(sentTexts(), []);
  assert.deepEqual(clip.history, []);
});

test('Multi-device: the initial copy is not queued, a new attributed copy is', async () => {
  const { clip, seen } = meshSetup({ skipApps: ['com.excluded'] });
  clip.away.known.set('gone', 'pair');
  clip.away.seen = 'older note';
  clipText = 'existing secret';
  seen(30, 'com.allowed', { initial: true });
  await clip.away._look();
  assert.equal(clip.away.size, 0, 'the item already there when watching started is not queued');

  clipText = 'new allowed note';
  seen(31, 'com.allowed');
  await clip.away._look();
  assert.ok(clip.away.size > 0, 'a new copy from an allowed app is still queued');
  clip.away.destroy();
});

test('Multi-device: a front-app switch before the first watcher tick leaves the copy unattributed', async () => {
  const { clip, seen, sentTexts } = meshSetup({ skipApps: ['com.excluded'] });
  clip.away.known.set('gone', 'pair');
  clip.away.seen = 'older note';
  clipText = 'private note';
  // Copied in the excluded app, then switched to an allowed one before the tick that saw it.
  seen(50, 'com.allowed', { frontBefore: 'com.excluded' });
  await settle();
  assert.deepEqual(sentTexts(), []);
  assert.deepEqual(clip.history, []);
  await clip.away._look();
  assert.equal(clip.away.size, 0, 'the away poll does not queue it either');
  clip.away.destroy();
});

test('Multi-device: a copy from an app already in front on the previous tick is still attributed', async () => {
  const { clip, seen, sentTexts } = meshSetup({ skipApps: ['com.excluded'] });
  clipText = 'hello';
  seen(51, 'com.allowed', { frontBefore: 'com.allowed' });
  await settle();
  assert.deepEqual(sentTexts(), ['hello']);
  assert.equal(clip.history.length, 1);
});

test('Multi-device: the watcher stays on with a skip list and nobody connected', () => {
  const { clip, settings, watches } = meshSetup({ skipApps: ['com.excluded'], connected: [] });
  clip._applyWatch();
  assert.deepEqual(watches.at(-1), { on: true }, 'the away poll needs the front app of each copy');
  settings.clipboard.skipApps = [];
  clip._applyWatch();
  assert.deepEqual(watches.at(-1), { on: false }, 'an empty list keeps the old watch rule');
});

test('Direct: a skip list saved during the confirming reply stops the send', async () => {
  const s = directSetup({ holdInfo: 2 });
  clipText = 'held note';
  const pending = s.clip.sendIfChanged('request');
  assert.ok(await until(() => s.infoCalls() >= 2), 'the confirming reply is held');
  s.settings.clipboard.skipApps = ['com.excluded'];
  s.releaseInfo();
  await pending;
  assert.deepEqual(s.sentTexts(), []);
  assert.deepEqual(s.clip.history, []);
});

test('Multi-device: a skip list saved during the confirming reply stops the send', async () => {
  const s = meshSetup({ holdInfo: 2 });
  clipText = 'held note';
  const pending = s.clip.sendIfChanged('request');
  assert.ok(await until(() => s.infoCalls() >= 2), 'the confirming reply is held');
  s.settings.clipboard.skipApps = ['com.excluded'];
  s.releaseInfo();
  await pending;
  assert.deepEqual(s.sentTexts(), []);
  assert.deepEqual(s.clip.history, []);
});
