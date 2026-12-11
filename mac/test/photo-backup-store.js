// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Photo backup's album state and the Android camera ledger are two formats: they get two files,
// and neither existing file is overwritten when the old shared one is separated.
// node mac/test/photo-backup-store.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const store = require('../store.js');

const dirs = [];
const open = () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'td-album-store-'));
  dirs.push(d);
  store.init(d);
  return d;
};
const read = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));

try {
  // A camera ledger keeps its file; album state starts empty in its own.
  let d = open();
  const ledger = { v: 1, peers: { 'phone-1': { items: {} } } };
  fs.writeFileSync(path.join(d, 'photo-backup.json'), JSON.stringify(ledger));
  assert.strictEqual(store.albumBackupPath(), path.join(d, 'photo-albums.json'));
  assert.deepStrictEqual(read(path.join(d, 'photo-backup.json')), ledger, 'the camera ledger is untouched');
  assert.ok(!fs.existsSync(path.join(d, 'photo-albums.json')), 'and no album file is invented');

  // Album state left in the old file moves once, so neither format is overwritten.
  d = open();
  const album = { phones: { 'phone-1': { on: true, albums: { 10: 'Camera' } } } };
  fs.writeFileSync(path.join(d, 'photo-backup.json'), JSON.stringify(album));
  assert.strictEqual(store.albumBackupPath(), path.join(d, 'photo-albums.json'));
  assert.deepStrictEqual(read(path.join(d, 'photo-albums.json')), album);
  assert.ok(!fs.existsSync(path.join(d, 'photo-backup.json')), 'the camera ledger gets a clean file back');

  // Both there: nothing is replaced.
  d = open();
  const oldAlbum = { phones: { old: { on: true } } };
  const newAlbum = { phones: { new: { on: true } } };
  fs.writeFileSync(path.join(d, 'photo-backup.json'), JSON.stringify(oldAlbum));
  fs.writeFileSync(path.join(d, 'photo-albums.json'), JSON.stringify(newAlbum));
  assert.strictEqual(store.albumBackupPath(), path.join(d, 'photo-albums.json'));
  assert.deepStrictEqual(read(path.join(d, 'photo-albums.json')), newAlbum, 'the album file wins');
  assert.deepStrictEqual(read(path.join(d, 'photo-backup.json')), oldAlbum, 'the other file is left alone');

  console.log('photo-backup-store: ok');
} finally {
  for (const d of dirs) fs.rmSync(d, { recursive: true, force: true });
}
