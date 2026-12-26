// TwinDesk — GPL-3.0, see LICENSE.
'use strict';

const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { test } = require('node:test');
const { runInContext } = require('node:vm');
const { makeContext, STATE } = require('../../../shared/test/mac-window-refresh');
const { DropSet } = require('../dropset');
const { SendSet } = require('../sendset');

test('Mesh sidebar gaps and badges follow changes without rewriting unchanged rows', () => {
  let push;
  const { context, counters } = makeContext({ onState(fn) { push = fn; }, getState: () => new Promise(() => {}) });
  context.console = { ...console, error: (...args) => assert.fail(args.join(' ')) };
  const load = (file) => runInContext(readFileSync(require.resolve(file), 'utf8'), context, { filename: file });
  for (const file of ['../../../shared/lang/en', '../../../shared/i18n', '../../i18n', '../../../shared/protocol',
    '../../control', '../../../shared/ui-kinds', '../../../shared/ui-arrange', '../../../shared/sidebar-model',
    '../../../shared/ui-mesh-rest', '../../../shared/feature-art', '../../../shared/pairpop']) load(file);
  const { UI, document } = context;
  Object.assign(UI, { look() {}, setup: { render: () => false }, via: () => 'Wi-Fi', deviceParts: { syncPhoneAssets() {} },
    WEB_KEEP: ['connection'], webTiles() {}, webDevOf: () => true });
  for (const def of [
    { id: 'connection' },
    { id: 'cursor', hidden: (s) => !s.client, badge: (s) => s.client ? 'on' : 'Offline' },
    { id: 'keyboard', hidden: () => true },
    { id: 'wd-overview', web: true, group: 9 },
  ]) UI.tab({ title: def.id, build() {}, featureArt: false, ...def });
  load('../ui-start.js');
  const nav = document.getElementById('nav');
  const [inputGap, webGap] = nav.querySelectorAll('.gap');
  const mouse = nav.children[2].querySelector('.nav-item');
  const badge = mouse.querySelector('.state');
  push(structuredClone(STATE));
  assert.equal(inputGap.hidden, false);
  assert.equal(badge.className, 'state on');
  mouse.focus();
  counters.on = true;
  push(structuredClone(STATE));
  counters.on = false;
  assert.deepEqual(counters.redundant.filter((w) => w.tag === 'li' || w.tag === 'span'), []);
  assert.equal(document.activeElement, mouse);
  push({ ...structuredClone(STATE), client: null });
  assert.equal(inputGap.hidden, true);
  assert.equal(badge.textContent, 'Offline');
  UI.webDev = 'browser';
  push(structuredClone(STATE));
  assert.equal(nav.children.at(-1).hidden, false);
  assert.equal(webGap.hidden, true);
  UI.webDev = null;
  push(structuredClone(STATE));
  assert.equal(inputGap.hidden, false);
  assert.equal(badge.textContent, '');
});

test('Mesh transfer overflow includes each peer’s hidden files and retains later batches', () => {
  const byId = new Map();
  const hub = { selectedId: 'b' };
  const recent = [];
  const sends = Object.assign(Object.create(SendSet.prototype), { byId, hub, recent, outbox: { view: [], last: { name: 'B' } } });
  const drops = Object.assign(Object.create(DropSet.prototype), { byId, recent });
  for (const [id, files, more] of [['a', [1, 2], 0], ['b', [3, 4, 5, 6, 7], 2], ['c', [8], 0]]) {
    byId.set(id, { peerDrag: id !== 'b', view: {
      sending: files, receiving: files, sendingMore: more, receivingMore: more,
      outBatches: [id], inBatches: [id], defaultFolder: id,
    } });
  }
  assert.deepEqual(sends.view, { peerDrag: false, sending: [1, 2, 3, 4, 5], sendingMore: 5,
    outBatches: ['a', 'b', 'c'], outbox: [], outboxPeer: 'B', sent: recent });
  assert.deepEqual(drops.view, { receiving: [1, 2, 3, 4, 5], receivingMore: 5,
    inBatches: ['a', 'b', 'c'], recent, defaultFolder: 'a' });
});
