// TwinDesk — GPL-3.0, see LICENSE.
// Run: node --test mac/test/mac-ui2-perf.test.js
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const vm = require('node:vm');
const { REPO, SCRIPTS, STATE, makeContext, pageFor } = require('../../shared/test/mac-window-refresh');

function load(context, files) {
  for (const file of files) vm.runInContext(fs.readFileSync(path.join(REPO, file), 'utf8'), context, { filename: file });
}

test('Direct sidebar gaps follow the visible tabs when the peer changes', () => {
  let push;
  const { context } = makeContext({ onState(fn) { push = fn; }, getState: () => new Promise(() => {}) });
  context.requestIdleCallback = () => {};
  load(context, [...SCRIPTS, 'mac/page-idle.js', 'mac/ui-start.js']);
  const nav = context.document.getElementById('nav');
  function gaps(client) {
    push({ ...structuredClone(STATE), client });
    const result = [];
    let visible = false;
    for (const item of [...nav.children].reverse()) {
      if (item.classList.contains('gap')) {
        assert.equal(item.hidden, !visible);
        result.push(item.hidden);
        visible = false;
      } else if (item.querySelector('.nav-item') && !item.hidden) visible = true;
    }
    return result;
  }
  const mac = gaps(STATE.client);
  assert.notDeepEqual(gaps({ id: 'p', name: 'Phone', os: 'android' }), mac);
  gaps(null);
  assert.deepEqual(gaps(STATE.client), mac);
});

test('Direct Mouse reuses an unchanged map, but the host can reject a drag', () => {
  let move;
  const { context, counters } = makeContext({ moveKvm(v) { move = v; } });
  load(context, [...SCRIPTS, 'shared/lang/de.js']);
  const { UI, document, I18n } = context;
  const def = UI.tabs.find((t) => t.id === 'cursor');
  const { body } = pageFor(document, I18n, def);
  const render = def.build(body);
  const s = structuredClone(STATE);
  s.kvm = { pcSide: 'right', speed: 1, resistancePx: 120 };
  s.input.map = { mine: [{ id: 'm', x: 0, y: 0, w: 1200, h: 800 }],
    theirs: [{ id: 't', x: 0, y: 0, w: 900, h: 600 }], along: 0 };
  const push = () => { UI.state = structuredClone(s); render(UI.state); };
  push();
  const svg = body.querySelector('.kvm-map-svg');
  const remote = () => svg.querySelector('.kvm-map-theirs');
  const original = remote();
  const x = () => remote().firstChild.getAttribute('x');
  const right = x();
  s.input.where = 'driving';
  counters.on = true;
  push();
  counters.on = false;
  assert.equal(counters.created, 0);
  assert.ok(remote() === original);

  svg.createSVGPoint = () => ({ matrixTransform() { return this; } });
  svg.getScreenCTM = () => ({ inverse() {} });
  const drag = (target, type, clientX) => target.dispatchEvent({ type, clientX, clientY: 300, pointerId: 1, preventDefault() {} });
  drag(remote(), 'pointerdown', 1400);
  drag(svg, 'pointermove', -700);
  drag(svg, 'pointerup', -700);
  assert.equal(move.side, 'left');
  assert.notEqual(x(), right);
  push();
  assert.equal(x(), right);
  s.kvm.pcSide = 'left';
  s.client.name = 'Studio';
  push();
  assert.notEqual(x(), right);
  assert.match(svg.getAttribute('aria-label'), /Studio/);
  Object.assign(I18n, context.TwinDeskI18n.create('de'));
  push();
  assert.match(svg.getAttribute('aria-label'), /Studio ist /);
  s.input.map.theirs = [];
  push();
  assert.ok(remote().classList.contains('placeholder'));
});
