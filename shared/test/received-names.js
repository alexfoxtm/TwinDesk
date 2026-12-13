// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/received.js names for what arrives: a link whose target is gone is taken (a received file
// neither replaces it nor is written where it points); a finished file never goes over something
// already there.
// Run: node shared/test/received-names.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const R = require('../received.js');

(async () => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'td-recvnames-')));
  const outside = path.join(dir, 'outside.txt');

  // A broken link is taken: the next name is used, and nothing is written through it.
  fs.symlinkSync(outside, path.join(dir, 'a.txt'));
  assert.strictEqual(fs.existsSync(path.join(dir, 'a.txt')), false, 'existsSync says free…');
  assert.strictEqual(R.taken(path.join(dir, 'a.txt')), true, '…taken() does not');
  assert.strictEqual(R.taken(path.join(dir, 'nothing.txt')), false);

  // A finished temp file to a place: never over the link, and never where it points.
  const tmp = path.join(dir, 'x.part');
  fs.writeFileSync(tmp, 'data');
  const f = { tmp, completedIdentity: R.statIdentity(fs.lstatSync(tmp)) };
  await assert.rejects(R.placeFile(f, path.join(dir, 'a.txt')), (e) => e.code === 'EEXIST');
  assert.ok(fs.lstatSync(path.join(dir, 'a.txt')).isSymbolicLink(), 'the link is left as it was');
  assert.strictEqual(fs.existsSync(outside), false, 'nothing written where the link pointed');
  assert.strictEqual(fs.readFileSync(tmp, 'utf8'), 'data', 'the temp file is kept');

  // A free name receives it.
  const dest = path.join(dir, 'a 2.txt');
  await R.placeFile(f, dest);
  assert.strictEqual(fs.readFileSync(dest, 'utf8'), 'data');
  assert.ok(!fs.existsSync(tmp));

  fs.rmSync(dir, { recursive: true, force: true });
  console.log('received-names: ok');
})().catch((e) => { console.error(e); process.exit(1); });
