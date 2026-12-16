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
    card: (title, rows) => node('div', { title, rows }),
  };
  vm.runInNewContext(read('shared/ui-history.js'), { UI, I18n: { t: translate } }, { filename: 'shared/ui-history.js' });
  UI.historyCard('notifs');
  const keepFor = selects.find((s) => s.el.kind === 'select');
  assert.ok(keepFor, 'the Keep for select is rendered');
  assert.equal(keepFor.el.getAttribute('aria-label'), translate('Keep for'),
    'the Keep for select is named by its row’s translated label');
}

// mac/ui-notifs.js: the three Silence shortcut selectors.
{
  const selects = [];
  const rows = [];
  const UI = {
    tab(def) { this.def = def; },
    el: (kind, data) => node(kind, data),
    api: {},
    peer: () => ({ name: 'Phone' }),
    switch: () => ({ el: node('input'), set() {} }),
    select: () => { const el = node('select'); const select = { el, options() {}, set() {} }; selects.push(select); return select; },
    row(label, hint, controls = []) { const row = node('row', { label: node('span', { textContent: label }), hint, controls, setHint() {} }); rows.push(row); return row; },
    button: (text) => node('button', { text }),
    keyRecorder: () => ({ el: node('button'), set() {} }),
    card: (title, children) => node('card', { title, children }),
    gearView() {},
    historyCard: () => ({ el: node('div'), update() {} }),
    dir: (name, children) => node('dir', { name, children }),
  };
  vm.runInNewContext(read('mac/ui-notifs.js'), { UI, I18n: { t: translate }, window: {} }, { filename: 'mac/ui-notifs.js' });
  UI.def.build(node('body'), null);
  // One main check: every Silence shortcut select carries the translated name of its own row.
  const named = rows.filter((r) => r.controls.some((c) => c && c.el && c.el.kind === 'select'))
    .map((r) => [r.label.textContent, r.controls.find((c) => c && c.el && c.el.kind === 'select').el.getAttribute('aria-label')]);
  assert.equal(named.length, 3, 'the Silence card has three shortcut selectors');
  for (const [visible, name] of named) assert.equal(name, visible, `the select under “${visible}” is named by its row’s translated label`);
  assert.equal(named.map(([v]) => v).join('|'),
    [translate('Shortcut that reads the Focus'), translate('Shortcut that turns TwinDesk’s Focus on'), translate('Shortcut that turns it off')].join('|'),
    'the names go through I18n.t, not fixed English strings');
}

console.log('a11y-silence-history-labels: ok');
