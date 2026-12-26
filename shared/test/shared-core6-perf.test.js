// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Run with node shared/test/shared-core6-perf.test.js
'use strict';

const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { titleMatches } = require('../browsertabs.js');
const deck = require('../deck-model.js');
const { LocalSend } = require('../localsend/core.js');

for (const separator of [' - ', ' — ', ' – ', ' · ']) {
  assert.ok(titleMatches('  📋 Notes' + separator + 'Browser', '📋 Notes '));
  assert.ok(!titleMatches('📋 Notes!' + separator + 'Browser', '📋 Notes'));
}
assert.ok(!titleMatches('Browser', '  '));
assert.ok(titleMatches(' Notes ', 'Notes'));
assert.ok(!titleMatches('Notes —Browser', 'Notes'));

// The same input objects can change between merges. An id duplicated on just one side
// is ambiguous, then becomes eligible for cross-page edits when the extra copy goes.
const base = deck.normalize({ spaces: [{ id: 's', pages: [
  { id: 'a', tiles: [{ id: 'x', x: 0, y: 0, label: 'Original' }] },
  { id: 'b', tiles: [] },
] }] });
const mine = structuredClone(base), theirs = structuredClone(base);
const [a, b] = mine.spaces[0].pages;
b.tiles.push({ ...a.tiles[0] });
deck.find(theirs, 'x').label = 'Edited';
const labels = () => deck.merge(base, mine, theirs).spaces[0].pages.map((p) => p.tiles.map((t) => t.label));
assert.deepEqual(labels(), [['Edited'], ['Original']]);
a.tiles.pop();
assert.deepEqual(labels(), [[], ['Edited']]);
theirs.spaces[0].pages[0].tiles.pop();
assert.deepEqual(labels(), [[], []]);

// Path order and ties use the stored names. Only the question deduplicates them.
async function offers() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-offer-'));
  try {
    const node = new LocalSend({ dir, saveDir: () => dir, cooldownMs: 0 });
    const files = {
      z: { fileName: 'z.txt', size: 1 },
      first: { fileName: 'album/../CON.txt', size: 2 },
      second: { fileName: '..\\album\\_CON.txt', size: 3 },
      a: { fileName: 'abc.txt', size: 4 },
    };
    node._body = async () => Buffer.from(JSON.stringify({ info: {}, files }));
    const req = { socket: { setTimeout() {} } };
    const res = Object.assign(new EventEmitter(), { writeHead(status) { this.status = status; }, end() {} });
    const dto = await node._offered(req, res);
    assert.deepEqual(dto.files.map((f) => [f.id, f.folder, f.name]), [
      ['a', [], 'abc.txt'], ['first', ['album'], '_CON.txt'], ['second', ['album'], '_CON.txt'], ['z', [], 'z.txt'],
    ]);
    node.running = true;
    const seen = [];
    node.on('offer', (o) => { seen.push(o.names); node.answer(o.id, false); });
    await node._prepare(req, res, '127.0.0.1');
    assert.equal(res.status, 403);
    assert.deepEqual(seen, [['abc.txt', 'album', 'z.txt']]);
    files.second.id = 'first';
    await node._prepare(req, res, '127.0.0.1');
    assert.equal(res.status, 400);
    assert.equal(seen.length, 1);
    assert.equal(node._sessions.size, 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

offers().then(() => console.log('shared-core6: ok')).catch((e) => { console.error(e); process.exitCode = 1; });
