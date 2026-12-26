// TwinDesk — GPL-3.0, see LICENSE.
// Run with node --test mac/test/mac-backend4-perf.test.js
'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { EventEmitter } = require('node:events');
const Module = require('node:module');
const { T } = require('../../shared/protocol');
const { KvmMoves } = require('../../shared/kvm-moves');

const screen = new EventEmitter();
const load = Module._load;
let Displays, Kvm;
try {
  Module._load = function (name) {
    if (name === 'electron') return { screen };
    if (name === './store') return {};
    return load.apply(this, arguments);
  };
  ({ Displays } = require('../displays'));
  ({ Kvm } = require('../kvm'));
} finally {
  Module._load = load;
}

test('ordinary topology events share the debounce, but a retiring slot still observes its mode immediately', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const display = { id: 1, size: { width: 800, height: 600 }, scaleFactor: 2 };
  let reads = 0, changes = 0;
  screen.getAllDisplays = () => { reads++; return [display]; };
  const displays = new Displays(new EventEmitter(), () => ({ sharing: { on: false } }));
  displays.on('change', () => changes++);
  displays.dead.add(1);
  screen.emit('display-removed', {}, { id: 2 });
  screen.emit('display-added', {}, display);
  for (let i = 0; i < 30; i++) screen.emit('display-metrics-changed', {}, display);
  assert.equal(displays.dead.has(1), false);
  assert.equal(reads, 0);
  t.mock.timers.tick(300);
  await Promise.resolve();
  assert.equal(changes, 1);
  assert.ok(reads > 0);

  const retired = { id: 1, predecessors: [] };
  displays.retiringExtras.add(retired);
  screen.emit('display-metrics-changed', {}, { id: 1 });
  assert.ok(retired.observedPixels.has('1600x1200'));
});

test('driven moves accumulate through drag arming and zoom reuses its timeout until end', async t => {
  const sent = [];
  const kvm = Object.assign(Object.create(Kvm.prototype), {
    mode: 'driven', getSettings: () => ({ kvm: { speed: 1.5 } }),
    drop: { dragIn: { arming: true } }, laneIn: { hold() {} },
    injectMoves: new KvmMoves({ send: m => sent.push({ ...m }) }),
    helper: { send: (cmd, data) => sent.push([cmd, data]) },
  });
  kvm._onK({ t: T.K_MOVE, dx: 2, dy: '4' });
  const held = kvm.heldMove;
  kvm._onK({ t: T.K_MOVE, dx: Infinity, dy: -3 });
  assert.equal(kvm.heldMove, held);
  assert.equal(kvm.injectMoves.pending, null);
  kvm.drop.dragIn.arming = false;
  kvm._flushHeldMove();
  kvm._onK({ t: T.K_MOVE, dx: -1, dy: 2 });
  kvm._onK({ t: T.K_UP, b: 1 });
  assert.deepEqual(sent.splice(0), [{ dx: 1.5, dy: -1.5 }, ['inject', { ev: { t: T.K_UP, b: 1 } }]]);

  const keys = process.env.MACSHARE_GESTURE_KEYS;
  delete process.env.MACSHARE_GESTURE_KEYS;
  t.after(() => { if (keys !== undefined) process.env.MACSHARE_GESTURE_KEYS = keys; });
  const zoom = phase => kvm._onGesture({ g: 'zoom', phase, v: 1 });
  zoom('begin');
  const timer = kvm.pinchTimer;
  const refresh = t.mock.method(timer, 'refresh');
  zoom('change');
  assert.equal(kvm.pinchTimer, timer);
  assert.equal(refresh.mock.callCount(), 1);
  zoom('end');
  zoom('change');
  await new Promise(resolve => setTimeout(resolve, 300));
  assert.equal(kvm.pinching, false);
  assert.deepEqual(sent, ['begin', 'change', 'change', 'end', 'begin', 'change', 'end']
    .map(phase => ['gesture', { kind: 'zoom', phase, v: phase === 'change' ? 1 : 0 }]));
});

test('_drivenHome and route takeover end an active pinch and clear its timer without post-teardown fire', async t => {
  const keys = process.env.MACSHARE_GESTURE_KEYS;
  delete process.env.MACSHARE_GESTURE_KEYS;
  t.after(() => { if (keys !== undefined) process.env.MACSHARE_GESTURE_KEYS = keys; });

  const sent = [];
  const kvm = Object.assign(Object.create(Kvm.prototype), {
    mode: 'driven',
    peerRoute: 1,
    getSettings: () => ({ kvm: { beDriven: true, gestures: true } }),
    drop: { cancelDrag() {}, armDrag() {}, dragIn: { cancel() {}, onDriven() {}, arming: false } },
    helper: { send: (cmd, data) => sent.push([cmd, data]) },
    server: { sendToClient() {} },
    presetInput: { reset() {} },
    lockKey: { reset() {} },
    keys: { reset() {} },
    laneIn: { take() {}, hold() {} },
    clipboard: { sendIfChanged() {} },
    _returnCfg: () => ({}),
    _setMode(m) { this.mode = m; },
  });

  // Active pinch followed by _drivenHome must end the pinch before releaseAll and clear the timer.
  kvm._onGesture({ g: 'zoom', phase: 'change', v: 0.5 });
  assert.equal(kvm.pinching, true);
  assert.ok(kvm.pinchTimer);
  kvm._drivenHome('stopped', false);
  assert.equal(kvm.pinching, false);
  assert.equal(kvm.pinchTimer, null);
  assert.deepEqual(sent, [
    ['gesture', { kind: 'zoom', v: 0, phase: 'begin' }],
    ['gesture', { kind: 'zoom', v: 0.5, phase: 'change' }],
    ['gesture', { kind: 'zoom', v: 0, phase: 'end' }],
    ['releaseAll', undefined],
    ['armReturn', { on: false }],
  ]);

  // Wait past the 250ms timeout: no stale post-teardown gesture end should fire.
  await new Promise(resolve => setTimeout(resolve, 300));
  assert.equal(sent.length, 5);

  // Re-entering driven mode and sending a phaseless zoom must begin cleanly, and a route takeover (!first) must also end + clear.
  sent.length = 0;
  kvm.mode = 'driven';
  kvm._onGesture({ g: 'zoom', phase: 'change', v: 0.25 });
  assert.equal(kvm.pinching, true);
  assert.ok(kvm.pinchTimer);
  kvm._onTake({ route: 2, mouse: false });
  assert.equal(kvm.pinching, false);
  assert.equal(kvm.pinchTimer, null);
  const gestureEvents = sent.filter(([cmd]) => cmd === 'gesture');
  assert.deepEqual(gestureEvents, [
    ['gesture', { kind: 'zoom', v: 0, phase: 'begin' }],
    ['gesture', { kind: 'zoom', v: 0.25, phase: 'change' }],
    ['gesture', { kind: 'zoom', v: 0, phase: 'end' }],
  ]);
  await new Promise(resolve => setTimeout(resolve, 300));
  assert.equal(sent.filter(([cmd]) => cmd === 'gesture').length, 3);
});
