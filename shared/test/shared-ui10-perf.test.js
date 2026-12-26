// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Run: env -u NODE_PATH node --test shared/test/shared-ui10-perf.test.js
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const { test } = require('node:test');
const vm = require('node:vm');
const { REPO, STATE, makeContext } = require('./mac-window-refresh.js');

function mixer() {
  const { context, counters } = makeContext({ soundVolume: null });
  for (const file of ['shared/lang/en.js', 'shared/i18n.js', 'mac/i18n.js', 'shared/protocol.js', 'mac/control.js', 'shared/ui-sound-mix.js']) {
    vm.runInContext(fs.readFileSync(REPO + '/' + file, 'utf8'), context, { filename: file });
  }
  const { UI, document } = context;
  const mix = UI.soundMixer();
  document.body.append(mix.el);
  const remote = {
    choose: true, custom: true,
    outs: [{ id: 'desk', name: 'Desk' }, { id: 'hdmi', name: 'HDMI' }],
    route: [{ id: 'desk', vol: 0.5, delay: 100 }],
  };
  const push = () => {
    UI.state = structuredClone({ ...STATE, audio: { ...STATE.audio, remote } });
    mix.update(UI.state);
  };
  push();
  const gear = mix.el.querySelector('.smx-gear');
  gear.onclick();
  const delay = mix.el.querySelector('.smx-sync input');
  delay.focus();
  return { el: mix.el, counters, document, remote, push, gear, delay };
}

test('a mixer refresh leaves focused controls alone while latency and slider values follow the host', () => {
  const { el, counters, document, remote, push, gear, delay } = mixer();
  let refocused = 0;
  delay.onfocus = () => refocused++;
  counters.on = true;
  remote.lat = 35;
  push();
  assert.match(el.querySelector('.smx-status').textContent, /35 ms/);
  assert.equal(counters.created, 0);
  assert.deepEqual(counters.redundant, []);
  assert.equal(refocused, 0);
  assert.equal(gear.getAttribute('aria-expanded'), 'true');
  remote.route[0] = { id: 'desk', vol: 0.75, delay: 200 };
  push();
  const volume = el.querySelector('.smx-outs .smx-vol input');
  assert.equal(volume.getAttribute('aria-valuetext'), '75%');
  assert.equal(volume.style.getPropertyValue('--fill'), '75%');
  assert.equal(delay.getAttribute('aria-valuetext'), '200 ms');
  assert.equal(delay.style.getPropertyValue('--fill'), '40%');
  assert.equal(document.activeElement, delay);
});

test('removing a focused speaker from the route collapses delay and returns focus to the device', () => {
  const { el, document, remote, push, gear, delay } = mixer();
  remote.route = [{ id: 'hdmi', vol: 1, delay: 0 }];
  push();
  assert.equal(gear.getAttribute('aria-expanded'), 'false');
  assert.equal(delay.closest('.smx-sync').hidden, true);
  assert.equal(document.activeElement, el.querySelector('.smx-top input'));
  const [desk, hdmi] = el.querySelectorAll('.smx-outs .smx-check');
  assert.equal(desk.checked, false);
  assert.equal(desk.disabled, false);
  assert.equal(hdmi.checked, true);
  assert.equal(hdmi.disabled, true);
});
