// TwinDesk — Copyright (C) 2026 inukaasith, Erdoğan Yeşil. GPL-3.0, see LICENSE.
// The mesh's 4 Hz timers follow the session, as Direct mode's do (mac/kvm.js, mac/server.js):
// the KVM keep-alive ticks only while input is shared, the server's liveness only while a socket
// is open, and a link's keep-alive runs at Direct's cadence. Fake timers count what is armed.
// Run with: node mac/mesh/test/perf-timers.test.js  (NODE_PATH as in CI; electron is stubbed here)
'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');
const { EventEmitter } = require('events');

// electron: only the calls made while the modules load (app.getPath).
const electronStub = new Proxy(function stub() {}, {
  get(t, key) {
    if (key === Symbol.toPrimitive) return () => '';
    if (key === 'then') return undefined;
    if (key === 'getPath') return () => os.tmpdir();
    return electronStub;
  },
  apply() { return electronStub; },
  construct() { return electronStub; },
});
const realLoad = Module._load;
Module._load = function patched(request) {
  if (request === 'electron') return electronStub;
  return realLoad.apply(this, arguments);
};

const P = require('../../../shared/protocol.js');
const { Kvm } = require('../kvm.js');
const { Server } = require('../server.js');
const store = require('../store.js');
const { runTests } = require('./lib/run.js');
const { node, close, waitFor, pair, linked } = require('./lib/mesh.js');

store.init(fs.mkdtempSync(path.join(os.tmpdir(), 'twindesk-perf-timers-')));

const tests = [];
const test = (name, fn) => tests.push([name, fn]);

// Fake setInterval/clearInterval: `active` is every interval still armed, with its period.
function fakeTimers() {
  const realSet = global.setInterval;
  const realClear = global.clearInterval;
  const active = new Map();
  let next = 0;
  global.setInterval = (fn, ms) => {
    const h = { id: ++next, ms, fn };
    active.set(h.id, h);
    return h;
  };
  global.clearInterval = (h) => { if (h) active.delete(h.id); };
  return {
    active,
    armed: (ms) => [...active.values()].filter((h) => h.ms === ms),
    restore() { global.setInterval = realSet; global.clearInterval = realClear; },
  };
}

// The collaborators Kvm's mode changes touch; the rest of the mesh is not needed for a timer count.
function fakeKvm() {
  const bus = new EventEmitter();
  bus.onPeer = () => {};
  bus.connectedIds = () => [];
  bus.send = () => {};
  const hub = Object.assign(new EventEmitter(), {
    bus, sessions: new Map(), selectedId: null, device: { id: 'me', name: 'Me' }, setBusy() {}, select: () => true,
  });
  const helper = Object.assign(new EventEmitter(), {
    running: false, send() {}, request: () => Promise.resolve({}),
  });
  const fileSend = Object.assign(new EventEmitter(), { dragOn: false, anyPeerDrag: false, planDrag: () => null });
  const drop = { dragIn: { dragging: false, cancel() {}, onDriven() {} }, cancelDrag() {} };
  const settings = {
    kvm: { mouse: true, keyboard: true, driveOther: true, beDriven: true, linked: true, linkedBy: {}, resistancePx: 10, speed: 1, gestures: true },
    keys: { hotkey: 'AltRight', lockKeys: 'F14' }, phone: {},
  };
  const layoutSync = {
    neighbors: () => ({ left: null, right: null, top: null, bottom: null }),
    edgeConfig: () => ({ sides: [], zones: 'none' }),
    land: () => 0.5,
    view: () => ({ cells: {} }),
  };
  const kvm = new Kvm({
    hub, layoutSync, helper, getSettings: () => settings,
    clipboard: { sendIfChanged() {} }, input: { releaseAll() {} }, drop, fileSend,
  });
  return kvm;
}

test('KVM keep-alive: no 250 ms timer at home, one while driving or driven, none after', () => {
  const timers = fakeTimers();
  try {
    const kvm = fakeKvm();
    assert.equal(timers.armed(250).length, 0, 'Direct mode (home) arms no KVM ticker');
    kvm._setMode('driving', '');
    assert.equal(timers.armed(250).length, 1, 'driving arms one 250 ms ticker');
    kvm._setMode('home', '');
    assert.equal(timers.armed(250).length, 0, 'back home clears it');
    kvm._setMode('driven', '');
    assert.equal(timers.armed(250).length, 1, 'driven arms one 250 ms ticker');
    kvm.shutdown();
    assert.equal(timers.armed(250).length, 0, 'quitting clears it');
  } finally {
    timers.restore();
  }
});

// A socket as the server sees one: an EventEmitter with the fields _onConnection sets.
function fakeSocket(server) {
  const ws = new EventEmitter();
  ws.OPEN = 1;
  ws.readyState = 1;
  ws.send = () => {};
  ws.close = () => { ws.readyState = 2; };
  ws.terminate = () => { ws.readyState = 3; server._onSocketClose(ws, 1006); };
  const socket = Object.assign(new EventEmitter(), { remoteAddress: '127.0.0.1', remotePort: 5555 });
  return { ws, req: { socket } };
}

function fakeServer({ tick = true } = {}) {
  const server = Object.create(Server.prototype);
  Object.assign(server, {
    sockets: new Set(), clients: new Map(), busyFlags: new Map(), blePorts: new Map(), authSeq: 0,
    tick: null, tickEnabled: tick, closed: false, ilPool: { drop() {} }, _now: () => Date.now(),
  });
  return server;
}

test('server liveness: no 250 ms timer without sockets, one with a socket, none after it closes', () => {
  const timers = fakeTimers();
  try {
    const server = fakeServer();
    assert.equal(timers.armed(250).length, 0, 'an idle server (Direct mode\'s idle tray) arms no liveness timer');
    const { ws, req } = fakeSocket(server);
    server._onConnection(ws, req);
    assert.equal(timers.armed(250).length, 1, 'a socket arms the liveness timer');
    server._onSocketClose(ws, 1006);
    assert.equal(timers.armed(250).length, 0, 'the last socket closing clears it');

    const quiet = fakeServer({ tick: false });
    const other = fakeSocket(quiet);
    quiet._onConnection(other.ws, other.req);
    assert.equal(timers.armed(250).length, 0, 'a test server with a fake clock never arms one');
  } finally {
    timers.restore();
  }
});

test('link keep-alive: Direct\'s cadence while the session is up, cleared with it', async () => {
  const A = await node('A');
  const B = await node('B');
  try {
    assert.equal(A.server.tick, null, 'no liveness timer before anything connects');
    await pair(B, A);
    await waitFor(() => linked(A, B), 'B linked to A');
    const link = B.links.get(A.id);
    assert.ok(link.timers.ping, 'an authenticated link keeps its keep-alive');
    assert.equal(link.timers.ping._idleTimeout, P.PING_MS, 'it decides at PING_MS (1 Hz), as Direct mode does');
    assert.ok(A.server.tick, 'a connected socket arms the server liveness timer');
    link.destroy();
    assert.equal(link.timers.ping._destroyed, true, 'the keep-alive goes with the link');
    await waitFor(() => A.server.sockets.size === 0 && A.server.tick === null, 'the server disarms after the last socket');
  } finally {
    close(A, B);
  }
});

runTests(tests);
