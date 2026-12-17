// TwinDesk — GPL-3.0, see LICENSE.
// A clip.request may publish this Mac's clipboard only from the asking device's live outbound
// socket. A message injected here (no socket) still does; one carried from a replaced socket,
// or from a device with no outbound socket, does not.
// Run with: node mac/mesh/test/clipboard-request-socket.test.js
'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const P = require('../../../shared/protocol.js');
const { Clip } = require('../clipboard.js');

// The real Clip over a fake bus, mesh, clipboard and session map: no Electron.
function setup() {
  const handlers = new Map();
  const bus = {
    on(type, fn) { handlers.set(type, fn); },
    onPeer() {},
    send() { return true; },
    selectedId() { return 'peer'; },
    connectedIds() { return ['peer']; },
  };
  const sessions = new Map();
  const mesh = { selfId: 'mac', peers: () => [], get: () => undefined };
  const settings = {
    clipboard: { enabled: true, send: true, receive: true, mode: 'instant', skipConcealed: true, maxKB: 256, historySize: 20 },
  };
  const clipboard = { readText: () => '', writeText() {} };
  const clip = new Clip({
    bus, mesh, getSettings: () => settings, clipboard,
    session: (id) => sessions.get(id) || null,
  });
  const sends = [];
  clip.sendIfChanged = (why) => { sends.push(why); return Promise.resolve(); };
  const request = (ws) => handlers.get(P.T.CLIP_REQUEST)({ t: P.T.CLIP_REQUEST }, 'peer', {}, ws);
  return { sessions, request, sends };
}

test('a clip.request from the live outbound socket sends', () => {
  const { sessions, request, sends } = setup();
  const live = { readyState: 1 };
  sessions.set('peer', { outbound: () => live });
  request(live);
  assert.deepEqual(sends, ['request']);
});

test('a clip.request injected here (no socket) still sends', () => {
  const { request, sends } = setup();
  request(undefined);
  assert.deepEqual(sends, ['request']);
});

test('a clip.request carried from a different socket does not send', () => {
  const { sessions, request, sends } = setup();
  const live = { readyState: 1 };
  sessions.set('peer', { outbound: () => live });
  request({ readyState: 1 });
  assert.deepEqual(sends, []);
});

test('a carried socket is dropped when outbound() is null', () => {
  const { sessions, request, sends } = setup();
  sessions.set('peer', { outbound: () => null });
  request({ readyState: 1 });
  assert.deepEqual(sends, []);
});

test('a carried socket is dropped when the device has no session', () => {
  const { request, sends } = setup();
  request({ readyState: 1 });
  assert.deepEqual(sends, []);
});
