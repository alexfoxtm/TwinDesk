// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Phone page's Audio card sound mode group (Auto / Full (ADB) / Limited) is a radiogroup.
// It is named by the translated row label it shows, and its three choices still route to
// api.setPhone({ soundVia }). A synthetic DOM: no phone or screen reader is needed.
// Run: node shared/test/ui-sound-via.js
'use strict';

const assert = require('assert');

const node = (tag, props = {}) => {
  const n = {
    tag, attrs: {}, children: [], hidden: false, textContent: '',
    setAttribute(k, v) { n.attrs[k] = String(v); },
    ...props,
  };
  return n;
};

// A visible translation, not the English key: a group named from the source key would fail.
global.I18n = { t: (key, params) => params ? key.replace(/\{(\w+)\}/g, (m, k) => params[k] ?? m) : `[${key}]` };

const sent = [];
const groups = [];
global.UI = {
  api: { setAudio() {}, phoneBtPick() {}, setPhone: (p) => sent.push(p) },
  switch: () => ({ set() {}, disable() {} }),
  row: (label, hint, controls = []) => node('row', {
    label: node('span', { textContent: label }),
    hint,
    children: controls.map((c) => (c && c.el) || c),
    setHint(h) { this.hint = h; },
  }),
  card: (title, kids) => node('card', { title, children: kids }),
  select: () => ({ options() {}, set() {} }),
  segmented: (options, onChange) => {
    groups.push({ options, onChange });
    return { el: node('div', { attrs: { role: 'radiogroup' } }), set() {} };
  },
  isPhone: () => true,
};

require('../ui-nowplaying.js');
const card = UI.phoneAudioCard();
const row = card.el.children.find((r) => r.tag === 'row' && r.label.textContent === '[Phone sound goes through]');
assert.ok(row, 'the card draws the sound mode row');
const seg = row.children.find((c) => c.tag === 'div' && c.attrs.role === 'radiogroup');
assert.ok(seg, 'the row holds the sound mode radiogroup');
assert.strictEqual(seg.attrs['aria-label'], row.label.textContent, 'the group is named by its row’s translated label');
assert.deepStrictEqual(groups[0].options.map((o) => o.value), ['auto', 'adb', 'native'], 'Auto, Full (ADB) and Limited stay in order');
groups[0].onChange('adb');
assert.deepStrictEqual(sent, [{ soundVia: 'adb' }], 'a choice still saves soundVia');

console.log('ui-sound-via: ok');
