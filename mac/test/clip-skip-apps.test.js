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
const copy = (changeCount, front, extra = {}) => ({ changeCount, remote: false, concealed: false, initial: false, front, ...extra });

function directSetup({ skipApps = [], mode = 'instant' } = {}) {
  const sent = [];
  const socket = { readyState: 1 };
  const server = Object.assign(new EventEmitter(), {
    current: { name: 'PC', os: P.OS.WINDOWS, ws: socket },
    outbound: () => socket,
    sendToClient: (m) => { sent.push(m); return true; },
  });
  server.send = (ctx, m) => ctx === server.current && server.sendToClient(m);
  let info = { changeCount: 0, remote: false, concealed: false };
  const helper = Object.assign(new EventEmitter(), {
    running: true,
    send() {},
    async request(cmd) {
      if (cmd === 'clipboardInfo') return { ...info };
      if (cmd === 'clipboardText') return { text: clipText, changeCount: info.changeCount, files: [] };
      if (cmd === 'fileSource') return { front: '', files: [] };
      return {};
    },
  });
  const settings = { clipboard: { enabled: true, send: true, receive: true, mode, skipConcealed: true, skipApps, maxKB: 256, historySize: 20 } };
  const clip = new Clipboard(server, helper, () => settings);
  const seen = (n, front, extra) => {
    info = { changeCount: n, remote: false, concealed: !!extra?.concealed };
    helper.emit('event', 'clipboard', copy(n, front, extra));
  };
  return { clip, seen, sent, sentTexts: () => sent.filter((m) => m.t === P.T.CLIP).map((m) => m.text) };
}

function meshSetup({ skipApps = [], mode = 'instant' } = {}) {
  const published = [];
  const mesh = new Mesh({ selfId: 'mac' });
  mesh.addPeer({ id: 'peer', name: 'Phone', mesh: true, send: (msg) => { published.push(msg); return true; } });
  const session = { connected: true, hostUp: true, ctx: { authed: true, ws: { readyState: 1 } }, outbound() { return this.ctx.ws; } };
  const bus = { on() {}, onPeer() {}, send() { return true; }, connectedIds: () => ['peer'], selectedId: () => 'peer' };
  const clipboard = { readText: async () => clipText, writeText: async (value) => { clipText = String(value); } };
  let info = { changeCount: 0, remote: false, concealed: false };
  const helper = Object.assign(new EventEmitter(), {
    running: true,
    send() {},
    async request(cmd) {
      if (cmd === 'clipboardInfo') return { ...info };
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
  return { clip, seen, sentTexts: () => published.filter((m) => m.t === P.T.CLIP).map((m) => m.text) };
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
