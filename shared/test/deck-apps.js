// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Galaxy viewer's Apps row on the Mac (shared/deck-apps.js), with fakes only: the wire shapes,
// the bounded projection from a Deck catalog, and one-shot activation. Run: node shared/test/deck-apps.js
'use strict';

const assert = require('assert');
const D = require('../deck-apps.js');
const P = require('../protocol.js');

const T = P.T;
const U = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
const req = (o = {}) => ({ t: T.SCREEN_APPS, request: U(1), session: 5, viewGen: 7, ...o });

// ---- the wire: exactly the agreed fields, strict types ----
assert.deepStrictEqual(D.parseApps(req()), { request: U(1), session: 5, viewGen: 7 });
assert.strictEqual(D.parseApps(req({ request: 'ABCDEF00-0000-4000-8000-000000000001' })), null, 'canonical lowercase only');
assert.strictEqual(D.parseApps(req({ session: 0 })), null, 'session is positive');
assert.strictEqual(D.parseApps(req({ session: 1.5 })), null);
assert.strictEqual(D.parseApps(req({ viewGen: -1 })), null);
assert.strictEqual(D.parseApps(req({ viewGen: 0x100000000 })), null);
assert.strictEqual(D.parseApps({ ...req(), extra: 1 }), null, 'only the four fields');
assert.strictEqual(D.parseApps({ t: T.SCREEN_APPS, request: U(1), session: 5 }), null);
assert.strictEqual(D.parseApps({ t: T.SCREEN_APPS, request: U(1), session: 5, viewGen: '7' }), null);
assert.deepStrictEqual(D.parseActivate({ t: T.SCREEN_APP_ACTIVATE, request: U(1), session: 5, viewGen: 7, snapshot: U(2), handle: U(3) }),
  { request: U(1), session: 5, viewGen: 7, snapshot: U(2), handle: U(3) });
assert.strictEqual(D.parseActivate({ t: T.SCREEN_APP_ACTIVATE, request: U(1), session: 5, viewGen: 7, snapshot: U(2) }), null);
assert.strictEqual(D.parseActivate({ t: T.SCREEN_APP_ACTIVATE, request: U(1), session: 5, viewGen: 7, snapshot: U(2), handle: U(3), bundle: 'x' }), null, 'no client app id');
assert.deepStrictEqual(D.echo({ request: U(1), session: 5, viewGen: 7, snapshot: U(2) }), { request: U(1), session: 5, viewGen: 7 });
assert.deepStrictEqual(D.refusal(T.SCREEN_APPS_RESULT, req()), { t: T.SCREEN_APPS_RESULT, request: U(1), session: 5, viewGen: 7, ok: false });

// ---- PNG: bounded before anything decodes it ----
assert.deepStrictEqual(D.png(PNG), { bytes: Buffer.from(PNG.split(',')[1], 'base64').length, width: 1, height: 1 });
assert.strictEqual(D.png('data:image/jpeg;base64,AAAA'), null);
assert.strictEqual(D.png('data:image/png;base64,AAAA'), null);
assert.strictEqual(D.png(PNG, 10), null, 'over the size');
const bigSide = Buffer.from(PNG.split(',')[1], 'base64');
bigSide.writeUInt32BE(400, 16);
assert.strictEqual(D.png('data:image/png;base64,' + bigSide.toString('base64')), null, 'over 128 a side');
assert.strictEqual(D.plainName('  Safari\u0000  '), 'Safari');
assert.strictEqual(D.plainName(''), '');

// ---- the projection: real bundle ids, picker names and icons, front first ----
const apps = [
  { id: 'com.apple.Safari', name: 'Safari', icon: PNG },
  { id: 'com.apple.Notes', name: 'Notes', icon: PNG },
  { id: 'com.apple.TextEdit', name: 'TextEdit', icon: PNG },
  { id: 'com.apple.calculator', name: 'Calculator', icon: PNG },
  { id: 'com.example.Editor', name: 'Editor', icon: PNG },
  { id: 'com.example.Dormant', name: 'Dormant', icon: PNG },
];
const windows = [
  { wid: 10, bundle: 'com.apple.Notes', app: 'Notes', title: 'a note' },
  { wid: 11, bundle: 'com.example.Editor', app: 'Editor', title: 'doc' },
  { wid: 12, bundle: 'com.example.Editor', app: 'Editor', title: 'doc 2' },
  { wid: 13, bundle: 'com.example.NotInPicker', app: 'Mystery', title: 'x' },
  { wid: 14, bundle: '', app: 'Fallback', title: 'no bundle' },
];
const rows = D.project({ windows, minimized: [{ wid: 20, bundle: 'com.apple.Safari' }], front: 11, apps, sets: [{ items: [{ key: 'com.example.Dormant', name: 'edited label' }] }] });
assert.deepStrictEqual(rows.map((r) => r.key), ['com.example.Editor', 'com.apple.Notes', 'com.apple.Safari', 'com.example.Dormant', 'com.apple.TextEdit', 'com.apple.calculator']);
assert.strictEqual(rows[0].front, true, 'the front window first');
assert.strictEqual(rows[0].name, 'Editor', 'the picker name');
assert.strictEqual(rows[2].running, true, 'minimized still running');
assert.strictEqual(rows[3].running, false, 'a saved-set app is dormant');
assert.strictEqual(rows[3].name, 'Dormant', 'the picker name, never the tile label');
assert.ok(!rows.some((r) => r.key === 'com.example.NotInPicker'), 'not in the picker: never offered');
assert.ok(!rows.some((r) => r.name === 'Fallback'), 'no bundle: never offered');
assert.ok(rows.every((r) => !r.front || r.running), 'front implies running');
assert.ok(rows.length <= 12);
// A dozen running apps leave room for the saved-set one.
const many = Array.from({ length: 20 }, (_, i) => ({ id: `com.x.a${i}`, name: `A${i}`, icon: '' }));
const capped = D.project({ windows: many.map((a, i) => ({ wid: i + 1, bundle: a.id })), front: 1, apps: [...many, ...apps], sets: [{ items: [{ key: 'com.example.Dormant' }] }] });
assert.strictEqual(capped.length, 12);
assert.ok(capped.some((r) => r.key === 'com.example.Dormant'), 'space reserved for the saved set');
// The byte budget drops icons, never names.
const huge = 'data:image/png;base64,' + Buffer.concat([Buffer.from(PNG.split(',')[1], 'base64'), Buffer.alloc(32000)]).toString('base64');
const dropped = D.project({ windows: [{ wid: 1, bundle: 'com.example.Editor' }], front: 1, apps: [{ id: 'com.example.Editor', name: 'Editor', icon: huge }] });
assert.strictEqual(dropped[0].name, 'Editor');
assert.strictEqual(dropped[0].icon, '', 'a bad icon becomes none, the name stays');

// ---- the exchange: one listing, one snapshot, one activation ----
async function main() {
  let now = 1000;
  const calls = [];
  const served = [];
  const x = new D.DeckApps({ activate: async (key) => { calls.push(key); return true; }, now: () => now });
  const session = 5, viewGen = 7;
  let catalog = { windows: [{ wid: 1, bundle: 'com.example.Editor' }, { wid: 2, bundle: 'com.apple.Notes' }], minimized: [], front: 1, apps: [apps[4], apps[1]], sets: [] };
  const ctx = (over = {}) => {
    const out = { sent: [], still: () => true, session: () => session, viewGen: () => viewGen,
      catalog: async () => catalog, fresh: async () => catalog, inPicker: async (k) => catalog.apps.some((a) => a.id === k), send: (m) => out.sent.push(m), ...over };
    return out;
  };
  // A good listing.
  let c = ctx();
  await x.list(req(), c);
  assert.strictEqual(c.sent.length, 1);
  const answer = c.sent[0];
  assert.strictEqual(answer.t, T.SCREEN_APPS_RESULT);
  assert.strictEqual(answer.ok, true);
  assert.deepStrictEqual({ request: answer.request, session: answer.session, viewGen: answer.viewGen }, { request: U(1), session, viewGen });
  assert.ok(answer.apps.length === 2 && answer.apps.every((a) => D.isUuid(a.handle)));
  assert.strictEqual(new Set(answer.apps.map((a) => a.handle)).size, 2, 'distinct handles');
  // Wrong session or generation: nothing.
  for (const bad of [req({ session: 6 }), req({ viewGen: 8 })]) { const d = ctx(); await x.list(bad, d); assert.strictEqual(d.sent.length, 0); }
  // A second listing while one is pending is not piled up.
  let release;
  const slow = ctx({ catalog: () => new Promise((r) => { release = () => r(catalog); }) });
  const first = x.list(req({ request: U(9) }), slow);
  const second = ctx();
  await x.list(req({ request: U(10) }), second);
  assert.strictEqual(second.sent.length, 0, 'one at a time');
  release(); await first;
  assert.strictEqual(slow.sent.length, 1);
  // Activation of a row in the latest snapshot, once.
  const act = { t: T.SCREEN_APP_ACTIVATE, request: U(2), session, viewGen, snapshot: slow.sent[0].snapshot, handle: slow.sent[0].apps[0].handle };
  const a1 = ctx();
  await x.activateRow(act, a1);
  assert.deepStrictEqual(calls, ['com.example.Editor']);
  assert.deepStrictEqual(a1.sent, [{ t: T.SCREEN_APP_ACTIVATE_RESULT, request: U(2), session, viewGen, ok: true }]);
  // Replay: consumed, nothing.
  const a2 = ctx();
  await x.activateRow(act, a2);
  assert.deepStrictEqual(calls, ['com.example.Editor'], 'never twice');
  assert.strictEqual(a2.sent.length, 0);
  // A stale snapshot (a new generation) is dead, even with the same ids.
  c = ctx(); await x.list(req({ request: U(3) }), c);
  const old = { t: T.SCREEN_APP_ACTIVATE, request: U(4), session, viewGen, snapshot: c.sent[0].snapshot, handle: c.sent[0].apps[0].handle };
  x.drop();
  const a3 = ctx(); await x.activateRow(old, a3);
  assert.strictEqual(calls.length, 1); assert.strictEqual(a3.sent.length, 0);
  // Expiry.
  c = ctx(); await x.list(req({ request: U(5) }), c);
  const late = { t: T.SCREEN_APP_ACTIVATE, request: U(6), session, viewGen, snapshot: c.sent[0].snapshot, handle: c.sent[0].apps[0].handle };
  now += D.LIMITS.snapshotMs + 1;
  await x.activateRow(late, ctx());
  assert.strictEqual(calls.length, 1, 'expired');
  // A running row that quit meanwhile is refused, never relaunched.
  now = 1000;
  c = ctx(); await x.list(req({ request: U(7) }), c);
  const runningAct = { t: T.SCREEN_APP_ACTIVATE, request: U(8), session, viewGen, snapshot: c.sent[0].snapshot, handle: c.sent[0].apps.find((a) => a.running).handle };
  catalog = { windows: [], minimized: [], front: 0, apps: [apps[4], apps[1]], sets: [] };
  const a4 = ctx(); await x.activateRow(runningAct, a4);
  assert.strictEqual(calls.length, 1, 'a quit app is not relaunched');
  assert.deepStrictEqual(a4.sent, [{ t: T.SCREEN_APP_ACTIVATE_RESULT, request: U(8), session, viewGen, ok: false }]);
  console.log('deck-apps: ok');
}

main().catch((e) => { console.error(e); process.exit(1); });
