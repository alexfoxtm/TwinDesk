// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Deck's three-way layout merge (deck-model.js M.merge): one side's edit lands on the
// other side's, a real conflict is settled by the named winner, and deletes and adds hold.
// Run with: node shared/test/deck-merge.js
'use strict';

const assert = require('assert');
const M = require('../deck-model.js');

const clone = (v) => JSON.parse(JSON.stringify(v));
const base = () => M.normalize({ orient: 'landscape', spaces: [{ id: 's', kind: 'tiles', pages: [
  { id: 'p1', name: 'One', cols: 4, rows: 4, tiles: [
    { id: 'a', x: 0, y: 0, w: 1, h: 1, label: 'Alpha', action: { k: 'volume', what: 'up' } },
    { id: 'b', x: 1, y: 0, w: 1, h: 1, label: 'Beta', action: { k: 'volume', what: 'down' } },
    { id: 'd', x: 2, y: 0, w: 1, h: 1, label: 'Delta', action: { k: 'none' } },
  ] },
  { id: 'p2', name: 'Two', cols: 4, rows: 4, tiles: [] },
] }] });
const tile = (l, id) => M.find(l, id);
const page = (l, id) => l.spaces[0].pages.find((p) => p.id === id);

// Only one side changed a value: the other side's value is taken.
{
  const b = base();
  const mine = clone(b); tile(mine, 'a').label = 'Mine';
  const theirs = clone(b); tile(theirs, 'b').label = 'Theirs';
  const out = M.merge(b, mine, theirs, 'mine');
  assert.equal(tile(out, 'a').label, 'Mine');
  assert.equal(tile(out, 'b').label, 'Theirs');
}

// The same field on both sides: the named winner, each way.
{
  const b = base();
  const mine = clone(b); tile(mine, 'a').label = 'Mine';
  const theirs = clone(b); tile(theirs, 'a').label = 'Theirs';
  assert.equal(tile(M.merge(b, mine, theirs, 'mine'), 'a').label, 'Mine');
  assert.equal(tile(M.merge(b, mine, theirs, 'theirs'), 'a').label, 'Theirs');
  assert.equal(tile(M.merge(b, mine, theirs), 'a').label, 'Theirs', 'theirs by default');
}

// Deleted on either side stays deleted; a tile edited on the other side does not bring it back.
{
  const b = base();
  const mine = clone(b); mine.spaces[0].pages[0].tiles = mine.spaces[0].pages[0].tiles.filter((t) => t.id !== 'd');
  const theirs = clone(b); tile(theirs, 'd').label = 'Delta phone';
  assert.equal(tile(M.merge(b, mine, theirs, 'mine'), 'd'), undefined, 'deleted here stays deleted');
  const mine2 = clone(b); tile(mine2, 'd').label = 'Delta mine';
  const theirs2 = clone(b); theirs2.spaces[0].pages[0].tiles = theirs2.spaces[0].pages[0].tiles.filter((t) => t.id !== 'd');
  assert.equal(tile(M.merge(b, mine2, theirs2, 'mine'), 'd'), undefined, 'deleted there stays deleted');
}

// Added on either side stays, with its own id and contents.
{
  const b = base();
  const mine = clone(b); mine.spaces[0].pages[0].tiles.push({ id: 'm1', x: 3, y: 0, w: 1, h: 1, label: 'Mine', action: { k: 'none' } });
  const theirs = clone(b); theirs.spaces[0].pages[0].tiles.push({ id: 't1', x: 3, y: 1, w: 1, h: 1, label: 'Theirs', action: { k: 'none' } });
  const out = M.merge(b, mine, theirs, 'mine');
  assert.equal(tile(out, 'm1').label, 'Mine');
  assert.equal(tile(out, 't1').label, 'Theirs');
}

// Both pages deleted (one each): never an empty page list, and the result is normalized.
{
  const b = base();
  const mine = clone(b); mine.spaces[0].pages = mine.spaces[0].pages.filter((p) => p.id !== 'p1');
  const theirs = clone(b); theirs.spaces[0].pages = theirs.spaces[0].pages.filter((p) => p.id !== 'p2');
  const out = M.merge(b, mine, theirs, 'mine');
  assert.ok(out.spaces[0].pages.length >= 1, 'never an empty page list');
  assert.deepEqual(M.normalize(out), out, 'normalized');
}

// A step's wait changed here while the phone turns the tile into Volume: no throw, a valid action.
{
  const b = base();
  tile(b, 'a').action = { k: 'macro', steps: [{ action: { k: 'keys', combo: 'Mod+KeyA' }, wait: 0 }, { action: { k: 'keys', combo: 'Mod+KeyB' }, wait: 0 }] };
  const mine = clone(b); tile(mine, 'a').action.steps[0].wait = 500;
  const theirs = clone(b); tile(theirs, 'a').action = { k: 'volume', what: 'up' };
  const out = M.merge(b, mine, theirs, 'mine');
  assert.deepEqual(tile(out, 'a').action, { k: 'macro', steps: [{ action: { k: 'keys', combo: 'Mod+KeyA' }, wait: 500 }, { action: { k: 'keys', combo: 'Mod+KeyB' }, wait: 0 }] });
  const other = M.merge(b, mine, theirs, 'theirs');
  assert.deepEqual(tile(other, 'a').action, { k: 'volume', what: 'up', level: 50, step: 6 });
}

// Steps of the same macro merge by place: each side's step edit is kept.
{
  const b = base();
  tile(b, 'a').action = { k: 'macro', steps: [{ action: { k: 'keys', combo: 'Mod+KeyA' }, wait: 0 }, { action: { k: 'keys', combo: 'Mod+KeyB' }, wait: 0 }] };
  const mine = clone(b); tile(mine, 'a').action.steps[0].wait = 500;
  const theirs = clone(b); tile(theirs, 'a').action.steps[1].wait = 700;
  const out = M.merge(b, mine, theirs, 'mine');
  assert.deepEqual(tile(out, 'a').action.steps.map((s) => s.wait), [500, 700]);
}

// A template added and its first tile deleted locally, then an unrelated push: the ids stay and
// the deleted tile stays deleted.
{
  const b = base();
  const mine = clone(b);
  mine.spaces[0].pages.push({ id: 'pt', name: 'Template', cols: 4, rows: 4, tiles: [
    { id: 't1', x: 0, y: 0, w: 1, h: 1, label: 'T1', action: { k: 'none' } },
    { id: 't2', x: 1, y: 0, w: 1, h: 1, label: 'T2', action: { k: 'none' } },
  ] });
  mine.spaces[0].pages.find((p) => p.id === 'pt').tiles = mine.spaces[0].pages.find((p) => p.id === 'pt').tiles.filter((t) => t.id !== 't1');
  const theirs = clone(b); tile(theirs, 'b').label = 'Beta phone';
  const out = M.merge(b, mine, theirs, 'mine');
  const pt = page(out, 'pt');
  assert.deepEqual(pt.tiles.map((t) => t.id), ['t2'], 'the deleted tile stays deleted, the kept id is the same');
  assert.equal(tile(out, 'b').label, 'Beta phone');
}

// The same tile id on two pages stays two tiles: a change on one page is not the other's.
{
  const b = M.normalize({ spaces: [{ id: 's', kind: 'tiles', pages: [
    { id: 'p1', name: 'One', cols: 4, rows: 4, tiles: [{ id: 'dup', x: 0, y: 0, w: 1, h: 1, label: 'One', action: { k: 'none' } }] },
    { id: 'p2', name: 'Two', cols: 4, rows: 4, tiles: [{ id: 'dup', x: 0, y: 0, w: 1, h: 1, label: 'Two', action: { k: 'none' } }] },
  ] }] });
  const mine = clone(b); page(mine, 'p2').tiles[0].label = 'Two mine';
  const theirs = clone(b); page(theirs, 'p1').tiles[0].label = 'One phone';
  const out = M.merge(b, mine, theirs, 'mine');
  assert.equal(page(out, 'p1').tiles[0].label, 'One phone');
  assert.equal(page(out, 'p2').tiles[0].label, 'Two mine');
}

console.log('deck-merge: ok');
