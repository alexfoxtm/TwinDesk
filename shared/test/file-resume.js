// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Tests for shared/file-resume.js: what a receiver proposes from a kept record, and what a sender
// decides from a proposal. No Electron.
// Run with: node shared/test/file-resume.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { plan } = require('../fx2-engine.js');
const { propose, verify, hashRanges } = require('../file-resume.js');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'file-resume-'));
const SIZE = 10 * 1024 * 1024 + 5; // four ranges of the fx2 plan

const hash = (b) => crypto.createHash('sha256').update(b).digest('hex');
const rangesOf = (buf) => plan(buf.length).map((r) => hash(buf.subarray(r.off, r.off + r.len)));

(async () => {
  const source = crypto.randomBytes(SIZE);
  const file = path.join(dir, 'source.bin');
  fs.writeFileSync(file, source);
  const ranges = plan(SIZE);
  assert.strictEqual(ranges.length, 4, 'the fixture is four ranges');
  const h = rangesOf(source);

  // What a receiver proposes.
  assert.deepStrictEqual(propose({ size: SIZE, k: 1, hashes: h, from: 'A' }, { from: 'A', rel: 'a.bin', size: SIZE }), [h[0]], 'one complete range');
  assert.deepStrictEqual(propose({ size: SIZE, k: 1, hashes: [h[0], h[1]], from: 'A' }, { from: 'A', rel: 'a.bin', size: SIZE }), [h[0]],
    'a hole after k stops the list at k');
  assert.deepStrictEqual(propose({ size: SIZE, k: 2, hashes: h, from: 'A' }, { from: 'A', size: SIZE }), [h[0], h[1]], 'two');
  assert.strictEqual(propose({ size: SIZE, k: 1, hashes: h, from: 'A' }, { from: 'B', size: SIZE }), null, 'another peer');
  assert.strictEqual(propose({ size: SIZE, k: 1, hashes: h, from: 'A' }, { size: SIZE }), null, 'no device id in the ask');
  assert.strictEqual(propose({ size: SIZE, k: 1, hashes: h }, { from: 'A', size: SIZE }), null, 'no device id in the record');
  assert.strictEqual(propose({ size: SIZE, k: 1, hashes: h }, { size: SIZE }), null, 'no device id on either side');
  assert.strictEqual(propose({ size: SIZE, k: 1, hashes: h, rel: 'a.bin', from: 'A' }, { from: 'A', rel: 'b.bin', size: SIZE }), null, 'another rel');
  assert.strictEqual(propose({ size: SIZE, k: 1, hashes: h, from: 'A' }, { from: 'A', size: SIZE + 1 }), null, 'another size');
  assert.strictEqual(propose({ size: SIZE, k: 0, hashes: h, from: 'A' }, { from: 'A', size: SIZE }), null, 'nothing complete');
  assert.strictEqual(propose({ size: SIZE, k: 4, hashes: h, from: 'A' }, { from: 'A', size: SIZE }), null, 'the whole file is here');
  assert.strictEqual(propose({ size: SIZE, k: 1, hashes: ['nope'], from: 'A' }, { from: 'A', size: SIZE }), null, 'not a hash');
  assert.strictEqual(propose(null, { from: 'A', size: SIZE }), null, 'no record');

  // The sender's decision.
  const d0 = await verify(file, SIZE, undefined);
  assert.strictEqual(d0.off, 0, 'an accept with no resume');
  assert.strictEqual(d0.have, null);
  const d1 = await verify(file, SIZE, [h[0]]);
  assert.strictEqual(d1.off, ranges[1].off, 'all matching');
  assert.deepStrictEqual(d1.have, [h[0]]);
  assert.ok(d1.hash, 'the whole-file hash goes on from there');
  const d2 = await verify(file, SIZE, [h[0].toUpperCase(), h[1]]);
  assert.strictEqual(d2.off, ranges[2].off, 'uppercase hex matches');
  assert.deepStrictEqual(d2.have, [h[0], h[1]]);
  const d3 = await verify(file, SIZE, [h[0], h[2]]);
  assert.strictEqual(d3.off, 0, 'a made-up range');
  assert.strictEqual(d3.have, null);
  assert.strictEqual((await verify(file, SIZE, h)).off, 0, 'all four: nothing left to send');
  assert.strictEqual((await verify(file, SIZE + 1, [h[0]])).off, 0, 'the size changed');

  // A flipped byte in a proposed range is refused.
  const changed = Buffer.from(source);
  changed[ranges[0].off + 10] ^= 0xff;
  const changedFile = path.join(dir, 'changed.bin');
  fs.writeFileSync(changedFile, changed);
  const d4 = await verify(changedFile, SIZE, [h[0]]);
  assert.strictEqual(d4.off, 0, 'the file changed');
  assert.strictEqual(d4.have, null);

  // hashRanges reads only the ranges asked for.
  assert.deepStrictEqual(await hashRanges(file, ranges, 2), h.slice(0, 2));

  fs.rmSync(dir, { recursive: true, force: true });
  console.log('file-resume: ok');
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
