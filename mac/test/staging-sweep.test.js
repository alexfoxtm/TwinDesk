// TwinDesk — GPL-3.0, see LICENSE.
// Run with: node --test mac/test/staging-sweep.test.js
//
// What a crash leaves half received in the hidden staging folders (mac/drop.js): the delayed sweep at
// start removes only regular files past their age in a real folder with exactly the staging name, then
// that folder if it is empty; and a folder sync's stages below its root. Everything else stays: a stage
// a transfer or a kept record uses, a link, another name. Offline: electron is stubbed, temp folders.
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');
const { EventEmitter } = require('node:events');
const { test } = require('node:test');

const load = Module._load;
Module._load = function (id, ...args) {
  return id === 'electron' ? { shell: { showItemInFolder() {} }, screen: {} } : load.call(this, id, ...args);
};
const { Drop } = require('../drop.js');
test.after(() => { Module._load = load; });

const DAY = 86400000;
const SYNC = '.twindesk-sync-0123456789abcdef.part';

function tempDir(t, tag) {
  const dir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), `td-sweep-${tag}-`));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function makeDrop(t, folder, syncFolder = '') {
  const server = Object.assign(new EventEmitter(), { current: null, sendToClient: () => true });
  const drop = new Drop({
    server, helper: new EventEmitter(), displays: {},
    getSettings: () => ({ files: { folder, acceptDrops: true, reveal: false }, folderSync: { folder: syncFolder } }),
  });
  t.after(() => { fs.rmSync(drop._keptRoot(), { recursive: true, force: true }); });
  return drop;
}

const age = (p, days) => { const at = (Date.now() - days * DAY) / 1000; fs.utimesSync(p, at, at); };

// A folder with one file in it, both last written `days` ago.
function stage(parent, name, days, file = 'movie.bin') {
  const dir = path.join(parent, name);
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, file), 'x');
  age(path.join(dir, file), days);
  age(dir, days);
  return dir;
}

const has = (p) => { try { fs.lstatSync(p); return true; } catch { return false; } };

test('the delayed sweep at start removes an old orphan stage', (t) => {
  const folder = tempDir(t, 'late');
  const orphan = stage(folder, '.twindesk-incoming-aB3dE9', 8);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  makeDrop(t, folder);
  t.mock.timers.tick(29999);
  assert.ok(has(orphan), 'not while the app starts');
  t.mock.timers.tick(1);
  assert.equal(has(orphan), false);
});

test('only an orphan stage past 7 days goes; what is used, fresh, linked or named otherwise stays', (t) => {
  const folder = tempDir(t, 'stages');
  const elsewhere = tempDir(t, 'target');
  const drop = makeDrop(t, folder);
  const orphan = stage(folder, '.twindesk-incoming-orphan', 8);
  const empty = path.join(folder, '.twindesk-incoming-empty0');
  fs.mkdirSync(empty);
  age(empty, 8);

  const stay = {
    'six days old': stage(folder, '.twindesk-incoming-sixday', 6),
    'one letter too many': stage(folder, '.twindesk-incoming-orphans', 30),
    'one letter too few': stage(folder, '.twindesk-incoming-orpha', 30),
    'another character': stage(folder, '.twindesk-incoming-orph-n', 30),
    'a prefix': stage(folder, 'x.twindesk-incoming-orphan', 30),
    'an ordinary folder': stage(folder, 'Movies', 30),
    'below a folder': stage(path.join(folder, 'Movies'), '.twindesk-incoming-orphan', 30),
  };
  const newEmpty = path.join(folder, '.twindesk-incoming-empty1');
  fs.mkdirSync(newEmpty);
  // A transfer's stage, and one only a kept record names.
  const live = stage(folder, '.twindesk-incoming-inuse0', 30);
  drop._stageFor(path.join(live, 'movie.bin'));
  const kept = stage(folder, '.twindesk-incoming-keptrc', 30);
  drop.kept.set('b', { at: Date.now(), files: new Map([['movie.bin', { tmp: path.join(kept, 'movie.bin') }]]) });
  // A link with a stage's name, and a file with one.
  const target = stage(elsewhere, 'mine', 30);
  const link = path.join(folder, '.twindesk-incoming-linked');
  fs.symlinkSync(target, link);
  const plain = path.join(folder, '.twindesk-incoming-afile0');
  fs.writeFileSync(plain, 'x');
  age(plain, 30);
  // An old stage with a newer file, a link and a folder in it: only its old file goes.
  const mixed = stage(folder, '.twindesk-incoming-mixed0', 30, 'old.bin');
  fs.writeFileSync(path.join(mixed, 'new.txt'), 'x');
  age(path.join(mixed, 'new.txt'), 6);
  fs.symlinkSync(path.join(target, 'movie.bin'), path.join(mixed, 'link.bin'));
  stage(mixed, 'inner', 30);

  assert.equal(drop._sweepStages(), 2, 'the orphan’s file and the mixed stage’s old one');
  assert.equal(has(orphan), false);
  assert.equal(has(empty), false, 'an old empty one');
  for (const [why, dir] of Object.entries(stay)) assert.ok(has(path.join(dir, 'movie.bin')), why);
  assert.ok(has(newEmpty), 'just made');
  assert.ok(has(path.join(live, 'movie.bin')), 'a transfer uses it');
  assert.ok(has(path.join(kept, 'movie.bin')), 'a kept record names it');
  assert.ok(fs.lstatSync(link).isSymbolicLink());
  assert.ok(has(path.join(target, 'movie.bin')), 'nothing where the link points');
  assert.ok(has(plain));
  assert.deepEqual(fs.readdirSync(mixed).sort(), ['inner', 'link.bin', 'new.txt']);
  assert.ok(has(path.join(mixed, 'inner', 'movie.bin')));

  // Asked at the sweep: once nothing uses them any more, they go.
  drop.kept.clear();
  assert.equal(drop._sweepStages(), 1);
  assert.equal(has(kept), false);
  makeDrop(t, path.join(folder, 'nope'))._sweepStages(); // a folder that is not there
});

test('a folder sync’s stage goes a day after its last write, wherever under the root its file belongs', async (t) => {
  const root = tempDir(t, 'sync');
  const outside = tempDir(t, 'outside');
  const drop = makeDrop(t, tempDir(t, 'recv'), root);
  const put = (dir, name, days) => { const p = path.join(dir, name); fs.writeFileSync(p, 'x'); age(p, days); return p; };
  const deep = path.join(root, 'DCIM', 'Camera');
  fs.mkdirSync(deep, { recursive: true });
  const gone = [put(root, SYNC, 2), put(deep, SYNC, 2)];
  const stay = [
    put(path.join(root, 'DCIM'), SYNC, 0.5),
    put(root, 'a.part', 30),
    put(root, '.twindesk-sync-0123456789abcde.part', 30),
    put(root, '.twindesk-sync-AAAAAAAAAAAAAAAA.part', 30),
    put(root, `${SYNC}.jpg`, 30),
    put(deep, 'photo.jpg', 30),
    put(outside, SYNC, 30),
  ];
  fs.symlinkSync(outside, path.join(root, 'linked'));
  const link = path.join(root, '.twindesk-sync-fedcba9876543210.part');
  fs.symlinkSync(path.join(outside, SYNC), link);
  const dir = path.join(root, '.twindesk-sync-1111111111111111.part');
  fs.mkdirSync(dir);
  age(dir, 30);

  assert.equal(await drop._sweepSyncParts(), 2);
  for (const p of gone) assert.equal(has(p), false, p);
  for (const p of [...stay, link, dir]) assert.ok(has(p), p);
  assert.equal(await makeDrop(t, root)._sweepSyncParts(), 0, 'no folder set');
});

test('one walk per folder, however many devices have a Drop of their own', async (t) => {
  const root = tempDir(t, 'once');
  const put = (name) => { const p = path.join(root, name); fs.writeFileSync(p, 'x'); age(p, 2); return p; };
  const first = put(SYNC);
  assert.equal(await makeDrop(t, tempDir(t, 'recv'), root)._sweepSyncParts(), 1);
  assert.equal(has(first), false);
  const second = put(SYNC);
  const link = path.join(tempDir(t, 'alias'), 'root');
  fs.symlinkSync(root, link); // the same folder by another path
  for (const folder of [root, link]) assert.equal(await makeDrop(t, tempDir(t, 'recv'), folder)._sweepSyncParts(), 0);
  assert.ok(has(second), 'the next start takes it');
  const other = tempDir(t, 'other');
  fs.writeFileSync(path.join(other, SYNC), 'x');
  age(path.join(other, SYNC), 2);
  assert.equal(await makeDrop(t, tempDir(t, 'recv'), other)._sweepSyncParts(), 1, 'another folder has its own');
});

test('the walk stops at its number of folders and its depth, the nearest folders first', async (t) => {
  const root = tempDir(t, 'cap');
  const part = (dir) => { fs.mkdirSync(dir, { recursive: true }); const p = path.join(dir, SYNC); fs.writeFileSync(p, 'x'); age(p, 2); return p; };
  const near = Array.from({ length: 5 }, (_, i) => part(path.join(root, `d${i}`)));
  const below = near.map((p) => part(path.join(path.dirname(p), 'below')));
  const drop = makeDrop(t, tempDir(t, 'recv'), root);
  const readdir = fs.promises.readdir;
  const seen = [];
  t.mock.method(fs.promises, 'readdir', (dir, ...a) => { seen.push(dir); return readdir(dir, ...a); });
  assert.equal(await drop._sweepSyncParts(Date.now(), 6), 5);
  assert.equal(seen.length, 6, 'the root and five more');
  for (const p of near) assert.equal(has(p), false, p);
  for (const p of below) assert.ok(has(p), p);

  const deep = tempDir(t, 'deep');
  const levels = Array.from({ length: 20 }, (_, i) => String(i));
  const kept = part(path.join(deep, ...levels));
  const gone = part(path.join(deep, ...levels.slice(0, 16)));
  assert.equal(await makeDrop(t, tempDir(t, 'recv'), deep)._sweepSyncParts(), 1);
  assert.equal(has(gone), false);
  assert.ok(has(kept));
});
