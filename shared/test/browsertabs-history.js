// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');
const { DatabaseSync } = require('node:sqlite');

function fixture(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'browsertabs-history-'));
  const tmp = path.join(home, 'tmp');
  const profile = path.join(home, 'Library/Application Support/Google/Chrome/Default');
  fs.mkdirSync(tmp);
  fs.mkdirSync(profile, { recursive: true });
  const file = path.join(profile, 'History');
  const db = new DatabaseSync(file);
  t.after(() => { db.close(); fs.rmSync(home, { recursive: true, force: true }); });
  db.exec('PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0;');
  db.exec('CREATE TABLE urls (url TEXT, title TEXT, last_visit_time INTEGER)');
  const insert = db.prepare('INSERT INTO urls VALUES (?, ?, ?)');
  const mod = { exports: {} };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../browsertabs.js'), 'utf8'), {
    module: mod, exports: mod.exports, Buffer,
    process,
    require: (id) => id === 'os' ? { homedir: () => home, tmpdir: () => tmp } : require(id),
  });
  const tab = (title) => {
    const result = mod.exports.tabOf('chrome', title + ' - Google Chrome');
    return result && { ...result };
  };
  return { insert, file, tab };
}

test('Chromium history cache notices committed WAL changes without a main-file write', (t) => {
  const f = fixture(t);
  f.insert.run('https://example.invalid/first', 'First', 1);
  assert.deepEqual(f.tab('First'), { url: 'https://example.invalid/first', title: 'First' });
  const at = fs.statSync(f.file).mtimeMs;
  const size = fs.statSync(f.file + '-wal').size;
  f.insert.run('https://example.invalid/second', 'Second', 2);
  assert.equal(fs.statSync(f.file).mtimeMs, at);
  assert.ok(fs.statSync(f.file + '-wal').size > size);
  assert.deepEqual(f.tab('Second'), { url: 'https://example.invalid/second', title: 'Second' });
  assert.deepEqual(f.tab('First'), { url: 'https://example.invalid/first', title: 'First' });
  assert.equal(f.tab('Missing'), null);
});
