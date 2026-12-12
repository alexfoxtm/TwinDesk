// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/layout-api.js and shared/layout.js setCells.
// Run with: node shared/test/layout-api.js
'use strict';

const assert = require('assert');
const L = require('../layout.js');
const LAPI = require('../layout-api.js');

const meId = 'me';
const a = 'aaa';
const b = 'bbb';
let layout = { rev: 1, by: meId, cells: { [meId]: { x: 0, y: 0 }, [a]: { x: 1, y: 0 } } };
const consent = {
  pairs: {},
  get(id, feature, dir) { return !!(this.pairs[id] && this.pairs[id][dir]); },
};
const layoutSync = {
  layout,
  view: () => L.view(layout, [meId, a]),
  setCells(map) {
    const r = L.setCells(this.view(), map, meId);
    if (!r.ok) return r;
    this.layout = layout = L.keepUnknown(r.layout, layout, [meId, a]);
    return { ok: true };
  },
};
const known = [meId, a];
let cursorLog = [];
const syncCursor = (id, on) => { cursorLog.push([id, on]); };

assert.deepStrictEqual(LAPI.cellsMapFromArray([{ id: a, x: 2, y: 0 }]), { [a]: { x: 2, y: 0 } });
assert.strictEqual(LAPI.cellsMapFromArray([{ id: a, x: 0, y: 0 }, { id: a, x: 1, y: 0 }]), null);

const before = LAPI.getLayoutResponse(layoutSync, consent);
assert.strictEqual(before.rev, 1);
assert.ok(before.cells.some((c) => c.id === a));

const bad = LAPI.postLayout({ cells: [{ id: 'unknown', x: 0, y: 0 }] }, { layoutSync, consent, syncCursor, knownIds: known, selfId: meId });
assert.strictEqual(bad.ok, false);
assert.strictEqual(bad.error, 'unknown device');

const badCell = LAPI.postLayout({ cells: [{ id: a, x: 1000, y: 0 }] }, { layoutSync, consent, syncCursor, knownIds: known, selfId: meId });
assert.strictEqual(badCell.ok, false);
assert.strictEqual(badCell.error, 'cell');

const ok = LAPI.postLayout({
  cells: [{ id: meId, x: 0, y: 0 }, { id: a, x: 1, y: 0 }],
  cursor: { [a]: false },
}, { layoutSync, consent, syncCursor, knownIds: known, selfId: meId });
assert.strictEqual(ok.ok, true);
assert.strictEqual(ok.body.rev, layoutSync.layout.rev);
assert.ok(ok.body.rev > before.rev, `rev ${ok.body.rev} vs before ${before.rev}`);
assert.deepStrictEqual(cursorLog, [[a, false]]);

// shared/mesh-layout-api.js: the cursor map goes through the selected device's syncAction and
// every other device's consent instance. The adapter receives consent as a getter.
const { createMeshLayoutApi } = require('../mesh-layout-api.js');
const sel = 'sel';
const other = 'oth';
let meshLayout = { rev: 1, by: meId, cells: { [meId]: { x: 0, y: 0 }, [sel]: { x: 1, y: 0 }, [other]: { x: 2, y: 0 } } };
const meshIds = Object.keys(meshLayout.cells);
const meshSync = {
  get layout() { return meshLayout; },
  view: () => L.view(meshLayout, meshIds),
  setCells(map) {
    const r = L.setCells(meshSync.view(), map, meId);
    if (r.ok) meshLayout = L.keepUnknown(r.layout, meshLayout, meshIds);
    return r;
  },
};
const meshSets = [];
let meshConsent = {
  get: () => false,
  set: (...args) => meshSets.push(args),
};
const meshActions = [];
const meshApi = (consentGetter) => createMeshLayoutApi({
  layoutSync: () => meshSync,
  consent: consentGetter,
  hub: { selectedId: sel },
  syncAction: (...args) => meshActions.push(args),
  selfId: meId,
  knownIds: () => meshIds,
});
const meshPost = (api, cursor) => api.post({ cells: api.get().cells, cursor });

let api = meshApi(() => meshConsent);
let r = meshPost(api, { [sel]: true });
assert.strictEqual(r.ok, true);
assert.deepStrictEqual(meshActions, [['cursor', 'out', true], ['cursor', 'in', true]]);
assert.deepStrictEqual(meshSets, []);
meshActions.length = 0;
r = meshPost(api, { [other]: true });
assert.strictEqual(r.ok, true);
assert.deepStrictEqual(meshSets, [[other, 'cursor', 'out', true], [other, 'cursor', 'in', true]]);
assert.deepStrictEqual(meshActions, []);
meshSets.length = 0;

// A consent getter with no instance neither throws nor falls back to the selected device.
api = meshApi(() => null);
r = meshPost(api, { [other]: false });
assert.strictEqual(r.ok, true);
assert.deepStrictEqual(meshSets, []);
assert.deepStrictEqual(meshActions, []);
r = meshPost(api, { [sel]: false });
assert.strictEqual(r.ok, true);
assert.deepStrictEqual(meshActions, [['cursor', 'out', false], ['cursor', 'in', false]]);
meshActions.length = 0;
api = meshApi(undefined);
assert.strictEqual(meshPost(api, { [other]: true }).ok, true);
assert.deepStrictEqual(meshSets, []);

// Existing validation still holds through the adapter: an unknown cell is refused and an
// unknown cursor id is skipped.
api = meshApi(() => meshConsent);
r = api.post({ cells: [{ id: 'unknown', x: 0, y: 0 }] });
assert.strictEqual(r.ok, false);
assert.strictEqual(r.status, 400);
assert.strictEqual(r.error, 'unknown device');
r = meshPost(api, { unknown: true });
assert.strictEqual(r.ok, true);
assert.deepStrictEqual(meshSets, []);
assert.deepStrictEqual(meshActions, []);

console.log('layout-api: ok');