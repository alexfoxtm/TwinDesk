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
