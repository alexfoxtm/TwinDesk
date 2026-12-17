// TwinDesk — Copyright (C) 2026. GPL-3.0, see LICENSE.
// Run with: node mac/test/stream-policy-live-socket.test.js
// screen.policy acts only from the session's live socket: a replaced socket, or a fallback that
// is not the primary, must not set the viewer, the phone size or the pointer overlay, nor
// restart or stop the capture. A message with no ws still acts, and with no session an
// unreleased context is accepted. Electron is stubbed; no window opens.
'use strict';

const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const Module = require('node:module');

const originalLoad = Module._load;
const ipcMain = new EventEmitter();
ipcMain.handle = () => {};
Module._load = function (request) {
  if (request === 'electron') {
    return {
      BrowserWindow: class extends EventEmitter {},
      ipcMain,
      session: { defaultSession: { setDisplayMediaRequestHandler: () => {} } },
      desktopCapturer: { getSources: async () => [] },
      systemPreferences: { getMediaAccessStatus: () => 'granted' },
    };
  }
  if (request === './audiohub.js' || request === '../audiohub.js') return { loopback: () => false };
  return originalLoad.apply(this, arguments);
};
const { Stream } = require('../stream.js');
Module._load = originalLoad;
const P = require('../../shared/protocol.js');

const T = P.T;
const socket = () => ({ readyState: 1, OPEN: 1 });

function fixture() {
  const server = new EventEmitter();
  server.current = null;
  server.sendToClient = () => {};
  server.outbound = (ctx) => (ctx === server.current ? server.current.ws : null);
  const displays = new EventEmitter();
  displays.target = () => ({ id: 1, label: 'test', pixelWidth: 100, pixelHeight: 100, hz: 60 });
  const overrides = [];
  displays.setOverride = (v) => overrides.push(v);
  const phoneViews = [];
  displays.phoneView = (_s, fn) => phoneViews.push(fn);
  const stream = new Stream(server, displays,
    () => ({ sharing: { on: true, audio: false }, bitrateMbps: 8 }),
    { release() {}, loopback() {}, acquire: async () => true });
  const calls = { restart: [], stop: [], pointer: 0 };
  stream.restart = (why) => calls.restart.push(why);
  stream._stopWindow = (why) => calls.stop.push(why);
  stream._syncPointer = () => { calls.pointer++; };
  const policy = (m, ctx, ws) => server.emit(`t:${T.SCREEN_POLICY}`, m, ctx, ws);
  const accepted = { t: T.SCREEN_POLICY, accept: true, width: 800, height: 600, full: true, dockApps: 1 };
  const withdrawn = { t: T.SCREEN_POLICY, accept: false };
  return { server, overrides, phoneViews, stream, calls, policy, accepted, withdrawn };
}

let checks = 0;
const same = (got, want, label) => {
  assert.deepEqual(got, want, label);
  checks++;
};

// A policy from a socket the session has replaced has none of its effects.
{
  const h = fixture();
  const live = { ws: socket(), os: P.OS.ANDROID };
  h.server.current = live;
  h.policy(h.accepted, live, socket());
  same(h.stream.viewer, null, 'a replaced socket sets no viewer');
  same(h.stream.viewerFull, false, 'a replaced socket sets no pointer overlay');
  same(h.stream.phoneSize, undefined, 'a replaced socket sets no phone size');
  same(h.overrides, [], 'a replaced socket sets no display override');
  same(h.phoneViews, [], 'a replaced socket changes no phone view');
  same(h.stream.dockAppsViewer, false, 'a replaced socket grants no Apps row');
  same(h.calls, { restart: [], stop: [], pointer: 0 }, 'a replaced socket neither restarts nor stops the capture');
}

// A withdrawn policy from a replaced socket leaves the live viewer alone.
{
  const h = fixture();
  const live = { ws: socket(), os: P.OS.ANDROID };
  h.server.current = live;
  h.stream.viewer = true;
  h.stream.viewerFull = true;
  h.policy(h.withdrawn, live, socket());
  same(h.stream.viewer, true, 'a replaced socket withdraws no viewer');
  same(h.stream.viewerFull, true, 'a replaced socket keeps the pointer overlay');
  same(h.calls, { restart: [], stop: [], pointer: 0 }, 'a replaced socket stops nothing');
}

// A fallback socket of the live context is not the primary either.
{
  const h = fixture();
  const live = { ws: socket(), os: P.OS.ANDROID };
  h.server.current = live;
  h.policy(h.accepted, live, socket());
  same(h.stream.viewer, null, 'a fallback socket sets no viewer');
  same(h.overrides, [], 'a fallback socket sets no display override');
  same(h.calls, { restart: [], stop: [], pointer: 0 }, 'a fallback socket restarts nothing');
}

// The live primary socket still sets everything, keeps the Apps row, and restarts.
{
  const h = fixture();
  const live = { ws: socket(), os: P.OS.ANDROID };
  h.server.current = live;
  h.policy(h.accepted, live, live.ws);
  same(h.stream.viewer, true, 'the live socket sets the viewer');
  same(h.stream.viewerFull, true, 'the live socket sets the pointer overlay');
  same(h.stream.phoneSize, { width: 800, height: 600 }, 'the live socket sets the phone size');
  same(h.overrides, [{ width: 800, height: 600 }], 'the live socket sets the display override');
  same(h.phoneViews.length, 1, 'the live socket sets the phone view');
  same(h.stream.dockAppsViewer, true, 'the live primary socket still grants the Apps row');
  same(h.calls.restart, ['viewer open'], 'the live socket restarts the capture');
  h.policy(h.withdrawn, live, live.ws);
  same(h.stream.viewer, false, 'the live socket withdraws the viewer');
  same(h.stream.viewerFull, false, 'the live socket drops the pointer overlay');
  same(h.calls.stop, ['no viewer'], 'the live socket stops the capture');
}

// A message with no ws is the app's own: the live context still decides it.
{
  const h = fixture();
  const live = { ws: socket(), os: P.OS.ANDROID };
  h.server.current = live;
  h.policy(h.accepted, live);
  same(h.stream.viewer, true, 'no ws on a live context still acts');
  same(h.calls.restart, ['viewer open'], 'no ws on a live context still restarts');
}

// With no session, an unreleased context still acts and a released one does not.
{
  const h = fixture();
  h.policy(h.accepted, { released: false });
  same(h.stream.viewer, true, 'with no session an unreleased context acts');
  const g = fixture();
  g.policy(h.accepted, { released: true });
  same(g.stream.viewer, null, 'with no session a released context does not');
  const k = fixture();
  k.policy(h.accepted);
  same(k.stream.viewer, true, 'with no session and no context today’s behavior stays');
}

console.log(`stream-policy-live-socket: ok (${checks} checks)`);
