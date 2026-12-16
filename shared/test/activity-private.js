// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// ReZume (mac/activity.js): a private (incognito) window is never offered. The whole script osascript
// gets runs here in node's vm with fake Application, workspace and ObjC objects: the same text, with
// none of the Mac's real apps and nothing read from the front app. A Safari private window cannot be
// told apart (its dictionary on disk has no such property), which docs/rezume.md says.
// Run: node shared/test/activity-private.js
'use strict';

const assert = require('assert');
const vm = require('vm');
const { SCRIPT, CHROMIUMS, SKIP } = require('../../mac/activity.js');

const unwrap = (v) => (v && typeof v === 'object' && 'js' in v ? v.js : v);
const frontmost = (id, name = 'App') => ({
  isNil: () => false,
  bundleIdentifier: id,
  localizedName: name,
  processIdentifier: 4242,
  bundleURL: { isNil: () => false, path: '/Applications/' + name + '.app' },
});

// The script, run as osascript would run it, against these fake apps.
function run(argv, id, apps, name = 'App') {
  const calls = [];
  const Application = (x) => { calls.push(x); if (!(x in apps)) throw new Error('Application(' + x + ') was not expected'); return apps[x]; };
  const sandbox = {
    ObjC: { import() {}, unwrap },
    $: { NSWorkspace: { sharedWorkspace: { frontmostApplication: frontmost(id, name) } } },
    Application,
  };
  vm.createContext(sandbox);
  vm.runInContext(SCRIPT, sandbox);
  return { out: JSON.parse(vm.runInContext('run', sandbox)(argv)), calls };
}

// ---- the script that osascript gets parses as JavaScript ----
assert.doesNotThrow(() => new vm.Script(SCRIPT), 'the script is JavaScript');

// ---- a Chromium in incognito: the window says so before its tab, and nothing of it is taken ----
for (const id of ['com.google.Chrome', 'com.microsoft.edgemac', 'com.brave.Browser']) {
  const w = { mode: () => 'incognito' };
  Object.defineProperty(w, 'activeTab', { get() { throw new Error('the tab of a private window was read'); } });
  const { out, calls } = run(['1'], id, { [id]: { windows: [w] } });
  assert.strictEqual(out.private, true, id);
  assert.ok(!('url' in out) && !('title' in out) && !('doc' in out), id + ': no url, title or document');
  assert.ok(!('err' in out) && !('serr' in out), id + ': no fallback read');
  assert.deepStrictEqual(calls, [id], id + ': System Events is not asked');
}

// ---- a normal Chromium window is read as before ----
{
  const tab = { url: () => 'https://example.com/', title: () => 'Example' };
  const { out } = run(['0'], 'com.google.Chrome', { 'com.google.Chrome': { windows: [{ mode: () => 'normal', activeTab: tab }] } });
  assert.strictEqual(out.url, 'https://example.com/');
  assert.strictEqual(out.title, 'Example');
  assert.strictEqual(out.browser, true);
  assert.ok(!out.private);
}

// ---- a browser whose window has no mode, or one that throws: read as before ----
{
  const tab = { url: () => 'https://old.example/', title: () => 'Old' };
  const one = run(['0'], 'com.vivaldi.Vivaldi', { 'com.vivaldi.Vivaldi': { windows: [{ activeTab: tab }] } });
  assert.strictEqual(one.out.url, 'https://old.example/', 'no property: as before');
  const two = run(['0'], 'com.vivaldi.Vivaldi', { 'com.vivaldi.Vivaldi': { windows: [{ mode: () => { throw new Error('nope'); }, activeTab: tab }] } });
  assert.strictEqual(two.out.url, 'https://old.example/', 'mode throws: as before');
}

// ---- Safari: no property is asked (its dictionary has none) ----
{
  const w = { currentTab: { url: () => 'https://safari.example/', name: () => 'Safari page' } };
  Object.defineProperty(w, 'mode', { get() { throw new Error('Safari has no mode'); } });
  const { out } = run(['0'], 'com.apple.Safari', { 'com.apple.Safari': { windows: [w] } });
  assert.strictEqual(out.url, 'https://safari.example/');
  assert.strictEqual(out.title, 'Safari page');
}

// ---- an excluded app is marked and read no further ----
{
  const { out, calls } = run(['1'], 'com.apple.finder', {});
  assert.strictEqual(out.skip, true);
  assert.deepStrictEqual(calls, []);
  assert.ok(SKIP.test('com.apple.finder'));
  assert.ok(CHROMIUMS.includes('com.google.Chrome'));
}

// ---- what an answer means: a private one is nothing, in any form ----
(async () => {
  const { fromFront } = require('../../mac/activity.js');
  const privateAnswer = { id: 'com.google.Chrome', name: 'Chrome', pid: 1, path: '/x', private: true, url: 'https://example.com/', title: 'Example', doc: 'file:///x' };
  let asked = 0;
  assert.strictEqual(await fromFront(privateAnswer, { docs: true, tabOf: () => { asked++; return null; } }), null, 'private: nothing, even with a url and a document');
  assert.strictEqual(asked, 0, 'the browser’s session file or history is not read for it');
  assert.strictEqual(await fromFront({ ...privateAnswer, private: false, browser: true, url: '' }, { docs: true, tabOf: () => null }), null, 'a browser with no url: nothing');
  assert.strictEqual(await fromFront({ id: 'x', skip: true }, { docs: true }), null);
  assert.strictEqual(await fromFront(null, { docs: true }), null);
  const web = await fromFront({ id: 'com.google.Chrome', name: 'Chrome', browser: true, url: 'https://example.com/a', title: 'A - Google Chrome' }, { docs: true });
  assert.deepStrictEqual([web.kind, web.url, web.title], ['web', 'https://example.com/a', 'A']);
  const app = await fromFront({ id: 'com.x', name: 'X', title: 'X' }, { docs: false });
  assert.deepStrictEqual([app.kind, app.app], ['app', 'com.x']);
  console.log('activity-private: ok');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
