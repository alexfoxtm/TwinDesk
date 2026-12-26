// TwinDesk — Copyright (C) 2026 inukaasith, Erdoğan Yeşil. GPL-3.0, see LICENSE.
// Share screen to several devices on the Mac: a Stream per connected device on a peer bound to it,
// a choice of its own per device, the active one answers for the single-stream API.
// Run with: node mac/mesh/test/streams.test.js  (NODE_PATH as in CI)
'use strict';

const assert = require('assert');
const { EventEmitter } = require('events');
const Module = require('module');
const { readFileSync } = require('node:fs');
const { runInNewContext } = require('node:vm');
const P = require('../../../shared/protocol.js');
const Spaces = require('../../../shared/mac-spaces.js');
const Picks = require('../../../shared/screen-pick.js');
const { WebHub } = require('../../../shared/web/webhub.js');
const { StreamSet } = require('../streams.js');
const { Input } = require('../../input.js');
const { SpaceSwitch } = require('../../space-switch.js');
const { staleSocket } = require('../live-socket.js');
const { node, close, waitFor, pairPhone, helloPhone, hello, rawConnect } = require('./lib/mesh.js');

const T = P.T;
const { describe, test: run, after } = require('node:test');
const { startClock } = require('./lib/run.js');
const tests = [];
const test = (name, fn) => tests.push([name, fn]);

// services.js loads the whole Mac service set at require time, electron's app and windows among
// them. Every electron property is a callable stub, as in screen-space-socket.test.js; no real
// Electron. The real exported listeners then run against the fixture's hub.
function loadServices() {
  const target = function stub() {};
  const stub = new Proxy(target, {
    get(t, key) {
      if (key === Symbol.toPrimitive) return () => '';
      if (key === 'then') return () => stub;
      return stub;
    },
    apply() { return stub; },
    construct() { return stub; },
  });
  const realLoad = Module._load;
  Module._load = function (request) {
    if (request === 'electron') return stub;
    return realLoad.apply(this, arguments);
  };
  try {
    return require('../services.js');
  } finally {
    Module._load = realLoad;
  }
}

const MODEL = [
  { id: '1', name: 'Built-in', x: 0, y: 0, w: 3024, h: 1964, scale: 2, primary: true },
  { id: '2', name: 'Left', x: -1920, y: 0, w: 1920, h: 1080, scale: 1, primary: false },
  { id: '9', name: 'TwinDesk', x: 3024, y: 0, w: 1920, h: 1080, scale: 1, primary: false },
];

function fakeStream(log) {
  return (peer) => {
    const st = new EventEmitter();
    Object.assign(st, { choice: null, view: { status: 'off' }, audio: { on: false }, got: [] });
    st.restart = (r) => log.push([peer.id, r]);
    st.stop = () => {};
    peer.on(`t:${T.SCREEN_POLICY}`, (m) => st.got.push(m));
    return st;
  };
}

test('a stream per device, choices of their own, the single-stream API follows the selection', async () => {
  const A = await node('A');
  const clients = [];
  try {
    const log = [];
    const set = new StreamSet({ hub: A.hub, server: A.server, displays: { model: () => MODEL }, make: fakeStream(log) });
    assert.strictEqual(set.all.length, 1);
    const p1 = await pairPhone(A, { name: 'One' });
    const p2 = await pairPhone(A, { name: 'Two' });
    clients.push(p1.client, p2.client);
    await helloPhone(p1.client, { id: p1.id, name: 'One', token: p1.token });
    await waitFor(() => set.byId.has(p1.id), 'device one has a stream');
    await helloPhone(p2.client, { id: p2.id, name: 'Two', token: p2.token });
    await waitFor(() => set.byId.has(p2.id), 'device two has a stream');
    assert.strictEqual(set.all.length, 2);
    assert.strictEqual(set.first, set.byId.get(p1.id));

    p2.client.send({ t: T.SCREEN_POLICY, accept: true });
    await waitFor(() => set.byId.get(p2.id).got.length === 1, 'stream two heard its device');
    assert.strictEqual(set.byId.get(p1.id).got.length, 0, 'stream one did not');

    assert.strictEqual(set.view.displays.length, 3);
    assert.strictEqual(set.setTarget(p1.id, { mode: 'mirror', displayId: '2' }).ok, true);
    assert.deepStrictEqual(set.byId.get(p1.id).choice, { mode: 'mirror', displayId: 2 });
    assert.strictEqual(set.setTarget(p2.id, { mode: 'virtual' }).ok, true);
    assert.strictEqual(set.setTarget(p1.id, { mode: 'virtual' }).ok, false, 'one virtual display');
    assert.strictEqual(set.setTarget(p1.id, { mode: 'mirror', displayId: '77' }).ok, false, 'unknown display');
    assert.strictEqual(set.setTarget(p1.id, { mode: 'none' }).ok, true);
    assert.strictEqual(set.setTarget(p1.id, { mode: 'default' }).ok, true);
    assert.strictEqual(set.byId.get(p1.id).choice, null);
    assert.ok(log.some(([id, r]) => id === p2.id && r === 'target choice'), 'a choice restarts that stream');

    // More screens to one device (shared/screen-ch.js): only when its viewer takes them.
    const one = set.byId.get(p1.id);
    assert.strictEqual(set.setTarget(p1.id, { add: true, mode: 'mirror', displayId: '2' }).error, 'multi');
    one.multi = true;
    const before = set.all.length;
    const r1 = set.setTarget(p1.id, { add: true, mode: 'mirror', displayId: '9', place: 'm2' });
    assert.deepStrictEqual([r1.ok, r1.ch], [true, 1]);
    const x = set.extras.get(p1.id).get(1);
    assert.deepStrictEqual(x.choice, { mode: 'mirror', displayId: 9, place: 'm2' });
    assert.strictEqual(set.all.length, before + 1);
    assert.strictEqual(one.choice, null, 'stream 0 untouched');
    p1.client.send({ t: T.SCREEN_POLICY, accept: true, multi: true, ch: 1 });
    await waitFor(() => x.got.length === 1, 'the extra stream heard ch 1');
    const n0 = one.got.length;
    p1.client.send({ t: T.SCREEN_POLICY, accept: true });
    await waitFor(() => one.got.length === n0 + 1, 'stream 0 heard its own');
    assert.strictEqual(x.got.length, 1);
    assert.deepStrictEqual(set.view.targets.find((t) => t.id === p1.id).more.map((m) => [m.ch, m.monitor, m.place]), [[1, '9', 'm2']]);
    assert.strictEqual(set.setTarget(p1.id, { ch: 1, mode: 'none' }).ok, true);
    assert.deepStrictEqual(set.view.targets.find((t) => t.id === p1.id).more, []);
    assert.strictEqual(set.setTarget(p1.id, { add: true, mode: 'mirror', displayId: '2' }).ch, 1, 'reused');
    assert.strictEqual(set.all.length, before + 1);

    A.hub.select(p2.id);
    assert.strictEqual(set.active, set.byId.get(p2.id));
    assert.strictEqual(set.view.deviceId, p2.id);
    assert.strictEqual(set.view.targets.length, 2);

    p2.client.close();
    await waitFor(() => !A.hub.sessions.get(p2.id).connected, 'device two gone');
    assert.ok(!set.table[p2.id]);
  } finally {
    for (const c of clients) { try { c.close(); } catch (_) { /* already */ } }
    close(A);
  }
});

function receiveFixture(A, { realDisplays = false, beforeSlotStart, headless = false } = {}) {
  const screen = new EventEmitter();
  const nativeDisplays = new Map();
  const slotIds = new Map();
  const injected = [];
  const displayCommands = [];
  const makeDisplay = (id, width, height, x, y, scaleFactor = 1) => ({
    id, label: `Display ${id}`, size: { width, height }, bounds: { x, y, width, height }, scaleFactor,
  });
  const primary = makeDisplay(1, 1512, 982, 0, 0, 2);
  screen.getAllDisplays = () => [...(headless ? [] : [primary]), ...nativeDisplays.values()];
  screen.getPrimaryDisplay = () => (headless ? nativeDisplays.get(0) : primary) || { id: 0 };
  const ipcMain = Object.assign(new EventEmitter(), { handle() {} });
  let displayRequest, webDisplayRequest;
  let nextContents = 0;
  let probeReply = { maxSlot: 4, guardedInput: true };
  let captureSources = () => screen.getAllDisplays().map(({ id }) => ({
    display_id: String(id), id: `screen:${id}:0`,
  }));
  class CaptureWindow extends EventEmitter {
    constructor() {
      super();
      this.webContents = Object.assign(new EventEmitter(), { id: ++nextContents });
    }
    isDestroyed() { return this.destroyed === true; }
    destroy() {
      this.destroyed = true;
      this.emit('closed');
    }
    async loadFile() {}
  }
  const electron = {
    screen, ipcMain, BrowserWindow: CaptureWindow, webContents: { fromFrame: (frame) => frame },
    session: {
      defaultSession: { setDisplayMediaRequestHandler(fn) { displayRequest = fn; } },
      fromPartition: () => ({ setDisplayMediaRequestHandler(fn) { webDisplayRequest = fn; } }),
    },
    desktopCapturer: { getSources: async () => captureSources() },
    powerMonitor: { getSystemIdleState: () => 'active' },
    systemPreferences: { getMediaAccessStatus: () => 'granted', isTrustedAccessibilityClient: () => true },
  };
  const load = Module._load;
  const ipcPath = require.resolve('../ipc.js');  Module._load = function (request, parent, isMain) {
    if (request === 'electron') return electron;
    if (request === '../audiohub.js') return {};
    if (request === './store' && parent.filename === ipcPath) return { saveSettings() {} };
    return load.call(this, request, parent, isMain);
  };
  let Stream, DirectDisplays, MeshDisplays, WebCap, setupIpc;
  try {
    delete require.cache[require.resolve('../stream.js')];
    ({ Stream } = require('../stream.js'));
    if (realDisplays) {
      delete require.cache[require.resolve('../displays.js')];
      delete require.cache[require.resolve('../../displays.js')];
      ({ Displays: DirectDisplays } = require('../../displays.js'));
      ({ Displays: MeshDisplays } = require('../displays.js'));
      delete require.cache[ipcPath];
      ({ setupIpc } = require(ipcPath));
      const webcap = require.resolve('../../../shared/web/webcap.js');
      delete require.cache[webcap];
      ({ WebCap } = require(webcap));
    }
  } finally { Module._load = load; }
  const settings = { sharing: { on: false, remote: true }, virtual: { enabled: false, width: 1920, height: 1080 } };
  const target = { id: 1, label: 'Built-in', primary: true, pixelWidth: 3024, pixelHeight: 1964,
    bounds: { x: 0, y: 0, width: 1512, height: 982 } };
  const left = { id: 2, label: 'Left', pixelWidth: 1920, pixelHeight: 1080,
    bounds: { x: -1920, y: 0, width: 1920, height: 1080 } };
  const extended = { id: 9, label: 'TwinDesk', virtual: true, pixelWidth: 1920, pixelHeight: 1080,
    bounds: { x: 1512, y: 0, width: 1920, height: 1080 } };
  const removeDisplay = (slot) => {
    const d = nativeDisplays.get(slot);
    nativeDisplays.delete(slot);
    if (d) screen.emit('display-removed', {}, d);
  };
  const helper = Object.assign(new EventEmitter(), {
    proc: {},
    send: (op, data) => injected.push({ op, ...data }),
    async request(command, args = {}) {
      displayCommands.push([command, args.slot]);
      if (command === 'virtualDisplaySlots') {
        if (probeReply instanceof Error) throw probeReply;
        return probeReply;
      }
      const { slot = 0, instance, width, height, hiDPI } = args;
      if (command === 'destroyDisplay') return removeDisplay(slot);
      if (slot && beforeSlotStart) await beforeSlotStart(slot);
      const id = slotIds.get(slot) ?? 100 + slot;
      const d = makeDisplay(id, width, height, slot * -2600, slot * 650, hiDPI ? 2 : 1);
      nativeDisplays.set(slot, d);
      screen.emit('display-added', {}, d);
      return { displayId: id, instance };
    },
  });
  const displays = realDisplays ? new MeshDisplays(helper, () => settings) : Object.assign(new EventEmitter(), {
    model: () => MODEL, target: () => target, list: () => [target, left, extended], setOverride() {},
  });
  const started = [];
  const stopped = [];
  const input = new Input(new EventEmitter(), helper, displays, {
    listen: false, enabled: () => settings.streamInput !== false, swapKeys: () => false,
  });
  const set = new StreamSet({
    hub: A.hub, server: A.server, displays, input,
    startSlot: realDisplays ? (slot, owner, still) => displays.startViewerSlot(slot, () => {}, owner, still) : null,
    make: (peer) => {
      const stream = new Stream(peer, displays, () => settings, { release() {}, loopback() {} });
      if (!realDisplays) {
        stream._ensureWindow = async () => {};
        stream._source = async () => ({ id: 'screen:1:0' });
      }
      stream._toWindow = (ch, m) => {
        if (ch === 'stop') stopped.push(peer.id);
        if (ch !== 'start') return;
        started.push([peer.id, m.session, m.sourceId]);
        if (realDisplays) ipcMain.emit('capture:state', { sender: stream.win.webContents }, { session: m.session, status: 'live' });
        else stream._setStatus('live');
      };
      return stream;
    },
  });
  const actions = setupIpc?.({ settings, displays, stream: set, input,
    net: { async need() {}, release() {} }, pushState() {}, state: { connect: {}, permissions: {} } });
  return { set, settings, started, stopped, injected, target, left, extended, helper, displays, ipcMain, actions,
    slotIds, removeDisplay, displayCommands, nativeDisplays, screen, makeDisplay,
    makeDirectDisplays: () => new DirectDisplays(helper, () => settings),
    setProbeReply: (reply) => { probeReply = reply; },
    setCaptureSources: (lookup) => { captureSources = lookup; },
    makeWebCap: (options) => new WebCap(options),
    webSourceFor: () => new Promise((resolve) => webDisplayRequest({}, resolve)),
    sourceFor: (frame) => new Promise((resolve) => displayRequest({ frame }, resolve)) };
}

async function ipadFixture(A) {
  const other = await pairPhone(A, { name: 'Android' });
  await helloPhone(other.client, other);
  const ipad = await pairPhone(A, { name: 'iPad', os: P.OS.IOS });
  ipad.client.close();
  const connect = async () => {
    const result = await hello(A.port, { ...ipad, name: 'iPad', os: P.OS.IOS });
    assert.strictEqual(result.reply.t, T.WELCOME);
    return result.client;
  };
  return { other, ipad, connect };
}

const accept = (client, inputEpoch = true) => client.send({ t: T.SCREEN_POLICY, accept: true, width: 2732, height: 2048,
  ...(inputEpoch ? { inputEpoch: true } : {}) });
const start = (client) => client.send({ t: T.SCREEN_CTL, share: true, mode: 'mirror' });

test('Share here starts only the selected recipient with default sharing off and expires on reconnect', async () => {
  const A = await node('A');
  try {
    const { set, settings, started } = receiveFixture(A, { realDisplays: true });
    settings.sharing.remote = false;
    const { other, ipad, connect } = await ipadFixture(A);
    const viewer = await connect();
    assert.strictEqual(A.hub.select(ipad.id), true);
    accept(viewer);
    accept(other.client);
    const target = set.byId.get(ipad.id);
    const galaxy = set.byId.get(other.id);
    await waitFor(() => target.viewer === true && galaxy.viewer === true, 'both viewers are ready');

    const source = { mode: 'mirror', displayId: '1' };
    assert.strictEqual(set.setTarget(ipad.id, source, { start: true }).ok, true);
    await waitFor(() => started.length === 1 && target.viewedDisplay()?.id === 1, 'the iPad receives the Mac display');
    assert.deepStrictEqual(started.map(([id]) => id), [ipad.id]);
    assert.deepStrictEqual(set.view.targets.filter((t) => t.sharing).map((t) => t.id), [ipad.id]);
    assert.strictEqual(galaxy.active, null);
    assert.strictEqual(settings.sharing.on, false, 'Share here does not arm the default fan-out');
    assert.strictEqual(target.screenView(false).on, true, 'the selected iPad is told about its own share');

    viewer.close();
    await waitFor(() => !target.peer.current && !target.active, 'the original recipient retires');
    assert.strictEqual(set.setTarget(ipad.id, source, { start: true }).error, 'device');
    const replacement = await connect();
    accept(replacement);
    await waitFor(() => target.viewer === true, 'replacement viewer is ready');
    assert.strictEqual(target.hostSharing, false, 'authorization belongs to the original socket');
    assert.strictEqual(target.active, null);
  } finally { close(A); }
});

test('picker catalogs two physical displays and all slots and only reassigns the requesting capture', async () => {
  const A = await node('A');
  try {
    const { set, displays, settings, nativeDisplays, makeDisplay, started, stopped } = receiveFixture(A, { realDisplays: true });
    nativeDisplays.set(-1, makeDisplay(2, 1920, 1080, -1920, 0));
    settings.sharing = { on: true, remote: true, displayId: 1 };
    settings.virtuals = [{ slot: 1, name: 'Configured', width: 1920, height: 1080 }];
    await displays.applyVirtual();
    const { other, ipad, connect } = await ipadFixture(A);
    const requester = await connect();
    for (const client of [requester, other.client]) client.send({ t: T.SCREEN_POLICY, accept: true, inputEpoch: true, displayPicker: true });
    const one = set.byId.get(ipad.id), two = set.byId.get(other.id);
    await waitFor(() => one.viewedDisplay()?.id === 1 && two.viewedDisplay()?.id === 1, 'both viewers have a picture');
    const row = (id, desktop) => ({ uuid: String(id), cgId: id, current: desktop, spaces: [desktop] });
    const slot1 = displays.extraDisplay(1).id;
    const look = { ax: true, composed: true, displays: [row(1, '11'), row(2, '22'), row(slot1, '111')] };
    const offer = set.viewerOffer(one);
    const catalog = Spaces.desktopCatalog(look, one.viewedDisplay(), offer.named, offer);
    assert.strictEqual(catalog.viewing, '1');
    assert.deepStrictEqual(catalog.displays.map(({ id, slot, spaces, selectable }) => [id, slot, spaces, selectable]), [
      ['1', undefined, ['11'], true], ['2', undefined, ['22'], true], [String(slot1), 1, ['111'], true],
      ['slot:2', 2, [], true], ['slot:3', 3, [], true], ['slot:4', 4, [], true],
    ]);

    // Pin the other viewer's capture to a started virtual display, then hold its
    // exact sender and target fixed through both a physical pick and slot creation.
    const d = displays.extraDisplay(1);
    assert.ok(set.setTarget(other.id, { mode: 'mirror', displaySlot: 1, displayId: d.id, displayInstance: d.extraInstance }).ok);
    await waitFor(() => two.viewedDisplay()?.id === slot1, 'second viewer is on slot one');
    const secondCapture = two.active;
    const secondChoice = two.choice;
    const secondSender = two.win;
    const secondStarts = started.filter(([id]) => id === other.id);
    const secondStops = stopped.filter((id) => id === other.id).length;
    for (const [request, target, id] of [[1, { displayId: '2' }, 2], [2, { displaySlot: 2 }, 102]]) {
      requester.send({ t: T.SCREEN_PICK, request, ...target });
      const result = await requester.until((m) => m.t === T.SCREEN_PICK_RESULT && m.request === request);
      assert.strictEqual(result.ok, true);
      await waitFor(() => one.viewedDisplay()?.id === id, 'requester has the chosen picture');
      assert.deepStrictEqual(started.filter(([viewer]) => viewer === ipad.id).at(-1).slice(2), [`screen:${id}:0`]);
      assert.strictEqual(two.active, secondCapture);
      assert.strictEqual(two.choice, secondChoice);
      assert.strictEqual(two.win, secondSender);
      assert.deepStrictEqual(started.filter(([viewer]) => viewer === other.id), secondStarts);
      assert.strictEqual(stopped.filter((viewer) => viewer === other.id).length, secondStops);
      assert.strictEqual(settings.sharing.displayId, 1);
    }
    for (let id = 3; id <= 10; id++) nativeDisplays.set(-id, makeDisplay(id, 1920, 1080, -1920 * id, 0));
    const all = set.viewerOffer(one);
    const many = Spaces.desktopCatalog(look, one.viewedDisplay(), all.named, all);
    assert.strictEqual(many.displays.filter((row) => row.slot).length, 4);
    assert.ok(many.displays.some((row) => row.id === '10' && row.selectable));
    requester.send({ t: T.SCREEN_PICK, request: 3, displayId: '10' });
    assert.strictEqual((await requester.until((m) => m.t === T.SCREEN_PICK_RESULT && m.request === 3)).ok, true);
    await waitFor(() => one.viewedDisplay()?.id === 10, 'the late physical row is assignable');
  } finally { close(A); }
});

function meshWebPicker(displays, settings, overrides = {}) {
  const main = readFileSync(require.resolve('../main.js'), 'utf8');
  const adapter = main.slice(main.indexOf('    screenPicker: {'), main.indexOf('    input: (bus, target)'));
  const svc = { displays, input: { enabled: () => true } };
  return { ...runInNewContext(`({ ${adapter} }).screenPicker`, { svc, settings, save() {} }), ...overrides };
}

test('native and Web Extend and Mirror keep a second Default capture on the same display', async () => {
  const A = await node('A');
  try {
    const { set, displays, settings, started, stopped, sourceFor, makeWebCap, webSourceFor, injected, helper } = receiveFixture(A, { realDisplays: true });
    settings.sharing.on = true;
    settings.web = {};
    const { other, ipad, connect } = await ipadFixture(A);
    const client = await connect();
    const requester = set.byId.get(ipad.id);
    const unchanged = set.byId.get(other.id);
    for (const c of [other.client, client]) c.send({ t: T.SCREEN_POLICY, accept: true, displayPicker: true });
    await waitFor(() => requester.viewedDisplay()?.id === 1 && unchanged.viewedDisplay()?.id === 1, 'both Default streams are live');
    const fixed = { active: unchanged.active, win: unchanged.win, starts: started.slice(), stops: stopped.slice() };
    const verify = async () => {
      await displays.applying;
      displays.emit('change');
      assert.strictEqual(unchanged.choice, null);
      assert.strictEqual(unchanged._target()?.id, 1);
      assert.strictEqual(unchanged.active, fixed.active);
      assert.strictEqual(unchanged.win, fixed.win);
      assert.strictEqual((await sourceFor(fixed.win.webContents)).video.display_id, '1');
      assert.deepStrictEqual(started.filter(([id]) => id === other.id), fixed.starts.filter(([id]) => id === other.id));
      assert.deepStrictEqual(stopped.filter((id) => id === other.id), fixed.stops.filter((id) => id === other.id));
    };
    let req = 0;
    const pick = async (mode) => {
      client.send({ t: T.SCREEN_PICK, request: ++req, mode });
      assert.strictEqual((await client.until((m) => m.t === T.SCREEN_PICK_RESULT && m.request === req)).ok, true);
    };
    await pick('extend');
    await waitFor(() => requester.viewedDisplay()?.id === 100, 'the native requester gets Extend');
    await verify();
    await pick('mirror');
    await waitFor(() => requester.viewedDisplay()?.id === 1, 'the native requester returns to Mirror');
    await verify();

    const dev = { id: 'web', name: 'Web' };
    const ws = { dev: dev.id, readyState: 1, send() {} };
    const capture = { start(options) { this.id = options.displayBinding.target().id; }, stop() {} };
    const web = Object.assign(Object.create(WebHub.prototype), new EventEmitter(), {
      capture, screenPicker: meshWebPicker(displays, settings), allow: () => ({ screen: true, extend: true }),
      inBus: new EventEmitter(), devices: [dev],
    });
    web._screenStart(dev, {}, ws);
    for (const [index, mode, id] of [[1, 'extend', 100], [2, 'mirror', 1]]) {
      await web._screenPick(dev, { request: index, mode }, ws);
      assert.strictEqual(capture.id, id);
      await verify();
    }
    web._screenStop();

    settings.virtuals = [{ slot: 1, width: 1920, height: 1080 }];
    await displays.applyVirtual();
    const extra = displays.extraDisplay(1);
    web.allow = () => ({ screen: true, extend: true, control: true, display: String(extra.id) });
    const webCap = makeWebCap({ unnamedSourceFence: web.screenPicker.unnamedSourceFence, worklet: '' });
    web.capture = {
      start(options) { webCap.active = { session: 5, displayBinding: options.displayBinding }; web.screen.status = 'live'; },
      stop() { webCap.active = null; },
      get active() { return webCap.active; },
      viewTarget: () => webCap.viewTarget(),
    };
    web._screenStart(dev, {}, ws);
    assert.strictEqual((await webSourceFor()).video.display_id, String(extra.id));
    const viewed = web._screenView();
    const offer = web.screenPicker.offer(web.allow(dev));
    assert.strictEqual(Spaces.desktopCatalog(null, viewed, offer.named, offer).viewing, String(extra.id));
    const wire = readFileSync(require.resolve('../../../shared/web/webwire.js'), 'utf8');
    const control = wire.slice(wire.indexOf('  if (o.input) o.input('), wire.indexOf('  let remote = null;'));
    const main = readFileSync(require.resolve('../main.js'), 'utf8');
    const createInput = main.slice(main.indexOf('    input: (bus, target)'), main.indexOf('    remote: (bus, getSettings)'));
    const input = runInNewContext(`({ ${createInput} }).input`, { Input, svc: { helper }, settings: { web: {}, keys: {} }, apple: () => false });
    runInNewContext(control, { o: { input, screenPicker: web.screenPicker }, hub: web, capture: webCap });
    // The live screen stores its session and carries no reply socket. A move with no session
    // does not inject. The device message goes through the web hub, which passes that session.
    assert.strictEqual(web.inBus.current && web.inBus.current.id, dev.id);
    const before = injected.length;
    web.inBus.emit('t:in.mm', { t: 'in.mm', x: 0.1, y: 0.2 });
    assert.strictEqual(injected.length, before, 'a web move with no session does not inject');
    web._message(ws, { t: 'in.mm', x: 0.3, y: 0.4 });
    assert.deepStrictEqual(injected.at(-1).virtualDisplay, { slot: 1, id: extra.id, instance: extra.extraInstance });
    assert.strictEqual(injected.at(-1).webScreen, true);
    assert.strictEqual(injected.at(-1).meshScreen, undefined);
    settings.virtuals = [];
    await displays.applyVirtual();
    const inputCount = injected.length;
    web._message(ws, { t: 'in.mm', x: 0.5, y: 0.6 });
    assert.strictEqual(injected.length, inputCount);
    assert.strictEqual(web._screenView(), null);
    web._screenStop();

    settings.virtual.enabled = true;
    await displays.applyVirtual();
    assert.strictEqual(displays.target()?.id, 100, 'host Extend still defines Default');
    settings.virtual.enabled = false;
    await displays.hold('apps-open', true);
    assert.strictEqual(displays.target()?.id, 100, 'apps-open still takes priority');
    await displays.hold('apps-open', false);
  } finally { close(A); }
});

test('headless Mirror retains the verified fallback and follows a returning monitor', async () => {
  const A = await node('A');
  try {
    const { set, displays, settings, nativeDisplays, makeDisplay, screen } = receiveFixture(A, { realDisplays: true, headless: true });
    settings.sharing.on = true;
    const paired = await pairPhone(A, { name: 'Picker' });
    await helloPhone(paired.client, paired);
    const { id, client } = paired;
    client.send({ t: T.SCREEN_POLICY, accept: true, displayPicker: true });
    const viewer = set.byId.get(id);
    await waitFor(() => viewer.viewedDisplay()?.id === 100, 'headless fallback is live');
    await displays.hold('another-extend', true, true);
    for (const [request, mode] of [[1, 'extend'], [2, 'mirror']]) {
      const offer = set.viewerOffer(viewer);
      assert.strictEqual(offer.named.length, 0);
      assert.ok(set.viewerModes(viewer, offer).includes(mode));
      client.send({ t: T.SCREEN_PICK, request, mode });
      assert.strictEqual((await client.until((m) => m.t === T.SCREEN_PICK_RESULT && m.request === request)).ok, true);
    }
    await waitFor(() => viewer.viewedDisplay()?.id === 100, 'Mirror keeps the verified fallback');
    assert.ok(!displays.holds.has(viewer));
    assert.ok(displays.holds.has('another-extend'));
    assert.strictEqual(viewer.screenView(false).mode, 'mirror');
    const monitor = makeDisplay(2, 1920, 1080, 0, 0);
    nativeDisplays.set(-1, monitor);
    screen.emit('display-added', {}, monitor);
    await waitFor(() => viewer.viewedDisplay()?.id === 2, 'Mirror follows the returning physical display');
    assert.strictEqual(displays.virtualTarget()?.id, 100, 'the other owner still holds Extend');
    await displays.hold('another-extend', false);
  } finally { close(A); }
});

test('a delayed slot pick cannot replace a newer assignment or survive Stop', async () => {
  const A = await node('A');
  try {
    let release, starting;
    const { set, displays, nativeDisplays, makeDisplay, started } = receiveFixture(A, { realDisplays: true,
      beforeSlotStart: () => { starting = true; return new Promise((resolve) => { release = resolve; }); } });
    nativeDisplays.set(-1, makeDisplay(2, 1920, 1080, -1920, 0));
    const { ipad, connect } = await ipadFixture(A);
    const p = { id: ipad.id, client: await connect() };
    p.client.send({ t: T.SCREEN_POLICY, accept: true, displayPicker: true });
    start(p.client);
    const viewer = set.byId.get(p.id);
    await waitFor(() => viewer.viewedDisplay()?.id === 1, 'viewer receives the initial picture');
    for (const [request, slot, supersede] of [[1, 3, () => set.setTarget(p.id, { mode: 'mirror', displayId: 2 })],
      [2, 4, () => viewer.stop('off')]]) {
      starting = false;
      p.client.send({ t: T.SCREEN_PICK, request, displaySlot: slot });
      await waitFor(() => starting, 'slot creation is pending');
      const pending = viewer.pendingDisplayPick;
      assert.strictEqual(displays.extraHolds.get(pending), slot);
      supersede();
      assert.strictEqual(viewer.pendingDisplayPick, null);
      assert.ok(!displays.extraHolds.has(pending), 'the hold was released before the helper answered');
      release();
      const result = await p.client.until((m) => m.t === T.SCREEN_PICK_RESULT && m.request === request);
      assert.deepStrictEqual([result.ok, result.error], [false, 'stale']);
      assert.deepStrictEqual(viewer.choice, { mode: 'mirror', displayId: 2 });
      assert.ok(!started.some(([, , source]) => source === 'screen:' + (100 + slot) + ':0'));
    }
    assert.strictEqual(viewer.active, null);
  } finally { close(A); }
});

test('a non-selected iPad can receive its own screen again after reconnect', async () => {
  const A = await node('A');
  try {
    const { set, displays, settings, started } = receiveFixture(A, { realDisplays: true });
    const { other, ipad, connect } = await ipadFixture(A);

    const first = await connect();
    const st = set.byId.get(ipad.id);
    assert.strictEqual(A.hub.selectedId, other.id);
    first.send({ t: T.SCREEN_POLICY, accept: true, inputEpoch: true, displayPicker: true });
    await waitFor(() => st.viewer === true, 'iPad policy reached its own Stream');
    assert.strictEqual(started.length, 0, 'policy alone cannot start sharing that is off');
    start(first);
    await waitFor(() => started.length === 1, 'the unselected iPad’s own capture', 800);
    assert.deepStrictEqual(started.map(([id]) => id), [ipad.id]);
    assert.strictEqual(st.screenView(false).on, true);
    first.send({ t: T.SCREEN_PICK, request: 1, displaySlot: 1 });
    assert.strictEqual((await first.until((m) => m.t === T.SCREEN_PICK_RESULT)).ok, true);
    await waitFor(() => st.viewedDisplay()?.extra === 1, 'the scoped picker supports an added slot');
    const retiredSocket = st.peer.current.conn;

    assert.strictEqual(A.hub.select(ipad.id), true);
    first.close();
    await waitFor(() => !st.active && !st.peer.current, 'iPad sender retired');
    await displays.applying;
    assert.strictEqual(displays.extraDisplay(1), null);
    assert.strictEqual(st.choice, null);
    assert.strictEqual(set.table[ipad.id], undefined);
    assert.strictEqual(A.hub.selectedId, other.id);
    const next = await connect();
    assert.strictEqual(set.byId.get(ipad.id), st);
    assert.strictEqual(st.viewer, null, 'the scoped client event reset viewer policy');
    assert.strictEqual(started.length, 2);
    await next.until((m) => m.t === T.SCREEN_STATE && !m.on && m.remote);
    st.peer.route.deliver({ t: T.SCREEN_POLICY, accept: true }, retiredSocket);
    assert.strictEqual(st.viewer, null, 'retired socket cannot accept for the replacement');
    accept(next);
    start(next);
    await waitFor(() => started.length === 3, 'fresh policy and Start restarted the iPad’s sender');
    assert.ok(started[2][1] > started[1][1]);
    assert.strictEqual(st._target()?.id, 1);
    await next.until((m) => m.t === T.STREAM_INFO);
    assert.strictEqual(next.count(T.STREAM_INFO), 1);
    st.peer.route.deliver({ t: T.SCREEN_CTL, share: false, close: true }, retiredSocket);
    assert.ok(st.active, 'retired socket cannot stop the replacement');
    next.send({ t: T.SCREEN_CTL, share: false, close: true });
    await waitFor(() => !st.active, 'iPad Stop retired its own sender');
    const acceptedAgain = new Promise((resolve) => st.peer.once(`t:${T.SCREEN_POLICY}`, resolve));
    accept(next);
    await acceptedAgain;
    await next.until((m) => m.t === T.STREAM_STOP);
    assert.strictEqual(started.length, 3, 'repeated acceptance does not undo Stop');
    assert.strictEqual(settings.sharing.on, false);
    assert.strictEqual(A.hub.selectedId, other.id);
    assert.strictEqual(other.client.count(T.STREAM_INFO), 0);

    // Stopping the iPad's separate share must not veto a later Mac Share Screen action.
    settings.sharing.on = true;
    await set.restart('sharing on');
    assert.ok(st.active, 'the Mac can start global sharing after the iPad stops a scoped share');

    // A Stop during an active global share applies until that share ends.
    const stopped = next.until((m) => m.t === T.STREAM_STOP);
    next.send({ t: T.SCREEN_CTL, share: false });
    await stopped;
    await waitFor(() => !st.active, 'iPad can stop receiving the current global share');
    await set.restart('bitrate changed');
    assert.strictEqual(st.active, null, 'a restart of the same global share must respect the iPad Stop');
    settings.sharing.on = false;
    set.stop('off');
    settings.sharing.on = true;
    await set.restart('sharing on');
    assert.ok(st.active, 'the next Mac share is independent of the previous stop');
  } finally {
    close(A);
  }
});

function wireMeshScreenControl(hub, { set, settings, actions }) {
  const main = readFileSync(require.resolve('../main.js'), 'utf8');
  const control = main.slice(main.indexOf('function displayPick(m)'), main.indexOf('function handleSendLink'));
  const route = main.slice(main.indexOf('  hub.bus.on(P.T.SCREEN_CTL'), main.indexOf('  // Two-way switches shared with the other computer'));
  runInNewContext(`let sharingBy; ${control}
${route}`, {
    P, hub, svc: { stream: set }, settings, actions, displayMode: () => 'mirror', staleSocket,
  });
}

for (const selected of [true, false]) {
  test(`a ${selected ? 'selected' : 'non-selected'} iPad can Start after a viewer-picked slot retires on global Share off`, async () => {
    const A = await node('A');
    try {
      const fixture = receiveFixture(A, { realDisplays: true });
      const { set, settings, displays, actions } = fixture;
      wireMeshScreenControl(A.hub, fixture);
      settings.sharing.on = true;
      settings.virtuals = [{ slot: 1, width: 1280, height: 720 }];
      await displays.applyVirtual();

      const other = selected ? null : await pairPhone(A, { name: 'Android' });
      if (other) await helloPhone(other.client, other);
      const { id, client } = await attachIpad(A, 1);
      const st = set.byId.get(id);
      if (selected) assert.strictEqual(A.hub.select(id), true);
      assert.strictEqual(A.hub.selectedId, selected ? id : other.id);
      client.send({ t: T.SCREEN_POLICY, accept: true, displayPicker: true });
      await waitFor(() => st.viewedDisplay()?.id === 1, 'the iPad receives the global share');

      client.send({ t: T.SCREEN_PICK, request: 1, displaySlot: 1 });
      assert.strictEqual((await client.until((m) => m.t === T.SCREEN_PICK_RESULT)).ok, true);
      await waitFor(() => st.viewedDisplay()?.extra === 1, 'the iPad receives its chosen slot');
      assert.strictEqual(st.extraPickHold, null, 'global sharing owns the slot');
      assert.strictEqual(st.scopeReason, selected ? 'extra' : 'unselected');
      const oldSession = st.active.session;

      actions.setSharing(false);
      await displays.applying;
      assert.strictEqual(displays.extraDisplay(1), null);
      assert.strictEqual(st.choice, null);
      assert.strictEqual(st.viewerPicked, false);
      assert.strictEqual(set.table[id], undefined);
      assert.strictEqual(st.scopeReason, selected ? null : 'unselected');
      assert.strictEqual(st.screenView(false).remote, true);

      start(client);
      await waitFor(() => st.viewedDisplay()?.id === 1, 'a fresh remote Start receives the physical display');
      assert.ok(st.active.session > oldSession);
      assert.strictEqual(settings.sharing.on, selected, 'only the selected iPad restarts global sharing');
      assert.strictEqual(st.scopedShare, !selected);
    } finally { close(A); }
  });
}

test('a selected iPad returns from an added slot to Mirror or a physical display and regains global Close', async () => {
  const A = await node('A');
  try {
    const fixture = receiveFixture(A, { realDisplays: true });
    const { set, settings, displays, actions, nativeDisplays, makeDisplay } = fixture;
    wireMeshScreenControl(A.hub, fixture);
    nativeDisplays.set(-1, makeDisplay(2, 1920, 1080, -1920, 0));
    settings.virtuals = [{ slot: 1, width: 1280, height: 720 }];
    const { id, client } = await attachIpad(A, 1);
    const st = set.byId.get(id);
    assert.strictEqual(A.hub.select(id), true);
    client.send({ t: T.SCREEN_POLICY, accept: true, displayPicker: true });
    await waitFor(() => st.viewer === true, 'the iPad accepts the screen');

    let request = 0;
    for (const [choice, displayId] of [[{ mode: 'mirror' }, 1], [{ displayId: '2' }, 2]]) {
      actions.setSharing(true);
      await waitFor(() => st.viewedDisplay() && displays.extraDisplay(1), 'the global share and added slot are ready');
      client.send({ t: T.SCREEN_PICK, request: ++request, displaySlot: 1 });
      assert.strictEqual((await client.until((m) => m.t === T.SCREEN_PICK_RESULT && m.request === request)).ok, true);
      await waitFor(() => st.viewedDisplay()?.extra === 1, 'the selected iPad receives the added slot');
      assert.strictEqual(st.scopeReason, 'extra');

      client.send({ t: T.SCREEN_PICK, request: ++request, ...choice });
      assert.strictEqual((await client.until((m) => m.t === T.SCREEN_PICK_RESULT && m.request === request)).ok, true);
      await waitFor(() => st.viewedDisplay()?.id === displayId, 'the selected iPad receives the non-extra display');
      assert.strictEqual(st.scopedScreen, false);

      client.send({ t: T.SCREEN_CTL, share: false, close: true });
      await waitFor(() => !settings.sharing.on && !st.active, 'the selected iPad closes the global share');
      await displays.applying;
    }
  } finally { close(A); }
});

test('remote revocation and a Mac target set to off deny the iPad’s scoped requests', async () => {
  const A = await node('A');
  try {
    const { set, settings, started } = receiveFixture(A);
    const { ipad, connect } = await ipadFixture(A);
    const client = await connect();
    const st = set.byId.get(ipad.id);
    const request = async () => {
      const delivered = new Promise((resolve) => st.peer.once(`t:${T.SCREEN_CTL}`, resolve));
      start(client);
      await delivered;
    };
    await request();
    assert.strictEqual(st.active, null, 'Start requires live viewer acceptance');
    accept(client);
    await request();
    await waitFor(() => started.length === 1, 'iPad capture before revoke');

    settings.sharing.remote = false;
    set.syncScopedScreens();
    assert.strictEqual(st.active, null, 'remote-start revocation retires the sender');
    await client.until((m) => m.t === T.STREAM_STOP);
    await request();
    assert.strictEqual(st.active, null, 'remote-start revocation stops and denies the request');

    settings.sharing.remote = true;
    assert.strictEqual(set.setTarget(ipad.id, { mode: 'none' }).ok, true);
    await request();
    assert.strictEqual(st.active, null, 'Mac’s per-device Off overrides remote start');
    assert.strictEqual(started.length, 1);
  } finally {
    close(A);
  }
});

test('embedded iOS uses only the active Mesh viewer grant and releases it on withdrawal', async () => {
  const A = await node('A');
  const media = new (require('../../embedded-media.js').EmbeddedMedia)(A.server);
  try {
    const { set, settings, injected, helper } = receiveFixture(A);
    helper.request = async () => ({ text: true, secure: false });
    const { ipad, connect } = await ipadFixture(A);
    const client = await connect();
    const st = set.byId.get(ipad.id);
    const ctx = A.server.clients.get(ipad.id);
    Object.assign(ctx, { embeddedPeer: 'fixture', embeddedScreenOnly: true, embeddedScreenInput: true,
      canShareMacRoute: () => true });
    await media.start(ctx);
    settings.sharing.on = true;
    accept(client);
    await waitFor(() => st.view.status === 'live', 'synthetic picture');
    assert.strictEqual(st.inputGrant, null, 'a picture without its relay offer grants nothing');
    assert.ok(A.server.send(ctx, { t: T.RTC_OFFER, session: st.session }));
    set.syncScopedScreens();
    const grant = await client.until(m => m.t === T.STREAM_INPUT && m.on && m.session === st.session);
    const press = { t: T.IN_DOWN, session: grant.session, inputEpoch: grant.inputEpoch, x: 0.4, y: 0.5 };
    client.send({ t: T.IN_TEXT, text: 'ж', session: grant.session, inputEpoch: grant.inputEpoch });
    client.send({ ...press, inputEpoch: grant.inputEpoch + 1 });
    client.send(press);
    await waitFor(() => injected.length > 0, 'granted press');
    assert.deepStrictEqual(injected.map(e => e.op), ['input']);
    assert.strictEqual(injected[0].ev.t, T.IN_DOWN, 'text with no keyboard owner is dropped');
    client.send({ ...press, t: T.IN_UP, focus: 8, focusMiss: true });
    const hint = await client.until(m => m.t === 'screen.textFocus');
    assert.deepStrictEqual(hint, { t: 'screen.textFocus', session: grant.session, inputEpoch: grant.inputEpoch, focus: 8, secure: false });
    client.send({ t: T.IN_KEY_DOWN, code: 'KeyA', session: grant.session, inputEpoch: grant.inputEpoch });
    await waitFor(() => injected.at(-1)?.ev?.t === T.IN_KEY_DOWN, 'key belongs to the same viewer');
    client.send({ t: T.IN_TEXT, text: 'Привет 中文 é', session: grant.session, inputEpoch: grant.inputEpoch });
    await waitFor(() => injected.at(-1)?.ev?.t === T.IN_TEXT, 'text belongs to the same viewer');
    assert.deepStrictEqual(injected.at(-1).ev, { t: T.IN_TEXT, text: 'Привет 中文 é' });
    const still = set.desktopSwitchGate({ id: ipad.id, source: ctx, ws: ctx.ws });
    assert.ok(still());
    client.send({ t: T.SCREEN_POLICY, accept: false });
    await waitFor(() => st.viewer === false, 'viewer withdrawn');
    assert.strictEqual(injected.at(-1).op, 'releaseAll');
    assert.strictEqual(st.inputGrant, null);
    assert.ok(!still());
  } finally {
    media.closeAll();
    close(A);
  }
});

test('selected and unselected iPad control their streamed display and hand off with Galaxy', async () => {
  const A = await node('A');
  try {
    const { set, settings, injected, target, left, extended } = receiveFixture(A);
    const { other, ipad, connect } = await ipadFixture(A);
    const client = await connect();
    const st = set.byId.get(ipad.id);
    const galaxy = set.byId.get(other.id);
    settings.sharing.on = true;
    set.setTarget(ipad.id, { mode: 'mirror', displayId: left.id });
    assert.strictEqual(A.hub.selectedId, other.id);
    accept(other.client);
    accept(client);
    await waitFor(() => st.view.status === 'live' && galaxy.view.status === 'live', 'both viewers live');
    const state = await client.until((m) => m.t === T.SCREEN_STATE && m.on && m.input);
    const grant = await client.until((m) => m.t === T.STREAM_INPUT && m.on && m.session === st.session);
    assert.strictEqual(state.mode, 'mirror');
    const send = (c, t, fields = {}) => c.send({ t, x: 0.5, y: 0.25, ...fields });
    const ios = (t, fields = {}) => send(client, t, { session: grant.session, inputEpoch: grant.inputEpoch, ...fields });

    send(other.client, T.IN_DOWN);
    await waitFor(() => injected.length === 1, 'selected Galaxy input');
    assert.deepStrictEqual(injected[0].bounds, target.bounds);
    const attempted = new Promise(resolve => st.peer.once(`t:${T.IN_DOWN}`, resolve));
    ios(T.IN_DOWN);
    await attempted;
    assert.strictEqual(injected.length, 1, 'an iPad touch does not bisect a Galaxy drag');
    send(other.client, T.IN_UP);
    await waitFor(() => injected.length === 2, 'Galaxy release');
    const untagged = new Promise(resolve => st.peer.once(`t:${T.IN_DOWN}`, resolve));
    send(client, T.IN_DOWN);
    await untagged;
    assert.strictEqual(injected.length, 2, 'an iPad that advertised epochs cannot fall back to untagged input');
    ios(T.IN_MOVE, { engaged: true });
    await waitFor(() => injected.at(-1)?.ev?.t === T.IN_MOVE, 'unselected iPad touchpad claims ownership');
    assert.deepStrictEqual(injected.at(-1).bounds, left.bounds);
    ios(T.IN_DOWN);
    await waitFor(() => injected.at(-1)?.ev?.t === T.IN_DOWN, 'unselected iPad input');
    assert.deepStrictEqual(injected.at(-1).bounds, left.bounds);
    assert.strictEqual(injected.at(-1).meshScreen, grant.inputEpoch, 'the helper gets the numeric input epoch');
    ios(T.IN_UP);
    ios(T.IN_KEY_DOWN, { code: 'KeyA' });
    ios(T.IN_KEY_UP, { code: 'KeyA' });
    await waitFor(() => injected.at(-1)?.ev?.t === T.IN_KEY_UP, 'iPad keyboard follows its touch');
    ios(T.IN_WHEEL, { dx: 4, dy: 8 });
    await waitFor(() => injected.at(-1)?.ev?.t === T.IN_WHEEL, 'iPad scroll');
    assert.deepStrictEqual(injected.at(-1).ev, { t: T.IN_WHEEL, x: 0.5, y: 0.25, dx: 4, dy: 8 });
    ios(T.IN_MOVE, { pen: { p: 0.3, c: true }, pts: [[0.4, 0.2, 0.2, 0, 0]] });
    await waitFor(() => injected.at(-1)?.ev?.pen?.p === 0.3, 'Pencil sample arrived');
    assert.deepStrictEqual(injected.slice(-2).map((e) => [e.ev.x, e.ev.pen.p, e.bounds.x]),
      [[0.4, 0.2, left.bounds.x], [0.5, 0.3, left.bounds.x]]);

    assert.strictEqual(A.hub.select(ipad.id), true);
    ios(T.IN_DOWN);
    await waitFor(() => injected.at(-1)?.ev?.t === T.IN_DOWN, 'selected iPad still drives its display');
    assert.deepStrictEqual(injected.at(-1).bounds, left.bounds);
    ios(T.IN_UP);
    await waitFor(() => injected.at(-1)?.ev?.t === T.IN_UP, 'selected iPad release');
    assert.strictEqual(A.hub.select(other.id), true);
    send(other.client, T.IN_DOWN);
    await waitFor(() => injected.at(-1)?.ev?.t === T.IN_DOWN, 'Galaxy can retake');
    assert.deepStrictEqual(injected.at(-1).bounds, target.bounds);

    client.close();
    await waitFor(() => !st.peer.current, 'retired scoped iPad link');
    A.hub.wantSelect(ipad.id);
    const selected = await connect();
    assert.strictEqual(A.hub.selectedId, ipad.id);
    assert.strictEqual(st.scopedScreen, false, 'the fresh selected iPad still uses selected screen controls');
    assert.strictEqual(set.setTarget(ipad.id, { mode: 'virtual' }).ok, true);
    accept(selected);
    const extend = await selected.until((m) => m.t === T.STREAM_INPUT && m.on && m.session === st.session);
    send(selected, T.IN_DOWN, { session: extend.session, inputEpoch: extend.inputEpoch });
    await waitFor(() => injected.at(-1)?.ev?.t === T.IN_DOWN, 'fresh selected iPad controls Extend');
    assert.deepStrictEqual(injected.at(-1).bounds, extended.bounds);
  } finally {
    close(A);
  }
});

// After a tap, the Mac checks whether a text field is focused and tells that viewer (input.js textFocus):
// any Android viewer, and an iPhone only for the tap it numbered (`focus`). Only accepted, injected input
// asks; the answer goes to the tapping viewer alone and is dropped once its grant is gone.
test('an iPhone tap it numbered gets the text-field hint; iPad, view-only and stale taps do not', async () => {
  const A = await node('A');
  try {
    const { set, settings, injected, left, helper } = receiveFixture(A);
    const asks = [];
    const askedWith = [];
    const request = helper.request;
    helper.request = (command, args) => (command === 'textFocus'
      ? (askedWith.push(args), new Promise((resolve) => asks.push(resolve))) : request.call(helper, command, args));
    const { other, ipad, connect } = await ipadFixture(A);
    const client = await connect();
    const st = set.byId.get(ipad.id);
    const galaxy = set.byId.get(other.id);
    settings.sharing.on = true;
    set.setTarget(ipad.id, { mode: 'mirror', displayId: left.id });
    accept(other.client);
    accept(client);
    await waitFor(() => st.view.status === 'live' && galaxy.view.status === 'live', 'both viewers live');
    const grant = await client.until((m) => m.t === T.STREAM_INPUT && m.on && m.session === st.session);
    const scoped = () => ({ session: grant.session, inputEpoch: grant.inputEpoch });
    const tap = (c, fields = {}, up = {}) => {
      c.send({ t: T.IN_DOWN, x: 0.5, y: 0.25, ...fields });
      c.send({ t: T.IN_UP, x: 0.5, y: 0.25, ...fields, ...up });
    };
    const hints = (c) => c.inbox.filter((m) => m.t === 'screen.textFocus');
    const settle = () => new Promise((resolve) => setTimeout(resolve, 400));

    tap(client, scoped(), { focus: 5 });
    await waitFor(() => asks.length === 1, 'the Mac checks the field after the numbered iPhone tap');
    asks.shift()({ editable: true, secure: false });
    assert.deepStrictEqual(await client.until((m) => m.t === 'screen.textFocus'),
      { t: 'screen.textFocus', secure: false, focus: 5 });
    assert.deepStrictEqual(hints(other.client), [], 'the other viewer hears nothing of it');
    assert.deepStrictEqual(askedWith.at(-1), {}, 'a tap that does not ask to hear a miss: no point');

    // An iPhone that asks to hear a miss: the helper gets the tap's point on the grant's display, and a tap
    // outside any field is answered as one.
    tap(client, scoped(), { focus: 7, focusMiss: true });
    await waitFor(() => asks.length === 1, 'the Mac checks where that tap landed');
    const release = injected.at(-1);
    assert.ok(release.ev.t === T.IN_UP && Number.isSafeInteger(release.ev.probe), 'the injected release is numbered');
    assert.deepStrictEqual(askedWith.at(-1), { x: 0.5, y: 0.25, bounds: release.bounds, probe: release.ev.probe });
    asks.shift()({ editable: true, secure: false, text: false });
    assert.deepStrictEqual(await client.until((m) => m.t === 'screen.textFocus' && m.focus === 7),
      { t: 'screen.textFocus', editable: false, secure: false, focus: 7 });

    const origin = left.bounds.x;
    // A hub change refreshes the grant from the live origin. Hold that refresh so this checks the
    // release's own mapping, then put the grant back before the taps below.
    const refreshGrant = set.syncScopedScreens.bind(set);
    set.syncScopedScreens = () => {};
    const injectedBefore = injected.length;
    tap(client, scoped(), { focus: 11, focusMiss: true });
    await waitFor(() => {
      if (!(injected.length > injectedBefore && injected.at(-1)?.ev?.t === T.IN_UP)) return false;
      left.bounds = { ...left.bounds, x: origin + 40 };
      return true;
    }, 'the release is injected, then the origin moves before the lookup');
    await settle();
    assert.strictEqual(asks.length, 0, 'same id and pixel size, moved origin: no helper lookup');
    assert.deepStrictEqual(hints(client).map((m) => m.focus), [5, 7], 'that move sends no miss');
    left.bounds = { ...left.bounds, x: origin };
    tap(client, scoped(), { focus: 12, focusMiss: true });
    await waitFor(() => asks.length === 1, 'the lookup starts on the release mapping');
    left.bounds = { ...left.bounds, x: origin + 40 };
    asks.shift()({ editable: true, secure: false, text: false });
    await settle();
    assert.deepStrictEqual(hints(client).map((m) => m.focus), [5, 7], 'an in-flight origin move drops the miss');
    left.bounds = { ...left.bounds, x: origin };
    set.syncScopedScreens = refreshGrant;

    let mark = injected.length;
    tap(client, scoped());
    await waitFor(() => injected.length === mark + 2, 'an unnumbered (iPad) tap still controls the Mac');
    await settle();
    assert.strictEqual(asks.length, 0, 'an unnumbered iOS tap asks nothing');

    tap(client, scoped(), { focus: 6 });
    await waitFor(() => asks.length === 1, 'the next numbered tap is checked');
    mark = client.inbox.length;
    set.lockInput(true);
    await waitFor(() => client.inbox.slice(mark).some((m) => m.t === T.STREAM_INPUT && !m.on), 'the grant is revoked');
    asks.shift()({ editable: true, secure: false });
    await settle();
    assert.deepStrictEqual(hints(client).map((m) => m.focus), [5, 7], 'an answer after the grant went is dropped');
    set.lockInput(false);
    await waitFor(() => client.inbox.slice(mark).some((m) => m.t === T.STREAM_INPUT && m.on), 'input back');

    client.close();
    await waitFor(() => !st.peer.current, 'the iPhone link is gone');
    const viewOnly = await connect();
    accept(viewOnly, false); // an unselected iOS viewer without input epochs only watches
    await viewOnly.until((m) => m.t === T.STREAM_INPUT && !m.on);
    mark = injected.length;
    tap(viewOnly, {}, { focus: 9 });
    await settle();
    assert.strictEqual(injected.length, mark, 'a view-only viewer controls nothing');
    assert.strictEqual(asks.length, 0, 'and its number asks nothing');
    assert.deepStrictEqual(hints(viewOnly), []);

    tap(other.client);
    await waitFor(() => asks.length === 1, 'an Android release is checked without a number, as before');
    asks.shift()({ editable: true, secure: true });
    assert.deepStrictEqual(await other.client.until((m) => m.t === 'screen.textFocus'),
      { t: 'screen.textFocus', secure: true });
    assert.deepStrictEqual(hints(viewOnly), []);
  } finally {
    close(A);
  }
});

test('legacy iPad input is limited to the selected viewer', async () => {
  const A = await node('A');
  try {
    const { set, settings, injected, target } = receiveFixture(A);
    const { other, ipad, connect } = await ipadFixture(A);
    const client = await connect();
    const st = set.byId.get(ipad.id);
    settings.sharing.on = true;
    accept(client, false);
    await waitFor(() => st.view.status === 'live', 'legacy iPad viewer live');
    assert.strictEqual(st.inputGrant, null, 'unselected legacy viewer remains view-only');

    assert.strictEqual(A.hub.select(ipad.id), true);
    await client.until((m) => m.t === T.STREAM_INPUT && m.on && !Object.hasOwn(m, 'inputEpoch'));
    client.send({ t: T.IN_DOWN, x: 0.5, y: 0.25 });
    await waitFor(() => injected.at(-1)?.ev?.t === T.IN_DOWN, 'legacy selected viewer can still click');
    assert.deepStrictEqual(injected.at(-1).bounds, target.bounds);
    assert.strictEqual(A.hub.select(other.id), true);
    assert.strictEqual(injected.at(-1).op, 'releaseAll');
    assert.strictEqual(st.inputGrant, null, 'selecting Galaxy revokes the legacy grant');
  } finally {
    close(A);
  }
});

test('iPad stream input retires on policy, Stop, remap and socket replacement', async () => {
  const A = await node('A');
  try {
    const { set, settings, injected, left, helper } = receiveFixture(A);
    const { ipad, connect } = await ipadFixture(A);
    let client = await connect();
    const st = set.byId.get(ipad.id);
    settings.sharing.on = true;
    accept(client);
    const grant = () => client.until((m) => m.t === T.STREAM_INPUT && m.on && m.inputEpoch === st.inputGrant?.inputEpoch);
    let current = await grant();
    const message = (g, t = T.IN_DOWN) => ({ t, x: 0.5, y: 0.25, session: g.session, inputEpoch: g.inputEpoch });
    const press = async () => {
      client.send(message(current));
      await waitFor(() => injected.at(-1)?.ev?.t === T.IN_DOWN, 'press held');
    };
    const reject = async (g = current) => {
      const count = injected.length;
      const arrived = new Promise((resolve) => st.peer.once(`t:${T.IN_DOWN}`, resolve));
      client.send(message(g));
      await arrived;
      assert.strictEqual(injected.length, count);
    };

    await press();
    settings.streamInput = false;
    set.syncScopedScreens();
    assert.strictEqual(injected.at(-1).op, 'releaseAll');
    await reject();
    settings.streamInput = true;
    set.syncScopedScreens();
    const revoked = current;
    current = await client.until((m) => m.t === T.STREAM_INPUT && m.on && m.inputEpoch !== revoked.inputEpoch);
    await reject(revoked);
    await press();
    settings.sharing.remote = false;
    set.syncScopedScreens();
    assert.strictEqual(injected.at(-1).op, 'releaseAll');
    await reject();
    settings.sharing.remote = true;
    set.syncScopedScreens();
    current = await grant();
    await press();
    set.setTarget(ipad.id, { mode: 'mirror', displayId: left.id });
    assert.strictEqual(injected.at(-1).op, 'releaseAll');
    const oldMapping = current;
    current = await grant();
    await reject(oldMapping);
    await press();
    assert.deepStrictEqual(injected.at(-1).bounds, left.bounds);
    const beforeLocal = current;
    helper.emit('event', 'screenInputLocal', { epoch: current.inputEpoch });
    assert.strictEqual(injected.at(-1).op, 'releaseAll');
    current = await grant();
    await reject(beforeLocal);
    await press();
    const countBeforeStaleLocal = injected.length;
    helper.emit('event', 'screenInputLocal', { epoch: beforeLocal.inputEpoch });
    assert.strictEqual(injected.length, countBeforeStaleLocal, 'late local event cannot retire a newer owner');
    client.send({ t: T.SCREEN_CTL, share: false, close: true });
    await waitFor(() => !st.active, 'Stop retired the stream');
    assert.strictEqual(injected.at(-1).op, 'releaseAll');
    await reject();
    const retiredSocket = st.peer.current.conn;
    client.close();
    await waitFor(() => !st.peer.current, 'socket retired');
    client = await connect();
    accept(client);
    current = await grant();
    const count = injected.length;
    const session = A.hub.sessions.get(ipad.id);
    session.fromHost(message(current), session.ctx, retiredSocket);
    session.inject(message(current));
    assert.strictEqual(injected.length, count, 'stale socket and synthetic route events are ignored');
    await press();

    const old = client;
    const resumed = await rawConnect(A.port);
    resumed.send({ t: T.HELLO, id: ipad.id, resume: session.ctx.resumeKey });
    await resumed.until(m => m.t === T.WELCOME && m.resumed);
    await resumed.until(m => m.t === T.STREAM_INPUT && !m.on && m.refreshViewer);
    assert.strictEqual(injected.at(-1).op, 'releaseAll', 'same-transport resume releases the held button');
    client = resumed;
    await reject();
    accept(client);
    const oldGrant = current;
    current = await grant();
    await reject(oldGrant);
    const countBeforeFallback = injected.length;
    const fallback = new Promise(resolve => st.peer.once(`t:${T.IN_DOWN}`, resolve));
    old.send(message(current));
    await fallback;
    assert.strictEqual(injected.length, countBeforeFallback, 'a fallback socket cannot use the new grant');
    await press();
  } finally {
    close(A);
  }
});

test('a phone that picked TwinDesk\'s display shapes it, and other users do not take it', async () => {
  const A = await node('A');
  try {
    const { set, settings, displays, nativeDisplays } = receiveFixture(A, { realDisplays: true });
    settings.sharing.on = true;
    settings.apps = { onVirtual: true };
    const phone = await pairPhone(A, { name: 'Fold' });
    await helloPhone(phone.client, phone);
    await waitFor(() => set.byId.has(phone.id), 'the phone has a stream');
    const st = set.byId.get(phone.id);
    // Multi-device: the phone picked TwinDesk's display; the shared mode stays Mirror (a picker hold).
    await displays.hold(st, true, true);
    assert.strictEqual(set.setTarget(phone.id, { mode: 'virtual' }, { fromViewer: true }).ok, true);
    assert.strictEqual(st.viewerPicked, true);
    phone.client.send({ t: T.SCREEN_POLICY, accept: true, width: 1080, height: 2520 }); // Fold cover
    await waitFor(() => nativeDisplays.get(0)?.size.width === 540, 'slot 0 takes the phone\'s shape');
    assert.deepStrictEqual(nativeDisplays.get(0).size, { width: 540, height: 1260 });
    await waitFor(() => st.active?.displayId === displays.virtualId, 'the phone shows slot 0');
    assert.strictEqual(displays.phoneOnSlot0(), true);
    assert.strictEqual(displays.parkBounds(), null, 'Move windows parks past the edge');
    phone.client.send({ t: T.SCREEN_POLICY, accept: false });
    await waitFor(() => !displays.phoneOnSlot0(), 'the phone viewer closed');
  } finally {
    close(A);
  }
});

// Slot 0's shape for a pane, as displays.js applies it (shared/slot-shape.js), in points.
function slot0Shape(width, height) {
  const { slotShape } = require('../../../shared/slot-shape.js');
  const s = slotShape({ width, height });
  return { width: s.width, height: s.height };
}
const sameSize = (a, b) => !!a && !!b && a.width === b.width && a.height === b.height;

// Global Extend with phones that follow it: each is on slot 0 once it watches.
async function slot0Fixture(A) {
  const fixture = receiveFixture(A, { realDisplays: true });
  const { set, settings, nativeDisplays } = fixture;
  settings.sharing.on = true;
  settings.virtual.enabled = true;
  const phone = async (name) => {
    const p = await pairPhone(A, { name });
    await helloPhone(p.client, p);
    await waitFor(() => set.byId.has(p.id), `${name} has a stream`);
    return { ...p, st: set.byId.get(p.id) };
  };
  return { ...fixture, phone, slot0: () => nativeDisplays.get(0)?.size };
}

test('slot 0 takes the pane of the viewer on it used last, and the remaining one\'s when that one leaves', async () => {
  const A = await node('A');
  try {
    const { displays, displayCommands, helper, phone, slot0 } = await slot0Fixture(A);
    const fold = await phone('Fold');
    const duo = await phone('Duo');
    fold.client.send({ t: T.SCREEN_POLICY, accept: true, width: 1080, height: 2520 });
    await waitFor(() => sameSize(slot0(), slot0Shape(1080, 2520)), 'the Fold shapes slot 0');
    duo.client.send({ t: T.SCREEN_POLICY, accept: true, width: 2700, height: 1800 });
    await waitFor(() => sameSize(slot0(), slot0Shape(2700, 1800)), 'the device used last shapes it');
    await waitFor(() => fold.st.active?.displayId === displays.virtualId && duo.st.active?.displayId === displays.virtualId,
      'both show slot 0');
    fold.client.send({ t: T.SCREEN_POLICY, accept: true, width: 2184, height: 1968 }); // the Fold unfolds
    await waitFor(() => sameSize(slot0(), slot0Shape(2184, 1968)), 'the Fold, used last now, shapes it');
    duo.client.send({ t: T.SCREEN_POLICY, accept: true, width: 2700, height: 1800 }); // the Duo again
    await waitFor(() => sameSize(slot0(), slot0Shape(2700, 1800)), 'the Duo, used last now, shapes it');

    // The Duo disconnects while its new shape is being applied: the Fold, still on slot 0, shapes it, not
    // the configured size.
    let release;
    let held = false;
    const gate = new Promise((resolve) => { release = resolve; });
    const request = helper.request.bind(helper);
    helper.request = async (command, args = {}) => {
      if (command === 'createDisplay' && !args.slot && args.width === slot0Shape(1800, 2700).width) {
        held = true;
        await gate;
      }
      return request(command, args);
    };
    duo.client.send({ t: T.SCREEN_POLICY, accept: true, width: 1800, height: 2700 }); // the Duo rotates
    await waitFor(() => held, 'the Duo\'s reshape is in flight');
    duo.client.close();
    await waitFor(() => !duo.st.peer.current, 'the Duo is gone');
    release();
    await waitFor(() => sameSize(slot0(), slot0Shape(2184, 1968)), 'the Fold\'s pane, not the configured size');
    await displays.applying;
    assert.deepStrictEqual(slot0(), slot0Shape(2184, 1968));
    assert.strictEqual(displays.phoneOnSlot0(), true, 'the Fold still shows slot 0');
    assert.ok(displayCommands.length > 0);
  } finally {
    close(A);
  }
});

test('a phone the owner assigned a real display never reshapes slot 0 when it rotates', async () => {
  const A = await node('A');
  try {
    const { set, displays, displayCommands, phone, slot0 } = await slot0Fixture(A);
    const fold = await phone('Fold');
    fold.client.send({ t: T.SCREEN_POLICY, accept: true, width: 1080, height: 2520 });
    await waitFor(() => sameSize(slot0(), slot0Shape(1080, 2520)), 'the Fold shapes slot 0');
    const tab = await phone('Tab');
    assert.strictEqual(set.setTarget(tab.id, { mode: 'mirror', displayId: 1 }).ok, true);
    tab.client.send({ t: T.SCREEN_POLICY, accept: true, width: 2560, height: 1600 });
    await waitFor(() => tab.st.active?.displayId === 1, 'the tablet mirrors the main display');
    await displays.applying;
    assert.deepStrictEqual(slot0(), slot0Shape(1080, 2520), 'opening there does not reshape slot 0');
    const before = displayCommands.filter(([c]) => c === 'createDisplay').length;
    const rotated = new Promise((resolve) => tab.st.peer.once(`t:${T.SCREEN_POLICY}`, resolve));
    tab.client.send({ t: T.SCREEN_POLICY, accept: true, width: 1600, height: 2560 }); // it rotates
    await rotated;
    await displays.applying;
    assert.strictEqual(displayCommands.filter(([c]) => c === 'createDisplay').length, before, 'slot 0 is not reshaped');
    assert.deepStrictEqual(slot0(), slot0Shape(1080, 2520));
  } finally {
    close(A);
  }
});

test('a phone that rotates on its own Mirror pick and then picks Extend gives slot 0 its new pane', async () => {
  const A = await node('A');
  try {
    const { set, phone, slot0 } = await slot0Fixture(A);
    const fold = await phone('Fold');
    fold.client.send({ t: T.SCREEN_POLICY, accept: true, width: 2184, height: 1968 });
    await waitFor(() => sameSize(slot0(), slot0Shape(2184, 1968)), 'the Fold shapes slot 0');
    assert.strictEqual(set.setTarget(fold.id, { mode: 'mirror', displayId: 1 }, { fromViewer: true }).ok, true);
    const rotated = new Promise((resolve) => fold.st.peer.once(`t:${T.SCREEN_POLICY}`, resolve));
    fold.client.send({ t: T.SCREEN_POLICY, accept: true, width: 1968, height: 2184 }); // rotated in Mirror
    await rotated;
    assert.deepStrictEqual(slot0(), slot0Shape(2184, 1968), 'a rotation in Mirror does not reshape slot 0');
    assert.strictEqual(set.setTarget(fold.id, { mode: 'virtual' }, { fromViewer: true }).ok, true);
    await waitFor(() => sameSize(slot0(), slot0Shape(1968, 2184)), 'Extend takes the pane measured in Mirror');
  } finally {
    close(A);
  }
});

test('an unselected iPad following global Extend gets extendFill and live sizing', async () => {
  const A = await node('A');
  try {
    const { set, settings, displays, nativeDisplays } = receiveFixture(A, { realDisplays: true });
    settings.sharing.on = true;
    settings.virtual.enabled = true;
    const slot0 = () => nativeDisplays.get(0)?.size;
    const { other, connect } = await ipadFixture(A);
    const ipad = await connect();
    assert.notStrictEqual(A.hub.selectedId, null);
    const galaxy = set.byId.get(other.id);
    const st = [...set.byId.values()].find((x) => x !== galaxy);
    assert.strictEqual(A.hub.selectedId, other.id, 'the Galaxy is the selected device');
    other.client.send({ t: T.SCREEN_POLICY, accept: true, width: 1080, height: 2520 });
    await waitFor(() => sameSize(slot0(), slot0Shape(1080, 2520)), 'the Galaxy shapes slot 0');
    ipad.send({ t: T.SCREEN_POLICY, accept: true, width: 2064, height: 2752, inputEpoch: true });
    const state = await ipad.until((m) => m.t === T.SCREEN_STATE && m.mode === 'extend');
    assert.strictEqual(st.scopedScreen, true, 'the iPad is a scoped viewer');
    assert.strictEqual(state.extendFill, true, 'its scoped screen.state says slot 0 takes its pane');
    assert.strictEqual(st.screenView(false).extendFill, true);
    await waitFor(() => sameSize(slot0(), slot0Shape(2064, 2752)), 'the iPad, used last, shapes slot 0');
    ipad.send({ t: T.SCREEN_POLICY, accept: true, width: 2752, height: 2064, inputEpoch: true }); // it rotates
    await waitFor(() => sameSize(slot0(), slot0Shape(2752, 2064)), 'slot 0 follows the iPad');
    await waitFor(() => st.active?.displayId === displays.virtualId && galaxy.active?.displayId === displays.virtualId,
      'both show slot 0');
    other.client.send({ t: T.SCREEN_POLICY, accept: true, width: 2520, height: 1080 }); // the Galaxy rotates
    await waitFor(() => sameSize(slot0(), slot0Shape(2520, 1080)), 'the Galaxy, used last now, shapes it');
  } finally {
    close(A);
  }
});

test('with global Mirror, a second viewer can pick Extend after the first, without input or reassignment', async () => {
  const A = await node('A');
  try {
    const { set, settings, displays } = receiveFixture(A, { realDisplays: true });
    settings.sharing.on = true; // global Mirror
    const phone = async (name) => {
      const p = await pairPhone(A, { name });
      await helloPhone(p.client, p);
      await waitFor(() => set.byId.has(p.id), `${name} has a stream`);
      return { ...p, st: set.byId.get(p.id) };
    };
    const owner = await phone('Owner pick');
    const first = await phone('First');
    const second = await phone('Second');
    assert.strictEqual(A.hub.select(owner.id), true);
    assert.strictEqual(set.setTarget(owner.id, { mode: 'mirror', displayId: 1 }).ok, true, 'the owner assigns a real display');
    const assigned = { choice: owner.st.choice, entry: set.table[owner.id] };
    owner.client.send({ t: T.SCREEN_POLICY, accept: true });
    await waitFor(() => owner.st.active?.displayId === 1, 'the owner-assigned device watches the main display');
    for (const p of [first, second]) {
      p.client.send({ t: T.SCREEN_POLICY, accept: true, displayPicker: true, width: 1080, height: 2520 });
      await waitFor(() => p.st.viewerUsesDisplayPicker && p.st.active, `${p.st.peer.id} watches`);
    }
    let request = 0;
    const pick = async (p) => {
      const offer = set.viewerOffer(p.st);
      const modes = set.viewerModes(p.st, offer);
      p.client.send({ t: T.SCREEN_PICK, request: ++request, mode: 'extend' });
      const result = await p.client.until((m) => m.t === T.SCREEN_PICK_RESULT && m.request === request);
      return { modes, ok: result.ok };
    };
    const a = await pick(first);
    assert.deepStrictEqual(a, { modes: ['mirror', 'extend'], ok: true });
    const b = await pick(second);
    assert.deepStrictEqual(b.modes, ['mirror', 'extend'], 'the second viewer is offered Extend too');
    assert.strictEqual(b.ok, true, 'and can pick it');
    await waitFor(() => first.st.active?.displayId === displays.virtualId && second.st.active?.displayId === displays.virtualId,
      'both view slot 0');
    assert.deepStrictEqual([first.st.choice, second.st.choice], [{ mode: 'virtual' }, { mode: 'virtual' }]);
    assert.strictEqual(first.st.inputGrant, null, 'viewing slot 0 grants no input');
    assert.strictEqual(second.st.inputGrant, null, 'viewing slot 0 grants no input');
    assert.strictEqual(set.inputOwner, null);
    assert.deepStrictEqual({ choice: owner.st.choice, entry: set.table[owner.id] }, assigned, 'the owner\'s assignment stays');
    assert.strictEqual(owner.st.active?.displayId, 1, 'and its picture');
  } finally {
    close(A);
  }
});

// Only a viewer whose share runs on slot 0 shapes it (decision 3). Stop in a viewer's toolbar leaves its viewer
// open but takes it off slot 0: the remaining slot 0 viewer's pane applies, as when the stopped one disconnects.
test('a viewer stopped from its toolbar hands slot 0 to the remaining viewer, and its rotation changes nothing', async () => {
  const A = await node('A');
  try {
    const { set, settings, displays, nativeDisplays, displayCommands } = receiveFixture(A, { realDisplays: true });
    settings.sharing.on = true;
    settings.virtual.enabled = true; // global Extend: both follow it onto slot 0
    const slot0 = () => nativeDisplays.get(0)?.size;
    const { other, ipad: paired, connect } = await ipadFixture(A);
    const ipad = await connect();
    const fold = set.byId.get(other.id);
    const st = set.byId.get(paired.id);
    assert.strictEqual(A.hub.selectedId, other.id, 'the Fold is selected, the iPad a scoped viewer');
    other.client.send({ t: T.SCREEN_POLICY, accept: true, width: 1080, height: 2520 });
    await waitFor(() => sameSize(slot0(), slot0Shape(1080, 2520)), 'the Fold shapes slot 0');
    ipad.send({ t: T.SCREEN_POLICY, accept: true, width: 2752, height: 2064, inputEpoch: true });
    await waitFor(() => sameSize(slot0(), slot0Shape(2752, 2064)) && st.active?.displayId === displays.virtualId &&
      fold.active?.displayId === displays.virtualId, 'the iPad, used last, shapes it, and both show it');
    assert.strictEqual(st.scopedScreen, true);

    ipad.send({ t: T.SCREEN_CTL, share: false }); // Stop in the iPad's toolbar; its viewer stays open
    await waitFor(() => st.scopedStop && !st.active, 'the iPad stopped');
    await waitFor(() => sameSize(slot0(), slot0Shape(1080, 2520)), 'the Fold, still on slot 0, shapes it');
    await displays.applying;
    const made = displayCommands.filter(([c]) => c === 'createDisplay').length;
    const rotated = new Promise((resolve) => st.peer.once(`t:${T.SCREEN_POLICY}`, resolve));
    ipad.send({ t: T.SCREEN_POLICY, accept: true, width: 2064, height: 2752, inputEpoch: true }); // the stopped iPad rotates
    await rotated;
    await displays.applying;
    assert.strictEqual(displayCommands.filter(([c]) => c === 'createDisplay').length, made, 'its rotation reshapes nothing');
    assert.deepStrictEqual(slot0(), slot0Shape(1080, 2520));
    assert.strictEqual(fold.active?.displayId, displays.virtualId, 'the Fold keeps slot 0');

    ipad.send({ t: T.SCREEN_CTL, share: true }); // Start again: back on slot 0, the device used last
    await waitFor(() => sameSize(slot0(), slot0Shape(2064, 2752)), 'the iPad shapes it again once its share runs');
  } finally {
    close(A);
  }
});

// Bluetooth can't carry the picture (restart: 'waiting for Wi-Fi'): a viewer whose session moved there shows nothing,
// so the remaining slot 0 viewer's pane applies, as when it stops, until it is back on Wi-Fi.
test('a viewer moved to Bluetooth hands slot 0 to the remaining viewer until it is back on Wi-Fi', async () => {
  const A = await node('A');
  try {
    const { set, settings, displays, nativeDisplays, displayCommands } = receiveFixture(A, { realDisplays: true });
    settings.sharing.on = true;
    settings.virtual.enabled = true; // global Extend: both follow it onto slot 0
    const slot0 = () => nativeDisplays.get(0)?.size;
    const fold = await pairPhone(A, { name: 'Fold' });
    await helloPhone(fold.client, fold);
    const tab = await pairPhone(A, { name: 'Tab' });
    const welcome = await helloPhone(tab.client, tab);
    await waitFor(() => set.byId.has(fold.id) && set.byId.has(tab.id), 'both have a stream');
    const foldSt = set.byId.get(fold.id);
    const tabSt = set.byId.get(tab.id);
    fold.client.send({ t: T.SCREEN_POLICY, accept: true, width: 1080, height: 2520 });
    await waitFor(() => sameSize(slot0(), slot0Shape(1080, 2520)), 'the Fold shapes slot 0');
    tab.client.send({ t: T.SCREEN_POLICY, accept: true, width: 2752, height: 2064 });
    await waitFor(() => sameSize(slot0(), slot0Shape(2752, 2064)) && tabSt.active?.displayId === displays.virtualId &&
      foldSt.active?.displayId === displays.virtualId, 'the tablet, used last, shapes it, and both show it');

    // The tablet's session moves to its Bluetooth pipe (the server knows the pipe by its local port).
    const has = A.server.blePorts.has.bind(A.server.blePorts);
    A.server.blePorts.has = () => true;
    const pipe = await rawConnect(A.port);
    A.server.blePorts.has = has;
    pipe.send({ t: T.HELLO, id: tab.id, resume: welcome.resume });
    await pipe.until((m) => m.t === T.WELCOME && m.resumed);
    await waitFor(() => !tabSt.active && tabSt.view.status === 'waiting for Wi-Fi', 'the tablet waits for Wi-Fi');
    await waitFor(() => sameSize(slot0(), slot0Shape(1080, 2520)), 'the Fold, still on slot 0, shapes it');
    await displays.applying;
    const made = displayCommands.filter(([c]) => c === 'createDisplay').length;
    const rotated = new Promise((resolve) => tabSt.peer.once(`t:${T.SCREEN_POLICY}`, resolve));
    pipe.send({ t: T.SCREEN_POLICY, accept: true, width: 2064, height: 2752 }); // the tablet rotates on Bluetooth
    await rotated;
    await displays.applying;
    assert.strictEqual(displayCommands.filter(([c]) => c === 'createDisplay').length, made, 'its rotation reshapes nothing');
    assert.deepStrictEqual(slot0(), slot0Shape(1080, 2520));
    assert.strictEqual(foldSt.active?.displayId, displays.virtualId, 'the Fold keeps slot 0');

    pipe.close(); // the pipe goes: the session is back on its Wi-Fi socket
    await waitFor(() => tabSt.peer.current?.transport !== 'ble', 'the tablet is back on Wi-Fi');
    await waitFor(() => sameSize(slot0(), slot0Shape(2064, 2752)), 'the tablet shapes it again once its picture runs');
    await waitFor(() => tabSt.active?.displayId === displays.virtualId, 'the tablet shows slot 0 again');
  } finally {
    close(A);
  }
});

test('a phone shown a real display gives no shape to a slot 0 another hold makes', async () => {
  const A = await node('A');
  try {
    const { set, settings, displays, nativeDisplays } = receiveFixture(A, { realDisplays: true });
    settings.sharing.on = true; // global Mirror
    const p = await pairPhone(A, { name: 'Fold' });
    await helloPhone(p.client, p);
    await waitFor(() => set.byId.has(p.id), 'the phone has a stream');
    const st = set.byId.get(p.id);
    p.client.send({ t: T.SCREEN_POLICY, accept: true, displayPicker: true, width: 1080, height: 2520 });
    await waitFor(() => st.active?.displayId === 1, 'the phone mirrors the main display');
    assert.strictEqual(displays.virtualId, null, 'no slot 0 yet');
    await displays.hold({}, true, true); // TwinDesk Web's Extend picker holds slot 0 for its own viewer
    await displays.applying;
    assert.deepStrictEqual(nativeDisplays.get(0)?.size, { width: 1920, height: 1080 }, 'the configured size, not the phone\'s pane');
    assert.strictEqual(st.active?.displayId, 1, 'the phone still mirrors the main display');
  } finally {
    close(A);
  }
});

test('the Mac menu\'s Mirror of TwinDesk\'s display puts that phone on slot 0, as the device used last', async () => {
  const A = await node('A');
  try {
    const { set, displays, phone, slot0 } = await slot0Fixture(A);
    const fold = await phone('Fold');
    fold.client.send({ t: T.SCREEN_POLICY, accept: true, width: 1080, height: 2520 });
    await waitFor(() => sameSize(slot0(), slot0Shape(1080, 2520)) && fold.st.active?.displayId === displays.virtualId,
      'the Fold shapes slot 0');
    const tab = await phone('Tab');
    // The Mac's per-device menu lists TwinDesk's display with the others: Mirror TwinDesk (virtual).
    assert.strictEqual(set.setTarget(tab.id, { mode: 'mirror', displayId: String(displays.virtualId) }).ok, true);
    tab.client.send({ t: T.SCREEN_POLICY, accept: true, width: 2560, height: 1600 });
    await waitFor(() => sameSize(slot0(), slot0Shape(2560, 1600)), 'the tablet, on slot 0 and used last, shapes it');
    await waitFor(() => tab.st.active?.displayId === displays.virtualId, 'the tablet shows slot 0');
    tab.client.send({ t: T.SCREEN_POLICY, accept: true, width: 1600, height: 2560 }); // it rotates
    await waitFor(() => sameSize(slot0(), slot0Shape(1600, 2560)), 'slot 0 follows it');
    assert.strictEqual(fold.st.active?.displayId, displays.virtualId, 'the Fold still shows slot 0');
  } finally {
    close(A);
  }
});

test('a phone moved to As set above under global Extend comes onto slot 0 as the device used last', async () => {
  const A = await node('A');
  try {
    const { set, displays, phone, slot0 } = await slot0Fixture(A);
    const fold = await phone('Fold');
    assert.strictEqual(set.setTarget(fold.id, { mode: 'mirror', displayId: 1 }).ok, true, 'the owner gives the Fold the main display');
    fold.client.send({ t: T.SCREEN_POLICY, accept: true, width: 1080, height: 2520 });
    await waitFor(() => fold.st.active?.displayId === 1, 'the Fold mirrors the main display');
    const tab = await phone('Tab');
    tab.client.send({ t: T.SCREEN_POLICY, accept: true, width: 2560, height: 1600 });
    await waitFor(() => sameSize(slot0(), slot0Shape(2560, 1600)), 'the tablet, on slot 0, shapes it');
    assert.strictEqual(set.setTarget(fold.id, { mode: 'default' }).ok, true); // the Mac's menu: As set above
    await waitFor(() => sameSize(slot0(), slot0Shape(1080, 2520)), 'the Fold, come onto slot 0, is the device used last');
    await waitFor(() => fold.st.active?.displayId === displays.virtualId, 'the Fold shows slot 0');
  } finally {
    close(A);
  }
});

// A PC's Mac apps (its Apps tab) go with the Apps route, which stays with that PC (services.js): they open on the
// display the PC is shown and are cropped from there, whichever device the owner selects meanwhile.
test('a PC\'s Mac apps open on the PC\'s own display whichever device is selected', async () => {
  const A = await node('A');
  let apps = null;
  try {
    const { set, settings, displays, nativeDisplays, makeDisplay, helper } = receiveFixture(A, { realDisplays: true });
    nativeDisplays.set(-1, makeDisplay(2, 2560, 1440, -2560, 0)); // a second monitor, left of the main display
    settings.sharing.on = true;
    settings.virtual.enabled = true; // global Extend: a device that follows it is shown slot 0
    settings.apps = { onVirtual: false };
    const create = helper.request.bind(helper);
    helper.request = async (command, args = {}) => { // slot 0 right of the main display, not on top of it
      const r = await create(command, args);
      if (command === 'createDisplay' && !args.slot) Object.assign(nativeDisplays.get(0).bounds, { x: 1512, y: 0 });
      return r;
    };
    await displays.applyVirtual();
    const slot0 = displays.list().find((d) => d.virtual);
    const monitor = displays.list().find((d) => d.id === 2);
    assert.ok(slot0 && monitor);

    const paired = await pairPhone(A, { name: 'PC', os: P.OS.WIN });
    paired.client.close();
    const pcLink = await hello(A.port, { ...paired, name: 'PC', os: P.OS.WIN });
    assert.strictEqual(pcLink.reply.t, T.WELCOME);
    const phone = await pairPhone(A, { name: 'Tab' });
    await helloPhone(phone.client, phone);
    await waitFor(() => set.byId.has(paired.id) && set.byId.has(phone.id), 'both have a stream');
    assert.strictEqual(set.setTarget(phone.id, { mode: 'mirror', displayId: 2 }).ok, true, 'the tablet mirrors the monitor');
    assert.strictEqual(A.hub.select(paired.id), true);
    assert.strictEqual(set.byId.get(paired.id)._target().id, slot0.id, 'the PC is shown slot 0');

    const moves = [];
    const sent = [];
    const server = Object.assign(new EventEmitter(), {
      current: { deviceId: paired.id, os: P.OS.WIN }, // the Apps route's device (mesh/peer.js current)
      sendToClient: (m) => { sent.push(m); return true; },
    });
    const appHelper = { request: async (cmd, args) => {
      if (cmd === 'appLaunch') return { pid: 71 };
      if (cmd === 'appMove') moves.push(args.bounds);
      if (cmd === 'appWindows') return { windows: [
        { wid: 1, pid: 71, title: 'On slot 0', x: slot0.bounds.x + 40, y: 60, w: 400, h: 300 },
        { wid: 2, pid: 71, title: 'On the monitor', x: monitor.bounds.x + 40, y: 60, w: 400, h: 300 },
      ] };
      return {};
    } };
    const { Apps } = require('../../apps.js');
    apps = new Apps({ server, helper: appHelper, displays, stream: set, getSettings: () => settings });
    await apps._launch('com.example.App');
    // The owner selects the tablet before the moves that follow the launch.
    assert.strictEqual(A.hub.select(phone.id), true);
    assert.strictEqual(set.active._target().id, 2, 'the selected device is shown the monitor');
    await waitFor(() => moves.length === 3, 'the three moves after the launch', 5000);
    for (const b of moves) assert.deepStrictEqual(b, slot0.bounds, 'onto the display the PC is shown, not the selected device\'s');
    await waitFor(() => sent.some((m) => m.t === T.APP_WINDOWS), 'the PC gets its app windows');
    const windows = sent.filter((m) => m.t === T.APP_WINDOWS).at(-1);
    assert.deepStrictEqual(windows.windows.map((w) => w.wid), [1], 'only the window on the PC\'s display');
    assert.strictEqual(windows.windows[0].x, 40 / slot0.bounds.width, 'cropped from the PC\'s display');
    assert.strictEqual(windows.pw, slot0.pixelWidth, 'at the PC\'s picture size');
    // The app already open stays on the PC's display: ReZume sending it again moves it nowhere else.
    await apps.adopt('com.example.App');
    assert.strictEqual(moves.length, 4);
    assert.deepStrictEqual(moves[3], slot0.bounds);
  } finally {
    if (apps) apps._stopPolling();
    close(A);
  }
});

// The PC's own display changes while Apps looks its windows up: the windows found on the old display are not sent
// as a crop of the new picture.
test('a PC whose own display changes during a window lookup is sent nothing from the old display', async () => {
  const A = await node('A');
  try {
    const { set, settings, displays, nativeDisplays, makeDisplay } = receiveFixture(A, { realDisplays: true });
    nativeDisplays.set(-1, makeDisplay(2, 1200, 900, -1200, 0)); // a second monitor, left of the main display
    settings.sharing.on = true;
    settings.apps = { onVirtual: false };
    const paired = await pairPhone(A, { name: 'PC', os: P.OS.WIN });
    paired.client.close();
    const pcLink = await hello(A.port, { ...paired, name: 'PC', os: P.OS.WIN });
    const st = set.byId.get(paired.id);
    assert.strictEqual(set.setTarget(paired.id, { mode: 'mirror', displayId: 2 }).ok, true, 'the PC is shown the monitor');
    pcLink.client.send({ t: T.SCREEN_POLICY, accept: true });
    await waitFor(() => st.active?.displayId === 2 && st.view.status === 'live', 'the PC captures the monitor');

    const sent = [];
    const server = Object.assign(new EventEmitter(), {
      current: { deviceId: paired.id, os: P.OS.WIN },
      sendToClient: (m) => { sent.push(m); return true; },
    });
    let release = null;
    const onMonitor = { windows: [{ wid: 46, pid: 45, title: 'On the monitor', x: -1100, y: 20, w: 300, h: 120 }] };
    const helper = { request: (cmd) => cmd === 'appWindows' && !release
      ? new Promise((resolve) => { release = resolve; }) : Promise.resolve(onMonitor) };
    const { Apps } = require('../../apps.js');
    const apps = new Apps({ server, helper, displays, stream: set, getSettings: () => settings });
    apps.launched.set('com.example.App', { pid: 45 });
    const poll = apps._poll(); // the lookup starts on the monitor
    await waitFor(() => release, 'the lookup is pending');
    assert.strictEqual(set.setTarget(paired.id, { mode: 'default' }).ok, true); // the Mac's menu: As set above
    await waitFor(() => st.active?.displayId === 1 && st.view.status === 'live', 'the PC captures the main display');
    release(onMonitor);
    await poll;
    assert.deepStrictEqual(sent.filter((m) => m.t === T.APP_WINDOWS), [], 'no window from the monitor in the main display\'s picture');

    await apps._poll(); // the next poll looks again, on the main display
    const windows = sent.filter((m) => m.t === T.APP_WINDOWS);
    assert.strictEqual(windows.length, 1);
    assert.deepStrictEqual(windows[0].windows, [], 'the window is not on the PC\'s display');
    assert.strictEqual(windows[0].pw, st._target().pixelWidth, 'at the picture size of the display the PC is shown');
  } finally {
    close(A);
  }
});

// The PC has an app window open (a crop of its picture) when its own display changes, with a window lookup held
// open: the open window is withdrawn as the capture restarts, before the new display's picture is offered, so the PC
// never shows that crop of the new picture. The next poll opens it on the new display.
test('a PC\'s open app windows are withdrawn when its display changes, before the new picture', async () => {
  const A = await node('A');
  try {
    const { set, settings, displays, nativeDisplays, makeDisplay, started, setCaptureSources } = receiveFixture(A, { realDisplays: true });
    nativeDisplays.set(-1, makeDisplay(2, 1200, 900, -1200, 0)); // a second monitor, left of the main display
    settings.sharing.on = true;
    settings.apps = { onVirtual: false };
    const paired = await pairPhone(A, { name: 'PC', os: P.OS.WIN });
    paired.client.close();
    const pcLink = await hello(A.port, { ...paired, name: 'PC', os: P.OS.WIN });
    const st = set.byId.get(paired.id);
    pcLink.client.send({ t: T.SCREEN_POLICY, accept: true });
    await waitFor(() => st.active?.displayId === 1 && st.view.status === 'live', 'the PC captures the main display');

    const sent = [];
    const server = Object.assign(new EventEmitter(), {
      current: { deviceId: paired.id, os: P.OS.WIN },
      sendToClient: (m) => { sent.push(m); return true; },
    });
    const win = { wid: 46, pid: 45, title: 'Doc', x: 151.2, y: 80, w: 150, h: 60 }; // 10% across the main display
    let lookup = async () => ({ windows: [{ ...win }] });
    const { Apps } = require('../../apps.js');
    const apps = new Apps({ server, helper: { request: () => lookup() }, displays, stream: set, getSettings: () => settings });
    apps.launched.set('com.example.App', { pid: 45 });
    await apps._poll();
    const listed = () => sent.filter((m) => m.t === T.APP_WINDOWS).map((m) => m.windows.map((w) => Math.round(w.x * 1000) / 1000));
    assert.deepStrictEqual(listed(), [[0.1]], 'the PC opens the window, 10% across');

    let release = null;
    lookup = () => new Promise((resolve) => { release = resolve; });
    const held = apps._poll(); // a lookup held open
    await waitFor(() => release, 'the lookup is pending');
    Object.assign(win, { x: -480, w: 240, h: 96 }); // the window moves to the monitor, 60% across
    let releaseSource = null;
    setCaptureSources(() => new Promise((resolve) => { releaseSource = resolve; }));
    const before = started.length;
    assert.strictEqual(set.setTarget(paired.id, { mode: 'mirror', displayId: 2 }).ok, true); // the PC's own display: the monitor
    assert.deepStrictEqual(listed(), [[0.1], []], 'withdrawn as the capture restarts');
    assert.strictEqual(started.length, before, 'before the new picture starts');

    release({ windows: [{ ...win }] }); // the held lookup returns: found for the old display, not sent
    await held;
    assert.deepStrictEqual(listed(), [[0.1], []]);
    await waitFor(() => releaseSource, 'the new capture looks up its source');
    releaseSource([{ display_id: '2', id: 'screen:2:0' }]);
    await waitFor(() => st.active?.displayId === 2 && st.view.status === 'live', 'the PC captures the monitor');
    lookup = async () => ({ windows: [{ ...win }] });
    await apps._poll();
    assert.deepStrictEqual(listed(), [[0.1], [], [0.6]], 'opened again on the monitor, 60% across');
    set.emit('change'); // another change, same display: nothing withdrawn
    assert.strictEqual(listed().length, 3);
  } finally {
    close(A);
  }
});

async function attachIpad(A, slot) {
  const name = `iPad ${slot}`;
  const paired = await pairPhone(A, { name, os: P.OS.IOS });
  paired.client.close();
  const { client, reply } = await hello(A.port, { ...paired, name, os: P.OS.IOS });
  assert.strictEqual(reply.t, T.WELCOME);
  return { id: paired.id, client };
}

const extraChoice = (d) => ({ mode: 'mirror', displayId: d.id, displaySlot: d.extra, displayInstance: d.extraInstance });
const grantFor = (client, st) => client.until((m) => m.t === T.STREAM_INPUT && m.on &&
  Number.isSafeInteger(m.inputEpoch) && m.inputEpoch === st.inputGrant?.inputEpoch);
const sendInput = (client, grant, t) => client.send({ t, x: 0.25, y: 0.75, session: grant.session, inputEpoch: grant.inputEpoch });

test('added displays require a current guarded Mesh helper and never hide ambiguity from capture selection', async () => {
  const A = await node('A');
  try {
    const { set, settings, displays, helper, displayCommands, makeDirectDisplays, nativeDisplays,
      screen, setProbeReply, setCaptureSources, makeWebCap, webSourceFor } = receiveFixture(A, { realDisplays: true });
    settings.sharing.on = true;
    settings.virtuals = [{ slot: 1, width: 1280, height: 720 }];
    const direct = makeDirectDisplays();
    await direct.applyVirtual();
    assert.deepStrictEqual(displayCommands, []);
    assert.deepStrictEqual(direct.wantedExtras(), []);
    assert.deepStrictEqual(direct.list().map((d) => d.id), [1]);
    assert.strictEqual(Picks.viewerPick({ displayId: 101 }, direct.list()).ok, false);
    const picked = Picks.viewerPick({ displayId: 1 }, direct.list());
    settings.sharing.displayId = picked.displayId;
    assert.strictEqual(direct.target().id, picked.displayId);

    helper.proc = null;
    await displays.applyVirtual();
    assert.deepStrictEqual(displayCommands, []);
    helper.proc = {};
    setProbeReply(new Error('helper: virtualDisplaySlots timed out'));
    await displays.applyVirtual();
    assert.strictEqual(displays.extraDisplay(1), null);
    assert.ok(displays.viewerOffer(true).meshSlots.every((row) => row.selectable), 'a timeout still permits retry');
    setProbeReply({ maxSlot: 4 }); // Older binary advertised slots without a guarded capability.
    await displays.applyVirtual();
    await displays.applyVirtual();
    assert.strictEqual(displays.extraDisplay(1), null);
    assert.deepStrictEqual(displayCommands, Array.from({ length: 2 }, () => ['virtualDisplaySlots', undefined]));
    const unsupported = displays.viewerOffer(true);
    assert.strictEqual(unsupported.meshSlots.length, 4);
    assert.ok(unsupported.meshSlots.every((row) => !row.selectable));
    assert.ok(Spaces.desktopCatalog(null, null, unsupported.named, unsupported).displays
      .filter((row) => row.slot).every((row) => !row.selectable));
    assert.strictEqual(Picks.scopedChoice({ displaySlot: 2 }, unsupported, []), null);
    let saves = 0;
    assert.strictEqual(await displays.startViewerSlot(2, () => saves++, {}), null);
    assert.strictEqual(saves, 0);
    assert.deepStrictEqual(settings.virtuals.map((row) => row.slot), [1]);
    helper.proc = {};
    setProbeReply({ maxSlot: 4, guardedInput: true });

    const st = set.first;
    const target = displays.target();
    const unnamed = { display_id: '', id: 'screen:unnamed:0' };
    const exact = { display_id: '1', id: 'screen:1:0' };
    const request = helper.request.bind(helper);
    const late = { ...screen.getPrimaryDisplay(), id: 101 };
    let finishCreate;
    helper.request = (cmd, args) => cmd === 'createDisplay'
      ? new Promise((resolve) => { finishCreate = () => resolve({ displayId: late.id, instance: args.instance }); })
      : request(cmd, args);
    setCaptureSources(() => [unnamed]);
    assert.strictEqual(await st._source(target), unnamed, 'legacy single-display fallback');
    const apply = displays.applyVirtual();
    await waitFor(() => finishCreate, 'a slot is pending before it appears in Electron');
    assert.strictEqual(displays.unnamedSourceFence(target), null);
    await assert.rejects(st._source(target), { code: 'UNVERIFIED_DISPLAY' });
    setCaptureSources(() => [unnamed, exact]);
    assert.strictEqual(await st._source(target), exact, 'exact display IDs work during a slot transition');
    finishCreate();
    await apply;
    assert.strictEqual(displays.extraDisplay(1), null, 'Electron missed the enumeration deadline');
    setCaptureSources(() => [unnamed]);
    await assert.rejects(st._source(target), { code: 'UNVERIFIED_DISPLAY' });
    setCaptureSources(() => [unnamed, exact]);
    assert.strictEqual(await st._source(target), exact, 'exact IDs still work after the deadline');

    let finishDestroy;
    helper.request = (cmd, args) => cmd === 'destroyDisplay'
      ? new Promise((resolve) => { finishDestroy = resolve; })
      : request(cmd, args);
    settings.virtuals = [];
    const remove = displays.applyVirtual();
    await waitFor(() => finishDestroy, 'the slot is retiring');
    nativeDisplays.set(1, late);
    screen.emit('display-added', {}, late);
    assert.deepStrictEqual(displays.list().map((d) => d.id), [1]);
    assert.strictEqual(await st._source(target), exact, 'the unaffected exact ID still works during retirement');
    setCaptureSources(() => [unnamed]);
    await assert.rejects(st._source(target), { code: 'UNVERIFIED_DISPLAY' });
    finishDestroy();
    await remove;
    assert.strictEqual(displays.byId(late.id), null, 'native acknowledgment cannot promote a lingering slot');
    assert.strictEqual(displays.unnamedSourceFence(target), null);
    nativeDisplays.delete(1);
    screen.emit('display-removed', {}, late);
    await waitFor(() => displays.unnamedSourceFence(target) != null, 'Electron reconciled the removal');
    assert.strictEqual(await st._source(target), unnamed);
    const screenPicker = meshWebPicker(displays, settings);
    const webCap = makeWebCap({ unnamedSourceFence: screenPicker.unnamedSourceFence, worklet: '' });
    webCap.active = { displayBinding: { target: () => screenPicker.target(target.id) } };
    assert.strictEqual((await webSourceFor()).video, unnamed);
    assert.strictEqual(webCap.viewTarget().id, target.id, 'the exact unnamed source grants input its matching target');
    setCaptureSources(() => [unnamed, { display_id: '', id: 'screen:ambiguous:0' }]);
    webCap.active = { displayBinding: { target: () => screenPicker.target(target.id) } };
    assert.deepStrictEqual(await webSourceFor(), {});
    assert.strictEqual(webCap.viewTarget(), null);
    setCaptureSources(() => [unnamed]);
  } finally {
    close(A);
  }
});

test('a destroy timeout keeps an unseen slot fenced through retry and helper relaunch', async () => {
  const A = await node('A');
  try {
    const { settings, displays, helper, nativeDisplays, screen } = receiveFixture(A, { realDisplays: true });
    const target = displays.target();
    const late = { ...screen.getPrimaryDisplay(), id: 101 };
    const show = () => {
      nativeDisplays.set(1, late);
      screen.emit('display-added', {}, late);
    };
    const removeFromInventory = () => {
      nativeDisplays.delete(1);
      screen.emit('display-removed', {}, late);
    };
    const request = helper.request.bind(helper);
    const creates = [];
    const destroys = [];
    helper.request = (cmd, args) => {
      if (cmd === 'createDisplay') {
        creates.push(args);
        return Promise.resolve({ instance: args.instance, displayId: late.id });
      }
      if (cmd === 'destroyDisplay') return new Promise((resolve, reject) => {
        destroys.push({ args, process: helper.proc, resolve, reject });
      });
      return request(cmd, args);
    };
    displays._waitForDisplay = async () => {}; // The preceding test exercises the real deadline.
    settings.sharing.on = true;
    const config = { slot: 1, width: 1280, height: 720 };
    settings.virtuals = [config];
    await displays.applyVirtual();
    settings.virtuals = [];
    const removal = displays.applyVirtual();
    await waitFor(() => destroys.length === 1, 'first native destroy');
    destroys[0].reject(new Error('helper: destroyDisplay timed out'));
    await removal;
    assert.strictEqual(displays.unnamedSourceFence(target), null);
    await waitFor(() => destroys.length === 2, 'automatic retry of native destroy', 3000);
    assert.deepStrictEqual(destroys[0].args, { slot: 1, instance: creates[0].instance });
    assert.deepStrictEqual(destroys[1].args, destroys[0].args);
    assert.strictEqual(destroys[1].process, destroys[0].process);
    destroys[1].reject(new Error('helper: destroyDisplay timed out'));
    await displays.applying;
    assert.strictEqual(displays.retirementTimer, null, 'no further automatic retry after the second timeout');
    const retry = displays.applyVirtual();
    await waitFor(() => destroys.length === 3, 'a new apply can retry native destroy');
    assert.deepStrictEqual(destroys[2].args, destroys[0].args);
    destroys[2].resolve({ displayId: late.id });
    await retry;
    assert.strictEqual(displays.unnamedSourceFence(target), null, 'an absent snapshot before a late add is inconclusive');
    show();
    assert.strictEqual(displays.byId(late.id), null, 'a late add after the acknowledgment is still quarantined');
    removeFromInventory();
    await waitFor(() => displays.unnamedSourceFence(target) != null, 'native and Electron retirement agree');

    settings.virtuals = [config];
    await displays.applyVirtual();
    settings.virtuals = [];
    const oldDestroy = displays.applyVirtual();
    await waitFor(() => destroys.length === 4, 'destroy pending on the old helper');
    helper.proc = null;
    helper.emit('exit', 0);
    helper.proc = {};
    settings.virtuals = [config];
    const relaunch = displays.applyVirtual();
    assert.strictEqual(displays.unnamedSourceFence(target), null);
    show();
    assert.strictEqual(displays.byId(late.id), null, 'helper exit leaves its late ID quarantined');
    removeFromInventory();
    destroys[3].resolve({ displayId: late.id });
    await oldDestroy;
    await relaunch;
    assert.strictEqual(creates.length, 3);
    assert.strictEqual(destroys.length, 4, 'the old request is never retried on the replacement helper');
    screen.emit('display-removed', {}, late); // A delayed old removal arrives before the new add.
    helper.emit('event', 'displayTerminated', creates[1]);
    show();
    assert.strictEqual(displays.extraDisplay(1)?.extraInstance, creates[2].instance);
    assert.strictEqual(displays.target().id, target.id);
  } finally {
    close(A);
  }
});

test('late and duplicate removals of a reused ID leave the unseen retirement fenced', async () => {
  for (const firstVisible of [true, false]) {
    const A = await node('A');
    try {
      const { set, settings, displays, helper, nativeDisplays, screen, makeDisplay, setCaptureSources } =
        receiveFixture(A, { realDisplays: true });
      const target = displays.target();
      const old = makeDisplay(101, 1280, 720, -1280, 0);
      const late = makeDisplay(101, 2560, 1440, -2560, 0);
      const exact = { display_id: '1', id: 'screen:1:0' };
      const unnamed = { display_id: '', id: 'screen:unnamed:0' };
      const createInstances = [];
      const request = helper.request.bind(helper);
      helper.request = async (cmd, args) => {
        if (cmd === 'createDisplay') {
          if (firstVisible && !createInstances.length) nativeDisplays.set(1, old);
          createInstances.push(args.instance);
          return { displayId: late.id, instance: args.instance, bounds: { width: args.width, height: args.height },
            pixelWidth: args.width, pixelHeight: args.height,
            pixelModes: args.width === 1280 ? ['1280x720', '1920x1080'] : ['2560x1440'] };
        }
        if (cmd === 'destroyDisplay') {
          nativeDisplays.delete(1); // Electron's removal callback can lag this inventory change.
          return { displayId: late.id };
        }
        return request(cmd, args);
      };
      displays._waitForDisplay = async () => {};
      settings.sharing.on = true;
      for (const panel of [old, late]) {
        settings.virtuals = [{ slot: 1, ...panel.size }];
        await displays.applyVirtual();
        settings.virtuals = [];
        await displays.applyVirtual();
      }
      assert.notStrictEqual(createInstances[0], createInstances[1]);
      const retiring = firstVisible ? [createInstances[1]] : createInstances;
      assert.deepStrictEqual([...displays.retiringExtras].map((x) => x.instance), retiring);
      for (let i = 0; i < 2; i++) screen.emit('display-removed', {}, old);
      screen.emit('display-added', {}, old); // A stale add without inventory presence is also inconclusive.
      helper.emit('event', 'displayTerminated', { slot: 1, instance: createInstances[0], displayId: late.id });
      assert.deepStrictEqual([...displays.retiringExtras].map((x) => x.instance), retiring);
      assert.strictEqual(displays.unnamedSourceFence(target), null);
      setCaptureSources(() => [unnamed, exact]);
      assert.strictEqual(await set.first._source(target), exact);
      setCaptureSources(() => [unnamed]);
      await assert.rejects(set.first._source(target), { code: 'UNVERIFIED_DISPLAY' });

      nativeDisplays.set(1, late);
      screen.emit('display-added', {}, late);
      screen.emit('display-removed', {}, late); // A duplicate cannot override the current inventory.
      assert.deepStrictEqual(displays.list().map((d) => d.id), [target.id]);
      assert.strictEqual(displays.unnamedSourceFence(target), null);
      nativeDisplays.delete(1);
      screen.emit('display-removed', {}, late);
      assert.strictEqual(displays.retiringExtras.size, 0);
      assert.strictEqual(await set.first._source(target), unnamed);
    } finally {
      close(A);
    }
  }
});

test('a reused ID still showing the older allocation cannot publish or discharge its replacement', async () => {
  for (const { width, height, scaled, afterReply } of [
    { width: 2560, height: 1440 }, // Outside the older allocation's offered modes.
    { width: 1280, height: 720 }, // Same default mode.
    { width: 1920, height: 1080, scaled: true }, // The old panel changes mode while create is pending.
    { width: 1920, height: 1080, scaled: true, afterReply: true }, // The old mode first arrives after the reply.
  ]) {
    const A = await node('A');
    try {
      const { set, settings, displays, helper, nativeDisplays, screen, makeDisplay, setCaptureSources } =
        receiveFixture(A, { realDisplays: true });
      const target = displays.target();
      const exact = { display_id: String(target.id), id: 'screen:1:0' };
      const unnamed = { display_id: '', id: 'screen:unnamed:0' };
      const old = makeDisplay(101, 1280, 720, -1280, 0);
      const next = makeDisplay(101, width, height, -width, 0);
      const stale = scaled ? { ...next, label: old.label } : old;
      const distinct = width === 2560;
      const request = helper.request.bind(helper);
      let confirmReplacement;
      helper.request = async (cmd, args) => {
        if (cmd === 'destroyDisplay') return { displayId: old.id };
        if (cmd !== 'createDisplay') return request(cmd, args);
        const reply = { displayId: old.id, instance: args.instance, bounds: { width: args.width, height: args.height },
          pixelWidth: args.width, pixelHeight: args.height,
          pixelModes: args.width === 1280 ? ['1280x720', '1920x1080'] : [`${args.width}x${args.height}`] };
        if (args.name === 'replacement') return new Promise((resolve) => { confirmReplacement = () => resolve(reply); });
        return reply;
      };
      settings.sharing.on = true;
      settings.virtuals = [{ slot: 1, ...old.size }];
      const initial = displays.applyVirtual();
      await waitFor(() => displays.extras.get(1)?.cancelWait, 'the old allocation is awaiting enumeration');
      settings.virtuals = [];
      await displays.applyVirtual();
      await initial;

      settings.virtuals = [{ slot: 1, ...next.size, name: 'replacement' }];
      const replacement = displays.applyVirtual();
      await waitFor(() => confirmReplacement, 'the replacement create is pending');
      if (afterReply) {
        confirmReplacement();
        await waitFor(() => displays.extras.get(1)?.cancelWait, 'the replacement reply arrived before Electron');
        nativeDisplays.set(1, stale);
        screen.emit('display-added', {}, stale);
      } else {
        nativeDisplays.set(1, old);
        screen.emit('display-added', {}, old);
        if (scaled) {
          nativeDisplays.set(1, stale);
          screen.emit('display-metrics-changed', {}, stale);
        }
        confirmReplacement();
      }
      await replacement;
      assert.strictEqual(displays.extraDisplay(1), null, 'the existing inventory entry cannot publish the new slot');
      assert.ok([...displays.retiringExtras][0].observedPixels.has(`${stale.size.width}x${stale.size.height}`));

      settings.virtuals = [];
      await displays.applyVirtual();
      if (!afterReply) nativeDisplays.delete(1);
      screen.emit('display-removed', {}, stale);
      assert.strictEqual(displays.unnamedSourceFence(target), null, 'the older removal leaves the replacement fenced');
      setCaptureSources(() => [exact]);
      assert.strictEqual(await set.first._source(target), exact);
      setCaptureSources(() => [unnamed]);
      await assert.rejects(set.first._source(target), { code: 'UNVERIFIED_DISPLAY' });

      nativeDisplays.set(1, next);
      screen.emit('display-added', {}, next);
      screen.emit('display-removed', {}, stale); // A late old callback cannot supersede the inventory.
      assert.strictEqual(displays.byId(next.id), null, 'a late replacement cannot enter the ordinary picker');
      nativeDisplays.delete(1);
      screen.emit('display-removed', {}, next);
      if (!distinct) {
        assert.strictEqual(displays.unnamedSourceFence(target), null, 'overlapping modes cannot resolve the conflicting lifetimes');
      } else {
        assert.strictEqual(await set.first._source(target), unnamed);
      }
    } finally {
      close(A);
    }
  }
});

test('a distinguishable replacement is selectable in either create reply order', async () => {
  for (const beforeReply of [true, false]) {
    const A = await node('A');
    try {
      const { settings, displays, helper, nativeDisplays, screen, makeDisplay } =
        receiveFixture(A, { realDisplays: true });
      const id = 101;
      const replacement = makeDisplay(id, 2560, 1440, -2560, 0);
      const request = helper.request.bind(helper);
      let confirmReplacement, replacementInstance;
      helper.request = async (cmd, args) => {
        if (cmd === 'destroyDisplay') return { displayId: id };
        if (cmd !== 'createDisplay') return request(cmd, args);
        const { instance, width, height } = args;
        const reply = { displayId: id, instance, bounds: { width, height }, pixelWidth: width, pixelHeight: height,
          pixelModes: width === 1280 ? ['1280x720', '1920x1080'] : ['2560x1440'] };
        if (width === 1280) return reply;
        replacementInstance = instance;
        return new Promise((resolve) => { confirmReplacement = () => resolve(reply); });
      };
      settings.sharing.on = true;
      settings.virtuals = [{ slot: 1, width: 1280, height: 720 }];
      const initial = displays.applyVirtual();
      await waitFor(() => displays.extras.get(1)?.cancelWait, 'the old allocation is awaiting enumeration');
      settings.virtuals = [];
      await displays.applyVirtual();
      await initial;

      settings.virtuals = [{ slot: 1, ...replacement.size }];
      const apply = displays.applyVirtual();
      await waitFor(() => confirmReplacement, 'the replacement create is pending');
      if (!beforeReply) {
        confirmReplacement();
        await waitFor(() => displays.extras.get(1)?.cancelWait, 'the reply arrived before Electron');
      }
      nativeDisplays.set(1, replacement);
      screen.emit('display-added', {}, replacement);
      if (beforeReply) {
        assert.strictEqual(displays.byId(id), null, 'the pending observation stays out of the picker');
        confirmReplacement();
      }
      await apply;
      assert.strictEqual(displays.extraDisplay(1)?.extraInstance, replacementInstance,
        `the replacement is selectable when Electron arrives ${beforeReply ? 'before' : 'after'} the reply`);
    } finally {
      close(A);
    }
  }
});

test('a helper exit before the create reply permits only an exactly verified replacement', async () => {
  const A = await node('A');
  try {
    const { set, settings, displays, helper, nativeDisplays, screen, makeDisplay, setCaptureSources } =
      receiveFixture(A, { realDisplays: true });
    const target = displays.target();
    const oldProcess = helper.proc;
    const extend = makeDisplay(9, 1920, 1080, 1512, 0);
    const replacement = makeDisplay(101, 1280, 720, -1280, 0);
    const unknown = makeDisplay(102, 1280, 720, 1512, 0);
    const request = helper.request.bind(helper);
    const creates = [];
    let extendCreates = 0;
    let rejectCreate;
    helper.request = (cmd, args) => {
      if (cmd !== 'createDisplay') return request(cmd, args);
      if (!args.slot) {
        extendCreates++;
        nativeDisplays.set(0, extend);
        screen.emit('display-added', {}, extend);
        return Promise.resolve({ displayId: extend.id });
      }
      creates.push(args);
      if (helper.proc === oldProcess) return new Promise((_, reject) => { rejectCreate = reject; });
      return Promise.resolve({ displayId: replacement.id, instance: args.instance });
    };
    settings.sharing.on = true;
    settings.virtual = { enabled: true, width: 1920, height: 1080 };
    settings.virtuals = [{ slot: 1, width: 1280, height: 720 }];
    const interrupted = displays.applyVirtual();
    await waitFor(() => rejectCreate, 'the old helper has a pending create');
    assert.strictEqual(displays.virtualTarget()?.id, extend.id);
    helper.proc = null;
    rejectCreate(new Error('helper exited')); // MeshHelper rejects pending requests before emitting exit.
    helper.emit('exit', 1);
    await interrupted;
    nativeDisplays.delete(0);
    screen.emit('display-removed', {}, extend);

    nativeDisplays.set(2, unknown);
    screen.emit('display-added', {}, unknown);
    screen.emit('display-added', {}, screen.getPrimaryDisplay()); // Duplicate ordinary-display notification.
    assert.deepStrictEqual(displays.list().map((d) => d.id), [target.id]);
    assert.strictEqual(displays.unnamedSourceFence(target), null);
    helper.proc = {};
    const recover = displays.applyVirtual();
    await waitFor(() => creates.length === 2, 'the replacement helper is asked to recreate the slot');
    assert.strictEqual(displays.extraDisplay(1), null, 'the helper reply alone cannot publish the slot');
    nativeDisplays.set(1, replacement);
    screen.emit('display-added', {}, replacement);
    await recover;
    await displays.applyVirtual();
    helper.emit('event', 'displayTerminated', { ...creates[0], displayId: unknown.id });
    screen.emit('display-removed', {}, replacement); // The current inventory still contains the replacement.
    const extra = displays.extraDisplay(1);
    assert.strictEqual(extra?.extraInstance, creates[1].instance);
    assert.deepStrictEqual(displays.list().map((d) => d.id), [target.id, extend.id, replacement.id]);
    assert.strictEqual(displays.virtualTarget()?.id, extend.id);
    assert.strictEqual(displays.target()?.id, extend.id);
    assert.strictEqual(extendCreates, 2, 'the second apply reuses the current helper’s Extend display');
    assert.strictEqual(displays.unnamedSourceFence(target), null);

    const exact = { display_id: String(target.id), id: 'screen:1:0' };
    const exactExtend = { display_id: String(extend.id), id: 'screen:9:0' };
    const exactReplacement = { display_id: String(replacement.id), id: 'screen:101:0' };
    setCaptureSources(() => [exact, exactExtend, exactReplacement]);
    assert.strictEqual(await set.first._source(target), exact);
    assert.strictEqual(await set.first._source(displays.virtualTarget()), exactExtend);
    assert.strictEqual(await set.first._source(extra), exactReplacement);

    settings.virtuals = [];
    await displays.applyVirtual();
    nativeDisplays.delete(2);
    screen.emit('display-removed', {}, unknown);
    assert.deepStrictEqual(displays.list().map((d) => d.id), [target.id, extend.id]);
    assert.strictEqual(displays.unnamedSourceFence(target), null, 'the old unknown allocation is still unresolved');
  } finally {
    close(A);
  }
});

test('selected iPad keeps legacy input on Default, requires epochs across slots, and restores ordinary controls', async () => {
  const A = await node('A');
  try {
    const { set, settings, displays, helper, injected, ipcMain } = receiveFixture(A, { realDisplays: true });
    settings.sharing.on = true;
    settings.virtual = { enabled: true, width: 1920, height: 1080 };
    settings.virtuals = [1, 2].map((slot) => ({ slot, width: 1280, height: 720 }));
    await displays.applyVirtual();
    const { id, client } = await attachIpad(A, 1);
    const st = set.byId.get(id);
    assert.strictEqual(A.hub.selectedId, id);
    accept(client, false);
    await client.until((m) => m.t === T.STREAM_INPUT && m.on && !Object.hasOwn(m, 'inputEpoch'));
    await displays.applying;
    assert.strictEqual(st.scopedScreen, false);
    assert.strictEqual(displays.override.width, 1366);

    const unselected = await attachIpad(A, 2);
    const unselectedStream = set.byId.get(unselected.id);
    const [one, two] = [1, 2].map((slot) => displays.extraDisplay(slot));
    set.setTarget(unselected.id, extraChoice(one));
    set.setTarget(unselected.id, { mode: 'default' });
    assert.strictEqual(unselectedStream.scopedScreen, true);
    assert.strictEqual(displays.override.width, 1366, 'the other stream cannot release the selected stream’s override');

    const legacyClick = () => client.send({ t: T.IN_DOWN, x: 0.5, y: 0.25 });
    legacyClick();
    await waitFor(() => injected.at(-1)?.ev?.t === T.IN_DOWN, 'legacy input applies on ordinary Extend');
    assert.deepStrictEqual(injected.at(-1).bounds, displays.virtualBounds());
    for (const extra of [one, two]) {
      assert.strictEqual(set.setTarget(id, extraChoice(extra)).ok, true);
      assert.strictEqual(displays.override, null, 'slot assignment releases the previous Extend override');
      assert.strictEqual(injected.at(-1).op, 'releaseAll');
      await waitFor(() => st.viewedDisplay()?.id === extra.id, 'legacy viewer receives the extra display');
      assert.strictEqual(st.inputGrant, null);
      const count = injected.length;
      const delivered = new Promise((resolve) => st.peer.once(`t:${T.IN_DOWN}`, resolve));
      legacyClick();
      await delivered;
      assert.strictEqual(injected.length, count, 'old untagged input cannot follow this socket onto another slot');
    }

    accept(client);
    const grant = await grantFor(client, st);
    const helperProcess = helper.proc;
    helper.proc = {};
    const count = injected.length;
    const delivered = new Promise((resolve) => st.peer.once(`t:${T.IN_DOWN}`, resolve));
    sendInput(client, grant, T.IN_DOWN);
    await delivered;
    assert.strictEqual(injected.length, count, 'epochs cannot authorize input against an unprobed helper');
    helper.proc = helperProcess;
    ipcMain.emit('removeVirtual', {}, 2);
    await displays.applying;
    assert.strictEqual(st.active, null);
    assert.strictEqual(st.scopedScreen, true, 'removal retains per-device Off');
    set.setTarget(id, { mode: 'default' });
    assert.strictEqual(st.scopedScreen, false, 'explicit Default restores the selected viewer’s ordinary controls');
    const restored = await grantFor(client, st);
    assert.strictEqual(st.active.displayId, displays.virtualId);
    assert.ok(restored.inputEpoch > grant.inputEpoch);
  } finally {
    close(A);
  }
});

test('added-slot desktop switches stay bound to the authenticated viewer’s input grant through commit', async () => {
  const A = await node('A');
  try {
    const { set, settings, displays, helper } = receiveFixture(A, { realDisplays: true });
    settings.sharing.on = true;
    settings.virtuals = [{ slot: 1, width: 1280, height: 720 }];
    await displays.applyVirtual();
    const { id, client } = await attachIpad(A, 1);
    const st = set.byId.get(id);
    const extra = displays.extraDisplay(1);
    assert.strictEqual(set.setTarget(id, extraChoice(extra)).ok, true);
    accept(client, false);
    await waitFor(() => st.viewedDisplay()?.id === extra.id, 'the view-only iPad has a live picture');
    assert.strictEqual(st.inputGrant, null);

    const services = readFileSync(require.resolve('../services.js'), 'utf8');
    const wiring = services.slice(services.indexOf('  const desktopReply ='), services.indexOf('  const spaceLook ='));
    const { screenSpaceListen } = loadServices();
    runInNewContext(wiring, { screenReply: require('../../input.js').screenReply, SpaceSwitch, P, helper, stream: set, meshHub: A.hub, s: () => settings, kvm: null, screenSpaceListen });

    let holdArm = false;
    let finishArm;
    const calls = [];
    helper.request = async (cmd, args) => {
      calls.push(cmd);
      if (cmd === 'spacesLook') return { ax: true, composed: true, spans: false,
        displays: [{ uuid: 'EXTRA', cgId: extra.id, current: '10', spaces: ['10', '11'] }] };
      if (cmd === 'spacesSwitch') {
        assert.strictEqual(args.displayId, extra.id);
        const armed = { phase: 'armed', token: args.token };
        return holdArm ? new Promise((resolve) => { finishArm = () => resolve(armed); }) : armed;
      }
      assert.ok(cmd === 'spacesAbort' || cmd === 'spacesCommit', cmd);
    };
    const switchDesktop = (viewer = client) => {
      const start = viewer.inbox.length;
      viewer.send({ t: T.SCREEN_SPACE, dir: 'next', displayId: String(extra.id) });
      return viewer.until((m) => m.t === T.SCREEN_SPACE_RESULT && viewer.inbox.indexOf(m) >= start);
    };

    assert.strictEqual((await switchDesktop()).ok, false, 'a live view without input cannot switch');
    assert.deepStrictEqual(calls, []);

    const phone = await pairPhone(A, { name: 'Android', os: P.OS.ANDROID });
    await helloPhone(phone.client, phone);
    phone.client.send({ t: T.SCREEN_POLICY, accept: true, displayPicker: true, inputEpoch: true });
    const android = set.byId.get(phone.id);
    assert.ok(set.setTarget(phone.id, extraChoice(extra)).ok);
    await waitFor(() => android.viewedDisplay()?.id === extra.id, 'Android has the same added-slot picture');
    assert.strictEqual(set.hasScreenGrant(android), false, 'the picker advertises no desktop grant');
    assert.strictEqual((await switchDesktop(phone.client)).ok, false);
    assert.deepStrictEqual(calls, []);
    assert.strictEqual(set.viewerOffer(android).offerDisplays, true, 'display choices are still available');

    accept(client);
    const grant = await grantFor(client, st);
    assert.strictEqual(set.hasScreenGrant(st), true);
    const committed = await switchDesktop();
    assert.strictEqual(committed.ok, true, JSON.stringify({ committed, calls }));
    assert.deepStrictEqual(calls.splice(0), ['spacesLook', 'spacesSwitch', 'spacesCommit']);

    holdArm = true;
    const pending = switchDesktop();
    await waitFor(() => finishArm, 'the next switch is waiting for the helper');
    helper.emit('event', 'screenInputLocal', { epoch: grant.inputEpoch });
    const renewed = await grantFor(client, st);
    assert.strictEqual(renewed.session, grant.session, 'the picture stayed on the same capture');
    assert.ok(renewed.inputEpoch > grant.inputEpoch);
    finishArm();
    assert.strictEqual((await pending).why, 'stale');
    assert.deepStrictEqual(calls.splice(0), ['spacesLook', 'spacesSwitch', 'spacesAbort']);
    set.lockInput(true);
    assert.strictEqual(set.hasScreenGrant(st), false);
    assert.strictEqual((await switchDesktop()).ok, false);
    assert.deepStrictEqual(calls, []);
  } finally {
    close(A);
  }
});

test('four authenticated iPads receive and control the four added virtual displays independently', async () => {
  const A = await node('A');
  try {
    const { set, settings, displays, started, injected, sourceFor, ipcMain } = receiveFixture(A, { realDisplays: true });
    settings.sharing.on = true;
    for (let slot = 1; slot <= 5; slot++) {
      ipcMain.emit('addVirtual', {}, { width: 640 + slot * 160, height: 480 + slot * 90 });
    }
    assert.deepStrictEqual(settings.virtuals.map(({ slot }) => slot), [1, 2, 3, 4], 'the renderer can configure exactly four slots');
    settings.virtuals[1].hiDPI = true;
    await displays.applying;

    const viewers = [];
    for (const { slot } of settings.virtuals) {
      const { id, client } = await attachIpad(A, slot);
      const st = set.byId.get(id);
      const display = displays.extraDisplay(slot);
      ipcMain.emit('setStreamTarget', {}, { id, choice: extraChoice(display) });
      assert.deepStrictEqual(st.choice, { mode: 'mirror', extra: slot });
      accept(client);
      const grant = await grantFor(client, st);
      viewers.push({ id, client, st, display, grant });
      assert.ok(started.some(([peer, session, src]) => peer === id && grant.session === session && src === `screen:${display.id}:0`));
      assert.strictEqual(st.viewedDisplay().id, display.id, 'Spaces uses the display being captured for this iPad');
      assert.strictEqual((await sourceFor(st.win.webContents)).video.display_id, String(display.id));
    }
    assert.deepStrictEqual(await sourceFor({ id: -1 }), {}, 'an unregistered window cannot receive another stream');
    assert.strictEqual(new Set(viewers.map(({ grant }) => grant.inputEpoch)).size, 4);
    assert.strictEqual(A.hub.select(viewers.at(-1).id), true);
    for (const { client, st, display, grant } of viewers) {
      const count = injected.length;
      sendInput(client, grant, T.IN_DOWN);
      await waitFor(() => injected.length > count && injected.at(-1).ev?.t === T.IN_DOWN, 'exact-slot click');
      assert.deepStrictEqual(injected.at(-1).bounds, display.bounds, 'point-space bounds, including the display origin');
      assert.deepStrictEqual(injected.at(-1).ev, { t: T.IN_DOWN, x: 0.25, y: 0.75, b: 0 });
      assert.deepStrictEqual(injected.at(-1).virtualDisplay, { slot: display.extra, id: display.id, instance: display.extraInstance });
      assert.strictEqual(injected.at(-1).meshScreen, grant.inputEpoch);
      sendInput(client, grant, T.IN_UP);
      await waitFor(() => injected.at(-1).ev?.t === T.IN_UP, 'pointer release');
      assert.strictEqual(st.session, grant.session);
    }

    const [first, ...otherViewers] = viewers;
    for (const loseWindow of [
      (win) => win.webContents.emit('render-process-gone', {}, { reason: 'crashed' }),
      (win) => win.destroy(),
    ]) {
      sendInput(first.client, first.grant, T.IN_DOWN);
      await waitFor(() => injected.at(-1)?.ev?.t === T.IN_DOWN, 'hold input before window loss');
      const win = first.st.win;
      loseWindow(win);
      assert.strictEqual(first.st.win, null);
      assert.strictEqual(first.st.active, null);
      assert.strictEqual(first.st.inputGrant, null);
      assert.strictEqual(injected.at(-1).op, 'releaseAll', 'window loss releases held input synchronously');
      assert.deepStrictEqual(await sourceFor(win.webContents), {});
      const count = injected.length;
      const delivered = new Promise((resolve) => first.st.peer.once(`t:${T.IN_DOWN}`, resolve));
      sendInput(first.client, first.grant, T.IN_DOWN);
      await delivered;
      assert.strictEqual(injected.length, count, 'stale input is denied during the retry delay');
      const fresh = await grantFor(first.client, first.st);
      assert.ok(fresh.session > first.grant.session && fresh.inputEpoch > first.grant.inputEpoch);
      assert.notStrictEqual(first.st.win, win);
      first.grant = fresh;
    }
    first.client.send({ t: T.SCREEN_CTL, share: false, close: true });
    await waitFor(() => first.st.active === null && first.st.inputGrant === null, 'the first iPad closes only its own stream');
    for (const { st, grant } of otherViewers) {
      assert.strictEqual(st.session, grant.session);
      assert.strictEqual(st.inputGrant.inputEpoch, grant.inputEpoch);
    }
  } finally {
    close(A);
  }
});

test('slot retirement rejects stale grants and keeps a removed assignment off when an ID is reused', async () => {
  const A = await node('A');
  try {
    const { set, settings, displays, helper, injected, stopped, displayCommands, slotIds, removeDisplay, setProbeReply, ipcMain } =
      receiveFixture(A, { realDisplays: true });
    settings.virtuals = [1, 2].map((slot) => ({ slot, width: 1280, height: 720 }));
    settings.sharing.on = true;
    setProbeReply(new Error('unknown cmd virtualDisplaySlots'));
    await displays.applyVirtual();
    await displays.applyVirtual();
    assert.deepStrictEqual(displayCommands, [['virtualDisplaySlots', undefined]]);
    assert.strictEqual(displays.extraDisplay(1), null);
    helper.proc = null;
    helper.emit('exit');

    helper.proc = {};
    setProbeReply({ maxSlot: 4, guardedInput: true });
    await displays.applyVirtual();
    const { id, client } = await attachIpad(A, 1);
    const st = set.byId.get(id);
    const oldDisplay = displays.extraDisplay(1);
    set.setTarget(id, extraChoice(oldDisplay));
    accept(client);
    const oldGrant = await grantFor(client, st);
    const expectNoClick = async (grant) => {
      const count = injected.length;
      const delivered = new Promise((resolve) => st.peer.once(`t:${T.IN_DOWN}`, resolve));
      sendInput(client, grant, T.IN_DOWN);
      await delivered;
      assert.strictEqual(injected.length, count);
    };

    sendInput(client, oldGrant, T.IN_DOWN);
    await waitFor(() => injected.at(-1)?.ev?.t === T.IN_DOWN, 'held input before native display disappears');
    removeDisplay(1);
    assert.strictEqual(injected.at(-1).op, 'releaseAll');
    assert.strictEqual(st.viewedDisplay(), null);
    await displays.applying;
    const replacement = displays.extraDisplay(1);
    assert.strictEqual(replacement.id, oldDisplay.id, 'the fixture reuses the native display ID');
    assert.notStrictEqual(replacement.extraInstance, oldDisplay.extraInstance);
    const newGrant = await grantFor(client, st);
    assert.notStrictEqual(newGrant.inputEpoch, oldGrant.inputEpoch);
    assert.notStrictEqual(newGrant.session, oldGrant.session);
    assert.strictEqual(set.setTarget(id, extraChoice(oldDisplay)).ok, false, 'stale renderer choice');
    assert.strictEqual(set.setTarget(id, { mode: 'mirror', displayId: replacement.id }).ok, false, 'an extra choice needs its instance');
    helper.emit('event', 'displayTerminated', { slot: 1, instance: oldDisplay.extraInstance });
    assert.strictEqual(displays.extraDisplay(1).extraInstance, replacement.extraInstance);
    await expectNoClick(oldGrant);

    settings.sharing.on = false;
    set.stop('off');
    await displays.applyVirtual();
    assert.strictEqual(displays.extraDisplay(1), null);
    assert.deepStrictEqual(st.choice, { mode: 'mirror', extra: 1 }, 'Share off preserves the configured slot');
    await expectNoClick(newGrant);

    slotIds.set(1, 119);
    settings.sharing.on = true;
    await displays.applyVirtual();
    await set.restart('sharing on');
    const restarted = await grantFor(client, st);
    assert.strictEqual(st.active.displayId, 119, 'Share on follows the slot to its new native ID');
    await expectNoClick(newGrant);

    helper.proc = null;
    helper.emit('exit');
    assert.strictEqual(st.inputGrant, null);
    assert.strictEqual(st.viewedDisplay(), null);
    await expectNoClick(restarted);
    removeDisplay(1);
    removeDisplay(2);
    helper.proc = {};
    await displays.applyVirtual();
    const recovered = await grantFor(client, st);
    assert.notStrictEqual(recovered.inputEpoch, restarted.inputEpoch);
    assert.strictEqual(st.active.displayId, 119);

    const secondSlot = displays.extraDisplay(2);
    const originalSource = st._source.bind(st);
    let releaseSource;
    st._source = (target) => new Promise((resolve) => { releaseSource = () => resolve(originalSource(target)); });
    const stopCount = stopped.length;
    set.setTarget(id, extraChoice(secondSlot));
    assert.deepStrictEqual(stopped.slice(stopCount), [id], 'reassignment closes the old capture before source lookup');
    assert.strictEqual(st.inputGrant, null, 'reassignment synchronously revokes the old grant');
    await client.until((m) => m.t === T.STREAM_STOP);
    await expectNoClick(recovered);
    await waitFor(() => releaseSource, 'the new capture is waiting for its source');
    releaseSource();
    const moved = await grantFor(client, st);
    assert.strictEqual(st.active.displayId, secondSlot.id);
    st._source = originalSource;
    set.setTarget(id, extraChoice(displays.extraDisplay(1)));
    await grantFor(client, st);

    settings.sharing.on = false;
    set.stop('off');
    await displays.applyVirtual();
    ipcMain.emit('removeVirtual', {}, 1);
    settings.virtuals.push({ slot: 1, width: 1920, height: 1080 });
    slotIds.set(2, oldDisplay.id);
    slotIds.set(1, 120);
    settings.sharing.on = true;
    await displays.applyVirtual();
    await set.restart('sharing on');
    assert.strictEqual(displays.extraDisplay(2).id, oldDisplay.id);
    assert.strictEqual(st.choice.mode, 'none', 'reusing the slot number does not restore its deleted assignment');
    assert.strictEqual(st.scopedScreen, true, 'the selected iPad retains scoped controls after removal');
    assert.strictEqual(st.active, null);
    assert.strictEqual(st.inputGrant, null);
    await expectNoClick(moved);
  } finally {
    close(A);
  }
});

test('removing an added slot stops its primary assignment and the extra streams mirroring it', async () => {
  const A = await node('A');
  try {
    const { set, settings, displays, ipcMain } = receiveFixture(A, { realDisplays: true });
    settings.sharing.on = true;
    settings.virtuals = [{ slot: 1, width: 1280, height: 720 }];
    await displays.applyVirtual();
    const display = displays.extraDisplay(1);
    assert.ok(display, 'slot one is up');

    const primary = await pairPhone(A, { name: 'Primary' });
    await helloPhone(primary.client, primary);
    const mirror = await pairPhone(A, { name: 'Mirror' });
    await helloPhone(mirror.client, mirror);
    await waitFor(() => set.byId.has(primary.id) && set.byId.has(mirror.id), 'both devices have a stream');
    const primarySt = set.byId.get(primary.id);
    const mirrorSt = set.byId.get(mirror.id);
    assert.strictEqual(set.setTarget(primary.id, extraChoice(display)).ok, true);
    assert.deepStrictEqual(primarySt.choice, { mode: 'mirror', extra: 1 });
    mirrorSt.multi = true;
    assert.strictEqual(set.setTarget(mirror.id, { add: true, mode: 'mirror', displayId: String(display.id), place: 'm1' }).ok, true);
    const extra = set.extras.get(mirror.id).get(1);
    assert.deepStrictEqual(extra.choice, { mode: 'mirror', displayId: display.id, place: 'm1' });

    ipcMain.emit('removeVirtual', {}, 1);
    assert.deepStrictEqual(primarySt.choice, { mode: 'none' }, 'the primary assignment is off, as before');
    assert.strictEqual(primarySt.view.status, 'off for this device');
    assert.deepStrictEqual(extra.choice, { mode: 'none' }, 'the extra stream keeps no display id');
    assert.strictEqual(extra.view.status, 'off for this device');
    await displays.applying;
    assert.strictEqual(displays.extraDisplay(1), null);
  } finally { close(A); }
});

test('an added display made again under a new id moves the extra streams that mirror it', async () => {
  const A = await node('A');
  try {
    const { set, settings, displays, slotIds } = receiveFixture(A, { realDisplays: true });
    settings.sharing.on = true;
    settings.virtuals = [{ slot: 1, width: 1280, height: 720 }];
    await displays.applyVirtual();
    const before = displays.extraDisplay(1);
    assert.ok(before, 'slot one is up');
    const moves = [];
    displays.on('extra-moved', (from, to) => moves.push([from, to]));

    const phone = await pairPhone(A, { name: 'Mirror' });
    await helloPhone(phone.client, phone);
    await waitFor(() => set.byId.has(phone.id), 'the device has a stream');
    const base = set.byId.get(phone.id);
    base.multi = true;
    assert.strictEqual(set.setTarget(phone.id, { add: true, mode: 'mirror', displayId: String(before.id) }).ok, true);
    const extra = set.extras.get(phone.id).get(1);
    assert.deepStrictEqual(extra.choice, { mode: 'mirror', displayId: before.id });

    slotIds.set(1, before.id + 1);
    settings.virtuals = [{ slot: 1, width: 1600, height: 900 }];
    await displays.applyVirtual();
    await waitFor(() => displays.extraDisplay(1)?.id === before.id + 1, 'slot one is up again');
    assert.deepStrictEqual(moves, [[before.id, before.id + 1]], 'one move, old id to new');
    assert.deepStrictEqual(extra.choice, { mode: 'mirror', displayId: before.id + 1 }, 'the extra stream follows the id');

    settings.virtuals = [{ slot: 1, width: 1400, height: 800 }];
    await displays.applyVirtual();
    await waitFor(() => displays.extraDisplay(1)?.width === 1400, 'slot one is up with the same id');
    assert.strictEqual(moves.length, 1, 'an unchanged id is not a move');
    assert.deepStrictEqual(extra.choice, { mode: 'mirror', displayId: before.id + 1 });
  } finally { close(A); }
});

// Each case has its own loopback servers and fixture state. Share one clock
// so overlapping waits still run every application timer and assertion.
after(startClock());
describe('streams', { concurrency: 4 }, () => {
  for (const [name, fn] of tests) run(name, fn);
});
