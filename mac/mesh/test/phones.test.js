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
const { join } = require('node:path');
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
  const userData = mkdtempSync(join(tmpdir(), 'twindesk-phone-route-'));
  const app = Object.assign(new EventEmitter(), { getPath: () => userData });
  const electron = { app, clipboard: {}, ipcMain: new EventEmitter() };
  const load = Module._load;
  const svc = { kvm: new EventEmitter() };
  const warnings = [];
  const onWarning = (w) => {
    if (w.name === 'MaxListenersExceededWarning' && w.emitter === svc.phone?.first.link.route) warnings.push(w.message);
  };
  process.on('warning', onWarning);
  Module._load = function (name, ...args) {
    return name === 'electron' ? electron : load.call(this, name, ...args);
  };
  try {
    const mainPath = require.resolve('../main.js');
    const main = readFileSync(mainPath, 'utf8');
    const start = main.indexOf('  svc.nowPlaying =');
    const end = main.indexOf("  svc.phone.on('change'", start);
    assert.ok(start >= 0 && end > start, 'the per-phone startup wiring is present');
    // Run the real stack wiring with Electron stubbed and the system signer disabled.
    // The signing link still installs its per-phone listener.
    runInNewContext(main.slice(start, end), {
      require: Module.createRequire(mainPath),
      svc, P, app, modulesAtStart: ['iossign'], settings: { audio: {}, remote: {}, kvm: {} },
      hub: A.hub, server: A.server, pairing: A.pairing,
      discovery: {}, adb: {}, phoneDir: new PhoneDir(A.hub, A.server),
      PhoneSet, Phone, PhoneBridge: require('../phone-bridge.js').PhoneBridge,
      PhoneViews: require('../../phoneview.js').PhoneViews, pushState() {},
      layoutSync: null, pcNowRef: null,
    }, { filename: mainPath, lineOffset: main.slice(0, start).split('\n').length - 1 });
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

const { runTests } = require('../../../windows/mesh/test/lib/run.js');
runTests(tests);
