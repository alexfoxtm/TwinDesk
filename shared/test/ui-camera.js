// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Run: node shared/test/ui-camera.js
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const { test } = require('node:test');
const vm = require('node:vm');

const filename = require.resolve('../ui-camera.js');
const source = fs.readFileSync(filename, 'utf8');

function mountCamera({ padCard, tabbed, api = {}, i18n, names = { name: 'Pixel 9' } }) {
  const noop = () => {};
  const el = (_tag, _props, children = []) => ({
    style: {}, children, attrs: {},
    setAttribute(name, value) { this.attrs[name] = String(value); },
    getAttribute(name) { return Object.prototype.hasOwnProperty.call(this.attrs, name) ? this.attrs[name] : null; },
    replaceChildren(...nodes) { this.children = nodes; },
  });
  const control = () => ({ el: el(), set: noop, disable: noop, options: noop });
  const segments = [];
  const segmented = (options) => { const ctrl = { options, el: el(), set: noop, disable: noop }; segments.push(ctrl); return ctrl; };
  const rows = [];
  const body = el();
  body.append = (...children) => body.children.push(...children);
  let page;
  const UI = {
    api, el, padCard, tabbed,
    tab: (def) => { page = def; },
    deviceKind: () => 'computer',
    // As UI.fill does in the app: the peer's names fill {name}, {me}, ….
    fill: (text) => String(text).replace(/\{(\w+)\}/g, (m, k) => (k in names ? names[k] : m)),
    button: () => el(),
    segmented,
    select: control,
    switch: control,
    row: (text, _hint, children = []) => {
      const row = { label: { textContent: text, dataset: {} }, children, setHint: noop };
      rows.push(row);
      return row;
    },
    card: (_title, children) => el('div', {}, children),
    note: () => el(),
  };
  vm.runInNewContext(source, { UI, window: i18n ? { I18n: i18n } : {}, document: { querySelector: () => null } }, { filename });
  return { body, segments, rows, names, render: page.build(body) };
}

test('Camera & Controller renders state through both tabs with one set of camera cards', (t) => {
  const pads = { cards: [{}], update: t.mock.fn() };
  const tabs = { update: t.mock.fn() };
  const tabbed = t.mock.fn(() => tabs);
  const camera = t.mock.fn();
  const setPads = t.mock.fn();
  const { body, render } = mountCamera({ padCard: () => pads, tabbed, api: { camera, setPads } });
  const state = { camera: { on: true }, pads: { on: false } };

  render(state);

  assert.equal(tabbed.mock.callCount(), 1);
  const [pageId, groups] = tabbed.mock.calls[0].arguments;
  assert.equal(pageId, 'camera');
  assert.deepEqual(Array.from(groups, (group) => group.id), ['camera', 'controller']);
  const [cameraGroup, controllerGroup] = groups;
  assert.equal(cameraGroup.cards.length, 5);
  assert.deepEqual(Array.from(cameraGroup.cards[0].children, (row) => row.label.textContent),
    ['Take a photo with the phone', 'Scan a document with the phone']);
  assert.equal(controllerGroup.cards, pads.cards);
  assert.deepEqual(body.children, [tabs]);
  assert.equal(pads.update.mock.callCount(), 1);
  assert.equal(pads.update.mock.calls[0].arguments[0], state);
  assert.equal(tabs.update.mock.callCount(), 1);
  assert.equal(tabs.update.mock.calls[0].arguments[0], state);

  assert.equal(cameraGroup.toggle.get(state), true);
  assert.equal(controllerGroup.toggle.get(state), false);
  assert.equal(controllerGroup.toggle.disabled({}), true);
  cameraGroup.toggle.set(false);
  controllerGroup.toggle.set(true);
  assert.equal(camera.mock.calls[0].arguments[0].do, 'on');
  assert.equal(camera.mock.calls[0].arguments[0].on, false);
  assert.equal(setPads.mock.calls[0].arguments[0].on, true);
});

test('Camera renders its cards directly without the tab helper', (t) => {
  const pads = { cards: [{}], update: t.mock.fn() };
  const { body, render } = mountCamera({ padCard: () => pads });
  const state = {};

  render(state);

  assert.equal(body.children.length, 5);
  assert.equal(pads.update.mock.callCount(), 1);
  assert.equal(pads.update.mock.calls[0].arguments[0], state);
});

test('Camera names its facing group by its resolved Camera row and the quality group by Quality', (t) => {
  const pads = { cards: [{}], update: t.mock.fn() };
  // The app's two label steps: I18n.t, then UI.fill for {name}.
  const I18n = { t: (text, vars) => `⟨${String(text).replace(/\{(\w+)\}/g, (m, k) => vars && k in vars ? String(vars[k]) : m)}⟩` };
  const { segments, rows, names, render } = mountCamera({ padCard: () => pads, i18n: I18n });

  render({});

  const facing = segments.find((s) => s.options.some((o) => o.value === 'front'));
  const quality = segments.find((s) => s.options.some((o) => o.value === '3840'));
  assert.ok(facing, 'the facing group is built');
  assert.ok(quality, 'the quality group is built');
  const facingRow = rows.find((row) => row.children.includes(facing));
  const qualityRow = rows.find((row) => row.children.includes(quality.el));
  assert.equal(facingRow.label.textContent, '⟨Camera on Pixel 9⟩');
  assert.equal(facing.el.attrs['aria-label'], facingRow.label.textContent);
  assert.equal(quality.el.attrs['aria-label'], qualityRow.label.textContent);
  assert.equal(qualityRow.label.textContent, '⟨Quality⟩');

  // Another device: the visible row and the group's name both follow it.
  names.name = 'iPhone 17';
  render({});
  assert.equal(facingRow.label.textContent, '⟨Camera on iPhone 17⟩');
  assert.equal(facing.el.attrs['aria-label'], facingRow.label.textContent);
});
