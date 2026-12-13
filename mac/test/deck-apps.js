// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Apps row's production dispatch shape in Direct and Mesh (mac/deck-apps.js,
// mac/mesh/deck-apps.js) with fake sessions, sockets, Deck and helper: an authenticated viewer is
// answered; a stale view, a withdrawn policy, a replaced context, a non-selected phone or an
// activation of a vanished app is refused. Run: node mac/test/deck-apps.js
'use strict';

const assert = require('assert');
const { EventEmitter } = require('events');
const P = require('../../shared/protocol.js');
const { DirectDeckApps } = require('../deck-apps.js');
const { MeshDeckApps } = require('../mesh/deck-apps.js');

const T = P.T;
const U = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const tick = () => new Promise((r) => setImmediate(r));
const req = (o = {}) => ({ t: T.SCREEN_APPS, request: U(1), session: 5, viewGen: 7, ...o });
const catalog = {
  windows: [{ wid: 1, bundle: 'com.example.Editor' }, { wid: 2, bundle: 'com.apple.Notes' }], minimized: [], front: 1,
  apps: [{ id: 'com.example.Editor', name: 'Editor', icon: '' }, { id: 'com.apple.Notes', name: 'Notes', icon: '' }],
  sets: [],
};

class Peer extends EventEmitter {
  constructor() { super(); this.current = null; this.sent = []; }
  outbound(c) { return c && c.ws ? c.ws : null; }
  sendToClient(m) { this.sent.push(m); }
}
class Stream extends EventEmitter {
  constructor() { super(); this.viewer = true; this.dockAppsViewer = true; this.view = { session: 5, generation: 7 }; }
  viewedDisplay() { return this.view; }
}
const deckOf = (activated) => ({
  surface: {}, _surfaceGuard: () => () => true,
  appsCatalog: async () => catalog,
  activateApp: async (k) => { activated.push(k); return true; },
});
const base = (over) => ({
  getSettings: () => ({ sharing: { on: true, remote: true } }), input: { enabled: () => true },
  kvm: Object.assign(new EventEmitter(), { mode: 'home' }), helper: { running: true },
  isLocked: () => false, spaceHold: () => '', permissionsOk: () => true, now: () => 1000, ...over,
});

async function direct() {
  const activated = [];
  const peer = new Peer(), stream = new Stream(), ws = { readyState: 1 };
  const ctx = { authed: true, released: false, ws, deviceId: 'phone-1', os: P.OS.ANDROID, canShareMacRoute: () => true };
  peer.current = ctx;
  new DirectDeckApps({ peer, stream, deck: deckOf(activated), ...base() });
  // The authenticated viewer: answered on its own socket.
  peer.emit(`t:${T.SCREEN_APPS}`, req(), ctx, ws);
  await tick(); await tick();
  assert.strictEqual(peer.sent.length, 1);
  assert.strictEqual(peer.sent[0].ok, true);
  assert.strictEqual(peer.sent[0].apps[0].name, 'Editor');
  // Activation of a listed row: one native switch.
  const row = peer.sent[0].apps[0];
  peer.emit(`t:${T.SCREEN_APP_ACTIVATE}`, { t: T.SCREEN_APP_ACTIVATE, request: U(2), session: 5, viewGen: 7, snapshot: peer.sent[0].snapshot, handle: row.handle }, ctx, ws);
  await tick(); await tick();
  assert.deepStrictEqual(activated, ['com.example.Editor']);
  assert.strictEqual(peer.sent[1].ok, true);
  // A stale view generation: no answer.
  peer.sent.length = 0;
  peer.emit(`t:${T.SCREEN_APPS}`, req({ request: U(3), viewGen: 8 }), ctx, ws);
  await tick(); await tick();
  assert.strictEqual(peer.sent.length, 0);
  // A policy that withdrew the row: no answer.
  stream.dockAppsViewer = false;
  peer.emit(`t:${T.SCREEN_APPS}`, req({ request: U(4) }), ctx, ws);
  await tick(); await tick();
  assert.strictEqual(peer.sent.length, 0);
  // A replaced context (an old socket): no answer.
  stream.dockAppsViewer = true;
  const other = { ...ctx, ws: { readyState: 1 } };
  peer.emit(`t:${T.SCREEN_APPS}`, req({ request: U(5) }), other, other.ws);
  await tick(); await tick();
  assert.strictEqual(peer.sent.length, 0);
  // A replay of the used snapshot: no second switch.
  peer.emit(`t:${T.SCREEN_APP_ACTIVATE}`, { t: T.SCREEN_APP_ACTIVATE, request: U(6), session: 5, viewGen: 7, snapshot: row.snapshot, handle: row.handle }, ctx, ws);
  await tick(); await tick();
  assert.deepStrictEqual(activated, ['com.example.Editor']);
}

async function mesh() {
  const id = 'phone-1', ws = { readyState: 1 };
  const source = { authed: true, released: false, ws, deviceId: id, os: P.OS.ANDROID };
  const sent = [];
  const session = { id, connected: true, hostUp: true, linkUp: false, ctx: source, inbound: () => source, outbound: () => ws, send: (m) => sent.push(m) };
  const bus = new EventEmitter();
  bus.onPeer = (ev, fn) => bus.on(`peer:${ev}`, fn);
  const hub = Object.assign(new EventEmitter(), { bus, sessions: new Map([[id, session]]), selectedId: id });
  const stream = new Stream();
  stream.byId = new Map([[id, { viewer: true, viewerSocket: ws, dockAppsViewer: true, inputGrant: {}, choice: { mode: 'mirror' },
    _sharing: () => true, viewedDisplay: () => ({ session: 5, generation: 7 }) }]]);
  const activated = [];
  new MeshDeckApps({ hub, id: () => id, deck: deckOf(activated), stream, ...base() });
  bus.emit(T.SCREEN_APPS, req(), id, source, ws);
  await tick(); await tick();
  assert.strictEqual(sent.length, 1);
  assert.strictEqual(sent[0].ok, true);
  // The same, with the phone no longer selected: nothing.
  hub.selectedId = 'other';
  bus.emit(T.SCREEN_APPS, req({ request: U(7) }), id, source, ws);
  await tick(); await tick();
  assert.strictEqual(sent.length, 1);
  // Selected again but a stale generation: nothing.
  hub.selectedId = id;
  bus.emit(T.SCREEN_APPS, req({ request: U(8), viewGen: 9 }), id, source, ws);
  await tick(); await tick();
  assert.strictEqual(sent.length, 1);
  // A row of the answered snapshot switches once there.
  const row = sent[0].apps[0];
  bus.emit(T.SCREEN_APP_ACTIVATE, { t: T.SCREEN_APP_ACTIVATE, request: U(9), session: 5, viewGen: 7, snapshot: sent[0].snapshot, handle: row.handle }, id, source, ws);
  await tick(); await tick();
  assert.deepStrictEqual(activated, ['com.example.Editor']);
  assert.strictEqual(sent[1].ok, true);
}

(async () => {
  await direct();
  await mesh();
  console.log('mac deck-apps: ok');
})().catch((e) => { console.error(e); process.exit(1); });
