// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Keyed return portals across Multi-device mesh (mac/mesh/kvm.js): driver-side physical chord
// verification, mixed-version fallback, privacy with keyboard sharing off, cancellation on
// teardown/Release/disconnect/driver switch, and neighbours.
// Run with: node --test mac/mesh/test/kvm-portal-return.test.js  (or node mac/mesh/test/kvm-portal-return.test.js)
'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');
const { EventEmitter } = require('events');

const electronStub = new Proxy(function stub() {}, {
  get(t, key) {
    if (key === Symbol.toPrimitive) return () => '';
    if (key === 'then') return undefined;
    if (key === 'getPath') return () => os.tmpdir();
    return electronStub;
  },
  apply() { return electronStub; },
  construct() { return electronStub; },
});
const realLoad = Module._load;
Module._load = function patched(request) {
  if (request === 'electron') return electronStub;
  return realLoad.apply(this, arguments);
};

const P = require('../../../shared/protocol.js');
const { Kvm } = require('../kvm.js');
const LayoutSync = require('../layout-sync.js');
const store = require('../store.js');
const { PhoneRemote } = require('../../../shared/phone-remote.js');
const { Input } = require('../../input.js');
const { runTests } = require('../../../windows/mesh/test/lib/run.js');
const { node, close, waitFor, pair, linked } = require('./lib/mesh.js');

store.init(fs.mkdtempSync(path.join(os.tmpdir(), 'twindesk-kvm-portal-return-')));
const T = P.T;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const MOD_CODES = {
  Command: ['MetaLeft', 'MetaRight'],
  Control: ['ControlLeft', 'ControlRight'],
  Alt: ['AltLeft', 'AltRight'],
  Shift: ['ShiftLeft', 'ShiftRight'],
};

// Recording helper that models the real Mac helper's physical key state and portal chord commands.
class ChordHelper extends EventEmitter {
  constructor({ chordCheck = true, layout = null, swallowCtrlSpace = false } = {}) {
    super();
    this.running = true;
    this.chordCheck = chordCheck;
    this.layout = layout || { KeyA: 'a', KeyK: 'k', KeyY: 'y', KeyZ: 'z' };
    this.swallowCtrlSpace = swallowCtrlSpace;
    this.sent = [];
    this.physicalDown = new Set(); // non-injected physical DOM codes on this Mac's own keyboard
    this.injectedDown = new Set(); // keys injected into this Mac (KVM, phone remote, web)
    this.injectedMods = new Set(); // modifiers injected into this Mac
    this.pendingCheck = null;
    this.nextToken = 1;
    this.placeHook = null;
    this.chordHook = null;
  }

  // Simulate pressing/releasing a key on this Mac's physical keyboard.
  physKey(code, down) {
    if (down) this.physicalDown.add(code);
    else this.physicalDown.delete(code);
  }

  _satisfies(modifiers, key) {
    const modsOk = (modifiers || []).every((m) => (MOD_CODES[m] || []).some((c) => this.physicalDown.has(c)));
    const keyOk = !key || this.physicalDown.has(key);
    return modsOk && keyOk;
  }

  // Trigger a push on armed return portal index(es), following the real helper's portalChordAccess rule.
  pushReturnPortal(indices, { side = 'bottom', offset = 0.5, portalOffset = 0.5 } = {}) {
    const arm = this.last('armReturn');
    assert.ok(arm && arm.on && Array.isArray(arm.portals), 'armReturn must be active with portals');
    const list = Array.isArray(indices) ? indices : [indices];
    const candidates = [];
    for (const idx of list) {
      const p = arm.portals[idx];
      assert.ok(p, `portal ${idx} armed`);
      const hasChord = (p.modifiers && p.modifiers.length > 0) || !!p.key;
      if (!hasChord || this._satisfies(p.modifiers, p.key)) {
        this.pendingCheck = null;
        this.emit('event', 'return', { side: p.side || side, offset, portal: idx, portalOffset });
        return { kind: 'local', portal: idx };
      }
      if (arm.remoteChordCheck === true) {
        candidates.push({ portal: idx, side: p.side || side, offset, portalOffset });
      }
    }
    if (!candidates.length) return { kind: 'denied' };
    const token = this.nextToken++;
    this.pendingCheck = { token, candidates };
    this.emit('event', 'portalReturnCheck', { token, candidates });
    return { kind: 'asked', token };
  }

  send(name, args) {
    this.sent.push({ name, args });
    if (name === 'inject' && args && args.ev) this._recordInject(args.ev);
    else if (name === 'input' && args && args.ev) this._recordInject(args.ev);
    else if (name === 'releaseAll') {
      this.injectedDown.clear();
      this.injectedMods.clear();
    } else if (name === 'armReturn') {
      this.pendingCheck = null;
    } else if (name === 'portalReturnCancel') {
      if (this.pendingCheck && args && args.token === this.pendingCheck.token) {
        const pending = this.pendingCheck;
        this.pendingCheck = null;
        if (args.timeout) {
          const arm = this.last('armReturn');
          const hit = arm && arm.on && Array.isArray(arm.portals)
            ? pending.candidates.find((c) => {
              const p = arm.portals[c.portal];
              return p && this._satisfies(p.modifiers, p.key);
            })
            : null;
          if (hit) this.emit('event', 'return', { side: hit.side, offset: hit.offset, portal: hit.portal, portalOffset: hit.portalOffset });
        }
      }
    }
  }

  _recordInject(ev) {
    const down = ev.t === T.K_KEY_DOWN || ev.t === T.IN_KEY_DOWN;
    const up = ev.t === T.K_KEY_UP || ev.t === T.IN_KEY_UP;
    if (!down && !up) return;
    const code = ev.code;
    const isMod = /^(Meta|Control|Alt|Shift)(Left|Right)$/.test(code);
    if (isMod) {
      if (down) this.injectedMods.add(code);
      else this.injectedMods.delete(code);
      return;
    }
    if (code === 'Space' && down && this.swallowCtrlSpace &&
        (this.injectedMods.has('ControlLeft') || this.injectedMods.has('ControlRight'))) {
      return; // macOS input-source shortcut switches layout before recording Space
    }
    if (down) this.injectedDown.add(code);
    else this.injectedDown.delete(code);
  }

  request(name, args) {
    this.sent.push({ name, args });
    if (name === 'portalCapabilities') {
      return Promise.resolve(this.chordCheck ? { version: 3, chordCheck: true } : { version: 3 });
    }
    if (name === 'keyLayout') {
      return Promise.resolve({ layout: this.layout, shift: {}, type: true, selectInput: true });
    }
    if (name === 'placePortal' && this.placeHook) {
      return this.placeHook(args);
    }
    if (name === 'portalChordHeld') {
      const answer = () => {
        for (const c of (args && args.chords) || []) {
          if (this._satisfies(c.modifiers, c.key)) return { held: true, id: c.id };
        }
        return { held: false };
      };
      return this.chordHook ? this.chordHook(args, answer) : Promise.resolve(answer());
    }
    if (name === 'portalReturnCommit') {
      if (!this.pendingCheck || !args || args.token !== this.pendingCheck.token) {
        return Promise.resolve({ stale: true });
      }
      this.pendingCheck = null;
      return Promise.resolve({ stale: false });
    }
    return Promise.resolve({});
  }

  stop() {}
  last(name) { for (let i = this.sent.length - 1; i >= 0; i--) if (this.sent[i].name === name) return this.sent[i].args; return undefined; }
  all(name) { return this.sent.filter((x) => x.name === name).map((x) => x.args); }
}

function mac(n, displays, helperOpts = {}) {
  const settings = {
    kvm: {
      mouse: true, keyboard: true, driveOther: true, beDriven: true, linked: true, linkedBy: {},
      resistancePx: 0, speed: 1, gestures: true, crossingModifier: 'Shift', portalsOn: false,
      portalKeys: 'there', portalsByPeer: {},
    },
    keys: { hotkey: 'AltRight', lockKeys: 'F14', swapCtrlCmd: false },
    phone: {},
  };
  const helper = new ChordHelper(helperOpts);
  const meshInput = new Input(new EventEmitter(), helper, { target: () => ({ bounds: { x: 0, y: 0, width: 2000, height: 1000 } }) }, { listen: false });
  const fileSend = Object.assign(new EventEmitter(), { dragOn: false, anyPeerDrag: false, peerDragOf: () => false, planDrag: () => null, startDrag: () => null, cancelDrag() {} });
  const drop = { dragIn: { dragging: false, armDrag() {}, onDriven() {}, cancel() {}, release() {} }, cancelDrag() {}, release() {}, armDrag() {} };
  const layoutSync = new LayoutSync({
    bus: n.hub.bus, mesh: n.mesh, selfId: n.id,
    storage: { get: () => settings.layout, set: (l) => { settings.layout = l; } },
    knownIds: () => n.hub.peers().map((p) => p.id),
    myDisplays: () => displays,
    onChange: () => { if (kvm) kvm.layoutChanged(); },
  });
  const kvm = new Kvm({ hub: n.hub, layoutSync, helper, getSettings: () => settings, clipboard: { sendIfChanged: () => true }, input: meshInput, drop, fileSend });
  return { settings, helper, layoutSync, kvm, meshInput };
}

async function setupPair(optsA = {}, optsB = {}) {
  const A = await node('A');
  const B = await node('B');
  await pair(B, A);
  await waitFor(() => linked(A, B), 'linked');
  const a = mac(A, [{ id: '1', name: 'Built-in', x: 0, y: 0, w: 1000, h: 600, primary: true }], optsA);
  const b = mac(B, [{ id: '9', name: 'Studio', x: 0, y: 0, w: 2000, h: 1000, primary: true }], optsB);
  await waitFor(() => a.kvm.helperPortalVersion === 3 && b.kvm.helperPortalVersion === 3, 'portalCapabilities ready');
  a.layoutSync.displaysChanged();
  b.layoutSync.displaysChanged();
  await waitFor(() => (a.layoutSync.allDisplays()[B.id] || []).length && (b.layoutSync.allDisplays()[A.id] || []).length, 'displays exchanged');
  await sleep(30);
  return { A, B, a, b };
}

const tests = [];
const test = (name, fn) => tests.push([name, fn]);

test('finding 1: phone or web keys left in the shared injector do not satisfy the driver’s chord; local keyboard still counts', async () => {
  const { A, B, a, b } = await setupPair();
  try {
    const rule = { id: 'p1', source: { display: '1', side: 'right', from: 0.2, to: 0.8 }, target: { display: '9', side: 'bottom', from: 0.2, to: 0.8 }, modifiers: ['Command'], key: 'KeyK' };
    assert.ok(a.kvm.setPortals([rule], B.id));
    a.settings.kvm.portalsOn = true;
    a.settings.kvm.portalKeys = 'back';
    a.kvm.config();

    // Phone Remote holds KeyK and a web viewer holds MetaLeft on receiver B before KVM take begins.
    const phoneServer = Object.assign(new EventEmitter(), { current: { os: 'android' }, sendToClient() {} });
    const phone = new PhoneRemote({ server: phoneServer, helper: b.helper, atHome: () => b.kvm.mode === 'home', getSettings: () => ({}) });
    phoneServer.emit('t:' + T.REMOTE_KEY_DOWN, { code: 'KeyK' });
    const web = new Input(new EventEmitter(), b.helper, { target: () => ({ bounds: { x: 0, y: 0, width: 2000, height: 1000 } }) },
      { webScreen: true, enabled: () => b.kvm.mode === 'home', swapKeys: () => false });
    web.server.emit('t:' + T.IN_KEY_DOWN, { t: T.IN_KEY_DOWN, code: 'MetaLeft' });
    assert.ok(b.helper.injectedDown.has('KeyK') && b.helper.injectedMods.has('MetaLeft'), 'foreign sessions populated shared injector');

    const cfg = a.helper.last('kvmConfig');
    a.helper.emit('event', 'portal', { id: cfg.portals[0].id, offset: 0.5 });
    await waitFor(() => b.kvm.mode === 'driven', 'B driven');
    assert.strictEqual(b.helper.last('armReturn').remoteChordCheck, true, 'capable pair enables remote chord check');

    // Driver holds ONLY Command (phone left KeyK in B's injector): must NOT return.
    a.helper.physKey('MetaLeft', true);
    const ask1 = b.helper.pushReturnPortal(0);
    assert.strictEqual(ask1.kind, 'asked');
    await waitFor(() => b.helper.all('portalReturnCancel').some((x) => x.token === ask1.token && x.denied === true), 'driver denied partial chord');
    assert.strictEqual(b.kvm.mode, 'driven', 'phone KeyK + driver Command does not return');
    assert.strictEqual(a.kvm.mode, 'driving');

    // Driver holds ONLY KeyK (web viewer left MetaLeft in B's injector): must NOT return.
    a.helper.physKey('MetaLeft', false);
    a.helper.physKey('KeyK', true);
    const ask2 = b.helper.pushReturnPortal(0);
    assert.strictEqual(ask2.kind, 'asked');
    await waitFor(() => b.helper.all('portalReturnCancel').some((x) => x.token === ask2.token && x.denied === true), 'driver denied K alone');
    assert.strictEqual(b.kvm.mode, 'driven', 'web MetaLeft + driver KeyK does not return');

    // Driver holds BOTH Command and KeyK: returns cleanly.
    a.helper.physKey('MetaLeft', true);
    const ask3 = b.helper.pushReturnPortal(0);
    assert.strictEqual(ask3.kind, 'asked');
    await waitFor(() => a.kvm.mode === 'home' && b.kvm.mode === 'home', 'driver holding full chord returns');
    a.helper.physKey('MetaLeft', false);
    a.helper.physKey('KeyK', false);

    // Modifier-only portal (Command, no extra key): a web viewer leaving MetaLeft in shared injector flags
    // must not satisfy it unless the driver itself holds Command.
    const modRule = { id: 'pMod', source: { display: '1', side: 'right', from: 0.2, to: 0.8 }, target: { display: '9', side: 'bottom', from: 0.2, to: 0.8 }, modifiers: ['Command'], key: '' };
    assert.ok(a.kvm.setPortals([modRule], B.id));
    a.kvm.config();
    web.server.emit('t:' + T.IN_KEY_DOWN, { t: T.IN_KEY_DOWN, code: 'MetaLeft' });
    assert.ok(b.helper.injectedMods.has('MetaLeft'), 'web viewer left Command in B injector');
    a.helper.emit('event', 'portal', { id: a.helper.last('kvmConfig').portals[0].id, offset: 0.5 });
    await waitFor(() => b.kvm.mode === 'driven', 'B driven for modifier-only portal');
    const askModNo = b.helper.pushReturnPortal(0);
    assert.strictEqual(askModNo.kind, 'asked');
    await waitFor(() => b.helper.all('portalReturnCancel').some((x) => x.token === askModNo.token && x.denied === true), 'web Command alone denied');
    assert.strictEqual(b.kvm.mode, 'driven');
    a.helper.physKey('MetaLeft', true);
    b.helper.pushReturnPortal(0);
    await waitFor(() => a.kvm.mode === 'home' && b.kvm.mode === 'home', 'driver Command returns');
    a.helper.physKey('MetaLeft', false);

    // Restore Command-K rule and verify receiver's own physical keyboard still satisfies the chord locally.
    assert.ok(a.kvm.setPortals([rule], B.id));
    a.kvm.config();
    const checksBefore = a.helper.all('portalChordHeld').length;
    a.helper.emit('event', 'portal', { id: a.helper.last('kvmConfig').portals[0].id, offset: 0.5 });
    await waitFor(() => b.kvm.mode === 'driven', 'B driven again');
    b.helper.physKey('MetaLeft', true);
    b.helper.physKey('KeyK', true);
    const localHit = b.helper.pushReturnPortal(0);
    assert.strictEqual(localHit.kind, 'local', 'receiver keyboard returns locally without asking driver');
    await waitFor(() => a.kvm.mode === 'home' && b.kvm.mode === 'home', 'local chord returned home');
    assert.strictEqual(a.helper.all('portalChordHeld').length, checksBefore, 'no driver ask when held locally');
    clearTimeout(phone.usingTimer);
  } finally {
    close(A, B);
  }
});

test('finding 2: chord held before entry returns, released key blocks return, and keyboard sharing off works without sending keystrokes', async () => {
  const { A, B, a, b } = await setupPair();
  try {
    const rule = { id: 'p1', source: { display: '1', side: 'right', from: 0, to: 1 }, target: { display: '9', side: 'left', from: 0, to: 1 }, modifiers: ['Command'], key: 'KeyK' };
    assert.ok(a.kvm.setPortals([rule], B.id));
    a.settings.kvm.portalsOn = true;
    a.settings.kvm.portalKeys = 'both';
    a.kvm.config();
    const cfg = a.helper.last('kvmConfig');

    // 1. Hold Command-K BEFORE crossing; no key-down is sent to B on entry.
    a.helper.physKey('MetaLeft', true);
    a.helper.physKey('KeyK', true);
    a.helper.emit('event', 'portal', { id: cfg.portals[0].id, offset: 0.5 });
    await waitFor(() => b.kvm.mode === 'driven', 'B driven');
    assert.strictEqual(b.helper.injectedDown.has('KeyK'), false, 'B never received KeyK down');
    const ask1 = b.helper.pushReturnPortal(0);
    assert.strictEqual(ask1.kind, 'asked');
    await waitFor(() => a.kvm.mode === 'home' && b.kvm.mode === 'home', 'chord held before entry returns');

    // 2. Enter again with Command-K held, simulate autorepeat reaching B, then release physical KeyK on A.
    a.helper.emit('event', 'portal', { id: cfg.portals[0].id, offset: 0.5 });
    await waitFor(() => b.kvm.mode === 'driven', 'B driven again');
    a.helper.emit('event', 'ev', { ev: { t: T.K_KEY_DOWN, code: 'KeyK' } }); // autorepeat forwarded
    await waitFor(() => b.helper.injectedDown.has('KeyK'), 'autorepeat reached B');
    a.helper.physKey('KeyK', false); // physical key-up consumed locally on A (never forwarded)
    const ask2 = b.helper.pushReturnPortal(0);
    await waitFor(() => b.helper.all('portalReturnCancel').some((x) => x.token === ask2.token && x.denied === true), 'released KeyK denies return');
    assert.strictEqual(b.kvm.mode, 'driven', 'later Command alone does not return after KeyK was released');
    a.helper.physKey('MetaLeft', false);
    a.kvm.home();
    await waitFor(() => a.kvm.mode === 'home' && b.kvm.mode === 'home', 'both home');

    // 3. Mouse sharing ON, keyboard sharing OFF: no keystrokes travel, yes/no chord ask still works, arbitrary portal id rejected.
    a.settings.kvm.keyboard = false;
    a.kvm.config();
    const wireKeys = [];
    B.hub.bus.on(T.K_KEY_DOWN, (m) => wireKeys.push(m));
    B.hub.bus.on(T.K_KEY_UP, (m) => wireKeys.push(m));
    a.helper.emit('event', 'portal', { id: cfg.portals[0].id, offset: 0.5 });
    await waitFor(() => b.kvm.mode === 'driven', 'B driven with keyboard sharing off');

    // Privacy check: forged ask for a non-configured portal id gets held: false without querying helper.
    const replies = [];
    B.hub.bus.on(T.KVM_PORTAL_CHORD, (m) => replies.push(m));
    const heldCallsBefore = a.helper.all('portalChordHeld').length;
    B.hub.bus.send(A.id, { t: T.KVM_PORTAL_CHECK, route: b.kvm.peerRoute, req: 999, ids: ['forged-probe'] });
    await waitFor(() => replies.some((r) => r.req === 999), 'forged ask answered');
    assert.strictEqual(replies.find((r) => r.req === 999).held, false);
    assert.strictEqual(a.helper.all('portalChordHeld').length, heldCallsBefore, 'forged id never queried helper');

    // Real chord held on A while keyboard sharing is off: returns cleanly with zero keystrokes sent.
    a.helper.physKey('MetaLeft', true);
    a.helper.physKey('KeyK', true);
    const ask3 = b.helper.pushReturnPortal(0);
    assert.strictEqual(ask3.kind, 'asked');
    await waitFor(() => a.kvm.mode === 'home' && b.kvm.mode === 'home', 'returns with keyboard sharing off');
    assert.strictEqual(wireKeys.length, 0, 'no keystrokes sent when keyboard sharing is off');
  } finally {
    close(A, B);
  }
});

test('finding 3: key pressed during placePortal on WebSocket path still counts on return', async () => {
  const { A, B, a, b } = await setupPair();
  try {
    const rule = { id: 'p1', source: { display: '1', side: 'right', from: 0, to: 1 }, target: { display: '9', side: 'left', from: 0, to: 1 }, modifiers: ['Command'], key: 'KeyK' };
    assert.ok(a.kvm.setPortals([rule], B.id));
    a.settings.kvm.portalsOn = true;
    a.settings.kvm.portalKeys = 'back';
    a.kvm.config();

    let finishPlace = null;
    b.helper.placeHook = () => new Promise((resolve) => { finishPlace = () => resolve({}); });

    const cfg = a.helper.last('kvmConfig');
    a.helper.emit('event', 'portal', { id: cfg.portals[0].id, offset: 0.5 });
    await waitFor(() => b.kvm.pendingPortal && finishPlace, 'B waiting for placePortal');
    assert.strictEqual(b.kvm.mode, 'home');

    // Press Command-K while B is still waiting for placePortal; unnumbered WSS k.kd goes through _onWire -> _onK and is dropped.
    a.helper.physKey('MetaLeft', true);
    a.helper.physKey('KeyK', true);
    b.kvm._onWire({ t: T.K_KEY_DOWN, code: 'MetaLeft' }, A.id);
    b.kvm._onWire({ t: T.K_KEY_DOWN, code: 'KeyK' }, A.id);
    assert.strictEqual(b.helper.injectedDown.has('KeyK'), false, 'WSS key-down during placement was dropped on B');

    finishPlace();
    await waitFor(() => b.kvm.mode === 'driven', 'B became driven');
    const ask = b.helper.pushReturnPortal(0);
    assert.strictEqual(ask.kind, 'asked');
    await waitFor(() => a.kvm.mode === 'home' && b.kvm.mode === 'home', 'key held from placement window returns');
  } finally {
    close(A, B);
  }
});

test('finding 4: German-layout driver with US-layout receiver accepts physical KeyY and rejects KeyZ', async () => {
  const germanLayout = { KeyY: 'z', KeyZ: 'y', KeyA: 'a', KeyK: 'k' };
  const usLayout = { KeyY: 'y', KeyZ: 'z', KeyA: 'a', KeyK: 'k' };
  const { A, B, a, b } = await setupPair({ layout: germanLayout }, { layout: usLayout });
  try {
    const ruleZ = { id: 'pZ', source: { display: '1', side: 'right', from: 0, to: 0.5 }, target: { display: '9', side: 'left', from: 0, to: 1 }, modifiers: ['Command'], key: 'KeyZ' };
    const ruleY = { id: 'pY', source: { display: '1', side: 'right', from: 0.5, to: 1 }, target: { display: '9', side: 'left', from: 0, to: 1 }, modifiers: ['Command'], key: 'KeyY' };
    assert.ok(a.kvm.setPortals([ruleY], B.id));
    a.settings.kvm.portalsOn = true;
    a.settings.kvm.portalKeys = 'back';
    a.kvm.config();

    const cfg = a.helper.last('kvmConfig');
    a.helper.emit('event', 'portal', { id: cfg.portals[0].id, offset: 0.75 });
    await waitFor(() => b.kvm.mode === 'driven', 'B driven');
    await waitFor(() => a.kvm.keys.map.KeyY === 'z' && b.kvm.keys.map.KeyY === 'y', 'key layouts refreshed');

    // Driver presses Command + physical KeyZ (types 'y' on German, so B's KeyLayout injects KeyY on US receiver!).
    a.helper.physKey('MetaLeft', true);
    a.helper.physKey('KeyZ', true);
    a.helper.emit('event', 'ev', { ev: { t: T.K_KEY_DOWN, code: 'MetaLeft' } });
    a.helper.emit('event', 'ev', { ev: { t: T.K_KEY_DOWN, code: 'KeyZ' } });
    await waitFor(() => b.helper.injectedDown.has('KeyY'), 'US receiver injected translated KeyY');

    const askWrong = b.helper.pushReturnPortal(0);
    assert.strictEqual(askWrong.kind, 'asked');
    await waitFor(() => b.helper.all('portalReturnCancel').some((x) => x.token === askWrong.token && x.denied === true), 'physical KeyZ rejected');
    assert.strictEqual(b.kvm.mode, 'driven', 'KeyZ must not satisfy a portal bound to physical KeyY');

    // Release KeyZ, press physical KeyY (types 'z' on German, so B's KeyLayout injects KeyZ on US receiver!).
    a.helper.physKey('KeyZ', false);
    a.helper.emit('event', 'ev', { ev: { t: T.K_KEY_UP, code: 'KeyZ' } });
    a.helper.physKey('KeyY', true);
    a.helper.emit('event', 'ev', { ev: { t: T.K_KEY_DOWN, code: 'KeyY' } });
    await waitFor(() => b.helper.injectedDown.has('KeyZ'), 'US receiver injected translated KeyZ');

    const askRight = b.helper.pushReturnPortal(0);
    assert.strictEqual(askRight.kind, 'asked');
    await waitFor(() => a.kvm.mode === 'home' && b.kvm.mode === 'home', 'physical KeyY returns even when translated to KeyZ');

    // Overlapping target portals (pZ and pY share B's left edge): holding physical KeyY selects pY, not pZ.
    assert.ok(a.kvm.setPortals([ruleZ, ruleY], B.id));
    a.kvm.config();
    a.helper.emit('event', 'portal', { id: a.helper.last('kvmConfig').portals[0].id, offset: 0.25 });
    await waitFor(() => b.kvm.mode === 'driven', 'B driven with overlapping return portals');
    const askBoth = b.helper.pushReturnPortal([0, 1], { portalOffset: 0.5 });
    assert.strictEqual(askBoth.kind, 'asked');
    await waitFor(() => a.kvm.mode === 'home' && b.kvm.mode === 'home', 'multi-candidate ask picks pY');
    assert.strictEqual(a.helper.last('placePortal').offset, 0.75, 'landed on pY’s source stretch (0.5..1), not pZ’s');
  } finally {
    close(A, B);
  }
});

test('finding 5: Control-Space returns even when receiver’s input-source shortcut swallows Space', async () => {
  const { A, B, a, b } = await setupPair({}, { swallowCtrlSpace: true });
  try {
    const rule = { id: 'pSpace', source: { display: '1', side: 'right', from: 0, to: 1 }, target: { display: '9', side: 'left', from: 0, to: 1 }, modifiers: ['Control'], key: 'Space' };
    assert.ok(a.kvm.setPortals([rule], B.id));
    a.settings.kvm.portalsOn = true;
    a.settings.kvm.portalKeys = 'back';
    a.kvm.config();

    const cfg = a.helper.last('kvmConfig');
    a.helper.emit('event', 'portal', { id: cfg.portals[0].id, offset: 0.5 });
    await waitFor(() => b.kvm.mode === 'driven', 'B driven');

    a.helper.physKey('ControlLeft', true);
    a.helper.physKey('Space', true);
    a.helper.emit('event', 'ev', { ev: { t: T.K_KEY_DOWN, code: 'ControlLeft' } });
    a.helper.emit('event', 'ev', { ev: { t: T.K_KEY_DOWN, code: 'Space' } });
    await waitFor(() => b.helper.injectedMods.has('ControlLeft'), 'Control arrived on B');
    await sleep(30);
    assert.strictEqual(b.helper.injectedDown.has('Space'), false, 'receiver input-source shortcut swallowed Space');

    const ask = b.helper.pushReturnPortal(0);
    assert.strictEqual(ask.kind, 'asked');
    await waitFor(() => a.kvm.mode === 'home' && b.kvm.mode === 'home', 'Control-Space returns through driver ask');
  } finally {
    close(A, B);
  }
});

test('mixed versions and timeout fallback: old peer keeps today’s behaviour without asks, timeout falls back cleanly', async () => {
  // 1. Old driver (no chordCheck capability) -> New receiver
  const { A, B, a, b } = await setupPair({ chordCheck: false }, { chordCheck: true });
  try {
    const rule = { id: 'p1', source: { display: '1', side: 'right', from: 0, to: 1 }, target: { display: '9', side: 'left', from: 0, to: 1 }, modifiers: ['Command'], key: 'KeyK' };
    assert.ok(a.kvm.setPortals([rule], B.id));
    a.settings.kvm.portalsOn = true;
    a.settings.kvm.portalKeys = 'back';
    a.kvm.config();

    const takes = [];
    const checks = [];
    B.hub.bus.on(T.KVM_TAKE, (m) => takes.push(m));
    A.hub.bus.on(T.KVM_PORTAL_CHECK, (m) => checks.push(m));
    const cfg = a.helper.last('kvmConfig');
    a.helper.emit('event', 'portal', { id: cfg.portals[0].id, offset: 0.5 });
    await waitFor(() => b.kvm.mode === 'driven', 'B driven by old peer');
    assert.strictEqual(takes[0].portalChordV1, undefined, 'old driver does not advertise portalChordV1');
    assert.strictEqual(b.helper.last('armReturn').remoteChordCheck, undefined, 'new receiver does not enable remote ask for old driver');
    assert.strictEqual(b.helper.pushReturnPortal(0).kind, 'denied', 'no ask sent to old driver when local chord absent');
    await sleep(40);
    assert.strictEqual(checks.length, 0, 'zero kvm.portal.check sent to old peer');
    // Local keyboard on receiver still returns cleanly.
    b.helper.physKey('MetaLeft', true);
    b.helper.physKey('KeyK', true);
    assert.strictEqual(b.helper.pushReturnPortal(0).kind, 'local');
    await waitFor(() => a.kvm.mode === 'home' && b.kvm.mode === 'home', 'old driver returns cleanly');
  } finally {
    close(A, B);
  }

  // 2. New driver -> Old receiver (ignores portalChordV1, never sends kvm.portal.check)
  const pair2 = await setupPair({ chordCheck: true }, { chordCheck: false });
  try {
    const { A: A2, B: B2, a: a2, b: b2 } = pair2;
    const rule = { id: 'p1', source: { display: '1', side: 'right', from: 0, to: 1 }, target: { display: '9', side: 'left', from: 0, to: 1 }, modifiers: ['Command'], key: 'KeyK' };
    assert.ok(a2.kvm.setPortals([rule], B2.id));
    a2.settings.kvm.portalsOn = true;
    a2.settings.kvm.portalKeys = 'back';
    a2.kvm.config();
    const cfg = a2.helper.last('kvmConfig');
    a2.helper.emit('event', 'portal', { id: cfg.portals[0].id, offset: 0.5 });
    await waitFor(() => b2.kvm.mode === 'driven', 'old receiver driven by new driver');
    assert.strictEqual(b2.helper.last('armReturn').remoteChordCheck, undefined);
    b2.helper.emit('event', 'return', { side: 'left', offset: 0.5, portal: 0, portalOffset: 0.5 });
    await waitFor(() => a2.kvm.mode === 'home' && b2.kvm.mode === 'home', 'new driver handles old receiver return cleanly');
  } finally {
    close(pair2.A, pair2.B);
  }

  // 3. Timeout fallback when driver fails to answer in time.
  const pair3 = await setupPair({ chordCheck: true }, { chordCheck: true });
  try {
    const { A: A3, B: B3, a: a3, b: b3 } = pair3;
    b3.kvm.portalCheckTimeoutMs = 50;
    const rule = { id: 'p1', source: { display: '1', side: 'right', from: 0, to: 1 }, target: { display: '9', side: 'left', from: 0, to: 1 }, modifiers: ['Command'], key: 'KeyK' };
    assert.ok(a3.kvm.setPortals([rule], B3.id));
    a3.settings.kvm.portalsOn = true;
    a3.settings.kvm.portalKeys = 'back';
    a3.kvm.config();

    let releaseDriverReply = null;
    a3.helper.chordHook = (_args, answer) => new Promise((resolve) => { releaseDriverReply = () => resolve(answer()); });
    a3.helper.physKey('MetaLeft', true);
    a3.helper.physKey('KeyK', true);

    const cfg = a3.helper.last('kvmConfig');
    a3.helper.emit('event', 'portal', { id: cfg.portals[0].id, offset: 0.5 });
    await waitFor(() => b3.kvm.mode === 'driven', 'B3 driven');
    const ask = b3.helper.pushReturnPortal(0);
    assert.strictEqual(ask.kind, 'asked');
    await waitFor(() => b3.helper.all('portalReturnCancel').some((x) => x.token === ask.token && x.timeout === true), 'timeout cancelled pending ask');
    assert.strictEqual(b3.kvm.pendingPortalCheck, null);
    assert.strictEqual(b3.kvm.mode, 'driven', 'timeout with no local chord does not cross');

    // Late answer after timeout must be ignored.
    await waitFor(() => !!releaseDriverReply, 'driver ask arrived');
    releaseDriverReply();
    await sleep(50);
    assert.strictEqual(b3.kvm.mode, 'driven', 'stale answer after timeout is ignored');

    // If local keyboard holds the chord when a timeout happens, fallback returns locally.
    releaseDriverReply = null;
    const ask2 = b3.helper.pushReturnPortal(0);
    assert.strictEqual(ask2.kind, 'asked');
    b3.helper.physKey('MetaLeft', true);
    b3.helper.physKey('KeyK', true);
    await waitFor(() => a3.kvm.mode === 'home' && b3.kvm.mode === 'home', 'timeout falls back to local keyboard');
  } finally {
    close(pair3.A, pair3.B);
  }
});

test('cancellation: Release, disconnect, helper teardown, and driver switch while chord is held cancel pending asks', async () => {
  const A = await node('A');
  const B = await node('B');
  const C = await node('C');
  try {
    await pair(B, A);
    await pair(C, B);
    await waitFor(() => linked(A, B) && linked(C, B), 'A-B and C-B linked');
    const a = mac(A, [{ id: '1', name: 'A-1', x: 0, y: 0, w: 1000, h: 600, primary: true }]);
    const b = mac(B, [{ id: '9', name: 'B-9', x: 0, y: 0, w: 2000, h: 1000, primary: true }]);
    const c = mac(C, [{ id: '2', name: 'C-2', x: 0, y: 0, w: 1000, h: 600, primary: true }]);
    await waitFor(() => a.kvm.helperPortalVersion === 3 && b.kvm.helperPortalVersion === 3 && c.kvm.helperPortalVersion === 3, 'all helpers ready');
    a.layoutSync.displaysChanged(); b.layoutSync.displaysChanged(); c.layoutSync.displaysChanged();
    await waitFor(() => (a.layoutSync.allDisplays()[B.id] || []).length && (c.layoutSync.allDisplays()[B.id] || []).length, 'displays exchanged');
    await sleep(30);

    const ruleA = { id: 'pA', source: { display: '1', side: 'right', from: 0, to: 1 }, target: { display: '9', side: 'left', from: 0, to: 1 }, modifiers: ['Command'], key: 'KeyK' };
    const ruleC = { id: 'pC', source: { display: '2', side: 'left', from: 0, to: 1 }, target: { display: '9', side: 'right', from: 0, to: 1 }, modifiers: ['Command'], key: 'KeyK' };
    assert.ok(a.kvm.setPortals([ruleA], B.id));
    assert.ok(c.kvm.setPortals([ruleC], B.id));
    a.settings.kvm.portalsOn = true; a.settings.kvm.portalKeys = 'back'; a.kvm.config();
    c.settings.kvm.portalsOn = true; c.settings.kvm.portalKeys = 'back'; c.kvm.config();

    // 1. Release during an in-flight ask cancels it; late held:true is ignored.
    let finishA = null;
    a.helper.chordHook = (_args, answer) => new Promise((resolve) => { finishA = () => resolve(answer()); });
    a.helper.physKey('MetaLeft', true);
    a.helper.physKey('KeyK', true);
    const homesA = [];
    A.hub.bus.on(T.KVM_HOME, (m) => homesA.push(m));

    a.helper.emit('event', 'portal', { id: a.helper.last('kvmConfig').portals[0].id, offset: 0.5 });
    await waitFor(() => b.kvm.mode === 'driven', 'B driven by A');
    const route1 = b.kvm.peerRoute;
    const askRel = b.helper.pushReturnPortal(0);
    assert.strictEqual(askRel.kind, 'asked', 'Release test expects remote ask');
    await waitFor(() => !!finishA, 'A received portal check');
    a.kvm.goHome('released');
    await waitFor(() => b.kvm.mode === 'home', 'B released');
    assert.strictEqual(b.kvm.pendingPortalCheck, null, 'Release cleared pending ask');
    assert.ok(b.helper.all('portalReturnCancel').some((x) => x.token === askRel.token));
    // Even if a forged/late kvm.portal.chord arrives now, B stays home and sends no kvm.home.
    B.hub.sessions.get(A.id).inject({ t: T.KVM_PORTAL_CHORD, route: route1, req: 1, held: true, id: 'pA' });
    finishA();
    await sleep(40);
    assert.strictEqual(homesA.length, 0, 'no stale kvm.home after Release');

    // 2. Driver switch while A holds the chord: A releases, C takes B without holding the chord.
    finishA = null;
    a.helper.emit('event', 'portal', { id: a.helper.last('kvmConfig').portals[0].id, offset: 0.5 });
    await waitFor(() => b.kvm.mode === 'driven' && b.kvm.partner === A.id, 'B driven by A again');
    const routeA = b.kvm.peerRoute;
    const askSwitch = b.helper.pushReturnPortal(0);
    const pendingReq = b.kvm.pendingPortalCheck.req;
    await waitFor(() => !!finishA, 'A received second portal check');
    a.kvm.goHome('switch');
    await waitFor(() => b.kvm.mode === 'home', 'B released by A');
    c.helper.emit('event', 'portal', { id: c.helper.last('kvmConfig').portals[0].id, offset: 0.5 });
    await waitFor(() => b.kvm.mode === 'driven' && b.kvm.partner === C.id, 'C now drives B');
    // Inject A's late held:true answer while C drives B; must be rejected!
    B.hub.sessions.get(A.id).inject({ t: T.KVM_PORTAL_CHORD, route: routeA, req: pendingReq, held: true, id: 'pA' });
    finishA();
    await sleep(40);
    assert.strictEqual(b.kvm.mode, 'driven');
    assert.strictEqual(b.kvm.partner, C.id, 'A’s stale answer does not end C’s session');
    // Pushing C's portal while C does NOT hold Command-K asks C and gets denied (A still holds Command-K!).
    const askC1 = b.helper.pushReturnPortal(0);
    await waitFor(() => b.helper.all('portalReturnCancel').some((x) => x.token === askC1.token && x.denied === true), 'C denied');
    assert.strictEqual(b.kvm.partner, C.id);
    // C presses Command-K -> returns to C.
    c.helper.physKey('MetaLeft', true);
    c.helper.physKey('KeyK', true);
    b.helper.pushReturnPortal(0);
    await waitFor(() => c.kvm.mode === 'home' && b.kvm.mode === 'home', 'C’s chord returns to C');
    c.helper.physKey('MetaLeft', false);
    c.helper.physKey('KeyK', false);

    // 3. Cursor lock and helper teardown cancel pending asks cleanly.
    finishA = null;
    a.helper.emit('event', 'portal', { id: a.helper.last('kvmConfig').portals[0].id, offset: 0.5 });
    await waitFor(() => b.kvm.mode === 'driven' && b.kvm.partner === A.id, 'B driven by A before lock');
    const askLock = b.helper.pushReturnPortal(0);
    await waitFor(() => !!finishA, 'A received check before lock');
    b.kvm.setLocked(true);
    assert.strictEqual(b.kvm.pendingPortalCheck, null, 'lock cancelled pending ask');
    assert.ok(b.helper.all('portalReturnCancel').some((x) => x.token === askLock.token));
    finishA();
    await sleep(30);
    assert.strictEqual(b.kvm.mode, 'driven', 'late reply after lock does not return');
    b.kvm.setLocked(false);

    finishA = null;
    b.helper.pushReturnPortal(0);
    await waitFor(() => !!finishA, 'A received check before teardown');
    b.helper.running = false;
    b.helper.emit('exit', 1);
    assert.strictEqual(b.kvm.mode, 'home');
    assert.strictEqual(b.kvm.pendingPortalCheck, null, 'helper exit cancelled pending ask');
    b.helper.running = true;
    b.helper.emit('ready');
    await waitFor(() => b.kvm.helperChordCheck, 'B helper back');
    a.kvm.goHome('');
    await waitFor(() => a.kvm.mode === 'home', 'A home');

    // 4. Disconnect and shutdown during pending ask cancel it.
    finishA = null;
    a.helper.emit('event', 'portal', { id: a.helper.last('kvmConfig').portals[0].id, offset: 0.5 });
    await waitFor(() => b.kvm.mode === 'driven' && b.kvm.partner === A.id, 'B driven by A before disconnect');
    b.helper.pushReturnPortal(0);
    await waitFor(() => !!finishA, 'A received fourth check');
    b.kvm._onPeerDown(A.id);
    assert.strictEqual(b.kvm.mode, 'home');
    assert.strictEqual(b.kvm.pendingPortalCheck, null, 'disconnect cancelled pending ask');
    finishA();
    await sleep(30);
    assert.strictEqual(b.kvm.mode, 'home');
  } finally {
    close(A, B, C);
  }
});

test('neighbours: unkeyed portals, directional keys (there/back/both), and two receivers in a row (A -> B -> C)', async () => {
  const A = await node('A');
  const B = await node('B');
  const C = await node('C');
  try {
    await pair(B, A);
    await pair(C, A);
    await pair(B, C);
    await waitFor(() => linked(A, B) && linked(A, C) && linked(B, C), 'triangle linked');
    const a = mac(A, [{ id: '1', name: 'A-1', x: 0, y: 0, w: 1000, h: 600, primary: true }]);
    const b = mac(B, [{ id: '9', name: 'B-9', x: 0, y: 0, w: 2000, h: 1000, primary: true }]);
    const c = mac(C, [{ id: '8', name: 'C-8', x: 0, y: 0, w: 1600, h: 900, primary: true }]);
    await waitFor(() => a.kvm.helperPortalVersion === 3 && b.kvm.helperPortalVersion === 3 && c.kvm.helperPortalVersion === 3, 'all helpers ready');
    a.layoutSync.displaysChanged(); b.layoutSync.displaysChanged(); c.layoutSync.displaysChanged();
    await waitFor(() => (a.layoutSync.allDisplays()[B.id] || []).length && (a.layoutSync.allDisplays()[C.id] || []).length, 'displays exchanged');

    // Place A - B - C in a row.
    assert.strictEqual(a.layoutSync.place(A.id, 0, 0), true);
    assert.strictEqual(a.layoutSync.place(B.id, 1, 0), true);
    assert.strictEqual(a.layoutSync.place(C.id, 2, 0), true);
    await waitFor(() => b.layoutSync.neighbors().left === A.id && b.layoutSync.neighbors().right === C.id, 'layout synced');

    const checks = [];
    A.hub.bus.on(T.KVM_PORTAL_CHECK, (m, from) => checks.push({ from, m }));

    // 1. Portal with NO chord: no remoteChordCheck, returns immediately with zero asks.
    const freeRule = { id: 'free', source: { display: '1', side: 'top', from: 0, to: 0.5 }, target: { display: '9', side: 'bottom', from: 0, to: 1 }, modifiers: [], key: '' };
    assert.ok(a.kvm.setPortals([freeRule], B.id));
    a.settings.kvm.portalsOn = true;
    a.settings.kvm.portalKeys = 'both';
    a.kvm.config();
    a.helper.emit('event', 'portal', { id: a.helper.last('kvmConfig').portals[0].id, offset: 0.25 });
    await waitFor(() => b.kvm.mode === 'driven', 'B driven via unkeyed portal');
    assert.strictEqual(b.helper.last('armReturn').remoteChordCheck, undefined, 'unkeyed portal needs no remote check');
    assert.strictEqual(b.helper.pushReturnPortal(0).kind, 'local');
    await waitFor(() => a.kvm.mode === 'home' && b.kvm.mode === 'home', 'unkeyed portal returned');
    assert.strictEqual(checks.length, 0, 'unkeyed portal sent zero chord checks');

    // 2. Directional keys = 'there': keys on entry only, return is unkeyed and sends zero asks.
    const keyedB = { id: 'pB', source: { display: '1', side: 'top', from: 0, to: 0.5 }, target: { display: '9', side: 'bottom', from: 0, to: 1 }, modifiers: ['Command'], key: 'KeyK' };
    assert.ok(a.kvm.setPortals([keyedB], B.id));
    a.settings.kvm.portalKeys = 'there';
    a.kvm.config();
    assert.deepStrictEqual(a.helper.last('kvmConfig').portals[0].modifiers, ['Command']);
    a.helper.emit('event', 'portal', { id: a.helper.last('kvmConfig').portals[0].id, offset: 0.25 });
    await waitFor(() => b.kvm.mode === 'driven', 'B driven with portalKeys=there');
    assert.strictEqual(b.helper.last('armReturn').remoteChordCheck, undefined);
    assert.strictEqual(b.helper.pushReturnPortal(0).kind, 'local');
    await waitFor(() => a.kvm.mode === 'home' && b.kvm.mode === 'home', 'portalKeys=there returned without keys');
    assert.strictEqual(checks.length, 0);

    // 3. Two receivers in a row (A -> B -> C via kvm.next), with keyed return portal on C.
    const keyedC = { id: 'pC', source: { display: '1', side: 'top', from: 0.5, to: 1 }, target: { display: '8', side: 'bottom', from: 0, to: 1 }, modifiers: ['Command'], key: 'KeyK' };
    assert.ok(a.kvm.setPortals([keyedC], C.id));
    a.settings.kvm.portalKeys = 'back';
    a.kvm.config();
    // A crosses ordinary right edge into B.
    a.helper.emit('event', 'edge', { side: 'right', offset: 0.5 });
    await waitFor(() => b.kvm.mode === 'driven' && a.kvm.partner === B.id, 'A drives B');
    const routeB = b.kvm.peerRoute;
    // B passes cursor on to C via B's right edge (kvm.next).
    b.helper.emit('event', 'return', { side: 'right', offset: 0.5 });
    await waitFor(() => c.kvm.mode === 'driven' && a.kvm.partner === C.id && b.kvm.mode === 'home', 'A now drives C');
    assert.strictEqual(c.helper.last('armReturn').remoteChordCheck, true, 'C armed keyed portal return to A');

    // A stale check from B (no longer the partner) is ignored by A.
    const bReplies = [];
    B.hub.bus.on(T.KVM_PORTAL_CHORD, (m) => bReplies.push(m));
    B.hub.bus.send(A.id, { t: T.KVM_PORTAL_CHECK, route: routeB, req: 77, ids: ['pB'] });
    await sleep(40);
    assert.strictEqual(bReplies.length, 0, 'A ignores stale check from former receiver B');

    // On C, pushing pC without chord is denied; holding Command-K on A returns C straight home to A onto pC's source.
    const askNo = c.helper.pushReturnPortal(0);
    assert.strictEqual(askNo.kind, 'asked');
    await waitFor(() => c.helper.all('portalReturnCancel').some((x) => x.token === askNo.token && x.denied === true), 'C denied without chord');
    assert.strictEqual(c.kvm.mode, 'driven');

    a.helper.physKey('MetaLeft', true);
    a.helper.physKey('KeyK', true);
    const askYes = c.helper.pushReturnPortal(0, { portalOffset: 0.5 });
    assert.strictEqual(askYes.kind, 'asked');
    await waitFor(() => a.kvm.mode === 'home' && c.kvm.mode === 'home', 'C returned straight home to A via keyed portal');
    assert.strictEqual(a.helper.last('placePortal').display, '1');
    assert.strictEqual(a.helper.last('placePortal').offset, 0.75);
  } finally {
    close(A, B, C);
  }
});

runTests(tests);
