// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Run: env -u NODE_PATH node --test shared/test/shared-ui9-perf.test.js
'use strict';

const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { test } = require('node:test');
const { runInContext } = require('node:vm');
const { REPO, makeContext } = require('./mac-window-refresh.js');

function mount() {
  const { context, counters } = makeContext();
  for (const file of ['shared/lang/en.js', 'shared/i18n.js', 'mac/i18n.js', 'shared/protocol.js',
    'mac/control.js', 'shared/cursor-portals.js', 'shared/ui-cursor-portals.js']) {
    runInContext(readFileSync(REPO + '/' + file, 'utf8'), context, { filename: file });
  }
  const editor = runInContext('CursorPortalsUI.create()', context);
  context.document.body.append(editor.el);
  const mine = [{ id: '1', name: 'Desk', x: 0, y: 0, w: 100, h: 100 }];
  const peer = { id: 'peer', name: 'Office', os: 'mac', displays: mine, rules: [] };
  const push = () => editor.update({ kvm: { portalsOn: true }, input: { portals: { supported: true, mine, peers: [peer] } } });
  push();
  return { el: editor.el, document: context.document, counters, peer, push };
}

test('portal drags only write changed coordinates and keep the same focused endpoint after snapping', () => {
  const { el, document, counters } = mount();
  const svg = el.querySelector('.cp-mine .cp-svg');
  svg.getBoundingClientRect = () => ({ left: 0, top: 0, width: 300, height: 180 });
  const edge = svg.querySelector('.cp-edge');
  const x = +edge.getAttribute('x1');
  const width = +edge.getAttribute('x2') - x;
  const point = (f) => ({ clientX: x + f * width, clientY: +edge.getAttribute('y1') });
  edge.click();
  const end = () => svg.querySelectorAll('.cp-handle')[1];
  const bar = () => svg.querySelector('.cp-range');
  const drag = (node, from, to, start, finish) => {
    node.onpointerdown({ ...point(from), currentTarget: node });
    counters.on = true;
    node.onpointermove(point(to));
    node.onpointermove(point(to + 0.001));
    counters.on = false;
    assert.equal(counters.created, 0);
    assert.deepEqual(counters.redundant, []);
    assert.equal(+bar().getAttribute('x1'), point(start).clientX);
    assert.equal(+bar().getAttribute('x2'), point(finish).clientX);
    assert.equal(bar().getAttribute('x2'), end().getAttribute('cx'));
    assert.equal(document.activeElement, end());
    node.onpointerup();
    assert.equal(document.activeElement, end());
  };
  end().focus();
  drag(end(), 1, 0.4, 0, 0.4);
  assert.equal(end().getAttribute('aria-valuenow'), '40');
  drag(bar(), 0.2, 0.45, 0.25, 0.65);
  assert.deepEqual(svg.querySelectorAll('.cp-handle').map((h) => h.getAttribute('aria-valuenow')), ['25', '65']);
});

test('hover leaves unrelated portal rows alone and survives a redraw without retaining stale highlights', () => {
  const { el, peer, push, counters } = mount();
  peer.rules = ['top', 'bottom'].map((side) => ({
    id: side, source: { display: '1', side, from: 0, to: 1 },
    target: { display: '1', side, from: 0, to: 1 }, modifiers: ['Command'], key: '',
  }));
  push();
  const hits = () => el.querySelectorAll('.cp-mine .cp-saved-hit');
  const highlighted = () => el.querySelectorAll('.cp-hover').map((n) => n.getAttribute('data-rule-id'));
  counters.on = true;
  hits()[0].onpointerenter();
  hits()[1].onpointerenter();
  hits()[0].onpointerleave();
  counters.on = false;
  assert.deepEqual(counters.redundant, []);
  assert.deepEqual(highlighted(), ['bottom', 'bottom', 'bottom']);
  peer.name = 'Studio';
  push();
  assert.deepEqual(highlighted(), ['bottom', 'bottom', 'bottom']);
  hits()[1].onpointerleave();
  assert.deepEqual(highlighted(), []);
});
