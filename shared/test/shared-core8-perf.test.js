// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Run with node --test shared/test/shared-core8-perf.test.js
'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const P = require('../protocol.js');
const { parse } = require('../adbtrack.js');
const { ReZume, normalize } = require('../rezume.js');

test('clipboard counts lone surrogates and pairs at the UTF-8 limit', () => {
  const lone = '\ud800'.repeat(Math.floor(P.CLIP_MAX_BYTES / 3));
  const pairs = '🖇'.repeat(P.CLIP_MAX_BYTES / 4);
  for (const text of [lone, lone + 'a', lone + '\ud800', pairs, pairs + '\udc00']) {
    assert.equal(P.clipAllowed(text), Buffer.byteLength(text, 'utf8') <= P.CLIP_MAX_BYTES);
  }
});

test('ADB keeps empty states separate from extra fields and skips blank serials', () => {
  assert.deepEqual(parse(' \tdevice\nno tab\n desk (2) \t \tdevice\r\nB\t\u2003offline product:x\tmore'), [
    { serial: 'desk (2)', state: '' }, { serial: 'B', state: 'offline' },
  ]);
});

test('ReZume projects fresh icon rows while saved settings keep keyed records', () => {
  const cfg = normalize({
    with: { id: 'peer', at: 7 },
    windowApps: { a: { found: 2 }, b: { last: 3, on: false } },
    fileApps: { c: { name: 'Editor' } },
  });
  const link = { on() {}, welcome() {}, closed() {}, peer: () => null };
  const rz = new ReZume({ cfg: () => cfg, link });
  try {
    for (const id of ['a', 'b', 'c']) rz.icons.set(id, 'icon-' + id);
    const first = rz.view;
    assert.deepEqual(first.windowApps.map(r => [r.app, r.on, r.icon]), [['b', false, 'icon-b'], ['a', true, 'icon-a']]);
    assert.equal(first.fileApps[0].name, 'Editor');
    assert.deepEqual(first.with, { id: 'peer', at: 7 });
    cfg.windowApps.a.last = 4;
    assert.equal(rz.view.windowApps[0].app, 'a');
    assert.equal(first.windowApps[0].app, 'b');
  } finally {
    rz.shutdown();
  }
});
