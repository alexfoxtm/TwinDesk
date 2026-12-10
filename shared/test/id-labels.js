// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/id-labels.js: Identify's numbers never sit on one rectangle (#182).
// Run with: node shared/test/id-labels.js
'use strict';
const assert = require('assert');
const L = require('../id-labels.js');

const monitor = (x, y, w, h, n) => ({ x, y, w, h, n });

// Every case: one label per monitor, its own number, readable, and no two on each other.
// inside: also that each label is on its own monitor (true whenever the monitor can hold it).
function check(monitors, { inside = true } = {}) {
  const labels = L.place(monitors);
  assert.strictEqual(labels.length, monitors.length, 'one label per monitor');
  labels.forEach((label, i) => {
    const m = monitors[i];
    assert.strictEqual(label.n, m.n, 'each label keeps its monitor number');
    assert.ok(label.w >= L.MIN && label.h >= L.MIN, `readable (${label.w}x${label.h})`);
    if (inside) {
      assert.ok(label.x >= m.x && label.y >= m.y, 'not before its monitor');
      assert.ok(label.x + label.w <= m.x + m.w && label.y + label.h <= m.y + m.h, 'not past its monitor');
    }
    for (let j = 0; j < i; j++) assert.ok(!L.overlaps(label, labels[j]), 'two labels on one rectangle');
  });
  return labels;
}

// The old layout: a fixed 200 square in each monitor's middle. It put both numbers on one
// rectangle when two monitors mirror each other; this test fails if that layout comes back.
const centred = (m) => ({ x: m.x + (m.w - 200) / 2, y: m.y + (m.h - 200) / 2, w: 200, h: 200, n: m.n });

// Side by side, stacked, and a mixture: the ordinary desk, each label in its monitor's middle.
const desk = [monitor(0, 0, 1920, 1080, 1), monitor(1920, 0, 2560, 1440, 2), monitor(0, -1080, 1920, 1080, 3)];
for (const label of check(desk)) assert.strictEqual(label.w, L.PREFERRED, 'a normal desk keeps the full size');
assert.deepStrictEqual(check(desk).map((l) => l.n), [1, 2, 3]);

// Mirrored monitors: the same rectangle twice. Their centred labels are one rectangle; now apart.
const mirror = [monitor(0, 0, 1920, 1080, 1), monitor(0, 0, 1920, 1080, 2)];
const mirrored = check(mirror);
const old = (m) => { const c = centred(m); return { x: c.x, y: c.y, w: c.w, h: c.h }; };
assert.deepStrictEqual(old(mirror[0]), old(mirror[1]), 'the old layout did overlap here');
assert.notDeepStrictEqual([mirrored[0].x, mirrored[0].y], [mirrored[1].x, mirrored[1].y]);

// Small monitors overlapping by 50 px: labels wider than the offset, so centres collide.
check([monitor(0, 0, 150, 150, 1), monitor(100, 0, 150, 150, 2)]);

// One monitor's 200 square sits entirely inside the other monitor.
const nested = check([monitor(0, 0, 1920, 1080, 1), monitor(860, 440, 200, 200, 2)]);
assert.strictEqual(nested[0].w, L.PREFERRED, 'a nested label does not shrink the big monitor');

// A monitor too small for a readable label: still readable, still apart, allowed past its edge.
const tiny = check([monitor(0, 0, 20, 20, 1), monitor(0, 0, 20, 20, 2)], { inside: false });
assert.ok(tiny[0].w >= L.MIN && tiny[1].w >= L.MIN);
assert.ok(!L.overlaps(tiny[0], tiny[1]));
assert.strictEqual(tiny[0].y, 0, 'the last-resort row stays on the first monitor');
assert.strictEqual(tiny[1].y, 0);

// Many monitors on one spot: the search or its fallback still separates every pair.
check(Array.from({ length: 8 }, (_, i) => monitor(0, 0, 1920, 1080, i + 1)));

// Nothing to show: no labels.
assert.deepStrictEqual(L.place([]), []);
assert.deepStrictEqual(L.place(null), []);

console.log('id-labels: ok');
