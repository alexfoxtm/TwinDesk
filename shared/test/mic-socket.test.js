// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/mic.js: a microphone message counts only from the socket that is live now.
// Run: node shared/test/mic-socket.test.js
'use strict';

const assert = require('assert');
const Module = require('module');

// shared/mic.js requires electron at load. Stub it through Module._load before the require, so
// this runs in a checkout with no electron installed: no window may open here.
const load = Module._load;
Module._load = function (id, ...args) {
  if (id === 'electron') return {
    BrowserWindow: class { constructor() { throw new Error('the test must not open a window'); } },
    ipcMain: { on() {} },
  };
  return load.call(this, id, ...args);
};

const P = require('../protocol.js');
const { Mic } = require('../mic.js');
Module._load = load;

const A = { name: 'socket A' };
const B = { name: 'socket B' };

function make(current) {
  const handlers = new Map();
  const link = {
    current,
    status: { state: 'connected' },
    on(t, fn) { if (!handlers.has(t)) handlers.set(t, []); handlers.get(t).push(fn); },
    send() {},
  };
  const mic = new Mic({ link, cfg: () => ({}) });
  // What the link does: hand the message, its context, and the socket it came from to every handler.
  const fire = (t, m, ws) => { for (const fn of handlers.get(t) || []) fn(m, undefined, ws); };
  return { mic, link, fire };
}

{
  const { mic, fire } = make({ ws: A });
  fire(P.T.MIC_POLICY, { accept: true }, A);
  assert.strictEqual(mic.peerAccepts, true, 'the live socket applies its policy');
}

{
  const { mic, fire } = make({ ws: A });
  fire(P.T.MIC_POLICY, { accept: true }); // older callers pass no socket
  assert.strictEqual(mic.peerAccepts, true, 'a missing ws still applies the policy');
}

{
  const { mic, fire } = make({ ws: A });
  fire(P.T.MIC_POLICY, { accept: true }, B);
  assert.strictEqual(mic.peerAccepts, false, 'a different socket does not');
}

{
  const { mic, fire } = make(null);
  fire(P.T.MIC_POLICY, { accept: true }, A); // the socket it arrived on is no longer the live one
  assert.strictEqual(mic.peerAccepts, false, 'a carried ws with no current link does not');
}

console.log('mic-socket: ok');
