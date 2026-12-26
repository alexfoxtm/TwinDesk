// TwinDesk — Copyright (C) 2026 inukaasith, Erdoğan Yeşil. GPL-3.0, see LICENSE.
// Two phones at once on the Mac: a stack each (Phone, bridge, windows) on a link bound to its phone, Kvm's
// `local` routed by the partner it drives, and what one phone says about itself never lands on the other.
// Run with: node mac/mesh/test/phones.test.js  (with the Mac dependencies on NODE_PATH)
'use strict';

const assert = require('assert');
const { defaultMaxListeners, EventEmitter } = require('node:events');
const { mkdtempSync, readFileSync, rmSync } = require('node:fs');
const Module = require('node:module');
const { tmpdir } = require('node:os');
const path = require('node:path');
const { runInNewContext } = require('node:vm');
const P = require('../../../shared/protocol.js');
const { Phone } = require('../../phone.js');
const { PhoneSet, PhoneDir } = require('../phones.js');
const { node, close, waitFor, pairPhone, helloPhone, rawConnect } = require('./lib/mesh.js');

const T = P.T;
const tests = [];
const test = (name, fn) => tests.push([name, fn]);

function fakeStack(log) {
  return (scoped) => {
    const phone = new Phone({ server: scoped, raw: null, discovery: { list: () => [], get: () => null }, pairing: { list: () => [] } });
    const bridge = {
      state: 'ready', via: 'usb', view: { state: 'ready' }, ready: true,
      handle(m) { log.push({ id: scoped.id, m }); },
      drivable() { return this.ready; },
      on() {},
    };
    phone.bridge = bridge;
    return { phone, bridge, views: { focused: false, shutdown() {}, on() {} } };
  };
}

test('the Mac phone stack starts with all its close listeners within the route cap', async () => {
  const A = await node('A');
  const userData = mkdtempSync(path.join(tmpdir(), 'twindesk-phone-route-'));
  let finishStartup;
  const app = Object.assign(new EventEmitter(), {
    getPath: () => userData, getVersion: () => '0.0.0-test',
    whenReady: () => ({ then: (fn) => { finishStartup = fn; } }),
  });
  const emitter = () => new EventEmitter();
  const noop = () => {};
  const electron = {
    app, clipboard: {}, ipcMain: emitter(), nativeTheme: emitter(),
    session: { fromPartition: () => ({ setDisplayMediaRequestHandler: noop }) },
  };
  const load = Module._load;
  const phoneDir = new PhoneDir(A.hub, A.server);
  const svc = {
    phoneDir,
    kvm: Object.assign(emitter(), { attachLocal: require('../kvm.js').Kvm.prototype.attachLocal }),
    helper: Object.assign(emitter(), { request: async () => ({}) }),
    clipboard: emitter(), notifs: emitter(), pcView: emitter(), pcApps: Object.assign(emitter(), { open: noop }),
    drop: emitter(), fileClip: emitter(), filesRelay: {}, smb: {}, apps: {},
    displays: {}, spaceLook: {}, sshClient: { byId: new Map() }, setSshAlias: noop,
  };
  const warnings = [];
  const onWarning = (w) => {
    if (w.name === 'MaxListenersExceededWarning' && w.emitter === svc.phone?.first.link.route) warnings.push(w.message);
  };
  process.on('warning', onWarning);
  Module._load = function (name, parent, isMain) {
    if (name === 'electron') return electron;
    const mod = load.call(this, name, parent, isMain);
    return name === './iosusb.js' && parent.filename === require.resolve('../../../shared/ios-mesh.js')
      ? { ...mod, watch: noop }
      : mod;
  };
  try {
    const mainPath = require.resolve('../main.js');
    const main = readFileSync(mainPath, 'utf8');
    const first = main.indexOf('  svc.nowPlaying =');
    assert.ok(first >= 0, 'the per-phone startup wiring is present');
    const mainRequire = Module.createRequire(mainPath);
    const { FEATURES: PAIR_FEATURES, VALUES: PAIR_VALUES } = require('../../pairsync');
    const { BleHost, BleLook } = require('../../../shared/blepipe.js');
    const { wifiQuiet } = require('../../../shared/blepolicy.js');
    const { NetLink } = require('../../../shared/netlink.js');
    const settings = {
      audio: { phoneMedia: true }, remote: { allow: true }, kvm: {},
      camera: { on: false }, rezume: { on: false }, web: { on: false },
      files: {}, keys: {}, net: {}, ui: {},
    };
    // Finish the real whenReady callback and keep its helpers in scope. Use the loopback
    // mesh in place of early boot, and stub native UI, USB discovery and update polling.
    // The per-phone signing listener registers even with the system signer off.
    const prelude = 'let actions, autoJoin, dbg, edges, lockKey, jumpKeys, rzKey, login, localsend, ' +
      'meshLayoutApi, meshView, mgr, padShare, pairSync, termNames, tray, unlocker, updates, web, quitting, proximityLock; ' +
      'app.whenReady().then(() => {\n';
    runInNewContext(prelude + main.slice(first), {
      require: mainRequire, __dirname: path.dirname(mainPath), path, process: { env: {} },
      svc, P, app, settings, modulesAtStart: ['iossign'], BleHost, BleLook, wifiQuiet, NetLink,
      hub: A.hub, mesh: A.hub.mesh, server: A.server, pairing: A.pairing, links: A.links,
      id: { macId: A.id, macName: A.name }, discovery: {}, adb: {}, phoneDir,
      PhoneSet, Phone, PhoneBridge: require('../phone-bridge.js').PhoneBridge,
      PhoneViews: require('../../phoneview.js').PhoneViews, PhoneDrive: require('../../phonedrive.js').PhoneDrive,
      PAIR_FEATURES, PAIR_VALUES, consent: {}, devctl: { local: {} }, store: { saveSettings: noop },
      CL: require('../../../shared/cursorlock.js'), Look: require('../../../shared/look.js'),
      Updates: class { start() {} }, installedVersion: require('../../../shared/updates.js').installedVersion,
      forkBuild: require('../../../shared/about.js').forkBuild,
      Tray: class {}, Hud: class {}, nativeImage: { createFromPath: noop },
      nativeTheme: electron.nativeTheme, ipcMain: electron.ipcMain, globalShortcut: {},
      setInterval: () => ({ unref: noop }), clearInterval: noop, setupIpc: noop,
      peer: new (require('../peer').Peer)(A.hub.facade, A.server), settingsWin: null,
      controlWatch: require('../../win-watch').createWatch(), wakePace: require('../../wake-pace'),
      armPermissions: noop, onWatchEdge: noop, refreshBlePace: noop,
      pushState: noop, showWindow: noop, createWindow: noop, showUpdateWindow: noop, showFileShelf: noop,
      openSettingsWindow: noop,
      refreshPermissions: noop, readDefaultIf: noop, interfaces: () => [], applyLocalApi: noop, changeLanguage: noop, applyLook: noop,
      t: (key) => key, win: null, layoutSync: null, pcNowRef: null, chats: null, phoneHub: null,
      localApi: null, fileShelf: null, linkQueue: [], state: {}, hud: null,
    }, { filename: mainPath, lineOffset: main.slice(0, first).split('\n').length - 2 });
    finishStartup();
    const route = svc.phone.first.link.route;
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepStrictEqual(warnings, [], 'startup emits no warning for this route');
    assert.strictEqual(route.listenerCount('closed'), 14);
    assert.strictEqual(route.getMaxListeners(), route.listenerCount('closed'));
  } finally {
    process.off('warning', onWarning);
    Module._load = load;
    if (svc.phone) clearInterval(svc.phone.first.bridge.pollTimer);
    rmSync(userData, { recursive: true, force: true });
    close(A);
  }
});

test('two phones: a stack each, routed by id, what each says about itself stays with it', async () => {
  const A = await node('A');
  const clients = [];
  try {
    const log = [];
    const set = new PhoneSet({ hub: A.hub, link: new PhoneDir(A.hub, A.server), raw: A.server, discovery: { list: () => [], get: () => null }, pairing: { list: () => [] }, make: fakeStack(log) });
    assert.strictEqual(set.all.length, 1);
    assert.strictEqual(A.hub.facade.getMaxListeners(), defaultMaxListeners);
    const p1 = await pairPhone(A, { name: 'One' });
    const p2 = await pairPhone(A, { name: 'Two' });
    clients.push(p1.client, p2.client);
    await helloPhone(p1.client, { id: p1.id, name: 'One', token: p1.token });
    await waitFor(() => set.byId.has(p1.id), 'phone one has its stack');
    assert.strictEqual(set.all.length, 1, 'the first phone took the waiting stack');
    await helloPhone(p2.client, { id: p2.id, name: 'Two', token: p2.token });
    await waitFor(() => set.byId.has(p2.id), 'phone two has its stack');
    assert.strictEqual(set.all.length, 2);

    p1.client.send({ t: T.PHONE_INFO, model: 'Pixel', maker: 'g', release: '15', sdk: 35, battery: 50, charging: false });
    p2.client.send({ t: T.PHONE_INFO, model: 'Galaxy', maker: 's', release: '15', sdk: 35, battery: 70, charging: true });
    await waitFor(() => set.byId.get(p1.id).phone.info && set.byId.get(p2.id).phone.info, 'both told about themselves');
    assert.strictEqual(set.byId.get(p1.id).phone.info.model, 'Pixel');
    assert.strictEqual(set.byId.get(p2.id).phone.info.model, 'Galaxy');

    assert.ok(set.drives(p1.id) && set.drives(p2.id) && !set.drives('nobody'));
    set.handle({ t: T.K_MOVE, dx: 1, dy: 1 }, p2.id);
    set.handle({ t: T.K_MOVE, dx: 2, dy: 2 }, p1.id);
    assert.deepStrictEqual(log.map((x) => x.id), [p2.id, p1.id]);
    set.byId.get(p2.id).bridge.ready = false;
    assert.strictEqual(set.drivable(p2.id), false);
    assert.strictEqual(set.drivable(p1.id), true);

    // a phone's answer reaches Kvm as that phone's message
    const answers = [];
    set.reply = (msg, id) => answers.push([id, msg.t]);
    set.byId.get(p1.id).bridge.reply({ t: T.KVM_ACCEPT });
    assert.deepStrictEqual(answers, [[p1.id, T.KVM_ACCEPT]]);

    A.hub.select(p2.id);
    assert.strictEqual(set.active, set.byId.get(p2.id));
    A.hub.select(p1.id);
    assert.strictEqual(set.active, set.byId.get(p1.id));
    assert.strictEqual(set.view.phones.length, 2);

    const unit = set.unit(p2.id);
    const route = unit.link.route;
    const closed = route.listeners('closed');
    assert.strictEqual(route.getMaxListeners(), set.first.link.route.getMaxListeners());
    p2.client.close();
    await waitFor(() => !set.byId.get(p2.id).link.current, 'phone two is gone');
    assert.ok(set.drives(p1.id) && !set.drives(p2.id));
    assert.strictEqual(set.view.phones.length, 1);
    for (let i = 0; i < 3; i++) {
      const client = await rawConnect(A.port);
      clients.push(client);
      assert.strictEqual((await helloPhone(client, { id: p2.id, name: 'Two', token: p2.token })).t, T.WELCOME);
      await waitFor(() => set.drives(p2.id), 'phone two back');
      assert.strictEqual(set.all.length, 2);
      assert.strictEqual(set.unit(p2.id), unit);
      assert.strictEqual(unit.link.route, route);
      assert.deepStrictEqual(route.listeners('closed'), closed);
      client.close();
      await waitFor(() => !set.drives(p2.id), 'phone two gone again');
    }
  } finally {
    for (const c of clients) { try { c.close(); } catch (_) { /* already */ } }
    close(A);
  }
});

// #257: a copy scrcpy reports for a phone (phone-bridge.js _phoneCopied) reaches the clipboard pool on the bus,
// as the phone's own app sends it, from that phone, whichever device is selected. inject() reached only the phone's route.
test('a phone copy reported for the phone reaches the bus as that phone\'s message', async () => {
  const A = await node('A');
  const clients = [];
  try {
    const set = new PhoneSet({ hub: A.hub, link: new PhoneDir(A.hub, A.server), raw: A.server, discovery: { list: () => [], get: () => null }, pairing: { list: () => [] }, make: fakeStack([]) });
    const p1 = await pairPhone(A, { name: 'One' });
    const p2 = await pairPhone(A, { name: 'Two' });
    clients.push(p1.client, p2.client);
    await helloPhone(p1.client, { id: p1.id, name: 'One', token: p1.token });
    await helloPhone(p2.client, { id: p2.id, name: 'Two', token: p2.token });
    await waitFor(() => set.byId.has(p1.id) && set.byId.has(p2.id), 'both phones have a stack');
    A.hub.select(p1.id);
    const bus = [];
    A.hub.bus.on(T.CLIP, (m, from) => bus.push([from, m.text]));
    const onRoute = [];
    set.byId.get(p2.id).link.on(`t:${T.CLIP}`, (m) => onRoute.push(m.text));
    set.byId.get(p2.id).link.receive({ t: T.CLIP, text: 'from two' });
    assert.deepStrictEqual(bus, [[p2.id, 'from two']], 'the bus hears it, from phone two, with phone one selected');
    assert.deepStrictEqual(onRoute, ['from two'], 'phone two\'s own route still hears it (clippoll.js)');
  } finally {
    for (const c of clients) { try { c.close(); } catch (_) { /* already */ } }
    close(A);
  }
});

// main.js sets phoneViews.onNoAdb (Wi-Fi first for a phone on Bluetooth) on the proxy of the active phone's
// windows: it reaches every phone's PhoneViews, the stack waiting now and the ones made later.
test('a hook set on the views proxy reaches every phone stack, later ones too', async () => {
  const A = await node('A');
  const clients = [];
  try {
    const set = new PhoneSet({ hub: A.hub, link: new PhoneDir(A.hub, A.server), raw: A.server, discovery: { list: () => [], get: () => null }, pairing: { list: () => [] }, make: fakeStack([]) });
    const hook = () => true;
    set.viewsProxy.onNoAdb = hook;
    assert.strictEqual(set.first.views.onNoAdb, hook, 'the waiting stack');
    const p1 = await pairPhone(A, { name: 'One' });
    const p2 = await pairPhone(A, { name: 'Two' });
    clients.push(p1.client, p2.client);
    await helloPhone(p1.client, { id: p1.id, name: 'One', token: p1.token });
    await helloPhone(p2.client, { id: p2.id, name: 'Two', token: p2.token });
    await waitFor(() => set.byId.has(p1.id) && set.byId.has(p2.id), 'both phones have a stack');
    assert.strictEqual(set.byId.get(p2.id).views.onNoAdb, hook, 'a stack made later');
    assert.strictEqual(typeof set.viewsProxy.onNoAdb, 'function', 'read back through the proxy (bound to the active phone)');
  } finally {
    for (const c of clients) { try { c.close(); } catch (_) { /* already */ } }
    close(A);
  }
});

// #263: two phones connected in turn; the first was selected by itself, and Show screen opened its screen for
// the second one too. The phone that just connected is the one the Phone pages show; the picker and a
// selection change it; a picked phone that leaves hands back to the selected one.
test('the Phone pages show the phone that just connected, then the one picked or selected', async () => {
  const A = await node('A');
  const clients = [];
  try {
    const set = new PhoneSet({ hub: A.hub, link: new PhoneDir(A.hub, A.server), raw: A.server, discovery: { list: () => [], get: () => null }, pairing: { list: () => [] }, make: fakeStack([]) });
    const p1 = await pairPhone(A, { name: 'One' });
    const p2 = await pairPhone(A, { name: 'Two' });
    clients.push(p1.client, p2.client);
    await helloPhone(p1.client, { id: p1.id, name: 'One', token: p1.token });
    await waitFor(() => set.byId.has(p1.id), 'phone one');
    assert.strictEqual(A.hub.selectedId, p1.id, 'the first phone is selected by itself');
    await helloPhone(p2.client, { id: p2.id, name: 'Two', token: p2.token });
    await waitFor(() => set.byId.has(p2.id), 'phone two');
    assert.strictEqual(A.hub.selectedId, p1.id, 'the selection stays on phone one');
    assert.strictEqual(set.active, set.byId.get(p2.id), 'the phone that just connected');
    assert.strictEqual(set.view.activeId, p2.id);

    assert.strictEqual(set.pick(p1.id), true);
    assert.strictEqual(set.active, set.byId.get(p1.id), 'picked on the Mirroring page');
    assert.strictEqual(set.pick('nobody'), false);
    A.hub.select(p2.id);
    assert.strictEqual(set.active, set.byId.get(p2.id), 'a phone made the selected device');

    set.pick(p1.id);
    p1.client.close();
    await waitFor(() => !set.byId.get(p1.id).link.current, 'phone one is gone');
    assert.strictEqual(set.active, set.byId.get(p2.id), 'the picked phone left: the selected one');
  } finally {
    for (const c of clients) { try { c.close(); } catch (_) { /* already */ } }
    close(A);
  }
});

// A phone this Mac can't drive itself goes through a connected computer that can (kvm.take with `via`):
// the hub's sessions are a Sessions, listed, not a Map ("this.hub.sessions is not iterable" at an edge).
test('a phone driven through another computer: the relay is found among the sessions', () => {
  const { Kvm } = require('../kvm.js');
  const k = Object.create(Kvm.prototype);
  const sessions = [{ id: 'phone', connected: true }, { id: 'pc', connected: true }, { id: 'off', connected: false }];
  k.hub = { sessions: { list: () => sessions } };
  k._peerOs = (id) => (id === 'phone' ? P.OS.ANDROID : P.OS.WINDOWS);
  k._canDriveTo = (id) => id !== 'off';
  assert.strictEqual(k._relayFor('phone'), 'pc');
  k._canDriveTo = () => false;
  assert.strictEqual(k._relayFor('phone'), null);
});

const { runTests } = require('./lib/run.js');
runTests(tests, { virtualTime: true });
