// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/phone-debug.js only offers an Android phone's debug tools over a local route: a phone
// reached through the tailnet, a public address or the relay gets no tenure and no tools even with
// a valid grant, while the same pair on the LAN proceeds. computerHop (a Mac that passes the
// request on) applies the same rule through localSessionRoute. A fake hub and bus, no sockets.
// Run: node shared/test/phone-debug-module.js
'use strict';

const assert = require('assert');
const { EventEmitter } = require('events');
const { OS, T } = require('../protocol.js');
const { phoneDebug } = require('../phone-debug.js');

const PHONE = 'f'.repeat(32);
const GRANT = 'a'.repeat(32);

// One connected device, its primary socket and the pairing record the module reads.
function fixture({ address = '192.168.1.20', os = OS.ANDROID } = {}) {
  const ws = { readyState: 1 }; // WebSocket.OPEN
  const identity = 'fixture-pair-identity';
  const ctx = { ws, authed: true, os, transport: 'lan', address, diagnosticPair: identity };
  const session = {
    id: PHONE, connected: true, peerOs: os, transport: 'lan', hostUp: true, linkUp: false,
    ctx, link: null, outbound: () => ws,
  };
  const bus = new EventEmitter();
  bus.onPeer = () => {};
  bus.send = () => true;
  const hub = new EventEmitter();
  hub.sessions = new Map([[PHONE, session]]);
  hub.server = { clients: new Map([[PHONE, ctx]]) };
  hub.pairing = { diagnosticPair: () => ({ os, identity }) };
  hub.links = { get: () => null };
  hub.bus = bus;
  return {
    hub, ws, ctx, session,
    grant: (value = GRANT) => bus.emit(T.PHONE_DBG_GRANT, { grant: value }, PHONE, session, ws),
    // The route moves without a new socket or pairing: the module must judge it again.
    move: (next) => { ctx.address = next; hub.emit('change'); },
  };
}

function main() {
  const verifyLan = async () => null; // the LAN probe is another module's contract

  // A phone on the LAN: a valid grant from its live socket yields its tools.
  const local = fixture();
  const here = phoneDebug(local.hub, { verifyLan });
  assert.strictEqual(here.tools(PHONE), null, 'no grant yet');
  local.grant();
  const tools = here.tools(PHONE);
  assert.ok(tools, 'a local route with a grant proceeds');
  assert.strictEqual(tools.tenure.ws, local.ws);
  assert.strictEqual(tools.current(), true);

  // The same socket and pairing behind a tailnet, a public address, or an embedded peer is refused.
  for (const address of ['100.64.0.1', '203.0.113.5', 'fd7a:115c:a1e0::1']) {
    const away = fixture({ address });
    const debug = phoneDebug(away.hub, { verifyLan });
    away.grant();
    assert.strictEqual(debug.tools(PHONE), null, `${address} is not a local route`);
  }
  const embedded = fixture();
  embedded.ctx.embeddedPeer = true;
  const embeddedDebug = phoneDebug(embedded.hub, { verifyLan });
  embedded.grant();
  assert.strictEqual(embeddedDebug.tools(PHONE), null, 'an embedded route is not local');

  // A route that stops being local retires the tools, and a local one brings them back.
  local.move('100.64.0.1');
  assert.strictEqual(here.tools(PHONE), null, 'the tailnet route is refused');
  assert.strictEqual(tools.current(), false);
  local.move('192.168.1.20');
  assert.ok(here.tools(PHONE), 'the LAN route proceeds again');

  // The Mac passing a request on to the phone: localSessionRoute decides the hop.
  const mac = fixture({ os: OS.MAC });
  const hop = phoneDebug(mac.hub, { verifyLan });
  assert.ok(hop.computerHop(PHONE), 'a local Mac hop proceeds');
  mac.move('100.64.0.1');
  assert.strictEqual(hop.computerHop(PHONE), null, 'a tailnet Mac hop is refused');
  mac.move('192.168.1.20');
  assert.ok(hop.computerHop(PHONE), 'the local Mac hop proceeds again');

  console.log('passed: phone debug tools and computer hops only over a local route');
}

try {
  main();
} catch (e) {
  console.error(e);
  process.exit(1);
}
