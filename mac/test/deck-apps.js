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
const fs = require('fs');
const vm = require('vm');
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
  windows: [{ wid: 1, bundle: 'com.example.Editor', pid: 4242 }], minimized: [], front: 1,
  apps: [{ id: 'com.example.Editor', name: 'Editor', icon: '' }],
  sets: [],
};
const settings = () => ({ sharing: { on: true, remote: true } });
const kvmOf = () => Object.assign(new EventEmitter(), { mode: 'home' });

// A promise the test resolves by hand: the catalog read that outlives the delivery.
function heldCatalog(deck) {
  const orig = deck.appsCatalog;
  let release = null;
  deck.appsCatalog = () => new Promise((r) => { release = r; });
  return (value = catalog) => {
    const r = release;
    release = null;
    deck.appsCatalog = orig;
    assert(r, 'no held read');
    r(value);
  };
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
  const ctx = { authed: true, released: false, deviceId: 'phone-1', name: 'Phone', os, ws, transport: 'ip', role: 'guest', pairId: 'pair-1', canShareMacRoute: proof, outboundEpoch: 0 };
  ws.ctx = ctx;
  const server = Object.assign(new EventEmitter(), {
    current: ctx, clients: new Map([[ctx.deviceId, ctx]]), https: new EventEmitter(),
    socketFor: (c) => c.ws, send(c, m) { assert.strictEqual(c, ctx); sent.push(m); return true; },
  });
  const link = Object.assign(new EventEmitter(), { poke() {} });
  const peer = new Peer(server, link);
  server.emit('client', ctx);
  const input = { on: true, focusRequest: 0, enabled() { return this.on; }, releaseAll() { this.focusRequest++; } };
  const target = { id: 2, bounds: { x: 0, y: 0, width: 800, height: 600 }, pixelWidth: 800, pixelHeight: 600 };
  const stream = Object.assign(new EventEmitter(), {
    viewer: true, dockAppsViewer: true, dockAppsEpoch: 0, policyEpoch: 0, lockLifetime: 0,
    view: { status: 'live' }, session: 5, active: { session: 5, socket: ws, width: 800, height: 600 },
    displays: { target: () => target },
    viewedDisplay() {
      const d = this.displays.target();
      return { session: this.active.session, generation: 7, id: d.id, pixelWidth: d.pixelWidth, pixelHeight: d.pixelHeight };
    },
  });
  const helper = { running: true };
  const activated = [];
  const deck = deckOf(activated);
  const hold = { value: '' };
  const config = settings();
  const apps = new DirectDeckApps({ peer, stream, deck, input, kvm: kvmOf(), getSettings: () => config, helper, spaceHold: () => hold.value });
  const deliver = (m) => server.emit('message', m, ctx, ctx.ws);
  const answers = () => sent.filter((m) => m.t === T.SCREEN_APPS_RESULT);
  return { ws, ctx, server, peer, input, stream, deck, helper, activated, apps, sent, hold, target, deliver, answers };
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
  const config = settings();
  const apps = new MeshDeckApps({ hub, id: () => ctx.deviceId, deck, stream, input, kvm: kvmOf(), getSettings: () => config, helper });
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
  // High 2: a lock and unlock that both fall between samples still retire held work, because
  // the actual event lifetime is counted, not only the sampled idle state.
  {
    const f = direct();
    f.deliver(ask());
    await twice();
    const answer = f.answers().at(-1);
    assert(answer && answer.ok, 'the listing is answered');
    const release = heldCatalog(f.deck);
    f.deliver({ ...ask(), t: T.SCREEN_APP_ACTIVATE, snapshot: answer.snapshot, handle: answer.apps[0].handle });
    await twice();
    assert.strictEqual(f.activated.length, 0, 'the switch is waiting on the fresh read');
    f.stream.lockLifetime++; f.stream.emit('lock'); // lock-screen
    f.stream.lockLifetime++; f.stream.emit('lock'); // unlock-screen
    release();
    await twice();
    assert.strictEqual(f.activated.length, 0, 'a lock event retires a held switch even when already unlocked');
    // A new request after the unlock is served normally.
    f.deliver(ask());
    await twice();
    const again = f.answers().at(-1);
    f.deliver({ ...ask(), t: T.SCREEN_APP_ACTIVATE, snapshot: again.snapshot, handle: again.apps[0].handle });
    await twice();
    assert.strictEqual(f.activated.length, 1, 'fresh work after the unlock');
  }
  // High 3: the Apps opt-in is bound to the primary socket's outbound tenure.
  {
    const f = direct();
    f.stream.dockAppsEpoch = 1; // as if received on another socket tenure
    assert.strictEqual(f.apps.offered(), false, 'no offer for a policy of another tenure');
    f.stream.dockAppsEpoch = 0;
    assert.strictEqual(f.apps.offered(), true);
    // A move retires it; a fresh policy on the new tenure restores it.
    const b = { readyState: 1, OPEN: 1, transport: 'ip' };
    f.ctx.ws = b; f.ctx.outboundEpoch = 1; f.stream.active = { ...f.stream.active, socket: b };
    f.server.emit('transport', f.ctx);
    f.deliver(ask());
    await twice();
    assert.strictEqual(f.answers().length, 0, 'no listing after a move without a fresh opt-in');
    f.stream.dockAppsEpoch = 1; // the fresh primary policy
    f.stream.policyEpoch++;
    f.stream.emit('change');
    f.deliver(ask());
    await twice();
    assert.strictEqual(f.answers().length, 1, 'a fresh opt-in on the new tenure is served');
  }
  // Medium: a restart in flight, or target pixels that are not the capture's, is no mapping.
  {
    const f = direct();
    f.stream.session = 6; // restart advanced the counter; active is still the old capture
    f.deliver(ask());
    await twice();
    assert.strictEqual(f.answers().length, 0, 'no listing while a restart is in flight');
    f.stream.session = 5;
    f.target.pixelWidth = 888; // the target resized; the capture has not caught up
    f.deliver(ask());
    await twice();
    assert.strictEqual(f.answers().length, 0, 'no listing when the target is not the capture');
    f.target.pixelWidth = 800;
    f.deliver(ask());
    await twice();
    assert.strictEqual(f.answers().length, 1, 'listing again once they match');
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

// ---- Direct: the real Stream's policy receipt, and the real services lock wiring ----
// Electron is stubbed only for the modules loaded here (they touch no real window, capture or
// permission); the stub is removed before anything else runs.
function withElectron(fn) {
  const Module = require('module');
  const powerMonitor = Object.assign(new EventEmitter(), { locked: false, getSystemIdleState() { return this.locked ? 'locked' : 'active'; } });
  const ipcMain = Object.assign(new EventEmitter(), { handle() {} });
  const electron = {
    ipcMain, powerMonitor,
    systemPreferences: { isTrustedAccessibilityClient: () => true, getMediaAccessStatus: () => 'granted' },
    session: { defaultSession: { setDisplayMediaRequestHandler() {} } },
    clipboard: { readText: () => '' },
    screen: { getCursorScreenPoint: () => ({ x: 0, y: 0 }) },
    BrowserWindow: class {},
    desktopCapturer: { getSources: async () => [] },
  };
  const orig = Module._load;
  Module._load = function (request, ...rest) {
    if (request === 'electron') return electron;
    if (request === './store' && rest[0].filename.endsWith('/ipc.js')) return { saveSettings() {} };
    if (request.endsWith('/audiohub.js')) return { loopback: () => false };
    return orig.call(this, request, ...rest);
  };
  try {
    return fn({ powerMonitor, electron });
  } finally {
    Module._load = orig;
  }
}

// Run the registered setters back to back. The queued publication sees only the final value.
async function remoteCycle() {
  for (const [make, ipc] of [[direct, '../ipc.js'], [mesh, '../mesh/ipc.js']]) {
    const f = make();
    f.stream.syncScopedScreens = () => {};
    const setRemote = withElectron(({ electron }) => {
      require(ipc).setupIpc({
        settings: f.apps.getSettings(), server: f.server, stream: f.stream, state: { connect: {} },
        pcView: { applySettings() {} }, pushState() {},
      });
      return (remote) => electron.ipcMain.emit('setSharingOpts', {}, { remote });
    });
    const tap = (row, n) => f.deliver({ ...ask({ request: U(n) }), t: T.SCREEN_APP_ACTIVATE,
      snapshot: row.snapshot, handle: row.apps[0].handle });
    f.deliver(ask());
    await twice();
    const release = heldCatalog(f.deck);
    tap(f.answers()[0], 2);
    await twice();
    setRemote(false);
    assert.strictEqual(f.apps.offered(), false);
    setRemote(true);
    f.apps.sync();
    release();
    await twice();
    assert.deepStrictEqual(f.activated, [], ipc + ': the withdrawn tap cannot dispatch');
    assert(!f.sent.some((m) => m.request === U(2)), 'no stale acknowledgement');

    f.deliver(ask({ request: U(3) }));
    await twice();
    setRemote(true); // an unchanged permission keeps the new snapshot
    tap(f.answers()[1], 4);
    await twice();
    assert.deepStrictEqual(f.activated, [['com.example.Editor', 4242]]);
    assert(f.sent.some((m) => m.request === U(4) && m.ok));
  }
}

function realStreamPaths() {
  withElectron(({ powerMonitor, electron }) => {
    const { Stream } = require('../stream.js');
    const ws = { readyState: 1, OPEN: 1 };
    const alt = { readyState: 1, OPEN: 1 };
    const ctx = { ws, alt: null, outboundEpoch: 0, os: P.OS.ANDROID, authed: true };
    const server = Object.assign(new EventEmitter(), {
      current: ctx, outbound: (c) => c.ws, sendToClient() {}, send() {},
    });
    const displays = Object.assign(new EventEmitter(), { target: () => null, phoneView() {}, setOverride() {}, list: () => [] });
    const stream = new Stream(server, displays, () => ({ sharing: { on: true } }), { release() {}, loopback() {}, acquire: async () => false });
    const policy = (opts, w = ctx.ws) => server.emit(`t:${T.SCREEN_POLICY}`, { t: T.SCREEN_POLICY, accept: true, ...opts }, ctx, w);
    // A primary policy without the row, then an opted-in policy on the authenticated
    // alternate: the alternate is not a grant.
    policy({ dockApps: undefined });
    assert.strictEqual(stream.dockAppsViewer, false);
    ctx.alt = alt;
    policy({ dockApps: 1 }, alt);
    assert.strictEqual(stream.dockAppsViewer, false, 'an alternate opt-in is not a grant');
    // The primary socket's accepted opt-in, recorded with its tenure.
    policy({ dockApps: 1 });
    assert.strictEqual(stream.dockAppsViewer, true);
    assert.strictEqual(stream.dockAppsEpoch, 0);
    // An alternate socket cannot take the primary's grant away either.
    policy({ dockApps: 1 }, alt);
    assert.strictEqual(stream.dockAppsViewer, true, 'the alternate cannot revoke or re-grant');
    assert.strictEqual(stream.dockAppsEpoch, 0);
    // A move is a new tenure: the next primary policy is the fresh one.
    ctx.ws = { readyState: 1, OPEN: 1 };
    ctx.alt = null;
    ctx.outboundEpoch = 1;
    server.emit('transport', ctx);
    policy({ dockApps: 1 });
    assert.strictEqual(stream.dockAppsEpoch, 1);
    // A withdrawal on the primary clears it.
    policy({ dockApps: undefined });
    assert.strictEqual(stream.dockAppsViewer, false);
    assert.strictEqual(stream.dockAppsEpoch, null);
    // Every actual lock event is a new lifetime.
    const life = stream.lockLifetime;
    stream.noteLock();
    assert.strictEqual(stream.lockLifetime, life + 1);

    // The real services lock wiring: the actual powerMonitor events reach the stream.
    const services = fs.readFileSync(require.resolve('../services.js'), 'utf8');
    const i = services.indexOf('let locked = powerMonitor');
    const j = services.indexOf('const desktopGate', i + 1);
    assert(i >= 0 && j > i, 'services lock wiring');
    let locks = 0;
    const env = {
      powerMonitor,
      stream: Object.assign(new EventEmitter(), { syncEmbeddedInput() {}, noteLock() { locks++; this.lockLifetime++; this.emit('lock'); } }),
      input: { syncEmbedded() {} },
      s: () => ({ sharing: { on: true, remote: true } }),
      systemPreferences: electron.systemPreferences,
      server: { current: null },
    };
    vm.runInNewContext(services.slice(i, j), env);
    powerMonitor.emit('lock-screen');
    powerMonitor.emit('unlock-screen');
    assert.strictEqual(locks, 2, 'both actual lock events reach the lifetime');
  });
}

(async () => {
  await directPaths();
  await meshPaths();
  await remoteCycle();
  realStreamPaths();
  console.log('mac deck-apps: ok');
})().catch((e) => { console.error(e); process.exit(1); });
