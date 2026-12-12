// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Apps grid's profile groups (shared/ui-mirror.js, docs/profile-windows.md): the real renderer
// with synthetic UI state. Profile tiles send only {profile, profileSnapshot}, never an id, a name,
// a package, a serial or the personal fallback.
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
const tiles = (section) => all(section, (node) => node.tag === 'button');
const texts = (node) => all(node, (n) => typeof n.text === 'string').map((n) => n.text);
// Payload objects are made in the renderer's VM realm, so compare their plain data.
const plain = (value) => JSON.parse(JSON.stringify(value));

function harness(assets, { api = {}, load = { status: 'ready' } } = {}) {
  let tab;
  const UI = {
    tab: (spec) => { if (spec.id === 'papps') tab = spec; },
    el: element,
    row: () => ({ setHint() {} }),
    card: (_title, children) => element('div', { class: 'card' }, children),
    button: (text, onclick) => element('button', { text, onclick }),
    appIcon: () => element('img'),
    deviceParts: { phoneAppsNotice: () => ({ el: element('div'), update() {} }) },
    phoneAssets: assets,
    phoneAssetsLoad: load,
    state: { phone: { connected: { id: 'fixture', os: 'android' }, bridge: { state: 'ready' } } },
    api,
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../ui-mirror.js'), 'utf8'),
    { UI, window: {}, navigator: { platform: 'MacIntel' } });
  const body = element('div');
  const render = tab.build(body);
  const grid = body.children.at(-1).children[0];
  const search = all(body, (node) => node.tag === 'input' && node.type === 'search')[0];
  search.value = '';
  const count = body.children[1].children[1];
  render(UI.state);
  return { UI, render, grid, search, count };
}

test('profile tiles and their menu send only the handle and snapshot, with no App info', () => {
  const opened = [], menu = [], info = [];
  const assets = {
    deviceId: 'fixture',
    apps: [{ id: 'com.example.personal', name: 'Personal' }],
    profileCatalog: { snapshot: 'snap-1', groups: [
      { kind: 'managed', state: 'ready', apps: [{ name: 'Work Notes', handle: 'handle-work' }] },
      { kind: 'clone', state: 'ready', apps: [{ name: 'Clone Chat', handle: 'handle-clone' }] },
    ] },
  };
  const { grid } = harness(assets, { api: {
    phoneOpenApp: (arg) => opened.push(arg),
    phoneAppMenu: (arg) => menu.push(arg),
    phoneAppInfo: (arg) => info.push(arg),
  } });
  const groups = sections(grid);
  assert.deepEqual(groups.map((g) => g.attrs['aria-label']), ['Work profile', 'Cloned app']);
  const [workTile] = tiles(groups[0]);
  assert.equal(workTile.attrs['aria-label'], 'Open Work Notes in Work profile');
  assert.equal(workTile.disabled, false);
  workTile.onclick();
  workTile.oncontextmenu({ preventDefault() {} });
  assert.deepEqual(plain(opened), [{ profile: 'handle-work', profileSnapshot: 'snap-1' }]);
  assert.deepEqual(plain(menu), [{ profile: 'handle-work', profileSnapshot: 'snap-1' }]);
  assert.equal(tiles(groups[0]).length, 1, 'a profile app never gets an App info button');
  assert.deepEqual(info, []);
  // The personal app keeps its own two-field action and its App info beside it.
  const personal = all(grid, (node) => node.tag === 'button')[0];
  personal.onclick();
  assert.deepEqual(plain(opened.at(-1)), { id: 'com.example.personal', name: 'Personal' });
  const personalInfo = all(grid, (node) => node.tag === 'button')[1];
  personalInfo.onclick();
  assert.deepEqual(plain(info), [{ deviceId: 'fixture', package: 'com.example.personal' }]);
});

test('same-kind profiles are numbered, search reaches profile apps, and each group is capped', () => {
  const longName = 'A very long app name that must stay whole';
  const many = Array.from({ length: 401 }, (_, i) => ({ name: `Clone ${i}`, handle: `h${i}` }));
  const assets = {
    deviceId: 'fixture', apps: [],
    profileCatalog: { snapshot: 7, groups: [
      { kind: 'managed', state: 'ready', apps: [{ name: 'Alpha', handle: 'a' }] },
      { kind: 'managed', state: 'ready', apps: [{ name: 'Beta', handle: 'b' }] },
      { kind: 'clone', state: 'ready', apps: [{ name: longName, handle: 'l' }, ...many] },
    ] },
  };
  const { grid, search, count } = harness(assets);
  assert.deepEqual(sections(grid).map((g) => g.attrs['aria-label']), ['Work profile 1', 'Work profile 2', 'Cloned app']);
  assert.equal(tiles(sections(grid)[2]).length, 400, 'one group cannot exceed the grid cap');
  assert.ok(texts(sections(grid)[2]).includes(longName), 'a long name stays whole in its tile');
  assert.equal(count.textContent, '404 apps');
  search.value = 'beta';
  search.oninput();
  assert.deepEqual(sections(grid).map((g) => g.attrs['aria-label']), ['Work profile 2']);
  assert.equal(count.textContent, '1 of 404', 'the count includes profile apps');
});

test('unavailable profiles explain themselves, and a pending, failed, removed or moved catalog hides', () => {
  const opened = [];
  const assets = {
    deviceId: 'fixture', apps: [{ id: 'com.example.personal', name: 'Personal' }],
    profileCatalog: { snapshot: 'snap-1', groups: [
      { kind: 'managed', state: 'paused', apps: [{ name: 'Hidden', handle: 'x' }] },
      { kind: 'clone', state: 'locked', apps: [] },
    ] },
  };
  const { UI, render, grid } = harness(assets, { api: { phoneOpenApp: (arg) => opened.push(arg) } });
  assert.equal(sections(grid).length, 2);
  assert.equal(tiles(sections(grid)[0]).length, 0, 'a paused group lists no apps even when the payload has some');
  assert.ok(texts(sections(grid)[0]).includes('Work apps are paused on the phone.'));
  assert.ok(texts(sections(grid)[1]).includes('Unlock this profile on the phone to see its apps.'));

  UI.phoneAssetsLoad.status = 'loading';
  render(UI.state);
  assert.equal(sections(grid).length, 0, 'a pending refresh never leaks the old catalog rows');
  UI.phoneAssetsLoad.status = 'error';
  render(UI.state);
  assert.equal(sections(grid).length, 0, 'a failed refresh hides the catalog too');
  UI.phoneAssetsLoad.status = 'ready';
  render(UI.state);
  assert.equal(sections(grid).length, 2);

  UI.phoneAssets.deviceId = 'other';
  render(UI.state);
  assert.equal(sections(grid).length, 0, 'another device never shows this catalog');
  UI.phoneAssets.deviceId = 'fixture';
  delete UI.phoneAssets.profileCatalog;
  render(UI.state);
  assert.equal(sections(grid).length, 0, 'withdrawn consent leaves personal apps only');
  assert.equal(all(grid, (node) => node.tag === 'button').length, 1);

  UI.phoneAssets.profileCatalog = { snapshot: 'snap-2', groups: [
    { kind: 'managed', state: 'ready', apps: [{ name: 'Work Notes', handle: 'new-handle' }, { name: 'No handle' }] },
    { kind: 'personal', state: 'ready', apps: [{ name: 'Guessed', handle: 'g' }] },
    { kind: 'constructor', state: 'ready', apps: [{ name: 'Inherited', handle: 'i' }] },
    { kind: '__proto__', state: 'ready', apps: [{ name: 'Prototype', handle: 'p' }] },
    { kind: ['managed'], state: 'ready', apps: [{ name: 'Array kind', handle: 'k' }] },
    { kind: 'managed', state: 'toString', apps: [{ name: 'Inherited state', handle: 's' }] },
    { kind: { toString: null }, state: 'ready', apps: [{ name: 'Unprintable', handle: 'u' }] },
  ] };
  render(UI.state);
  assert.deepEqual(sections(grid).map((g) => g.attrs['aria-label']), ['Work profile'], 'unknown kinds, inherited names and rows without a handle are skipped');
  tiles(sections(grid)[0])[0].onclick();
  assert.deepEqual(plain(opened), [{ profile: 'new-handle', profileSnapshot: 'snap-2' }], 'a new snapshot replaces the old one');
});

test('a paused clone is named as a clone, and a profile tile shows an app initial', () => {
  const assets = {
    deviceId: 'fixture', apps: [],
    profileCatalog: { snapshot: 'snap-1', groups: [
      { kind: 'clone', state: 'paused', apps: [{ name: 'Clone Chat', handle: 'c' }] },
      { kind: 'managed', state: 'ready', apps: [{ name: 'Work Notes', handle: 'w' }] },
    ] },
  };
  const { grid, count } = harness(assets);
  assert.ok(texts(sections(grid)[0]).includes('Cloned apps are paused on the phone.'), 'a paused clone is not called work');
  assert.equal(tiles(sections(grid)[0]).length, 0, 'a paused clone lists no apps');
  const [tile] = tiles(sections(grid)[1]);
  assert.equal(tile.children[0].tag, 'span', 'a profile app has no icon of its own');
  assert.equal(tile.children[0].class, 'app-initial managed');
  assert.equal(tile.children[0].text, 'W');
  assert.equal(tile.children[0].attrs['aria-hidden'], 'true', 'the tile’s accessible name carries the app');
  assert.equal(count.textContent, '1 app', 'one app is not “1 apps”');
});

test('the profile grid strings are in every desktop catalog with the same placeholders', () => {
  const keys = ['Work profile', 'Work profile {count}', 'Cloned app', 'Cloned app {count}',
    'Unlock this profile on the phone to see its apps.', 'Open {app} in {profile}',
    'Cloned apps are paused on the phone.'];
  const placeholders = (text) => (text.match(/\{\w+\}/g) || []).sort();
  const en = require('../lang/en.js');
  for (const locale of ['en', 'de', 'es', 'he', 'pt-BR', 'ru', 'tr', 'zh-CN']) {
    const catalog = require(`../lang/${locale}.js`);
    for (const key of keys) {
      assert.equal(typeof catalog[key], 'string', `${locale}: ${key}`);
      assert.ok(catalog[key].trim(), `${locale}: ${key} is translated`);
      assert.deepEqual(placeholders(catalog[key]), placeholders(en[key]), `${locale}: ${key} placeholders`);
    }
  }
});
