// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');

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
