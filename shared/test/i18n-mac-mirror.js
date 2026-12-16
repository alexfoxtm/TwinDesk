// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Mirroring page's mode group (shared/ui-mirror.js): Auto / Full (ADB) / Limited is a
// radiogroup, and it is named by the translated row label it already shows, on the group
// only. The real page script runs in a VM with a synthetic DOM.
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const runtime = require('../i18n.js');

function load(language) {
  let tab;
  const segments = [];
  const rows = [];
  const node = (tag, opts = {}, children = []) => {
    const n = { tag, value: '', ...opts, children: [], dataset: {},
      append(...items) { this.children.push(...items); },
      replaceChildren(...items) { this.children = items; },
      setAttribute(k, v) { (this.attrs ||= {})[k] = v; },
      set(v) { this.value = v; },
      disable(v) { this.disabled = v; },
      setHint(v) { this.hint.textContent = v; } };
    for (const child of [].concat(children)) if (child != null && child !== false) n.append(child);
    return n;
  };
  const sent = [];
  const UI = {
    tab(spec) { if (spec.id === 'mirror') tab = spec; },
    el: node,
    api: { setPhone: (value) => sent.push(value), phoneScreen: () => {} },
    row(label, hint, controls = [], opts) {
      const r = node('row', { literal: opts && opts.literal }, controls);
      r.label = node('label', { text: label });
      r.hint = node('hint', { text: hint });
      rows.push(r);
      return r;
    },
    segmented(options, onChange) {
      const el = node('segment');
      const buttons = options.map((o) => {
        const b = node('button', { text: o.label });
        b.onclick = () => onChange(o.value);
        el.append(b);
        return b;
      });
      const seg = { el, buttons, options, value: '', set(v) { this.value = v; }, disable(v) { this.disabled = v; } };
      segments.push(seg);
      return seg;
    },
    button(text, onclick, kind) { return node('button', { text, onclick, kind }); },
    select() { return { el: node('select'), set() {}, options() {} }; },
    switch() { return { el: node('switch'), set() {}, disable() {} }; },
    card(title, children) { return node('card', { title }, children); },
    go() {},
    onBle: () => false,
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../ui-mirror.js'), 'utf8'),
    { UI, window: { I18n: language }, navigator: { platform: 'MacIntel' } },
    { filename: 'shared/ui-mirror.js' });
  const body = node('body');
  const render = tab.build(body);
  const state = { phone: { connected: { id: 'fixture', name: 'Fixture Phone' }, bridge: { state: 'ready', mirrorMode: 'adb' } } };
  render(state);
  return { UI, rows, segments, sent, render, state };
}

const en = runtime.create('en');
const zh = runtime.create('zh-CN');
assert.notStrictEqual(zh.t('Show the screen through'), 'Show the screen through',
  'the zh-CN fixture is translated, so a fixed English name fails');

for (const [locale, language] of [['en', en], ['zh-CN', zh]]) {
  const page = load(language);
  const row = page.rows.find((r) => r.label.text === language.t('Show the screen through'));
  assert.ok(row, `${locale}: Mirroring draws the Show the screen through row`);
  const seg = page.segments.find((s) => s.el === row.children[0]);
  assert.ok(seg, `${locale}: the row holds the Auto / Full (ADB) / Limited segmented group`);
  assert.strictEqual(row.label.text, language.t('Show the screen through'), `${locale}: the row shows the translated label`);
  assert.strictEqual((seg.el.attrs || {})['aria-label'], row.label.text,
    `${locale}: the mode group is named by its row’s translated label`);
  // Group only: each radio keeps its own visible option label and gets no name of its own.
  assert.deepStrictEqual(Array.from(seg.buttons, (b) => b.text),
    [language.t('Auto'), language.t('Full (ADB)'), language.t('Limited')], `${locale}: all three options keep their labels`);
  for (const b of seg.buttons) {
    assert.strictEqual((b.attrs || {})['aria-label'], undefined, `${locale}: a radio is not renamed by the row label`);
  }
  // Behaviour is unchanged: the bridge's mode is selected, and choosing one still saves it.
  assert.strictEqual(seg.value, 'adb', `${locale}: the group shows the bridge’s mode`);
  seg.buttons[2].onclick();
  assert.deepStrictEqual(JSON.parse(JSON.stringify(page.sent)), [{ mirror: 'native' }], `${locale}: choosing Limited still saves it`);
}

console.log('i18n-mac-mirror: the mode group is named by its translated row label, group only');
