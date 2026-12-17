// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/staged-file.js: a stage owns exactly one regular file, by device and inode. A directory,
// another inode, or another device is refused, and a write never lands on a path the stage lost.
// Run: node shared/test/staged-file.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { ownsStagedFile, checkStagedFile, writeStagedFile } = require('../staged-file.js');

const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'td-staged-file-')));
process.on('exit', () => fs.rmSync(root, { recursive: true, force: true }));

const file = path.join(root, 'staged.bin');
fs.writeFileSync(file, 'abcdef');
const stat = fs.lstatSync(file, { bigint: true });
// The caller stores the numbers it read as strings.
const stage = { path: file, root, dev: String(stat.dev), ino: String(stat.ino) };

// True for the same device and inode, whichever width the stat came back in.
assert.strictEqual(ownsStagedFile(stage, stat), true);
assert.strictEqual(ownsStagedFile(stage, fs.statSync(file)), true);

// A different inode is refused.
const other = path.join(root, 'other.bin');
fs.writeFileSync(other, 'other');
assert.strictEqual(ownsStagedFile(stage, fs.lstatSync(other, { bigint: true })), false);

// A directory is refused even when its own device and inode are the stage's.
const dir = path.join(root, 'dir');
fs.mkdirSync(dir);
const dirStat = fs.lstatSync(dir, { bigint: true });
const dirStage = { path: dir, root, dev: String(dirStat.dev), ino: String(dirStat.ino) };
assert.strictEqual(ownsStagedFile(dirStage, dirStat), false);
assert.throws(() => checkStagedFile(dirStage), /The staged file changed/);

// A different device is refused even with the same inode.
assert.strictEqual(ownsStagedFile(stage, { isFile: () => true, dev: stat.dev + 1n, ino: stat.ino }), false);

// The owned path passes, and a write through its fd lands at the requested position.
assert.strictEqual(checkStagedFile(stage).ino, stat.ino);
const fd = fs.openSync(file, 'r+');
writeStagedFile(stage, fd, Buffer.from('XY'), 1);
fs.closeSync(fd);
assert.strictEqual(fs.readFileSync(file, 'utf8'), 'aXYdef');

// Once the path holds a different inode, a write is refused and the new file is untouched.
fs.renameSync(file, path.join(root, 'moved.bin'));
fs.writeFileSync(file, 'keep');
const keepFd = fs.openSync(file, 'r+');
assert.throws(() => writeStagedFile(stage, keepFd, Buffer.from('BAD')), /The staged file changed/);
fs.closeSync(keepFd);
assert.strictEqual(fs.readFileSync(file, 'utf8'), 'keep');

// A second name for the inode is refused: the other name could be outside the root.
const linked = path.join(root, 'linked.bin');
fs.linkSync(file, linked);
const linkedStage = { path: file, root, dev: String(fs.lstatSync(file).dev), ino: String(fs.lstatSync(file).ino) };
assert.throws(() => checkStagedFile(linkedStage), /The staged file changed/);

console.log('staged-file: ok');
