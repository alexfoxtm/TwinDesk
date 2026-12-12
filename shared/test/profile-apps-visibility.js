// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Apps grid while the window is covered (shared/ui-device-parts.js, shared/ui-mirror.js,
// docs/profile-windows.md): a profile can be withdrawn or locked with nothing on screen, and a
// read that settles then must never restore its old names, buttons or handles. The real asset
// loader and renderer run in a VM with a synthetic DOM, transport and state.
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');

const element = (tag, props = {}, children = []) => {
  const node = { tag, ...props, children: [] };
  node.append = (...items) => node.children.push(...items);
  node.replaceChildren = (...items) => { node.children = items; };
  for (const child of [].concat(children)) if (child != null && child !== false) node.append(child);
  return node;
};
const walk = (node, fn) => { fn(node); for (const child of node.children || []) walk(child, fn); };
const all = (root, match) => { const out = []; walk(root, (node) => { if (match(node)) out.push(node); }); return out; };
const sections = (grid) => grid.children.filter((node) => node.tag === 'section');
const texts = (node) => all(node, (n) => typeof n.text === 'string').map((n) => n.text);
const tick = () => new Promise((resolve) => setImmediate(resolve));

function harness() {
  let tab;
  const opened = [];
  const pending = [];
  let reads = 0;
  const UI = {
    tab: (spec) => { if (spec.id === 'papps') tab = spec; },
    el: element,
    row: () => ({ setHint() {} }),
    card: (_title, children) => element('div', { class: 'card' }, children),
    button: (text, onclick) => element('button', { text, onclick }),
    appIcon: () => element('img'),
    api: {
      phoneOpenApp: (arg) => opened.push(arg),
      phoneAppMenu: (arg) => opened.push(arg),
      phoneRetryApps: async () => true,
      phoneAssets: () => { reads++; return new Promise((resolve) => pending.push(resolve)); },
    },
    state: { phone: { connected: { id: 'fixture', os: 'android' }, bridge: { state: 'ready' }, appsStatus: 'ready' } },
    phoneAssets: null,
    phoneAssetsLoad: null,
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../ui-device-parts.js'), 'utf8'),
    { UI, window: {}, setTimeout, clearTimeout });
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../ui-mirror.js'), 'utf8'),
    { UI, window: {}, navigator: { platform: 'MacIntel' } });
  const body = element('div');
  const render = tab.build(body);
  const grid = body.children.at(-1).children[0];
  const notice = body.children[2];
  const search = all(body, (node) => node.tag === 'input' && node.type === 'search')[0];
  search.value = '';
  return { UI, render, grid, notice, search, opened, pending, reads: () => reads };
}

const personal = [{ id: 'com.example.personal', name: 'Personal' }];
const stale = { snapshot: 'snap-1', groups: [{ kind: 'managed', state: 'ready', apps: [{ name: 'Work Notes', handle: 'old-handle' }] }] };
const fresh = { snapshot: 'snap-2', groups: [{ kind: 'managed', state: 'ready', apps: [{ name: 'Work Notes', handle: 'new-handle' }] }] };

test('a covered window drops profile rows, and an in-flight read cannot restore them', async () => {
  const h = harness();
  h.UI.phoneAssets = { deviceId: 'fixture', apps: personal, wallpaper: 'data:wallpaper', profileCatalog: stale };
  h.UI.phoneAssetsLoad = { key: 'settled', deviceId: 'fixture', status: 'ready' };
  h.render(h.UI.state);
  assert.equal(sections(h.grid).length, 1);
  const oldTile = all(sections(h.grid)[0], (node) => node.tag === 'button')[0];
  assert.equal(oldTile.attrs['aria-label'], 'Open Work Notes in Work profile');

  // Covered: the projection goes, the personal apps and wallpaper stay, the old rows leave.
  h.UI.deviceParts.invalidatePhoneAssets();
  assert.equal(h.UI.phoneAssets.profileCatalog, undefined, 'the stale projection is dropped');
  assert.deepEqual(h.UI.phoneAssets.apps, personal, 'personal apps stay');
  assert.equal(h.UI.phoneAssets.wallpaper, 'data:wallpaper', 'the wallpaper stays');
  assert.equal(sections(h.grid).length, 0, 'no profile section is left on screen');
  assert.equal(all(h.grid, (node) => node.tag === 'button').length, 1, 'only the personal tile remains');
  assert.equal(h.UI.phoneAssetsRefresh, true, 'the next render must read again');

  // A read started before the hide settles while covered: its answer is not applied.
  h.UI.deviceParts.syncPhoneAssets(h.UI.state.phone, () => h.render(h.UI.state));
  await tick();
  assert.equal(h.reads(), 1);
  h.UI.deviceParts.invalidatePhoneAssets();
  h.pending[0]({ deviceId: 'fixture', apps: personal, profileCatalog: stale });
  await tick();
  h.render(h.UI.state);
  assert.equal(sections(h.grid).length, 0, 'the late read restores no rows');
  assert.equal(h.UI.phoneAssets.profileCatalog, undefined);

  // Shown again: a fresh read happens even though the stored key matches, then the new handle.
  h.UI.deviceParts.syncPhoneAssets(h.UI.state.phone, () => h.render(h.UI.state));
  await tick();
  assert.equal(h.reads(), 2, 'the visible render reads again');
  h.pending[1]({ deviceId: 'fixture', apps: personal, profileCatalog: fresh });
  await tick();
  h.render(h.UI.state);
  const [newTile] = all(sections(h.grid)[0], (node) => node.tag === 'button');
  assert.equal(newTile.attrs['aria-label'], 'Open Work Notes in Work profile');
  newTile.onclick();
  assert.deepEqual(JSON.parse(JSON.stringify(h.opened)), [{ profile: 'new-handle', profileSnapshot: 'snap-2' }]);
});

test('profile-only inventory is not announced as an empty phone', () => {
  const h = harness();
  h.UI.phoneAssets = { deviceId: 'fixture', apps: [], wallpaper: '', profileCatalog: { snapshot: 's', groups: [{ kind: 'clone', state: 'ready', apps: [{ name: 'Only Clone', handle: 'c' }] }] } };
  h.UI.phoneAssetsLoad = { key: 'settled', deviceId: 'fixture', status: 'ready' };
  h.render(h.UI.state);
  assert.equal(h.notice.children[0].textContent, '', 'a ready profile app means the phone has launchable apps');

  h.UI.phoneAssets = { deviceId: 'fixture', apps: [], wallpaper: '' };
  h.UI.phoneAssetsLoad = { key: 'settled', deviceId: 'fixture', status: 'ready' };
  h.render(h.UI.state);
  assert.equal(h.notice.children[0].textContent, 'No launchable apps found on the phone.', 'an actually empty phone still says so');
});
