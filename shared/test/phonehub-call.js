// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// PhoneHub's call state reaches it only from the phone connected now, on the connection it is
// on now: a late state from a replaced socket, another phone, or a released session cannot
// show, change or end this phone's call. A fake event emitter and stand-in sockets: no
// socket, phone, Electron or UI.
// Run: node shared/test/phonehub-call.js
'use strict';

const assert = require('assert');
const { EventEmitter } = require('events');
const P = require('../protocol.js');
const { PhoneHub } = require('../phonehub.js');

const T = P.T;
const sock = () => ({ readyState: 1 });
const phoneOf = (ws, deviceId = 'phone-1') => ({ deviceId, name: 'Pixel', os: P.OS.ANDROID, authed: true, ws });

function setup({ outbound = false } = {}) {
  const server = new EventEmitter();
  const ws = sock();
  const phone = phoneOf(ws);
  server.current = phone;
  server.sendToClient = () => {};
  // Mesh's Peer has outbound(ctx); a Direct link may not.
  if (outbound) server.outbound = (ctx) => (ctx === server.current && ctx.released !== true && ctx.ws.readyState === 1 ? ctx.ws : null);
  const settings = { hub: { calls: true } };
  const hub = new PhoneHub({ server, getSettings: () => settings, save() {} });
  hub.started();
  const from = (m, ctx, ws) => server.emit(`t:${m.t}`, m, ctx, ws);
  return { server, hub, phone, ws, from };
}

// ---- the current phone's states are shown and end the call ----
function main() {
  for (const outbound of [false, true]) {
    const f = setup({ outbound });
    f.from({ t: T.CALL_STATE, state: 'ringing', number: '+15550100', name: 'Alex' }, f.phone, f.ws);
    assert.strictEqual(f.hub.call && f.hub.call.state, 'ringing', 'a current ringing state shows');
    assert.strictEqual(f.hub.call.number, '+15550100');
    f.from({ t: T.CALL_STATE, state: 'offhook' }, f.phone, f.ws);
    assert.strictEqual(f.hub.call.state, 'offhook', 'the current phone moves the call on');
    f.from({ t: T.CALL_STATE, state: 'idle' }, f.phone, f.ws);
    assert.strictEqual(f.hub.call, null, 'the current phone ends the call');
    assert.ok(f.hub.ended, 'and it is kept as the call that ended');
  }
}

// ---- a message from a socket the phone has replaced changes nothing ----
function replaced() {
  for (const outbound of [false, true]) {
    const f = setup({ outbound });
    f.from({ t: T.CALL_STATE, state: 'ringing', number: '+15550100', name: 'Alex' }, f.phone, f.ws);
    const oldWs = f.ws;
    const replacement = phoneOf(sock());
    f.server.current = replacement;
    f.server.emit('client', replacement); // a new session: the hub starts over with no call

    f.from({ t: T.CALL_STATE, state: 'ringing', number: '+15550100', name: 'Alex' }, f.phone, oldWs);
    assert.strictEqual(f.hub.call, null, 'a late ringing from the replaced socket shows no call');

    f.from({ t: T.CALL_STATE, state: 'ringing', number: '+15550777', name: 'Sam' }, replacement, replacement.ws);
    const shown = f.hub.call;
    assert.strictEqual(shown.number, '+15550777', 'the replacement itself is heard');

    f.from({ t: T.CALL_STATE, state: 'idle' }, f.phone, oldWs);
    assert.strictEqual(f.hub.call, shown, 'a late idle from the replaced socket does not end the call');
    f.from({ t: T.CALL_STATE, state: 'ringing', number: '+15550999' }, f.phone, oldWs);
    assert.strictEqual(f.hub.call, shown, 'a late ringing from the replaced socket does not change it');
    assert.strictEqual(f.hub.call.number, '+15550777');

    f.from({ t: T.CALL_STATE, state: 'idle' }, replacement, replacement.ws);
    assert.strictEqual(f.hub.call, null, 'the replacement ends its own call');
  }
}

// ---- another phone, and a released session, change nothing ----
function other() {
  const f = setup({ outbound: true });
  f.from({ t: T.CALL_STATE, state: 'ringing', number: '+15550100' }, f.phone, f.ws);
  const shown = f.hub.call;
  const stranger = phoneOf(sock(), 'phone-2');
  f.from({ t: T.CALL_STATE, state: 'idle' }, stranger, stranger.ws);
  assert.strictEqual(f.hub.call, shown, 'another phone cannot end this call');

  f.phone.released = true; // Stop / Forget: the session is released, its socket closing
  f.from({ t: T.CALL_STATE, state: 'idle' }, f.phone, f.ws);
  assert.strictEqual(f.hub.call, shown, 'a late state from a released session ends nothing');
  f.server.outbound = () => null;
  f.from({ t: T.CALL_STATE, state: 'idle' }, f.phone, f.ws);
  assert.strictEqual(f.hub.call, shown, 'nor one with no live outbound route');
}

main();
replaced();
other();
console.log('phonehub call: the current phone and socket move the call; a replaced socket, another phone and a released session change nothing');
