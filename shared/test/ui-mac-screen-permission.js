// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Renderer-only: both Mac Share screen pages with a fake bridge and a fake permissions object.
// It never reads TCC and never asks the system for anything.
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');

function element(tag, props = {}, children = []) {
  const node = {
    tag, ...props, children: children.filter(Boolean), attrs: { ...(props.attrs || {}) },
    dataset: {}, hidden: props.hidden === true, inert: false,
    style: { cssText: '', setProperty() {}, removeProperty() {} },
    classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
    append(...items) { this.children.push(...items); },
    prepend(...items) { this.children.unshift(...items); },
    replaceChildren(...items) { this.children = items; },
    addEventListener() {},
    setAttribute(key, value) { this.attrs[key] = value; },
    getAttribute(key) { return this.attrs[key]; },
    querySelector(selector) {
      if (selector === '.controls') {
        if (!this.controls) { this.controls = element('div'); this.children.push(this.controls); }
        return this.controls;
      }
      return element('div');
    },
    querySelectorAll() { return []; },
  };
  node.textContent = props.text ?? '';
  return node;
}

// One Mac Share screen page, loaded as the renderer loads it: a fake UI kit, a fake
// window.macshare bridge (the api proxy) and a fake ShareMap for Multi-device.
// `messages` translates chosen English keys, so a test can tell a translated label
// from a hard-coded one.
function page(file, messages = {}) {
  const nodes = [];
  const calls = [];
  const maps = [];
  const el = (tag, props = {}, children = []) => { const node = element(tag, props, children); nodes.push(node); return node; };
  const api = new Proxy({}, { get: (_target, key) => (...args) => { calls.push([key, ...args]); } });
  const row = (label, hint = '', controls = [], options = {}) => {
    const r = el('row', { label, hint, options }, controls);
    r.label = el('label', { text: label });
    r.hint = el('hint', { text: hint });
    r.setHint = (text) => { r.hint.textContent = text; };
    return r;
  };
  const UI = {
    el, api, row,
    tab(def) { UI.spec = def; },
    note(kind, text) {
      const n = el('note', { kind, text });
      n.set = (value) => { n.textContent = value || ''; n.hidden = !value; };
      return n;
    },
    card: (title, children, options) => el('card', { title, options }, children),
    button: (text, onclick, cls = '') => el('button', { text, onclick, class: cls }),
    switch: (change, options = {}) => {
      const n = el('input', { type: 'checkbox', ...options });
      return { el: n, set(value) { n.checked = !!value; }, disable(disabled) { n.disabled = !!disabled; } };
    },
    select: (options, change) => {
      const n = el('select', { options, change });
      return { el: n, options(values) { n.options = values; }, set(value) { n.value = value; } };
    },
    segmented: (options, change) => {
      const n = el('segment', { options, change });
      return { el: n, set(value) { n.value = value; }, disable(disabled) { n.disabled = !!disabled; } };
    },
    paceRow: () => Object.assign(el('row', { class: 'pace' }), { render() {} }),
    codecRow: () => Object.assign(el('row', { class: 'codec' }), { render() {} }),
    groupedSections: (groups) => el('sections', {}, groups.flatMap((group) => group.cards || [])),
    monitorLabel: (name) => name,
    fill: (text) => text,
    peer: (s) => ({ name: (s.client && s.client.name) || 'Other device', me: 'This Mac' }),
  };
  const I18n = {
    locale: 'en',
    t: (key, vars) => String(Object.hasOwn(messages, key) ? messages[key] : key).replace(/\{(\w+)\}/g, (match, name) => (vars && Object.hasOwn(vars, name) ? String(vars[name]) : match)),
  };
  const ShareMap = {
    create: (options) => {
      const n = el('div', { class: 'sm' });
      return { el: n, render(model) { maps.push({ options, model }); } };
    },
  };
  // A page script sees ShareMap and I18n both bare and on window.
  const context = { UI, I18n, ShareMap, document: { activeElement: null, addEventListener() {} }, setTimeout, clearTimeout, console };
  context.window = context;
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, file), 'utf8'), context, { filename: file });
  const body = el('section');
  const render = UI.spec.build(body, el('page'));
  return { tab: UI.spec, body, nodes, calls, maps, render };
}

const screen = { id: 1, name: 'Built-in Retina', label: 'Built-in Retina', primary: true, x: 0, y: 0, w: 1440, h: 900, width: 1440, height: 900, pixelWidth: 2880, pixelHeight: 1800, hz: 60 };

function state(over = {}) {
  return {
    client: { id: 'pc-1', name: 'Desk PC', os: 'win', rttMs: 4 },
    peers: [],
    displayMode: 'extend',
    streamInput: true,
    helper: { running: true },
    permissions: { screen: 'denied', accessibility: true, inputMonitoring: true },
    sharing: {
      on: false, displays: [screen], displayId: 1,
      virtual: { enabled: false, width: 1920, height: 1080, hiDPI: false },
      virtuals: [], virtualsMax: 4,
      bitrateMbps: 30, streamMaxHeight: 1440, fps: 0, audio: false, remote: true, codec: 'h264', pace: 'fast',
    },
    stream: { status: 'error: Screen Recording permission required', displays: [], targets: [] },
    ...over,
  };
}

for (const [label, file] of [['Direct', '../../mac/ui-display.js'], ['Mesh', '../../mac/mesh/ui-display.js']]) {
  test(`${label} Share screen: a refused Screen Recording says why, opens its Settings pane and disables sharing`, () => {
    const p = page(file);
    const denied = state();
    p.render(denied);
    const gate = p.nodes.find((n) => n.class === 'note bad hub-top');
    assert.ok(gate, 'the refusal is shown');
    assert.equal(gate.hidden, false);
    const words = p.nodes.find((n) => n.class === 'hub-top-text');
    assert.match(words.textContent, /Screen Recording isn’t allowed/, 'it says what is wrong');
    assert.match(words.textContent, /can’t be shared/, 'in plain words');
    assert.match(words.textContent, /System Settings › Privacy & Security › Screen Recording/, 'and where the switch is');
    assert.equal(p.tab.master.disabled(denied), true, 'the sharing switch is disabled');
    for (const child of p.body.children) {
      if (child === gate) continue;
      assert.equal(child.inert, true, 'every other control on the page is inert');
    }
    assert.notEqual(gate.inert, true, 'the recovery stays usable');
    const open = p.nodes.find((n) => n.text === 'Open System Settings');
    assert.ok(open, 'a recovery action is offered');
    open.onclick();
    assert.deepEqual(p.calls, [['openSettings', 'screen']], 'it opens the real pane, and asks for no prompt');
    assert.equal(p.calls.some(([call]) => call === 'allowPermission'), false);
  });

  test(`${label} Share screen: sharing can still be stopped, and everything comes back when it is allowed`, () => {
    const p = page(file);
    const denied = state();
    assert.equal(p.tab.master.disabled({ ...denied, sharing: { ...denied.sharing, on: true } }), false, 'while sharing, the switch still stops it');
    const undecided = state({ permissions: { screen: 'not-determined', accessibility: true, inputMonitoring: true } });
    p.render(undecided);
    assert.equal(p.nodes.find((n) => n.class === 'note bad hub-top').hidden, true, 'not decided yet is not a refusal');
    assert.equal(p.tab.master.disabled(undecided), false, 'it may still ask macOS');
    const granted = state({ permissions: { screen: 'granted', accessibility: true, inputMonitoring: true } });
    p.render(granted);
    assert.equal(p.nodes.find((n) => n.class === 'note bad hub-top').hidden, true, 'no refusal when it is allowed');
    assert.equal(p.tab.master.disabled(granted), false);
    for (const child of p.body.children) assert.equal(child.inert, false);
  });

  test(`${label} Share screen: the Extend/Mirror group is named by the Mode row label it shows`, () => {
    const p = page(file, { Mode: 'Modo' });
    const modeRow = p.nodes.find((n) => n.tag === 'row' && n.label && n.label.textContent === 'Modo');
    assert.ok(modeRow, 'the Mode row shows the translated label');
    const group = p.nodes.find((n) => n.tag === 'segment' && (n.options || []).some((option) => option.value === 'extend'));
    assert.ok(group, 'the row holds the Extend/Mirror segmented group');
    assert.equal(group.getAttribute('aria-label'), 'Modo', 'the group is named by the Mode row’s translated label');
    assert.equal(modeRow.label.textContent, 'Modo', 'the visible row label is unchanged');
  });
}

test('both Mac main processes map screen to the documented Screen Recording pane', () => {
  for (const file of ['../../mac/ipc.js', '../../mac/mesh/ipc.js']) {
    const source = fs.readFileSync(path.join(__dirname, file), 'utf8');
    assert.match(source, /screen: 'x-apple\.systempreferences:com\.apple\.preference\.security\?Privacy_ScreenCapture'/, file);
  }
});
