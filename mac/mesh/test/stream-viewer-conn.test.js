// TwinDesk — Copyright (C) 2026 inukaasith, Erdoğan Yeşil. GPL-3.0, see LICENSE.
// The Stream's screen.policy and rtc.answer/rtc.ice listeners: a message from a socket the session
// replaced changes no viewer state and relays no RTP, while a message with no socket at all still
// follows the old rule (an Android policy is handled; iOS still needs the current socket, and its
// session check stays). Electron and the capture side are stubbed; no window, socket or device.
// Run with: node mac/mesh/test/stream-viewer-conn.test.js  (NODE_PATH as in CI)
// STREAM_MODULE=../stream.mutant.js points it at a copy (the negative control must exit 1).
'use strict';

const assert = require('assert');
const { EventEmitter } = require('events');
const Module = require('module');
const P = require('../../../shared/protocol.js');
const { runTests } = require('./lib/run.js');

const tests = [];
const test = (name, fn) => tests.push([name, fn]);

const STREAM_MODULE = process.env.STREAM_MODULE || '../stream.js';

function fixture() {
  const ipcMain = Object.assign(new EventEmitter(), { handle() {} });
  const electron = {
    BrowserWindow: class extends EventEmitter {},
    ipcMain,
    session: { defaultSession: { setDisplayMediaRequestHandler() {} } },
    desktopCapturer: {}, webContents: {}, systemPreferences: {}, powerMonitor: {}, screen: {},
  };
  const load = Module._load;
  Module._load = function (request, parent, isMain) {
    if (request === 'electron') return electron;
    if (request === '../audiohub.js') return { loopback: () => false };
    if (request === '../pointer-feed.js') return { PointerFeed: class { set() {} stop() {} } };
    return load.call(this, request, parent, isMain);
  };
  let Stream;
  try {
    delete require.cache[require.resolve(STREAM_MODULE)];
    ({ Stream } = require(STREAM_MODULE));
  } finally {
    Module._load = load;
  }

  const server = Object.assign(new EventEmitter(), { current: null, sendToClient: () => true });
  const displays = Object.assign(new EventEmitter(), {
    phoneView() {}, hold() {}, captureWanted() {}, setOverride() {}, list: () => [], target: () => null,
  });
  const settings = { sharing: { on: false, remote: true }, virtual: { enabled: false, width: 1920, height: 1080 } };
  const stream = new Stream(server, displays, () => settings, { release() {}, loopback() {} });
  // Keep the listeners' own bookkeeping; drop the capture work a policy change would start.
  const restarts = [];
  const stops = [];
  stream.restart = (reason) => restarts.push(reason);
  stream._stopWindow = (status) => stops.push(status);
  const forwarded = [];
  stream._toWindow = (channel, msg) => forwarded.push([channel, msg]);
  return { stream, server, restarts, stops, forwarded };
}

const conn = () => ({});
const policy = (server, msg, ctx) => server.emit(`t:${P.T.SCREEN_POLICY}`, { t: P.T.SCREEN_POLICY, ...msg }, ctx);

test('screen.policy from the current socket is handled; a replaced socket changes nothing', () => {
  const { stream, server, stops } = fixture();
  const here = conn();
  const other = conn();
  server.current = { conn: here, os: P.OS.ANDROID };

  policy(server, { accept: true, width: 800, height: 600 }, { conn: here });
  assert.strictEqual(stream.viewer, true, 'the current socket is accepted');
  assert.strictEqual(stream.viewerSocket, here);

  stops.length = 0;
  policy(server, { accept: false }, { conn: other });
  assert.strictEqual(stream.viewer, true, 'a replaced socket cannot withdraw the viewer');
  assert.strictEqual(stream.viewerSocket, here, 'nor take its socket');
  assert.deepStrictEqual(stops, [], 'and nothing is stopped');
});

test('screen.policy with no socket follows the old rule', () => {
  const { stream, server } = fixture();
  const here = conn();
  server.current = { conn: here, os: P.OS.ANDROID };
  policy(server, { accept: true, width: 800, height: 600 }, {});
  assert.strictEqual(stream.viewer, true, 'an Android policy without a socket is handled as before');

  stream.viewer = null;
  stream.viewerSocket = null;
  server.current = { conn: here, os: P.OS.IOS };
  policy(server, { accept: true }, {});
  assert.strictEqual(stream.viewer, null, 'iOS without a socket is still ignored');
  policy(server, { accept: true }, { conn: conn() });
  assert.strictEqual(stream.viewer, null, 'and an iOS policy from another socket is still ignored');
  policy(server, { accept: true }, { conn: here });
  assert.strictEqual(stream.viewer, true, 'the current iOS socket is still handled');
});

for (const type of [P.T.RTC_ANSWER, P.T.RTC_ICE]) {
  test(`${type} from the current socket is relayed; a replaced socket's is not`, () => {
    const { stream, server, forwarded } = fixture();
    const here = conn();
    const other = conn();
    stream.active = { session: 7 };

    server.current = { conn: here, os: P.OS.ANDROID };
    server.emit(`t:${type}`, { t: type, session: 7 }, { conn: here });
    assert.strictEqual(forwarded.length, 1, 'the current socket is relayed');
    server.emit(`t:${type}`, { t: type, session: 7 }, { conn: other });
    assert.strictEqual(forwarded.length, 1, 'a replaced socket is not');
    server.emit(`t:${type}`, { t: type, session: 7 }, {});
    assert.strictEqual(forwarded.length, 2, 'no socket follows the old rule');

    server.current = { conn: here, os: P.OS.IOS };
    server.emit(`t:${type}`, { t: type, session: 7 }, { conn: here });
    assert.strictEqual(forwarded.length, 3, 'the current iOS socket with its session is relayed');
    server.emit(`t:${type}`, { t: type, session: 8 }, { conn: here });
    assert.strictEqual(forwarded.length, 3, 'the iOS session check stays');
    server.emit(`t:${type}`, { t: type, session: 7 }, {});
    assert.strictEqual(forwarded.length, 3, 'no socket on iOS is still ignored');
    server.emit(`t:${type}`, { t: type, session: 7 }, { conn: other });
    assert.strictEqual(forwarded.length, 3, 'another socket on iOS is ignored');
  });
}

runTests(tests);
