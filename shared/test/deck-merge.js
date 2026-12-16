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

    for (const x of [...Deck.all]) x.shutdown();
    console.log('deck-merge: save base ok');
  })().catch((e) => { console.error(e); process.exit(1); });
}
