// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Mac window's page chrome, in the real Direct shell: every page's master switch is a
// labelled row at the top of the page (not an unlabelled control in the header), and a
// feature's introduction sits below the controls it explains, never above them.
// The shell boots in a synthetic DOM; no Electron, browser, device or screen reader.
// Run: node shared/test/mac-page-master-row.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const REPO = path.resolve(__dirname, '../..');
const { SCRIPTS, makeContext } = require(path.join(REPO, 'shared/test/mac-window-refresh.js'));

// The shell's boot asks for the state once. Left pending, it paints nothing, so the page
// shells the boot builds synchronously are read as built.
const { context } = makeContext({ getState: () => new Promise(() => {}) });
for (const rel of [...SCRIPTS, 'mac/page-idle.js', 'mac/ui-start.js']) {
  const file = path.join(REPO, rel);
  vm.runInContext(fs.readFileSync(file, 'utf8'), context, { filename: file });
}

const { document, UI } = context;

// What HIG 5.1 and 5.2 ask of one page: no switch in the header; a master switch inside a
// labelled row at the top of the page; an introduction after the controls, not before.
function problems(page, def) {
  const out = [];
  const kids = page.children;
  const head = kids.find((c) => c._class && c._class.has('page-head'));
  const body = kids.find((c) => c._class && c._class.has('page-body'));
  if (!head || !body) return [`${def.id}: no header or body`];
  if (head.querySelector('.switch')) out.push(`${def.id}: the header holds a switch with no visible label`);
  if (def.master) {
    const row = body.children[0] && body.children[0].querySelector('.row');
    const sw = row && row.querySelector('.switch');
    const label = row && row.querySelector('.label');
    if (!sw) out.push(`${def.id}: the first row holds no master switch`);
    if (!label || !String(label.textContent).trim()) out.push(`${def.id}: the master row has no visible label`);
    else if (sw && sw.attrs['aria-label'] !== label.textContent) out.push(`${def.id}: the switch is named "${sw.attrs['aria-label']}", the row says "${label.textContent}"`);
  }
  const art = kids.find((c) => c._class && c._class.has('feature-art'));
  if (art && kids.indexOf(art) < kids.indexOf(body)) out.push(`${def.id}: the introduction is above the controls`);
  return out;
}

const pages = new Map(document.getElementById('pages').children.map((p) => [p.id, p]));
const checked = [];
for (const def of UI.tabs) {
  const page = pages.get(`page-${def.id}`);
  if (!page) continue; // navHidden: reached another way, and built when it is
  const found = problems(page, def);
  assert.deepStrictEqual(found, [], `${def.id} follows the page chrome`);
  checked.push(def.id);
}
assert.ok(checked.includes('notifications') && checked.includes('cursor') && checked.includes('share'),
  `the feature pages were checked (${checked.length} pages)`);

// Not vacuous: the old shape, a switch alone in the header, is reported.
const notif = pages.get('page-notifications');
const head = notif.children.find((c) => c._class.has('page-head'));
const body = notif.children.find((c) => c._class.has('page-body'));
const row = body.children[0].querySelector('.row');
const sw = row.querySelector('.switch');
row.querySelector('.controls').removeChild(sw);
head.append(sw);
assert.ok(problems(notif, UI.tabs.find((d) => d.id === 'notifications')).some((p) => p.includes('header holds a switch')),
  'a switch alone in the header is reported');

console.log(`mac-page-master-row: ok (${checked.length} pages, every master switch a labelled row, introductions below the controls)`);
