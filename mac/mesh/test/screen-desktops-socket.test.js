// TwinDesk — GPL-3.0, see LICENSE.
// A screen.desktops ask reaches DesktopRefresh only from the socket its session is sending on
// now (mac/mesh/services.js). A fake bus and sessions stand in for the hub; electron is a
// callable stub, so nothing here starts the app or loads mac/mesh/main.js.
// Run with: node --test mac/mesh/test/screen-desktops-socket.test.js
'use strict';

const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const Module = require('node:module');
const { test } = require('node:test');

// services.js loads the whole Mac service set at require time, electron's app and windows among
// them. Every electron property is a callable stub, as in load-all.js; no real Electron.
function loadServices() {
  const target = function stub() {};
  const stub = new Proxy(target, {
    get(t, key) {
      if (key === Symbol.toPrimitive) return () => '';
      if (key === 'then') return () => stub;
      return stub;
    },
    apply() { return stub; },
    construct() { return stub; },
  });
  const realLoad = Module._load;
  Module._load = function (request) {
    if (request === 'electron') return stub;
    return realLoad.apply(this, arguments);
  };
  try {
    return require('../services.js');
  } finally {
    Module._load = realLoad;
  }
}

const P = require('../../../shared/protocol.js');
const { screenDesktopsListen } = loadServices();

// sessions: id -> the value outbound() returns (or the function itself), or undefined for no
// outbound method at all.
function fakeHub(sessions) {
  const bus = new EventEmitter();
  const map = new Map();
  for (const [id, out] of Object.entries(sessions)) {
    map.set(id, out === undefined ? {} : { outbound: typeof out === 'function' ? out : () => out });
  }
  return { bus, sessions: map };
}

function listen(hub) {
  const got = [];
  screenDesktopsListen(hub)((msg, ctx) => got.push({ msg, ctx }));
  return got;
}

const MSG = { t: P.T.SCREEN_DESKTOPS, epoch: 7 };
const SOURCE = { id: 'A' };

test('the session’s live socket reaches the desktop list', () => {
  const socket = { readyState: 1 };
  const hub = fakeHub({ A: socket });
  const got = listen(hub);
  hub.bus.emit(P.T.SCREEN_DESKTOPS, MSG, 'A', SOURCE, socket);
  assert.equal(got.length, 1);
  assert.deepEqual(got[0].ctx, { id: 'A', source: SOURCE, ws: socket, request: MSG });
});

test('a missing socket still reaches the desktop list', () => {
  const hub = fakeHub({ A: { readyState: 1 } });
  const got = listen(hub);
  hub.bus.emit(P.T.SCREEN_DESKTOPS, MSG, 'A', SOURCE);
  assert.equal(got.length, 1);
  assert.equal(got[0].ctx.ws, undefined);
  assert.deepEqual(got[0].ctx.request, MSG);
});

test('a carried socket that is not the session’s outbound does not reach it', () => {
  const live = { readyState: 1 };
  const hub = fakeHub({ A: live });
  const got = listen(hub);
  hub.bus.emit(P.T.SCREEN_DESKTOPS, MSG, 'A', SOURCE, { readyState: 1 });
  assert.equal(got.length, 0);
});

test('a null outbound drops a carried socket', () => {
  const hub = fakeHub({ A: () => null });
  const got = listen(hub);
  hub.bus.emit(P.T.SCREEN_DESKTOPS, MSG, 'A', SOURCE, { readyState: 1 });
  assert.equal(got.length, 0);
});

test('a session with no outbound method drops a carried socket', () => {
  const hub = fakeHub({ A: undefined });
  const got = listen(hub);
  hub.bus.emit(P.T.SCREEN_DESKTOPS, MSG, 'A', SOURCE, { readyState: 1 });
  assert.equal(got.length, 0);
});

test('a session that is gone drops a carried socket, and a missing socket still asks', () => {
  const hub = fakeHub({});
  const got = listen(hub);
  hub.bus.emit(P.T.SCREEN_DESKTOPS, MSG, 'A', SOURCE, { readyState: 1 });
  assert.equal(got.length, 0);
  hub.bus.emit(P.T.SCREEN_DESKTOPS, MSG, 'A', SOURCE);
  assert.equal(got.length, 1);
});
