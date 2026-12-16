// TwinDesk — Copyright (C) 2026. GPL-3.0, see LICENSE.
// Run with: node mac/test/stream-replaced-socket.js
// The answer and the ICE candidates reach the capture window only from the live session's own
// primary socket: a replaced one, a fallback that is not the primary, or a released context is
// dropped, and with no session the old behavior stays. Electron is stubbed; no window opens.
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

function fresh() {
  const server = new EventEmitter();
  server.current = null;
  server.sendToClient = () => {};
  const displays = new EventEmitter();
  displays.target = () => ({ id: 1, label: 'test', pixelWidth: 100, pixelHeight: 100, hz: 60 });
  const stream = new Stream(server, displays,
    () => ({ sharing: { on: false, audio: false }, bitrateMbps: 8 }),
    { release() {}, loopback() {}, acquire: async () => true });
  const sent = [];
  // The capture window's IPC end, without opening a window.
  stream.win = { isDestroyed: () => false, webContents: { send: (ch, msg) => sent.push({ ch, msg }) } };
  return { server, sent };
}

let checks = 0;
const same = (got, want, label) => {
  assert.deepEqual(got, want, label);
  checks++;
};

for (const [name, t] of [['answer', P.T.RTC_ANSWER], ['candidate', P.T.RTC_ICE]]) {
  const { server, sent } = fresh();
  const msg = { t, session: 7 };
  const primary = { OPEN: 1, readyState: 1 };
  const replaced = { OPEN: 1, readyState: 1 };
  const fallback = { OPEN: 1, readyState: 1 };
  const c = { ws: primary, os: 'android', transport: 'ip', authed: true, alt: null };
  server.current = c;
  const take = () => sent.splice(0);
  const deliver = (ctx, ws) => { server.emit(`t:${t}`, msg, ctx, ws); return take(); };
  const relayed = [{ ch: 'remote', msg }];

  same(deliver(c, primary), relayed, `${name}: the live socket is delivered`);
  same(deliver(c), relayed, `${name}: no ws on the live context is delivered`);

  same(deliver(c, replaced), [], `${name}: a replaced socket is not delivered`);

  c.alt = fallback;
  same(deliver(c, fallback), [], `${name}: a fallback that is not the primary is not delivered`);

  c.ws = fallback;
  c.alt = null;
  same(deliver(c, fallback), relayed, `${name}: the fallback once promoted is delivered`);

  same(deliver({ ...c, released: true }, fallback), [], `${name}: a released context is not delivered`);

  server.current = null;
  same(deliver({ released: false }), relayed, `${name}: no session accepts an unreleased context`);
  same(deliver({ released: true }), [], `${name}: no session drops a released context`);
  same(deliver(), relayed, `${name}: no session and no context keep today's behavior`);
}

console.log(`stream-replaced-socket: ok (${checks} checks)`);
