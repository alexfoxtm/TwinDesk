// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/meshdebug.js: a dbg.req or dbg.res carries a socket only when the bus hands one over, and a
// carried socket must be the session's live outbound one (the same rule as shared/hub-route.js).
// A missing socket still runs the old body.
// Run: node shared/test/meshdebug-socket.test.js
'use strict';

const assert = require('assert');
const { MeshDebug } = require('../meshdebug.js');

const handlers = {};
const bus = { on: (type, fn) => { handlers[type] = fn; } };
const open = { readyState: 1 }; // WebSocket.OPEN
const other = { readyState: 1 }; // another socket of the same device (a replaced one)
let socket = open;
const session = { outbound: () => socket };
const sessions = new Map([['B', session]]);
const d = new MeshDebug({ bus, self: 'A', sessions });
let reqs = 0;
let ress = 0;
d._onReq = () => { reqs++; };
d._onRes = () => { ress++; };
d.start();

const req = { t: 'dbg.req', req: 'r1', from: 'B', to: 'A', hops: 0, op: 'status', args: {} };
const res = { t: 'dbg.res', req: 'r1', from: 'B', to: 'A', part: 0, more: false, data: {} };
const count = () => [reqs, ress];

// dbg.req: the live socket is handled, a missing ws is handled, a different carried ws is not, and a
// carried ws is not when outbound() is null.
handlers['dbg.req'](req, 'B', 'source', open);
assert.deepStrictEqual(count(), [1, 0], 'dbg.req on the live socket is handled');
handlers['dbg.req'](req, 'B', 'source');
assert.deepStrictEqual(count(), [2, 0], 'dbg.req with no ws is handled');
handlers['dbg.req'](req, 'B', 'source', other);
assert.deepStrictEqual(count(), [2, 0], 'dbg.req on a different carried ws is dropped');
socket = null;
handlers['dbg.req'](req, 'B', 'source', open);
assert.deepStrictEqual(count(), [2, 0], 'dbg.req is dropped when outbound() is null');
socket = open;

// dbg.res: the same four.
handlers['dbg.res'](res, 'B', 'source', open);
assert.deepStrictEqual(count(), [2, 1], 'dbg.res on the live socket is handled');
handlers['dbg.res'](res, 'B', 'source');
assert.deepStrictEqual(count(), [2, 2], 'dbg.res with no ws is handled');
handlers['dbg.res'](res, 'B', 'source', other);
assert.deepStrictEqual(count(), [2, 2], 'dbg.res on a different carried ws is dropped');
socket = null;
handlers['dbg.res'](res, 'B', 'source', open);
assert.deepStrictEqual(count(), [2, 2], 'dbg.res is dropped when outbound() is null');

console.log('meshdebug socket guard: all passed');
