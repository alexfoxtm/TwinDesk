// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
'use strict';

const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');
const P = require('../protocol.js');

test('the Apps notice distinguishes inventory states and retries a rejected renderer IPC', async () => {
  let read = () => Promise.reject(new Error('fixture IPC failure'));
  const retried = [];
  const UI = {
    api: { phoneAssets: () => read(), phoneRetryApps: async (id) => !!retried.push(id) },
    el: (_tag, _attrs, children) => ({ children }),
    button: (_text, click) => ({ click }),
    state: { phone: { connected: { id: 'fixture', os: 'android' }, appsStatus: 'loading' } },
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../ui-device-parts.js'), 'utf8'),
    { UI, window: {}, setTimeout, clearTimeout });
  const ph = UI.state.phone;
  const notice = UI.deviceParts.phoneAppsNotice();
  const [note, retry] = notice.el.children;
  const render = () => notice.update(ph, UI.phoneAssets?.apps || [], true);
  const flushed = () => new Promise(setImmediate);

  UI.deviceParts.syncPhoneAssets(ph, render);
  render();
  assert.match(note.textContent, /^Loading/);
  assert.equal(retry.hidden, true);
  await flushed();
  assert.match(note.textContent, /on this Mac/);
  assert.equal(retry.hidden, false);

  ph.appsStatus = 'ready';
  read = async () => ({ deviceId: 'fixture', apps: [] });
  retry.click();
  await flushed();
  assert.match(note.textContent, /^No launchable apps/);
  assert.equal(retry.hidden, true);
  assert.deepEqual(retried, [], 'a renderer read retry can use the already successful inventory');

  ph.appsStatus = 'timeout';
  render();
  assert.match(note.textContent, /took too long/);
  assert.equal(retry.hidden, false);
  ph.appsStatus = 'error';
  render();
  assert.match(note.textContent, /request/);
  retry.click();
  await flushed();
  assert.deepEqual(retried, ['fixture'], 'a phone request retry targets the visible Android');
  ph.appsStatus = 'ready';
  ph.assets = 1;
  read = async () => ({ deviceId: 'fixture', apps: [{ id: 'fixture.app', name: 'App' }] });
  UI.deviceParts.syncPhoneAssets(ph, render);
  await flushed();
  assert.equal(note.textContent, '');
  assert.equal(retry.hidden, true);
  assert.equal(UI.phoneAssets.apps[0].name, 'App');
});

test('App info sends only the listed package to the Android phone shown in the grid', () => {
  let tab;
  const element = (tag, props = {}, children = []) => ({
    tag, ...props, children, value: '',
    append(...items) { this.children.push(...items); },
    replaceChildren(...items) { this.children = items; },
  });
  const buttonsOf = (node) => [
    ...(node.tag === 'button' ? [node] : []),
    ...node.children.flatMap(buttonsOf),
  ];
  const sent = [];
  const server = {
    current: { deviceId: 'fixture', os: 'android' },
    sendToClient: (message) => { sent.push(message); },
  };
  const apps = ['com.example.notes', 'com.example.clock', '', 'com.example.notes/.Main',
    'com..example', 'com.9notes', 'com.example.notes\n', 'com.example.notes com.example.clock']
    .map((id, index) => ({ id, name: `Fixture ${index}` }));
  const assets = { deviceId: 'fixture', apps };
  const phone = { bridge: { server }, assetsView: () => assets };
  const UI = {
    tab: (spec) => { if (spec.id === 'papps') tab = spec; },
    el: element,
    row: () => ({ setHint() {} }),
    card: () => ({}),
    button: (text, onclick) => element('button', { text, onclick }),
    appIcon: () => element('img'),
    deviceParts: { phoneAppsNotice: () => ({ el: {}, update() {} }) },
    phoneAssets: assets,
    state: { phone: { connected: { id: 'fixture', os: 'android' }, bridge: { state: 'idle' } } },
    api: {
      phoneOpenApp: () => assert.fail('App info must not open an app window'),
      phoneAppInfo: (arg) => require('../phone-app-info.js').openPhoneAppInfo(phone, arg),
    },
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../ui-mirror.js'), 'utf8'),
    { UI, window: {}, navigator: { platform: 'Linux' } });

  const body = element('div');
  tab.build(body)(UI.state);
  const grid = body.children.at(-1).children[0];
  const [tile, info] = buttonsOf(grid.children[0]);
  assert.equal(tile.disabled, true, 'opening an app window still needs ADB');
  assert.ok(info, 'the Apps grid offers App info even without ADB');
  assert.equal(info.disabled, undefined);
  info.onclick();
  assert.deepEqual(sent, [{ t: 'phone.app.info', package: 'com.example.notes' }]);

  for (const item of grid.children.slice(2)) {
    const [, invalidInfo] = buttonsOf(item);
    invalidInfo.onclick();
  }
  UI.api.phoneAppInfo({ deviceId: 'fixture', package: 'com.example.unlisted' });
  server.current = { deviceId: 'other', os: 'android' };
  info.onclick();
  server.current = { deviceId: 'fixture', os: 'ios' };
  info.onclick();
  server.current = { deviceId: 'fixture', os: 'android' };
  assets.deviceId = 'other';
  info.onclick();
  assert.equal(sent.length, 1, 'invalid, unlisted and stale or non-Android targets send nothing');
});

test('Mesh inventory names the connected phone, so its Apps grid can send App info', () => {
  for (const [label, MeshPhone] of [
    ['Windows', require('../../windows/mesh/phone.js').Phone],
    ['Linux', require('../../linux/mesh/phone.js').Phone],
  ]) {
    const server = new EventEmitter();
    server.current = null;
    const sent = [];
    server.sendToClient = (message) => sent.push(message);
    server.send = () => true;
    const phone = new MeshPhone({ server, raw: {}, discovery: { list: () => [] }, pairing: { list: () => [] } });
    const ctx = { deviceId: 'fixture', name: 'Fixture phone', os: P.OS.ANDROID };
    server.current = ctx;
    server.emit('client', ctx);
    server.emit(`t:${P.T.PHONE_APPS}`, { apps: [{ id: 'com.example.notes', name: 'Notes' }] }, ctx);
    const assets = phone.assetsView();
    assert.equal(assets.deviceId, 'fixture', `${label} Mesh inventory carries the connected phone's id`);
    require('../phone-app-info.js').openPhoneAppInfo({ bridge: { server }, assetsView: () => phone.assetsView() },
      { deviceId: 'fixture', package: 'com.example.notes' });
    assert.deepEqual(sent.filter((m) => m.t === P.T.PHONE_APP_INFO), [{ t: P.T.PHONE_APP_INFO, package: 'com.example.notes' }],
      `${label} Mesh App info goes to that phone's session`);
  }
});

test('a reconnected Mac session sends App info only after this session lists the inventory', () => {
  const { Phone } = require('../../mac/phone.js');
  const server = new EventEmitter();
  const sent = [];
  server.current = null;
  server.sendToClient = (message) => sent.push(message);
  server.send = () => true;
  const phone = new Phone({ server, raw: {}, pairing: { list: () => [] } });
  phone.bridge = { server }; // mac/phone.js is given its bridge by services.js
  const version = 'a'.repeat(64);
  const apps = [{ id: 'com.example.notes', name: 'Notes' }];
  // The same pairing returns on a new socket; its hello is a new authenticated context.
  const open = () => ({ deviceId: 'fixture', name: 'Fixture phone', os: P.OS.ANDROID, authed: true, appsPair: 'pair-1', ws: { readyState: 1 } });
  let ctx = open();
  server.current = ctx;
  server.emit('client', ctx);
  server.emit(`t:${P.T.PHONE_APPS}`, { version, apps }, ctx, ctx.ws);
  assert.equal(phone.assetsView().deviceId, 'fixture');

  server.current = null;
  server.emit('closed');
  ctx = open();
  server.current = ctx;
  server.emit('client', ctx);
  assert.deepEqual(phone.assetsView().apps.map((a) => a.id), ['com.example.notes'], 'the pairing cache is shown again while the session loads');
  sent.length = 0;
  require('../phone-app-info.js').openPhoneAppInfo(phone, { deviceId: 'fixture', package: 'com.example.notes' });
  assert.deepEqual(sent.filter((m) => m.t === P.T.PHONE_APP_INFO), [], 'a cached package is not sent before this session lists it');

  server.emit(`t:${P.T.PHONE_APPS}`, { version, apps }, ctx, ctx.ws);
  require('../phone-app-info.js').openPhoneAppInfo(phone, { deviceId: 'fixture', package: 'com.example.notes' });
  assert.deepEqual(sent.filter((m) => m.t === P.T.PHONE_APP_INFO), [{ t: P.T.PHONE_APP_INFO, package: 'com.example.notes' }],
    'after the inventory arrives, a package in it may be sent');
});

test('a version-only reply publishes the cached catalog through the renderer loader', async () => {
  const { Phone } = require('../../mac/phone.js');
  const server = new EventEmitter();
  server.current = null;
  server.sendToClient = () => {};
  server.send = () => true;
  const phone = new Phone({ server, raw: {}, discovery: { list: () => [] }, pairing: { list: () => [] } });
  phone.bridge = { server }; // mac/phone.js is given its bridge by services.js
  const version = 'c'.repeat(64);
  const open = () => ({ deviceId: 'fixture', name: 'Fixture phone', os: P.OS.ANDROID, authed: true, appsPair: 'pair-1', ws: { readyState: 1 } });
  let ctx = open();
  server.current = ctx;
  server.emit('client', ctx);
  server.emit(`t:${P.T.PHONE_APPS}`, { version, apps: [{ id: 'com.example.notes', name: 'Notes' }] }, ctx, ctx.ws);
  assert.equal(phone.assetsView().deviceId, 'fixture');

  server.current = null;
  server.emit('closed');
  ctx = open();
  server.current = ctx;
  server.emit('client', ctx);
  assert.deepEqual(phone.assetsView().apps.map((a) => a.id), ['com.example.notes']);

  const flushed = () => new Promise(setImmediate);
  const UI = {
    api: { phoneAssets: async () => phone.assetsView() },
    el: (_tag, _attrs, children) => ({ children }),
    button: () => ({}),
    state: { phone: phone.view },
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../ui-device-parts.js'), 'utf8'),
    { UI, window: {}, setTimeout, clearTimeout });
  UI.deviceParts.syncPhoneAssets(UI.state.phone, () => {});
  await flushed();
  await flushed();

  const sent = [];
  server.sendToClient = (message) => sent.push(message);
  require('../phone-app-info.js').openPhoneAppInfo(phone, { deviceId: 'fixture', package: 'com.example.notes' });
  assert.deepEqual(sent.filter((m) => m.t === P.T.PHONE_APP_INFO), [], 'a cached package is not sent before this session lists it');

  const assetsBefore = phone.view.assets;
  server.emit(`t:${P.T.PHONE_APPS}`, { version }, ctx, ctx.ws);
  assert.ok(phone.view.assets > assetsBefore, 'a version-only confirmation publishes a new asset revision');

  UI.state.phone = phone.view;
  UI.deviceParts.syncPhoneAssets(UI.state.phone, () => {});
  await flushed();
  await flushed();
  assert.equal(UI.phoneAssetsLoad.status, 'ready', 'the loader accepts the version-only confirmation');
  assert.deepEqual((UI.phoneAssets.apps || []).map((a) => a.id), ['com.example.notes']);
  require('../phone-app-info.js').openPhoneAppInfo(phone, { deviceId: 'fixture', package: 'com.example.notes' });
  assert.deepEqual(sent.filter((m) => m.t === P.T.PHONE_APP_INFO), [{ t: P.T.PHONE_APP_INFO, package: 'com.example.notes' }],
    'after the confirmation, a cached package may be sent');
  clearTimeout(UI.phoneAssetsLoad?.timer);
});

test('a connected iPad preview loads through the renderer loader with no apps session', async () => {
  const { Phone } = require('../../mac/phone.js');
  const server = new EventEmitter();
  server.current = null;
  const preview = { id: 'ipad-1', revision: 7, platform: 'ipados',
    display: { w: 820, h: 1180 }, data: 'data:image/jpeg;base64,/9j/fixture' };
  const pairing = { list: () => [], previews: { list: (images) => images ? [preview] : [{ id: preview.id, revision: preview.revision }] } };
  const phone = new Phone({ server, raw: {}, discovery: { list: () => [] }, pairing });
  const ctx = { deviceId: 'ipad-1', name: 'iPad', os: P.OS.IOS, authed: true };
  server.current = ctx;
  server.emit('client', ctx);
  assert.equal(phone.assetsView().deviceId, 'ipad-1', 'the assets response stays owned by the connected phone');
  assert.equal(phone.assetsView().appsDeviceId, null, 'an iPhone or iPad never lists an app inventory');

  const flushed = () => new Promise(setImmediate);
  const UI = {
    api: { phoneAssets: async () => phone.assetsView() },
    el: (_tag, _attrs, children) => ({ children }),
    button: () => ({}),
    state: { phone: phone.view },
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../ui-device-parts.js'), 'utf8'),
    { UI, window: {}, setTimeout, clearTimeout });
  UI.deviceParts.syncPhoneAssets(UI.state.phone, () => {});
  await flushed();
  await flushed();
  assert.equal(UI.phoneAssetsLoad.status, 'ready', 'the loader keeps the connected iPad response');
  assert.equal(UI.phoneAssets.deviceId, 'ipad-1');
  assert.deepEqual(UI.phoneAssets.iosPreviews, [preview]);
  clearTimeout(UI.phoneAssetsLoad?.timer);
});

test('a connected computer leaves the phone owner null, so a nearby iPad preview reaches the tile', async () => {
  const { Phone } = require('../../mac/phone.js');
  const server = new EventEmitter();
  server.current = null;
  const preview = { id: 'ipad-1', revision: 7, platform: 'ipados',
    display: { w: 820, h: 1180 }, data: 'data:image/jpeg;base64,/9j/fixture' };
  const ipad = { id: 'ipad-1', name: 'iPad', os: P.OS.IOS };
  const pairing = { list: () => [ipad],
    previews: { list: (images) => images ? [preview] : [{ id: preview.id, revision: preview.revision }] } };
  const phone = new Phone({ server, raw: { phoneHolds: () => false }, discovery: { list: () => [ipad] }, pairing });
  const ctx = { deviceId: 'win-1', name: 'Windows', os: P.OS.WIN, authed: true };
  server.current = ctx;
  server.emit('client', ctx);
  assert.equal(phone.view.connected, null, 'a computer is not the connected phone');
  assert.equal(phone.view.nearby.find((d) => d.id === 'ipad-1')?.connected, false, 'the paired iPad is nearby');
  assert.equal(phone.assetsView().deviceId, null, 'a computer never owns the phone assets');

  const flushed = () => new Promise(setImmediate);
  const UI = {
    api: { phoneAssets: async () => phone.assetsView() },
    el: (_tag, _attrs, children) => ({ children }),
    button: () => ({}),
    state: { phone: phone.view },
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../ui-device-parts.js'), 'utf8'),
    { UI, window: {}, setTimeout, clearTimeout });
  UI.deviceParts.syncPhoneAssets(UI.state.phone, () => {});
  await flushed();
  await flushed();
  assert.equal(UI.phoneAssetsLoad.status, 'ready', 'a computer peer does not drop the assets response');
  const tile = UI.deviceParts.iosPreview(phone.view, 'ipad-1');
  assert.equal(tile?.data, preview.data, 'the nearby iPad saved preview reaches the tile');
  clearTimeout(UI.phoneAssetsLoad?.timer);
});
