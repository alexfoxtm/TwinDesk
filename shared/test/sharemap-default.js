// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
'use strict';

const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { test } = require('node:test');
const { createContext, runInContext } = require('node:vm');

const el = (tag, props = {}, children = []) => ({
  tag, ...props, children: [...children], style: {},
  append(...items) { this.children.push(...items); },
  set textContent(text) { this.children = []; this.text = text; },
  querySelector() { return el('div'); },
  addEventListener() {},
  setAttribute() {},
  setHint() {},
  set() {},
  options() {},
});

const visible = (node) => node.hidden ? [] : [node, ...node.children.flatMap(visible)];

test('Share screen cards can restore the shared setting from an assignment or explicit Off', () => {
  const assignments = [];
  const UI = {
    el, tab(spec) { this.spec = spec; },
    api: { setStreamTarget(id, choice) { assignments.push([id, choice.mode, choice.start === true]); } },
    note: () => el('div'), switch: () => el('input'), segmented: () => { const seg = el('div'); seg.el = seg; return seg; }, select: () => { const s = el('select'); s.el = s; return s; },
    row: (_label, _hint, controls) => el('div', {}, controls), card: (_title, children) => el('section', {}, children),
    button: (text, onclick) => el('button', { text, onclick }),
    paceRow: () => el('div', { render() {} }), monitorLabel: (name) => name,
    peer: () => ({ name: 'iPad' }), fill: (text) => text,
  };
  const context = createContext({ UI, I18n: { t: (key) => key }, document: { addEventListener() {} }, setTimeout });
  context.window = context;
  for (const file of ['../ui-sharemap.js', '../../mac/mesh/ui-display.js']) {
    runInContext(readFileSync(require.resolve(file), 'utf8'), context, { filename: file });
  }

  const display = (id, name, primary = false) => ({ id, name, primary, x: 0, y: 0, w: 1280, h: 720 });
  const displays = [display('1', 'Built-in', true), display('101', 'TwinDesk 2')];
  const extra = { slot: 1, instance: 7, displayId: 101, width: 1280, height: 720, name: 'TwinDesk 2' };
  const selected = { id: 'pad1', name: 'Selected iPad', displayId: '101', mode: 'mirror', status: 'live', sharing: true };
  const off = { id: 'pad2', name: 'Other iPad', mode: 'none', status: 'off' };
  const button = (card, label) => visible(card).find((n) => n.tag === 'button' && n.text === label);

  for (const targets of [[selected], [off, selected]]) {
    const body = el('div');
    const render = UI.spec.build(body);
    const state = {
      helper: { running: true }, displayMode: 'mirror', client: {},
      peers: targets.map((target) => ({ id: target.id, os: 'ios', connected: true, selected: target === selected })),
      sharing: { on: true, displayId: 1, displays, virtual: { enabled: false }, virtuals: [extra] },
      stream: { targets, displays, status: 'live' },
    };
    const cards = () => visible(body).filter((n) => n.class?.split(' ').includes('sm-card'));
    render(state);
    assert.equal(cards().length, targets.length);
    const [current, other] = cards();
    assert.ok(current.class.includes('current'));
    button(current, 'Use default').onclick();
    assert.deepEqual(assignments.pop(), [selected.id, 'default', false]);
    button(current, 'Stop sharing here').onclick();
    assert.deepEqual(assignments.pop(), [selected.id, 'none', false]);
    if (other) {
      assert.equal(button(other, 'Stop sharing here'), undefined);
      assert.deepEqual(assignments, [], 'explicit Off stays in effect until the user changes it');
      button(other, 'Share to {device}').onclick();
      assert.deepEqual(assignments.pop(), [off.id, 'mirror', true]);
      button(other, 'Use default').onclick();
      assert.deepEqual(assignments.pop(), [off.id, 'default', false]);
    }

    state.stream.targets = targets.map((target) => target === selected ? { ...target, mode: 'default' } : target);
    render(state);
    const [following] = cards();
    assert.ok(following.class.includes('current'));
    assert.equal(button(following, 'Use default'), undefined);
    assert.ok(button(following, 'Stop sharing here'), 'the shared Mirror assignment is active on Default');
  }
});
