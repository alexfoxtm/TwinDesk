// TwinDesk — GPL-3.0, see LICENSE.
// mac/mesh/services.js: the apps, extra-view and Monitor 2 listeners act only on a device's live
// outbound socket. A missing ws keeps the old body; a ws carried from another socket does not set
// appsFor, create an extra view, or select. services.js boots Electron, so it is sliced and run in
// a vm, never required (as mac/test/control-visible.js does for main.js).
// Run with: node --test mac/mesh/test/services-bus-socket.test.js
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');
const { outboundOf } = require('../../../shared/hub-route.js');

const source = fs.readFileSync(path.join(__dirname, '..', 'services.js'), 'utf8');
const GUARD = /if\s*\(\s*ws\s*&&\s*ws\s*!==\s*outboundOf\(\s*meshHub\.sessions\.get\(from\)\s*\)\s*\)\s*return/;

function slice(startNeedle, endNeedle, from = 0) {
  const start = source.indexOf(startNeedle, from);
  assert.ok(start >= 0, `missing start: ${startNeedle}`);
  const end = source.indexOf(endNeedle, start);
  assert.ok(end > start, `missing end: ${endNeedle}`);
  return source.slice(start, end);
}

const live = { readyState: 1 }; // WebSocket.OPEN, not released or detached
const other = { readyState: 1 };
const sessions = new Map([
  ['A', { connected: true, peerOs: 'mac', displayName: () => 'A', outbound: () => live }],
  ['B', { connected: true, peerOs: 'mac', displayName: () => 'B', outbound: () => live }],
]);

test('the apps listeners take a device’s asks only from its live outbound socket', () => {
  const code = slice('let appsRef = null;', 'const apps = new Apps(');
  assert.match(code, GUARD, 'the outboundOf check is in the apps listener');

  const listeners = [];
  const exposed = {};
  let refreshes = 0;
  vm.runInNewContext(`${code}\nexposed.appsFor = () => appsFor;`, {
    meshHub: {
      sessions,
      bus: { on(type, fn) { listeners.push(fn); }, send() {} },
      route: () => ({ targetId: 'Z', refresh() { refreshes++; } }),
    },
    P: { T: { APPS_LIST: 'apps.list', APP_LAUNCH: 'app.launch', APPS_RESULT: 'apps.result', APP_LAUNCHED: 'app.launched' } },
    exposed,
    outboundOf,
    console: { log() {} },
  });
  assert.equal(listeners.length, 2, 'one listener for each apps type');
  const say = (from, ws) => listeners[0]({ t: 'apps.list' }, from, 'A', ws);

  say('A', other); // A's outbound is live, so a ws carried from elsewhere is foreign
  assert.equal(exposed.appsFor(), null, 'a foreign ws does not set appsFor');
  assert.equal(refreshes, 0, 'a foreign ws does not refresh the route');

  say('B'); // a missing ws keeps the old body
  assert.equal(exposed.appsFor(), 'B', 'a missing ws still sets appsFor');
  assert.equal(refreshes, 1, 'a missing ws still refreshes the route');

  say('A', other);
  assert.equal(exposed.appsFor(), 'B', 'a foreign ws leaves appsFor alone');
  assert.equal(refreshes, 1, 'a foreign ws refreshes nothing');

  say('A', live); // A's live outbound socket
  assert.equal(exposed.appsFor(), 'A', 'the live outbound socket runs the body');
  assert.equal(refreshes, 2);
});

test('the extra-view listener makes a window only for the device’s live outbound socket', () => {
  const code = slice('const extraViews = new Map();', 'pcViewRef = pcView;');
  assert.match(code, GUARD, 'the outboundOf check is in the extra-view listener');

  const listeners = [];
  const views = [];
  let shows = 0;
  class View {
    constructor(opts) { this.opts = opts; this.isOpen = false; this.win = { close() {} }; views.push(this); }
    show() { this.isOpen = true; shows++; }
  }
  class Peer {
    constructor(...args) { this.args = args; }
    inject(m) { this.injected = m; }
  }
  vm.runInNewContext(code, {
    meshHub: { sessions, bus: { on(type, fn) { listeners.push(fn); } }, server: {} },
    P: { T: { SCREEN_STATE: 'screen.state' } },
    PcView: View,
    screenCh: (peer, ch) => ({ peer, ch }),
    require: (id) => { if (id === './phones') return { ScopedPhonePeer: Peer }; throw new Error(`unexpected require ${id}`); },
    s: () => ({}),
    store: { saveSettings() {} },
    outboundOf,
    console: { log() {} },
  });
  assert.equal(listeners.length, 1);
  const say = (m, from, ws) => listeners[0](m, from, 'A', ws);

  say({ ch: 1, on: true }, 'A', other);
  assert.equal(views.length, 0, 'a foreign ws does not create an extra view');
  assert.equal(shows, 0, 'a foreign ws shows nothing');

  say({ ch: 1, on: true }, 'B');
  assert.equal(views.length, 1, 'a missing ws still creates the view');
  assert.equal(shows, 1, 'a missing ws still shows it');

  say({ ch: 2, on: true }, 'A', other);
  assert.equal(views.length, 1, 'a foreign ws creates no second view');

  say({ ch: 2, on: true }, 'A', live);
  assert.equal(views.length, 2, 'the live outbound socket creates the view');
  assert.equal(shows, 2);
});

test('the Monitor 2 follow listener selects only for the device’s live outbound socket', () => {
  const after = source.indexOf('pcViewRef = pcView;');
  assert.ok(after > 0, 'pcViewRef = pcView');
  const code = slice('meshHub.bus.on(P.T.SCREEN_STATE', '// Another computer', after);
  assert.match(code, GUARD, 'the outboundOf check is in the Monitor 2 listener');

  const listeners = [];
  const selected = [];
  let refreshes = 0;
  vm.runInNewContext(`let viewTo = null;\n${code}`, {
    meshHub: {
      sessions,
      bus: { on(type, fn) { listeners.push(fn); } },
      select(id) { selected.push(id); return true; },
    },
    P: { T: { SCREEN_STATE: 'screen.state' }, isPhoneOs: (os) => os === 'ios' || os === 'android' },
    pcView: { isOpen: true, session: null },
    viewRoute: { targetId: 'Z', refresh() { refreshes++; } },
    outboundOf,
    console: { log() {} },
  });
  assert.equal(listeners.length, 1);
  const say = (from, ws) => listeners[0]({ on: true }, from, 'A', ws);

  say('A', other);
  assert.deepEqual(selected, [], 'a foreign ws does not select');
  assert.equal(refreshes, 0);

  say('B');
  assert.deepEqual(selected, ['B'], 'a missing ws still selects');
  assert.equal(refreshes, 1);

  say('A', other);
  assert.deepEqual(selected, ['B'], 'a foreign ws leaves the selection alone');

  say('A', live);
  assert.deepEqual(selected, ['B', 'A'], 'the live outbound socket selects');
  assert.equal(refreshes, 2);
});
