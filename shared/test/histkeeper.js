// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/histkeeper.js: off keeps nothing; on, the clipboard's and notifications' new items are
// kept and come back in the next session's lists only on unlock; Clear keeps only the pinned rows.
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { HistoryKeeper } = require('../histkeeper.js');
const { withMeshPhoneActions } = require('../notifacts.js');
const TL = require('../timeline.js');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'histkeeper-'));
const secret = crypto.randomBytes(32);
let unwraps = 0;
const wrap = {
  encrypt: (b) => { const iv = crypto.randomBytes(12); const c = crypto.createCipheriv('aes-256-gcm', secret, iv); return Buffer.concat([iv, c.update(b), c.final(), c.getAuthTag()]); },
  decrypt: (b) => { unwraps++; const d = crypto.createDecipheriv('aes-256-gcm', secret, b.subarray(0, 12)); d.setAuthTag(b.subarray(b.length - 16)); return Buffer.concat([d.update(b.subarray(12, b.length - 16)), d.final()]); },
};
// Like the apps' own: a clipboard with _remember and clearHistory (which keeps pinned rows, as the
// Mac's does), notifications that replace their list. pins: the clipboard has pins at all.
const mkClip = (pins = false) => ({
  cfg: { historySize: 20 }, history: [],
  _remember(dir, text) { this.history.unshift({ dir, at: Date.now() + this.history.length, text, size: text.length }); },
  clearHistory() { this.history = this.history.filter((h) => h.pinned); },
  ...(pins ? { pinHistory() {} } : {}),
});
const mkNotifs = () => ({ _show(m) { this.history = [{ ...m, at: Date.now() }, ...(this.history || [])].slice(0, 50); }, clearHistory() { this.history = []; } });

let clip = mkClip(), notifs = mkNotifs();
let k = new HistoryKeeper({ dir, clip, notifs, wrap });
clip._remember('in', 'before');
k.act({ do: 'set', save: true, days: 7 });
clip._remember('out', 'secret text');
notifs._show({ id: 'n1', app: 'chat', title: 'Hello' });
assert.ok(!fs.readFileSync(path.join(dir, 'clipboard.hist'), 'utf8').includes('secret'));
assert.strictEqual(unwraps, 0);

// The next session: empty lists until the page asks.
clip = mkClip(); notifs = mkNotifs();
k = new HistoryKeeper({ dir, clip, notifs, wrap });
assert.strictEqual(clip.history.length, 0);
assert.strictEqual(unwraps, 0, 'no keychain at start');
k.act({ do: 'unlock', what: 'clip' });
assert.deepStrictEqual(clip.history.map((h) => h.text).sort(), ['before', 'secret text']);
k.act({ do: 'unlock', what: 'notifs' });
assert.deepStrictEqual(notifs.history.map((h) => h.id), ['n1']);
assert.strictEqual(unwraps, 2);
notifs._show({ id: 'n2', title: 'Again' });
assert.deepStrictEqual(notifs.history.map((h) => h.id), ['n2', 'n1']);

// Clear clears what's kept.
clip.clearHistory();
clip = mkClip();
k = new HistoryKeeper({ dir, clip, wrap });
k.act({ do: 'unlock', what: 'clip' });
assert.strictEqual(clip.history.length, 0);

// A pinned row survives Clear and comes back pinned in the next session; an image is never kept.
clip = mkClip(true);
k = new HistoryKeeper({ dir, clip, wrap });
k.act({ do: 'set', save: true, days: 7 });
clip._remember('in', 'plain text');
clip._remember('in', 'pinned text');
clip.history[0].pinned = true;
clip.history.unshift({ dir: 'in', at: Date.now(), text: 'a picture', size: 9, image: { w: 4, h: 4 }, pinned: true });
clip.clearHistory();
assert.deepStrictEqual(clip.history.map((h) => h.text).sort(), ['a picture', 'pinned text'], 'the page keeps its pins');
clip = mkClip(true);
k = new HistoryKeeper({ dir, clip, wrap });
k.act({ do: 'unlock', what: 'clip' });
assert.deepStrictEqual(clip.history.map((h) => [h.text, !!h.pinned]), [['pinned text', true]], 'a pinned row survives Clear; an image is not kept');

// After that unlock, Clear again keeps the pinned row in the store.
clip.clearHistory();
clip = mkClip(true);
k = new HistoryKeeper({ dir, clip, wrap });
k.act({ do: 'unlock', what: 'clip' });
assert.deepStrictEqual(clip.history.map((h) => [h.text, !!h.pinned]), [['pinned text', true]]);

// Unpinned on the page: Clear trusts the page, not the saved copy that still says pinned.
clip.history = clip.history.map((h) => ({ ...h, pinned: false }));
clip.clearHistory();
clip = mkClip(true);
k = new HistoryKeeper({ dir, clip, wrap });
k.act({ do: 'unlock', what: 'clip' });
assert.deepStrictEqual(clip.history, [], 'an unpinned row is not kept because its saved copy says pinned');

// One saved row per pinned text: two saved copies of A come back as one pinned row.
clip = mkClip(true);
k = new HistoryKeeper({ dir, clip, wrap });
k.act({ do: 'set', save: true, days: 7 });
clip._remember('in', 'A');
clip._remember('in', 'A');
clip = mkClip(true);
k = new HistoryKeeper({ dir, clip, wrap });
k.act({ do: 'unlock', what: 'clip' });
assert.strictEqual(clip.history.length, 2, 'both saved copies came back');
clip.history = clip.history.map((h, i) => (i === 0 ? { ...h, pinned: true } : h));
clip.clearHistory();
clip = mkClip(true);
k = new HistoryKeeper({ dir, clip, wrap });
k.act({ do: 'unlock', what: 'clip' });
assert.deepStrictEqual(clip.history.map((h) => [h.text, !!h.pinned]), [['A', true]], 'one saved row per pinned text');

// Two pins whose first 20,000 characters match are two saved rows. The keeper clips the saved
// text, so it tells pins apart on the page's whole text and size, before the clip. The same text
// pinned on two page rows is still one saved row.
const start = 'x'.repeat(20000);
clip = mkClip(true);
k = new HistoryKeeper({ dir, clip, wrap });
k.act({ do: 'unlock', what: 'clip' });
clip.history = [];
for (const text of [start, start + 'suffix', start + 'suffiy', 'twice', 'twice']) clip._remember('in', text);
for (const h of clip.history) h.pinned = true;
clip.clearHistory();
clip = mkClip(true);
k = new HistoryKeeper({ dir, clip, wrap });
k.act({ do: 'unlock', what: 'clip' });
assert.deepStrictEqual(clip.history.map((h) => [h.text.length, h.size, !!h.pinned]),
  [[5, 5, true], [20000, 20006, true], [20000, 20006, true], [20000, 20000, true]],
  'pins that share their first 20,000 characters stay separate; the same text is one pin');
// They came back clipped. The size still tells the 20,006 one from the 20,000 one, so the next
// Clear keeps both. The two 20,006 rows now have the same text and size: from here they are one pin.
clip.clearHistory();
clip = mkClip(true);
k = new HistoryKeeper({ dir, clip, wrap });
k.act({ do: 'unlock', what: 'clip' });
assert.deepStrictEqual(clip.history.map((h) => [h.text.length, h.size, !!h.pinned]),
  [[5, 5, true], [20000, 20006, true], [20000, 20000, true]], 'a clipped pin and a shorter pin with the same start both survive a second Clear');

// Copying a pinned clip again saves a plain row, not another pinned one: the Mac moves the pinned
// row to the top with the new time, and each such copy must not come back as one more pin.
clip.history = [];
clip.clearHistory();
clip = mkClip(true);
clip._remember = function (dir, text) { this.history = [{ dir, at: Date.now() + (this.n = (this.n || 0) + 1), text, size: text.length, pinned: true }]; };
k = new HistoryKeeper({ dir, clip, wrap });
k.act({ do: 'unlock', what: 'clip' });
clip.history = [{ dir: 'in', at: Date.now(), text: 'again', size: 5, pinned: true }];
clip.clearHistory();
for (let i = 0; i < 3; i++) clip._remember('out', 'again');
clip = mkClip(true);
k = new HistoryKeeper({ dir, clip, wrap });
k.act({ do: 'unlock', what: 'clip' });
assert.strictEqual(clip.history.filter((h) => h.text === 'again' && h.pinned).length, 1, 'copying a pinned clip again does not save another pin');

// Restoring kept notifications must not save them again, and a notification that comes after the
// unlock is still kept. Synthetic page lists and a temp store; no real notifications.
const rdir = fs.mkdtempSync(path.join(os.tmpdir(), 'histkeeper-restore-'));
const lines = () => fs.readFileSync(path.join(rdir, 'notifications.hist'), 'utf8').split('\n').filter(Boolean).length;
let rnotifs = mkNotifs();
let rk = new HistoryKeeper({ dir: rdir, notifs: rnotifs, wrap });
rk.act({ do: 'set', save: true, days: 7 });
rnotifs._show({ id: 'r1', app: 'chat', title: 'kept' });
rnotifs._show({ id: 'r2', app: 'chat', title: 'kept too' });
rnotifs = mkNotifs();
rk = new HistoryKeeper({ dir: rdir, notifs: rnotifs, wrap });
rk.act({ do: 'unlock', what: 'notifs' });
assert.deepStrictEqual(rnotifs.history.map((n) => n.id).sort(), ['r1', 'r2']);
assert.strictEqual(lines(), 1, 'restoring kept notifications writes nothing new');
rnotifs._show({ id: 'r3', app: 'chat', title: 'after the unlock' });
assert.strictEqual(lines(), 2, 'a notification after the unlock is still kept');
rnotifs = mkNotifs();
rk = new HistoryKeeper({ dir: rdir, notifs: rnotifs, wrap });
rk.act({ do: 'unlock', what: 'notifs' });
assert.deepStrictEqual(rnotifs.history.map((n) => n.id).sort(), ['r1', 'r2', 'r3'], 'the next session gets the kept ones and the new one');
fs.rmSync(rdir, { recursive: true, force: true });

// The Mesh list itself, through the unlock, into Activity. Two phones post one notification id
// live while a kept row with that id and a newer time is already in the store. The unlock must
// leave both live rows, as the same objects, and Activity must still show one row per phone.
// Synthetic page lists and a temp store; no real notifications, keychain or device.
class MeshNotifs {
  constructor() { this.history = []; this.historyIcons = new Map(); }
  changed() {}
}
withMeshPhoneActions(MeshNotifs);
const pdir = fs.mkdtempSync(path.join(os.tmpdir(), 'histkeeper-mesh-'));
const at = Date.now();
const post = (n, { id, from, when, title, body }) => n.remember(
  { id, app: 'chat.test', appName: 'Chat', title, body, at: when },
  { from, origin: from, on: from, direct: true });
// Session 1 writes the store: a kept row with the id the live rows will reuse, and a newer time.
let page = new MeshNotifs();
let pk = new HistoryKeeper({ dir: pdir, notifs: page, wrap });
pk.act({ do: 'set', save: true, days: 7 });
post(page, { id: 'same', from: 'phoneC', when: at - 500, title: 'kept newer', body: 'kept C' });
// Session 2: two phones post that id live.
page = new MeshNotifs();
post(page, { id: 'same', from: 'phoneA', when: at - 3000, title: 'A live', body: 'live A' });
post(page, { id: 'same', from: 'phoneB', when: at - 1000, title: 'B live', body: 'live B' });
const meshA = page.history.find((n) => n.from === 'phoneA');
const meshB = page.history.find((n) => n.from === 'phoneB');
const before = unwraps;
pk = new HistoryKeeper({ dir: pdir, notifs: page, wrap });
assert.strictEqual(unwraps, before, 'nothing reads the kept provider before the unlock');
pk.act({ do: 'unlock', what: 'notifs' }); // what Activity's page does with Keep history on
assert.ok(unwraps > before, 'the unlock is what opens the kept history');
assert.strictEqual(page.history.filter((n) => n.id === 'same').length, 2, 'both same-id live rows stay in the Mesh list');
assert.ok(page.history.includes(meshA) && page.history.includes(meshB), 'a live row keeps its identity');
const rows = TL.build({ notifs: { history: page.historyView().history } }).filter((it) => it.kind === 'notif');
assert.deepStrictEqual(rows.map((r) => r.meta.origin).sort(), ['phoneA', 'phoneB'], 'Activity shows one row per phone');
assert.deepStrictEqual(rows.map((r) => r.copyText).sort(), ['A live\nlive A', 'B live\nlive B'], 'each row keeps its own Copy text');
assert.ok(!rows.some((r) => r.copyText === 'kept newer\nkept C'), 'the kept same-id row replaces or duplicates no live row');
fs.rmSync(pdir, { recursive: true, force: true });

// Unlocking notifications keeps every row already on the page, as it is. Two phones can use the
// same id, and a kept row with that id, even a newer one with no origin, must not replace either.
// Kept rows only fill what is left of the cap, each saved id once, and the page ends newest first.
// Synthetic page lists and a temp store; no real notifications.
const mdir = fs.mkdtempSync(path.join(os.tmpdir(), 'histkeeper-merge-'));
const mkWatched = (history = []) => ({ history, clearHistory() { this.history = []; } });
const when = Date.now();
let mnotifs = mkWatched();
let mk = new HistoryKeeper({ dir: mdir, notifs: mnotifs, wrap });
mk.act({ do: 'set', save: true, days: 7 });
mnotifs.history = [
  { id: 'same', app: 'chat', title: 'kept newer', at: when + 10000 },
  { id: 'other', app: 'chat', title: 'kept other', at: when + 5000 },
];
const liveA = { id: 'same', app: 'phone-a', title: 'live A', at: when - 1000, actions: [{ label: 'Reply' }], origin: 'a' };
const liveB = { id: 'same', app: 'phone-b', title: 'live B', at: when - 2000, actions: [{ label: 'Open' }], origin: 'b' };
mnotifs = mkWatched([liveA, liveB]);
mk = new HistoryKeeper({ dir: mdir, notifs: mnotifs, wrap });
// Read before the unlock: after it, liveA.actions would already be the replaced array if the
// keeper replaced it in place, and comparing it with itself would miss that.
const liveAActions = liveA.actions;
const liveBActions = liveB.actions;
mk.act({ do: 'unlock', what: 'notifs' });
assert.ok(mnotifs.history.includes(liveA) && mnotifs.history.includes(liveB), 'both live rows stay, same id or not');
assert.strictEqual(mnotifs.history.filter((n) => n.id === 'same').length, 2, 'the kept row with a live id is not added again');
assert.ok(!mnotifs.history.some((n) => n.title === 'kept newer'), 'a newer kept row does not replace a live one');
const rowA = mnotifs.history.find((n) => n === liveA);
const rowB = mnotifs.history.find((n) => n === liveB);
assert.ok(rowA && rowB, 'the live rows are still the same objects');
assert.strictEqual(rowA.actions, liveAActions, 'a live row keeps its actions');
assert.strictEqual(rowB.actions, liveBActions, 'and so does the other live row');
assert.deepStrictEqual(mnotifs.history.map((n) => n.at), [when + 5000, when - 1000, when - 2000], 'newest first');
// An empty store: the live rows still both stay.
mk.act({ do: 'clear' });
mnotifs = mkWatched([{ ...liveA }, { ...liveB }]);
mk = new HistoryKeeper({ dir: mdir, notifs: mnotifs, wrap });
mk.act({ do: 'unlock', what: 'notifs' });
assert.strictEqual(mnotifs.history.length, 2, 'an empty kept list drops no live row');
// The cap: kept rows fill only what is left; a full page keeps all its rows.
const cdir = fs.mkdtempSync(path.join(os.tmpdir(), 'histkeeper-cap-'));
let cpage = mkWatched();
let ck = new HistoryKeeper({ dir: cdir, notifs: cpage, wrap });
ck.act({ do: 'set', save: true, days: 7 });
cpage.history = [{ id: 'extra', app: 'chat', title: 'kept extra', at: when + 10000 }];
const full = Array.from({ length: 50 }, (_, i) => ({ id: 'live' + i, app: 'chat', title: 'live ' + i, at: when - i * 1000 }));
cpage = mkWatched(full);
ck = new HistoryKeeper({ dir: cdir, notifs: cpage, wrap });
ck.act({ do: 'unlock', what: 'notifs' });
assert.strictEqual(cpage.history.length, 50, 'the cap is not exceeded');
assert.ok(!cpage.history.some((n) => n.id === 'extra'), 'a kept row waits when the page fills the cap');
fs.rmSync(mdir, { recursive: true, force: true });
fs.rmSync(cdir, { recursive: true, force: true });

// Off: nothing kept, the files gone.
k.act({ do: 'set', save: false });
assert.ok(!fs.existsSync(path.join(dir, 'clipboard.hist')) && !fs.existsSync(path.join(dir, 'clipboard.key')));
fs.rmSync(dir, { recursive: true, force: true });
console.log('histkeeper: ok');
