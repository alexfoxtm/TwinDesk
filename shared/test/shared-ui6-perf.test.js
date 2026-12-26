// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Run: node --test shared/test/shared-ui6-perf.test.js
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const { test } = require('node:test');
const vm = require('node:vm');
const { REPO, makeContext } = require('./mac-window-refresh.js');

function load(context, ...files) {
  for (const file of files) vm.runInContext(fs.readFileSync(REPO + '/' + file, 'utf8'), context, { filename: file });
}

test('Deck builds only the rows that fit, after filtering sessions by tool', async () => {
  const mix = ['Music', 'Browser', 'Chat'].map((name) => ({ name, level: 0.5 }));
  const sessions = ['claude', 'codex', 'codex', 'codex'].map((tool, i) => ({ tool, title: 'Task ' + i, state: 'idle' }));
  const { context } = makeContext({ deckState: async () => ({ mix, agents: { sessions } }) });
  load(context, 'shared/lang/en.js', 'shared/i18n.js', 'mac/i18n.js', 'shared/protocol.js', 'mac/control.js',
    'shared/deck-model.js', 'shared/deck-catalog.js', 'shared/deck-icons.js');
  const { UI, document } = context;
  const el = UI.el;
  let made = 0;
  UI.el = (...args) => {
    const node = el(...args);
    if (node.classList.contains('deck-w-row')) made++;
    return node;
  };
  load(context, 'shared/ui-deck.js');
  const tiles = ['mixer', 'agents'].map((what, x) => ({ id: what, x, y: 0, w: 1, h: 1, action: { k: 'widget', what, tool: 'codex' } }));
  const render = UI.tabs.find((d) => d.id === 'deck').build(document.body);
  render({ deck: { layout: { spaces: [{ pages: [{ tiles }] }] } } });
  await new Promise(setImmediate); // initial deckState fetch and paint
  assert.deepEqual(document.body.querySelectorAll('.deck-w-name').map((n) => n.textContent), ['Music', 'Browser', 'Task 1', 'Task 2']);
  assert.equal(made, 4);
});

test('a snapped drag reuses the map until a display update arrives at the same position', () => {
  const { context, counters } = makeContext();
  load(context, 'shared/kvm-geom.js', 'shared/kvm-map-ui.js');
  const map = context.KvmMapUI.create({ onMove() {} });
  const display = { id: 'a', x: 0, y: 0, w: 1440, h: 900 };
  const data = { mine: [display], theirs: [{ ...display, id: 'b' }], side: 'right', along: 0 };
  map.update(data);
  const svg = map.el.firstChild;
  svg.createSVGPoint = () => ({ matrixTransform() { return this; } });
  svg.getScreenCTM = () => ({ inverse() {} });
  const pointer = (node, type, y) => node.dispatchEvent({ type, pointerId: 1, clientX: 0, clientY: y, preventDefault() {} });
  pointer(svg.children[1], 'pointerdown', 0);
  const mine = svg.firstChild;
  counters.on = true;
  pointer(svg, 'pointermove', 1);
  assert.equal(counters.created, 0);
  pointer(svg, 'pointermove', 120);
  assert.equal(svg.firstChild, mine);
  assert.equal(svg.children[2].getAttribute('y1'), '120');
  map.update({ ...data, mine: [display, { ...display, id: 'c', x: -1440 }] });
  pointer(svg, 'pointermove', 120);
  assert.equal(svg.firstChild.querySelectorAll('rect').length, 2);
  pointer(svg, 'pointerup', 120);
  assert.equal(svg.children[1].getAttribute('class'), 'kvm-map-theirs');
});
