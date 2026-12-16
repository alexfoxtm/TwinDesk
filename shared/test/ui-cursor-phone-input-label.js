// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The phone input segmented group in the Cursor tab is named for a screen reader
// by the translated label its row already shows, in both the Direct and the Mesh
// shell. The group's options, change handler and the row's show/hide gate stay
// as they were.
// Run with: node shared/test/ui-cursor-phone-input-label.js
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

function load(file) {
  const nodes = [], rows = [], segments = [], calls = [];
  let tab;
  const node = (tag, opts = {}, children = []) => {
    const n = {
      tag, ...opts, children: [...children], dataset: {}, attrs: { ...(opts.attrs || {}) },
      hidden: false, disabled: false, value: '',
      append(...items) { this.children.push(...items); },
      prepend(...items) { this.children.unshift(...items); },
      replaceChildren(...items) { this.children = items; },
      classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
      setAttribute(k, v) { n.attrs[k] = v; },
      getAttribute(k) { return n.attrs[k]; },
      querySelector() { return node('input'); },
    };
    n.textContent = opts.text || '';
    nodes.push(n);
    return n;
  };
  const UI = {
    tab(def) { tab = def; },
    el: node,
    api: new Proxy({}, { get: (_, key) => (...args) => calls.push([key, ...args]) }),
    note(kind, text) { const n = node('note', { kind, text }); n.set = (v) => { n.textContent = v; }; return n; },
    cursorLock() { return { el: node('lock'), update() {} }; },
    keyRecorder() { return { el: node('recorder'), set() {} }; },
    select(options, change) {
      const el = node('select', { options });
      return { el, options, change, set(v) { el.value = v; } };
    },
    row(label, hint, controls = []) {
      const n = node('row', {}, controls);
      n.label = node('label', { text: label });
      n.hint = node('hint', { text: hint || '' });
      n.setHint = (v) => { n.hint.textContent = v; };
      rows.push(n);
      return n;
    },
    card(title, children = [], opts = {}) { return node('card', { title, ...opts }, children); },
    switch(change, opts = {}) {
      const el = node('switch', opts);
      return { el, set(v) { el.value = v; }, disable(v) { el.disabled = !!v; } };
    },
    slider(opts, change) {
      const el = node('slider');
      const input = node('input');
      el.querySelector = () => input;
      return { el, set(v) { input.value = v; } };
    },
    segmented(options, change) {
      const el = node('segment', { options });
      const api = { el, change, set(v) { el.value = v; }, disable(d) { el.disabled = !!d; } };
      segments.push(api);
      return api;
    },
    button(label, click) { return node('button', { text: label, onclick: click }); },
    groupedSections(groups) { return node('groups', {}, groups.flatMap((g) => g.cards || [])); },
    pair(...children) { return node('pair', {}, children); },
    dir(id, children) { return node('dir', { id }, children); },
    peer(s) { const phone = !!(s && s.phone); return { me: 'This Mac', Name: 'Peer', name: 'Peer', phone, iphone: false }; },
    kvmStatus() { return ['info', 'Ready']; },
    fill(text) { return text; },
    isPhone(s) { return !!(s && s.phone); },
    HOTKEYS: { AltRight: 'Right Option' },
  };
  const I18n = { t: (key) => 'T:' + key };
  const CursorPortalsUI = { create: () => ({ el: node('portals'), update() {} }) };
  const KvmMapUI = { create: () => ({ el: node('map'), update() {} }) };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../..', file), 'utf8'),
    { UI, I18n, CursorPortalsUI, KvmMapUI, window: {} }, { filename: file });
  const render = tab.build(node('body'), node('page'));
  return { nodes, rows, segments, calls, render };
}

function state(phone) {
  return {
    client: { name: 'Synthetic peer' },
    kvm: { speed: 1, scrollSpeed: 1, resistancePx: 100, portalsOn: false, driveOther: false, beDriven: false,
      reverseScroll: false, gestures: true, syncPads: false, shakeHome: true, ble: true },
    ...(phone ? { phone: { bridge: { inputMode: 'auto', state: 'ready', input: 'adb' } } } : {}),
  };
}

// Direct shell: Auto / Full (ADB) / Limited (Accessibility).
const direct = load('mac/ui-cursor.js');
const directRow = direct.rows.find((r) => r.label.textContent === 'T:Control the phone with');
assert.ok(directRow, 'the Cursor tab draws the phone input row');
const directSeg = direct.segments.find((s) => s.el === directRow.children[0]);
assert.ok(directSeg, 'the row holds the phone input segmented group');
assert.deepStrictEqual(Array.from(directSeg.el.options, (o) => o.value), ['auto', 'adb', 'phone'], 'the three input modes are unchanged');
assert.strictEqual(directSeg.el.attrs['aria-label'], directRow.label.textContent, 'the group is named by its translated row label');
direct.calls.length = 0;
directSeg.change('auto');
assert.deepStrictEqual(direct.calls.map(([k, v]) => [k, { ...v }]), [['setPhone', { input: 'adb', inputPicked: false }]], 'Auto still unpicks the mode');
directSeg.change('phone');
assert.deepStrictEqual(direct.calls.map(([k, v]) => [k, { ...v }]).at(-1), ['setPhone', { input: 'phone', inputPicked: true }], 'Limited still picks the mode');
const directCard = direct.nodes.find((n) => n.tag === 'card' && n.title === 'T:Phone');
direct.render(state(true));
assert.strictEqual(directCard.hidden, false, 'the phone card shows with a phone peer');
direct.render(state(false));
assert.strictEqual(directCard.hidden, true, 'the phone card hides with a computer peer');

// Mesh shell: ADB / Accessibility, in the direction row.
const mesh = load('mac/mesh/ui-cursor.js');
const meshRow = mesh.rows.find((r) => r.label.textContent === 'T:Through');
assert.ok(meshRow, 'the Multi-device Cursor tab draws the phone input row');
const meshSeg = mesh.segments.find((s) => s.el === meshRow.children[0]);
assert.ok(meshSeg, 'the row holds the phone input segmented group');
assert.deepStrictEqual(Array.from(meshSeg.el.options, (o) => o.value), ['adb', 'phone'], 'the two input modes are unchanged');
assert.strictEqual(meshSeg.el.attrs['aria-label'], meshRow.label.textContent, 'the group is named by its translated row label');
mesh.calls.length = 0;
meshSeg.change('phone');
assert.deepStrictEqual(mesh.calls.map(([k, v]) => [k, { ...v }]), [['setPhone', { input: 'phone', inputPicked: true }]], 'choosing Accessibility still picks the mode');
mesh.render(state(true));
assert.strictEqual(meshRow.hidden, false, 'the row shows with a phone peer');
mesh.render(state(false));
assert.strictEqual(meshRow.hidden, true, 'the row hides with a computer peer');

console.log('ui-cursor-phone-input-label: both shells name the phone input group by its row label');
