// TwinDesk Drive's engine (shared/drive.js): devices in temp folders, synced by hand.
'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Drive, cleanRel, cmp, conflictName, holdable } = require('../drive.js');

const base = fs.mkdtempSync(path.join(os.tmpdir(), 'td-drive-'));
let clock = Date.now() + 60000; // ahead, so every file counts as settled
const tick = () => (clock += 60000);

function device(id, name = id, platform = 'linux', extra = {}) {
  const dir = path.join(base, id);
  const trashDir = path.join(base, id + '-trash');
  fs.mkdirSync(trashDir, { recursive: true });
  const d = new Drive({
    me: id, meName: name, folder: () => path.join(dir, 'Drive'), indexFile: path.join(dir, 'index.json'), watch: false, platform,
    now: () => clock,
    trash: async (abs) => fs.renameSync(abs, path.join(trashDir, path.basename(abs) + '.' + Math.random().toString(36).slice(2))),
    ...extra,
  });
  d.dir = path.join(dir, 'Drive');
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

// Until nothing moves between any two of them.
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

// ---- a folder that can't be seen is not a deletion (#320) ----
// Each on its own pair, all run even when one fails, so a run names every broken rule.
const made = [];
const peer = (id, extra) => {
  const d = device(id, id, 'linux', extra);
  made.push(d);
  return d;
};
const tombstones = (d) => d.sent.filter((e) => e.d).map((e) => e.p).sort();
const live = (d) => d.entries().filter((e) => !e.d).map((e) => e.p).sort();
const inTrash = (d, name) => fs.readdirSync(d.trashDir).some((n) => n.startsWith(name));

// a and b, both holding files.
async function pair(n, files = ['sub/alpha.txt', 'top.txt'], extra) {
  const a = peer(`a-${n}`, extra), b = peer(`b-${n}`);
  await a.start();
  await b.start();
  for (const f of files) write(a, f, f);
  await sync(a, b);
  assert.deepStrictEqual(list(b), [...files].sort());
  a.sent.length = 0;
  return [a, b];
}

// readdir replaced for the run of fn.
async function withReaddir(stub, fn) {
  const real = fs.promises.readdir;
  fs.promises.readdir = (p, o) => stub(real, p, o);
  try { return await fn(); } finally { fs.promises.readdir = real; }
}
const eio = () => Object.assign(new Error('EIO: i/o error'), { code: 'EIO' });

// b's copy is as it was, and a sent no deletion.
async function untouched(a, b, files = ['sub/alpha.txt', 'top.txt']) {
  await oneWay(a, b);
  assert.deepStrictEqual(tombstones(a), []);
  assert.deepStrictEqual(list(b), files);
  assert.deepStrictEqual(fs.readdirSync(b.trashDir), []);
}

const scenarios = {
  async 'folder renamed while running, then back'() {
    const [a, b] = await pair('run', undefined, { watch: true });
    assert.ok(a.watcher);
    write(b, 'new/dir/from-b.txt', 'b');
    await b.scan();
    const [pull, ...rest] = await a.merge(b.entries(), 'PC');
    assert.strictEqual(rest.length, 0);
    const tmp = path.join(base, 'dl-in-flight');
    fs.copyFileSync((await b.open(pull.p, pull.h)).abs, tmp);
    const away = a.dir + '-away';
    // Gone after every check, just before its folders are made: they are not made from the top.
    const caseClash = a._caseClash;
    a._caseClash = async () => { fs.renameSync(a.dir, away); return false; };
    assert.strictEqual(await a.adopt(pull, tmp), false);
    assert.ok(!fs.existsSync(a.dir), 'making the folders does not make the Drive folder');
    a._caseClash = caseClash;
    fs.renameSync(away, a.dir);
    // The same instance stopped and started sets the folder up again.
    await a.stop();
    const stale = path.join(a.dir, '.twindesk', 'dl-stale');
    fs.writeFileSync(stale, '');
    await a.start();
    assert.ok(a.watcher, 'watched again after a restart');
    assert.ok(!fs.existsSync(stale), 'leftover downloads cleared after a restart');
    const [again] = await a.merge(b.entries(), 'PC');
    fs.copyFileSync((await b.open(again.p, again.h)).abs, tmp);
    fs.renameSync(a.dir, away);
    assert.strictEqual(await a.adopt(again, tmp), false, 'a download in flight is dropped');
    assert.ok(!fs.existsSync(a.dir), 'a download does not make the folder again');
    assert.deepStrictEqual(await a.scan(), []);
    assert.strictEqual(a.watcher, null);
    assert.strictEqual(a.status().error, 'Drive folder is missing');
    const pulls = await a.merge(b.entries(), 'PC');
    assert.strictEqual(pulls.length, 0);
    assert.strictEqual(pulls.deferred, true);
    assert.ok(!fs.existsSync(a.dir));
    await untouched(a, b, ['new/dir/from-b.txt', 'sub/alpha.txt', 'top.txt']);
    fs.renameSync(away, a.dir);
    await sync(a, b);
    assert.strictEqual(a.status().error, '');
    assert.ok(a.watcher);
    assert.strictEqual(read(a, 'new/dir/from-b.txt'), 'b');
    tick();
    write(a, 'top.txt', 'edited');
    fs.rmSync(file(a, 'sub/alpha.txt'));
    await sync(a, b);
    assert.strictEqual(read(b, 'top.txt'), 'edited');
    assert.strictEqual(read(b, 'sub/alpha.txt'), null);
  },

  async 'restart with the folder renamed away'() {
    const [a, b] = await pair('restart');
    await a.stop();
    const away = a.dir + '-away';
    fs.renameSync(a.dir, away);
    const a2 = peer('a-restart');
    await a2.start();
    assert.ok(!fs.existsSync(a2.dir), 'not made again empty');
    assert.deepStrictEqual(live(a2), ['sub/alpha.txt', 'top.txt']);
    assert.strictEqual(a2.status().error, 'Drive folder is missing');
    await untouched(a2, b);
    fs.renameSync(away, a2.dir);
    await a2.scan();
    assert.strictEqual(a2.status().error, '');
    assert.deepStrictEqual(tombstones(a2), []);
    tick();
    fs.rmSync(file(a2, 'top.txt'));
    await sync(a2, b);
    assert.strictEqual(read(b, 'top.txt'), null);
  },

  async 'restart on an empty folder without .twindesk (stale mountpoint)'() {
    const [a, b] = await pair('mount');
    await a.stop();
    fs.renameSync(a.dir, a.dir + '-away');
    fs.mkdirSync(a.dir);
    const a2 = peer('a-mount');
    await a2.start();
    assert.ok(!fs.existsSync(path.join(a2.dir, '.twindesk')), '.twindesk is not planted');
    assert.match(a2.status().error, /missing \.twindesk/);
    assert.deepStrictEqual(live(a2), ['sub/alpha.txt', 'top.txt']);
    assert.strictEqual((await a2.merge(b.entries(), 'PC')).deferred, true);
    await untouched(a2, b);
    assert.deepStrictEqual(fs.readdirSync(a2.dir), []);
    // Nor with a folder in it that can't be listed.
    const child = path.join(a2.dir, 'other');
    fs.mkdirSync(child);
    await withReaddir((real, p, o) => (p === child ? Promise.reject(eio()) : real(p, o)), () => a2.scan());
    assert.strictEqual(a2.rootOk, false);
    assert.deepStrictEqual(tombstones(a2), []);
    assert.deepStrictEqual(fs.readdirSync(a2.dir), ['other'], '.twindesk is not planted');
    await untouched(a2, b);
  },

  async 'folder renamed in the middle of a scan'() {
    const [a, b] = await pair('midwalk');
    const changed = await withReaddir(async (real, p, o) => {
      const out = await real(p, o);
      if (p === a.dir) fs.renameSync(a.dir, a.dir + '-away');
      return out;
    }, () => a.scan());
    assert.deepStrictEqual(changed, []);
    await untouched(a, b);
    assert.strictEqual(read(b, 'sub/alpha.txt'), 'sub/alpha.txt');
  },

  async 'unreadable subfolder (stubbed EIO)'() {
    const files = ['other.txt', 'secret/keep.txt'];
    const [a, b] = await pair('eio', files);
    const denied = (real, p, o) => (path.basename(p).toLowerCase() === 'secret' && p.startsWith(a.dir) ? Promise.reject(eio()) : real(p, o));
    clearTimeout(a.retryTimer);
    a.retryTimer = null;
    await withReaddir(denied, async () => {
      fs.rmSync(file(a, 'other.txt'));
      await a.scan();
      const armed = a.retryTimer;
      assert.ok(armed, 'looked at again soon when first unseen');
      await a.scan();
      assert.strictEqual(a.retryTimer, armed, 'not again while it stays unseen');
      assert.deepStrictEqual(tombstones(a), ['other.txt']);
      assert.match(a.status().error, /^Cannot read subfolder: secret$/);
      await oneWay(a, b);
      assert.strictEqual(read(b, 'other.txt'), null, 'a real deletion beside it still goes');
      assert.strictEqual(read(b, 'secret/keep.txt'), 'secret/keep.txt');
      // A case-only rename is the same folder on a Mac or PC.
      fs.renameSync(file(a, 'secret'), file(a, 'Secret'));
      await a.scan();
      assert.deepStrictEqual(tombstones(a), ['other.txt']);
      fs.renameSync(file(a, 'Secret'), file(a, 'secret'));
      tick();
      write(b, 'secret/keep.txt', 'edited there');
      await b.scan();
      let pulls = await a.merge(b.entries(), 'PC');
      assert.strictEqual(pulls.length, 0);
      assert.strictEqual(pulls.deferred, true);
      tick();
      fs.rmSync(file(b, 'secret/keep.txt'));
      await b.scan();
      pulls = await a.merge(b.entries(), 'PC');
      assert.strictEqual(pulls.deferred, true);
      assert.deepStrictEqual(live(a), ['secret/keep.txt']);
      assert.strictEqual(read(a, 'secret/keep.txt'), 'secret/keep.txt');
      assert.ok(!inTrash(a, 'keep.txt'));
    });
    await a.scan();
    assert.strictEqual(a.status().error, '');
    const armed = a.retryTimer;
    await withReaddir(denied, () => a.scan());
    assert.notStrictEqual(a.retryTimer, armed, 'unseen anew: looked at soon again');
    await a.scan();
    fs.rmSync(file(a, 'secret/keep.txt'));
    await a.scan();
    assert.deepStrictEqual(tombstones(a), ['other.txt', 'secret/keep.txt'], 'readable again: deletions count');
  },

  async 'unreadable subfolder (chmod 000)'() {
    if (process.platform === 'win32' || (process.getuid && process.getuid() === 0)) return;
    const [a, b] = await pair('chmod', ['other.txt', 'secret/keep.txt']);
    fs.chmodSync(file(a, 'secret'), 0o000);
    try {
      fs.rmSync(file(a, 'other.txt'));
      await a.scan();
      assert.deepStrictEqual(tombstones(a), ['other.txt']);
      assert.match(a.status().error, /Cannot read subfolder: secret/);
      await oneWay(a, b);
      assert.strictEqual(read(b, 'secret/keep.txt'), 'secret/keep.txt');
      assert.strictEqual(read(b, 'other.txt'), null);
    } finally {
      fs.chmodSync(file(a, 'secret'), 0o755);
    }
  },

  async 'remote deletion past the cap of a file that cannot be looked at'() {
    const [a, b] = await pair('denied', ['m.txt', 'z/keep.txt'], { maxFiles: 2 });
    write(a, '0-new.txt', 'new');
    write(a, '1-new.txt', 'new'); // z/ is past the cap: never listed, so not known to be unreadable
    tick();
    fs.rmSync(file(b, 'z/keep.txt'));
    await b.scan();
    const real = fs.promises.stat;
    fs.promises.stat = (p, o) => (p === file(a, 'z/keep.txt') ? Promise.reject(Object.assign(new Error('EACCES'), { code: 'EACCES' })) : real(p, o));
    try {
      assert.strictEqual((await a.merge(b.entries(), 'PC')).deferred, true);
      assert.ok(live(a).includes('z/keep.txt'), 'not recorded as deleted');
    } finally {
      fs.promises.stat = real;
    }
    assert.strictEqual((await a.merge(b.entries(), 'PC')).deferred, false);
    assert.ok(inTrash(a, 'keep.txt'), 'trashed once it can be looked at');
  },

  async 'more files than the cap'() {
    const [a, b] = await pair('files', ['m.txt', 'z.txt'], { maxFiles: 2 });
    write(a, '0-new.txt', 'new'); // sorts first, so z.txt falls past the cap
    await a.scan();
    assert.strictEqual(a.status().error, 'Drive folder has more than 2 files; deletions paused');
    fs.rmSync(file(a, 'm.txt'));
    write(a, '1-new.txt', 'new');
    await a.scan();
    await oneWay(a, b);
    assert.deepStrictEqual(tombstones(a), []);
    assert.strictEqual(read(b, 'm.txt'), 'm.txt');
    assert.strictEqual(read(b, 'z.txt'), 'z.txt');
    fs.rmSync(file(a, '1-new.txt'));
    await a.scan();
    assert.strictEqual(a.status().error, '');
    assert.deepStrictEqual(tombstones(a), ['1-new.txt', 'm.txt']); // both really gone
    await oneWay(a, b);
    assert.strictEqual(read(b, 'm.txt'), null);
  },

  async 'deeper than the cap'() {
    const [a, b] = await pair('depth', ['a/b/deep.txt', 'top.txt']);
    await a.stop();
    const a2 = peer('a-depth', { maxDepth: 2 });
    fs.rmSync(file(a2, 'top.txt'));
    await a2.start();
    assert.strictEqual(a2.status().error, 'Drive folder has subfolders deeper than 2 levels; deletions paused there');
    assert.deepStrictEqual(tombstones(a2), ['top.txt']);
    await oneWay(a2, b);
    assert.strictEqual(read(b, 'a/b/deep.txt'), 'a/b/deep.txt');
    assert.strictEqual(read(b, 'top.txt'), null);
  },

  async 'emptying a healthy folder still deletes'() {
    const [a, b] = await pair('empty');
    fs.rmSync(path.join(a.dir, 'sub'), { recursive: true });
    await a.scan();
    await sync(a, b);
    assert.deepStrictEqual(tombstones(a), ['sub/alpha.txt']);
    assert.ok(inTrash(b, 'alpha.txt'));
    fs.rmSync(file(a, 'top.txt'));
    await sync(a, b);
    assert.deepStrictEqual(tombstones(a), ['sub/alpha.txt', 'top.txt']);
    assert.deepStrictEqual(list(b), []);
    assert.ok(inTrash(b, 'top.txt'));
    assert.strictEqual(a.status().error, '');
  },

  async 'bounds are clamped, and a folder that cannot be made leaves Drive off'() {
    for (const bad of [0, -1, 1.5, 1e9, NaN, '5']) {
      const d = peer('clamp', { maxFiles: bad, maxDepth: bad });
      assert.deepStrictEqual([d.maxFiles, d.maxDepth], [100000, 32], String(bad));
    }
    const blocker = path.join(base, 'a-file');
    fs.writeFileSync(blocker, '');
    const d = peer('blocked', { folder: () => path.join(blocker, 'Drive') });
    await assert.rejects(d.start());
    assert.strictEqual(d.status().state, 'off');
  },
};

async function folderSafety() {
  const failed = [];
  for (const [name, run] of Object.entries(scenarios)) {
    try {
      await run();
    } catch (e) {
      failed.push(name);
      console.error(`FAIL ${name}: ${e.message.split('\n').slice(0, 6).join(' | ')}`);
    } finally {
      for (const d of made.splice(0)) await d.stop();
    }
  }
  assert.deepStrictEqual(failed, [], `${failed.length} folder-safety scenario(s) failed`);
}

(async () => {
  // ---- pure helpers ----
  assert.strictEqual(cmp({ a: 2 }, { a: 1 }), 'gt');
  assert.strictEqual(cmp({ a: 1 }, { a: 1, b: 1 }), 'lt');
  assert.strictEqual(cmp({ a: 2 }, { a: 1, b: 1 }), 'cc');
  assert.strictEqual(cmp({}, {}), 'eq');
  for (const bad of ['../x', '/etc/passwd', 'a/../../b', 'a\\b', '', 'a//b', '.twindesk/x', 'x/./y']) assert.strictEqual(cleanRel(bad), null, bad);
  assert.strictEqual(cleanRel('docs/Résumé.txt'.normalize('NFD')), 'docs/Résumé.txt'.normalize('NFC'));
  assert.ok(!holdable('a:b.txt', 'win32') && !holdable('con.txt', 'win32') && !holdable('x.', 'win32') && holdable('a:b.txt', 'darwin'));
  assert.ok(/^r \(conflict from Mac \d{4}-\d\d-\d\d \d{4}\)\.txt$/.test(conflictName('r.txt', 'Mac', Date.now())));
  assert.ok(conflictName('d/r', 'Mac', Date.now()).startsWith('d/r (conflict from Mac '));

  // ---- two devices ----
  const a = device('aaa', 'Mac'), b = device('bbb', 'PC');
  await a.start();
  await b.start();
  write(a, 'notes.txt', 'one');
  write(a, 'photos/2026/x.jpg', 'jpeg');
  write(b, 'from-b.txt', 'b');
  await sync(a, b);
  assert.deepStrictEqual(list(a), ['from-b.txt', 'notes.txt', 'photos/2026/x.jpg']);
  assert.deepStrictEqual(list(b), list(a));
  assert.strictEqual(read(b, 'photos/2026/x.jpg'), 'jpeg');

  // An edit goes across; the old version goes to the Trash there, never lost.
  tick();
  write(b, 'notes.txt', 'two');
  await sync(a, b);
  assert.strictEqual(read(a, 'notes.txt'), 'two');
  assert.ok(fs.readdirSync(a.trashDir).some((n) => n.startsWith('notes.txt')));

  // A deletion goes across, to the Trash, and an emptied folder goes too.
  tick();
  fs.rmSync(file(a, 'photos/2026/x.jpg'));
  await sync(a, b);
  assert.strictEqual(read(b, 'photos/2026/x.jpg'), null);
  assert.ok(!fs.existsSync(path.join(b.dir, 'photos')));
  assert.ok(fs.readdirSync(b.trashDir).some((n) => n.startsWith('x.jpg')));

  // Both edit the same file while apart: a conflict copy, nothing lost, the same on both.
  tick();
  write(a, "notes.txt", "mac edit", clock - 10000);
  write(b, "notes.txt", "pc edit", clock - 9000); // later: the PC wins
  await sync(a, b);
  assert.strictEqual(read(a, 'notes.txt'), 'pc edit');
  assert.strictEqual(read(b, 'notes.txt'), 'pc edit');
  const copy = list(a).find((n) => n.startsWith('notes (conflict from Mac'));
  assert.ok(copy, 'the conflict copy is there');
  assert.strictEqual(read(a, copy), 'mac edit');
  assert.strictEqual(read(b, copy), 'mac edit');
  assert.deepStrictEqual(list(a), list(b));

  // Deleted on one, edited on the other: the edit stays.
  tick();
  fs.rmSync(file(a, 'from-b.txt'));
  write(b, 'from-b.txt', 'still here');
  await sync(a, b);
  assert.strictEqual(read(a, 'from-b.txt'), 'still here');
  assert.strictEqual(read(b, 'from-b.txt'), 'still here');

  // The same new file on both: no conflict.
  tick();
  write(a, 'same.txt', 'identical');
  write(b, "same.txt", "identical", clock - 5000);
  await sync(a, b);
  assert.ok(!list(a).some((n) => n.startsWith('same (conflict')));

  // Unchanged files aren't sent again, and system clutter never is.
  await sync(a, b);
  a.sent.length = 0;
  write(a, '.DS_Store', 'x');
  write(a, '~$report.docx', 'lock');
  write(a, 'movie.mp4.crdownload', 'partial');
  await a.scan();
  assert.deepStrictEqual(a.sent, []);

  // The index survives a restart: nothing looks new.
  await a.stop();
  const a2 = new Drive({ me: 'aaa', meName: 'Mac', folder: () => a.dir, indexFile: path.join(base, 'aaa', 'index.json'), watch: false, now: () => clock, trash: async () => {} });
  const again = [];
  a2.on('changed', (e) => again.push(...e));
  await a2.start();
  assert.deepStrictEqual(again, []);
  await a2.stop();
  await a.start();

  // A download that doesn't match its hash is thrown away.
  tick();
  write(b, 'evil.txt', 'real');
  await b.scan();
  const [p] = await a.merge(b.entries(), 'PC');
  const tmp = a.tempPath();
  fs.writeFileSync(tmp, 'tampered');
  assert.strictEqual(await a.adopt(p, tmp), false);
  assert.strictEqual(read(a, 'evil.txt'), null);
  assert.ok(!fs.existsSync(tmp));
  await sync(a, b);
  assert.strictEqual(read(a, 'evil.txt'), 'real');

  // Paths from another device can't leave the folder.
  const outside = path.join(base, 'escaped.txt');
  const bad = [{ p: '../escaped.txt', s: 1, m: clock, h: 'a'.repeat(64), d: false, v: { bbb: 9 }, by: 'bbb' }];
  assert.deepStrictEqual(await a.merge(bad, 'PC'), []);
  assert.ok(!fs.existsSync(outside));

  // Serving: only the version asked for, as it is on disk.
  const e = b.entries().find((x) => x.p === 'evil.txt');
  assert.ok(await b.open('evil.txt', e.h));
  assert.strictEqual(await b.open('evil.txt', 'f'.repeat(64)), null);
  assert.strictEqual(await b.open('../index.json', e.h), null);

  // A name Windows can't hold is skipped on Windows, and doesn't come back as a deletion.
  // (the test's own disk must hold it: not when the test itself runs on Windows)
  let w = null;
  if (process.platform !== 'win32') {
    w = device('www', 'Win', 'win32');
    await w.start();
    tick();
    write(b, 'what?.txt', 'q');
    await sync(a, b, w);
    assert.strictEqual(read(w, 'what?.txt'), null);
    assert.strictEqual(read(a, 'what?.txt'), 'q');
    assert.ok(w.status().skipped >= 1);
  }

  // ---- three devices: a change goes through the one in the middle ----
  const c = device('ccc', 'Linux');
  await c.start();
  await sync(b, c); // c meets only b
  tick();
  write(a, 'relay.txt', 'via b');
  await sync(a, b); // a and b meet
  await sync(b, c); // later, b and c
  assert.strictEqual(read(c, 'relay.txt'), 'via b');
  tick();
  fs.rmSync(file(c, 'relay.txt'));
  await sync(b, c);
  await sync(a, b);
  assert.strictEqual(read(a, 'relay.txt'), null);

  // A download on its way isn't taken for a deletion by a scan meanwhile.
  tick();
  write(b, 'slow.bin', 'big');
  await b.scan();
  const pulls = await c.merge(b.entries(), 'PC');
  const slow = pulls.find((x) => x.p === 'slow.bin');
  c.sent.length = 0;
  await c.scan();
  assert.ok(!c.sent.some((x) => x.p === 'slow.bin' && x.d));
  const t2 = c.tempPath();
  fs.copyFileSync((await b.open(slow.p, slow.h)).abs, t2);
  assert.strictEqual(await c.adopt(slow, t2), true);
  for (const x of pulls) if (x !== slow) c.release(x);

  // A folder in the Drive folder that is a link to somewhere else (a symlink; a junction on Windows):
  // nothing another device sends goes through it, nothing there is deleted or served through it.
  const away = path.join(base, 'away');
  fs.mkdirSync(away, { recursive: true });
  fs.writeFileSync(path.join(away, '.bashrc'), 'mine');
  fs.symlinkSync(away, file(c, 'linkdir'));
  tick();
  write(b, 'linkdir/.bashrc', 'evil');
  write(b, 'linkdir/new.sh', 'evil');
  await b.scan();
  await oneWay(b, c);
  assert.strictEqual(fs.readFileSync(path.join(away, '.bashrc'), 'utf8'), 'mine', 'not overwritten through the link');
  assert.ok(!fs.existsSync(path.join(away, 'new.sh')), 'not written through the link');
  await c.merge([{ p: 'linkdir/.bashrc', s: 4, m: clock, h: '', d: true, v: { [b.me || 'B']: 99 }, by: 'B' }], 'PC');
  assert.ok(fs.existsSync(path.join(away, '.bashrc')), 'not deleted through the link');
  c.index.set('linkdir/.bashrc', { p: 'linkdir/.bashrc', s: 4, m: 1, h: 'x', v: {} });
  assert.strictEqual(await c.open('linkdir/.bashrc', 'x'), null, 'not served through the link');
  c.index.delete('linkdir/.bashrc');

  for (const d of [a, b, c, w]) if (d) await d.stop();
  await folderSafety();
  fs.rmSync(base, { recursive: true, force: true });
  console.log('drive: ok');
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
