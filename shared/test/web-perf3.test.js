// TwinDesk — GPL-3.0, see LICENSE.
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const app = fs.readFileSync(path.join(__dirname, '../../web/app.js'), 'utf8');
const start = app.indexOf('  function recentFiles(');
const end = app.indexOf('  function fileRow(', start);
assert.ok(start >= 0 && end > start);
const { recentFiles, fileLists } = vm.runInNewContext(app.slice(start, end) + '({ recentFiles, fileLists })');

test('Overview includes Drop, while Files keeps full newest-first lists for bulk actions', () => {
  const chat = Array.from({ length: 210 }, (_, id) => ({
    id, kind: 'files', from: id % 3 ? 'pc' : 'me', file: { saved: id % 3 === 1 ? 123 : 0 },
  }));
  const drop = { id: 210, kind: 'drop', from: 'pc', file: {} };
  chat.push(drop, { id: 211, kind: 'drop', text: 'hello' });
  assert.deepEqual([...recentFiles(chat)], [drop, chat[209], chat[208]]);
  const { sent, waiting, saved } = fileLists(chat);
  for (const [list, newest] of [[sent, 207], [waiting, 209], [saved, 208]]) {
    assert.equal(list.length, 70);
    list.forEach((item, i) => assert.equal(item, chat[newest - 3 * i]));
  }
  chat[209].file.saved = 456;
  assert.equal(fileLists(chat).saved[0], chat[209]);
});
