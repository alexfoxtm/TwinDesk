// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// screen.policy is authoritative for the Apps row only from the live primary socket: a
// replaced context or a fallback socket must not drop the exchange, while the live socket
// still syncs and still drops when the policy withdraws the row.
// Synthetic peer, stream and Deck: no Electron, no device.
// Run: node mac/test/deck-apps-policy-replaced-socket.js
'use strict';

const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const P = require('../../shared/protocol.js');
const { DirectDeckApps } = require('../deck-apps.js');

const T = P.T;
const socket = () => ({ readyState: 1, OPEN: 1 });

function fixture() {
  const peer = Object.assign(new EventEmitter(), { current: null, outbound: () => null });
  const stream = new EventEmitter();
  const deck = { activateApp() {} };
  const app = new DirectDeckApps({
    peer, stream, deck,
    input: { enabled: () => false },
    kvm: {},
    getSettings: () => ({ sharing: { on: false } }),
    helper: {},
  });
  let drops = 0;
  app.exchange.drop = () => { drops++; };
  const policy = (m, ctx, ws) => peer.emit(`t:${T.SCREEN_POLICY}`, m, ctx, ws);
  return { peer, policy, drops: () => drops };
}

const withdrawn = { t: T.SCREEN_POLICY, accept: true, dockApps: 0 };
const offered = { t: T.SCREEN_POLICY, accept: true, dockApps: 1 };

// A policy from a context the session has replaced, even on that context's own socket.
{
  const h = fixture();
  const live = { ws: socket() };
  const replaced = { ws: socket() };
  h.peer.current = live;
  h.policy(withdrawn, replaced, replaced.ws);
  assert.equal(h.drops(), 0, 'a replaced context’s policy drops nothing');
}

// A policy from a fallback socket of the live context.
{
  const h = fixture();
  const live = { ws: socket() };
  h.peer.current = live;
  h.policy(withdrawn, live, socket());
  assert.equal(h.drops(), 0, 'a fallback socket’s policy drops nothing');
}

// The live primary socket still syncs, still drops a withdrawn policy, and still acts when
// the message carries no ws; an accepted policy with the row keeps the exchange.
{
  const h = fixture();
  const live = { ws: socket() };
  h.peer.current = live;
  h.policy(withdrawn, live, live.ws);
  assert.equal(h.drops(), 1, 'the live primary’s withdrawn policy drops');
  h.policy(withdrawn, live);
  assert.equal(h.drops(), 2, 'a message with no ws still acts for the live context');
  h.policy(offered, live, live.ws);
  assert.equal(h.drops(), 2, 'an accepted policy with the row keeps the exchange');
}

// With no live session, a context that is not released may still act.
{
  const h = fixture();
  h.policy(withdrawn, { released: false });
  assert.equal(h.drops(), 1, 'with no live session an unreleased context still acts');
  h.policy(withdrawn, { released: true });
  assert.equal(h.drops(), 1, 'a released context does not');
}

console.log('deck-apps policy replaced socket: ok');
