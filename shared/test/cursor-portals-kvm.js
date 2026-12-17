// TwinDesk — Copyright (C) 2026 pengusto. GPL-3.0, see LICENSE.
'use strict';
const assert = require('node:assert/strict');
const Module = require('node:module');
const { EventEmitter } = require('node:events');
const P = require('../protocol.js');
const originalLoad = Module._load;
let electron;
Module._load = function (name, ...args) { return name === 'electron' ? electron : originalLoad.call(this, name, ...args); };
const { Kvm } = require('../../mac/kvm.js');
const originalInterval = global.setInterval;
global.setInterval = () => null;

function helper() {
  const h = new EventEmitter();
  h.commands = [];
  h.send = (cmd, args) => { h.commands.push({ cmd, args }); };
  h.request = (cmd, args) => { h.commands.push({ cmd, args }); return Promise.resolve({ ok: true }); };
  return h;
}
function screen(displays) {
  const s = new EventEmitter();
  s.getPrimaryDisplay = () => displays[0];
  s.getAllDisplays = () => displays;
  return s;
}
const display = (id, x, y, width, height) => ({ id, bounds: { x, y, width, height }, scaleFactor: 1 });
const localScreens = [display(1, 0, 100, 100, 100), display(2, 80, 0, 150, 100)];
const remoteScreens = [display(3, 0, 0, 100, 100), display(4, 0, 100, 100, 100)];
const makeSettings = () => ({ kvm: { pcSide: 'top', along: 0, mouse: true, keyboard: true, driveOther: true,
  beDriven: true, linked: true, linkedBy: {}, portalsOn: true, portalsByPeer: {}, resistancePx: 10, speed: 1, ble: true },
  keys: { hotkey: 'AltRight', lockKeys: 'F14' } });
function node(name, screens) {
  electron = { screen: screen(screens) };
  const server = new EventEmitter();
  server.current = { deviceId: name === 'A' ? 'B' : 'A', name: 'Peer', lastRx: Date.now(), transport: 'ip' };
  server.messages = [];
  server.sendToClient = (msg) => { server.messages.push(msg); if (server.other) setImmediate(() => server.other.emit(`t:${msg.t}`, msg, server.other.current)); };
  const h = helper(), settings = makeSettings();
  const fileSend = Object.assign(new EventEmitter(), { dragOn: false, peerDrag: false, planDrag: () => null });
  const drop = { dragIn: { dragging: false, onDriven() {}, cancel() {} }, cancelDrag() {} };
  const input = { releaseAll() {} }, clipboard = { sendIfChanged() {} };
  const kvm = new Kvm({ server, helper: h, getSettings: () => settings, clipboard, input, drop, fileSend });
  return { server, helper: h, settings, kvm };
}
const A = node('A', localScreens), B = node('B', remoteScreens);
global.setInterval = originalInterval;
Module._load = originalLoad;
A.server.other = B.server; B.server.other = A.server;
A.kvm.helperPortalVersion = 3; B.kvm.helperPortalVersion = 3;
A.kvm.map.onDisplays({ displays: B.kvm.map.mine, portalVersion: 3 });
B.kvm.map.onDisplays({ displays: A.kvm.map.mine, portalVersion: 3 });
const target = { display: '3', side: 'bottom', from: 0, to: 1 };
const rules = [
  { id: 'laptop', source: { display: '1', side: 'top', from: 0, to: 0.5 }, target, modifiers: ['Command'], key: '' },
  { id: 'msi', source: { display: '2', side: 'bottom', from: 0, to: 0.1 }, target, modifiers: ['Command'], key: '' },
];
A.settings.kvm.portalsByPeer.B = rules;
const tick = () => new Promise((resolve) => setTimeout(resolve, 20));
// The accept reaches the driver after two async hops. Wait for that accept itself instead of
// guessing a delay, so a loaded machine cannot run the watch-count assertion too early. The
// bound only turns a missing accept into a failed assertion instead of a hang.
const waitAccept = (route) => new Promise((resolve) => {
  const onAccept = (m) => { if (m.route !== route) return; cleanup(); resolve(m); };
  const timer = setTimeout(() => { cleanup(); resolve(null); }, 2000);
  const cleanup = () => { clearTimeout(timer); A.server.off(`t:${P.T.KVM_ACCEPT}`, onAccept); };
  A.server.on(`t:${P.T.KVM_ACCEPT}`, onAccept);
});

(async () => {
  A.kvm.config();
  const config = A.helper.commands.filter((c) => c.cmd === 'kvmConfig').at(-1).args;
  assert.equal(config.driveOther, true);
  assert.equal(config.portals.length, 2);
  A.server.current.os = P.OS.IOS;
  A.kvm.config();
  assert.equal(A.helper.commands.filter((c) => c.cmd === 'kvmConfig').at(-1).args.driveOther, false,
    'portal configuration preserves the upstream iOS input restriction');
  delete A.server.current.os;
  A.kvm.config();
  assert.equal(A.helper.commands.filter((c) => c.cmd === 'kvmConfig').at(-1).args.driveOther, true);
  A.kvm.blockEdge = () => true;
  A.helper.emit('event', 'portal', { id: 'laptop', offset: 0.25 });
  assert.equal(A.kvm.mode, 'home', 'a portal cannot bypass an active edge block');
  assert.deepEqual(A.helper.commands.filter((c) => c.cmd === 'capture').at(-1).args, { on: false });
  A.kvm.blockEdge = () => false;
  const sourceDisplays = A.kvm.map.mine;
  A.kvm.map.mine = sourceDisplays.filter((d) => d.id !== '1');
  A.helper.emit('event', 'portal', { id: 'laptop', offset: 0.25 });
  assert.equal(A.kvm.mode, 'home', 'a stale portal event cannot cross after its source disappears');
  assert.deepEqual(A.helper.commands.filter((c) => c.cmd === 'capture').at(-1).args, { on: false });
  A.kvm.map.mine = sourceDisplays;
  for (const id of ['laptop', 'msi']) {
    A.helper.emit('event', 'portal', { id, offset: id === 'msi' ? 0.05 : 0.25 });
    await tick();
    assert.equal(A.kvm.mode, 'driving');
    assert.equal(B.kvm.mode, 'driven');
    assert.equal(B.helper.commands.filter((c) => c.cmd === 'placePortal').at(-1).args.display, '3');
    assert.ok(B.helper.commands.filter((c) => c.cmd === 'placePortal').at(-1).args.deadlineMs > Date.now(), 'native placement expires');
    assert.equal(B.helper.commands.filter((c) => c.cmd === 'armReturn').at(-1).args.side, 'bottom');
    assert.equal(B.helper.commands.filter((c) => c.cmd === 'armReturn').at(-1).args.portal.display, '3',
      'return watches the selected display even if another local display occupies its edge');
    if (id === 'msi') {
      const before = B.kvm.map.mine;
      B.kvm.map.mine = [{ id: '5', x: -100, y: 0, w: 100, h: 100, scale: 1 }, ...before];
      B.kvm._rearmReturn();
      assert.equal(B.helper.commands.filter((c) => c.cmd === 'armReturn').at(-1).args.zones, '0.500000-1.000000',
        'return range follows desktop layout changes');
      B.kvm.map.mine = before;
      B.kvm._rearmReturn();
    }
    B.helper.emit('event', 'return', { offset: 0.5 });
    await tick();
    assert.equal(A.kvm.mode, 'home');
    assert.equal(B.kvm.mode, 'home');
    assert.deepEqual(A.helper.commands.filter((c) => c.cmd === 'capture').at(-1).args, { on: false }, 'returns to the captured source');
  }
  // A portal handoff starts neutral. The post-accept watch reports a continuous hold.
  const watchesBeforeHold = A.helper.commands.filter((c) => c.cmd === 'crossingWatch').length;
  A.helper.emit('event', 'portal', { id: 'laptop', offset: 0.25, crossingFlags: 1 });
  await waitAccept(A.kvm.route);
  assert.equal(A.kvm.mode, 'driving');
  assert.equal(B.kvm.mode, 'driven');
  assert.equal(A.server.messages.filter((m) => m.t === P.T.KVM_TAKE).at(-1).crossingFlags, 0,
    'a portal take asserts no held bits, so an older receiver cannot apply a key released during placement');
  assert.equal(A.server.messages.filter((m) => m.t === P.T.KVM_TAKE).at(-1).crossingModifierV1, true,
    'the portal take still advertises the post-accept watch');
  assert.equal(A.helper.commands.filter((c) => c.cmd === 'crossingWatch').length, watchesBeforeHold + 1,
    'the accept starts the driver watch');
  assert.deepEqual(B.helper.commands.filter((c) => c.cmd === 'crossingFlags').at(-1).args, { flags: 0, pending: true },
    'a portal take marks its modifier snapshot pending so the return edge stays armed');
  A.helper.emit('event', 'ev', { ev: { t: P.T.K_CROSSING_MODIFIERS, flags: 1 } }); // the watch's snapshot
  await tick();
  assert.deepEqual(B.helper.commands.filter((c) => c.cmd === 'crossingFlags').at(-1).args, { flags: 1 },
    'the receiving helper learns the held modifier for its return edge');
  B.helper.emit('event', 'return', { offset: 0.5 });
  await tick();
  assert.equal(A.kvm.mode, 'home');
  assert.equal(B.kvm.mode, 'home');
  for (const locked of [false, true]) {
    A.helper.emit('event', 'portal', { id: 'msi', offset: 0.05 });
    await tick();
    assert.equal(B.kvm.mode, 'driven');
    if (locked) B.kvm.setLocked(true);
    const before = B.kvm.map.mine;
    B.kvm.map.mine = before.filter((d) => d.id !== '3');
    B.kvm.map.emit('change');
    await tick();
    assert.equal(B.kvm.mode, 'home', 'the driven Mac releases input when the portal display disappears');
    assert.equal(A.kvm.mode, 'home', 'the driver returns home even when the cursor was locked');
    assert.deepEqual(A.helper.commands.filter((c) => c.cmd === 'capture').at(-1).args, { on: false });
    B.kvm.map.mine = before;
    B.kvm.map.emit('change');
    await tick();
  }
  let finishPlacement;
  const originalRequest = B.helper.request;
  B.helper.request = (cmd, args) => cmd === 'placePortal' ? new Promise((resolve) => { finishPlacement = resolve; }) : originalRequest(cmd, args);
  A.helper.emit('event', 'portal', { id: 'msi', offset: 0.05 });
  await tick();
  assert.ok(B.kvm.pendingPortal);
  const beforePlacement = B.kvm.map.mine;
  B.kvm.map.mine = beforePlacement.filter((d) => d.id !== '3');
  finishPlacement({ ok: true });
  await tick();
  assert.equal(B.kvm.mode, 'home', 'a removed display cannot be accepted after placement');
  assert.equal(A.kvm.mode, 'home', 'the sender comes home when placement loses its target');
  B.kvm.map.mine = beforePlacement;
  A.helper.emit('event', 'portal', { id: 'msi', offset: 0.05 });
  await tick();
  assert.ok(B.kvm.pendingPortal, 'receiver awaits native placement');
  A.kvm.goHome('cancelled');
  await tick();
  assert.equal(B.kvm.pendingPortal, null, 'release cancels pending placement');
  finishPlacement({ ok: true });
  await tick();
  assert.equal(B.kvm.mode, 'home', 'late placement completion cannot restart a released route');
  B.kvm._onPortalTake({ route: 400, portal: { target, offset: 0.5 } }, () => {});
  assert.ok(B.kvm.pendingPortal);
  B.kvm.mode = 'driving'; // another transition wins while the helper is responding
  finishPlacement({ ok: true });
  await tick();
  assert.equal(B.kvm.pendingPortal, null, 'a superseded placement does not leave a pending route behind');
  assert.equal(B.kvm.mode, 'driving');
  B.kvm.mode = 'home';
  B.helper.request = originalRequest;

  // A Command released while the accept is in flight is not applied to the return edge: the take's
  // bits are cleared, and only the fresh post-accept watch snapshot may set them.
  {
    const watchesBefore = A.helper.commands.filter((c) => c.cmd === 'crossingWatch').length;
    const send = B.server.sendToClient;
    let accept;
    B.server.sendToClient = (m) => { if (m.t === P.T.KVM_ACCEPT) { accept = m; return; } send(m); };
    // Preserve A's actual outbound message. Only the copy delivered to B simulates build 165,
    // which included the Command bit even when the key was released before acceptance.
    const receiver = A.server.other;
    A.server.other = { emit(type, m, ctx, ...rest) {
      return receiver.emit(type, m.t === P.T.KVM_TAKE ? { ...m, crossingFlags: 1 } : m, ctx || receiver.current, ...rest);
    } };
    A.helper.emit('event', 'portal', { id: 'laptop', offset: 0.25, crossingFlags: 1 });
    await tick();
    A.server.other = receiver;
    assert.equal(B.kvm.mode, 'driven');
    assert.equal(A.server.messages.filter((m) => m.t === P.T.KVM_TAKE).at(-1).crossingFlags, 0,
      'a current driver sends no initial portal modifiers');
    assert.deepEqual(B.helper.commands.filter((c) => c.cmd === 'crossingFlags').at(-1).args, { flags: 0, pending: true },
      'the take bits are not trusted before the accept watch snapshot, but the stop stays armed');
    assert.ok(accept, 'the accept was withheld');
    const accepted = waitAccept(accept.route);
    send(accept);
    await accepted;
    assert.equal(A.helper.commands.filter((c) => c.cmd === 'crossingWatch').length, watchesBefore + 1,
      'the accept starts the watch');
    A.helper.emit('event', 'ev', { ev: { t: P.T.K_CROSSING_MODIFIERS, flags: 0 } });
    await tick();
    assert.deepEqual(B.helper.commands.filter((c) => c.cmd === 'crossingFlags').at(-1).args, { flags: 0 },
      'the released Command stays released, and the confirmed release stops retaining the edge');
    A.helper.emit('event', 'ev', { ev: { t: P.T.K_CROSSING_MODIFIERS, flags: 1 } });
    await tick();
    assert.deepEqual(B.helper.commands.filter((c) => c.cmd === 'crossingFlags').at(-1).args, { flags: 1 },
      'a continuous hold still reaches the return edge');
    B.helper.emit('event', 'return', { offset: 0.5 });
    await tick();
    assert.equal(A.kvm.mode, 'home');
    assert.equal(B.kvm.mode, 'home');
    B.server.sendToClient = send;
  }

  A.kvm.map.onDisplays({ displays: B.kvm.map.mine, portalVersion: 2 });
  A.kvm.config();
  assert.equal(A.helper.commands.filter((c) => c.cmd === 'kvmConfig').at(-1).args.driveOther, false,
    'an older prototype without shared-edge support is not compatible');
  A.kvm.map.onDisplays({ displays: B.kvm.map.mine, portalVersion: 3 });

  const acceptsBefore = B.server.messages.filter((m) => m.t === P.T.KVM_ACCEPT).length;
  B.kvm._onTake({ t: P.T.KVM_TAKE, route: 999, _portalAccepted: true,
    portal: { target: { ...target, display: 'missing' }, offset: 0.5 } });
  await tick();
  assert.equal(B.server.messages.filter((m) => m.t === P.T.KVM_ACCEPT).length, acceptsBefore,
    'a forged internal marker cannot bypass destination validation');
  assert.equal(B.kvm.mode, 'home');
  A.kvm.map.onDisplays({ displays: B.kvm.map.mine }); // an older peer cannot support portals
  A.kvm.config();
  const old = A.helper.commands.filter((c) => c.cmd === 'kvmConfig').at(-1).args;
  assert.equal(old.driveOther, false, 'do not silently bypass configured shortcuts with an older peer');
  A.helper.emit('event', 'edge', { offset: 0.5 });
  assert.equal(A.kvm.mode, 'home', 'a stale edge event cannot bypass shortcut settings');
  console.log('cursor portals: two-peer routing and return passed');
})().catch((err) => { console.error(err); process.exitCode = 1; });
