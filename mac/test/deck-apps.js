// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Apps row's production dispatch shape in Direct and Mesh (mac/deck-apps.js,
// mac/mesh/deck-apps.js) with the real Direct Peer and the real Mesh Hub/Session on synthetic
// in-memory peers: a live Android viewer is answered, and a reply that needs a catalog await
// still goes out after the delivery has returned. A stale view, a withdrawn or reoffered policy,
// a replaced socket or grant, input off/on, a retired picture, an injection, a non-Android peer or
// a missing pairing proof is refused, and the capability offer follows the same facts.
// Run: node mac/test/deck-apps.js
'use strict';

process.env.TWINDESK_NO_FX2 = '1';
process.env.TWINDESK_NO_IL = '1';
process.env.TWINDESK_NO_TDFAST = '1';
const assert = require('assert');
const { EventEmitter } = require('events');
const P = require('../../shared/protocol.js');
const { Peer } = require('../peer.js');
const { Hub } = require('../mesh/hub.js');
const { DirectDeckApps } = require('../deck-apps.js');
const { MeshDeckApps } = require('../mesh/deck-apps.js');

const T = P.T;
const U = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const tick = () => new Promise((r) => setImmediate(r));
const twice = async () => { await tick(); await tick(); };
const ask = (o = {}) => ({ t: T.SCREEN_APPS, request: U(1), session: 5, viewGen: 7, ...o });
const catalog = {
  windows: [{ wid: 1, bundle: 'com.example.Editor' }], minimized: [], front: 1,
  apps: [{ id: 'com.example.Editor', name: 'Editor', icon: '' }],
  sets: [],
};
const settings = () => ({ sharing: { on: true, remote: true } });
const kvmOf = () => Object.assign(new EventEmitter(), { mode: 'home' });

// A promise the test resolves by hand: the catalog read that outlives the delivery.
function heldCatalog(deck) {
  let release = null;
  deck.appsCatalog = () => new Promise((r) => { release = r; });
  return (value = catalog) => { const r = release; release = null; assert(r, 'no held read'); r(value); };
}

function deckOf(activated) {
  return {
    surface: {},
    _surfaceGuard: () => () => true,
    appsCatalog: async () => catalog,
    activateApp: async (...args) => { activated.push(args); return true; },
  };
}

// ---- Direct: the real Peer over an in-memory server ----
function direct({ os = P.OS.ANDROID, proof = () => true } = {}) {
  const ws = { readyState: 1, OPEN: 1, transport: 'ip' };
  const sent = [];
  const ctx = { authed: true, released: false, deviceId: 'phone-1', name: 'Phone', os, ws, transport: 'ip', role: 'guest', pairId: 'pair-1', canShareMacRoute: proof };
  ws.ctx = ctx;
  const server = Object.assign(new EventEmitter(), {
    current: ctx, clients: new Map([[ctx.deviceId, ctx]]), https: new EventEmitter(),
    socketFor: (c) => c.ws, send(c, m) { assert.strictEqual(c, ctx); sent.push(m); return true; },
  });
  const link = Object.assign(new EventEmitter(), { poke() {} });
  const peer = new Peer(server, link);
  server.emit('client', ctx);
  const input = { on: true, focusRequest: 0, enabled() { return this.on; }, releaseAll() { this.focusRequest++; } };
  const stream = Object.assign(new EventEmitter(), {
    viewer: true, dockAppsViewer: true, policyEpoch: 0,
    view: { status: 'live' }, session: 5, active: { session: 5, socket: ws },
    displays: { target: () => ({ id: 2, bounds: { x: 0, y: 0, width: 800, height: 600 }, pixelWidth: 800, pixelHeight: 600 }) },
    viewedDisplay() { return { session: this.active.session, generation: 7, id: 2 }; },
  });
  const helper = { running: true };
  const activated = [];
  const deck = deckOf(activated);
  const hold = { value: '' };
  const apps = new DirectDeckApps({ peer, stream, deck, input, kvm: kvmOf(), getSettings: settings, helper, spaceHold: () => hold.value });
  const deliver = (m) => server.emit('message', m, ctx, ctx.ws);
  const answers = () => sent.filter((m) => m.t === T.SCREEN_APPS_RESULT);
  return { ws, ctx, server, peer, input, stream, deck, helper, activated, apps, sent, hold, deliver, answers };
}

// ---- Mesh: the real Hub and Session over an in-memory server ----
function mesh() {
  const ws = { readyState: 1, OPEN: 1, transport: 'ip' };
  const sent = [];
  const ctx = { authed: true, released: false, deviceId: 'phone-1', name: 'Phone', os: P.OS.ANDROID, ws, transport: 'ip', role: 'guest', pairId: 'pair-1', canShareMacRoute: () => true };
  ws.ctx = ctx;
  const server = Object.assign(new EventEmitter(), {
    current: ctx, clients: new Map([[ctx.deviceId, ctx]]),
    socketFor: (c) => c.ws, send(c, m) { sent.push(m); return true; }, setPrimary() {},
  });
  const links = Object.assign(new EventEmitter(), { list: () => [], pairState: () => null, bindServer() {} });
  const graph = { addPeer() {}, removePeer() {}, handle: () => false, get: () => null, rosterMessage: () => ({ t: 'mesh.roster' }) };
  const hub = new Hub({ device: { id: 'host', name: 'Mac' }, links, mesh: graph });
  hub.sessions.attachServer(server);
  server.emit('client', ctx);
  hub.selectedId = ctx.deviceId;
  const session = hub.sessions.get(ctx.deviceId);
  const target = { id: 2, extraInstance: null, pixelWidth: 800, pixelHeight: 600 };
  const st = Object.assign(new EventEmitter(), {
    viewer: true, viewerSocket: ws, dockAppsViewer: true, policyEpoch: 0,
    choice: { mode: 'mirror', displayId: 2 }, inputGrant: { socket: ws }, active: { session: 5, socket: ws },
    view: { status: 'live' }, liveTarget: true,
    _sharing: () => true,
    inputTarget() { return this.liveTarget ? target : null; },
    viewedDisplay() { return { session: this.active.session, generation: 7, id: 2 }; },
  });
  const stream = Object.assign(new EventEmitter(), { byId: new Map([[ctx.deviceId, st]]) });
  const input = { on: true, enabled() { return this.on; } };
  const helper = { running: true };
  const activated = [];
  const deck = deckOf(activated);
  const apps = new MeshDeckApps({ hub, id: () => ctx.deviceId, deck, stream, input, kvm: kvmOf(), getSettings: settings, helper });
  const deliver = (m) => server.emit('message', m, ctx, ctx.ws);
  const answers = () => sent.filter((m) => m.t === T.SCREEN_APPS_RESULT);
  return { ws, ctx, server, hub, session, st, stream, input, deck, helper, activated, apps, sent, deliver, answers };
}

async function directPaths() {
  // The live viewer: the reply survives the delivery returning (inbound is not kept).
  {
    const f = direct();
    const release = heldCatalog(f.deck);
    assert.strictEqual(f.apps.offered(), true);
    f.deliver(ask());
    await twice();
    assert.strictEqual(f.answers().length, 0, 'the catalog is still pending');
    release();
    await twice();
    assert.strictEqual(f.answers().length, 1);
    assert.strictEqual(f.answers()[0].ok, true);
    assert.strictEqual(f.answers()[0].apps[0].name, 'Editor');
  }
  // A running row's PID reaches the native switch; a dormant one passes null.
  {
    const f = direct();
    await f.apps.exchange.activate('com.example.Editor', 4242);
    await f.apps.exchange.activate('com.example.Notes', null);
    assert.deepStrictEqual(f.activated, [['com.example.Editor', 4242], ['com.example.Notes', null]]);
  }
  // One failure path each: no answer once the exact facts are gone.
  const refused = async (label, change, setup = {}) => {
    const f = direct(setup);
    const release = heldCatalog(f.deck);
    f.deliver(ask());
    await twice();
    change(f);
    release();
    await twice();
    assert.strictEqual(f.answers().length, 0, label);
  };
  await refused('iOS viewer', (f) => { f.ctx.os = P.OS.IOS; });
  await refused('no pairing proof', (f) => { f.ctx.canShareMacRoute = null; });
  await refused('capture ended', (f) => { f.stream.view.status = 'error: capture ended'; f.stream.emit('change'); });
  await refused('input off/on', (f) => { f.input.on = false; f.input.releaseAll(); f.input.on = true; });
  await refused('hold on/off', (f) => { f.hold.value = 'overview'; f.apps.sync(); f.hold.value = ''; f.apps.sync(); });
  await refused('policy reoffer', (f) => { f.stream.dockAppsViewer = false; f.stream.policyEpoch++; f.stream.emit('change'); f.stream.dockAppsViewer = true; f.stream.policyEpoch++; f.stream.emit('change'); });
  await refused('transport A-B-A', (f) => {
    const a = f.ctx.ws;
    const b = { readyState: 1, OPEN: 1, transport: 'ip' };
    f.ctx.ws = b; f.ctx.outboundEpoch = (f.ctx.outboundEpoch || 0) + 1; f.server.emit('transport', f.ctx);
    f.ctx.ws = a; f.ctx.outboundEpoch += 1; f.server.emit('transport', f.ctx);
  });
  // The offer follows the same facts, not just the policy bit.
  {
    const f = direct();
    assert.strictEqual(f.apps.offered(), true);
    f.stream.view.status = 'starting';
    assert.strictEqual(f.apps.offered(), false, 'no offer before the picture is live');
    f.stream.view.status = 'live';
    f.input.on = false;
    assert.strictEqual(f.apps.offered(), false, 'no offer without input');
  }
}

async function meshPaths() {
  // The selected Mesh viewer: answered after the catalog await, with inbound already back to null.
  {
    const f = mesh();
    const release = heldCatalog(f.deck);
    assert.strictEqual(f.apps.offered(), true);
    f.deliver(ask());
    await twice();
    assert.strictEqual(f.session.inbound(), null, 'delivery has returned: no inbound to rely on');
    assert.strictEqual(f.answers().length, 0, 'the catalog is still pending');
    release();
    await twice();
    assert.strictEqual(f.answers().length, 1);
    assert.strictEqual(f.answers()[0].ok, true);
  }
  // A running row's PID reaches the native switch here too.
  {
    const f = mesh();
    await f.apps.exchange.activate('com.example.Editor', 77);
    assert.deepStrictEqual(f.activated, [['com.example.Editor', 77]]);
  }
  const refused = async (label, change) => {
    const f = mesh();
    const release = heldCatalog(f.deck);
    f.deliver(ask());
    await twice();
    change(f);
    release();
    await twice();
    assert.strictEqual(f.answers().length, 0, label);
  };
  await refused('socket A-B-A', (f) => {
    const a = f.ctx.ws;
    const b = { readyState: 1, OPEN: 1, transport: 'ip' };
    f.ctx.ws = b; f.server.emit('transport', f.ctx);
    f.ctx.ws = a; f.server.emit('transport', f.ctx);
  });
  await refused('replaced input grant', (f) => { f.st.inputGrant = { socket: f.ctx.ws }; });
  await refused('policy reoffer', (f) => { f.st.dockAppsViewer = false; f.st.policyEpoch++; f.st.emit('change'); f.st.dockAppsViewer = true; f.st.policyEpoch++; f.st.emit('change'); });
  await refused('selection moved', (f) => { f.hub.selectedId = 'other'; });
  await refused('mapping lost', (f) => { f.st.liveTarget = false; });
  await refused('picture retired', (f) => { f.st.view.status = 'error: capture ended'; f.st.emit('change'); });
  // The offer follows the same facts.
  {
    const f = mesh();
    assert.strictEqual(f.apps.offered(), true);
    f.st.view.status = 'starting';
    assert.strictEqual(f.apps.offered(), false, 'no offer before the picture is live');
    f.st.view.status = 'live';
    f.hub.selectedId = 'other';
    assert.strictEqual(f.apps.offered(), false, 'no offer when not the selected owner');
    f.hub.selectedId = f.ctx.deviceId;
    f.st.inputGrant = null;
    assert.strictEqual(f.apps.offered(), false, 'no offer without the live grant');
  }
}

(async () => {
  await directPaths();
  await meshPaths();
  console.log('mac deck-apps: ok');
})().catch((e) => { console.error(e); process.exit(1); });
