// TwinDesk Drive's engine (shared/drive.js): the faults that would lose a file, on real folders.
// A scan that could not see everything (the Drive folder gone, a folder it may not read, the file
// cap) is never a deletion. A file that came back while the index still had it deleted is kept, not
// renamed over. An mtime hours ahead (another device's clock) still syncs. Plus the cases that were
// right and nothing pinned: a crash before the index was saved, a lost index, a hard link, a long path.
// Run: node shared/test/drive-safety.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { test, after } = require('node:test');
const { Drive } = require('../drive.js');

const base = fs.mkdtempSync(path.join(os.tmpdir(), 'td-drive-safety-'));
after(() => fs.rmSync(base, { recursive: true, force: true }));
let clock = Date.now() + 60000; // ahead, so every file counts as settled
const tick = () => (clock += 60000);

function make(id, { name = id, platform = 'linux', now = () => clock, root = path.join(base, id) } = {}) {
  const dir = path.join(root, 'Drive');
  const trashDir = path.join(root, 'trash');
  fs.mkdirSync(trashDir, { recursive: true });
  const d = new Drive({
    me: id, meName: name, folder: () => dir, indexFile: path.join(root, 'index.json'),
    watch: false, platform, now,
    trash: async (abs) => fs.renameSync(abs, path.join(trashDir, path.basename(abs) + '.' + Math.random().toString(36).slice(2))),
  });
  d.dir = dir;
  d.root = root;
  d.trashDir = trashDir;
  d.sent = [];
  d.on('changed', (e) => d.sent.push(...e));
  return d;
}

const file = (d, rel) => path.join(d.dir, ...rel.split('/'));
function write(d, rel, text, mtime = clock - 10000) {
  fs.mkdirSync(path.dirname(file(d, rel)), { recursive: true });
  fs.writeFileSync(file(d, rel), text);
  const t = new Date(mtime);
  fs.utimesSync(file(d, rel), t, t);
}
const read = (d, rel) => (fs.existsSync(file(d, rel)) ? fs.readFileSync(file(d, rel), 'utf8') : null);
const list = (d) => {
  const out = [];
  const walk = (dir, rel) => {
    for (const n of fs.readdirSync(dir).sort()) {
      if (n === '.twindesk') continue;
      const a = path.join(dir, n), r = rel ? `${rel}/${n}` : n;
      if (fs.statSync(a).isDirectory()) walk(a, r);
      else out.push(r);
    }
  };
  walk(d.dir, '');
  return out;
};
const trashTexts = (d) => fs.readdirSync(d.trashDir).map((n) => { try { return fs.readFileSync(path.join(d.trashDir, n), 'utf8'); } catch { return ''; } });

// One round from a to b: b merges a's entries and downloads what it needs from a.
async function oneWay(a, b) {
  const pulls = await b.merge(a.entries(), a.meName);
  for (const p of pulls) {
    const src = await a.open(p.p, p.h);
    if (!src) { b.release(p); continue; }
    const tmp = b.tempPath();
    fs.copyFileSync(src.abs, tmp);
    await b.adopt(p, tmp);
  }
  return pulls.length;
}
async function sync(...ds) {
  for (let round = 0; round < 10; round++) {
    let moved = 0;
    for (const d of ds) await d.scan();
    for (const a of ds) for (const b of ds) if (a !== b) moved += await oneWay(a, b);
    for (const d of ds) await d.scan();
    if (!moved) return;
  }
  throw new Error('never settled');
}

// A power cut: the process is gone without stop()'s save. Nothing of it runs afterwards.
function crash(d) {
  d.state = 'off';
  clearInterval(d.scanTimer);
  clearTimeout(d.saveTimer);
  clearTimeout(d.watchTimer);
  clearTimeout(d.retryTimer);
  if (d.watcher) try { d.watcher.close(); } catch { /* closed */ }
  d.watcher = null;
}

test('a Drive folder that is gone (unmounted, moved) is not a deletion of everything', async () => {
  const a = make('gone-a', { name: 'Mac' }), b = make('gone-b', { name: 'PC' });
  await a.start();
  await b.start();
  write(a, 'keep.txt', 'precious');
  write(a, 'sub/nested.txt', 'nested');
  await sync(a, b);
  assert.strictEqual(read(b, 'keep.txt'), 'precious');

  const away = path.join(base, 'gone-a-unmounted');
  fs.renameSync(a.dir, away);
  a.sent.length = 0;
  await a.scan();
  assert.strictEqual(a.index.get('keep.txt').d, false, 'an unreadable Drive folder is not a deletion');
  assert.ok(!a.sent.some((e) => e.d), 'nothing deleted is sent');
  await oneWay(a, b);
  assert.strictEqual(read(b, 'keep.txt'), 'precious', 'the other device keeps its copy');
  fs.renameSync(away, a.dir);
  await a.scan();
  await a.stop();
  await b.stop();
});

test('a Drive folder missing when TwinDesk starts is filled again, not deleted everywhere', async () => {
  const a = make('late-a', { name: 'Mac' }), b = make('late-b', { name: 'PC' });
  await a.start();
  await b.start();
  write(a, 'keep.txt', 'precious');
  write(a, 'old.txt', 'old');
  await sync(a, b);
  fs.rmSync(file(a, 'old.txt'));
  await sync(a, b);
  await a.stop();
  fs.renameSync(a.dir, path.join(base, 'late-a-moved'));
  a.sent.length = 0;
  await a.start();
  assert.ok(!a.sent.some((e) => e.d), 'nothing deleted is sent');
  await sync(a, b);
  assert.strictEqual(read(b, 'keep.txt'), 'precious');
  assert.strictEqual(read(a, 'keep.txt'), 'precious', 'and it is here again');
  assert.strictEqual(read(a, 'old.txt'), null, 'what was deleted before stays deleted');
  await a.stop();
  await b.stop();
});

test('the same version, time and author with other content still ends up the same on both', async () => {
  const a = make('tie-a', { name: 'Mac' }), b = make('tie-b', { name: 'PC' });
  await a.start();
  await b.start();
  const at = clock - 10000;
  write(a, 'note.txt', 'one', at);
  write(b, 'note.txt', 'two', at);
  await a.scan();
  await b.scan();
  for (const d of [a, b]) d.index.set('note.txt', { ...d.index.get('note.txt'), v: { x: 1 }, by: 'x' });
  await sync(a, b);
  assert.strictEqual(read(a, 'note.txt'), read(b, 'note.txt'));
  const all = list(a).map((r) => read(a, r)).sort();
  assert.deepStrictEqual(all, ['one', 'two'], 'both contents are kept');
  await a.stop();
  await b.stop();
});

test('a folder the scan may not read is not a deletion of what is in it', async (t) => {
  if (process.platform === 'win32' || (process.getuid && process.getuid() === 0)) return t.skip('needs a user and chmod');
  const a = make('locked-a', { name: 'Mac' }), b = make('locked-b', { name: 'PC' });
  await a.start();
  await b.start();
  write(a, 'locked/deep.txt', 'deep');
  write(a, 'beside.txt', 'beside');
  await sync(a, b);
  const locked = path.join(a.dir, 'locked');
  fs.chmodSync(locked, 0o000);
  try {
    a.sent.length = 0;
    await a.scan();
    assert.strictEqual(a.index.get('locked/deep.txt').d, false, 'unreadable is not missing');
    assert.ok(!a.sent.some((e) => e.d));
    await oneWay(a, b);
    assert.strictEqual(read(b, 'locked/deep.txt'), 'deep');
    // One locked folder does not hold back a deletion somewhere else.
    fs.rmSync(file(a, 'beside.txt'));
    await a.scan();
    assert.deepStrictEqual(a.sent.filter((e) => e.d).map((e) => e.p), ['beside.txt']);
  } finally {
    fs.chmodSync(locked, 0o755);
  }
  await a.scan();
  await a.stop();
  await b.stop();
});

test('a file that came back while the index still had it deleted is kept, never renamed over', async () => {
  const a = make('back-a', { name: 'Mac' }), b = make('back-b', { name: 'PC' });
  await a.start();
  await b.start();
  write(a, 'note.txt', 'v1');
  await sync(a, b);
  write(b, 'note.txt', 'v2 from b'); // the other device edits it too
  await b.scan();
  fs.rmSync(file(a, 'note.txt'));
  await a.scan();
  assert.ok(a.index.get('note.txt').d, 'deleted here');
  tick();
  write(a, 'note.txt', 'fresh local', clock); // written just now: the scan leaves it for later
  await a.scan();
  assert.ok(a.index.get('note.txt').d, 'still the tombstone: the new file is not settled yet');

  const pulls = await a.merge(b.entries(), b.meName);
  const pull = pulls.find((p) => p.p === 'note.txt');
  assert.ok(pull, 'the other device\'s version is on its way');
  const src = await b.open(pull.p, pull.h);
  const tmp = a.tempPath();
  fs.copyFileSync(src.abs, tmp);
  assert.strictEqual(await a.adopt(pull, tmp), true);
  assert.strictEqual(read(a, 'note.txt'), 'v2 from b');
  assert.ok(trashTexts(a).includes('fresh local'), 'the local copy is kept, not overwritten');
  await a.stop();
  await b.stop();
});

test('an mtime hours ahead (a device whose clock is wrong) still syncs; a fresh file still waits', async () => {
  const a = make('clock-a', { name: 'Mac' });
  await a.start();
  write(a, 'ahead.txt', 'from a clock ahead', clock + 3 * 3600 * 1000);
  await a.scan();
  assert.ok(a.entries().some((e) => e.p === 'ahead.txt'), 'an mtime hours ahead is not "just written"');
  write(a, 'fresh.txt', 'just written', clock - 500);
  await a.scan();
  assert.ok(!a.entries().some((e) => e.p === 'fresh.txt'), 'a file written a moment ago waits');
  clock += 3000;
  await a.scan();
  assert.ok(a.entries().some((e) => e.p === 'fresh.txt'), 'and is taken once it settles');
  await a.stop();
});

test('a power cut before the index was saved: the folder is the truth, nothing lost', async () => {
  const a = make('crash-a', { name: 'Mac' }), b = make('crash-b', { name: 'PC' });
  await a.start();
  await b.start();
  write(a, 'doc.txt', 'one');
  await sync(a, b);
  a._saveNow(); // the index as it was, on disk
  tick();
  write(a, 'doc.txt', 'two');
  await a.scan(); // changed, but the index save is a second away
  crash(a); // the power goes before it
  const a2 = make('crash-a', { name: 'Mac', root: a.root });
  await a2.start();
  assert.strictEqual(read(a2, 'doc.txt'), 'two');
  await sync(a2, b);
  assert.strictEqual(read(b, 'doc.txt'), 'two');
  await a2.stop();
  await b.stop();
});

test('an index lost: the same version number with other content is a conflict, not "nothing"', async () => {
  const a = make('lost-a', { name: 'Mac' }), b = make('lost-b', { name: 'PC' });
  await a.start();
  await b.start();
  write(a, 'shared.txt', 'from a');
  await sync(a, b);
  tick();
  write(a, 'shared.txt', 'a later');
  await a.scan();
  fs.rmSync(path.join(a.root, 'index.json'), { force: true });
  crash(a);
  const a2 = make('lost-a', { name: 'Mac', root: a.root });
  await a2.start();
  assert.strictEqual(read(a2, 'shared.txt'), 'a later');
  await sync(a2, b);
  const all = list(b).map((n) => read(b, n));
  assert.ok(all.includes('a later'), 'the newer version reaches the other device');
  assert.ok(all.includes('from a'), 'the other copy is kept beside it, under a name a person finds');
  await a2.stop();
  await b.stop();
});

test('a hard link in the folder: deleting it on the other device keeps the outside name', async () => {
  const outside = path.join(base, 'outside.txt');
  fs.writeFileSync(outside, 'shared inode');
  const a = make('link-a', { name: 'Mac' }), b = make('link-b', { name: 'PC' });
  await a.start();
  await b.start();
  fs.linkSync(outside, file(a, 'linked.txt'));
  await sync(a, b);
  assert.strictEqual(read(b, 'linked.txt'), 'shared inode');
  fs.rmSync(file(b, 'linked.txt'));
  await sync(a, b);
  assert.ok(fs.existsSync(outside), 'the outside name still has the file');
  assert.strictEqual(fs.readFileSync(outside, 'utf8'), 'shared inode');
  await a.stop();
  await b.stop();
});

test('a very long path is indexed; one past the limit from another device is refused; clutter is ignored', async () => {
  const a = make('long-a', { name: 'Mac' });
  await a.start();
  let rel = 'dir';
  while (rel.length < 700) rel += '/' + 'n'.repeat(180);
  write(a, rel + '/deep.txt', 'deep');
  write(a, 'sub/.DS_Store', 'junk');
  write(a, 'sub/real.txt', 'real');
  a.sent.length = 0;
  await a.scan();
  assert.ok(a.index.has(rel + '/deep.txt'), 'a long path under the limit syncs');
  assert.ok(!a.index.has('sub/.DS_Store'), 'system clutter: not synced');
  assert.ok(a.index.has('sub/real.txt'));
  // A peer cannot write past the limit: relative, and inside the folder.
  const tooLong = 'x/'.repeat(600) + 'file.txt';
  assert.ok(tooLong.length > 1024);
  const pulls = await a.merge([{ p: tooLong, s: 1, m: clock, h: 'a'.repeat(64), d: false, v: { peer: 1 }, by: 'peer' }], 'peer');
  assert.deepStrictEqual([...pulls], []);
  assert.ok(!a.index.has(tooLong));
  assert.ok(!a.sent.some((e) => e.d), 'nothing reported as deleted');
  await a.stop();
});
