// TwinDesk — Copyright (C) 2026 inukaasith, Erdoğan Yeşil. GPL-3.0, see LICENSE.
// Selecting a device on the Mac no longer turns off what runs with another one (#245): real Kvm instances
// (mac/mesh/kvm.js) with fake helpers on real sockets, C - A - B in a row. The settings hold the selected
// device's pair (PairSync); every other device goes by settings.pairSync[id] (hub.consent, shared/consent.js).
// Run with: node mac/mesh/test/kvm-selection.test.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { EventEmitter } = require('events');
const P = require('../../../shared/protocol.js');
const store = require('../store.js');
const { Kvm } = require('../kvm.js');
const LayoutSync = require('../layout-sync.js');
const { FEATURES } = require('../../pairsync.js');
const { consent } = require('../../../shared/consent.js');
const { runTests } = require('./lib/run.js');
const { node: baseNode, close, waitFor, pair, hello, memoryStorage } = require('./lib/mesh.js');

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'twindesk-kvm-chain-'));
process.on('exit', () => fs.rmSync(tempDir, { recursive: true, force: true }));
store.init(tempDir);

const T = P.T;
const TRIANGLE = [['A', 'B'], ['A', 'C'], ['B', 'C']];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tests = [];
const test = (name, fn) => tests.push([name, fn]);

function settingsObj() {
  return {
    kvm: {
      pcSide: 'right', mouse: true, keyboard: true, driveOther: true, beDriven: true, linked: true, linkedBy: {},
      resistancePx: 120, speed: 1, reverseScroll: false, gestures: true, hotkeySwitch: false,
    },
    keys: { swapCtrlCmd: true, hotkey: 'AltRight' },
    phone: {},
    layout: null,
  };
}

// A computer: the real hub with its links, and a LayoutSync kept in its settings (as main.js keeps it).
async function node(name, opts = {}) {
  const n = await baseNode(name, opts);
  n.log = [];
  n.extra = [];
  n.settings = settingsObj();
  n.hub.consent = consent({ features: FEATURES, settings: () => n.settings, selectedId: () => n.hub.selectedId }); // as mesh/main.js
  n.ls = new LayoutSync({
    bus: n.hub.bus,
    mesh: n.mesh,
    selfId: n.id,
    storage: { get: () => n.settings.layout, set: (l) => { n.settings.layout = l; } },
    knownIds: () => [...n.hub.peers().map((p) => p.id), ...n.extra],
    onChange: () => { if (n.kvm) n.kvm.layoutChanged(); },
  });
  return n;
}

async function world(names, pairs) {
  const N = {};
  for (const name of names) N[name] = await node(name);
  for (const [a, b] of pairs) await pair(N[a], N[b]);
  const up = (a, b) => { const s = a.hub.sessions.get(b.id); return !!s && s.connected; };
  await waitFor(() => pairs.every(([a, b]) => up(N[a], N[b]) && up(N[b], N[a])), 'every pair linked on both sides');
  return N;
}

const all = (N) => Object.values(N);
const closeAll = (N) => close(...all(N));

// The helper of a computer as Kvm sees it: send() and request() are recorded, the test emits its events.
class RecHelper extends EventEmitter {
  constructor() {
    super();
    this.running = true;
    this.error = '';
    this.sent = [];
  }

  send(name, args) {
    this.sent.push({ name, args });
  }

  request(name, args) {
    this.sent.push({ name, args });
    return Promise.resolve({});
  }

  last(name) {
    for (let i = this.sent.length - 1; i >= 0; i--) if (this.sent[i].name === name) return this.sent[i].args;
    return undefined;
  }

  count(name) {
    return this.sent.filter((x) => x.name === name).length;
  }

  stop() {}
}

// A real Kvm on node n, with a recording helper and the kvm messages of its bus recorded.
function kvmOn(n) {
  n.helper = new RecHelper();
  const fileSend = Object.assign(new EventEmitter(), { dragOn: false, peerDrag: false, anyPeerDrag: false, peerDragOf: () => false, planDrag: () => null, startDrag: () => null, cancelDrag() {} });
  const drop = { dragIn: { dragging: false, armDrag() {}, onDriven() {}, cancel() {}, release() {} }, cancelDrag() {}, release() {}, armDrag() {} };
  n.kvm = new Kvm({
    hub: n.hub,
    layoutSync: n.ls,
    helper: n.helper,
    getSettings: () => n.settings,
    clipboard: { sendIfChanged: () => true },
    input: { releaseAll() {} },
    drop,
    fileSend,
  });
  for (const t of [T.KVM_TAKE, T.KVM_RELEASE, T.KVM_HOME, T.KVM_ACCEPT, T.KVM_NEXT, T.K_MOVE]) {
    n.hub.bus.on(t, (m, from) => n.log.push({ t, from, m }));
  }
  return n.kvm;
}

const got = (n, t) => n.log.filter((x) => x.t === t);

// A drives `to` through `side` of A (the helper saw the edge), and `to` accepts.
async function driveVia(A, to, side, offset = 0.5) {
  const before = got(to, T.KVM_TAKE).length;
  A.helper.emit('event', 'edge', { side, offset });
  await waitFor(() => got(to, T.KVM_TAKE).length === before + 1, `${to.name} gets kvm.take`);
  const take = got(to, T.KVM_TAKE)[before];
  to.hub.bus.send(A.id, { t: T.KVM_ACCEPT, route: take.m.route });
  await waitFor(() => A.kvm.mode === 'driving' && A.kvm.partner === to.id, `A drives ${to.name}`);
  return take;
}

// The row A B C on A's layout, and the same on every node (the layout is synced).
async function row(N, cells = { A: [0, 0], B: [1, 0], C: [2, 0] }) {
  const { A } = N;
  for (const name of Object.keys(cells)) {
    assert.strictEqual(A.ls.place(N[name].id, ...cells[name]), true, `place ${name}`);
  }
  await waitFor(() => all(N).every((n) => n.ls.get() && n.ls.get().rev === A.ls.get().rev), 'the layout on every computer');
}


const CELLS = { C: [0, 0], A: [1, 0], B: [2, 0] };

test('C’s pair has cursor sharing off: selecting C (its pair in the settings) leaves the edge to B live', async () => {
  const N = await world(['A', 'B', 'C'], TRIANGLE);
  try {
    const { A, B, C } = N;
    kvmOn(A); kvmOn(B); kvmOn(C);
    await row(N, CELLS);
    A.settings.pairSync = { [B.id]: { cursor: { out: true, in: true } }, [C.id]: { cursor: { out: false, in: false } } };
    A.hub.select(C.id);
    A.settings.kvm.driveOther = false; // PairSync adopted C's pair
    A.settings.kvm.beDriven = false;
    A.kvm.config();
    assert.deepStrictEqual(A.kvm._edgeConfig().sides, ['right'], 'only the edge to B is watched (C is off)');
    assert.strictEqual(A.kvm._canDriveTo(B.id), true, 'B can still be driven');
    assert.strictEqual(A.kvm._canDriveTo(C.id), false, 'C can’t');
    await driveVia(A, B, 'right');
    assert.strictEqual(A.hub.selectedId, B.id);
  } finally {
    closeAll(N);
  }
});

test('a take that is refused selects back the device that was selected', async () => {
  const N = await world(['A', 'B', 'C'], TRIANGLE);
  try {
    const { A, B, C } = N;
    kvmOn(A); kvmOn(B); kvmOn(C);
    await row(N, CELLS);
    A.hub.select(B.id);
    C.settings.kvm.beDriven = false; // C doesn't let others drive it
    A.helper.emit('event', 'edge', { side: 'left', offset: 0.5 });
    assert.strictEqual(A.hub.selectedId, C.id, 'the crossing selected C');
    await waitFor(() => A.kvm.mode === 'home', 'A is home (C refused)');
    await waitFor(() => A.hub.selectedId === B.id, 'B is selected again');
  } finally {
    closeAll(N);
  }
});

test('selecting a device whose cursor switch is off shows it without sending home the device being driven', async () => {
  const N = await world(['A', 'B', 'C'], TRIANGLE);
  try {
    const { A, B, C } = N;
    kvmOn(A); kvmOn(B); kvmOn(C);
    await row(N, CELLS);
    A.settings.kvm.linkedBy = { [C.id]: false };
    await driveVia(A, B, 'right');
    A.hub.select(C.id);
    assert.strictEqual(A.settings.kvm.linked, false, 'the switch shows C’s');
    assert.strictEqual(A.kvm.mode, 'driving', 'A still drives B');
    assert.strictEqual(A.kvm.partner, B.id);
    assert.strictEqual(got(B, T.KVM_RELEASE).length, 0, 'B was not sent home');
    assert.strictEqual(A.kvm._linkedFor(B.id), true, 'B goes by its own memory');
  } finally {
    closeAll(N);
  }
});

// The other way round: `from` drives `to`, whose side towards it is known from the layout.
async function drivenBy(to, from, side) {
  await driveVia(from, to, side);
  await waitFor(() => to.kvm.mode === 'driven' && to.kvm.partner === from.id, `${from.name} drives ${to.name}`);
}

test('a device that isn’t selected is stopped at once when its cursor switch here goes off', async () => {
  const N = await world(['A', 'B', 'C'], TRIANGLE);
  try {
    const { A, B, C } = N;
    kvmOn(A); kvmOn(B); kvmOn(C);
    await row(N, CELLS);
    await drivenBy(A, B, 'left');
    A.hub.select(C.id);
    assert.strictEqual(A.kvm.mode, 'driven', 'B still drives A with C selected');
    assert.strictEqual(A.hub.consent.set(B.id, 'cursor', 'in', false), true);
    assert.strictEqual(A.kvm.mode, 'home', 'A let go');
    await waitFor(() => got(B, T.KVM_HOME).length === 1, 'B is told');
    const injected = A.helper.count('inject');
    B.hub.bus.send(A.id, { t: T.K_KEY_DOWN, code: 'KeyA' });
    B.hub.bus.send(A.id, { t: T.K_MOVE, dx: 5, dy: 5 });
    await waitFor(() => got(A, T.K_MOVE).length === 1, 'B’s late input arrives');
    assert.strictEqual(A.helper.count('inject'), injected, 'and is not typed here');
  } finally {
    closeAll(N);
  }
});

test('another device’s cursor switch leaves the one being driven alone, and the watched edges follow it', async () => {
  const N = await world(['A', 'B', 'C'], TRIANGLE);
  try {
    const { A, B, C } = N;
    kvmOn(A); kvmOn(B); kvmOn(C);
    await row(N, CELLS);
    await driveVia(A, C, 'left');
    assert.strictEqual(A.hub.selectedId, C.id);
    A.hub.consent.set(B.id, 'cursor', 'out', false);
    assert.deepStrictEqual(A.helper.last('kvmConfig').sides, ['left'], 'the edge to B is not watched any more');
    assert.strictEqual(A.kvm.mode, 'driving', 'A still drives C');
    A.hub.consent.set(B.id, 'cursor', 'out', true);
    assert.deepStrictEqual([...A.helper.last('kvmConfig').sides].sort(), ['left', 'right'], 'and back');
  } finally {
    closeAll(N);
  }
});

test('a device that reconnects is told its own cursor switch, not the selected device’s', async () => {
  // B and C dial A, so A is the one that tells its cursor switch when they come up.
  const N = await world(['A', 'B', 'C'], [['B', 'A'], ['C', 'A'], ['B', 'C']]);
  try {
    const { A, B, C } = N;
    kvmOn(A); kvmOn(B); kvmOn(C);
    await row(N, CELLS);
    A.hub.select(C.id);
    A.kvm.setLinked(false); // C’s switch
    await waitFor(() => C.settings.kvm.linkedBy[A.id] === false, 'C follows');
    const told = [];
    B.hub.bus.on(T.KVM_LINK, (m, from) => told.push([from, m.on]));
    B.links.get(A.id).ws.terminate();
    await waitFor(() => told.length === 1, 'B is back and is told');
    assert.deepStrictEqual(told, [[A.id, true]], 'sharing with B is on');
    assert.strictEqual(B.kvm._linkedFor(A.id), true);
  } finally {
    closeAll(N);
  }
});

test('kvm.link from a device that isn’t selected changes the watched edges at once', async () => {
  const N = await world(['A', 'B', 'C'], TRIANGLE);
  try {
    const { A, B, C } = N;
    kvmOn(A); kvmOn(B); kvmOn(C);
    await row(N, CELLS);
    A.hub.select(C.id);
    assert.deepStrictEqual([...A.helper.last('kvmConfig').sides].sort(), ['left', 'right']);
    let changes = 0;
    A.kvm.on('change', () => changes++);
    B.hub.bus.send(A.id, { t: T.KVM_LINK, on: false });
    await waitFor(() => A.settings.kvm.linkedBy[B.id] === false, 'A hears B');
    assert.deepStrictEqual(A.helper.last('kvmConfig').sides, ['left'], 'the edge to B is not watched');
    assert.ok(changes > 0, 'the pages are told');
    B.hub.bus.send(A.id, { t: T.KVM_LINK, on: true });
    await waitFor(() => A.settings.kvm.linkedBy[B.id] === true, 'A hears B again');
    assert.deepStrictEqual([...A.helper.last('kvmConfig').sides].sort(), ['left', 'right'], 'and is again');
  } finally {
    closeAll(N);
  }
});

test('selecting a device with no cursor memory shows it on, not the previous device’s off', async () => {
  const N = await world(['A', 'B', 'C'], TRIANGLE);
  try {
    const { A, B, C } = N;
    kvmOn(A); kvmOn(B); kvmOn(C);
    await row(N, CELLS);
    A.hub.select(B.id);
    A.settings.kvm.linkedBy = { [C.id]: false };
    A.hub.select(C.id);
    assert.strictEqual(A.kvm.linked, false, 'C’s own off');
    A.hub.select(B.id);
    assert.strictEqual(A.kvm.linked, true, 'B was never switched off');
    assert.ok(A.helper.last('kvmConfig').sides.includes('right'), 'its edge is watched');
  } finally {
    closeAll(N);
  }
});

// B dials A, so a dropped link comes back by itself and A is the one that tells its switch.
async function awayAndBack(N, whileAway) {
  const { A, B } = N;
  const told = [];
  B.hub.bus.on(T.KVM_LINK, (m) => told.push(m.on));
  B.links.get(A.id).ws.terminate();
  await waitFor(() => A.hub.selectedId === null, 'nothing is connected');
  await whileAway();
  await waitFor(() => A.hub.selectedId === B.id && told.length === 1, 'B is back and is told');
  return told[0];
}

test('cursor sharing switched off with nothing connected stays off when a device comes back', async () => {
  for (const linkedBy of ['none', 'on', 'pairedLater']) {
    const N = await world(['A', 'B'], [['B', 'A']]);
    try {
      const { A, B } = N;
      kvmOn(A); kvmOn(B);
      await row(N, { A: [0, 0], B: [1, 0] });
      if (linkedBy === 'on') A.settings.kvm.linkedBy = { [B.id]: true };
      const told = await awayAndBack(N, () => {
        A.kvm.setLinked(false);
        if (linkedBy === 'pairedLater') A.settings.kvm.linkedBy = {}; // B wasn't there to be switched off
      });
      assert.strictEqual(A.kvm.linked, false, `${linkedBy}: the switch is still off`);
      assert.strictEqual(told, false, `${linkedBy}: B is told off, not on`);
      await waitFor(() => B.kvm.linked === false, 'B shows it off');
      assert.strictEqual(A.kvm._linkedFor(B.id), false);
      B.hub.bus.send(A.id, { t: T.KVM_TAKE, route: 7, mouse: true, keyboard: true, side: 'right', offset: 0.5 });
      await waitFor(() => got(A, T.KVM_TAKE).some((x) => x.m.route === 7), 'B tries');
      assert.strictEqual(A.kvm.mode, 'home', `${linkedBy}: the take is refused`);
      assert.strictEqual(A.settings.kvm.linkedBy[B.id], false, 'and it is B’s own from now, whatever is selected next');
    } finally {
      closeAll(N);
    }
  }
});

test('the same when this Mac is the one that dials: the other computer’s old “on” doesn’t undo the off', async () => {
  const N = await world(['A', 'B'], [['A', 'B']]);
  try {
    const { A, B } = N;
    kvmOn(A); kvmOn(B);
    await row(N, { A: [0, 0], B: [1, 0] });
    const heard = [];
    A.hub.bus.on(T.KVM_LINK, (m) => heard.push(m.on));
    A.links.get(B.id).ws.terminate();
    await waitFor(() => A.hub.selectedId === null, 'nothing is connected');
    A.kvm.setLinked(false);
    await waitFor(() => A.hub.selectedId === B.id && heard.length === 1, 'B is back and tells its switch');
    assert.deepStrictEqual(heard, [true]);
    await waitFor(() => B.kvm.linked === false, 'B follows ours');
    assert.strictEqual(A.kvm.linked, false, 'still off here');
    B.kvm.setLinked(true); // a person’s own switch there, later
    await waitFor(() => A.kvm.linked === true, 'is followed as before');
  } finally {
    closeAll(N);
  }
});

test('the same after the app restarts before the computer it dials is back', async () => {
  const N = await world(['A', 'B'], [['A', 'B']]);
  try {
    const { A, B } = N;
    kvmOn(A); kvmOn(B);
    await row(N, { A: [0, 0], B: [1, 0] });
    const heard = [];
    A.hub.bus.on(T.KVM_LINK, (m) => heard.push(m.on));
    A.links.get(B.id).ws.terminate();
    await waitFor(() => A.hub.selectedId === null, 'nothing is connected');
    A.kvm.setLinked(false);
    // The restart: a new Kvm on the settings as they were saved, the old one deaf.
    for (const t of Object.keys(A.kvm.handlers)) A.kvm.handlers[t] = () => {};
    A.kvm._onLink = A.kvm._onPeerUp = A.kvm._onSelected = () => {};
    A.settings = store.loadSettings();
    assert.strictEqual(A.settings.kvm.linkedBy[B.id], false);
    kvmOn(A);
    await waitFor(() => A.hub.selectedId === B.id && heard.length === 1, 'B is back and tells its switch');
    assert.deepStrictEqual(heard, [true]);
    await waitFor(() => B.kvm.linked === false, 'B follows ours');
    assert.strictEqual(A.kvm.linked, false, 'still off here');
    assert.deepStrictEqual(A.settings.kvm.offAway, [], 'told: not kept for the next start');
    B.kvm.setLinked(true); // a person’s own switch there, later
    await waitFor(() => A.kvm.linked === true, 'is followed as before');
  } finally {
    closeAll(N);
  }
});

test('an off that was undone for the device since (Direct mode) is not said again', async () => {
  const N = await world(['A', 'B'], [['A', 'B']]);
  try {
    const { A, B } = N;
    A.settings.kvm.offAway = [B.id];
    A.settings.kvm.linkedBy = { [B.id]: true };
    kvmOn(A); kvmOn(B);
    await row(N, { A: [0, 0], B: [1, 0] });
    A.kvm._onLink({ t: T.KVM_LINK, on: true }, B.id);
    assert.strictEqual(A.kvm._linkedFor(B.id), true);
    await sleep(50);
    assert.strictEqual(B.kvm.linked, true, 'B is not told off');
  } finally {
    closeAll(N);
  }
});

test('cursor sharing switched off and on again with nothing connected is on for the device that comes back', async () => {
  const N = await world(['A', 'B'], [['B', 'A']]);
  try {
    const { A, B } = N;
    kvmOn(A); kvmOn(B);
    await row(N, { A: [0, 0], B: [1, 0] });
    const told = await awayAndBack(N, () => { A.kvm.setLinked(false); A.kvm.setLinked(true); });
    assert.strictEqual(A.kvm.linked, true);
    assert.strictEqual(told, true);
  } finally {
    closeAll(N);
  }
});

// A, with B and C paired and gone: C was the last selected.
async function bothAway(linkedBy) {
  const N = await world(['A', 'B', 'C'], [['A', 'B'], ['A', 'C']]);
  const { A, B, C } = N;
  kvmOn(A);
  A.settings.kvm.linkedBy = { [B.id]: linkedBy.B, [C.id]: linkedBy.C };
  A.hub.select(B.id);
  A.hub.select(C.id);
  const peers = A.hub.peers();
  A.hub.peers = () => peers; // still paired
  A.hub.selectedId = null;
  A.hub.emit('selected', null);
  A.kvm._connectedTo = () => false;
  return N;
}
// Only the independent loopback setups overlap in the matrices below. Keep
// each restart's save and reload synchronous on the shared profile.
function again(A) {
  store.saveSettings(A.settings);
  A.settings = store.loadSettings();
  kvmOn(A);
  A.kvm._connectedTo = () => false;
}

for (const restart of [false, true]) {
  test(`cursor sharing turned on with nothing connected leaves a device switched off by itself off${restart ? ', over restarts' : ''}`, async () => {
    await Promise.all([
      [{ B: false, C: true }, [false, true], { B: false, C: true }],
      [{ B: false, C: true }, [false, true, false, true], { B: false, C: true }],
      [{ B: false, C: true }, [false], { B: false, C: false }],
      [{ B: false, C: false }, [true], { B: false, C: true }], // C is the one shown
      [{ B: true, C: false }, [true], { B: true, C: true }],
      [{ B: true, C: true }, [false, true], { B: true, C: true }],
    ].map(async ([linkedBy, flips, want]) => {
      const N = await bothAway(linkedBy);
      try {
        const { A, B, C } = N;
        for (const on of flips) {
          if (restart) again(A);
          A.kvm.setLinked(on);
        }
        const name = JSON.stringify([linkedBy, flips]);
        assert.deepStrictEqual({ B: A.kvm._linkedFor(B.id), C: A.kvm._linkedFor(C.id) }, want, name);
        assert.strictEqual(A.settings.kvm.linkedBy[B.id], want.B, name);
      } finally {
        closeAll(N);
      }
    }));
  });
}

test('cursor sharing on with nothing connected: not for a last one that is forgotten or not what is shown', async () => {
  let N = await bothAway({ B: false, C: false });
  try {
    const { A, C } = N;
    A.hub._peerEvent('forgotten', C.id);
    A.kvm.setLinked(true);
    assert.strictEqual(A.kvm._linkedFor(C.id), false, 'forgotten: not the one shown');
  } finally {
    closeAll(N);
  }
  N = await bothAway({ B: false, C: false });
  try {
    const { A, C } = N;
    A.settings.kvm.linked = true; // another device's, left by Direct mode
    A.kvm.setLinked(false);
    A.kvm.setLinked(true);
    assert.strictEqual(A.kvm._linkedFor(C.id), false, 'the page didn’t show C’s');
  } finally {
    closeAll(N);
  }
  N = await bothAway({ B: false, C: false });
  try {
    const { A, C } = N;
    A.settings.kvm.linkedBy = {}; // switched off before either was met: neither was switched off by itself
    A.kvm.setLinked(true);
    assert.deepStrictEqual([A.kvm._linkedFor(N.B.id), A.kvm._linkedFor(C.id)], [true, true]);
    assert.ok(!Object.values(A.settings.kvm.linkedBy).includes(false), 'and no off is made up for them');
  } finally {
    closeAll(N);
  }
});

// Settings from a version that kept no memory of an off with nothing connected: the switch off, no device's own.
for (const restart of [false, true]) {
  test(`cursor sharing off from an older version, turned on with nothing connected, is on when a device comes back${restart ? ', over restarts' : ''}`, async () => {
    await Promise.all([
      [{}, [true], { B: true, C: true }],
      [{}, [true, false], { B: false, C: false }],
      [{}, [true, false, true], { B: true, C: true }],
      [{ B: false }, [true], { B: false, C: true }], // B's own off stays
      [{ B: false }, [true, false, true], { B: false, C: true }],
    ].map(async ([linkedBy, flips, want]) => {
      const N = await bothAway({ B: true, C: true });
      try {
        const { A, B, C } = N;
        A.settings.kvm.linked = false;
        A.settings.kvm.linkedBy = 'B' in linkedBy ? { [B.id]: false } : {};
        delete A.settings.kvm.shownId;
        for (const on of flips) {
          if (restart) again(A);
          A.kvm.setLinked(on);
        }
        if (restart) again(A);
        const name = JSON.stringify([linkedBy, flips]);
        assert.deepStrictEqual({ B: A.kvm._linkedFor(B.id), C: A.kvm._linkedFor(C.id) }, want, name);
        for (const [k, x] of [['B', B], ['C', C]]) { // back, one after the other
          A.hub.selectedId = x.id;
          A.hub.emit('selected', x.id);
          assert.strictEqual(A.kvm.linked, want[k], `${name}: ${k} is back`);
        }
      } finally {
        closeAll(N);
      }
    }));
  });
}

test('cursor sharing: a device back and told its off is off by itself from then', async () => {
  const N = await bothAway({ B: true, C: true });
  try {
    const { A, B, C } = N;
    A.kvm.setLinked(false);
    A.kvm._toldOff(B.id);
    A.kvm.setLinked(true);
    assert.deepStrictEqual([A.kvm._linkedFor(B.id), A.kvm._linkedFor(C.id)], [false, true]);
  } finally {
    closeAll(N);
  }
});

test('the emergency keys keep out the device that was driving, selected or not', async () => {
  const N = await world(['A', 'B', 'C'], TRIANGLE);
  try {
    const { A, B, C } = N;
    kvmOn(A); kvmOn(B); kvmOn(C);
    await row(N, CELLS);
    await drivenBy(A, B, 'left');
    A.hub.select(C.id);
    A.helper.emit('event', 'emergency', {});
    assert.strictEqual(A.kvm.mode, 'home');
    assert.strictEqual(A.helper.last('emergencyActive').on, false);
    await waitFor(() => B.kvm.mode === 'home' && B.kvm._linkedFor(A.id) === false, 'B is home and follows the switch');
    B.hub.bus.send(A.id, { t: T.KVM_TAKE, route: 99, mouse: true, keyboard: true, side: 'right', offset: 0.5 });
    await waitFor(() => got(A, T.KVM_TAKE).some((x) => x.m.route === 99), 'B tries again');
    assert.strictEqual(A.kvm.mode, 'home', 'A refuses');
  } finally {
    closeAll(N);
  }
});

test('kvm.take at offset 0 lands at the start of the side; a missing offset is the middle', async () => {
  const N = await world(['A', 'B'], [['A', 'B']]);
  try {
    const { A, B } = N;
    kvmOn(A); kvmOn(B);
    await row(N, { A: [0, 0], B: [1, 0] });
    A.kvm._onTake({ t: T.KVM_TAKE, route: 1, side: 'right', offset: 0 }, B.id);
    assert.strictEqual(A.helper.last('place').offset, 0);
    A.kvm._onTake({ t: T.KVM_TAKE, route: 2, side: 'right' }, B.id);
    assert.strictEqual(A.helper.last('place').offset, 0.5);
  } finally {
    closeAll(N);
  }
});

runTests(tests, { virtualTime: true });
