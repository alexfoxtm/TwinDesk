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

// A tile's place and size are one value: a move here and a resize there never mix into a
// tile that lands on another one (which normalize() would drop).
{
  const b = M.normalize({ spaces: [{ id: 's', kind: 'tiles', pages: [{ id: 'p', cols: 4, rows: 4, tiles: [
    { id: 'a', x: 0, y: 0, w: 1, h: 1, label: 'A', action: { k: 'none' } },
    { id: 'c', x: 2, y: 0, w: 1, h: 1, label: 'C', action: { k: 'none' } },
  ] }] }] });
  const mine = clone(b); Object.assign(tile(mine, 'a'), { x: 1 });
  const theirs = clone(b); Object.assign(tile(theirs, 'a'), { w: 2 });
  const out = M.merge(b, mine, theirs, 'theirs');
  assert.deepEqual([tile(out, 'a').x, tile(out, 'a').y, tile(out, 'a').w, tile(out, 'a').h], [0, 0, 2, 1], 'the winner\'s whole place and size');
  assert.ok(tile(out, 'c'), 'the tile it would have landed on stays');
  const own = M.merge(b, mine, theirs, 'mine');
  assert.deepEqual([tile(own, 'a').x, tile(own, 'a').w], [1, 1], 'the other winner\'s whole place and size');
  assert.ok(tile(own, 'c'));
}

// A page's grid is one value too: columns from one side and rows from the other are never mixed.
{
  const b = M.normalize({ spaces: [{ id: 's', kind: 'tiles', pages: [{ id: 'p', cols: 7, rows: 4, tiles: [
    { id: 'a', x: 0, y: 0, w: 1, h: 1, label: 'A', action: { k: 'none' } },
  ] }] }] });
  const mine = clone(b); mine.spaces[0].pages[0].cols = 8;
  const theirs = clone(b); theirs.spaces[0].pages[0].rows = 3;
  const out = M.merge(b, mine, theirs, 'theirs');
  assert.deepEqual([out.spaces[0].pages[0].cols, out.spaces[0].pages[0].rows], [7, 3], 'the winner\'s whole grid');
  const own = M.merge(b, mine, theirs, 'mine');
  assert.deepEqual([own.spaces[0].pages[0].cols, own.spaces[0].pages[0].rows], [8, 4]);
}

// A tile the merge displaces (a move here, a resize there, the page full) is put back on its
// page, the losing resize undone: never dropped.
{
  const packed = () => {
    const skip = new Set(['2,1', '3,1', '2,2', '3,2', '1,1']);
    const tiles = [];
    for (let y = 0; y < 4; y++) for (let x = 0; x < 7; x++) if (!skip.has(`${x},${y}`)) tiles.push({ id: `c${x}${y}`, x, y, w: 1, h: 1, label: '', action: { k: 'none' } });
    tiles.push({ id: 'c', x: 1, y: 1, w: 1, h: 1, label: 'C', action: { k: 'none' } });
    tiles.push({ id: 'd', x: 2, y: 1, w: 1, h: 1, label: 'D', action: { k: 'none' } });
    return M.normalize({ spaces: [{ id: 's', kind: 'tiles', pages: [{ id: 'p', cols: 7, rows: 4, tiles }] }] });
  };
  const b = packed();
  const mine = clone(b); Object.assign(tile(mine, 'c'), { x: 3, y: 2 }); // onto a cell d's resize takes
  const theirs = clone(b); Object.assign(tile(theirs, 'd'), { w: 2, h: 2 });
  const out = M.merge(b, mine, theirs); // c is placed first, then d cannot be
  assert.ok(tile(out, 'd'), 'the displaced tile is kept');
  assert.deepEqual([tile(out, 'd').x, tile(out, 'd').y, tile(out, 'd').w, tile(out, 'd').h], [2, 1, 1, 1], 'the losing resize is undone');
  assert.deepEqual([tile(out, 'c').x, tile(out, 'c').y], [3, 2], 'the move stays');
  assert.equal(out.spaces[0].pages[0].tiles.length, b.spaces[0].pages[0].tiles.length, 'no tile is lost');
  assert.deepEqual(M.normalize(out), out, 'normalized');
}

// A page order changed by the side that is not preferred is not put back.
{
  const b = M.normalize({ spaces: [{ id: 's', kind: 'tiles', pages: [
    { id: 'p1', name: 'One', cols: 2, rows: 2 }, { id: 'p2', name: 'Two', cols: 2, rows: 2 },
  ] }] });
  const mine = clone(b); mine.spaces[0].pages.reverse();
  const theirs = clone(b); theirs.spaces[0].pages[0].name = 'One phone';
  const out = M.merge(b, mine, theirs, 'theirs');
  assert.deepEqual(out.spaces[0].pages.map((p) => p.id), ['p2', 'p1'], 'the reorder stands');
  assert.equal(page(out, 'p1').name, 'One phone');
}

// A tile moved to another page is matched by id across the whole layout: a relabel made where
// it was lands on it, and a move onto a page since deleted keeps the tile.
{
  const b = M.normalize({ spaces: [{ id: 's', kind: 'tiles', pages: [
    { id: 'p1', name: 'One', cols: 4, rows: 4, tiles: [{ id: 't', x: 0, y: 0, w: 1, h: 1, label: 'T', action: { k: 'none' } }] },
    { id: 'p2', name: 'Two', cols: 4, rows: 4, tiles: [] },
  ] }] });
  const mine = clone(b);
  const moved = mine.spaces[0].pages[0].tiles.pop();
  moved.label = 'Mine';
  mine.spaces[0].pages[1].tiles.push(moved);
  const theirs = clone(b); page(theirs, 'p1').tiles[0].label = 'Phone';
  const out = M.merge(b, mine, theirs, 'theirs');
  assert.equal(page(out, 'p2').tiles.length, 1, 'one tile, on the page it moved to');
  assert.equal(page(out, 'p2').tiles[0].label, 'Phone', 'the relabel made on the page it left is kept');
  const cut = clone(b); cut.spaces[0].pages = cut.spaces[0].pages.filter((p) => p.id !== 'p2');
  const out2 = M.merge(b, mine, cut, 'theirs');
  assert.ok(M.find(out2, 't'), 'a move onto a page since deleted keeps the tile');
  assert.equal(M.where(out2, 't').page.id, 'p1', 'back where it was');
}

// A tile both sides move onto different pages is kept once: a lookup that stops at the first
// page holding an id leaves the other copy behind (and adds the winner's again).
{
  const b = M.normalize({ spaces: [{ id: 's', kind: 'tiles', pages: [
    { id: 'p1', name: 'One', cols: 4, rows: 4, tiles: [{ id: 't', x: 0, y: 0, w: 1, h: 1, label: 'T', action: { k: 'none' } }] },
    { id: 'p2', name: 'Two', cols: 4, rows: 4, tiles: [] },
    { id: 'p3', name: 'Three', cols: 4, rows: 4, tiles: [] },
  ] }] });
  const moveTo = (l, id) => { page(l, 'p1').tiles.pop(); page(l, id).tiles.push({ id: 't', x: 0, y: 0, w: 1, h: 1, label: 'T', action: { k: 'none' } }); };
  const mine = clone(b); moveTo(mine, 'p2');
  const theirs = clone(b); moveTo(theirs, 'p3');
  const copies = (l) => l.spaces.flatMap((s) => s.pages.flatMap((p) => p.tiles.filter((t) => t.id === 't').map(() => p.id)));
  for (const prefer of ['mine', 'theirs']) {
    const out = M.merge(b, mine, theirs, prefer);
    assert.deepEqual(copies(out), [prefer === 'mine' ? 'p2' : 'p3'], `one copy, on the winner's page (${prefer})`);
  }
}

// A tile deleted on one side stays deleted even when the other side moves it to another page.
// Page by page the move is an add on the new page, so the delete would be undone there.
{
  const b = M.normalize({ spaces: [{ id: 's', kind: 'tiles', pages: [
    { id: 'p1', name: 'One', cols: 4, rows: 4, tiles: [{ id: 't', x: 0, y: 0, w: 1, h: 1, label: 'T', action: { k: 'none' } }] },
    { id: 'p2', name: 'Two', cols: 4, rows: 4, tiles: [] },
  ] }] });
  const gone = clone(b); page(gone, 'p1').tiles = [];
  const moved = clone(b); page(moved, 'p2').tiles.push(page(moved, 'p1').tiles.pop());
  const copies = (l) => l.spaces.flatMap((s) => s.pages.flatMap((p) => p.tiles.filter((t) => t.id === 't')));
  for (const prefer of ['mine', 'theirs']) {
    for (const [del, mv] of [[gone, moved], [moved, gone]]) {
      const out = M.merge(b, del, mv, prefer);
      assert.equal(tile(out, 't'), undefined, `a delete is not undone by a move (${prefer})`);
      assert.equal(copies(out).length, 0, `no copy of the deleted tile (${prefer})`);
    }
  }
}

// A tile whose target page is full, with the space at its page cap, is still kept: a spare page
// pushed past the cap is cut by the final normalize(). With fewer pages it is kept too.
{
  const b = (n) => {
    const pages = [
      { id: 'p1', name: 'One', cols: 8, rows: 8, tiles: [{ id: 't', x: 0, y: 0, w: 1, h: 1, label: 'T', action: { k: 'none' } }] },
      { id: 'p2', name: 'Two', cols: 8, rows: 8, tiles: [] },
    ];
    for (let i = 3; i <= n; i++) pages.push({ id: `p${i}`, name: `P${i}`, cols: 8, rows: 8, tiles: [] });
    return M.normalize({ spaces: [{ id: 's', kind: 'tiles', pages }] });
  };
  const copies = (l) => l.spaces.flatMap((s) => s.pages.flatMap((p) => p.tiles.filter((t) => t.id === 't').map(() => p.id)));
  for (const n of [3, 19]) {
    const base = b(n);
    const mine = clone(base); page(mine, 'p2').tiles.push(page(mine, 'p1').tiles.pop());
    const theirs = clone(base);
    for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) page(theirs, 'p2').tiles.push({ id: `f${x}${y}`, x, y, w: 1, h: 1, label: '', action: { k: 'none' } });
    const out = M.merge(base, mine, theirs, 'theirs');
    assert.ok(tile(out, 't'), `the tile is kept with ${n} pages`);
    assert.equal(copies(out).length, 1, `one copy with ${n} pages`);
    assert.deepEqual(M.normalize(out), out, `normalized with ${n} pages`);
  }
}

console.log('deck-merge: model ok');

// ---- the shared wire fixture, and the computer's phone save ----
// The same JSON is read by the Android and iOS fixtures, so the wire format cannot drift.
{
  const fs = require('fs');
  const path = require('path');
  const { EventEmitter } = require('events');
  const P = require('../protocol.js');
  const { Deck, startDeck } = require('../deck.js');
  const T = P.T;
  const fixture = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'deck-save.json'), 'utf8'));

  assert.deepStrictEqual(M.merge(fixture.base, fixture.current, fixture.edited, 'theirs'), fixture.merged.theirs, 'the fixture\'s phone-side merge');
  assert.deepStrictEqual(M.merge(fixture.base, fixture.current, fixture.edited, 'mine'), fixture.merged.mine, 'the fixture\'s Mac-side merge');

  class FakeServer extends EventEmitter {
    constructor() { super(); this.sent = []; this.current = null; }
    sendToClient(m) { this.sent.push(m); }
    last(t) { return [...this.sent].reverse().find((m) => m.t === t); }
  }

  (async () => {
    const server = new FakeServer();
    const settings = { deck: fixture.base };
    startDeck({
      platform: 'mac', helper: { send() {}, request: async () => ({}) }, server,
      settings: () => settings, saveSettings() {}, readClipboard: () => '', onChange() {},
      sys: { caps: () => ({ windows: true }) },
    });
    server.current = { os: 'android', name: 'Pixel' };
    server.emit('client', server.current);
    server.emit(`t:${T.DECK_HELLO}`, {});
    const pushed = server.last(T.DECK_LAYOUT);
    assert.equal(typeof pushed.rev, 'string');
    assert.ok(pushed.rev.length > 0, 'a layout carries its revision');

    // The Mac edits, then the phone saves a layout made from the copy before that edit.
    // WITH the base revision both edits are kept (this is the case that failed before).
    const d = [...Deck.all][0];
    d.setLayout(fixture.current);
    const afterMac = server.last(T.DECK_LAYOUT);
    assert.notEqual(afterMac.rev, pushed.rev, 'the Mac edit is a new revision');
    server.emit(`t:${T.DECK_SAVE}`, { layout: fixture.edited, base: pushed.rev });
    assert.deepStrictEqual(settings.deck, fixture.merged.theirs, 'both edits are kept');
    assert.equal(M.find(settings.deck, 'a').label, 'A phone', 'the phone\'s later edit of the same field wins');
    assert.equal(M.find(settings.deck, 'e').label, 'E', 'the Mac\'s added tile stays');
    assert.equal(M.find(settings.deck, 'f').label, 'F', 'the phone\'s added tile stays');
    assert.equal(M.find(settings.deck, 'd'), null, 'a tile the Mac deleted stays deleted');
    assert.equal(M.find(settings.deck, 'g'), null, 'a tile the phone deleted stays deleted');

    // A save with no base works as before: the phone's whole layout is the result.
    d.setLayout(fixture.current);
    server.emit(`t:${T.DECK_SAVE}`, { layout: fixture.edited });
    assert.deepStrictEqual(settings.deck, M.fromDevice(fixture.current, fixture.edited), 'an older phone\'s save is taken whole');

    // A base the computer no longer knows falls back the same way.
    d.setLayout(fixture.current);
    server.emit(`t:${T.DECK_SAVE}`, { layout: fixture.edited, base: 'r999999' });
    assert.deepStrictEqual(settings.deck, M.fromDevice(fixture.current, fixture.edited), 'an unknown base falls back');

    // Only a bounded history is kept: after enough edits the first revision is gone.
    for (let i = 0; i < 20; i++) {
      const v = JSON.parse(JSON.stringify(fixture.current));
      M.find(v, 'a').label = `Mac ${i}`;
      d.setLayout(v);
    }
    const before = settings.deck;
    server.emit(`t:${T.DECK_SAVE}`, { layout: fixture.edited, base: pushed.rev });
    assert.deepStrictEqual(settings.deck, M.fromDevice(before, fixture.edited), 'a revision older than the history falls back');

    // A phone that changes and undoes (or adds and deletes) before the computer's answer: the
    // second save carries the same base, and the undo must end where the phone shows.
    const fresh = (deck) => {
      const server = new FakeServer();
      const settings = { deck };
      const api = startDeck({
        platform: 'mac', helper: { send() {}, request: async () => ({}) }, server,
        settings: () => settings, saveSettings() {}, readClipboard: () => '', onChange() {},
        sys: { caps: () => ({ windows: true }) },
      });
      server.current = { os: 'android', name: 'Pixel' };
      server.emit('client', server.current);
      server.emit(`t:${T.DECK_HELLO}`, {});
      return { server, settings, d: api.unit(), pushed: server.last(T.DECK_LAYOUT) };
    };
    {
      const { server, settings, pushed } = fresh(fixture.base);
      const changed = JSON.parse(JSON.stringify(pushed.layout));
      M.find(changed, 'a').label = 'Changed';
      server.emit(`t:${T.DECK_SAVE}`, { layout: changed, base: pushed.rev });
      assert.equal(M.find(settings.deck, 'a').label, 'Changed', 'the change is taken');
      server.emit(`t:${T.DECK_SAVE}`, { layout: pushed.layout, base: pushed.rev });
      assert.equal(M.find(settings.deck, 'a').label, 'A', 'the undo ends undone');
    }
    {
      const { server, settings, d, pushed } = fresh(fixture.base);
      const changed = JSON.parse(JSON.stringify(pushed.layout));
      M.find(changed, 'a').label = 'Changed';
      server.emit(`t:${T.DECK_SAVE}`, { layout: changed, base: pushed.rev });
      const mac = JSON.parse(JSON.stringify(settings.deck));
      M.find(mac, 'b').x = 3;
      d.setLayout(mac); // a computer edit in between
      server.emit(`t:${T.DECK_SAVE}`, { layout: pushed.layout, base: pushed.rev });
      assert.equal(M.find(settings.deck, 'a').label, 'A', 'the undo ends undone');
      assert.equal(M.find(settings.deck, 'b').x, 3, 'the computer edit survives');
    }
    {
      const { server, settings, pushed } = fresh(fixture.base);
      const added = JSON.parse(JSON.stringify(pushed.layout));
      added.spaces[0].pages[0].tiles.push({ id: 'z', x: 3, y: 2, w: 1, h: 1, label: 'Z', action: { k: 'none' } });
      server.emit(`t:${T.DECK_SAVE}`, { layout: added, base: pushed.rev });
      assert.ok(M.find(settings.deck, 'z'), 'the added tile is taken');
      server.emit(`t:${T.DECK_SAVE}`, { layout: pushed.layout, base: pushed.rev });
      assert.equal(M.find(settings.deck, 'z'), null, 'the add then delete ends deleted');
    }

    // A phone's echo of an Open tile (a device gets no path: {k: open, set: true}) is not an
    // edit: the Mac's change of that tile's action is not wiped.
    {
      const withPath = M.normalize({ spaces: [{ id: 's', kind: 'tiles', pages: [{ id: 'p', cols: 4, rows: 4, tiles: [
        { id: 'o', x: 0, y: 0, w: 1, h: 1, label: 'Open', action: { k: 'open', path: '/tmp/x' } },
        { id: 'b', x: 1, y: 0, w: 1, h: 1, label: 'B', action: { k: 'volume', what: 'up' } },
      ] }] }] });
      const { server, settings, d, pushed } = fresh(withPath);
      const mac = JSON.parse(JSON.stringify(settings.deck));
      M.find(mac, 'o').action = { k: 'media', what: 'next' };
      d.setLayout(mac);
      server.emit(`t:${T.DECK_SAVE}`, { layout: pushed.layout, base: pushed.rev });
      assert.equal(M.find(settings.deck, 'o').action.k, 'media', 'the Mac\'s action change stays');
      assert.equal(M.find(settings.deck, 'o').action.what, 'next');
    }

    for (const x of [...Deck.all]) x.shutdown();
    console.log('deck-merge: save base ok');
  })().catch((e) => { console.error(e); process.exit(1); });
}
