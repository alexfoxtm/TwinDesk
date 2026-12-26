// Drive full-index snapshots, version vectors and path components.
'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { Drive, cleanRel, cmp } = require('../drive.js');

test('full snapshots keep index order and tombstones across changes to skipped paths', () => {
  const drive = new Drive({ me: 'mac' });
  assert.deepEqual(drive.entries(), []);
  const files = Array.from({ length: 2001 }, (_, i) => ({ p: '📷/' + (2000 - i), d: i % 7 === 0 }));
  for (const e of files) drive.index.set(e.p, e);
  const all = drive.entries();
  drive.skipped.add(files[1].p);
  const filtered = drive.entries();
  drive.skipped.clear();
  drive.index.clear();
  assert.deepEqual(all, files);
  assert.deepEqual(filtered, files.filter((_, i) => i !== 1));
  assert.equal(filtered[0], files[0]);

  const a = Object.fromEntries(Array.from({ length: 64 }, (_, i) => [String(i), i + 1]));
  const b = { ...a, 0: 2 };
  delete b[63];
  assert.equal(cmp(a, b), 'cc');
  assert.equal(cmp(b, a), 'cc');
  assert.equal(cmp({ propertyIsEnumerable: 1 }, { propertyIsEnumerable: 1, phone: 1 }), 'lt');
});

test('Drive ignores exact names, prefixes and download suffixes with distinct case rules', () => {
  for (const name of ['.twindesk', '.DS_Store', '._x', 'THUMBS.DB', 'Desktop.INI', 'Icon\r',
    '~$a', '.~lock.x#', 'x.PART', 'x.Partial', 'x.DOWNLOAD', 'x.crDownload', '.Trash-1',
    '$recycle.bin', 'SYSTEM volume information', '.fseventsd', '.Spotlight-V100', '..']) {
    assert.equal(cleanRel('a/' + name + '/b'), null, name);
  }
  for (const name of ['.TwinDesk', '.ds_store', '.trash', '.twindesk2', '.~lock.a', 'x.part.txt',
    'xThumbs.db', 'desktop.ini.bak', 'Icon', '.spotlight-v100', '📷\ud800', 'e\u0301']) {
    assert.equal(cleanRel('a/' + name), 'a/' + name.normalize('NFC'), name);
  }
});
