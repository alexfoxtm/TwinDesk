// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Pins shared/receive-history.js: retire, withdrawPaste, and refuses.
// Every call reads the function from the module object, so a replaced export is visible here.
// Run with: node shared/test/receive-history.js
'use strict';

const assert = require('assert');
const rh = require('../receive-history.js');

// 1. retire 'send' on an empty Map stores the marker true.
{
  const h = new Map();
  rh.retire(h, 'b1', 'send', new Set());
  assert.strictEqual(h.get('b1'), true);
}

// 2. Any kind other than 'paste' and 'rezume' stores the marker true.
{
  const h = new Map();
  rh.retire(h, 'b1', 'copy', new Set(['a']));
  assert.strictEqual(h.get('b1'), true);
}

// 3. A true marker stays true; a later paste Set is not stored.
{
  const h = new Map();
  rh.retire(h, 'b1', 'send', new Set());
  rh.retire(h, 'b1', 'paste', new Set(['a']));
  assert.strictEqual(h.get('b1'), true);
}

// 4. retire 'paste' on a missing key stores a record holding the same Set.
{
  const h = new Map();
  const seen = new Set(['a']);
  rh.retire(h, 'b1', 'paste', seen);
  const rec = h.get('b1');
  assert.deepStrictEqual(rec, { kind: 'paste', ids: new Set(['a']) });
  assert.strictEqual(rec.kind, 'paste');
  assert.strictEqual(rec.ids, seen);
}

// 5. retire 'rezume' on a missing key stores a record holding the same Set.
{
  const h = new Map();
  const seen = new Set(['a']);
  rh.retire(h, 'b1', 'rezume', seen);
  const rec = h.get('b1');
  assert.deepStrictEqual(rec, { kind: 'rezume', ids: new Set(['a']) });
  assert.strictEqual(rec.kind, 'rezume');
  assert.strictEqual(rec.ids, seen);
}

// 6. A second paste retire with several IDs adds every one of them to the first Set in place.
{
  const h = new Map();
  const first = new Set(['a']);
  rh.retire(h, 'b1', 'paste', first);
  const rec = h.get('b1');
  const second = new Set(['b', 'c']);
  rh.retire(h, 'b1', 'paste', second);
  assert.strictEqual(h.get('b1'), rec);
  assert.strictEqual(rec.ids, first);
  assert.notStrictEqual(rec.ids, second);
  assert.deepStrictEqual(rec.ids, new Set(['a', 'b', 'c']));
  assert.strictEqual(rec.ids.has('a'), true);
  assert.strictEqual(rec.ids.has('b'), true);
  assert.strictEqual(rec.ids.has('c'), true);
  assert.deepStrictEqual(rec, { kind: 'paste', ids: new Set(['a', 'b', 'c']) });
  assert.strictEqual(rh.refuses(rec, null, 'c'), true);
}

// 7. The same add-every-ID-on-second-call rule for 'rezume'.
{
  const h = new Map();
  const first = new Set(['a']);
  rh.retire(h, 'b1', 'rezume', first);
  const rec = h.get('b1');
  const second = new Set(['b', 'c']);
  rh.retire(h, 'b1', 'rezume', second);
  assert.strictEqual(h.get('b1'), rec);
  assert.strictEqual(rec.ids, first);
  assert.notStrictEqual(rec.ids, second);
  assert.deepStrictEqual(rec.ids, new Set(['a', 'b', 'c']));
  assert.strictEqual(rec.ids.has('c'), true);
  assert.deepStrictEqual(rec, { kind: 'rezume', ids: new Set(['a', 'b', 'c']) });
  assert.strictEqual(rh.refuses(rec, null, 'c'), true);
}

// 8. withdrawPaste with no active value.
{
  const h = new Map([['b1', { kind: 'paste', ids: new Set(['a']) }]]);
  assert.strictEqual(rh.withdrawPaste(h, 'b1', null), true);
  assert.strictEqual(h.get('b1'), true);
}
{
  const rec = { kind: 'rezume', ids: new Set(['a']) };
  const h = new Map([['b1', rec]]);
  assert.strictEqual(rh.withdrawPaste(h, 'b1', null), false);
  assert.strictEqual(h.get('b1'), rec);
  assert.deepStrictEqual(h.get('b1'), { kind: 'rezume', ids: new Set(['a']) });
}
{
  const h = new Map([['b1', true]]);
  assert.strictEqual(rh.withdrawPaste(h, 'b1', null), false);
  assert.strictEqual(h.get('b1'), true);
}
{
  const h = new Map();
  assert.strictEqual(rh.withdrawPaste(h, 'b1', null), false);
  assert.strictEqual(h.has('b1'), false);
}

// 9. An active rezume does not withdraw a paste record.
{
  const rec = { kind: 'paste', ids: new Set(['a']) };
  const h = new Map([['b1', rec]]);
  const active = { kind: 'rezume' };
  assert.strictEqual(rh.withdrawPaste(h, 'b1', active), false);
  assert.strictEqual(h.get('b1'), rec);
  assert.deepStrictEqual(h.get('b1'), { kind: 'paste', ids: new Set(['a']) });
  assert.deepStrictEqual(active, { kind: 'rezume' });
}

// 10. An active paste withdraws the record and fences its old IDs on the transfer.
{
  const ids = new Set(['a']);
  const h = new Map([['b1', { kind: 'paste', ids }]]);
  const active = { kind: 'paste' };
  assert.strictEqual(rh.withdrawPaste(h, 'b1', active), true);
  assert.strictEqual(h.get('b1'), true);
  assert.strictEqual(active.priorIds, ids);
  assert.deepStrictEqual(active.priorIds, new Set(['a']));
}

// 11. An active paste with no history entry sets the marker and no priorIds.
{
  const h = new Map();
  const active = { kind: 'paste' };
  assert.strictEqual(rh.withdrawPaste(h, 'b1', active), true);
  assert.strictEqual(h.get('b1'), true);
  assert.strictEqual('priorIds' in active, false);
  assert.deepStrictEqual(active, { kind: 'paste' });
}

// 12. A retired Send marker refuses any id when no batch is active.
assert.strictEqual(rh.refuses(true, null, 'a'), true);

// 13. The same with undefined for active.
assert.strictEqual(rh.refuses(true, undefined, 'a'), true);

// 14. No marker and no id set: the missing set's has result is undefined.
assert.strictEqual(rh.refuses(undefined, null, 'a'), undefined);

// 15. A paste record refuses its own ids only.
{
  const rec = { kind: 'paste', ids: new Set(['a']) };
  assert.strictEqual(rh.refuses(rec, null, 'a'), true);
  assert.strictEqual(rh.refuses(rec, null, 'b'), false);
}

// 16. An active batch suppresses the true-marker rule; a boolean has no ids.
assert.strictEqual(rh.refuses(true, { kind: 'paste' }, 'a'), undefined);

// 17. priorIds wins over old.ids, even when empty.
{
  const old = { kind: 'paste', ids: new Set(['x']) };
  const active = { kind: 'paste', priorIds: new Set(['y']) };
  assert.strictEqual(rh.refuses(old, active, 'y'), true);
  assert.strictEqual(rh.refuses(old, active, 'x'), false);
  const emptyActive = { kind: 'paste', priorIds: new Set() };
  assert.strictEqual(rh.refuses(old, emptyActive, 'x'), false);
}

// 18. An active transfer with no priorIds property still refuses ids on old.ids.
{
  const old = { kind: 'paste', ids: new Set(['a']) };
  const active = { kind: 'paste' };
  assert.strictEqual('priorIds' in active, false);
  assert.strictEqual(rh.refuses(old, active, 'a'), true);
  assert.strictEqual(rh.refuses(old, active, 'b'), false);
}

// 19. withdrawPaste writes only its own key; another batch's marker stays.
{
  const h = new Map([
    ['withdrawn', { kind: 'paste', ids: new Set(['a']) }],
    ['unrelated', true],
  ]);
  assert.strictEqual(rh.withdrawPaste(h, 'withdrawn', null), true);
  assert.strictEqual(h.get('withdrawn'), true);
  assert.strictEqual(h.get('unrelated'), true);
  assert.strictEqual(h.size, 2);
  assert.strictEqual(h.has('withdrawn'), true);
  assert.strictEqual(h.has('unrelated'), true);
}

// 20. retire writes only its own key; another batch's marker stays.
{
  const h = new Map([['unrelated', true]]);
  rh.retire(h, 'b1', 'send', new Set());
  assert.strictEqual(h.get('unrelated'), true);
  assert.strictEqual(h.get('b1'), true);
  assert.strictEqual(h.size, 2);
}

console.log('receive-history: ok');
