// TwinDesk — Copyright (C) 2026 inukaasith, Erdoğan Yeşil. GPL-3.0, see LICENSE.
// The Apps row in Multi-device mode (mac/mesh/deck-apps.js, mac/mesh/stream.js, mac/embedded-media.js):
// a Galaxy viewer's opt-in is Android-only, arrives on the primary socket, and belongs to one
// outbound tenure. A list and a switch are answered only while every fact that admitted them still
// holds; a move needs a fresh opt-in and a returned socket is readmitted by one.
// Run: node mac/mesh/test/deck-apps.test.js
'use strict';

const assert = require('assert');
const { EventEmitter } = require('events');
const Module = require('module');
const P = require('../../../shared/protocol.js');
const { runTests } = require('./lib/run.js');

const T = P.T;

// `electron` is only loaded for its side-effectful imports here: no window, capture or helper runs.
const powerMonitor = Object.assign(new EventEmitter(), { getSystemIdleState: () => 'active' });
const ipcMain = Object.assign(new EventEmitter(), { handle() {} });
const electron = {
  ipcMain,
  powerMonitor,
  BrowserWindow: function BrowserWindow() {},
  session: { defaultSession: { setDisplayMediaRequestHandler() {} } },
  desktopCapturer: {},
  webContents: {},
  systemPreferences: { getMediaAccessStatus: () => 'granted', isTrustedAccessibilityClient: () => true },
};
const realLoad = Module._load;
Module._load = function patched(request, ...rest) {
  if (request === 'electron') return electron;
  if (request.endsWith('/audiohub.js')) return { loopback: () => false };
  return realLoad.call(this, request, ...rest);
};

const { Server } = require('../server.js');
const { Hub } = require('../hub.js');
const { Peer } = require('../peer.js');
const { Stream } = require('../stream.js');
const { StreamSet } = require('../streams.js');
const { MeshDeckApps } = require('../deck-apps.js');
const { embeddedMediaAllowed } = require('../../embedded-media.js');

const tick = () => new Promise((r) => setImmediate(r));
const twice = async () => { await tick(); await tick(); };
const uuid = () => require('node:crypto').randomUUID();
const sock = (sent) => ({ readyState: 1, OPEN: 1, transport: 'ip', address: 'test', send(line) { sent.push(JSON.parse(line)); } });

const catalog = {
  windows: [{ wid: 1, bundle: 'com.example.Editor', pid: 4242 }], minimized: [], front: 1,
  apps: [{ id: 'com.example.Editor', name: 'Editor', icon: '' }], sets: [], tiles: [],
};

// The real Mesh Server methods, Hub, Session, StreamSet and Stream; the Deck and input are fakes.
function harness() {
  const sent = [];
  const ws = sock(sent);
  const ctx = {
    authed: true, released: false, deviceId: 'phone-1', name: 'Phone', os: P.OS.ANDROID, ws,
    transport: 'ip', pairId: 'pair-1', canShareMacRoute: () => true,
  };
  ws.ctx = ctx;
  const server = Object.assign(Object.create(Server.prototype), {
    https: new EventEmitter(), sockets: new Set([ctx]), clients: new Map([[ctx.deviceId, ctx]]),
    setPrimary() {}, _now: () => Date.now(), ilPool: { drop() {} },
  });
  const settings = { sharing: { on: true, remote: true, displayId: null }, virtual: { enabled: false }, streamInput: true };
  const hub = new Hub({ device: { id: 'host', name: 'Mac' }, links: Object.assign(new EventEmitter(), { list: () => [], bindServer() {} }) });
  hub.attachHost(server, null);
  const target = { id: 2, label: 'fixture', primary: true, virtual: false, pixelWidth: 1200, pixelHeight: 700, bounds: { x: 0, y: 0, width: 1200, height: 700 } };
  const displays = Object.assign(new EventEmitter(), {
    target: () => target, list: () => [target], holds: new Set(), setOverride() {}, fallbackOnly: () => false,
    extraDisplay: () => null, byId: () => null, wantedExtras: () => [], model: () => [target],
    viewerOffer: () => require('../../../shared/mac-spaces.js').catalogOffer([target], { mesh: true }),
  });
  const kvm = Object.assign(new EventEmitter(), { mode: 'home' });
  const input = { enabled: () => true, helper: new EventEmitter(), releaseAll() {} };
  const helper = { running: true };
  const activated = [];
  const deck = {
    surface: { name: 'Phone' },
    _surfaceGuard() { const s = this.surface; return () => !!s && this.surface === s; },
    async appsCatalog() { return catalog; },
    async activateApp(...args) { activated.push(args); return true; },
  };
  const peer = new Peer(hub.facade, server);
  const stream = new StreamSet({
    hub, server: peer, input, displays,
    make: (link) => {
      const st = new Stream(link, displays, () => settings, { release() {}, loopback() {}, acquire: async () => false });
      st._ensureWindow = () => new Promise(() => {});
      return st;
    },
  });
  const apps = new MeshDeckApps({
    hub, id: () => ctx.deviceId, deck, stream, input, kvm, getSettings: () => settings, helper,
    isLocked: () => false, spaceHold: () => '',
  });
  server.emit('client', ctx);
  const session = hub.sessions.get(ctx.deviceId);
  const st = stream.byId.get(ctx.deviceId);
  const deliver = (m, w = ctx.ws) => server._onMessage(ctx, Buffer.from(JSON.stringify(m)), false, w);
  const policy = (opts = {}, w) => deliver({ t: T.SCREEN_POLICY, accept: true, width: 940, height: 600, dockApps: 1, ...opts }, w);
  const results = () => sent.filter((m) => m.t === T.SCREEN_APPS_RESULT);
  const acks = () => sent.filter((m) => m.t === T.SCREEN_APP_ACTIVATE_RESULT);
  const ask = () => ({ t: T.SCREEN_APPS, request: uuid(), session: st.viewedDisplay().session, viewGen: st.viewedDisplay().generation });
  const list = async () => { const m = ask(); deliver(m); await twice(); return sent.find((x) => x.request === m.request); };
  const tap = (answer, i = 0) => ({ ...ask(), t: T.SCREEN_APP_ACTIVATE, snapshot: answer.snapshot, handle: answer.apps[i].handle });
  const findApps = () => sent.filter((m) => m.t === T.SCREEN_APPS).length;
  return { ctx, ws, server, hub, session, st, stream, deck, settings, apps, activated, sent, deliver, policy, ask, list, tap, results, acks, findApps };
}

// A live selected Android viewer with its picture decoded.
async function live(h) {
  h.policy();
  await tick();
  h.st._setStatus('live');
  await tick();
  return h;
}

const tests = [];
const test = (name, fn) => tests.push([name, fn]);

test('a live Android viewer lists its Deck apps and switches the witnessed process', async () => {
  const h = await live(harness());
  assert.strictEqual(h.apps.offered(), true);
  const answer = await h.list();
  assert.ok(answer, 'answered');
  assert.strictEqual(answer.ok, true);
  assert.strictEqual(answer.apps[0].name, 'Editor');
  assert.strictEqual(answer.apps[0].running, true);
  h.deliver(h.tap(answer));
  await twice();
  assert.deepStrictEqual(h.activated, [['com.example.Editor', 4242]]);
  assert.strictEqual(h.acks().length, 1);
  assert.strictEqual(h.acks()[0].ok, true);
});

test('an opt-in that arrived on the fallback socket changes nothing on the primary', async () => {
  const h = await live(harness());
  const before = await h.list();
  assert.ok(before, 'listed on the primary');
  const epoch = h.st.policyEpoch;
  const answered = h.results().length;
  h.ctx.alt = sock(h.sent);
  h.policy({}, h.ctx.alt);
  await tick();
  assert.strictEqual(h.st.dockAppsViewer, true, 'the primary opt-in stays');
  assert.strictEqual(h.st.policyEpoch, epoch, 'no policy change announced');
  assert.strictEqual(h.apps.offered(), true);
  assert.strictEqual(h.results().length, answered, 'the fallback opt-in answers nothing');
  const after = await h.list();
  assert.ok(after, 'still answered');
  // The handles and the snapshot are minted per answer; everything else is the same answer.
  const strip = ({ request, snapshot, apps, ...rest }) => ({ ...rest, apps: apps.map(({ handle, ...row }) => row) });
  assert.deepStrictEqual(strip(after), strip(before), 'the same list answer');
});

test('A-B-A: an old opt-in is retired, and a fresh one on the returned socket readmits', async () => {
  const h = await live(harness());
  const oldAnswer = await h.list();
  assert.ok(oldAnswer, 'listed on A');
  h.ctx.resumeKey = 'fixture';
  const b = sock(h.sent);
  h.server._resume({ ws: b }, { id: h.ctx.deviceId, resume: 'fixture' });
  await tick();
  assert.strictEqual(h.session.outboundEpoch > 0, true);
  h.server._onSocketClose(b, 1000, '');
  await tick();
  assert.strictEqual(h.ctx.ws === h.ws, true, 'back on the same socket object');
  assert.strictEqual(h.st.dockAppsViewer, false, 'no renewed opt-in');
  assert.strictEqual(h.apps.offered(), false);
  assert.strictEqual(await h.list(), undefined, 'no data after the move');
  h.deliver(h.tap(oldAnswer));
  await twice();
  assert.strictEqual(h.activated.length, 0, 'no stale tap');
  assert.strictEqual(h.acks().length, 0);
  h.policy();
  await tick();
  assert.strictEqual(h.st.dockAppsViewer, true, 'a fresh opt-in on the returned socket');
  const answer = await h.list();
  assert.ok(answer, 'listed again');
  h.deliver(h.tap(answer));
  await twice();
  assert.strictEqual(h.activated.length, 1);
  assert.strictEqual(h.acks()[0].ok, true);
});

test('Remote off refuses and retires even while the global share runs', async () => {
  const h = await live(harness());
  const answer = await h.list();
  assert.ok(answer);
  h.settings.sharing.on = true;
  h.settings.sharing.remote = false;
  h.apps.sync();
  assert.strictEqual(h.apps.offered(), false);
  h.deliver(h.tap(answer));
  await twice();
  assert.strictEqual(h.activated.length, 0);
  assert.strictEqual(h.acks().length, 0);
  assert.strictEqual(h.st._sharing(), true, 'the global share itself still runs');
});

test('an iPhone viewer is never offered the row, even with the optional policy', async () => {
  const h = await live(harness());
  h.ctx.os = P.OS.IOS;
  h.policy();
  await tick();
  assert.strictEqual(h.st.dockAppsViewer, false);
  assert.strictEqual(h.apps.offered(), false);
  assert.strictEqual(await h.list(), undefined);
});

test('no current pairing proof: nothing is offered or answered', async () => {
  const h = await live(harness());
  assert.strictEqual(h.apps.offered(), true);
  h.ctx.canShareMacRoute = null;
  h.apps.sync();
  assert.strictEqual(h.apps.offered(), false);
  assert.strictEqual(await h.list(), undefined);
});

test('no bound Deck surface: nothing is offered or read, and a hello restores it', async () => {
  const h = await live(harness());
  h.deck.surface = null;
  h.apps.sync();
  assert.strictEqual(h.apps.offered(), false);
  assert.strictEqual(await h.list(), undefined);
  h.deck.surface = { name: 'Phone' }; // the next deck.hello binds it
  h.apps.sync();
  assert.strictEqual(h.apps.offered(), true);
  assert.ok(await h.list());
});

test('an embedded iPhone screen refuses the Apps asks, an Android one keeps them', () => {
  const ws = sock([]);
  const ios = {
    embeddedScreenOnly: true, embeddedPeer: 'p', os: P.OS.IOS, ws, canShareMacRoute: () => true,
    screenRelay: { current: () => true, viewing: true, capture: 5 },
  };
  assert.strictEqual(embeddedMediaAllowed(ios, { t: T.SCREEN_APPS, session: 5 }, ws, true), false);
  assert.strictEqual(embeddedMediaAllowed(ios, { t: T.SCREEN_APP_ACTIVATE, session: 5 }, ws, true), false);
  assert.strictEqual(embeddedMediaAllowed(ios, { t: 'screen.policy', accept: true }, ws, true), true, 'ordinary screen policy stays');
  const android = { embeddedPeer: 'p', os: P.OS.ANDROID, embeddedMediaReady: () => true };
  assert.strictEqual(embeddedMediaAllowed(android, { t: T.SCREEN_APPS, session: 5 }, ws, true), true);
  android.embeddedMediaReady = () => false;
  assert.strictEqual(embeddedMediaAllowed(android, { t: T.SCREEN_APPS, session: 5 }, ws, true), false);
});

runTests(tests);
