// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/chats.js: a phone's chat app conversations kept per phone, merged without doubles, an
// answer typed here replaced by the phone's copy, chat.want sent once per change.
'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Chats } = require('../chats.js');

const DAY = 86400000;
const base = Date.now() - DAY; // real times: a chat note now expires 30 days after it was made
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-chats-'));
const on = {};
const sent = [];
const link = { on: (ev, fn) => (on[ev] = fn), send: (m) => sent.push(m), current: { deviceId: 'phone1' } };
let want = true;
let socket = {};
const c = new Chats({ link, dir, want: () => want, socket: () => socket });

assert.strictEqual(c.view(), null, 'nothing heard: null (Messages falls back to notifications)');
assert.strictEqual(c.messaging(), false);
on.welcome();
assert.deepStrictEqual(sent, [{ t: 'chat.want', on: true, messaging: true }]);
c.sync();
assert.strictEqual(sent.length, 1, 'once per change');

const conv = (items, extra = {}) => ({ key: 'sc1', app: 'com.whatsapp', appName: 'WhatsApp', name: 'Family', group: true, id: 'k1', reply: true, items, ...extra });
on['chat.conv'](conv([{ at: base + 1000, from: 'Mum', text: 'Dinner?' }, { at: base + 2000, from: 'Dad', text: 'Yes' }]));
on['chat.conv'](conv([{ at: base + 2000, from: 'Dad', text: 'Yes' }, { at: base + 3000, from: 'Mum', text: 'At 8' }]));
let v = c.view();
assert.strictEqual(v.length, 1);
assert.strictEqual(c.messaging(), false, 'WhatsApp is not structured messaging');
assert.deepStrictEqual(v[0].items.map((x) => x.text), ['Dinner?', 'Yes', 'At 8'], 'merged, no doubles');
assert.strictEqual(v[0].reply, true);

assert.strictEqual(c.reply(v[0].key, 'On my way'), true);
assert.deepStrictEqual(sent[1], { t: 'notif.reply', id: 'k1', text: 'On my way' });
on['chat.conv'](conv([{ at: Date.now() + 500, from: '', text: 'On my way', me: true }]));
v = c.view();
assert.strictEqual(v[0].items.filter((x) => x.text === 'On my way').length, 1, "the phone's copy replaces the one typed here");
assert.ok(!v[0].items.some((x) => x.local));

on['chat.conv']({ key: 'x', app: 'com.google.android.apps.messaging', items: [{ at: 1, text: 'hi' }] });
on['chat.conv']({ key: 'y', app: 'not a package', items: [{ at: 1, text: 'hi' }] });
assert.strictEqual(c.view().length, 1, 'never a texting app (those are the texts), nor anything but a package');
on['chat.conv']({ key: 'z', app: 'com.viber.voip', appName: 'Viber', name: 'Ann', items: [{ at: base + 2, text: 'hi' }] });
assert.strictEqual(c.view().length, 2, 'other chat apps too');
assert.ok(c.view().some((x) => x.app === 'com.viber.voip'));

const messages = (app, items, extra = {}) => ({
  key: 'shortcut', app, name: 'Fixture', source: 'messaging', id: 'r:one', reply: true, pic: true, items, ...extra,
});
const first = { id: 'a'.repeat(64), match: 'f'.repeat(64), at: base + 30000, text: 'Repeat' };
const second = { ...first, id: 'b'.repeat(64), at: base + 30010 };
const google = messages('com.google.android.apps.messaging', [first, second]);
on['chat.conv'](google, {});
assert.equal(c.view().length, 2, 'a retired socket cannot deliver a projection');
on['chat.conv'](google, socket);
assert.strictEqual(c.messaging(), true, 'a live Google projection arms the structured-messaging flag');
on['chat.conv'](google, socket);
on['chat.conv'](messages('com.samsung.android.messaging', [{ ...first, id: 'c'.repeat(64), at: base + 32000 }], { id: 'r:two', reply: false }), socket);
const googleView = () => c.view().find((x) => x.app === google.app);
assert.deepStrictEqual(googleView().items.map((x) => x.at), [base + 30000, base + 30010], 'snapshot repeats merge by ID, distinct messages survive');
assert.strictEqual(c.view().find((x) => x.app === 'com.samsung.android.messaging').reply, false);
assert.strictEqual(googleView().pic, false);
const offer = googleView();
const answer = (row) => c.reply(row.key, 'Fixture reply', '', false, row.from, row.replySession);
assert.strictEqual(answer(offer), true);
assert.deepStrictEqual(sent.at(-1), { t: 'notif.reply', id: 'r:one', text: 'Fixture reply' });
on['chat.gone']({ id: 'r:one' }, socket);
assert.strictEqual(answer(offer), false);
const request = sent.findLast((m) => m.t === 'chat.match');
on['chat.match']({ ref: request.ref, ids: [first.id] }, socket);
assert.deepStrictEqual(googleView().items.map((x) => x.id), [second.id], 'only the exact confirmed item is hidden');
on['chat.match']({ ref: request.ref, ids: [first.id, second.id] }, socket);
assert.strictEqual(googleView(), undefined, 'the last matching item removes the duplicate row');
on['chat.match']({ ref: request.ref, ids: [first.id] }, socket);
assert.deepStrictEqual(googleView().items.map((x) => x.id), [second.id], 'late ambiguity restores the unmatched item');
on['chat.conv'](messages(google.app, [second], { id: 'r:three' }), socket);
const laterOffer = googleView();
socket = {};
assert.strictEqual(answer(laterOffer), false);

link.current = { deviceId: 'phone2' };
assert.deepStrictEqual(c.view(), [], 'another phone: its own');
on['chat.match']({ ref: request.ref, ids: [second.id] }, socket);
link.current = { deviceId: 'phone1' };

on.closed();
assert.strictEqual(c.messaging(), true, 'a phone that already sent projections stays marked after disconnect');
assert.strictEqual(c.view()[0].reply, false, 'no Reply without a session');
on.welcome();
assert.strictEqual(c.messaging(), true, 'reconnect does not require a fresh projection to keep the flag');
assert.strictEqual(googleView().reply, false, 'cached history cannot offer Reply after reconnect');
// A reused Android notification/shortcut key retains both peers' own histories.
const peers = ['+12025550100', '+12025550101'];
for (const [i, messagePeer] of peers.entries()) {
  const item = { ...first, id: String(i + 1).repeat(64), at: base + 40000 + i };
  on['chat.conv'](messages(google.app, [item], { messagePeer, id: 'r:peer' + i }), socket);
}
const byPeer = new Map(c.view().filter((row) => row.messagePeer).map((row) => [row.messagePeer, row]));
assert.equal(byPeer.size, 2);
assert.ok(byPeer.get(peers[0]).items.every((m) => m.at === base + 40000));
assert.ok(byPeer.get(peers[1]).items.every((m) => m.at === base + 40001));
assert.equal(byPeer.get(peers[0]).reply, false);
const current = byPeer.get(peers[1]);
assert.equal(answer(current), true);
assert.equal(c.reply(current.key, 'Fixture reply', '', false, 'phone2', current.replySession), false);
assert.equal(c.reply(current.key, 'Fixture reply', '', false, current.from, 'r:peer0'), false);
// Every structured item matched to carrier history: the exact live Reply stays, with no duplicated items.
const matchedPeer = '+12025550102';
const matchedItem = { ...first, id: '9'.repeat(64), match: 'e'.repeat(64), at: base + 50000 };
on['chat.conv'](messages(google.app, [matchedItem], { key: 'matched', messagePeer: matchedPeer, id: 'r:matched' }), socket);
const matchRequest = sent.findLast((m) => m.t === 'chat.match');
on['chat.match']({ ref: matchRequest.ref, ids: [matchedItem.id] }, socket);
const matched = c.view().find((row) => row.messagePeer === matchedPeer);
assert.ok(matched, 'a live exact phone Reply is not hidden by carrier dedupe');
assert.deepEqual(matched.items, []);
assert.equal(matched.reply, true);
assert.equal(answer(matched), true);
on['chat.gone']({ id: 'r:matched' }, socket);
assert.equal(c.view().find((row) => row.messagePeer === matchedPeer), undefined, 'without a live Reply the duplicate row goes');
c.stop();
const again = new Chats({ link, dir, want: () => false });
assert.strictEqual(again.view().length, 6, 'kept after a restart');
assert.strictEqual(again.messaging(), false, 'a client without a socket never claims structured messaging');
const againWithSocket = new Chats({ link, dir, want: () => false, socket: () => socket });
assert.strictEqual(againWithSocket.messaging(), true, 'the stored mark survives a process restart');
again.stop();
againWithSocket.stop();

// Multi-device (#313): every phone's conversations, whichever device is selected; each connected phone is
// told chat.want; answers go to the phone the Messages page shows (who()); a computer isn't a phone.
{
  const mdir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-chats-mesh-'));
  const handlers = {};
  const peerFns = { welcome: [], closed: [] };
  const out = [];
  const connected = new Set(['phoneA']);
  const bus = {
    on: (t, fn) => (handlers[t] = fn),
    onPeer: (ev, fn) => peerFns[ev].push(fn),
    send: (id, m) => connected.has(id) && out.push([id, m]) > 0,
    connectedIds: () => [...connected],
  };
  const phones = new Set(['phoneA', 'phoneB']);
  let shown = 'phoneA';
  let on = true;
  const m = new Chats({ mesh: { bus, isPhone: (id) => phones.has(id) }, who: () => shown, dir: mdir, want: () => on });
  assert.deepStrictEqual(out, [['phoneA', { t: 'chat.want', on: true }]], 'the phone already connected is told');
  connected.add('phoneB');
  connected.add('pc');
  for (const fn of peerFns.welcome) { fn('phoneB'); fn('pc'); }
  assert.deepStrictEqual(out.map((x) => x[0]), ['phoneA', 'phoneB'], 'each phone once, not the computer');
  // B isn't shown (nor selected): its conversation is kept under its id.
  handlers['chat.conv'](conv([{ at: Date.now() - 1000, from: 'Ana', text: 'Hola' }], { key: 'b1' }), 'phoneB');
  handlers['chat.conv'](conv([{ at: Date.now() - 1000, from: 'x', text: 'from a pc' }], { key: 'pc1' }), 'pc');
  assert.deepStrictEqual(m.view(), [], 'A shows nothing of B');
  shown = 'phoneB';
  let mv = m.view();
  assert.deepStrictEqual(mv.map((x) => x.items[0].text), ['Hola'], 'B shows its own, nothing from the computer');
  assert.strictEqual(m.reply(mv[0].key, 'Hey'), true);
  assert.deepStrictEqual(out.at(-1), ['phoneB', { t: 'notif.reply', id: 'k1', text: 'Hey' }], 'the answer goes to B');
  // The switch off: every phone is told once.
  on = false;
  m.sync();
  assert.deepStrictEqual(out.slice(-2), [['phoneA', { t: 'chat.want', on: false }], ['phoneB', { t: 'chat.want', on: false }]]);
  // B goes: no Reply for it; back, it's told again.
  connected.delete('phoneB');
  for (const fn of peerFns.closed) fn('phoneB');
  assert.strictEqual(m.view()[0].reply, false);
  connected.add('phoneB');
  for (const fn of peerFns.welcome) fn('phoneB');
  assert.deepStrictEqual(out.at(-1), ['phoneB', { t: 'chat.want', on: false }]);
  m.stop();
  fs.rmSync(mdir, { recursive: true, force: true });
}

// Chat note expiry: a note older than the 30-day window is gone when the list is read, a newer one
// stays, and Clear All still clears what is left.
{
  const edir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-chats-expiry-'));
  const eon = {};
  const esent = [];
  const elink = { on: (ev, fn) => (eon[ev] = fn), send: (m) => esent.push(m), current: { deviceId: 'phone1' } };
  const e = new Chats({ link: elink, dir: edir, want: () => true });
  eon.welcome();
  eon['chat.conv'](conv([
    { at: Date.now() - 31 * DAY, from: 'Mum', text: 'old note' },
    { at: Date.now() - 1 * DAY, from: 'Mum', text: 'new note' },
    { from: 'Mum', text: 'undated' },
  ], { key: 'e1' }));
  const beforeRead = esent.length;
  assert.deepStrictEqual(e.view()[0].items.map((x) => x.text), ['new note', 'undated'], 'a note past the window is gone on read, a newer one and a note with no time stay');
  assert.strictEqual(esent.length, beforeRead, 'reading the list sends nothing to the phone');
  eon['chat.conv'](conv([{ at: Date.now() - 40 * DAY, from: 'Dad', text: 'older chat' }], { key: 'e2' }));
  assert.deepStrictEqual(e.view().map((x) => x.key), ['com.whatsapp|e1'], 'a chat whose notes all expired drops off the list');
  e.clear();
  assert.deepStrictEqual(e.view(), [], 'Clear All still clears the rest');
  // A phone whose only note is past the window: nothing kept it, and nothing runs after the process
  // exits, so a restart reads an empty list and Messages falls back to notifications.
  eon['chat.conv'](conv([{ at: Date.now() - 45 * DAY, from: 'X', text: 'long gone' }], { key: 'e3' }));
  e.stop();
  const eAgain = new Chats({ link: elink, dir: edir, want: () => true });
  assert.strictEqual(eAgain.view(), null, 'all expired: as if the phone never sent any');
  eAgain.stop();
  fs.rmSync(edir, { recursive: true, force: true });
}

fs.rmSync(dir, { recursive: true, force: true });
console.log('chats ok');
