// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/pairsync-mesh.js: the two-way switches per pair on the bus. Every device's pair is kept and told on
// its own session; the settings hold the pair of the device the pages show, and follow the selection;
// a change on the pages goes to that device only; a pair.sync from any device is kept for it. With nothing
// connected an off is every paired device's and holds when one comes back; an on is only for the devices that had
// it on before and the device shown last. A device's own switch set while it is away is told when it is back.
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
const bus = { on: (t, fn) => on.set(t, fn), onPeer: (ev, fn) => ev === 'welcome' && welcomes.push(fn), send: (id, m) => { sent.push([id, m]); return true; } };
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
// ---- a switch changed with nothing connected ----
// Two real ends, X and Y, on a wire the test runs: frames wait in `wire` and are delivered in turn.
const { consent } = require('../consent.js');
const FX = { clipboard: FEATURES.clipboard, notifs: FEATURES.notifs, apps: FEATURES.apps, audio: FEATURES.audio, cursor: FEATURES.cursor, terminal: FEATURES.terminal, files: FEATURES.files };
const VX = { gestures: VALUES.gestures, keyboard: VALUES.keyboard, speed: VALUES.speed, pace: VALUES.pace };
const clone = (o) => JSON.parse(JSON.stringify(o));
const PAIR_ON = () => ({
  clipboard: { out: true, in: true }, notifs: { out: true, in: true }, apps: { out: true, in: true }, audio: { out: true, in: true },
  cursor: { out: true, in: true }, terminal: { out: true, in: true }, files: { in: true }, values: { gestures: true, keyboard: true, pace: 'fast' },
});
const flatOn = (pairs) => ({
  clipboard: { send: true, receive: true }, notifs: { send: true, receive: true }, apps: { offer: true }, papps: { on: true }, audio: { send: true, receive: true },
  kvm: { driveOther: true, beDriven: true, gestures: true, keyboard: true, speed: 1 }, terminal: { allowPc: true, connectPc: true }, files: { acceptDrops: true },
  sharing: { pace: 'fast' }, pairSync: pairs,
});
const flip = (s, f, dir, v) => { const [sec, key] = FX[f][dir]; s[sec][key] = v; };

function end(id, settings, peers) { // peers: [{id, os}] paired; role(peer) = what the peer is to us
  const n = { id, settings, wire: [], subs: {}, roles: {}, hub: new EventEmitter() };
  n.hub.selectedId = null;
  n.hub.peers = () => peers.map((p) => ({ ...p }));
  n.start = () => { // again on the saved settings: a restart
    n.settings = clone(n.settings);
    n.subs = { welcome: [], forgotten: [] };
    n.hub.removeAllListeners();
    n.ps = pairSyncMesh({
      bus: { on: (t, fn) => { n.heard = fn; }, onPeer: (ev, fn) => (n.subs[ev] = n.subs[ev] || []).push(fn), send: (to, m) => n.send(to, m) },
      hub: n.hub, features: FX, values: VX, settings: () => n.settings, save: () => {},
      setFeature: (f, dir, v) => { flip(n.settings, f, dir, v); n.ps.check(); },
      setValue: (k, v) => { const [sec, key] = VX[k].path; n.settings[sec][key] = v; n.ps.check(); },
      peerRole: (pid) => n.roles[pid] || null, peerOs: () => 'mac', onPair: () => {},
    });
    n.consent = consent({ features: FX, settings: () => n.settings, selectedId: () => n.hub.selectedId, send: (to, m) => n.send(to, m) });
  };
  n.send = (to, m) => { // as Session.send: false when the device isn't connected
    if (!n.roles[to] || n.dead) return false;
    n.wire.push([to, clone(m)]);
    return true;
  };
  n.down = (pid, next = null) => { // hub.js _down
    delete n.roles[pid];
    if (n.hub.selectedId === pid) n.select(next);
  };
  n.up = (pid, role) => { // hub.js _up: welcome, then selected when nothing is
    n.roles[pid] = role;
    for (const fn of n.subs.welcome) fn(pid);
    if (!n.hub.selectedId) n.select(pid);
  };
  n.select = (pid) => { n.hub.selectedId = pid; n.hub.emit('selected', pid); };
  n.set = (f, dir, v) => { flip(n.settings, f, dir, v); n.ps.check(); };
  n.start();
  return n;
}

// X and Y, both on for each other, X's switches changed while they are apart; `dials`: who dials on the way back.
function apart(dials, edit) {
  const x = end('X', flatOn({ Y: PAIR_ON() }), [{ id: 'Y', os: 'mac' }]);
  const y = end('Y', flatOn({ X: PAIR_ON() }), [{ id: 'X', os: 'mac' }]);
  edit(x, y);
  const [xRole, yRole] = dials === 'X' ? ['host', 'guest'] : ['guest', 'host']; // what the other one is to it
  x.up('Y', xRole);
  y.up('X', yRole);
  let frames = 0;
  while (x.wire.length || y.wire.length) {
    assert.ok(++frames < 40, 'the two ends stop talking');
    const [n, other] = x.wire.length ? [x, y] : [y, x];
    const [, m] = n.wire.shift();
    other.heard(m, n.id);
  }
  x.ps.check(); y.ps.check();
  assert.strictEqual(x.wire.length + y.wire.length, 0, 'and have agreed');
  return { x, y, frames };
}

for (const dials of ['X', 'Y']) {
  // Every switch, off then: stays off at both ends, whoever dials; the others are left alone.
  for (const [f, d] of Object.entries(FX)) for (const dir of Object.keys(d)) {
    const { x, y } = apart(dials, (n) => n.set(f, dir, false));
    assert.strictEqual(x.consent.get('Y', f, dir), false, `${dials} dials: ${f}.${dir} is still off`);
    assert.strictEqual(x.settings.pairSync.Y[f][dir], false, `${dials} dials: ${f}.${dir} kept`);
    const back = dir === 'out' ? 'in' : 'out';
    if (FX[f][back]) {
      assert.strictEqual(y.consent.get('X', f, back), false, `${dials} dials: ${f}.${dir}, the other end follows`);
      assert.strictEqual(x.consent.get('Y', f, back), true, 'the other direction as it was');
    }
    assert.ok(!Object.keys(x.settings.pairAway).length && !Object.keys(y.settings.pairAway).length, 'nothing left to tell');
  }
  // On, from a pair that was off: Y is the device shown last, so it is Y's.
  {
    const { x, y } = apart(dials, (a, b) => {
      a.settings.pairSync.Y.clipboard.out = false; b.settings.pairSync.X.clipboard.in = false;
      a.settings.clipboard.send = false; a.start();
      a.up('Y', 'guest'); a.down('Y'); a.wire.length = 0;
      a.set('clipboard', 'out', true);
    });
    assert.strictEqual(x.consent.get('Y', 'clipboard', 'out'), true, `${dials} dials: Send on is on`);
    assert.strictEqual(y.consent.get('X', 'clipboard', 'in'), true, 'and there');
  }
  // Off and on again is no change: on, but an off the other person chose meanwhile stands when it tells.
  assert.strictEqual(apart(dials, (n) => { n.set('clipboard', 'out', false); n.set('clipboard', 'out', true); }).x.settings.clipboard.send, true);
  // Sound and Terminal too: the off is undone by the on.
  for (const f of ['audio', 'terminal']) {
    assert.strictEqual(apart(dials, (n) => { n.set(f, 'out', false); n.set(f, 'out', true); }).x.consent.get('Y', f, 'out'), true, `${f} off and on again`);
  }
  // A shared value (Share Keyboard) the same.
  {
    const { x, y } = apart(dials, (n) => { n.settings.kvm.keyboard = false; n.ps.check(); });
    assert.deepStrictEqual([x.settings.kvm.keyboard, y.settings.kvm.keyboard], [false, false], `${dials} dials: Share Keyboard off`);
  }
  // The app restarts before the device is back; the change came just before the device did (no check yet).
  assert.strictEqual(apart(dials, (n) => { n.set('clipboard', 'out', false); n.start(); }).x.settings.clipboard.send, false, `${dials} dials: off over a restart`);
  {
    const { x, y } = apart(dials, (n) => flip(n.settings, 'clipboard', 'out', false));
    assert.deepStrictEqual([x.settings.clipboard.send, y.settings.clipboard.receive], [false, false], `${dials} dials: off with the push still queued`);
  }
  // Both ends changed something: both offs hold.
  {
    const { x, y } = apart(dials, (a, b) => { a.set('clipboard', 'out', false); b.set('notifs', 'out', false); });
    assert.deepStrictEqual([x.settings.clipboard.send, x.settings.notifs.receive, y.settings.clipboard.receive, y.settings.notifs.send], [false, false, false, false]);
  }
  // Nothing changed: nothing but the host's {all} is said.
  assert.strictEqual(apart(dials, () => {}).frames, 1);
}

// After the off was told, the other person's own later switch is followed as ever.
{
  const { x } = apart('X', (n) => n.set('clipboard', 'out', false));
  x.heard({ feature: 'clipboard', dir: 'in', on: true }, 'Y');
  assert.strictEqual(x.settings.clipboard.send, true);
}
// An off that was chosen for the device anew since (an answer of its own, Direct mode) isn't said over it.
{
  const { x } = apart('X', (n) => { n.set('clipboard', 'out', false); n.settings.pairSync.Y.clipboard.out = true; });
  assert.strictEqual(x.settings.clipboard.send, true);
}

// Every paired device, not just the one that comes back first; one without a pair yet too. Turning Sound or
// Terminal on with nothing connected is nobody's: each is turned on for one device only.
{
  const x = end('X', flatOn({ Y: PAIR_ON(), Z: { clipboard: { out: true }, terminal: { out: false }, audio: { out: false } } }), [{ id: 'Y', os: 'mac' }, { id: 'Z', os: 'mac' }, { id: 'N', os: 'mac' }, { id: 'F', os: 'android' }]);
  x.settings.terminal.allowPc = false; x.settings.audio.send = false; x.start(); // as Z left them
  x.set('clipboard', 'out', false);
  for (const id of ['Y', 'Z', 'N', 'F']) assert.strictEqual(x.consent.get(id, 'clipboard', 'out'), false, id);
  assert.strictEqual(x.consent.get('N', 'terminal', 'in'), false, 'a first pair starts closed');
  x.set('terminal', 'out', true); x.set('audio', 'out', true);
  for (const id of ['Z', 'N']) for (const f of ['terminal', 'audio']) assert.strictEqual(x.consent.get(id, f, 'out'), false, `${f} isn’t turned on for ${id}`);
  x.settings.kvm.speed = 2; x.ps.check();
  assert.strictEqual(x.settings.pairSync.F.values.speed, 2, 'the phone’s');
  assert.strictEqual(x.settings.pairSync.Y.values.speed, undefined, 'not a computer’s');
  // Y is back and shown; Z's off holds when it comes and is told.
  x.up('Y', 'host');
  x.wire.length = 0;
  x.up('Z', 'host');
  x.heard({ all: { clipboard: { out: true, in: true } } }, 'Z');
  assert.strictEqual(x.settings.pairSync.Z.clipboard.out, false);
  assert.deepStrictEqual(x.wire, [['Z', { t: 'pair.sync', feature: 'clipboard', dir: 'out', on: false }]]);
  // With a device shown, a change is that device's alone.
  x.set('notifs', 'out', false);
  assert.strictEqual(x.consent.get('N', 'notifs', 'out'), true);
  // Forgotten: nothing is kept to say to it.
  assert.ok(x.settings.pairAway.N);
  for (const fn of x.subs.forgotten) fn('N');
  assert.ok(!x.settings.pairAway.N);
}

// ---- an on with nothing connected is only for the devices that had it on, and the one shown last ----
const EACH = Object.entries(FX).flatMap(([f, d]) => Object.keys(d).map((dir) => [f, dir]));
const FRESH = ['audio', 'terminal'];
const MACS = ['B', 'C', 'D'].map((id) => ({ id, os: 'mac' }));
const without = (f, dir) => { const p = PAIR_ON(); p[f][dir] = false; return p; };
// B has the switch off by itself, C and D have it on; C was shown last, then everything went away.
function threeAway(f, dir, pairs = {}) {
  const x = end('X', flatOn({ B: without(f, dir), C: PAIR_ON(), D: PAIR_ON(), ...pairs }), MACS);
  x.up('C', 'guest');
  x.down('C');
  x.wire.length = 0;
  return x;
}
const has = (x, f, dir) => Object.fromEntries(MACS.map(({ id }) => [id, x.consent.get(id, f, dir)]));
const onsFor = (x, id) => Object.entries(x.settings.pairAway[id] || {}).filter(([, v]) => v.on === true).map(([k]) => k);

for (const [f, dir] of EACH) for (const restart of [false, true]) {
  const name = `${f}.${dir}${restart ? ' over restarts' : ''}`;
  const step = (x, v) => { x.set(f, dir, v); if (restart) x.start(); };
  const x = threeAway(f, dir);
  if (restart) x.start();
  step(x, false);
  assert.deepStrictEqual(has(x, f, dir), { B: false, C: false, D: false }, `${name}: off is every device's`);
  step(x, true);
  assert.deepStrictEqual(has(x, f, dir), { B: false, C: true, D: true }, `${name}: off and on again leaves B off`);
  assert.strictEqual(x.settings.pairAway.B, undefined, `${name}: nothing waits for B`);
  // However often, and whoever comes back in whatever way: B is told off and stays off.
  for (const v of [false, true, false, false, true, true]) step(x, v);
  assert.deepStrictEqual(has(x, f, dir), { B: false, C: true, D: true }, `${name}: again and again`);
  for (const role of ['guest', 'host']) {
    x.up('B', role);
    x.heard({ all: { [f]: { in: false, out: false } } }, 'B');
    assert.strictEqual(x.consent.get('B', f, dir), false, `${name}: B back as ${role}`);
    assert.ok(!x.wire.some(([to, m]) => to === 'B' && m.feature === f && m.on), `${name}: B isn't told on`);
    x.down('B');
  }

  // One on, from off everywhere: the device shown last. Sound and Terminal: nobody's.
  const off = () => without(f, dir);
  const y = end('X', flatOn({ B: off(), C: off(), D: PAIR_ON() }), MACS);
  y.up('C', 'guest'); y.down('C');
  assert.strictEqual(FX[f][dir] && y.consent.flat(f, dir), false);
  if (restart) y.start();
  step(y, true);
  assert.deepStrictEqual(has(y, f, dir), { B: false, C: !FRESH.includes(f), D: true }, `${name}: one on`);
  assert.deepStrictEqual(onsFor(y, 'B'), [], `${name}: nothing on waits for B`);
}

// The app was quit with C connected: C is still the device shown last. A device never met isn't turned on.
{
  const x = end('X', flatOn({ B: without('clipboard', 'out'), C: without('clipboard', 'out') }), [...MACS, { id: 'N', os: 'mac' }]);
  x.up('B', 'guest'); x.up('C', 'guest'); x.select('C');
  x.roles = {}; x.hub.selectedId = null; x.start();
  x.set('clipboard', 'out', true);
  assert.deepStrictEqual(['B', 'C', 'N'].map((id) => x.consent.get(id, 'clipboard', 'out')), [false, true, false]);
  assert.strictEqual(x.settings.pairAway.N, undefined);
}
// The settings aren't the last device's any more (another one used them in Direct mode): the on isn't its.
{
  const x = threeAway('clipboard', 'out', { C: without('clipboard', 'out') });
  x.settings.clipboard.send = true; x.start(); // left on by another device
  x.set('clipboard', 'out', false); x.start(); x.set('clipboard', 'out', true);
  assert.strictEqual(x.consent.get('C', 'clipboard', 'out'), false);
}
// Forgotten: not the device shown last any more.
{
  const x = threeAway('clipboard', 'out', { C: without('clipboard', 'out') });
  for (const fn of x.subs.forgotten) fn('C');
  x.set('clipboard', 'out', true);
  assert.strictEqual(x.consent.get('C', 'clipboard', 'out'), false);
}
// A shared on/off value goes the same way; a value that is no switch (Pace) is every device's as before.
{
  const own = PAIR_ON(); own.values.keyboard = false;
  const x = threeAway('clipboard', 'out', { B: own });
  const kb = (v) => { x.settings.kvm.keyboard = v; x.ps.check(); return ['B', 'C', 'D'].map((id) => x.settings.pairSync[id].values.keyboard); };
  assert.deepStrictEqual(kb(false), [false, false, false]);
  assert.deepStrictEqual(kb(true), [false, true, true]);
  assert.strictEqual(x.settings.pairAway.B, undefined);
  x.settings.sharing.pace = 'steady'; x.ps.check();
  assert.deepStrictEqual(['B', 'C', 'D'].map((id) => x.settings.pairSync[id].values.pace), ['steady', 'steady', 'steady']);
}

// ---- one device's own switch, set while it is away ----
for (const dials of ['X', 'Y']) for (const [f, dir] of EACH) {
  const back = dir === 'out' ? 'in' : 'out';
  const name = `${dials} dials: ${f}.${dir}`;
  // Off for Y alone.
  let r = apart(dials, (n) => { n.consent.set('Y', f, dir, false); n.ps.check(); });
  assert.strictEqual(r.x.consent.get('Y', f, dir), false, `${name}, its own off holds`);
  if (FX[f][back]) assert.strictEqual(r.y.consent.get('X', f, back), false, `${name}, the other end follows`);
  assert.deepStrictEqual([r.x.settings.pairAway, r.y.settings.pairAway], [{}, {}], `${name}, nothing left to tell`);
  // The same with the app restarted, and with the page's switch flipped after it.
  r = apart(dials, (n) => { n.consent.set('Y', f, dir, false); n.start(); n.set(f, dir, false); n.set(f, dir, true); });
  assert.strictEqual(r.x.consent.get('Y', f, dir), false, `${name}, its own off isn't undone by the page's on`);
  r = apart(dials, (n) => { n.set(f, dir, false); n.consent.set('Y', f, dir, false); n.set(f, dir, true); });
  assert.strictEqual(r.x.consent.get('Y', f, dir), false, `${name}, nor when the page was off already`);
  // The page shows the switch on for Y while the last device's is off: the click only sets Y's.
  r = apart(dials, (n) => { flip(n.settings, f, dir, false); n.start(); n.set(f, dir, false); n.consent.set('Y', f, dir, false); n.ps.check(); });
  assert.strictEqual(r.x.consent.get('Y', f, dir), false, `${name}, the page's switch over another device's off`);
  // On for Y alone: that is the person's own choice for it. (A shell on the other computer is its to allow.)
  if (f === 'terminal' && dir === 'in') continue;
  r = apart(dials, (a, b) => {
    a.settings.pairSync.Y[f][dir] = false;
    if (FX[f][back]) { b.settings.pairSync.X[f][back] = false; flip(b.settings, f, back, false); }
    a.start(); b.start();
    a.consent.set('Y', f, dir, true);
  });
  assert.strictEqual(r.x.consent.get('Y', f, dir), true, `${name}, its own on`);
}
// Its own on, then the page's off and on: it had it on.
{
  const x = threeAway('clipboard', 'out');
  x.consent.set('B', 'clipboard', 'out', true);
  x.set('clipboard', 'out', false); x.set('clipboard', 'out', true);
  assert.strictEqual(x.consent.get('B', 'clipboard', 'out'), true);
  assert.deepStrictEqual(onsFor(x, 'B'), ['clipboard.out'], 'and is still told');
}
// Connected: told at once, nothing waits.
{
  const x = threeAway('clipboard', 'out');
  x.up('C', 'guest'); x.up('D', 'guest');
  x.consent.set('D', 'clipboard', 'out', false);
  assert.deepStrictEqual(x.settings.pairAway, {});
}

// ---- said only when it was sent ----
{
  const x = threeAway('clipboard', 'out');
  x.set('clipboard', 'out', false);
  x.dead = true; x.up('C', 'guest'); // the socket went before our {all}
  x.down('C'); x.dead = false;
  assert.ok(x.settings.pairAway.C, 'still to be told');
  x.up('C', 'host');
  x.heard({ all: PAIR_ON() }, 'C');
  assert.strictEqual(x.settings.clipboard.send, false, 'C’s old on doesn’t undo it');
  assert.deepStrictEqual(x.wire.filter(([, m]) => m.feature), [['C', { t: 'pair.sync', feature: 'clipboard', dir: 'out', on: false }]]);
  assert.strictEqual(x.settings.pairAway.C, undefined);
  // The same for ours over its {all}, and for a switch of the device shown, as it drops.
  x.dead = true; x.set('clipboard', 'in', false); x.down('C'); x.dead = false;
  x.up('C', 'host'); x.dead = true;
  x.heard({ all: PAIR_ON() }, 'C');
  x.down('C'); x.dead = false; x.up('C', 'host');
  x.heard({ all: PAIR_ON() }, 'C');
  assert.strictEqual(x.settings.clipboard.receive, false);
  assert.strictEqual(x.settings.pairAway.C, undefined);
}
// A switch flipped off for the shown device as it dropped is that device's own: another page's on leaves it.
{
  const x = threeAway('notifs', 'out');
  x.up('C', 'guest'); x.dead = true; x.set('clipboard', 'out', false); x.down('C'); x.dead = false;
  x.up('D', 'guest'); x.down('D');
  x.set('clipboard', 'out', false); x.set('clipboard', 'out', true);
  assert.deepStrictEqual(has(x, 'clipboard', 'out'), { B: true, C: false, D: true });
  assert.strictEqual(x.settings.pairAway.C['clipboard.out'].on, false, 'and it is still told');
}

// ---- a switch the app turns on by itself (a Dock icon's link) is no person's change ----
{
  const x = threeAway('apps', 'in', { C: without('apps', 'in') });
  x.ps.byApp(() => flip(x.settings, 'apps', 'in', true));
  x.ps.check();
  assert.deepStrictEqual(has(x, 'apps', 'in'), { B: false, C: false, D: true });
  assert.deepStrictEqual(x.settings.pairAway, {});
  // A person's change waiting for its push is still theirs; with a device shown it is that device's.
  flip(x.settings, 'clipboard', 'out', false);
  x.ps.byApp(() => {});
  assert.deepStrictEqual(has(x, 'clipboard', 'out'), { B: false, C: false, D: false });
  x.up('C', 'guest');
  x.wire.length = 0;
  x.ps.byApp(() => flip(x.settings, 'apps', 'in', true));
  x.ps.check();
  assert.deepStrictEqual(x.wire, [['C', { t: 'pair.sync', feature: 'apps', dir: 'in', on: true }]]);
}

// ---- both ends changed the same switch while apart: off wins, whoever dials ----
for (const dials of ['X', 'Y']) for (const [f, dir] of EACH) {
  const back = dir === 'out' ? 'in' : 'out';
  if (!FX[f][back]) continue; // the other end has no switch for it
  if (f === 'terminal') continue; // an on that lets the other one in is only ever asked (GUARD, terminal-ask.test.js)
  const name = `${dials} dials: ${f}.${dir}`;
  const offAt = (n, peer, feat, d) => { n.settings.pairSync[peer][feat][d] = false; flip(n.settings, feat, d, false); n.start(); };
  // It was off; X turned it on for Y, Y went on and off again (or off by itself for X).
  for (const how of ['page', 'own']) {
    const r = apart(dials, (a, b) => {
      offAt(a, 'Y', f, dir); offAt(b, 'X', f, back);
      a.consent.set('Y', f, dir, true);
      if (how === 'page') { b.consent.set('X', f, back, true); b.set(f, back, true); b.set(f, back, false); } else { b.consent.set('X', f, back, true); b.consent.set('X', f, back, false); }
      assert.strictEqual(b.settings.pairAway.X[`${f}.${back}`].on, false);
    });
    assert.deepStrictEqual([r.x.consent.get('Y', f, dir), r.y.consent.get('X', f, back)], [false, false], `${name}, off (${how}) over on`);
    assert.deepStrictEqual([r.x.settings.pairAway, r.y.settings.pairAway], [{}, {}], `${name}, nothing left to tell`);
    // Turned on after that, connected: a person's, followed as ever.
    r.y.heard({ feature: f, dir, on: true }, 'X');
    assert.strictEqual(r.y.consent.get('X', f, back), true, `${name}, on after connecting`);
  }
  // Only X changed it: its on goes over Y's old off, as before.
  const r = apart(dials, (a, b) => { offAt(a, 'Y', f, dir); offAt(b, 'X', f, back); a.consent.set('Y', f, dir, true); });
  assert.deepStrictEqual([r.x.consent.get('Y', f, dir), r.y.consent.get('X', f, back)], [true, true], `${name}, on over an old off`);
}
// The same for a shared on/off value. The host says its offs one by one, before its {all}: any app takes those.
{
  const r = apart('X', (a, b) => {
    for (const [n, id] of [[a, 'Y'], [b, 'X']]) { n.settings.pairSync[id].values.keyboard = false; n.settings.kvm.keyboard = false; n.settings.pairShown = id; n.start(); }
    a.settings.kvm.keyboard = true; a.ps.check();
    b.settings.kvm.keyboard = true; b.ps.check(); b.settings.kvm.keyboard = false; b.ps.check();
  });
  assert.deepStrictEqual([r.x.settings.kvm.keyboard, r.y.settings.kvm.keyboard], [false, false]);
  const x = threeAway('clipboard', 'out');
  x.set('clipboard', 'out', false); x.settings.kvm.keyboard = false; x.ps.check();
  x.consent.set('D', 'notifs', 'out', false); x.settings.pairSync.D.notifs.out = true; // changed for D since: not said
  x.up('D', 'guest');
  assert.deepStrictEqual(x.wire.map(([, m]) => (m.all ? 'all' : m)), [
    { t: 'pair.sync', feature: 'clipboard', dir: 'out', on: false }, { t: 'pair.sync', key: 'keyboard', value: false }, 'all']);
  // An older host says only its {all}: ours goes over it, as before.
  const y = threeAway('clipboard', 'out');
  y.consent.set('B', 'clipboard', 'out', true);
  y.up('B', 'host');
  y.heard({ all: { clipboard: { out: true, in: false } } }, 'B');
  assert.strictEqual(y.consent.get('B', 'clipboard', 'out'), true);
}

// ---- after a restart the device shown last is still that, whatever was turned on for nobody meanwhile ----
for (const how of ['sound', 'terminal', 'link', 'allowed', 'all of them']) {
  const files = () => { const p = without('files', 'in'); p.audio.out = p.terminal.out = p.apps.in = false; return p; };
  const x = threeAway('files', 'in', { B: files(), C: files(), D: files() });
  if (how === 'sound' || how === 'all of them') x.set('audio', 'out', true);
  if (how === 'terminal' || how === 'all of them') x.set('terminal', 'out', true);
  if (how === 'allowed') x.ps.answer('C', 'terminal', true); // a shell here, asked for before it left
  if (how === 'link' || how === 'all of them') x.ps.byApp(() => flip(x.settings, 'apps', 'in', true));
  x.start(); x.start();
  x.set('files', 'in', true);
  assert.deepStrictEqual(has(x, 'files', 'in'), { B: false, C: true, D: false }, `${how}: Accept files is C's`);
  for (const [f, dir] of [['audio', 'out'], ['terminal', 'out'], ['apps', 'in']]) assert.strictEqual(x.consent.get('C', f, dir), how === 'allowed' && f === 'terminal', `${how}: ${f} is as it was`);
  // Another device's settings since (Direct mode): a real difference, also in those switches.
  for (const [f, dir] of [['clipboard', 'out'], ['audio', 'in'], ['audio', 'out']]) {
    const y = threeAway('files', 'in', { B: files(), C: files(), D: files() });
    y.set('audio', 'out', true); y.set('audio', 'out', false);
    y.start();
    flip(y.settings, f, dir, !y.consent.flat(f, dir)); y.start();
    y.set('files', 'in', true);
    assert.strictEqual(y.consent.get('C', 'files', 'in'), false, `${f}.${dir} is another device's`);
  }
}
// Its own switch, set back to what it was while the page's stays off: no difference of another device's either.
{
  const x = threeAway('clipboard', 'out', { C: without('files', 'in') });
  x.set('clipboard', 'out', false);
  x.consent.set('C', 'clipboard', 'out', true);
  x.start();
  x.set('files', 'in', true);
  assert.strictEqual(x.consent.get('C', 'files', 'in'), true);
  // Shown again: nothing of that is kept.
  x.up('C', 'guest');
  assert.strictEqual(x.settings.pairLoose, undefined);
}
console.log('pairsync-mesh: ok');
