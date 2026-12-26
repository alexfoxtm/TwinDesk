// TwinDesk — Copyright (C) 2026 inukaasith, Erdoğan Yeşil. GPL-3.0, see LICENSE.
'use strict';

const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { test } = require('node:test');
const { runInContext } = require('node:vm');
const { makeContext, REPO, STATE } = require('../../../shared/test/mac-window-refresh');

function page(file, api) {
  const { context, counters } = makeContext(api);
  for (const script of ['shared/lang/en.js', 'shared/i18n.js', 'mac/i18n.js', 'shared/protocol.js',
    'mac/control.js', 'shared/ui-monitor-map.js', 'shared/ui-sharemap.js', 'mac/mesh/' + file]) {
    runInContext(readFileSync(join(REPO, script), 'utf8'), context, { filename: script });
  }
  const { document, UI } = context;
  const body = document.createElement('div');
  const render = UI.tabs[0].build(body);
  const state = structuredClone(STATE);
  return { document, UI, I18n: context.I18n, body, counters, state, push: () => render(UI.state = structuredClone(state)) };
}

test('Multi-device keeps monitor focus on unrelated pushes and uses new names and world coordinates', () => {
  const moves = [];
  const { body, counters, document, push, state } = page('ui-multi.js', { moveOnMap: (m) => moves.push(m) });
  state.peers = [{ id: 'desk', name: 'Studio', os: 'mac', connected: true }];
  state.layout = { map: {
    monitors: [{ dev: 'desk', x: 0, y: 0, w: 1280, h: 720 }],
    world: { desk: { x: 0, y: 0 } },
  } };
  push();
  const device = body.querySelector('.mm-dev');
  device.focus();
  counters.on = true;
  state.mesh.autoJoin = true;
  push();
  counters.on = false;
  assert.equal(counters.created, 0);
  assert.equal(body.querySelector('.mm-dev'), device);
  assert.equal(document.activeElement, device);
  const right = () => document.activeElement.dispatchEvent({ type: 'keydown', key: 'ArrowRight', preventDefault() {} });
  right();
  state.layout.map.world.desk.x = 500;
  push();
  right();
  assert.equal(moves[1].x, moves[0].x + 500);
  state.peers[0].name = 'Office';
  state.layout.map.online = { desk: false };
  push();
  assert.match(document.activeElement.getAttribute('aria-label'), /Office.*Not connected/);
});

test('Share screen updates only changed statistics and refreshes map geometry and virtual target bindings', () => {
  const calls = [];
  const { body, counters, document, UI, I18n, push, state } = page('ui-display.js', {
    setStreamTarget: (id, choice) => calls.push([id, choice.displayInstance]),
  });
  const display = { id: '1', name: 'Display 1', label: 'Display 1', x: 0, y: 0, w: 1920, h: 1080 };
  const extra = { slot: 1, instance: 2, displayId: 1, width: 1920, height: 1080 };
  Object.assign(state.sharing, { displays: [display], virtuals: [extra], targetId: '1' });
  state.stream = { status: 'live', mbps: 10, displays: [display], targets: [
    { id: 'pad', name: 'Tablet', mode: 'mirror', displayId: '1', active: true, sharing: true },
    { id: 'desk', name: 'Studio', mode: 'none' },
  ] };
  let labels = 0;
  const translate = I18n.t;
  I18n.t = (key, vars) => {
    if (key === 'Mirror {display}') labels++;
    return translate(key, vars);
  };
  push();
  assert.equal(labels, 1, 'format the display choice once for both targets');
  const map = body.querySelector('.screen-map');
  const box = map.firstChild;
  const target = () => body.querySelector('.screen-targets select');
  target().focus();
  counters.on = true;
  state.stream.mbps = 20;
  push();
  counters.on = false;
  assert.equal(counters.created, 0);
  assert.equal(counters.redundant.filter((w) => w.what === 'text' && w.tag === 'span').length, 0);
  assert.equal(map.firstChild, box);
  assert.equal(document.activeElement, target());
  assert.ok(body.querySelectorAll('.value').some((v) => v.textContent === '20 Mbps'));
  UI.paintRtt({ client: { rttMs: 37 } });
  assert.ok(body.querySelectorAll('.value').some((v) => v.textContent === '37 ms'));
  map.clientWidth = 120;
  push();
  assert.match(map.firstChild.style.cssText, /width:120px/);
  state.stream.targets[0].name = 'Office';
  push();
  assert.match(map.textContent, /→ Office/);
  extra.instance++;
  push();
  assert.equal(target().getAttribute('aria-labelledby'), body.querySelector('.screen-targets .label').getAttribute('id'));
  target().value = 'mirror:1';
  target().onchange();
  assert.deepEqual(calls, [['pad', 3]]);
});
