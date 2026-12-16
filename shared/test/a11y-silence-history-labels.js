// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The select controls in the Mac Notifications tab's Silence card (the shortcut pickers) and in
// the shared history card (Keep for) are named for a screen reader by the same translated label
// their row shows. UI.row's label is a plain span, not a <label> tied to the select, so without
// an aria-label the select had no accessible name.
// Run: node shared/test/a11y-silence-history-labels.js
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '../..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

// A few names in another language: a fixed English name would not match them.
const NAMES = {
  'Keep for': 'Aufbewahren für',
  'Shortcut that reads the Focus': 'Kurzbefehl, der den Fokus liest',
  'Shortcut that turns TwinDesk’s Focus on': 'Kurzbefehl, der TwinDesks Fokus einschaltet',
  'Shortcut that turns it off': 'Kurzbefehl, der ihn ausschaltet',
  'Allow': 'Erlauben',
  'Allow Full Disk Access': 'Festplattenvollzugriff erlauben',
  'macOS notifications': 'macOS-Mitteilungen',
};
const translate = (key, vars) => {
  let text = NAMES[key] || key;
  for (const [name, value] of Object.entries(vars || {})) text = text.replace(`{${name}}`, value);
  return text;
};

function node(kind, data = {}) {
  return {
    kind, children: [], attrs: {}, ...data,
    append(...nodes) { this.children.push(...nodes); },
    replaceChildren(...nodes) { this.children = nodes; },
    setAttribute(key, value) { this.attrs[key] = value; },
    getAttribute(key) { return this.attrs[key]; },
  };
}

// shared/ui-history.js: the Keep for select in the history card.
{
  const selects = [];
  const UI = {
    el: (kind, data) => node(kind, data),
    api: { history() {} },
    switch: () => ({ el: node('input'), set() {} }),
    select: () => { const el = node('select'); const select = { el, options() {}, set() {} }; selects.push(select); return select; },
    row: (label, hint, controls = []) => node('row', { label: node('span', { textContent: label }), hint, controls }),
    note: () => node('div'),
    describe() {},
    card: (title, rows) => node('div', { title, rows }),
  };
  vm.runInNewContext(read('shared/ui-history.js'), { UI, I18n: { t: translate } }, { filename: 'shared/ui-history.js' });
  UI.historyCard('notifs');
  const keepFor = selects.find((s) => s.el.kind === 'select');
  assert.ok(keepFor, 'the Keep for select is rendered');
  assert.equal(keepFor.el.getAttribute('aria-label'), translate('Keep for'),
    'the Keep for select is named by its row’s translated label');
}

// mac/ui-notifs.js: the three Silence shortcut selectors and the two Allow buttons.
{
  const selects = [];
  const rows = [];
  const calls = [];
  const UI = {
    tab(def) { this.def = def; },
    el: (kind, data) => node(kind, data),
    api: { allowFullDisk() { calls.push('fullDisk'); }, allowNativeNotifications() { calls.push('native'); } },
    peer: () => ({ name: 'Phone' }),
    switch: () => ({ el: node('input'), set() {} }),
    select: () => { const el = node('select'); const select = { el, options() {}, set() {} }; selects.push(select); return select; },
    row(label, hint, controls = []) { const row = node('row', { label: node('span', { textContent: label }), hint, controls, setHint() {} }); rows.push(row); return row; },
    button(text, onClick) { return node('button', { textContent: text, onclick: onClick }); },
    keyRecorder: () => ({ el: node('button'), set() {} }),
    card: (title, children) => node('card', { title, children }),
    gearView() {},
    historyCard: () => ({ el: node('div'), update() {} }),
    dir: (name, children) => node('dir', { name, children }),
  };
  vm.runInNewContext(read('mac/ui-notifs.js'), { UI, I18n: { t: translate }, window: {} }, { filename: 'mac/ui-notifs.js' });
  const render = UI.def.build(node('body'), null);
  // One main check: every Silence shortcut select carries the translated name of its own row.
  const named = rows.filter((r) => r.controls.some((c) => c && c.el && c.el.kind === 'select'))
    .map((r) => [r.label.textContent, r.controls.find((c) => c && c.el && c.el.kind === 'select').el.getAttribute('aria-label')]);
  assert.equal(named.length, 3, 'the Silence card has three shortcut selectors');
  for (const [visible, name] of named) assert.equal(name, visible, `the select under “${visible}” is named by its row’s translated label`);
  assert.equal(named.map(([v]) => v).join('|'),
    [translate('Shortcut that reads the Focus'), translate('Shortcut that turns TwinDesk’s Focus on'), translate('Shortcut that turns it off')].join('|'),
    'the names go through I18n.t, not fixed English strings');

  // Both permission buttons read just “Allow”: each is named by its action and its row.
  const rowNamed = (label) => rows.find((r) => r.label.textContent === translate(label));
  const fda = rowNamed('Allow Full Disk Access').controls[0];
  const native = rowNamed('macOS notifications').controls[0];
  assert.equal(fda.textContent, translate('Allow'), 'the Full Disk Access button keeps its visible copy');
  assert.equal(native.textContent, translate('Allow'), 'the macOS notifications button keeps its visible copy');
  assert.equal(fda.getAttribute('aria-label'), translate('Allow Full Disk Access'),
    'the Full Disk Access button is named by its translated action and row');
  assert.equal(native.getAttribute('aria-label'), `${translate('Allow')}: ${translate('macOS notifications')}`,
    'the macOS notifications button is named by its translated action and row');
  assert.notEqual(fda.getAttribute('aria-label'), native.getAttribute('aria-label'),
    'the two Allow buttons are told apart');
  fda.onclick();
  native.onclick();
  assert.deepEqual(calls, ['fullDisk', 'native'], 'each Allow button still runs its own permission ask');

  // When the macOS row already has its answer the button becomes Open Settings, and its name follows.
  render({
    notifs: {
      apps: [], muted: [], access: 'granted', send: false, receive: true, hideText: false,
      style: 'twindesk', sent: 0, shown: 0, batteryAlerts: false, disconnectAlerts: false, otpShortcut: '',
      nativeAccess: { authorization: 'authorized', alerts: 'enabled' },
    },
  });
  assert.equal(native.textContent, 'Open Settings', 'the macOS notifications button shows its other action');
  assert.equal(native.getAttribute('aria-label'), `Open Settings: ${translate('macOS notifications')}`,
    'the macOS notifications button’s name follows its visible action');
}

console.log('a11y-silence-history-labels: ok');
