// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/outbox.js: files sent while away go to the device last connected when it's back (not to
// another one), paused ones wait for Resume, a cut-off batch's rest goes again with cont, files gone
// meanwhile are skipped, Keep files to send off keeps nothing, old ones are dropped, a restart keeps them.
// Run with: node shared/test/outbox.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Outbox } = require('../outbox.js');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-outbox-'));
const a = path.join(dir, 'a.txt');
const b = path.join(dir, 'b.txt');
fs.writeFileSync(a, 'a');
fs.writeFileSync(b, 'bb');
const file = path.join(dir, 'outbox.json');

let peer = null;
let hours = 24;
let now = 1e12;
const sent = [];
let accept = true;
const make = () => new Outbox({ file, hours: () => hours, peer: () => peer, now: () => now, send: (e) => { if (!accept) return false; sent.push(e); return true; } });

let o = make();
// Never connected: nothing to keep it for.
assert.strictEqual(o.add([a]), null);
// Never connected, but paired: kept for the paired one (just updated).
{
  const o2 = new Outbox({ hours: () => 24, peer: () => null, paired: () => ({ id: 'mac1', name: 'Studio Mac' }), now: () => now, send: () => true });
  assert.strictEqual(o2.add([a]), 'queued');
  assert.strictEqual(o2.view[0].peerName, 'Studio Mac');
}
// Connected: it simply goes.
peer = { id: 'pc1', name: 'Studio' };
o.connected();
assert.strictEqual(o.add([a]), 'sent');
assert.deepStrictEqual(sent.pop().paths, [a]);
// Away: kept for Studio.
peer = null;
assert.strictEqual(o.add([a, b]), 'queued');
assert.deepStrictEqual(o.view.map((e) => [e.state, e.files, e.peerName]), [['waiting', 2, 'Studio']]);
// Another device connects: not for it.
peer = { id: 'phone', name: 'Pixel' };
o.connected();
assert.strictEqual(sent.length, 0);
assert.strictEqual(o.view.length, 1);
// Studio is back: it goes, and a file deleted meanwhile is skipped.
fs.rmSync(b);
peer = { id: 'pc1', name: 'Studio' };
o.connected();
assert.strictEqual(sent.length, 1);
assert.deepStrictEqual(sent.pop().paths, [a]);
assert.strictEqual(o.view.length, 0);
fs.writeFileSync(b, 'bb');

// Paused: waits for Resume even while connected; the rest goes with cont.
const id = o.keep([{ path: a, rel: 'F/a.txt', size: 1 }, { path: b, rel: 'F/b.txt', size: 2 }], { why: 'paused', cont: 'batch1', name: 'F' });
o.flush();
assert.strictEqual(sent.length, 0);
assert.strictEqual(o.view[0].state, 'paused');
assert.ok(o.resume(id));
assert.strictEqual(sent.length, 1);
assert.strictEqual(sent[0].cont, 'batch1');
assert.deepStrictEqual(sent.pop().list.map((f) => f.rel), ['F/a.txt', 'F/b.txt']);

// Cut off: goes again on reconnect; the sender can't right now: it stays.
peer = null;
o.keep([{ path: a, rel: 'G/a.txt', size: 1 }], { why: 'cut', cont: 'batch2', peer: { id: 'pc1', name: 'Studio' } });
peer = { id: 'pc1', name: 'Studio' };
accept = false;
o.connected();
assert.strictEqual(o.view.length, 1);
accept = true;
// A restart keeps it.
o = make();
assert.strictEqual(o.view.length, 1);
assert.strictEqual(o.last.name, 'Studio');
o.connected();
assert.strictEqual(sent.pop().cont, 'batch2');
assert.strictEqual(o.view.length, 0);

// Too old: dropped.
peer = null;
o.add([a]);
now += 25 * 3600 * 1000;
assert.strictEqual(o.view.length, 0);
// Remove.
o.add([a]);
o.remove(o.view[0].id);
assert.strictEqual(o.view.length, 0);
// Keep files to send off: nothing kept (a pause still is: the user asked for it).
hours = 0;
peer = null;
assert.strictEqual(o.add([a]), null);
assert.strictEqual(o.keep([{ path: a, rel: 'a.txt', size: 1 }], { why: 'cut', cont: 'x' }), null);
const paused = o.keep([{ path: a, rel: 'paused-a.txt', size: 1 }, { path: b, rel: 'paused-b.txt', size: 2 }], { why: 'paused', cont: 'batch3' });
assert.ok(paused);
assert.strictEqual(o.view.length, 1);
const pausedAt = o.view[0].at;
const sentBefore = sent.length;

// Resume with no device connected: it stays paused as it was, and nothing is sent on its own.
assert.strictEqual(o.resume(paused), false);
assert.deepStrictEqual(o.view.map((e) => [e.state, e.at]), [['paused', pausedAt]]);

// Another device connected: not the one this entry is for, so Resume still does nothing.
peer = { id: 'phone', name: 'Pixel' };
o.connected();
assert.strictEqual(o.resume(paused), false);
assert.deepStrictEqual(o.view.map((e) => [e.state, e.at]), [['paused', pausedAt]]);
assert.strictEqual(sent.length, sentBefore);

// Its own device is back but the sender can't take it: still paused, still nothing lost.
peer = { id: 'pc1', name: 'Studio' };
o.connected();
accept = false;
assert.strictEqual(o.resume(paused), false);
assert.deepStrictEqual(o.view.map((e) => [e.state, e.at]), [['paused', pausedAt]]);
assert.strictEqual(sent.length, sentBefore);

// Accepted: Resume delivers it once to its own device, and only then is it removed.
// A file gone meanwhile is skipped, as on a normal flush.
fs.rmSync(b);
accept = true;
assert.strictEqual(o.resume(paused), true);
assert.strictEqual(sent.length, sentBefore + 1);
const resumed = sent.pop();
assert.strictEqual(resumed.cont, 'batch3');
assert.deepStrictEqual(resumed.list.map((f) => f.rel), ['paused-a.txt']);
assert.strictEqual(o.view.length, 0);
fs.writeFileSync(b, 'bb');

// A sender that resumes the same entry again while sending it must not send a second copy.
{
  const once = [];
  let reentered = null;
  const o2 = new Outbox({ hours: () => 0, peer: () => ({ id: 'pc1', name: 'Studio' }), now: () => now, send: (e) => { once.push(e); if (reentered === null) reentered = o2.resume(e.id); return true; } });
  const id2 = o2.keep([{ path: a, rel: 'again.txt', size: 1 }], { why: 'paused', cont: 'batch4' });
  assert.strictEqual(o2.resume(id2), true);
  assert.strictEqual(once.length, 1);
  assert.strictEqual(reentered, false);
  assert.strictEqual(o2.view.length, 0);
}

// Keep files to send off off: a pause still waits a week at most, and Resume at that deadline
// drops it instead of sending it, even to its own connected device (no view needed first).
{
  let t = 1e12;
  const late = [];
  const o3 = new Outbox({ hours: () => 0, peer: () => ({ id: 'pc1', name: 'Studio' }), now: () => t, send: (e) => { late.push(e); return true; } });
  const id3 = o3.keep([{ path: a, rel: 'late.txt', size: 1 }], { why: 'paused', cont: 'batch6' });
  t += 7 * 86400000; // exactly the week
  assert.strictEqual(o3.resume(id3), false);
  assert.strictEqual(late.length, 0);
  assert.strictEqual(o3.entries.length, 0);
}
// A millisecond before it, Resume still delivers it once.
{
  let t = 1e12;
  const edge = [];
  const o4 = new Outbox({ hours: () => 0, peer: () => ({ id: 'pc1', name: 'Studio' }), now: () => t, send: (e) => { edge.push(e); return true; } });
  const id4 = o4.keep([{ path: a, rel: 'edge.txt', size: 1 }], { why: 'paused', cont: 'batch7' });
  t += 7 * 86400000 - 1;
  assert.strictEqual(o4.resume(id4), true);
  assert.strictEqual(edge.length, 1);
}

// A paused entry with Keep files to send off still waits a week, then is dropped.
assert.ok(o.keep([{ path: a, rel: 'week.txt', size: 1 }], { why: 'paused', cont: 'batch5' }));
now += 8 * 86400000; // … for a week
assert.strictEqual(o.view.length, 0);

// Upgrade: the last record was saved before pairing, but that device is still paired. Its current
// stored credential proves the destination of a NEW send, so the entry carries that pairing and
// goes when the same pairing connects.
{
  const legacy = path.join(dir, 'legacy-proven.json');
  fs.writeFileSync(legacy, JSON.stringify({ entries: [], last: { id: 'pc1', name: 'Studio' } }));
  let current = null;
  const got = [];
  const o5 = new Outbox({ file: legacy, hours: () => 24, peer: () => current, pairOf: (id) => (id === 'pc1' ? 'pair-current' : ''), now: () => now, send: (e) => { got.push(e); return true; } });
  assert.strictEqual(o5.add([a]), 'queued', 'the still-paired device takes a new send');
  assert.strictEqual(o5.entries[0].pair, 'pair-current', 'with the pairing the store proves now');
  current = { id: 'pc1', name: 'Studio', pair: 'pair-current' };
  o5.connected();
  assert.strictEqual(got.length, 1, 'and it goes to that same pairing');
  assert.strictEqual(o5.view.length, 0);
}
// The device is no longer paired: nothing is promised, and the stale last record stops saying it will go.
{
  const legacy = path.join(dir, 'legacy-unproven.json');
  fs.writeFileSync(legacy, JSON.stringify({ entries: [], last: { id: 'pc1', name: 'Studio' } }));
  const o6 = new Outbox({ file: legacy, hours: () => 24, peer: () => null, pairOf: () => '', now: () => now, send: () => true });
  assert.strictEqual(o6.add([a]), null, 'an unproven destination is not promised a delivery');
  assert.strictEqual(o6.last, null, 'and it is no longer where files sent while away wait');
}

// Resume reports success only for the lifetime that holds the device now.
{
  const sent = [];
  const o7 = new Outbox({ hours: () => 24, peer: () => ({ id: 'A', name: 'A', pair: 'pair-b' }), now: () => now, send: (e) => { sent.push(e); return true; } });
  o7.entries.push({ id: 'p', state: 'paused', paths: [a], peer: 'A', pair: 'pair-a', at: now });
  assert.strictEqual(o7.resume('p'), false, 'another lifetime holds the id: no success');
  assert.strictEqual(o7.entries[0].state, 'paused', 'and it stays visibly waiting');
  assert.deepStrictEqual(sent, [], 'nothing is sent');
  o7.entries[0].pair = 'pair-b';
  assert.strictEqual(o7.resume('p'), true, 'its own lifetime resumes');
  assert.strictEqual(sent.length, 1);
}


// A one-direction Forget drops only that direction's waiting files: entries carry their own
// pairing lifetime. An entry with no lifetime cannot be told apart and goes.
{
  const o8 = new Outbox({ hours: () => 24, peer: () => null, now: () => now, send: () => true });
  o8.entries.push(
    { id: 'host-1', state: 'waiting', paths: [a], peer: 'A', pair: 'pair-host', at: now },
    { id: 'guest-1', state: 'waiting', paths: [a], peer: 'A', pair: 'pair-guest', at: now },
    { id: 'old-1', state: 'waiting', paths: [a], peer: 'A', at: now },
  );
  o8.forgetDevice('A', 'pair-host');
  assert.deepStrictEqual(o8.entries.map((e) => e.id), ['guest-1'],
    'the other direction stays; an entry with no lifetime cannot be told apart and goes');
}

// A tagged `last` whose lifetime no saved record can open any more is not promised a delivery.
{
  const legacy = path.join(dir, 'legacy-unknown.json');
  fs.writeFileSync(legacy, JSON.stringify({ entries: [], last: { id: 'pc1', name: 'Studio', pair: 'pair-gone' } }));
  const o9 = new Outbox({ file: legacy, hours: () => 24, peer: () => null, pairOf: () => 'pair-gone', pairKnown: (id, pair) => id === 'pc1' && pair === 'pair-now', now: () => now, send: () => true });
  assert.strictEqual(o9.add([a]), null, 'the store does not know that lifetime: not promised');
  assert.strictEqual(o9.last, null, 'and the stale last is no longer where files wait');
}
{
  const legacy = path.join(dir, 'legacy-known.json');
  fs.writeFileSync(legacy, JSON.stringify({ entries: [], last: { id: 'pc1', name: 'Studio', pair: 'pair-now' } }));
  const o9 = new Outbox({ file: legacy, hours: () => 24, peer: () => null, pairOf: () => 'pair-now', pairKnown: (id, pair) => id === 'pc1' && pair === 'pair-now', now: () => now, send: () => true });
  assert.strictEqual(o9.add([a]), 'queued', 'a lifetime the store knows is promised');
}

// Files saved by 168 carry no lifetime: exactly one saved record stamps them once, and they go to
// it; with no record they are not stamped and stay waiting, as before.
{
  const legacy = path.join(dir, 'legacy-stamp.json');
  fs.writeFileSync(legacy, JSON.stringify({ entries: [
    { id: 'e1', state: 'waiting', paths: [a], peer: 'pc1', peerName: 'Studio', at: now },
    { id: 'e2', state: 'waiting', paths: [a], peer: 'pc1', pair: 'pair-kept', at: now },
  ], last: null }));
  let current = null;
  const got = [];
  const o10 = new Outbox({ file: legacy, hours: () => 24, peer: () => current, now: () => now, send: (e) => { got.push(e); return true; } });
  o10.stampSaved((id) => (id === 'pc1' ? 'pair-current' : ''));
  assert.deepStrictEqual(o10.entries.map((e) => e.pair), ['pair-current', 'pair-kept'], 'stamped once; an entry that has one keeps it');
  current = { id: 'pc1', name: 'Studio', pair: 'pair-current' };
  o10.connected();
  assert.deepStrictEqual(got.map((e) => e.id), ['e1'], 'the stamped entry goes to that pairing; the other waits for its own');
}
{
  const legacy = path.join(dir, 'legacy-nostamp.json');
  fs.writeFileSync(legacy, JSON.stringify({ entries: [{ id: 'e3', state: 'waiting', paths: [a], peer: 'pc1', at: now }], last: null }));
  const o11 = new Outbox({ file: legacy, hours: () => 24, peer: () => ({ id: 'pc1', name: 'S', pair: 'pair-current' }), now: () => now, send: () => true });
  o11.stampSaved(() => '');
  assert.strictEqual(o11.entries[0].pair, undefined, 'no record: nothing is guessed');
  o11.connected();
  assert.strictEqual(o11.entries.length, 1, 'and it stays waiting');
}

fs.rmSync(dir, { recursive: true, force: true });
console.log('outbox: ok');
