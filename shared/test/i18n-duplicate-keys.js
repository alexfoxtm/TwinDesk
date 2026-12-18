// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// No shared/lang catalog writes the same key twice: in an object literal the
// last copy wins, so a later English backfill silently shadows a translation.
// Run: node shared/test/i18n-duplicate-keys.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const LANG = path.join(__dirname, '../lang');
// One entry per line, two-space indent, a double-quoted key, then its value.
const KEY = /^  "((?:[^"\\]|\\.)*)": /;

const catalogs = fs.readdirSync(LANG).filter((name) => name.endsWith('.js') && name !== 'pick.js').sort();
assert.ok(catalogs.length >= 10, 'the shared catalogs are there');

for (const file of catalogs) {
  const full = path.join(LANG, file);
  const lines = fs.readFileSync(full, 'utf8').split('\n');
  const seen = new Map();
  const repeated = [];
  lines.forEach((line, i) => {
    if (!line.trim() || line.trimStart().startsWith('//')) return;
    const match = line.match(KEY);
    if (!match) {
      // Wrapper lines are fine; an entry the scanner cannot read is not, or its
      // duplicates would go unseen.
      assert.ok(!line.trimStart().startsWith('"'), `${file}:${i + 1}: the scanner cannot read this entry: ${line}`);
      return;
    }
    const key = match[1];
    if (seen.has(key)) repeated.push(`"${key}" at lines ${seen.get(key)} and ${i + 1}`);
    else seen.set(key, i + 1);
  });
  assert.deepStrictEqual(repeated, [], `${file} repeats a key: ${repeated.join('; ')}`);

  // The scan must have seen every key the catalog exports: a duplicate hides
  // all but the last copy from the loaded object.
  const loaded = require(full);
  assert.strictEqual(seen.size, Object.keys(loaded).length, `${file}: the scanner read every key`);
}
