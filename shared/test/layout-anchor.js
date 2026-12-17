// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// #58: a device's monitors keep their place when its display list changes (one added above or to the
// left, one taken away), and a neighbour stays docked. A world entry stores the bounding-box origin
// in the device's own coordinates (ox, oy) when it was placed (shared/layout-world.js), and a person's
// move stores it (mac/mesh/layout-sync.js). An older world with only x and y places as before.
// Run: node shared/test/layout-anchor.js
'use strict';
const assert = require('assert');
const W = require('../layout-world.js');
const LayoutSync = require('../../mac/mesh/layout-sync.js');

const pc = [{ id: '1', x: 0, y: 0, w: 1920, h: 1080 }, { id: '2', x: 1920, y: 0, w: 1920, h: 1080 }];
const lap = [{ id: 'l', x: 0, y: 0, w: 1440, h: 900 }];
const phone = () => false;
const byId = (mons, dev) => Object.fromEntries(mons.filter((m) => m.dev === dev).map((m) => [m.id, m]));

// ---- normalize: an origin only when both fields are valid ----
assert.deepStrictEqual(W.normalize({ A: { x: 1, y: 2, ox: 3, oy: 4 } }), { A: { x: 1, y: 2, ox: 3, oy: 4 } });
assert.deepStrictEqual(W.normalize({ A: { x: 1, y: 2, ox: 3 } }), { A: { x: 1, y: 2 } }, 'ox alone: dropped');
assert.deepStrictEqual(W.normalize({ A: { x: 1, y: 2, oy: 4 } }), { A: { x: 1, y: 2 } }, 'oy alone: dropped');
assert.deepStrictEqual(W.normalize({ A: { x: 1, y: 2, ox: '3', oy: 4 } }), { A: { x: 1, y: 2 } }, 'a non-number: dropped');
assert.deepStrictEqual(W.normalize({ A: { x: 1, y: 2, ox: 3, oy: 200001 } }), { A: { x: 1, y: 2 } }, 'past LIMIT: dropped');
assert.deepStrictEqual(W.normalize({ A: { x: 1, y: 2, ox: -200000, oy: 200000 } }), { A: { x: 1, y: 2, ox: -200000, oy: 200000 } }, 'at LIMIT: kept');

// ---- an older world (x, y only) places as before: at + display - bounding box ----
{
  const world = { A: { x: 100, y: -50 } };
  const m = byId(W.placed(world, { A: pc }, ['A']), 'A');
  assert.deepStrictEqual([m['1'].x, m['1'].y, m['2'].x, m['2'].y], [100, -50, 2020, -50]);
}

// ---- a device with no displays yet places as before, origin or not ----
{
  const plain = byId(W.placed({ A: { x: 10, y: 20 } }, {}, ['A']), 'A');
  const withO = byId(W.placed({ A: { x: 10, y: 20, ox: -500, oy: -500 } }, {}, ['A']), 'A');
  assert.deepStrictEqual(withO, plain);
  assert.deepStrictEqual([withO.screen.x, withO.screen.y], [10, 20], 'the usual screen at (x, y)');
}

// ---- a display added above does not move the real monitors, and the neighbour stays docked ----
{
  const displays = { A: pc, B: lap };
  const ids = ['A', 'B'];
  const world = { A: { x: 0, y: 0, ox: 0, oy: 0 }, B: { x: -1440, y: 0 } }; // B's right edge meets A's left monitor at 0
  const above = { ...displays, A: [{ id: '0', x: 0, y: -1080, w: 1920, h: 1080 }, ...pc] };
  const before = byId(W.placed(world, displays, ids), 'A');
  const settled = W.settle(W.complete(world, {}, above, ids), above, ids);
  const after = byId(W.placed(settled, above, ids), 'A');
  assert.deepStrictEqual([after['1'].x, after['1'].y, after['2'].x, after['2'].y], [before['1'].x, before['1'].y, before['2'].x, before['2'].y], 'the real monitors stay');
  assert.deepStrictEqual([after['0'].x, after['0'].y], [0, -1080], 'the new one above');
  assert.deepStrictEqual(settled.B, { x: -1440, y: 0 }, 'the neighbour on the left stays');
  assert.strictEqual(settled.B.x + lap[0].w, after['1'].x, 'its right edge still meets the left monitor');
}

// ---- a shorter list (one monitor removed) does not slide the rest nor move the neighbour ----
{
  const three = [{ id: '0', x: 0, y: 0, w: 1920, h: 1080 }, ...pc.map((d, i) => ({ ...d, id: String(i + 1), x: 1920 * (i + 1) }))];
  const displays = { A: three, C: lap };
  const ids = ['A', 'C'];
  const world = { A: { x: 0, y: 0, ox: 0, oy: 0 }, C: { x: 5760, y: 0 } }; // C's left edge on A's right monitor
  const shorter = { ...displays, A: three.slice(1) }; // the leftmost goes
  const settled = W.settle(W.complete(world, {}, shorter, ids), shorter, ids);
  const a = byId(W.placed(settled, shorter, ids), 'A');
  assert.deepStrictEqual([a['1'].x, a['2'].x], [1920, 3840], 'the remaining monitors stay');
  assert.deepStrictEqual(settled.C, { x: 5760, y: 0 }, 'the neighbour on the right stays');
  assert.strictEqual(settled.C.x, a['2'].x + a['2'].w, 'still touching');
}

// ---- a person's move stores the origins of the displays it had then ----
{
  const A = [{ id: '1', x: -1920, y: 0, w: 1920, h: 1080 }, { id: '2', x: 0, y: 0, w: 1920, h: 1080 }];
  const saved = {};
  const ls = new LayoutSync({
    bus: { on: () => {}, onPeer: () => {} },
    mesh: { peers: () => [] },
    selfId: 'A',
    storage: { get: () => null, set: (l) => { saved.layout = l; } },
    knownIds: () => ['B'],
    myDisplays: () => A,
    endsChain: () => false,
  });
  const at = ls.move('A', 3000, 200, 60);
  assert.ok(at, 'the move went through');
  const w = saved.layout.world;
  assert.strictEqual(w.A.ox, -1920, 'the bounding-box origin in A’s own coordinates');
  assert.strictEqual(w.A.oy, 0);
  // A display added above later: A's monitors keep the place the move gave them.
  const displays = { A: [{ id: '0', x: -1920, y: -1080, w: 1920, h: 1080 }, ...A], B: lap };
  const ids = ['A', 'B'];
  const placed = byId(W.placed(w, displays, ids), 'A');
  assert.deepStrictEqual([placed['1'].x, placed['1'].y, placed['2'].x, placed['2'].y], [w.A.x, w.A.y, w.A.x + 1920, w.A.y]);
}

// ---- a later drag of a device that already has ox, oy keeps the origin ----
// The display above is already there, so A's stored anchor (0, 0) and its bounding-box origin
// (0, -1080) disagree. The drag must use the stored anchor's geometry, and must not re-anchor A.
{
  const A = [{ id: '0', x: 0, y: -1080, w: 1920, h: 1080 }, { id: '1', x: 0, y: 0, w: 1920, h: 1080 }];
  const world = { A: { x: 0, y: 0, ox: 0, oy: 0 }, B: { x: -1440, y: 0 } }; // B meets A's left monitor at 0
  const layout = { rev: 1, by: 'A', cells: { A: { x: 0, y: 0 }, B: { x: 1, y: 0 } }, world };
  const saved = {};
  const ls = new LayoutSync({
    bus: { on: () => {}, onPeer: () => {} },
    mesh: { peers: () => [] },
    selfId: 'A',
    storage: { get: () => layout, set: (l) => { saved.layout = l; } },
    knownIds: () => ['B'],
    myDisplays: () => A,
    displaysStorage: { get: () => ({ B: lap }), set: () => {} },
    endsChain: () => false,
  });
  const at = ls.move('A', 400, 50, 0);
  assert.ok(at, 'the drag went through');
  const w = saved.layout.world;
  assert.deepStrictEqual([w.A.ox, w.A.oy], [0, 0], 'the stored origin, not the new box corner');
  const m = byId(W.placed(w, { A, B: lap }, ['A', 'B']), 'A');
  assert.deepStrictEqual([m['1'].x, m['1'].y], [at.x, at.y], 'the left monitor sits at the anchor drop chose');
  assert.strictEqual(m['1'].y, 50, 'not slid down by the new box corner');
  assert.strictEqual(w.B.x + lap[0].w, m['1'].x, 'the left neighbour still meets it at the same point');
}
console.log('layout-anchor: ok');
