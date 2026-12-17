// TwinDesk — GPL-3.0, see LICENSE.
// Run with: node --test mac/test/kept-partial-restart.js
//
// A Mac that restarts in the middle of a Send files batch keeps the partial it already wrote:
// the kept record goes to disk, and a new Drop reads it back and offers the same leading ranges.
// Another peer, another relative path or another size is never offered them. Offline: electron is
// stubbed and the server is an EventEmitter with one authenticated context.
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');
const { EventEmitter } = require('node:events');
const { test } = require('node:test');
const { T } = require('../../shared/protocol.js');
const { plan } = require('../../shared/fx2-engine.js');

const electron = {
  shell: { showItemInFolder() {} },
  screen: {},
};
const load = Module._load;
Module._load = function (id, ...args) {
  return id === 'electron' ? electron : load.call(this, id, ...args);
};
const { Drop } = require('../drop.js');
test.after(() => { Module._load = load; });

const SIZE = 9 * 1024 * 1024; // three ranges
const REL = 'movie.bin';
const CHUNK = 1024 * 1024;
const BYTES = Buffer.alloc(4 * 1024 * 1024, 7); // range 0 complete, range 1 not

function tempDir(t, tag) {
  const dir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), `td-kept-${tag}-`));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

// A Drop on a fake server: one authenticated PC context whose socket is live.
function makeDrop(t, folder, deviceId = 'pc1') {
  const server = new EventEmitter();
  const sent = [];
  const ws = { readyState: 1 };
  const ctx = { authed: true, deviceId, ws };
  server.current = ctx;
  server.outbound = (c) => (c === ctx ? ws : null);
  server.sendToClient = (m) => { sent.push(m); return true; };
  server.sendNow = (m) => { sent.push(m); return true; };
  const drop = new Drop({
    server, helper: new EventEmitter(), displays: {},
    getSettings: () => ({ files: { folder, acceptDrops: true, reveal: false } }),
  });
  t.after(() => { fs.rmSync(drop._keptRoot(), { recursive: true, force: true }); });
  const emit = (type, message) => server.emit(`t:${type}`, message, ctx, ws);
  return { drop, sent, emit, ctx, ws };
}

// Offer one batch file, send BYTES of it, wait for the writes, then interrupt the batch so it is kept.
async function keptPartial(t, folder) {
  const f = makeDrop(t, folder);
  const batch = 'batch-1';
  const id = 'file-1';
  f.emit(T.FILE_OFFER, { t: T.FILE_OFFER, drop: 'send', batch, count: 1, index: 0, id, rel: REL, name: REL, size: SIZE });
  assert.ok(f.sent.some((m) => m.t === T.FILE_ACCEPT && m.id === id), 'the batch file was accepted');
  let seq = 0;
  for (let off = 0; off < BYTES.length; off += CHUNK) {
    f.emit(T.FILE_CHUNK, { t: T.FILE_CHUNK, id, seq: seq++, off, data: BYTES.subarray(off, off + CHUNK).toString('base64') });
  }
  await Promise.all([...f.drop.active.values()].map((x) => x.q));
  f.drop._interruptBatch(batch, f.drop.batches.get(batch));
  const saved = f.drop.kept.get(batch);
  assert.ok(saved, 'an interrupted batch is kept');
  const rec = saved.files.get(REL);
  assert.ok(rec, 'its partial file is kept');
  return { ...f, batch, id, rec };
}

function offerContinuation(f, { batch, id, cont, rel = REL, size = SIZE }) {
  f.emit(T.FILE_OFFER, { t: T.FILE_OFFER, drop: 'send', batch, count: 1, index: 0, id, cont, rel, name: rel, size });
  return f.sent.find((m) => m.t === T.FILE_ACCEPT && m.id === id);
}

test('a kept partial is read back after a restart and offered only to the same peer, path and size', async (t) => {
  const folder = tempDir(t, 'files');
  const first = await keptPartial(t, folder);
  const ranges = plan(SIZE);
  assert.equal(first.rec.k, 1);
  assert.equal(first.rec.off, ranges[1].off);
  assert.equal(first.rec.from, 'pc1');
  assert.equal(first.rec.size, SIZE);
  assert.equal(first.rec.rel, REL);

  // A restart: a new Drop, same folder, new kept map.
  const restarted = makeDrop(t, folder);
  const restored = restarted.drop.kept.get(first.batch);
  assert.ok(restored, 'the new Drop reads the kept batch back');
  const rec = restored.files.get(REL);
  assert.deepEqual(rec.hashes, first.rec.hashes);
  assert.equal(rec.off, first.rec.off);
  assert.equal(rec.tmp, first.rec.tmp);

  // Another peer is not offered it.
  const otherPeer = makeDrop(t, folder, 'pc2');
  const wrongPeer = offerContinuation(otherPeer, { batch: 'batch-peer', id: 'file-peer', cont: first.batch });
  assert.ok(wrongPeer);
  assert.equal(wrongPeer.resume, undefined, 'another peer gets no resume');

  // Another relative path is not offered it.
  const wrongPath = offerContinuation(restarted, { batch: 'batch-path', id: 'file-path', cont: first.batch, rel: 'other.bin' });
  assert.ok(wrongPath);
  assert.equal(wrongPath.resume, undefined, 'another path gets no resume');

  // The same peer, path and size is offered the complete leading ranges.
  const resumed = offerContinuation(restarted, { batch: 'batch-2', id: 'file-2', cont: first.batch });
  assert.ok(resumed);
  assert.deepEqual(resumed.resume, first.rec.hashes);

  // Another size is not offered it.
  const wrongSize = offerContinuation(restarted, { batch: 'batch-size', id: 'file-size', cont: first.batch, size: SIZE + 1 });
  assert.ok(wrongSize);
  assert.equal(wrongSize.resume, undefined, 'another size gets no resume');
});

test('kept records expire after 7 days and stay capped at 20', async (t) => {
  const folder = tempDir(t, 'expiry');
  const first = await keptPartial(t, folder);

  // Age the saved record past 7 days: the next Drop drops it and its staged bytes.
  const file = first.drop._keptFile(first.batch);
  const data = JSON.parse(fs.readFileSync(file, 'utf8'));
  data.at = Date.now() - 8 * 86400000;
  fs.writeFileSync(file, JSON.stringify(data));
  const later = makeDrop(t, folder);
  assert.equal(later.drop.kept.has(first.batch), false, 'an expired record is not read back');
  assert.equal(fs.existsSync(first.rec.tmp), false, 'its partial file goes with it');

  // 21 kept batches: the oldest is gone.
  const capped = makeDrop(t, folder);
  const batch = (i) => ({ kind: 'send', from: 'pc1', dir: folder, tops: new Map(), placed: new Map(), failed: new Map() });
  for (let i = 0; i < 21; i++) capped.drop._keep(`cap-${i}`, batch(i));
  assert.equal(capped.drop.kept.size, 20);
  assert.equal(capped.drop.kept.has('cap-0'), false);
  assert.equal(capped.drop.kept.has('cap-20'), true);
});
