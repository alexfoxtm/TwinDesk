// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/mesh-movewin.js: a device's "I take windows" answer (papp.policy) is kept per device,
// forgotten when it closes, and handed to setAccepts when a move selects it.
// Run: node shared/test/mesh-movewin.js
'use strict';

const assert = require('assert');
const { meshMoves } = require('../mesh-movewin.js');

const T = { PAPP_POLICY: 'papp.policy' };

// A fake hub: the listeners the module registers, the selected id, and a select() we control.
const policy = [];
const closed = [];
const selected = [];
let selectResult = true;
const hub = {
  selectedId: null,
  bus: {
    on(type, fn) { if (type === T.PAPP_POLICY) policy.push(fn); },
    onPeer(event, fn) { if (event === 'closed') closed.push(fn); },
  },
  select(id) {
    selected.push(id);
    if (selectResult) hub.selectedId = id;
    return selectResult;
  },
};

const mm = meshMoves(hub, T);
const say = (m, from) => policy.forEach((fn) => fn(m, from));
const sayClosed = (id) => closed.forEach((fn) => fn(id));
const acceptsCalls = [];
const setAccepts = (v) => acceptsCalls.push(v);

// A policy is remembered per from-id; accept false is remembered too; an unknown id is false.
say({ accept: true }, 'A');
assert.strictEqual(mm.accepts('A'), true, 'A said it takes windows');
say({ accept: false }, 'B');
assert.strictEqual(mm.accepts('B'), false, 'B said it does not');
say({ accept: 1 }, 'Z');
assert.strictEqual(mm.accepts('Z'), false, 'only a boolean true is an acceptance');
assert.strictEqual(mm.accepts('missing'), false, 'never said anything');

// A closed peer is forgotten: not remembered as a false answer.
sayClosed('A');
assert.strictEqual(mm.accepts('A'), false, 'A closed');
hub.selectedId = 'A';
assert.strictEqual(mm.ready(null, setAccepts), true);
assert.deepStrictEqual(acceptsCalls, [], 'A is gone, not remembered as false');

// ready(null) uses the selected id; with none it fails without calling setAccepts.
hub.selectedId = null;
assert.strictEqual(mm.ready(null, setAccepts), false, 'nothing selected');
assert.deepStrictEqual(acceptsCalls, [], 'nothing to hand over');

// ready(otherId) selects it; a refused select fails without calling setAccepts.
hub.selectedId = 'S';
selectResult = false;
assert.strictEqual(mm.ready('O', setAccepts), false, 'O is not connected');
assert.deepStrictEqual(selected, ['O'], 'ready asked to select O');
assert.strictEqual(hub.selectedId, 'S', 'a refused select changes nothing');
assert.deepStrictEqual(acceptsCalls, [], 'still nothing to hand over');

// The selected id with a remembered policy: setAccepts gets exactly that boolean, ready is true.
selectResult = true;
hub.selectedId = 'B';
assert.strictEqual(mm.ready(null, setAccepts), true);
assert.deepStrictEqual(acceptsCalls, [false], 'B said no, and that is handed over');
say({ accept: true }, 'P');
hub.selectedId = 'P';
assert.strictEqual(mm.ready(null, setAccepts), true);
assert.deepStrictEqual(acceptsCalls, [false, true], 'P said yes, and that is handed over');

// A selected, connected id that never said anything: ready is true, setAccepts is not called.
hub.selectedId = 'N';
assert.strictEqual(mm.ready(null, setAccepts), true);
assert.deepStrictEqual(acceptsCalls, [false, true], 'no policy for N, nothing new handed over');

// ready(to) on another device that select() accepts: the select comes first, then that device's
// answer. A successful cross-device select that still returns false, or setAccepts before the
// select, must fail here (the facade wipes its answer on every selection change).
const handedOver = [];
say({ accept: true }, 'T');
hub.selectedId = 'S';
selectResult = true;
const selectsBeforeT = selected.length;
assert.strictEqual(mm.ready('T', (v) => handedOver.push({ v, selectedId: hub.selectedId, selects: selected.length })), true, 'T is reachable');
assert.strictEqual(selected.length, selectsBeforeT + 1, 'ready asked to select T once');
assert.strictEqual(selected[selected.length - 1], 'T', 'the move selected T');
assert.strictEqual(hub.selectedId, 'T', 'the selection is T');
assert.deepStrictEqual(handedOver, [{ v: true, selectedId: 'T', selects: selectsBeforeT + 1 }], 'T said yes, handed over after the select');

// ready(to) where to is already selected: no select, just its answer.
say({ accept: true }, 'Q');
hub.selectedId = 'Q';
const selectsBeforeQ = selected.length;
const qCalls = [];
assert.strictEqual(mm.ready('Q', (v) => qCalls.push(v)), true);
assert.strictEqual(selected.length, selectsBeforeQ, 'an already selected id is not selected again');
assert.deepStrictEqual(qCalls, [true], 'Q said yes, handed over');

console.log('mesh-movewin: ok');
