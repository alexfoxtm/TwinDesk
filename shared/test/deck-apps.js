// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Galaxy viewer's Apps row on the Mac (shared/deck-apps.js), with fakes only: the wire shapes,
// the bounded projection from a Deck catalog, the deadlines, and one-shot activation of the
// exact running process that was listed. Run: node shared/test/deck-apps.js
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
  { wid: 10, bundle: 'com.apple.Notes', pid: 201, app: 'Notes', title: 'a note' },
  { wid: 11, bundle: 'com.example.Editor', pid: 202, app: 'Editor', title: 'doc' },
  { wid: 12, bundle: 'com.example.Editor', pid: 202, app: 'Editor', title: 'doc 2' },
  { wid: 13, bundle: 'com.example.NotInPicker', pid: 203, app: 'Mystery', title: 'x' },
  { wid: 14, bundle: '', pid: 204, app: 'Fallback', title: 'no bundle' },
];
const rows = D.project({ windows, minimized: [{ wid: 20, bundle: 'com.apple.Safari', pid: 205 }], front: 11, apps, sets: [{ items: [{ key: 'com.example.Dormant', name: 'edited label' }] }], tiles: ['com.example.Dormant', 'com.apple.TextEdit'] });
assert.deepStrictEqual(rows.map((r) => r.key), ['com.example.Editor', 'com.apple.Notes', 'com.apple.Safari', 'com.example.Dormant', 'com.apple.TextEdit', 'com.apple.calculator']);
assert.strictEqual(rows[0].front, true, 'the front window first');
assert.strictEqual(rows[0].name, 'Editor', 'the picker name');
assert.strictEqual(rows[0].pid, 202, 'the running row keeps its own process id');
assert.strictEqual(rows[2].running, true, 'minimized still running');
assert.strictEqual(rows[2].pid, 205);
assert.strictEqual(rows[3].running, false, 'a saved-set app is dormant');
assert.strictEqual(rows[3].pid, 0, 'a dormant row has no process');
assert.strictEqual(rows[3].name, 'Dormant', 'the picker name, never the tile label');
assert.ok(!rows.some((r) => r.key === 'com.example.NotInPicker'), 'not in the picker: never offered');
assert.ok(!rows.some((r) => r.name === 'Fallback'), 'no bundle: never offered');
assert.ok(rows.every((r) => !r.front || r.running), 'front implies running');
assert.ok(rows.length <= 12);
// The front mark is per app: a later window of the same app still marks it.
const frontLater = D.project({ windows: [{ wid: 11, bundle: 'com.example.Editor', pid: 1 }, { wid: 10, bundle: 'com.apple.Notes', pid: 2 }, { wid: 12, bundle: 'com.example.Editor', pid: 1 }], front: 12, apps });
assert.strictEqual(frontLater[0].key, 'com.example.Editor');
assert.strictEqual(frontLater[0].front, true);
// Deck's own 60-group cap applies before the picker: group 61 never surfaces, group 60 does.
const outside = (n) => Array.from({ length: n }, (_, i) => ({ id: `com.x.z${i}`, name: `Z${i}`, icon: '' }));
const last = { id: 'com.x.last', name: 'Last', icon: '' };
const capped = (before) => {
  const list = [...outside(before), last];
  return D.project({ windows: list.map((a, i) => ({ wid: i + 1, bundle: a.id, pid: 1000 + i })), front: 1, apps: [last], sets: [], tiles: [] });
};
assert.deepStrictEqual(capped(59).map((r) => r.key), ['com.x.last'], 'the 60th group is inside');
assert.deepStrictEqual(capped(60).map((r) => r.key), [], 'the 61st group is past the cap');
// A dozen running apps leave room for the saved-set one.
const dozen = Array.from({ length: 20 }, (_, i) => ({ id: `com.x.b${i}`, name: `B${i}`, icon: '' }));
const reserved = D.project({ windows: dozen.map((a, i) => ({ wid: i + 1, bundle: a.id, pid: 2000 + i })), front: 1, apps: [...dozen, ...apps], sets: [{ items: [{ key: 'com.example.Dormant' }] }] });
assert.strictEqual(reserved.length, 12);
assert.ok(reserved.some((r) => r.key === 'com.example.Dormant'), 'space reserved for the saved set');
// The per-icon budget drops an icon, never a name.
const huge = 'data:image/png;base64,' + Buffer.concat([Buffer.from(PNG.split(',')[1], 'base64'), Buffer.alloc(32000)]).toString('base64');
const dropped = D.project({ windows: [{ wid: 1, bundle: 'com.example.Editor', pid: 1 }], front: 1, apps: [{ id: 'com.example.Editor', name: 'Editor', icon: huge }] });
assert.strictEqual(dropped[0].name, 'Editor');
assert.strictEqual(dropped[0].icon, '', 'a bad icon becomes none, the name stays');

// ---- the exchange: one listing, one snapshot, one activation ----
async function main() {
  let now = 1000;
  const calls = [];
  let decision = true; // true, false (a native refusal), or 'throw'
  const x = new D.DeckApps({
    activate: async (key, pid) => { calls.push([key, pid]); if (decision === 'throw') throw new Error('no'); return decision; },
    now: () => now,
  });
  const session = 5, viewGen = 7;
  let catalog = {
    windows: [{ wid: 1, bundle: 'com.example.Editor', pid: 101 }, { wid: 2, bundle: 'com.apple.Notes', pid: 102 }],
    minimized: [], front: 1, apps: [apps[4], apps[1], apps[5]], sets: [{ items: [{ key: 'com.example.Dormant' }] }], tiles: [],
  };
  const ctx = (over = {}) => {
    const out = { sent: [], still: () => true, session: () => session, viewGen: () => viewGen,
      catalog: async () => catalog, fresh: async () => catalog, inPicker: async (k) => catalog.apps.some((a) => a.id === k), send: (m) => out.sent.push(m), ...over };
    return out;
  };
  const activate = (answer, handle, request = 99) => ({ t: T.SCREEN_APP_ACTIVATE, request: U(request), session, viewGen, snapshot: answer.snapshot, handle });

  // A good listing.
  let c = ctx();
  await x.list(req(), c);
  assert.strictEqual(c.sent.length, 1);
  const answer = c.sent[0];
  assert.strictEqual(answer.t, T.SCREEN_APPS_RESULT);
  assert.strictEqual(answer.ok, true);
  assert.deepStrictEqual({ request: answer.request, session: answer.session, viewGen: answer.viewGen }, { request: U(1), session, viewGen });
  assert.ok(answer.apps.length === 3 && answer.apps.every((a) => D.isUuid(a.handle)));
  assert.strictEqual(new Set(answer.apps.map((a) => a.handle)).size, 3, 'distinct handles');
  assert.ok(answer.apps.every((a) => !('pid' in a)), 'no process id on the wire');
  // Wrong session or generation: nothing.
  for (const bad of [req({ session: 6 }), req({ viewGen: 8 })]) { const d = ctx(); await x.list(bad, d); assert.strictEqual(d.sent.length, 0); }

  // A running row: the native switch names the very process that was listed.
  const editor = answer.apps.find((a) => a.name === 'Editor');
  const a1 = ctx();
  await x.activateRow(activate(answer, editor.handle), a1);
  assert.deepStrictEqual(calls, [['com.example.Editor', 101]]);
  assert.deepStrictEqual(a1.sent, [{ t: T.SCREEN_APP_ACTIVATE_RESULT, request: U(99), session, viewGen, ok: true }]);
  // Replay: consumed, nothing.
  const a2 = ctx();
  await x.activateRow(activate(answer, editor.handle), a2);
  assert.deepStrictEqual(calls, [['com.example.Editor', 101]], 'never twice');
  assert.strictEqual(a2.sent.length, 0);

  // A dormant row opens with no process id.
  c = ctx(); await x.list(req({ request: U(2) }), c);
  const dormant = c.sent[0].apps.find((a) => a.name === 'Dormant');
  const a3 = ctx(); await x.activateRow(activate(c.sent[0], dormant.handle), a3);
  assert.deepStrictEqual(calls[1], ['com.example.Dormant', null]);
  assert.strictEqual(a3.sent[0].ok, true);

  // A running app that quit between the listing and the tap: refused, never reopened.
  c = ctx(); await x.list(req({ request: U(3) }), c);
  const running = c.sent[0].apps.find((a) => a.running);
  const before = calls.length;
  catalog = { ...catalog, windows: [{ wid: 2, bundle: 'com.apple.Notes', pid: 102 }] };
  const a4 = ctx(); await x.activateRow(activate(c.sent[0], running.handle), a4);
  assert.strictEqual(calls.length, before, 'no switch');
  assert.deepStrictEqual(a4.sent, [{ t: T.SCREEN_APP_ACTIVATE_RESULT, request: U(99), session, viewGen, ok: false }]);
  // The same app, replaced by another process: refused too.
  catalog = { ...catalog, windows: [{ wid: 1, bundle: 'com.example.Editor', pid: 101 }, { wid: 2, bundle: 'com.apple.Notes', pid: 102 }] };
  c = ctx(); await x.list(req({ request: U(4) }), c);
  const witnessed = c.sent[0].apps.find((a) => a.name === 'Editor');
  catalog = { ...catalog, windows: [{ wid: 1, bundle: 'com.example.Editor', pid: 999 }] };
  const a5 = ctx(); await x.activateRow(activate(c.sent[0], witnessed.handle), a5);
  assert.strictEqual(calls.length, before, 'a replacement is not activated');
  assert.strictEqual(a5.sent[0].ok, false);
  catalog = { ...catalog, windows: [{ wid: 1, bundle: 'com.example.Editor', pid: 101 }, { wid: 2, bundle: 'com.apple.Notes', pid: 102 }] };

  // A native refusal is a refusal, never a success; a throw is a refusal too.
  decision = false;
  c = ctx(); await x.list(req({ request: U(5) }), c);
  const a6 = ctx(); await x.activateRow(activate(c.sent[0], c.sent[0].apps.find((a) => a.name === 'Editor').handle), a6);
  assert.strictEqual(a6.sent[0].ok, false, 'a declined activation is reported as declined');
  decision = 'throw';
  c = ctx(); await x.list(req({ request: U(6) }), c);
  const a7 = ctx(); await x.activateRow(activate(c.sent[0], c.sent[0].apps.find((a) => a.name === 'Editor').handle), a7);
  assert.strictEqual(a7.sent[0].ok, false);
  decision = true;

  // A second listing while one is pending is not piled up.
  let release;
  const slow = ctx({ catalog: () => new Promise((r) => { release = () => r(catalog); }) });
  const first = x.list(req({ request: U(7) }), slow);
  const second = ctx();
  await x.list(req({ request: U(8) }), second);
  assert.strictEqual(second.sent.length, 0, 'one at a time');
  release(); await first;
  assert.strictEqual(slow.sent.length, 1);

  // A stale snapshot (a new generation) is dead, even with the same ids.
  c = ctx(); await x.list(req({ request: U(9) }), c);
  const old = activate(c.sent[0], c.sent[0].apps[0].handle, 10);
  x.drop();
  const a8 = ctx(); await x.activateRow(old, a8);
  assert.strictEqual(a8.sent.length, 0);

  // Expiry of the snapshot lease.
  c = ctx(); await x.list(req({ request: U(11) }), c);
  const late = activate(c.sent[0], c.sent[0].apps[0].handle, 12);
  now += D.LIMITS.snapshotMs + 1;
  const beforeExpiry = calls.length;
  await x.activateRow(late, ctx());
  assert.strictEqual(calls.length, beforeExpiry, 'expired');

  // The listing's own guard is stored in the snapshot and still holds at the tap.
  now = 1000;
  let listed = true;
  const cList = ctx({ still: () => listed });
  await x.list(req({ request: U(13) }), cList);
  const guarded = activate(cList.sent[0], cList.sent[0].apps[0].handle, 14);
  listed = false;
  const a9 = ctx(); // the tap's own context is fine
  await x.activateRow(guarded, a9);
  assert.strictEqual(a9.sent.length, 0, 'the listing guard still applies');

  // The request deadline, checked again before the switch: time passing during the recheck.
  listed = true;
  c = ctx(); await x.list(req({ request: U(15) }), c);
  const beforeDeadline = calls.length;
  const tooLate = activate(c.sent[0], c.sent[0].apps[0].handle, 16);
  const lateFresh = ctx({ fresh: async () => { now += D.LIMITS.listMs + 1; return catalog; } });
  await x.activateRow(tooLate, lateFresh);
  assert.strictEqual(calls.length, beforeDeadline, 'no switch after the request deadline');
  now = 1000;

  // A blocked read is abandoned at its deadline: the next open is not held, and at most two
  // reads stay outstanding.
  const small = { ...D.LIMITS, listMs: 20 };
  let live = 0, peak = 0;
  const hang = () => { live++; peak = Math.max(peak, live); return new Promise(() => {}); };
  const y = new D.DeckApps({ activate: async () => true, now: () => 5000, limits: small });
  const h1 = y.list(req({ request: U(17) }), ctx({ catalog: hang }));
  await new Promise((r) => setTimeout(r, 50));
  const h2 = y.list(req({ request: U(18) }), ctx({ catalog: hang }));
  const c3 = ctx();
  await y.list(req({ request: U(19) }), c3);
  assert.strictEqual(c3.sent.length, 0, 'two outstanding reads is the bound');
  assert.strictEqual(peak, 2);
  void h1; void h2;

  // A cold catalog reads both windows and icons. Policy churn cannot double that work,
  // and a stalled native acknowledgement must not swallow the next valid selection.
  const { Deck } = require('../deck.js');
  const blocked = [];
  const cold = () => new Promise((r) => blocked.push(r));
  const surface = { sys: { wins: cold, apps: cold }, _surfaceGuard: () => () => true,
    layout: { spaces: [] }, _sets: () => [] };
  const pending = [Deck.prototype.appsCatalog.call(surface), Deck.prototype.appsCatalog.call(surface)];
  const outstanding = blocked.length;
  blocked.forEach((resolve) => resolve([]));
  await Promise.all(pending);
  let replies = 0;
  const timed = new D.DeckApps({ limits: small, activate: () => ++replies === 1 ? new Promise(() => {}) : true });
  const next = ctx();
  await timed.list(req(), next);
  const firstPick = timed.activateRow(activate(next.sent[0], next.sent[0].apps[0].handle), next);
  await new Promise((r) => setTimeout(r, 60));
  const retry = ctx();
  await timed.list(req({ request: U(31) }), retry);
  await timed.activateRow(activate(retry.sent[0], retry.sent[0].apps[0].handle, 32), retry);
  const known = [...outside(60), last].map(({ id }) => ({ key: id }));
  const savedOnly = D.project({ apps: [last], sets: [{ items: known }] });
  assert.deepStrictEqual({ outstanding, replies, savedOnly }, { outstanding: 2, replies: 2, savedOnly: [] });
  await firstPick;
  assert.strictEqual(retry.sent[1].ok, true);

  // The exact serialized answer fits the total budget: icons go, rows and names stay.
  const base = Buffer.from(PNG.split(',')[1], 'base64');
  const big = 'data:image/png;base64,' + Buffer.concat([base, Buffer.alloc(24558 - base.length)]).toString('base64');
  assert.ok(D.png(big), 'still a valid bounded PNG');
  const twelve = Array.from({ length: 12 }, (_, i) => ({ id: `com.big.a${i}`, name: `Big ${i}`, icon: big }));
  const z = new D.DeckApps({ activate: async () => true, now: () => 1000 });
  const cBig = ctx({ catalog: async () => ({ windows: twelve.map((a, i) => ({ wid: i + 1, bundle: a.id, pid: 500 + i })), minimized: [], front: 1, apps: twelve, sets: [], tiles: [] }) });
  await z.list(req({ request: U(20) }), cBig);
  const bigAnswer = cBig.sent[0];
  assert.ok(Buffer.byteLength(JSON.stringify(bigAnswer), 'utf8') <= D.LIMITS.totalBytes, 'the whole answer fits');
  assert.strictEqual(bigAnswer.apps.length, 12);
  assert.deepStrictEqual(bigAnswer.apps.map((a) => a.name), twelve.map((a) => a.name), 'never a name');
  assert.ok(bigAnswer.apps.some((a) => a.icon === ''), 'excess icons cleared');

  // Count UTF-8 and JSON escapes exactly. A later small icon cannot bypass a dropped one.
  const pair = [{ ...twelve[0], name: '編輯 "🖋"' }, { ...twelve[1], icon: PNG }];
  const limited = async (totalBytes) => {
    const deck = new D.DeckApps({ limits: { ...D.LIMITS, totalBytes } });
    const d = ctx({ catalog: async () => ({ apps: pair, tiles: pair.map((a) => a.id) }) });
    await deck.list(req(), d);
    return d.sent[0];
  };
  const empty = await limited(0);
  const exact = Buffer.byteLength(JSON.stringify(empty)) + big.length;
  assert.deepStrictEqual((await limited(exact)).apps.map((a) => a.icon), [big, '']);
  assert.deepStrictEqual((await limited(exact - 1)).apps.map((a) => a.icon), ['', '']);

  console.log('deck-apps: ok');
}

main().catch((e) => { console.error(e); process.exit(1); });
