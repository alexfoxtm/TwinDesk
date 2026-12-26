// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Run: node --test shared/test/shared-ui8-perf.test.js
'use strict';

const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { test } = require('node:test');
const { runInContext } = require('node:vm');
const { REPO, makeContext } = require('./mac-window-refresh.js');

function load(...scripts) {
  const { context, counters } = makeContext();
  for (const file of ['shared/lang/en.js', 'shared/i18n.js', 'mac/i18n.js', 'shared/protocol.js', 'mac/control.js', ...scripts]) {
    runInContext(readFileSync(REPO + '/' + file, 'utf8'), context, { filename: file });
  }
  return { UI: context.UI, document: context.document, counters };
}

test('Jump keeps focused monitors across pushes and redraws for selection, badges, width and map changes', () => {
  const { UI, document, counters } = load('shared/ui-monitor-map.js', 'shared/ui-jump.js');
  UI.inMesh = () => true;
  const card = UI.jumpCard();
  document.body.append(card.el);
  const monitor = { dev: 'desk', x: 0, y: 0, w: 1280, h: 720 };
  const state = { macId: 'desk', macName: 'Studio', kvm: { jumps: {} }, layout: { map: { monitors: [monitor] } } };
  const push = () => card.update(structuredClone(state));
  const device = () => card.el.querySelector('.mm-dev');
  push();
  const original = device();
  original.focus();
  counters.on = true;
  push();
  assert.equal(counters.created, 0);
  assert.equal(device(), original);
  original.dispatchEvent({ type: 'keydown', key: 'Enter', preventDefault() {} });
  assert.ok(device().classList.contains('picked'));
  state.kvm.jumps.self = 'Control+J';
  push();
  assert.equal(device().querySelector('.mm-badge').textContent, '⌃J');
  const width = device().style.width;
  card.el.querySelector('.mm').clientWidth = 300;
  push();
  assert.notEqual(device().style.width, width);
  state.macName = 'Office';
  push();
  assert.match(device().getAttribute('aria-label'), /^Office:/);
  assert.equal(document.activeElement, device());
  state.layout.map.monitors = [];
  push();
  assert.equal(device(), null);
  state.layout.map.monitors = [monitor];
  push();
  assert.equal(device().title, 'Office');
});

test('phone pictures skip identical image writes but replace and clear stale previews and wallpapers', () => {
  const { UI, document, counters } = load('shared/ui-device-parts.js');
  const pic = document.createElement('div');
  const paint = (preview) => UI.deviceParts.phonePic(pic, {}, preview);
  const wall = () => pic.style.getPropertyValue('--phone-wall');
  const preview = { data: 'data:image/jpeg;base64,AAAA', display: { w: 400, h: 800 } };
  paint(preview);
  counters.on = true;
  paint({ ...preview });
  assert.deepEqual(counters.redundant, []);
  paint({ ...preview, data: 'data:image/jpeg;base64,BBBB' });
  assert.equal(wall(), 'url("data:image/jpeg;base64,BBBB")');
  paint(null);
  assert.equal(wall(), '');
  assert.equal(pic.className, 'device big phone ios-frame');
  UI.phoneWall = 'url("data:image/jpeg;base64,CCCC")';
  paint();
  paint();
  assert.equal(wall(), UI.phoneWall);
  assert.equal(pic.className, 'device big phone');
  assert.deepEqual(counters.redundant, []);
  UI.phoneWall = '';
  UI.deviceParts.phonePic(pic, { colors: ['red'] });
  assert.equal(wall(), 'linear-gradient(160deg, red, red)');
  paint();
  assert.equal(wall(), '');
});
