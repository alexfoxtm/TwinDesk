// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Notifications: the phone's battery and disconnect alerts sit in the page's settings (the gear),
// not above them, and each switch saves its own setting.
// Run: node mac/test/notif-gear-settings.js
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function node(kind, data = {}) {
  return {
    kind, children: [], hidden: false, attrs: {}, ...data,
    append(...nodes) { this.children.push(...nodes); },
    setAttribute(key, value) { this.attrs[key] = value; },
    getAttribute(key) { return Object.prototype.hasOwnProperty.call(this.attrs, key) ? this.attrs[key] : null; },
  };
}

function page() {
  let tab, gear;
  const switches = [];
  const saved = [];
  const UI = {
    tab(def) { tab = def; },
    el: () => node('div'),
    api: { setNotifs: (change) => saved.push(change) },
    peer: () => ({ name: 'Phone' }),
    switch(fn, opts) { const sw = node('switch', { fn, opts, set(v) { this.value = v; } }); switches.push(sw); return sw; },
    select: () => ({ el: node('select'), options() {}, set() {} }),
    button(text) { return node('button', { text }); },
    keyRecorder: () => ({ el: node('button'), set() {} }),
    row(label, hint, controls) { return node('row', { label: node('label', { textContent: label }), hint, controls, setHint(v) { this.hint = v; } }); },
    pair: (...children) => node('pair', {}, children),
    dir: (name, children) => node('dir', { name }, children),
    card: (title, children, opts = {}) => node('card', { title, children, cls: opts.cls }),
    gearView(_body, o) { gear = o; return { show() {} }; },
    historyCard: () => ({ el: node('history'), update() {} }),
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../ui-notifs.js'), 'utf8'), { UI, window: {}, I18n: { t: (s) => s } });
  tab.build(node('body'), null);
  return { gear, switches, saved };
}

// The gear view holds its parts both ways: `top` and `main` arrive as lists (UI.gearView takes
// arrays) while built nodes hold `.children`. Walk both, so a card moved into either list is
// really found and the "not above the settings" check below can fail.
const find = (n, pred, out = []) => {
  if (!n || typeof n !== 'object') return out;
  if (Array.isArray(n)) { for (const c of n) find(c, pred, out); return out; }
  if (pred(n)) out.push(n);
  for (const c of n.children || []) find(c, pred, out);
  return out;
};

const { gear, saved } = page();
assert.ok(gear, 'the page builds a gear view');

// #7: the battery/disconnect card is in the settings, and nowhere in the page above them.
const cards = gear.settings.filter(Boolean);
assert.equal(cards.length, 1, 'the settings hold the phone battery and disconnect card');
const batCard = cards[0];
assert.equal(batCard.title, 'Phone battery alerts');
assert.equal(batCard.cls, 'keep-on', 'it stays at full strength while notification sync is off');
for (const view of [gear.top, gear.main]) {
  assert.equal(find(view, (n) => n === batCard).length, 0, 'the card is not above the settings');
}
const rows = batCard.children;
assert.equal(rows.map((r) => r.label.textContent).join('|'), 'Phone battery alerts|Disconnect alerts');
const [batSw, discSw] = rows.map((r) => r.controls[0]);
assert.equal(batSw.opts.label, 'Phone battery alerts');
assert.equal(discSw.opts.label, 'Disconnect alerts');

// Each switch saves its own setting, with the value it was given.
batSw.fn(true);
discSw.fn(false);
assert.equal(JSON.stringify(saved), JSON.stringify([{ batteryAlerts: true }, { disconnectAlerts: false }]));
console.log('notif-gear-settings: ok');
