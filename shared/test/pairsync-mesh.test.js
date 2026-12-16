// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/pairsync-mesh.js: the two-way switches per pair on the bus. Every device's pair is kept and told on
// its own session; the settings hold the pair of the device the pages show, and follow the selection;
// a change on the pages goes to that device only; a pair.sync from any device is kept for it.
// Run: node shared/test/pairsync-mesh.test.js
'use strict';

const assert = require('assert');
const { EventEmitter } = require('events');
const { FEATURES, VALUES } = require('../../mac/pairsync.js');
const { pairSyncMesh } = require('../pairsync-mesh.js');

const features = { clipboard: FEATURES.clipboard, audio: FEATURES.audio, cursor: FEATURES.cursor };
const values = { gestures: VALUES.gestures, keyboard: VALUES.keyboard, speed: VALUES.speed }; // speed: a phone's only
const settings = {
  clipboard: { send: true, receive: true }, audio: { send: true, receive: false }, kvm: { driveOther: true, beDriven: true, gestures: true, keyboard: true, speed: 1 },
  pairSync: { B: { clipboard: { out: false, in: true }, audio: { out: false, in: false }, cursor: { out: true, in: false }, values: { gestures: false } } },
};
const hub = new EventEmitter();
hub.selectedId = 'A';
const sent = [];
const on = new Map();
const welcomes = [];
const forgotten = [];
const bus = { on: (t, fn) => on.set(t, fn), onPeer: (ev, fn) => { if (ev === 'welcome') welcomes.push(fn); if (ev === 'forgotten') forgotten.push(fn); }, send: (id, m) => { sent.push([id, m]); return true; } };
const applied = [];
const roles = { A: 'guest', B: 'host', C: 'guest' };
const paired = [];
const ps = pairSyncMesh({
  bus, hub, features, values, settings: () => settings, save: () => {},
  setFeature: (f, dir, v) => { const [sec, key] = features[f][dir]; settings[sec][key] = v; applied.push(`${f}.${dir}=${v}`); },
  setValue: (k, v) => { const [sec, key] = values[k].path; settings[sec][key] = v; applied.push(`${k}=${v}`); },
  peerRole: (id) => roles[id], peerOs: () => 'win', onPair: (id) => paired.push(id),
});

// A (shown, our guest) connects: it is told its pair, the settings.
for (const fn of welcomes) fn('A');
assert.deepStrictEqual(sent.pop(), ['A', { t: 'pair.sync', all: { clipboard: { out: true, in: true }, audio: { out: true, in: false }, cursor: { out: true, in: true }, values: { gestures: true, keyboard: true } } }], 'speed is a phone’s only');
// B is our host: its {all} comes from it, and is kept for it (directions flipped to ours), not in the settings.
for (const fn of welcomes) fn('B');
assert.strictEqual(sent.length, 0, 'not the host for B: B tells');
on.get('pair.sync')({ all: { clipboard: { out: true, in: false }, values: { gestures: false } } }, 'B');
assert.deepStrictEqual(settings.pairSync.B.clipboard, { out: false, in: true }, 'B’s out (true) is our in');
assert.strictEqual(settings.clipboard.send, true, 'the settings stay A’s');
assert.deepStrictEqual(paired, ['A', 'B'], 'A’s first pair (the settings) kept when it connected, then B’s');

// The pages change A's switch: A is told, the pair kept; B isn't.
settings.audio.receive = true;
ps.check();
assert.deepStrictEqual(sent, [['A', { t: 'pair.sync', feature: 'audio', dir: 'in', on: true }]]);
assert.deepStrictEqual(settings.pairSync.A.audio, { out: true, in: true });
sent.length = 0;
ps.check();
assert.strictEqual(sent.length, 0, 'nothing new: nothing sent');

// The pointer crosses to B: the settings take B's pair (with their side effects), nothing goes back out.
hub.selectedId = 'B';
hub.emit('selected', 'B');
assert.deepStrictEqual(applied.sort(), ['audio.in=false', 'audio.out=false', 'clipboard.out=false', 'cursor.in=false', 'gestures=false'].sort());
assert.deepStrictEqual([settings.clipboard.send, settings.audio.send, settings.kvm.beDriven, settings.kvm.gestures], [false, false, false, false]);
ps.check();
assert.strictEqual(sent.length, 0, 'mirrored, not changed: nothing told');
// Back to A: its own pair, as it was.
hub.selectedId = 'A';
hub.emit('selected', 'A');
assert.deepStrictEqual([settings.clipboard.send, settings.audio.send, settings.audio.receive, settings.kvm.beDriven], [true, true, true, true]);

// A pair.sync from the shown device goes into the settings at once; from another, it's only kept.
on.get('pair.sync')({ feature: 'clipboard', dir: 'out', on: false }, 'A'); // A stops sending us its clipboard: our in
assert.strictEqual(settings.clipboard.receive, false);
on.get('pair.sync')({ key: 'keyboard', value: false }, 'B');
assert.strictEqual(settings.pairSync.B.values.keyboard, false);
assert.strictEqual(settings.kvm.keyboard, true, 'B isn’t shown');
on.get('pair.sync')({ key: 'speed', value: 2 }, 'B');
assert.strictEqual(settings.pairSync.B.values.speed, undefined, 'not a phone: no speed');
// A device met for the first time when selected: the settings are its pair.
hub.selectedId = 'C';
hub.emit('selected', 'C');
assert.deepStrictEqual(settings.pairSync.C.clipboard, { out: true, in: false });
// Forget: that device's kept pair and its pending ask go; a late pair.sync cannot write them back,
// and the next pairing of the same id is welcomed with the defaults, not the old grants.
roles.D = 'guest';
settings.pairSync.D = { clipboard: { out: true, in: false }, values: { gestures: false } };
settings.pairAsk.D = { terminal: 1 };
sent.length = 0;
for (const fn of forgotten) fn('D');
assert.strictEqual(settings.pairSync.D, undefined, 'the kept pair is gone');
assert.strictEqual(settings.pairAsk.D, undefined, 'the pending ask is gone');
on.get('pair.sync')({ feature: 'clipboard', dir: 'out', on: false }, 'D'); // in flight at Forget
assert.strictEqual(settings.pairSync.D, undefined, 'a late pair.sync does not write it back');
for (const fn of welcomes) fn('D');
const welcome = sent.pop();
assert.strictEqual(welcome[0], 'D');
assert.deepStrictEqual(welcome[1].all.clipboard, { out: settings.clipboard.send, in: settings.clipboard.receive }, 'the new pairing gets the settings, not the old pair');
assert.strictEqual(welcome[1].all.values.gestures, true, 'nor its old value');

// A Forget that leaves the other direction paired keeps the pair, and that direction's session,
// which may be the live one, goes on syncing.
roles.E = 'guest';
settings.pairSync.E = { clipboard: { out: true, in: false }, values: {} };
for (const fn of forgotten) fn('E', { dropPair: false });
assert.ok(settings.pairSync.E, 'the pair is kept while the other direction is paired');
on.get('pair.sync')({ feature: 'clipboard', dir: 'out', on: true }, 'E');
assert.strictEqual(settings.pairSync.E.clipboard.in, true, 'its live session still changes the pair');
sent.length = 0;
for (const fn of welcomes) fn('E'); // the next welcome
assert.deepStrictEqual(sent.pop()[1].all.clipboard, { out: true, in: true }, 'and the next one starts from it');
// A pairing made now starts with the guarded switches off; a proved renewal keeps them, also for a
// device that is not the one shown (its welcome comes before any selection).
{
  const features2 = { terminal: FEATURES.terminal, audio: FEATURES.audio, clipboard: FEATURES.clipboard };
  const settings2 = {
    clipboard: { send: true, receive: true }, audio: { send: true, receive: true },
    terminal: { allowPc: true, connectPc: true }, kvm: {}, pairSync: {},
  };
  const hub2 = new EventEmitter();
  hub2.selectedId = 'A';
  hub2.sessions = new Map();
  const welcomes2 = [];
  const sent2 = [];
  const bus2 = { on() {}, onPeer: (ev, fn) => { if (ev === 'welcome') welcomes2.push(fn); }, send: (id, m) => { sent2.push([id, m]); return true; } };
  const ps2 = pairSyncMesh({
    bus: bus2, hub: hub2, features: features2, values: {}, settings: () => settings2, save() {},
    setFeature: (f, dir, v) => { const [sec, key] = features2[f][dir]; settings2[sec][key] = v; },
    setValue() {}, peerRole: () => 'guest', peerOs: () => 'win',
  });

  // A new manual pairing under an id that was allowed in before: nothing that lets it in survives,
  // in the saved pair and, when it is shown, in the settings too.
  settings2.pairSync.B = { terminal: { out: true, in: true }, audio: { out: true, in: true } };
  ps2._paired({ id: 'B', lifetime: 'life-B' });
  assert.deepStrictEqual(settings2.pairSync.B.terminal, { out: false, in: false }, 'saved: the guarded switches are off');
  hub2.emit('selected', 'B');
  assert.strictEqual(settings2.terminal.allowPc, false, 'shown: the settings are off too');
  hub2.emit('selected', 'A');

  // A proved renewal of a device that is not shown keeps its pair, after two grants too.
  settings2.pairSync.C = { terminal: { out: true, in: false }, values: {}, lifetime: 'life-C' };
  hub2.sessions.set('C', { pairId: 'life-C' });
  ps2._paired({ id: 'C', lifetime: 'life-C2', provedFrom: 'life-C' });
  ps2._paired({ id: 'C', lifetime: 'life-C3', provedFrom: 'life-C2' });
  assert.strictEqual(settings2.pairSync.C.provedFrom, 'life-C', 'the first proof is kept until a welcome uses it');
  sent2.length = 0;
  for (const fn of welcomes2) fn('C');
  assert.deepStrictEqual(settings2.pairSync.C.terminal, { out: true, in: false }, 'not shown: the proved renewal keeps its switches');
  const all = sent2.find(([id, m]) => id === 'C' && m.all);
  assert.ok(all, 'its pair is sent');
  assert.strictEqual(all[1].all.terminal.out, true, 'and the guest is not told they are off');

  // An unproved renewal: the proof names an old lifetime, the session a new one. It is fresh.
  settings2.pairSync.G = { terminal: { out: true }, values: {}, lifetime: 'life-G' };
  hub2.sessions.set('G', { pairId: 'life-G-new' });
  ps2._paired({ id: 'G', lifetime: 'life-G-new', provedFrom: 'life-G' });
  sent2.length = 0;
  for (const fn of welcomes2) fn('G');
  const allG = sent2.find(([id, m]) => id === 'G' && m.all);
  assert.ok(allG, 'G’s pair is sent');
  assert.strictEqual(allG[1].all.terminal.out, false, 'a proof for another lifetime does not keep it');
}

console.log('pairsync-mesh: ok');
