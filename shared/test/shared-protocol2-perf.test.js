// Drive deltas and download order across index parts, compaction and disconnect.
'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { Drive } = require('../drive.js');
const { DriveLink } = require('../drive-link.js');

function host(t, drive) {
  drive.merge = async (entries) => entries;
  const link = new DriveLink({ drive, send: () => true, session: () => ({ host: true, token: 'test' }) });
  link.saidHello = link.theyHello = true;
  t.after(() => link.destroy());
  return link;
}

test('Drive sends deltas in index order and settles only after the whole queue drains', async (t) => {
  const drive = new Drive({ me: 'A' });
  const files = Array.from({ length: 2003 }, (_, i) => ({ p: String(i) }));
  for (const e of files) drive.index.set(e.p, e);
  drive._changed([...files].reverse());
  drive.skipped.add('1');
  const delta = drive.entriesSince(1);
  const expected = files.filter((e) => e.p !== '1' && e !== files.at(-1));
  assert.deepEqual(delta, expected);

  const link = host(t, drive);
  const started = [];
  const gate = Promise.withResolvers();
  link._want = (pull) => { started.push(pull); return gate.promise; };
  const mark = drive.cursor();
  await link._merge(delta.slice(0, 1000), null);
  await link._merge(delta.slice(1000, 2000), null);
  await link._merge(delta.slice(2000), mark);
  assert.equal(link.status().moving, expected.length);
  assert.equal(link.memory.have, undefined);
  gate.resolve(true);
  await new Promise(setImmediate);
  assert.deepEqual(started, expected);
  assert.equal(link.status().moving, 0);
  assert.deepEqual(link.memory.have, mark);
});

test('Drive stop releases each outstanding pull once and keeps the old cursor', async (t) => {
  const drive = new Drive({ me: 'A' });
  const link = host(t, drive);
  const released = [];
  drive.release = (pull) => released.push(pull.p);
  const pulls = Array.from({ length: 12 }, (_, i) => ({ p: i }));
  link.memory.have = { e: 'B', n: 1 };
  await link._merge(pulls, { e: 'B', n: 13 });
  const [id, first] = link.wants.entries().next().value;
  link._wantDone(id, first, true);
  await Promise.resolve();
  assert.equal(link.status().moving, 11);
  link.stop();
  await Promise.resolve();
  assert.deepEqual(released.sort((a, b) => a - b), pulls.slice(1).map((p) => p.p));
  assert.equal(link.status().moving, 0);
  assert.deepEqual(link.memory.have, { e: 'B', n: 1 });
});
