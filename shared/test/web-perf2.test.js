// TwinDesk — GPL-3.0, see LICENSE.
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

// Exercise the page's preview without needing a browser or starting the app.
const app = fs.readFileSync(path.join(__dirname, '../../web/app.js'), 'utf8');
const start = app.indexOf('  function clipPreview(');
const end = app.indexOf('  BUILD.clipboard =', start);
assert.ok(start >= 0 && end > start);
const preview = vm.runInNewContext(app.slice(start, end) + 'clipPreview');

test('clipboard history folds whitespace before cutting at 120 UTF-16 units', () => {
  for (const text of [
    '', '  first\r\n\tsecond\u00a0', 'one\t two\n'.repeat(2000),
    'a'.repeat(119) + '📷 more', 'x'.repeat(119) + '\t'.repeat(300) + 'end',
    'start' + '\n '.repeat(300) + 'middle\u2003\u2003end',
  ]) {
    assert.equal(preview(text), text.replace(/\s+/g, ' ').slice(0, 120));
  }
});
