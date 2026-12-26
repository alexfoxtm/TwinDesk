// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Keyed return portals across Multi-device mesh (mac/mesh/kvm.js): driver-side physical chord
// verification across the real Helper JSON envelope, boolean-only privacy, ordinary-edge
// priority, retreat invalidation, commit lifecycle/lock safety, mixed-version build-118 parity,
// Finder/TwinDesk drag handoff, helper restarts, and neighbours.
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
const { Helper } = require('../../helper.js');
const { Kvm } = require('../kvm.js');
const LayoutSync = require('../layout-sync.js');
const store = require('../store.js');
const { PhoneRemote } = require('../../../shared/phone-remote.js');
const { Input } = require('../../input.js');
const { runTests } = require('./lib/run.js');
const { node, close, waitFor, pair, linked } = require('./lib/mesh.js');

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'twindesk-kvm-portal-return-'));
process.on('exit', () => fs.rmSync(tempDir, { recursive: true, force: true }));
store.init(tempDir);
const T = P.T;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const MOD_CODES = {
  Command: ['MetaLeft', 'MetaRight'],
  Control: ['ControlLeft', 'ControlRight'],
  Alt: ['AltLeft', 'AltRight'],
  Shift: ['ShiftLeft', 'ShiftRight'],
};

// Recording helper built on the real mac/helper.js Helper: every request() is serialized to JSON,
// stamped by the production reply envelope ({ ...fields, id: req.id, ok: true }), and parsed back
// through real Helper._onLine(). No process is spawned and no OS input is sent.
class ChordHelper extends Helper {
  constructor({ chordCheck = true, layout = null, swallowCtrlSpace = false } = {}) {
    super();
    this._running = true;
    this.chordCheck = chordCheck;
    this.layout = layout || { KeyA: 'a', KeyK: 'k', KeyY: 'y', KeyZ: 'z' };
    this.swallowCtrlSpace = swallowCtrlSpace;
    this.sent = [];
    this.physicalDown = new Set(); // non-injected physical DOM codes on this Mac's own keyboard
    this.injectedDown = new Set(); // keys injected into this Mac (KVM, phone remote, web)
    this.injectedMods = new Set(); // modifiers injected into this Mac
    this.heldButtons = new Set(); // mouse buttons injected into this Mac
    this.finderDragPaths = []; // active local Finder drag files (when button 0 is held)
    this.twinDeskDragActive = false; // DragIn.shared.active
    this.finderCatcherCalls = []; // points passed to DragIn.shared.swallowLocalDrag
    this.pointer = { x: 99, y: 50 };
    this.postedMoves = []; // { x, y, dragged } matching InjectRelative.swift:38-41
    this.postedButtonUps = []; // { b, x, y, teardown } matching Inject.swift:170-171 and releaseAll:290-291
    this.releaseAllSawButton0 = []; // whether button 0 was still held when releaseAll ran
    this.pendingCheck = null;
    this.preparedCommit = null;
    this.deniedIndices = new Set();
    this.armed = false;
    this.armEpoch = 0;
    this.nextToken = 1;
    this.placeHook = null;
    this.chordHook = null;
    this.commitHook = null;
    this.fallbackHook = null;
  }

  get running() {
    return this._running;
  }

  set running(v) {
    this._running = !!v;
  }

  // Simulate helper process exit: rejects every in-flight Helper.request() just like Helper.start().
  simulateExit(code = 1) {
    this._running = false;
    this.pendingCheck = null;
    this.preparedCommit = null;
    for (const [, p] of this.pending) {
      clearTimeout(p.timer);
      p.reject(new Error('helper exited'));
    }
    this.pending.clear();
    this.emit('exit', code);
  }

  simulateReady() {
    this._running = true;
    this.emit('ready');
  }

  // Simulate pressing/releasing a key on this Mac's physical keyboard.
  physKey(code, down) {
    if (down) this.physicalDown.add(code);
    else this.physicalDown.delete(code);
  }

  _satisfies(modifiers, key, modSet = this.physicalDown, keySet = this.physicalDown) {
    const modsOk = (modifiers || []).every((m) => (MOD_CODES[m] || []).some((c) => modSet.has(c)));
    const keyOk = !key || keySet.has(key);
    return modsOk && keyOk;
  }

  _runReturnDrag(point) {
    if (!this.heldButtons.has(0)) return null;
    if (this.twinDeskDragActive) return { back: true };
    if (!this.finderDragPaths.length) return null;
    this.heldButtons.delete(0);
    this.finderCatcherCalls.push(point);
    return { paths: [...this.finderDragPaths] };
  }

  // Simulate the pointer retreating off the return portal edge while driven.
  retreatReturnPortal() {
    this.deniedIndices.clear();
    if (!this.pendingCheck) return null;
    const token = this.pendingCheck.token;
    this.pendingCheck = null;
    this.emit('event', 'portalReturnRetire', { token });
    return token;
  }

  // Simulate sliding along the edge across overlapping return portals while a check is pending.
  slideReturnPortal(survivingIndices, { offset = 0.8, portalOffset = 0.8 } = {}) {
    if (!this.pendingCheck) return null;
    const keep = new Set(Array.isArray(survivingIndices) ? survivingIndices : [survivingIndices]);
    const kept = this.pendingCheck.candidates
      .filter((c) => keep.has(c.portal))
      .map((c) => ({ ...c, offset, portalOffset }));
    if (!kept.length) {
      const token = this.pendingCheck.token;
      this.pendingCheck = null;
      this.emit('event', 'portalReturnRetire', { token });
      return token;
    }
    this.pendingCheck = { ...this.pendingCheck, candidates: kept };
    return null;
  }

  // Trigger a push on armed return portal index(es), matching production portalChordAccess & evaluatePortalReturn.
  // `fromLocalMouse: false` models an injected driver move (whose legacyFlags come from injectedMods).
  pushReturnPortal(indices, { side = 'bottom', offset = 0.5, portalOffset = 0.5, fromLocalMouse = false, ordinaryEdgeEligible = false } = {}) {
    const arm = this.last('armReturn');
    assert.ok(this.armed && arm && arm.on && Array.isArray(arm.portals), 'armReturn must be active with portals');
    if (this.preparedCommit) return { kind: 'denied' };
    const list = Array.isArray(indices) ? indices : [indices];
    const remoteEnabled = arm.remoteChordCheck === true;
    const legacyMods = fromLocalMouse ? this.physicalDown : this.injectedMods;
    const stampedEpoch = this.armEpoch > 0 ? this.armEpoch : undefined;
    const candidates = [];
    for (const idx of list) {
      const p = arm.portals[idx];
      assert.ok(p, `portal ${idx} armed`);
      const hasChord = (p.modifiers && p.modifiers.length > 0) || !!p.key;
      if (!remoteEnabled) {
        if (this._satisfies(p.modifiers, p.key, legacyMods, this.physicalDown)) {
          this.pendingCheck = null;
          this.armed = false;
          this.armEpoch = 0;
          const ev = { side: p.side || side, offset, portal: idx, portalOffset, ...(stampedEpoch ? { armEpoch: stampedEpoch } : {}) };
          const d = this._runReturnDrag({ side: ev.side, offset });
          if (d) ev.drag = d;
          this.emit('event', 'return', ev);
          return { kind: 'local', portal: idx };
        }
        continue;
      }
      if (!hasChord || this._satisfies(p.modifiers, p.key)) {
        this.pendingCheck = null;
        this.armed = false;
        this.armEpoch = 0;
        const ev = { side: p.side || side, offset, portal: idx, portalOffset, ...(stampedEpoch ? { armEpoch: stampedEpoch } : {}) };
        const d = this._runReturnDrag({ side: ev.side, offset });
        if (d) ev.drag = d;
        this.emit('event', 'return', ev);
        return { kind: 'local', portal: idx };
      }
      if (!this.pendingCheck && !this.deniedIndices.has(idx)) {
        candidates.push({ portal: idx, side: p.side || side, offset, portalOffset });
      }
    }
    if (arm.portalOnly === false && ordinaryEdgeEligible) {
      this.pendingCheck = null;
      this.armed = false;
      this.armEpoch = 0;
      const ev = { side, offset, ...(stampedEpoch ? { armEpoch: stampedEpoch } : {}) };
      const d = this._runReturnDrag({ side, offset });
      if (d) ev.drag = d;
      this.emit('event', 'return', ev);
      return { kind: 'ordinary', side };
    }
    if (!candidates.length) return { kind: 'denied' };
    const token = this.nextToken++;
    this.pendingCheck = { token, candidates };
    this.emit('event', 'portalReturnCheck', { token, candidates, ...(stampedEpoch ? { armEpoch: stampedEpoch } : {}) });
    return { kind: 'asked', token };
  }

  _deliverReply(reqId, fields) {
    // Production mac-helper reply() envelope: always stamps numeric `id` and `ok: true` over `fields`.
    const line = JSON.stringify({ ...fields, id: reqId, ok: true });
    queueMicrotask(() => {
      if (this._running) this._onLine(line);
    });
  }

  _deliverError(reqId, message) {
    const line = JSON.stringify({ id: reqId, ok: false, error: message });
    queueMicrotask(() => {
      if (this._running) this._onLine(line);
    });
  }

  _write(obj) {
    if (!this._running) return false;
    const wire = JSON.parse(JSON.stringify(obj));
    const { cmd, id, ...args } = wire;
    this.sent.push({ name: cmd, args });

    if (id === undefined) {
      this._handleSend(cmd, args);
      return true;
    }
    this._handleRequest(cmd, args, id);
    return true;
  }

  sendMove(dx, dy) {
    return this._write({ cmd: 'inject', ev: { t: T.K_MOVE, dx, dy } });
  }

  _handleSend(name, args) {
    if (name === 'inject' && args && args.ev) this._recordInject(args.ev);
    else if (name === 'input' && args && args.ev) this._recordInject(args.ev);
    else if (name === 'releaseAll') {
      this.releaseAllSawButton0.push(this.heldButtons.has(0));
      // Mirror production Inject.swift:290-291: releaseAll posts a real button-up at the current pointer for each held button.
      for (const b of this.heldButtons) {
        this.postedButtonUps.push({ b, x: this.pointer.x, y: this.pointer.y, teardown: true });
      }
      this.injectedDown.clear();
      this.injectedMods.clear();
      this.heldButtons.clear();
    } else if (name === 'armReturn') {
      this.pendingCheck = null;
      this.preparedCommit = null;
      this.deniedIndices.clear();
      this.armed = !!(args && args.on);
      this.armEpoch = this.armed && Number.isInteger(args.epoch) ? args.epoch : 0;
    } else if (name === 'portalReturnFinish') {
      if (this.preparedCommit && args && args.token === this.preparedCommit.token) {
        const { hit } = this.preparedCommit;
        this.preparedCommit = null;
        this.armed = false;
        this.armEpoch = 0;
        this._runReturnDrag({ side: hit.side, offset: hit.offset });
      }
    } else if (name === 'portalReturnCancel') {
      if (args && Number.isInteger(args.epoch) && this.armEpoch > 0 && args.epoch !== this.armEpoch) return;
      if (this.preparedCommit && args && args.token === this.preparedCommit.token) {
        this.preparedCommit = null;
        return;
      }
      if (this.pendingCheck && args && args.token === this.pendingCheck.token) {
        const pending = this.pendingCheck;
        this.pendingCheck = null;
        if (args.timeout) {
          const arm = this.last('armReturn');
          const hit = this.armed && arm && arm.on && Array.isArray(arm.portals)
            ? pending.candidates.find((c) => {
              const p = arm.portals[c.portal];
              return p && this._satisfies(p.modifiers, p.key);
            })
            : null;
          if (hit) {
            const stampedEpoch = Number.isInteger(args.epoch) ? args.epoch : (this.armEpoch > 0 ? this.armEpoch : undefined);
            this.armed = false;
            this.armEpoch = 0;
            const ev = {
              side: hit.side, offset: hit.offset, portal: hit.portal, portalOffset: hit.portalOffset,
              fallbackToken: args.token,
              ...(stampedEpoch ? { armEpoch: stampedEpoch } : {}),
            };
            const d = this._runReturnDrag({ side: hit.side, offset: hit.offset });
            if (d) ev.drag = d;
            if (this.fallbackHook) this.fallbackHook(ev, () => this.emit('event', 'return', ev));
            else this.emit('event', 'return', ev);
          } else {
            for (const c of pending.candidates) this.deniedIndices.add(c.portal);
          }
        } else if (args.denied) {
          for (const c of pending.candidates) this.deniedIndices.add(c.portal);
        }
      }
    }
  }

  _handleRequest(name, args, reqId) {
    const replyWith = (p) => {
      Promise.resolve(p).then(
        (fields) => this._deliverReply(reqId, fields || {}),
        (err) => this._deliverError(reqId, err && err.message ? err.message : String(err)),
      );
    };
    if (name === 'portalCapabilities') {
      return replyWith(this.chordCheck ? { version: 3, chordCheck: true } : { version: 3 });
    }
    if (name === 'keyLayout') {
      return replyWith({ layout: this.layout, shift: {}, type: true, selectInput: true });
    }
    if (name === 'placePortal' && this.placeHook) {
      return replyWith(this.placeHook(args));
    }
    if (name === 'portalChordHeld') {
      const answer = () => {
        for (const c of (args && args.chords) || []) {
          if (this._satisfies(c.modifiers, c.key)) return { held: true, chordId: c.id };
        }
        return { held: false };
      };
      return replyWith(this.chordHook ? this.chordHook(args, answer) : answer());
    }
    if (name === 'portalReturnCommit') {
      const doCommit = () => {
        if (args && Number.isFinite(args.deadlineMs) && Date.now() >= args.deadlineMs) {
          if (this.pendingCheck && args.token === this.pendingCheck.token) this.pendingCheck = null;
          return { stale: true };
        }
        if (!this.armed || !this.pendingCheck || !args || args.token !== this.pendingCheck.token) {
          if (this.pendingCheck && args && args.token === this.pendingCheck.token) this.pendingCheck = null;
          return { stale: true };
        }
        const hit = this.pendingCheck.candidates.find((c) => c.portal === args.portal);
        if (!hit) {
          const remaining = this.pendingCheck.candidates.filter((c) => c.portal !== args.portal);
          if (!remaining.length) {
            this.pendingCheck = null;
            return { stale: true };
          }
          this.pendingCheck = { ...this.pendingCheck, candidates: remaining };
          return { stale: true, remaining: remaining.map((c) => c.portal) };
        }
        this.pendingCheck = null;
        this.deniedIndices.clear();
        this.preparedCommit = { token: args.token, hit };
        return { stale: false, side: hit.side, offset: hit.offset, portalOffset: hit.portalOffset };
      };
      return replyWith(this.commitHook ? this.commitHook(args, doCommit) : doCommit());
    }
    replyWith({});
  }

  _recordInject(ev) {
    if (ev.t === T.K_MOVE) {
      this.pointer = { x: this.pointer.x + (Number(ev.dx) || 0), y: this.pointer.y + (Number(ev.dy) || 0) };
      this.postedMoves.push({ x: this.pointer.x, y: this.pointer.y, dragged: this.heldButtons.has(0) });
      return;
    }
    if (ev.t === T.K_DOWN || ev.t === T.IN_DOWN) {
      this.heldButtons.add(ev.b || 0);
      return;
    }
    if (ev.t === T.K_UP || ev.t === T.IN_UP) {
      const b = ev.b || 0;
      if (this.heldButtons.delete(b)) {
        this.postedButtonUps.push({ b, x: this.pointer.x, y: this.pointer.y, teardown: false });
      }
      return;
    }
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
  let dragCancelCalls = 0;
  const drop = {
    dragIn: {
      dragging: false, armDrag() {}, onDriven() {},
      cancel() { dragCancelCalls += 1; helper.twinDeskDragActive = false; },
      release() {},
    },
    cancelDrag() {}, release() {}, armDrag() {},
    get dragCancelCalls() { return dragCancelCalls; },
  };
  const layoutSync = new LayoutSync({
    bus: n.hub.bus, mesh: n.mesh, selfId: n.id,
    storage: { get: () => settings.layout, set: (l) => { settings.layout = l; } },
    knownIds: () => n.hub.peers().map((p) => p.id),
    myDisplays: () => displays,
    onChange: () => { if (kvm) kvm.layoutChanged(); },
  });
  const kvm = new Kvm({ hub: n.hub, layoutSync, helper, getSettings: () => settings, clipboard: { sendIfChanged: () => true }, input: meshInput, drop, fileSend });
  return { settings, helper, layoutSync, kvm, meshInput, drop };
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

test('fix2 finding 1: real Helper JSON envelope preserves numeric request id and chordId across Kvm._onPortalCheck', async () => {
  const helper = new Helper();
  let seen = null;
  helper._write = (obj) => {
    seen = JSON.parse(JSON.stringify(obj));
    // Exact JSON line written by mac-helper's reply(id, ["held": true, "chordId": "pK"]):
    const line = JSON.stringify({ held: true, chordId: 'pK', id: obj.id, ok: true });
    queueMicrotask(() => helper._onLine(line));
    return true;
  };
  const replies = [];
  const driver = Object.assign(Object.create(Kvm.prototype), {
    mode: 'driving', partner: 'B', route: 1, helperChordCheck: true, helper,
    drivingPortalExits: [{ id: 'pK', modifiers: ['Command'], key: 'KeyK' }],
    _send: (_, msg) => replies.push(msg),
  });
  driver._onPortalCheck({ route: 1, req: 8, id: 'pK' }, 'B');
  await waitFor(() => replies.length === 1, 'driver answered through real Helper._onLine');
  assert.strictEqual(seen.cmd, 'portalChordHeld');
  assert.strictEqual(seen.id, 1);
  assert.deepStrictEqual(replies[0], { t: T.KVM_PORTAL_CHORD, route: 1, req: 8, held: true });

  // A broken envelope where `id` was overwritten with numeric request id (no `chordId`) stays held: false.
  helper._write = (obj) => {
    const brokenLine = JSON.stringify({ held: true, id: obj.id, ok: true });
    queueMicrotask(() => helper._onLine(brokenLine));
    return true;
  };
  driver._onPortalCheck({ route: 1, req: 9, id: 'pK' }, 'B');
  await waitFor(() => replies.length === 2, 'second reply arrived');
  assert.deepStrictEqual(replies[1], { t: T.KVM_PORTAL_CHORD, route: 1, req: 9, held: false });
});

test('fix2 privacy: keyboard sharing off uses boolean-only single-chord asks in priority order and refuses batch probes', async () => {
  const { A, B, a, b } = await setupPair();
  try {
    const ruleZ = { id: 'pZ', source: { display: '1', side: 'right', from: 0, to: 0.5 }, target: { display: '9', side: 'left', from: 0, to: 1 }, modifiers: ['Command'], key: 'KeyZ' };
    const ruleY = { id: 'pY', source: { display: '1', side: 'right', from: 0.5, to: 1 }, target: { display: '9', side: 'left', from: 0, to: 1 }, modifiers: ['Command'], key: 'KeyY' };
    assert.ok(a.kvm.setPortals([ruleZ, ruleY], B.id));
    a.settings.kvm.portalsOn = true;
    a.settings.kvm.portalKeys = 'back';
    a.settings.kvm.keyboard = false; // keyboard sharing OFF
    a.kvm.config();

    const wireChecks = [];
    const wireReplies = [];
    const wireKeys = [];
    A.hub.bus.on(T.KVM_PORTAL_CHECK, (m) => wireChecks.push(m));
    B.hub.bus.on(T.KVM_PORTAL_CHORD, (m) => wireReplies.push(m));
    B.hub.bus.on(T.K_KEY_DOWN, (m) => wireKeys.push(m));
    B.hub.bus.on(T.K_KEY_UP, (m) => wireKeys.push(m));

    a.helper.emit('event', 'portal', { id: a.helper.last('kvmConfig').portals[0].id, offset: 0.25 });
    await waitFor(() => b.kvm.mode === 'driven', 'B driven with keyboard sharing off');

    // Hold Command-Y (second overlapping rule): forged batch probe with two ids must be refused without querying helper.
    a.helper.physKey('MetaLeft', true);
    a.helper.physKey('KeyY', true);
    const helperCallsBefore = a.helper.all('portalChordHeld').length;
    B.hub.bus.send(A.id, { t: T.KVM_PORTAL_CHECK, route: b.kvm.peerRoute, req: 500, ids: ['pZ', 'pY'] });
    await waitFor(() => wireReplies.some((r) => r.req === 500), 'batch probe answered');
    const batchReply = wireReplies.find((r) => r.req === 500);
    assert.deepStrictEqual(batchReply, { t: T.KVM_PORTAL_CHORD, route: b.kvm.peerRoute, req: 500, held: false });
    assert.strictEqual(a.helper.all('portalChordHeld').length, helperCallsBefore, 'batch probe must not query helper');

    // Normal push on overlapping targets [pZ, pY]: asks pZ (no), then pY (yes); every reply is strictly boolean!
    wireChecks.length = 0;
    wireReplies.length = 0;
    const ask = b.helper.pushReturnPortal([0, 1], { portalOffset: 0.5 });
    assert.strictEqual(ask.kind, 'asked');
    await waitFor(() => a.kvm.mode === 'home' && b.kvm.mode === 'home', 'sequential single-chord ask returned via pY');
    assert.deepStrictEqual(wireChecks.map((m) => m.id), ['pZ', 'pY'], 'asked one chord per message in priority order');
    assert.ok(wireChecks.every((m) => m.ids === undefined), 'never sent multi-id batch');
    assert.deepStrictEqual(wireReplies.map((m) => m.held), [false, true], 'boolean-only yes/no answers');
    assert.ok(wireReplies.every((m) => Object.keys(m).sort().join(',') === 'held,req,route,t'), 'reply reveals no rule id field');
    assert.strictEqual(a.helper.last('placePortal').offset, 0.75, 'landed on pY’s source stretch (0.5..1)');
    assert.strictEqual(wireKeys.length, 0, 'zero keystrokes sent when keyboard sharing is off');

    // Keyboard sharing ON with overlapping targets: holding first chord pZ asks only pZ and stops.
    a.settings.kvm.keyboard = true;
    a.kvm.config();
    a.helper.physKey('KeyY', false);
    a.helper.physKey('KeyZ', true);
    wireChecks.length = 0;
    wireReplies.length = 0;
    a.helper.emit('event', 'portal', { id: a.helper.last('kvmConfig').portals[1].id, offset: 0.75 });
    await waitFor(() => b.kvm.mode === 'driven', 'B driven with keyboard sharing on');
    b.helper.pushReturnPortal([0, 1], { portalOffset: 0.5 });
    await waitFor(() => a.kvm.mode === 'home' && b.kvm.mode === 'home', 'returned via first overlapping rule pZ');
    assert.deepStrictEqual(wireChecks.map((m) => m.id), ['pZ'], 'stopped after first matching chord in priority order');
    assert.deepStrictEqual(wireReplies.map((m) => m.held), [true]);
    assert.strictEqual(a.helper.last('placePortal').offset, 0.25, 'landed on pZ’s source stretch (0..0.5)');
  } finally {
    close(A, B);
  }
});

test('fix2 finding 4: failed commit, non-explicit commit reply, lock+unlock during commit, and re-arm during commit never call _onReturn', async () => {
  for (const scenario of ['reject', 'emptyReply', 'staleTrue', 'lockUnlock', 'rearm', 'explicitSuccess']) {
    const returns = [];
    let sentCancels = [];
    let sentFinishes = [];
    let armedCount = 0;
    const k = Object.assign(Object.create(Kvm.prototype), {
      mode: 'driven', partner: 'A', peerRoute: 1, drivenEpoch: 1, returnArmEpoch: 1, drivenMouse: true,
      locked: false, helperChordCheck: true, drivenPortalChord: true, portalExits: [], portalReturn: null,
      pendingPortalCheck: {
        req: 8, from: 'A', route: 1, epoch: 1, armEpoch: 1, token: 10, index: 0, phase: 'asking', cancelled: false,
        candidates: [{ id: 'pK', portal: 0, side: 'right', offset: 0.5, portalOffset: 0.5 }],
      },
      hub: { bus: { connectedIds: () => ['A'] } },
      layoutSync: { edgeConfig: () => ({ sides: ['right'], zones: null }) },
      getSettings: () => ({ kvm: { resistancePx: 0 } }),
      _onReturn: (e) => returns.push(e),
      config() {}, emit() {}, _send() {},
    });
    let resolveCommit, rejectCommit;
    k.helper = {
      running: true,
      send(cmd, args) {
        if (cmd === 'portalReturnCancel') sentCancels.push(args);
        if (cmd === 'portalReturnFinish') sentFinishes.push(args);
        if (cmd === 'armReturn') armedCount += 1;
      },
      request: () => new Promise((res, rej) => { resolveCommit = res; rejectCommit = rej; }),
    };

    k._onPortalChord({ t: T.KVM_PORTAL_CHORD, route: 1, req: 8, held: true }, 'A');
    await new Promise((r) => setImmediate(r));
    assert.ok(k.pendingPortalCheck && k.pendingPortalCheck.phase === 'committing', `${scenario}: stays pending during commit`);

    if (scenario === 'reject') {
      rejectCommit(new Error('helper: portalReturnCommit timed out'));
    } else if (scenario === 'emptyReply') {
      resolveCommit({});
    } else if (scenario === 'staleTrue') {
      resolveCommit({ stale: true });
    } else if (scenario === 'lockUnlock') {
      k.setLocked(true, false);
      k.setLocked(false, false);
      resolveCommit({ stale: false });
    } else if (scenario === 'rearm') {
      k._armReturn();
      resolveCommit({ stale: false });
    } else if (scenario === 'explicitSuccess') {
      resolveCommit({ stale: false, side: 'right', offset: 0.5, portalOffset: 0.5 });
    }

    await new Promise((r) => setImmediate(r));
    if (scenario === 'explicitSuccess') {
      assert.strictEqual(returns.length, 1, 'explicit success for active operation calls _onReturn once');
      assert.deepStrictEqual(sentFinishes, [{ token: 10, portal: 0 }], 'explicit success sends portalReturnFinish');
    } else {
      assert.strictEqual(returns.length, 0, `${scenario}: must NOT call _onReturn`);
      assert.deepStrictEqual(sentFinishes, [], `${scenario}: must NOT send portalReturnFinish`);
    }
    assert.strictEqual(k.pendingPortalCheck, null, `${scenario}: pending operation cleared`);
    if (scenario === 'reject') {
      assert.ok(sentCancels.some((c) => c.token === 10), 'rejected commit sends defensive portalReturnCancel');
      assert.strictEqual(armedCount, 1, 'rejected commit re-arms native return watch when still driven');
    }
    if (scenario === 'lockUnlock') {
      assert.ok(armedCount >= 2, 'lock and unlock re-armed return watch');
    }
  }
});

test('build120 finding 1: late commit reply and expired commit re-arm native return watch without stranding cursor', async () => {
  // 1a. A 320 ms helper commit delay stays within the commit window and completes cleanly.
  {
    const helper = new Helper();
    Object.defineProperty(helper, 'running', { value: true });
    const sent = [];
    const returns = [];
    const cmds = [];
    helper._write = (m) => {
      cmds.push(m.cmd);
      if (m.cmd === 'portalReturnCommit') {
        const line = JSON.stringify({ id: m.id, ok: true, stale: false, side: 'right', offset: 0.5, portalOffset: 0.5 });
        setTimeout(() => helper._onLine(line), 320);
      }
      return true;
    };
    const k = Object.assign(Object.create(Kvm.prototype), {
      helper, helperChordCheck: true, mode: 'driven', partner: 'A', peerRoute: 1,
      drivenEpoch: 4, returnArmEpoch: 5, locked: false, drivenMouse: true, drivenPortalChord: true,
      portalExits: [{ id: 'pK', key: 'KeyK', modifiers: ['Command'], target: { side: 'right' } }],
      layoutSync: { edgeConfig: () => ({ sides: ['right'] }) },
      getSettings: () => ({ kvm: { resistancePx: 0 } }),
      hub: { bus: { connectedIds: () => ['A'] }, sessions: { get: () => ({ connected: true, transport: 'ip' }) } },
      config() {}, emit() {}, _send: (_, m) => sent.push(m), _onReturn: (m) => returns.push(m),
    });
    k._onPortalReturnCheck({ token: 1, candidates: [{ portal: 0, side: 'right', offset: 0.5, portalOffset: 0.5 }] });
    k._onPortalChord({ route: 1, req: sent[0].req, held: true }, 'A');
    await sleep(380);
    assert.deepStrictEqual(cmds, ['portalReturnCommit', 'portalReturnFinish']);
    assert.strictEqual(returns.length, 1, '320 ms delayed native commit succeeds within commit window');
  }

  // 1b. Delaying the commit reply PAST portalCommitTimeoutMs expires the request, ignores the late success,
  // preserves an active Finder drag (button 0 still held, zero catchers), re-arms the helper watch, and lets
  // a subsequent outward push cross home and swallow the Finder drag before releaseAll.
  const { A, B, a, b } = await setupPair();
  try {
    const rule = { id: 'p1', source: { display: '1', side: 'right', from: 0, to: 1 }, target: { display: '9', side: 'left', from: 0, to: 1 }, modifiers: ['Command'], key: 'KeyK' };
    assert.ok(a.kvm.setPortals([rule], B.id));
    a.settings.kvm.portalsOn = true;
    a.settings.kvm.portalKeys = 'back';
    a.kvm.config();
    a.helper.physKey('MetaLeft', true);
    a.helper.physKey('KeyK', true);

    a.helper.emit('event', 'portal', { id: a.helper.last('kvmConfig').portals[0].id, offset: 0.5 });
    await waitFor(() => b.kvm.mode === 'driven', 'B driven');
    b.helper.heldButtons.add(0);
    b.helper.finderDragPaths = ['/tmp/keep-drag.pdf'];
    b.helper.twinDeskDragActive = false;
    const catchersBefore = b.helper.finderCatcherCalls.length;
    const releasesBefore = b.helper.releaseAllSawButton0.length;
    b.kvm.portalCommitTimeoutMs = 45;
    let delayedOnce = false;
    b.helper.commitHook = (_args, doCommit) => {
      if (delayedOnce) return doCommit();
      delayedOnce = true;
      // Native helper prepares the commit immediately without disarming or invoking Finder drag catcher,
      // while its reply line is delayed past commit timeout.
      const out = doCommit();
      assert.strictEqual(out.stale, false, 'native helper prepared commit');
      assert.strictEqual(b.helper.armed, true, 'native watch remains armed until portalReturnFinish');
      assert.strictEqual(b.helper.heldButtons.has(0), true, 'button 0 remains held before portalReturnFinish');
      assert.strictEqual(b.helper.finderCatcherCalls.length, catchersBefore, 'Finder drag catcher did not run on prepare');
      return sleep(110).then(() => out);
    };
    const armsBefore = b.helper.all('armReturn').length;
    const ask1 = b.helper.pushReturnPortal(0);
    assert.strictEqual(ask1.kind, 'asked');
    await sleep(160);
    assert.strictEqual(b.kvm.mode, 'driven', 'late commit success after timeout does not return');
    assert.ok(b.helper.all('armReturn').length > armsBefore, 'timed-out commit re-armed native return watch');
    assert.strictEqual(b.helper.armed, true, 'native return watch is armed again');
    assert.strictEqual(b.helper.preparedCommit, null, 'timed-out commit cleared prepared state');
    assert.strictEqual(b.helper.heldButtons.has(0), true, 'timed-out commit left button 0 held for ongoing Finder drag');
    assert.strictEqual(b.helper.finderCatcherCalls.length, catchersBefore, 'timed-out commit never ended Finder drag');

    // A fresh outward push now asks, commits, finishes (running Finder drag catcher before releaseAll), and crosses home.
    const ask2 = b.helper.pushReturnPortal(0);
    assert.strictEqual(ask2.kind, 'asked');
    await waitFor(() => a.kvm.mode === 'home' && b.kvm.mode === 'home', 'subsequent push crosses home after commit recovery');
    assert.strictEqual(b.helper.finderCatcherCalls.length, catchersBefore + 1, 'successful follow-up push ran Finder drag catcher');
    assert.strictEqual(b.helper.releaseAllSawButton0[releasesBefore], false, 'portalReturnFinish removed button 0 before releaseAll');
    b.helper.finderDragPaths = [];

    // 1c. Locking while a commit is in flight prevents rejection from spuriously re-arming while locked.
    a.helper.emit('event', 'portal', { id: a.helper.last('kvmConfig').portals[0].id, offset: 0.5 });
    await waitFor(() => b.kvm.mode === 'driven', 'B driven for lock-during-timeout');
    b.kvm.portalCommitTimeoutMs = 50;
    b.helper.commitHook = () => new Promise(() => {}); // never replies; times out at 50 ms
    b.helper.pushReturnPortal(0);
    await waitFor(() => b.kvm.pendingPortalCheck && b.kvm.pendingPortalCheck.phase === 'committing', 'commit in flight');
    b.kvm.setLocked(true);
    assert.strictEqual(b.helper.armed, false, 'locked disarmed helper');
    await sleep(90);
    assert.strictEqual(b.kvm.locked, true);
    assert.strictEqual(b.helper.armed, false, 'commit timeout after lock must not re-arm while locked');
    b.helper.commitHook = null;
    b.kvm.setLocked(false);
    a.kvm.goHome('');
    await waitFor(() => a.kvm.mode === 'home' && b.kvm.mode === 'home', 'cleaned up');
  } finally {
    close(A, B);
  }
});

test('build120 finding 2: delayed timeout fallback after lock and unlock is discarded while timely fallback still works', async () => {
  // 2a. Unit check over real Helper._onLine (both with fallbackToken only and with fallbackToken + armEpoch).
  for (const includeEpoch of [false, true]) {
    const helper = new Helper();
    const sent = [];
    const returns = [];
    const cmds = [];
    helper._write = (m) => { cmds.push(m); return true; };
    const k = Object.assign(Object.create(Kvm.prototype), {
      helper, helperChordCheck: true, mode: 'driven', partner: 'A', peerRoute: 1,
      drivenEpoch: 4, returnArmEpoch: 5, locked: false, drivenMouse: true, drivenPortalChord: true,
      portalCheckTimeoutMs: 30,
      portalExits: [{ id: 'pK', key: 'KeyK', modifiers: ['Command'], target: { side: 'right' } }],
      layoutSync: { edgeConfig: () => ({ sides: ['right'] }) },
      getSettings: () => ({ kvm: { resistancePx: 0 } }),
      hub: { bus: { connectedIds: () => ['A'] }, sessions: { get: () => ({ connected: true, transport: 'ip' }) } },
      config() {}, emit() {}, _send: (_, m) => sent.push(m), _onReturn: (m) => returns.push(m),
    });
    helper.on('event', (name, ev) => k._onHelper(name, ev));
    k._onPortalReturnCheck({ token: 1, candidates: [{ portal: 0, side: 'right', offset: 0.5, portalOffset: 0.5 }] });
    await sleep(60);
    assert.ok(cmds.some((x) => x.cmd === 'portalReturnCancel' && x.timeout === true && x.epoch === 5));
    k.setLocked(true, false);
    k.setLocked(false, false);
    const fb = { event: 'return', side: 'right', offset: 0.5, portal: 0, portalOffset: 0.5, fallbackToken: 1 };
    if (includeEpoch) fb.armEpoch = 5;
    helper._onLine(JSON.stringify(fb));
    assert.strictEqual(returns.length, 0, `delayed fallback after lock/unlock discarded (includeEpoch=${includeEpoch})`);
  }

  // 2b. End-to-end loopback mesh check: delayed fallback across lock/unlock stays driven; fresh push returns.
  const { A, B, a, b } = await setupPair();
  try {
    const rule = { id: 'p1', source: { display: '1', side: 'right', from: 0, to: 1 }, target: { display: '9', side: 'left', from: 0, to: 1 }, modifiers: ['Command'], key: 'KeyK' };
    assert.ok(a.kvm.setPortals([rule], B.id));
    a.settings.kvm.portalsOn = true;
    a.settings.kvm.portalKeys = 'back';
    a.kvm.config();
    b.kvm.portalCheckTimeoutMs = 40;
    a.helper.chordHook = () => new Promise(() => {}); // driver does not answer

    let deliverStaleFallback = null;
    b.helper.fallbackHook = (_ev, deliver) => { deliverStaleFallback = deliver; };

    a.helper.emit('event', 'portal', { id: a.helper.last('kvmConfig').portals[0].id, offset: 0.5 });
    await waitFor(() => b.kvm.mode === 'driven', 'B driven');
    const ask = b.helper.pushReturnPortal(0);
    assert.strictEqual(ask.kind, 'asked');
    b.helper.physKey('MetaLeft', true);
    b.helper.physKey('KeyK', true);
    await waitFor(() => !!deliverStaleFallback, 'helper produced timeout fallback event');
    b.kvm.setLocked(true);
    b.kvm.setLocked(false);
    deliverStaleFallback();
    await sleep(40);
    assert.strictEqual(b.kvm.mode, 'driven', 'delayed timeout fallback after lock/unlock must not return');
    assert.strictEqual(a.kvm.mode, 'driving');

    // Re-armed receiver with local chord held crosses cleanly on a fresh push.
    b.helper.fallbackHook = null;
    assert.strictEqual(b.helper.pushReturnPortal(0).kind, 'local');
    await waitFor(() => a.kvm.mode === 'home' && b.kvm.mode === 'home', 'fresh push after unlock returns cleanly');
  } finally {
    close(A, B);
  }
});

test('build120 finding 4: sliding off first of two overlapping portals preserves pending token and crosses through second', async () => {
  const { A, B, a, b } = await setupPair();
  try {
    const rule1 = { id: 'pK', source: { display: '1', side: 'right', from: 0, to: 0.5 }, target: { display: '9', side: 'left', from: 0, to: 0.6 }, modifiers: ['Command'], key: 'KeyK' };
    const rule2 = { id: 'pJ', source: { display: '1', side: 'right', from: 0.5, to: 1 }, target: { display: '9', side: 'left', from: 0.4, to: 1 }, modifiers: ['Command'], key: 'KeyK' };
    assert.ok(a.kvm.setPortals([rule1, rule2], B.id));
    a.settings.kvm.portalsOn = true;
    a.settings.kvm.portalKeys = 'back';
    a.settings.kvm.keyboard = false; // also verify boolean-only privacy with keyboard sharing off
    a.kvm.config();

    const wireChecks = [];
    const wireReplies = [];
    const wireKeys = [];
    A.hub.bus.on(T.KVM_PORTAL_CHECK, (m) => wireChecks.push(m));
    B.hub.bus.on(T.KVM_PORTAL_CHORD, (m) => wireReplies.push(m));
    B.hub.bus.on(T.K_KEY_DOWN, (m) => wireKeys.push(m));
    B.hub.bus.on(T.K_KEY_UP, (m) => wireKeys.push(m));

    let releaseFirstAsk = null;
    a.helper.chordHook = (args, answer) => {
      if (args.chords[0].id === 'pK' && !releaseFirstAsk) {
        return new Promise((res) => { releaseFirstAsk = () => res(answer()); });
      }
      return answer();
    };
    a.helper.physKey('MetaLeft', true);
    a.helper.physKey('KeyK', true);

    a.helper.emit('event', 'portal', { id: a.helper.last('kvmConfig').portals[0].id, offset: 0.25 });
    await waitFor(() => b.kvm.mode === 'driven', 'B driven');
    const ask = b.helper.pushReturnPortal([0, 1], { side: 'left', offset: 0.5, portalOffset: 0.5 });
    assert.strictEqual(ask.kind, 'asked');
    await waitFor(() => !!releaseFirstAsk, 'driver received ask for first overlapping portal pK');

    // Slide off portal 0 into portal 1 before the affirmative answer for portal 0 returns.
    assert.strictEqual(b.helper.slideReturnPortal([1], { offset: 0.8, portalOffset: 0.8 }), null, 'pending ask survives with portal 1');
    releaseFirstAsk();

    // KVM commits portal 0 -> gets {stale: true, remaining: [1]} -> asks portal 1 -> commits portal 1 -> returns home!
    await waitFor(() => a.kvm.mode === 'home' && b.kvm.mode === 'home', 'sliding off portal 0 crossed through portal 1 without a second push');
    assert.deepStrictEqual(wireChecks.map((m) => m.id), ['pK', 'pJ'], 'asked pK then automatically advanced to surviving pJ');
    assert.deepStrictEqual(wireReplies.map((m) => m.held), [true, true]);
    assert.ok(wireReplies.every((m) => Object.keys(m).sort().join(',') === 'held,req,route,t'), 'strictly boolean replies preserved');
    assert.strictEqual(wireKeys.length, 0, 'zero keystrokes forwarded with keyboard sharing off');
    // pJ target is 0.4..1.0 -> portalOffset 0.8 maps 2/3 along pJ source 0.5..1.0 -> 0.5 + (0.4/0.6)*0.5 = 0.8333...
    assert.ok(Math.abs(a.helper.last('placePortal').offset - (0.5 + (0.4 / 0.6) * 0.5)) < 1e-6, 'landed on pJ source stretch at slid offset');

    // Edge case: if portal 0 was denied, portal 1 answered yes, and pointer slid back into portal 0 only
    // (no unasked candidate survives), KVM cancels the surviving helper token instead of leaving it busy.
    a.helper.chordHook = null;
    a.helper.physKey('KeyK', false);
    const ruleDiff1 = { id: 'pZ', source: { display: '1', side: 'right', from: 0, to: 0.5 }, target: { display: '9', side: 'left', from: 0, to: 0.6 }, modifiers: ['Command'], key: 'KeyZ' };
    const ruleDiff2 = { id: 'pY', source: { display: '1', side: 'right', from: 0.5, to: 1 }, target: { display: '9', side: 'left', from: 0.4, to: 1 }, modifiers: ['Command'], key: 'KeyY' };
    assert.ok(a.kvm.setPortals([ruleDiff1, ruleDiff2], B.id));
    a.kvm.config();
    a.helper.physKey('KeyY', true);
    let releaseSecondAsk = null;
    a.helper.chordHook = (args, answer) => {
      if (args.chords[0].id === 'pY' && !releaseSecondAsk) {
        return new Promise((res) => { releaseSecondAsk = () => res(answer()); });
      }
      return answer();
    };
    a.helper.emit('event', 'portal', { id: a.helper.last('kvmConfig').portals[0].id, offset: 0.25 });
    await waitFor(() => b.kvm.mode === 'driven', 'B driven for slide-back edge case');
    const askBack = b.helper.pushReturnPortal([0, 1], { side: 'left', offset: 0.5, portalOffset: 0.5 });
    assert.strictEqual(askBack.kind, 'asked');
    await waitFor(() => !!releaseSecondAsk, 'pZ denied, pY in flight');
    b.helper.slideReturnPortal([0], { offset: 0.2, portalOffset: 0.2 });
    releaseSecondAsk();
    await waitFor(() => b.helper.all('portalReturnCancel').some((x) => x.token === askBack.token && x.denied === true), 'unasked-empty stale commit cancelled helper token');
    assert.strictEqual(b.helper.pendingCheck, null, 'helper pending token cleared');
    assert.strictEqual(b.kvm.mode, 'driven');
    a.helper.chordHook = null;
    a.kvm.goHome('');
    await waitFor(() => a.kvm.mode === 'home' && b.kvm.mode === 'home', 'cleaned up');
  } finally {
    close(A, B);
  }
});

test('fix2 findings 2, 3, 7 & neighbours: ordinary edge with resistance 0, retreat during ask/after denial, helper restart, Finder & TwinDesk drags', async () => {
  const { A, B, a, b } = await setupPair();
  try {
    // Arrange A left of B so ordinary crossing A -> B arms B's left edge (portalOnly: false).
    assert.strictEqual(a.layoutSync.place(A.id, 0, 0), true);
    assert.strictEqual(a.layoutSync.place(B.id, 1, 0), true);
    await waitFor(() => b.layoutSync.neighbors().left === A.id, 'layout synced');

    const rule = { id: 'pLeft', source: { display: '1', side: 'right', from: 0, to: 1 }, target: { display: '9', side: 'left', from: 0, to: 1 }, modifiers: ['Command'], key: 'KeyK' };
    assert.ok(a.kvm.setPortals([rule], B.id));
    a.settings.kvm.portalsOn = true;
    a.settings.kvm.portalKeys = 'back';
    a.settings.kvm.resistancePx = 0;
    b.settings.kvm.resistancePx = 0;
    a.kvm.config();

    // 1. Finding 2 neighbour: enter via ordinary edge (portalOnly: false), keyed portal on same left edge, resistance 0, chord UP -> crosses ordinary edge immediately with zero asks.
    const checks = [];
    A.hub.bus.on(T.KVM_PORTAL_CHECK, (m) => checks.push(m));
    a.helper.emit('event', 'edge', { side: 'right', offset: 0.5 });
    await waitFor(() => b.kvm.mode === 'driven', 'B driven over ordinary edge');
    assert.strictEqual(b.helper.last('armReturn').portalOnly, false);
    const ord = b.helper.pushReturnPortal(0, { side: 'left', offset: 0.5, ordinaryEdgeEligible: true });
    assert.strictEqual(ord.kind, 'ordinary', 'eligible ordinary edge crossed immediately without waiting for keyed ask');
    await waitFor(() => a.kvm.mode === 'home' && b.kvm.mode === 'home', 'ordinary crossing returned immediately');
    assert.strictEqual(checks.length, 0, 'zero kvm.portal.check sent for eligible ordinary crossing');

    // 2. Finding 3 neighbour: retreat during an ask cancels pending check & ignores late held:true; retreat after denial allows immediate retry.
    let releaseDriver = null;
    a.helper.chordHook = (_args, answer) => new Promise((res) => { releaseDriver = () => res(answer()); });
    a.helper.physKey('MetaLeft', true);
    a.helper.physKey('KeyK', true);
    a.helper.emit('event', 'portal', { id: a.helper.last('kvmConfig').portals[0].id, offset: 0.5 });
    await waitFor(() => b.kvm.mode === 'driven', 'B driven via portal');
    const askRetreat = b.helper.pushReturnPortal(0);
    assert.strictEqual(askRetreat.kind, 'asked');
    await waitFor(() => !!releaseDriver, 'driver received ask');
    b.helper.retreatReturnPortal(); // helper emits portalReturnRetire
    await waitFor(() => b.kvm.pendingPortalCheck === null, 'retreat cancelled pending ask in Kvm');
    releaseDriver();
    await sleep(40);
    assert.strictEqual(b.kvm.mode, 'driven', 'late held:true after retreat does not cross');

    // Retreat after denial: release chord on A, push (denied), retreat, hold chord, push again -> returns immediately!
    a.helper.chordHook = null;
    a.helper.physKey('KeyK', false);
    const askDenied = b.helper.pushReturnPortal(0);
    assert.strictEqual(askDenied.kind, 'asked');
    await waitFor(() => b.helper.all('portalReturnCancel').some((x) => x.token === askDenied.token && x.denied === true), 'denied without chord');
    assert.strictEqual(b.helper.pushReturnPortal(0).kind, 'denied', 'staying at edge respects denial backoff');
    b.helper.retreatReturnPortal();
    a.helper.physKey('KeyK', true);
    const askRetry = b.helper.pushReturnPortal(0);
    assert.strictEqual(askRetry.kind, 'asked', 'retreating clears denial backoff for fresh push');
    await waitFor(() => a.kvm.mode === 'home' && b.kvm.mode === 'home', 'fresh push after retreat returned');

    // 3. Neighbour: driver helper restart during an in-flight ask.
    releaseDriver = null;
    a.helper.chordHook = (_args, answer) => new Promise((res) => { releaseDriver = () => res(answer()); });
    a.helper.emit('event', 'portal', { id: a.helper.last('kvmConfig').portals[0].id, offset: 0.5 });
    await waitFor(() => b.kvm.mode === 'driven', 'B driven before driver helper restart');
    b.helper.pushReturnPortal(0);
    await waitFor(() => !!releaseDriver, 'driver helper answering portalChordHeld');
    a.helper.simulateExit(1);
    await waitFor(() => a.kvm.mode === 'home' && b.kvm.mode === 'home', 'driver helper exit released both cleanly');
    a.helper.chordHook = null;
    a.helper.simulateReady();
    await waitFor(() => a.kvm.helperChordCheck === true, 'driver helper recovered chordCheck after restart');

    // 4. Finding 7: Finder drag during a keyed return invokes Finder drag catcher and clears button 0 before releaseAll.
    a.helper.emit('event', 'portal', { id: a.helper.last('kvmConfig').portals[0].id, offset: 0.5 });
    await waitFor(() => b.kvm.mode === 'driven', 'B driven for Finder drag test');
    b.helper.heldButtons.add(0);
    b.helper.finderDragPaths = ['/tmp/report.pdf'];
    b.helper.twinDeskDragActive = false;
    const catchersBefore = b.helper.finderCatcherCalls.length;
    const releasesBefore = b.helper.releaseAllSawButton0.length;
    const askFinder = b.helper.pushReturnPortal(0);
    assert.strictEqual(askFinder.kind, 'asked');
    await waitFor(() => a.kvm.mode === 'home' && b.kvm.mode === 'home', 'keyed return with Finder drag completed');
    assert.strictEqual(b.helper.finderCatcherCalls.length, catchersBefore + 1, 'remote commit ran Finder drag catcher');
    assert.strictEqual(b.helper.releaseAllSawButton0[releasesBefore], false, 'button 0 was removed by returnDrag before releaseAll ran');
    b.helper.finderDragPaths = [];

    // 5. Finding 7 neighbour: TwinDesk incoming drag during a keyed return cancels DragIn without invoking Finder catcher.
    a.helper.emit('event', 'portal', { id: a.helper.last('kvmConfig').portals[0].id, offset: 0.5 });
    await waitFor(() => b.kvm.mode === 'driven', 'B driven for TwinDesk drag test');
    b.helper.heldButtons.add(0);
    b.helper.twinDeskDragActive = true;
    const catchersBeforeTwin = b.helper.finderCatcherCalls.length;
    const dragCancelsBefore = b.drop.dragCancelCalls;
    b.helper.pushReturnPortal(0);
    await waitFor(() => a.kvm.mode === 'home' && b.kvm.mode === 'home', 'keyed return with TwinDesk drag completed');
    assert.strictEqual(b.helper.finderCatcherCalls.length, catchersBeforeTwin, 'TwinDesk drag did not invoke Finder catcher');
    assert.ok(b.drop.dragCancelCalls > dragCancelsBefore, 'TwinDesk drag was cancelled cleanly during teardown');

    // 6. Finding 4 end-to-end mesh check: lock + unlock while portalReturnCommit is prepared in helper keeps B driven
    // and leaves an active Finder drag untouched even if the earlier commit reply later resolves.
    let finishDelayedCommit = null;
    b.helper.commitHook = (_args, doCommit) => {
      const out = doCommit();
      return new Promise((res) => { finishDelayedCommit = () => res(out); });
    };
    a.helper.emit('event', 'portal', { id: a.helper.last('kvmConfig').portals[0].id, offset: 0.5 });
    await waitFor(() => b.kvm.mode === 'driven', 'B driven for lock-during-commit check');
    b.helper.heldButtons.add(0);
    b.helper.finderDragPaths = ['/tmp/locked-drag.pdf'];
    b.helper.twinDeskDragActive = false;
    const catchersBeforeLock = b.helper.finderCatcherCalls.length;
    b.helper.pushReturnPortal(0);
    await waitFor(() => !!finishDelayedCommit, 'portalReturnCommit reached receiver helper');
    b.kvm.setLocked(true);
    b.kvm.setLocked(false);
    finishDelayedCommit();
    await sleep(40);
    assert.strictEqual(b.kvm.mode, 'driven', 'stale commit resolving after lock+unlock must not return');
    assert.strictEqual(b.helper.finderCatcherCalls.length, catchersBeforeLock, 'lock+unlock during commit must not invoke Finder catcher');
    assert.strictEqual(b.helper.heldButtons.has(0), true, 'lock+unlock during commit keeps button 0 held');
    b.helper.finderDragPaths = [];
    b.helper.commitHook = null;
    a.kvm.goHome('');
    await waitFor(() => a.kvm.mode === 'home' && b.kvm.mode === 'home', 'cleaned up');
  } finally {
    close(A, B);
  }
});

test('build120 review finding 2: expired obsolete commit after retirement never cancels a newer valid return on the same arm', async () => {
  // 2a. Direct real-Helper + Kvm replay with real commit request timers (mirrors review-followup-120 finding 2).
  {
    const helper = new Helper();
    Object.defineProperty(helper, 'running', { value: true });
    const sent = [];
    const returns = [];
    const cmds = [];
    helper._write = (m) => {
      cmds.push(m);
      if (m.cmd === 'portalReturnCommit' && m.token === 2) {
        queueMicrotask(() => helper._onLine(JSON.stringify({ id: m.id, ok: true, stale: false, side: 'right', offset: 0.5, portalOffset: 0.5 })));
      }
      return true;
    };
    const k = Object.assign(Object.create(Kvm.prototype), {
      helper, helperChordCheck: true, mode: 'driven', partner: 'A', peerRoute: 1,
      drivenEpoch: 4, returnArmEpoch: 5, locked: false, drivenMouse: true, drivenPortalChord: true,
      portalCommitTimeoutMs: 120,
      portalExits: [{ id: 'pK', key: 'KeyK', modifiers: ['Command'], target: { side: 'right' } }],
      layoutSync: { edgeConfig: () => ({ sides: ['right'] }) },
      getSettings: () => ({ kvm: { resistancePx: 0 } }),
      hub: { bus: { connectedIds: () => ['A'] }, sessions: { get: () => ({ connected: true, transport: 'ip' }) } },
      config() {}, emit() {}, _send: (_, m) => sent.push(m), _onReturn: (m) => returns.push(m),
    });
    helper.on('event', (name, ev) => k._onHelper(name, ev));
    const emit = (event, x) => helper._onLine(JSON.stringify({ event, ...x }));
    const ask = { candidates: [{ portal: 0, side: 'right', offset: 0.5, portalOffset: 0.5 }] };

    emit('portalReturnCheck', { ...ask, token: 1, armEpoch: 5 });
    k._onPortalChord({ route: 1, req: sent[0].req, held: true }, 'A');
    await new Promise((r) => setImmediate(r));
    emit('portalReturnRetire', { token: 1 });
    await sleep(90);
    emit('portalReturnCheck', { ...ask, token: 2, armEpoch: 5 });
    assert.strictEqual(k.pendingPortalCheck.token, 2, 'token 2 became active on same armEpoch 5');
    await sleep(60); // past token 1's 120 ms commit timeout while token 2 is still waiting for driver
    assert.strictEqual(k.returnArmEpoch, 5, 'obsolete token 1 timeout must not bump armEpoch');
    assert.strictEqual(k.pendingPortalCheck && k.pendingPortalCheck.token, 2, 'obsolete token 1 timeout must not cancel token 2');
    assert.strictEqual(cmds.some((x) => x.cmd === 'portalReturnCancel'), false, 'obsolete token 1 timeout sends no cancel');
    assert.strictEqual(cmds.some((x) => x.cmd === 'armReturn'), false, 'obsolete token 1 timeout triggers no re-arm');

    k._onPortalChord({ route: 1, req: sent[1].req, held: true }, 'A');
    await new Promise((r) => setImmediate(r));
    await new Promise((r) => setImmediate(r));
    assert.strictEqual(returns.length, 1, 'token 2 completes return cleanly once driver answers');
    assert.ok(cmds.some((x) => x.cmd === 'portalReturnFinish' && x.token === 2), 'token 2 sent portalReturnFinish');
  }

  // 2b. End-to-end loopback mesh check: token 1 commit hangs -> pointer retreats -> token 2 pushes on same arm ->
  // token 1 expires while token 2 waits for driver -> driver answers token 2 -> returns home on that push.
  const { A, B, a, b } = await setupPair();
  try {
    const rule = { id: 'p1', source: { display: '1', side: 'right', from: 0, to: 1 }, target: { display: '9', side: 'left', from: 0, to: 1 }, modifiers: ['Command'], key: 'KeyK' };
    assert.ok(a.kvm.setPortals([rule], B.id));
    a.settings.kvm.portalsOn = true;
    a.settings.kvm.portalKeys = 'back';
    a.kvm.config();
    a.helper.physKey('MetaLeft', true);
    a.helper.physKey('KeyK', true);

    a.helper.emit('event', 'portal', { id: a.helper.last('kvmConfig').portals[0].id, offset: 0.5 });
    await waitFor(() => b.kvm.mode === 'driven', 'B driven');
    b.kvm.portalCommitTimeoutMs = 100;
    const armBefore = b.kvm.returnArmEpoch;

    // Stall token 1's portalReturnCommit so it times out after retirement, while token 2 commits normally.
    b.helper.commitHook = (args, doCommit) => (args.token === 1 ? new Promise(() => {}) : doCommit());
    let releaseSecondDriverReply = null;
    let driverCalls = 0;
    a.helper.chordHook = (_args, answer) => {
      driverCalls += 1;
      if (driverCalls === 1) return answer();
      return new Promise((res) => { releaseSecondDriverReply = () => res(answer()); });
    };

    const ask1 = b.helper.pushReturnPortal(0);
    assert.strictEqual(ask1.kind, 'asked');
    await waitFor(() => b.kvm.pendingPortalCheck && b.kvm.pendingPortalCheck.phase === 'committing', 'token 1 committing');
    b.helper.retreatReturnPortal();
    assert.strictEqual(b.kvm.pendingPortalCheck, null, 'retirement cleared token 1');
    await sleep(60);

    const ask2 = b.helper.pushReturnPortal(0);
    assert.strictEqual(ask2.kind, 'asked');
    assert.strictEqual(ask2.token, ask1.token + 1);
    await waitFor(() => !!releaseSecondDriverReply, 'driver received token 2 check');
    await sleep(70); // token 1's 100 ms commit timeout fires here while token 2 is asking
    assert.strictEqual(b.kvm.returnArmEpoch, armBefore, 'obsolete token 1 timeout left armEpoch unchanged');
    assert.strictEqual(b.kvm.pendingPortalCheck && b.kvm.pendingPortalCheck.token, ask2.token, 'token 2 survived token 1 timeout');

    releaseSecondDriverReply();
    await waitFor(() => a.kvm.mode === 'home' && b.kvm.mode === 'home', 'token 2 returned home cleanly on first push');
  } finally {
    close(A, B);
  }
});

test('finding 1: phone or web keys left in the shared injector do not satisfy the driver’s chord; local keyboard still counts', async () => {
  const { A, B, a, b } = await setupPair();
  try {
    const rule = { id: 'p1', source: { display: '1', side: 'right', from: 0.2, to: 0.8 }, target: { display: '9', side: 'bottom', from: 0.2, to: 0.8 }, modifiers: ['Command'], key: 'KeyK' };
    assert.ok(a.kvm.setPortals([rule], B.id));
    a.settings.kvm.portalsOn = true;
    a.settings.kvm.portalKeys = 'back';
    a.kvm.config();

    // Phone Remote holds KeyK and a web viewer holds MetaLeft on receiver B before KVM take begins.
    const phoneSocket = { id: 'phone' };
    const phoneCtx = { os: 'android', ws: phoneSocket };
    const phoneServer = Object.assign(new EventEmitter(), { current: phoneCtx, sendToClient() {} });
    const phone = new PhoneRemote({ server: phoneServer, helper: b.helper, atHome: () => b.kvm.mode === 'home', getSettings: () => ({}) });
    phoneServer.emit('t:' + T.REMOTE_KEY_DOWN, { code: 'KeyK' }, phoneCtx, phoneSocket);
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
    b.helper.retreatReturnPortal();
    a.helper.physKey('MetaLeft', false);
    a.helper.physKey('KeyK', true);
    const ask2 = b.helper.pushReturnPortal(0);
    assert.strictEqual(ask2.kind, 'asked');
    await waitFor(() => b.helper.all('portalReturnCancel').some((x) => x.token === ask2.token && x.denied === true), 'driver denied K alone');
    assert.strictEqual(b.kvm.mode, 'driven', 'web MetaLeft + driver KeyK does not return');

    // Driver holds BOTH Command and KeyK: returns cleanly.
    b.helper.retreatReturnPortal();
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
    b.helper.retreatReturnPortal();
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
    B.hub.bus.send(A.id, { t: T.KVM_PORTAL_CHECK, route: b.kvm.peerRoute, req: 999, id: 'forged-probe' });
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
    b.helper.retreatReturnPortal();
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
    await waitFor(() => a.kvm.mode === 'home' && b.kvm.mode === 'home', 'sequential ask picks pY');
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

test('mixed versions and timeout fallback: old peer keeps build-118 behaviour without asks, timeout falls back cleanly', async () => {
  // 1. Old driver (no chordCheck capability) -> New receiver
  const { A, B, a, b } = await setupPair({ chordCheck: false }, { chordCheck: true });
  try {
    const rule = { id: 'p1', source: { display: '1', side: 'right', from: 0, to: 1 }, target: { display: '9', side: 'left', from: 0, to: 1 }, modifiers: ['Command'], key: 'KeyK' };
    assert.ok(a.kvm.setPortals([rule], B.id));
    a.settings.kvm.portalsOn = true;
    a.settings.kvm.portalKeys = 'back';
    a.settings.kvm.keyboard = false;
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

    // Fix round 2, Finding 6: old driver's injected move (empty flags) with receiver holding Command-K stays denied (build 118 parity).
    b.helper.physKey('MetaLeft', true);
    b.helper.physKey('KeyK', true);
    assert.strictEqual(b.helper.pushReturnPortal(0, { fromLocalMouse: false }).kind, 'denied', 'old driver with empty move flags denied (build 118)');
    await sleep(40);
    assert.strictEqual(checks.length, 0, 'zero kvm.portal.check sent to old peer');
    // Receiver's own mouse move carrying local Command-K (or old driver injecting Command while local K is down) still returns.
    assert.strictEqual(b.helper.pushReturnPortal(0, { fromLocalMouse: true }).kind, 'local');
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

    // If local keyboard holds the chord while still on the portal when a timeout happens, fallback returns locally.
    b3.helper.retreatReturnPortal();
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
    B.hub.sessions.get(A.id).inject({ t: T.KVM_PORTAL_CHORD, route: route1, req: 1, held: true });
    finishA();
    await sleep(40);
    assert.strictEqual(homesA.length, 0, 'no stale kvm.home after Release');

    // 2. Driver switch while A holds the chord: A releases, C takes B without holding the chord.
    finishA = null;
    a.helper.emit('event', 'portal', { id: a.helper.last('kvmConfig').portals[0].id, offset: 0.5 });
    await waitFor(() => b.kvm.mode === 'driven' && b.kvm.partner === A.id, 'B driven by A again');
    const routeA = b.kvm.peerRoute;
    b.helper.pushReturnPortal(0);
    const pendingReq = b.kvm.pendingPortalCheck.req;
    await waitFor(() => !!finishA, 'A received second portal check');
    a.kvm.goHome('switch');
    await waitFor(() => b.kvm.mode === 'home', 'B released by A');
    c.helper.emit('event', 'portal', { id: c.helper.last('kvmConfig').portals[0].id, offset: 0.5 });
    await waitFor(() => b.kvm.mode === 'driven' && b.kvm.partner === C.id, 'C now drives B');
    B.hub.sessions.get(A.id).inject({ t: T.KVM_PORTAL_CHORD, route: routeA, req: pendingReq, held: true });
    finishA();
    await sleep(40);
    assert.strictEqual(b.kvm.mode, 'driven');
    assert.strictEqual(b.kvm.partner, C.id, 'A’s stale answer does not end C’s session');
    const askC1 = b.helper.pushReturnPortal(0);
    await waitFor(() => b.helper.all('portalReturnCancel').some((x) => x.token === askC1.token && x.denied === true), 'C denied');
    assert.strictEqual(b.kvm.partner, C.id);
    b.helper.retreatReturnPortal();
    c.helper.physKey('MetaLeft', true);
    c.helper.physKey('KeyK', true);
    b.helper.pushReturnPortal(0);
    await waitFor(() => c.kvm.mode === 'home' && b.kvm.mode === 'home', 'C’s chord returns to C');
    c.helper.physKey('MetaLeft', false);
    c.helper.physKey('KeyK', false);

    // 3. Cursor lock and receiver helper restart cancel pending asks cleanly.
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
    await waitFor(() => !!finishA, 'A received check before receiver helper restart');
    b.helper.simulateExit(1);
    assert.strictEqual(b.kvm.mode, 'home');
    assert.strictEqual(b.kvm.pendingPortalCheck, null, 'helper exit cancelled pending ask');
    b.helper.simulateReady();
    await waitFor(() => b.kvm.helperChordCheck, 'B helper back');
    a.kvm.goHome('');
    await waitFor(() => a.kvm.mode === 'home', 'A home');

    // 4. Disconnect during pending ask cancels it.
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
    a.helper.emit('event', 'edge', { side: 'right', offset: 0.5 });
    await waitFor(() => b.kvm.mode === 'driven' && a.kvm.partner === B.id, 'A drives B');
    const routeB = b.kvm.peerRoute;
    b.helper.emit('event', 'return', { side: 'right', offset: 0.5 });
    await waitFor(() => c.kvm.mode === 'driven' && a.kvm.partner === C.id && b.kvm.mode === 'home', 'A now drives C');
    assert.strictEqual(c.helper.last('armReturn').remoteChordCheck, true, 'C armed keyed portal return to A');

    // A stale check from B (no longer the partner) is ignored by A.
    const bReplies = [];
    B.hub.bus.on(T.KVM_PORTAL_CHORD, (m) => bReplies.push(m));
    B.hub.bus.send(A.id, { t: T.KVM_PORTAL_CHECK, route: routeB, req: 77, id: 'pB' });
    await sleep(40);
    assert.strictEqual(bReplies.length, 0, 'A ignores stale check from former receiver B');

    // On C, pushing pC without chord is denied; holding Command-K on A returns C straight home to A onto pC's source.
    const askNo = c.helper.pushReturnPortal(0);
    assert.strictEqual(askNo.kind, 'asked');
    await waitFor(() => c.helper.all('portalReturnCancel').some((x) => x.token === askNo.token && x.denied === true), 'C denied without chord');
    c.helper.retreatReturnPortal();
    a.helper.physKey('MetaLeft', true);
    a.helper.physKey('KeyK', true);
    const askYes = c.helper.pushReturnPortal(0);
    assert.strictEqual(askYes.kind, 'asked');
    await waitFor(() => a.kvm.mode === 'home' && c.kvm.mode === 'home', 'C returned home to A via keyed portal');
    assert.strictEqual(a.helper.last('placePortal').offset, 0.75, 'landed on pC’s source stretch (0.5..1)');
  } finally {
    close(A, B, C);
  }
});

test('build120 finder-release race: left-up during prepare has one owner across accept, timeout/stale, lock, release, disconnect, and replacement', async () => {
  const { A, B, a, b } = await setupPair();
  try {
    const rule = { id: 'p1', source: { display: '1', side: 'right', from: 0, to: 1 }, target: { display: '9', side: 'left', from: 0, to: 1 }, modifiers: ['Command'], key: 'KeyK' };
    assert.ok(a.kvm.setPortals([rule], B.id));
    a.settings.kvm.portalsOn = true;
    a.settings.kvm.portalKeys = 'back';
    a.kvm.config();
    a.helper.physKey('MetaLeft', true);
    a.helper.physKey('KeyK', true);

    const enterWithFinderDrag = async () => {
      a.helper.emit('event', 'portal', { id: a.helper.last('kvmConfig').portals[0].id, offset: 0.5 });
      await waitFor(() => b.kvm.mode === 'driven', 'B driven');
      b.helper.pointer = { x: 99, y: 50 };
      b.helper.heldButtons.add(0);
      b.helper.finderDragPaths = ['/tmp/finder-drag.pdf'];
      b.helper.twinDeskDragActive = false;
    };

    // 1. Main path (accepted handback): left-up at (99,50) + motion dy:+20 while prepare success is in transit.
    // Finish must claim the Finder drag at (99,50) before releaseAll with zero drag after up and zero posted ups.
    await enterWithFinderDrag();
    let releasePrepared = null;
    b.helper.commitHook = (_args, doCommit) => {
      const out = doCommit();
      return new Promise((res) => { releasePrepared = () => res(out); });
    };
    const sentBefore1 = b.helper.sent.length;
    const catchersBefore1 = b.helper.finderCatcherCalls.length;
    const upsBefore1 = b.helper.postedButtonUps.length;
    const movesBefore1 = b.helper.postedMoves.length;
    const releasesBefore1 = b.helper.releaseAllSawButton0.length;
    b.helper.pushReturnPortal(0);
    await waitFor(() => !!releasePrepared && b.kvm.pendingPortalCheck && b.kvm.pendingPortalCheck.phase === 'committing', 'commit in flight');
    b.kvm._onK({ t: T.K_UP, b: 0 }, A.id);
    b.kvm._onK({ t: T.K_MOVE, dx: 0, dy: 20 }, A.id);
    await new Promise((r) => setImmediate(r));
    assert.strictEqual(b.helper.pointer.y, 50, 'no pointer drag to y=70 after physical release during commit');
    assert.strictEqual(b.helper.postedButtonUps.length, upsBefore1, 'left-up deferred during committing');
    assert.strictEqual(b.helper.heldButtons.has(0), true, 'button 0 remains held for portalReturnFinish');
    releasePrepared();
    await waitFor(() => a.kvm.mode === 'home' && b.kvm.mode === 'home', 'accepted return completed');
    const seq1 = b.helper.sent.slice(sentBefore1).map((x) => (x.name === 'inject' ? `inject ${x.args.ev.t}` : x.name));
    assert.deepStrictEqual(seq1, ['portalReturnCommit', 'portalReturnFinish', 'caps', 'releaseAll', 'armReturn', 'emergencyActive']);
    assert.strictEqual(b.helper.finderCatcherCalls.length, catchersBefore1 + 1, 'Finder catcher claimed drag on accepted handback');
    assert.strictEqual(b.helper.postedButtonUps.length, upsBefore1, 'zero local/teardown ups dropped Finder file on accepted handback');
    assert.strictEqual(b.helper.postedMoves.length, movesBefore1, 'post-up motion discarded on accepted handback');
    assert.strictEqual(b.helper.releaseAllSawButton0[releasesBefore1], false, 'button 0 removed before releaseAll');

    // 2. Timeout failure with pre-release coalesced motion (dy:+5 -> up at y=55 -> dy:+20 to y=75):
    // pre-release move flushes before up so release honors y=55, then dy:+20 runs AFTER up as non-dragged motion.
    await enterWithFinderDrag();
    b.kvm.portalCommitTimeoutMs = 50;
    b.helper.commitHook = (_args, doCommit) => {
      const out = doCommit();
      return sleep(110).then(() => out);
    };
    const sentBefore2 = b.helper.sent.length;
    const catchersBefore2 = b.helper.finderCatcherCalls.length;
    const upsBefore2 = b.helper.postedButtonUps.length;
    const movesBefore2 = b.helper.postedMoves.length;
    b.helper.pushReturnPortal(0);
    await waitFor(() => b.kvm.pendingPortalCheck && b.kvm.pendingPortalCheck.phase === 'committing', 'timeout commit in flight');
    b.kvm._onK({ t: T.K_MOVE, dx: 0, dy: 5 }, A.id); // coalesced in injectMoves right before k.mu
    b.kvm._onK({ t: T.K_UP, b: 0 }, A.id);
    b.kvm._onK({ t: T.K_MOVE, dx: 0, dy: 20 }, A.id);
    await new Promise((r) => setImmediate(r));
    assert.strictEqual(b.helper.pointer.y, 55, 'pre-release move flushed to y=55; post-release move held behind k.mu');
    await sleep(150);
    assert.strictEqual(b.kvm.mode, 'driven', 'timed-out commit stays driven');
    assert.strictEqual(b.helper.finderCatcherCalls.length, catchersBefore2, 'timed-out commit did not invoke catcher');
    assert.deepStrictEqual(b.helper.postedButtonUps.slice(upsBefore2), [{ b: 0, x: 99, y: 55, teardown: false }], 'timed-out commit honored user left-up at exact y=55');
    assert.deepStrictEqual(b.helper.postedMoves.slice(movesBefore2), [
      { x: 99, y: 55, dragged: true },
      { x: 99, y: 75, dragged: false },
    ], 'post-release motion ran as non-dragged mouseMoved after up');
    assert.strictEqual(b.helper.heldButtons.has(0), false, 'button 0 is not stranded after timed-out commit');
    const seq2 = b.helper.sent.slice(sentBefore2).map((x) => (x.name === 'inject' ? `inject ${x.args.ev.t}` : x.name));
    assert.deepStrictEqual(seq2, ['portalReturnCommit', 'inject k.mm', 'portalReturnCancel', 'inject k.mu', 'inject k.mm', 'armReturn']);
    b.kvm.portalCommitTimeoutMs = undefined;
    b.helper.commitHook = null;

    // 3. Stale rejection ({ stale: true }) + up -> move -> down ordering: replays in exact FIFO order once.
    b.helper.pointer = { x: 99, y: 50 };
    b.helper.heldButtons.add(0);
    let resolveStale = null;
    b.helper.commitHook = (args, doCommit) => {
      args.deadlineMs = Date.now() - 100;
      const out = doCommit(); // real helper rejects expired commit as stale and clears pendingCheck
      assert.strictEqual(out.stale, true);
      return new Promise((res) => { resolveStale = () => res(out); });
    };
    const upsBefore3 = b.helper.postedButtonUps.length;
    const movesBefore3 = b.helper.postedMoves.length;
    b.helper.pushReturnPortal(0);
    await waitFor(() => !!resolveStale, 'stale commit in flight');
    b.kvm._onK({ t: T.K_UP, b: 0 }, A.id);
    b.kvm._laneMove(0, 20, A.id);
    b.kvm._onK({ t: T.K_DOWN, b: 0 }, A.id);
    resolveStale();
    await waitFor(() => b.kvm.pendingPortalCheck === null, 'stale commit resolved');
    assert.deepStrictEqual(b.helper.postedButtonUps.slice(upsBefore3), [{ b: 0, x: 99, y: 50, teardown: false }], 'stale commit honored deferred left-up at y=50');
    assert.deepStrictEqual(b.helper.postedMoves.slice(movesBefore3), [{ x: 99, y: 70, dragged: false }], 'laneMove after up moved non-dragged to y=70');
    assert.strictEqual(b.helper.heldButtons.has(0), true, 'subsequent k.md replayed after k.mu+move preserves held state');

    // 4. Lock fence after up + motion: setLocked(true) cancels commit and flushes drop at y=50 BEFORE lock takes effect.
    b.helper.pointer = { x: 99, y: 50 };
    let resolveLocked = null;
    b.helper.commitHook = (_args, doCommit) => {
      const out = doCommit();
      return new Promise((res) => { resolveLocked = () => res(out); });
    };
    const catchersBefore4 = b.helper.finderCatcherCalls.length;
    const upsBefore4 = b.helper.postedButtonUps.length;
    const movesBefore4 = b.helper.postedMoves.length;
    b.helper.pushReturnPortal(0);
    await waitFor(() => !!resolveLocked, 'lock commit in flight');
    b.kvm._onK({ t: T.K_UP, b: 0 }, A.id);
    b.kvm._onK({ t: T.K_MOVE, dx: 0, dy: 20 }, A.id);
    await new Promise((r) => setImmediate(r));
    assert.strictEqual(b.helper.pointer.y, 50, 'no drag before lock fence');
    b.kvm.setLocked(true);
    assert.deepStrictEqual(b.helper.postedButtonUps.slice(upsBefore4), [{ b: 0, x: 99, y: 50, teardown: false }], 'lock fence honored deferred left-up at exact y=50');
    assert.deepStrictEqual(b.helper.postedMoves.slice(movesBefore4), [{ x: 99, y: 70, dragged: false }], 'post-up motion applied non-dragged after release');
    assert.strictEqual(b.helper.heldButtons.has(0), false, 'button 0 not stranded while locked');
    resolveLocked();
    await sleep(30);
    assert.strictEqual(b.kvm.mode, 'driven', 'late commit after lock ignored');
    assert.strictEqual(b.helper.finderCatcherCalls.length, catchersBefore4, 'no catcher on late locked reply');
    assert.strictEqual(b.helper.postedButtonUps.length, upsBefore4 + 1, 'late locked reply never replayed left-up');
    b.kvm.setLocked(false);

    // 5. Same-peer route replacement (_onTake route+1) after up + motion: honors y=50 on old route before new route accepts.
    b.helper.pointer = { x: 99, y: 50 };
    b.helper.heldButtons.add(0);
    let resolveReplace = null;
    b.helper.commitHook = (_args, doCommit) => {
      const out = doCommit();
      return new Promise((res) => { resolveReplace = () => res(out); });
    };
    const upsBefore5r = b.helper.postedButtonUps.length;
    const oldRoute = b.kvm.peerRoute;
    b.helper.pushReturnPortal(0);
    await waitFor(() => !!resolveReplace, 'replace commit in flight');
    b.kvm._onK({ t: T.K_UP, b: 0 }, A.id);
    b.kvm._onK({ t: T.K_MOVE, dx: 0, dy: 20 }, A.id);
    await new Promise((r) => setImmediate(r));
    b.kvm._onTake({ route: oldRoute + 1, mouse: true, side: 'left' }, A.id);
    assert.strictEqual(b.kvm.peerRoute, oldRoute + 1, 'moved to new route');
    assert.deepStrictEqual(b.helper.postedButtonUps.slice(upsBefore5r), [{ b: 0, x: 99, y: 50, teardown: false }], 'route replacement honored up at exact y=50 on old route');
    assert.strictEqual(b.helper.heldButtons.has(0), false, 'button 0 not stranded on new route');
    resolveReplace();
    await sleep(30);
    assert.strictEqual(b.helper.postedButtonUps.length, upsBefore5r + 1, 'late commit after route replacement never replayed');
    b.helper.commitHook = null;
    b.kvm._drivenHome('');
    a.kvm.goHome('');
    await waitFor(() => a.kvm.mode === 'home' && b.kvm.mode === 'home', 'synced home after synthetic route replacement');

    // 6. Retirement + replacement fence: left-up during token 1 flushes once at y=50 on retirement; token 1 expiry never replays or cancels token 2.
    await enterWithFinderDrag();
    b.kvm.portalCommitTimeoutMs = 90;
    let askToken1 = 0;
    b.helper.commitHook = (args, doCommit) => (args.token === askToken1 ? new Promise(() => {}) : doCommit());
    const upsBefore6t = b.helper.postedButtonUps.length;
    const armBefore6t = b.kvm.returnArmEpoch;
    const ask5a = b.helper.pushReturnPortal(0);
    askToken1 = ask5a.token;
    await waitFor(() => b.kvm.pendingPortalCheck && b.kvm.pendingPortalCheck.phase === 'committing', 'token 1 committing');
    b.kvm._onK({ t: T.K_UP, b: 0 }, A.id);
    b.kvm._onK({ t: T.K_MOVE, dx: 0, dy: 20 }, A.id);
    b.helper.retreatReturnPortal();
    assert.deepStrictEqual(b.helper.postedButtonUps.slice(upsBefore6t), [{ b: 0, x: 99, y: 50, teardown: false }], 'retirement honored token 1 left-up at y=50');
    assert.strictEqual(b.helper.heldButtons.has(0), false, 'button 0 released on retirement');
    b.helper.heldButtons.add(0); // fresh drag before token 2
    let releaseDriver2 = null;
    a.helper.chordHook = (_args, answer) => new Promise((res) => { releaseDriver2 = () => res(answer()); });
    b.helper.commitHook = (_args, doCommit) => doCommit();
    b.helper.pushReturnPortal(0);
    await waitFor(() => !!releaseDriver2, 'driver received token 2 check');
    await sleep(110); // past token 1's 90 ms timeout
    assert.strictEqual(b.kvm.returnArmEpoch, armBefore6t, 'token 1 expiry did not bump arm');
    assert.strictEqual(b.helper.heldButtons.has(0), true, 'token 1 expiry did not replay stale left-up onto token 2 drag');
    assert.strictEqual(b.helper.postedButtonUps.length, upsBefore6t + 1, 'no stale left-up replay from token 1');
    releaseDriver2();
    a.helper.chordHook = null;
    await waitFor(() => a.kvm.mode === 'home' && b.kvm.mode === 'home', 'token 2 returned cleanly');
    b.kvm.portalCommitTimeoutMs = undefined;

    // 7. Release fence (kvm.release -> _drivenHome) after up + motion + extra click:
    // never drags to y=70, never replays extra click, real releaseAll posts one teardown up at exact y=50.
    await enterWithFinderDrag();
    let resolveReleased = null;
    b.helper.commitHook = (_args, doCommit) => {
      const out = doCommit();
      return new Promise((res) => { resolveReleased = () => res(out); });
    };
    const upsBefore7 = b.helper.postedButtonUps.length;
    b.helper.pushReturnPortal(0);
    await waitFor(() => !!resolveReleased, 'release commit in flight');
    b.kvm._onK({ t: T.K_UP, b: 0 }, A.id);
    b.kvm._onK({ t: T.K_MOVE, dx: 0, dy: 20 }, A.id);
    b.kvm._onK({ t: T.K_DOWN, b: 0 }, A.id);
    b.kvm._onK({ t: T.K_UP, b: 0 }, A.id);
    await new Promise((r) => setImmediate(r));
    a.kvm.goHome('');
    await waitFor(() => a.kvm.mode === 'home' && b.kvm.mode === 'home', 'release returned both home');
    assert.strictEqual(b.helper.pointer.y, 50, 'release never dragged pointer to y=70');
    assert.deepStrictEqual(b.helper.postedButtonUps.slice(upsBefore7), [{ b: 0, x: 99, y: 50, teardown: true }], 'real releaseAll released button 0 once at exact y=50 without replaying stale clicks');
    assert.strictEqual(b.helper.heldButtons.has(0), false, 'releaseAll cleared button 0');
    resolveReleased();
    await sleep(30);
    assert.strictEqual(b.helper.postedButtonUps.length, upsBefore7 + 1, 'late commit after release never replayed');

    // 8. Disconnect fence (_onPeerDown -> _drivenHome) after up + motion + extra click:
    // pointer stays at y=50, zero stale clicks replayed, real releaseAll releases once at y=50, late commit no-op.
    await enterWithFinderDrag();
    let resolveDisc = null;
    b.helper.commitHook = (_args, doCommit) => {
      const out = doCommit();
      return new Promise((res) => { resolveDisc = () => res(out); });
    };
    const upsBefore8 = b.helper.postedButtonUps.length;
    b.helper.pushReturnPortal(0);
    await waitFor(() => !!resolveDisc, 'disconnect commit in flight');
    b.kvm._onK({ t: T.K_UP, b: 0 }, A.id);
    b.kvm._onK({ t: T.K_MOVE, dx: 0, dy: 20 }, A.id);
    b.kvm._onK({ t: T.K_DOWN, b: 0 }, A.id);
    b.kvm._onK({ t: T.K_UP, b: 0 }, A.id);
    await new Promise((r) => setImmediate(r));
    b.kvm._onPeerDown(A.id);
    assert.strictEqual(b.kvm.mode, 'home');
    assert.strictEqual(b.helper.pointer.y, 50, 'disconnect never dragged pointer to y=70');
    assert.deepStrictEqual(b.helper.postedButtonUps.slice(upsBefore8), [{ b: 0, x: 99, y: 50, teardown: true }], 'real releaseAll released button 0 once at exact y=50 on disconnect');
    assert.strictEqual(b.helper.heldButtons.has(0), false, 'releaseAll cleared button 0 on disconnect');
    resolveDisc();
    await sleep(30);
    assert.strictEqual(b.helper.postedButtonUps.length, upsBefore8 + 1, 'late commit after disconnect never replayed');
    b.helper.finderDragPaths = [];
    b.helper.commitHook = null;
  } finally {
    close(A, B);
  }
});

test('build120 native lane teardown vs flush: accept/release home native lane without draining hold, continuing fences flush via hold(false)', async () => {
  const { LaneMesh } = require('../../../shared/inputlane.js');

  // 1. LaneMesh.home(id) sends native lane op "driven" with route 0 (discards held_d in Rust without emitting Out::Move).
  {
    const natCmds = [];
    const fakeLane = Object.assign(new EventEmitter(), {
      started: true,
      native: true,
      nativeSend(op, args) { natCmds.push({ op, ...args }); },
      active() {},
    });
    const mesh = new LaneMesh({
      lane: () => fakeLane,
      il: () => fakeLane,
      partner: () => 'P1',
      route: () => 1,
      move() {},
      deliver() {},
    });
    mesh.attach('P1');
    mesh.take('P1', 1);
    mesh.hold('P1', true);
    mesh.home('P1');
    assert.deepStrictEqual(natCmds, [
      { op: 'driven', route: 1, speed: 1 },
      { op: 'hold', on: true },
      { op: 'driven', route: 0, speed: 1 },
    ]);
  }

  // 2. Kvm sequencing: accept/release call lanes.home before portalReturnFinish/releaseAll (never lanes.hold(false));
  //    timeout/lock/replace flush k.mu first then call lanes.hold(false) (never lanes.home).
  const { A, B, a, b } = await setupPair();
  try {
    const rule = { id: 'pLane', source: { display: '1', side: 'right', from: 0, to: 1 }, target: { display: '9', side: 'left', from: 0, to: 1 }, modifiers: ['Command'], key: 'KeyK' };
    assert.ok(a.kvm.setPortals([rule], B.id));
    a.settings.kvm.portalsOn = true;
    a.settings.kvm.portalKeys = 'back';
    a.settings.kvm.resistancePx = 0;
    b.settings.kvm.resistancePx = 0;
    a.kvm.config();
    a.helper.physKey('MetaLeft', true);
    a.helper.physKey('KeyK', true);

    const timeline = [];
    const origWrite = b.helper._write.bind(b.helper);
    b.helper._write = (obj) => {
      timeline.push(obj.cmd === 'inject' && obj.ev ? `inject:${obj.ev.t}` : obj.cmd);
      return origWrite(obj);
    };
    const origHold = b.kvm.lanes.hold.bind(b.kvm.lanes);
    const origHome = b.kvm.lanes.home.bind(b.kvm.lanes);
    b.kvm.lanes.hold = (id, on) => { timeline.push(`lane.hold:${on}`); return origHold(id, on); };
    b.kvm.lanes.home = (id) => { timeline.push('lane.home'); return origHome(id); };

    const enterDrag = async () => {
      a.helper.emit('event', 'portal', { id: a.helper.last('kvmConfig').portals[0].id, offset: 0.5 });
      await waitFor(() => b.kvm.mode === 'driven', 'B driven');
      b.helper.pointer = { x: 99, y: 50 };
      b.helper.heldButtons.add(0);
      b.helper.finderDragPaths = ['/tmp/lane-teardown.pdf'];
      b.helper.twinDeskDragActive = false;
    };

    // 2a. Accepted handback: lane.hold:true -> lane.home -> portalReturnFinish (once, zero lane.hold:false).
    await enterDrag();
    let resolveAccept = null;
    b.helper.commitHook = (_args, doCommit) => {
      const out = doCommit();
      return new Promise((res) => { resolveAccept = () => res(out); });
    };
    timeline.length = 0;
    b.helper.pushReturnPortal(0);
    await waitFor(() => !!resolveAccept, 'accept commit in flight');
    b.kvm._onK({ t: T.K_UP, b: 0 }, A.id);
    b.kvm._onK({ t: T.K_MOVE, dx: 0, dy: 20 }, A.id);
    const beforeAccept = timeline.length;
    resolveAccept();
    await waitFor(() => a.kvm.mode === 'home' && b.kvm.mode === 'home', 'accepted return completed');
    const acceptAfter = timeline.slice(beforeAccept);
    assert.ok(timeline.slice(0, beforeAccept).includes('lane.hold:true'));
    assert.strictEqual(acceptAfter.filter((x) => x === 'lane.home').length, 1, 'accepted handback homes driven lane once');
    assert.ok(acceptAfter.indexOf('lane.home') < acceptAfter.indexOf('portalReturnFinish'), 'lane.home precedes portalReturnFinish');
    assert.ok(!acceptAfter.includes('lane.hold:false'), 'accepted handback never drains held moves via lane.hold:false');

    // 2b. Connected kvm.release: portalReturnCancel -> lane.home -> releaseAll (once, zero lane.hold:false).
    await enterDrag();
    let resolveRel = null;
    b.helper.commitHook = (_args, doCommit) => {
      const out = doCommit();
      return new Promise((res) => { resolveRel = () => res(out); });
    };
    timeline.length = 0;
    b.helper.pushReturnPortal(0);
    await waitFor(() => !!resolveRel, 'release commit in flight');
    b.kvm._onK({ t: T.K_UP, b: 0 }, A.id);
    b.kvm._onK({ t: T.K_MOVE, dx: 0, dy: 20 }, A.id);
    const beforeRel = timeline.length;
    a.kvm.goHome('');
    await waitFor(() => a.kvm.mode === 'home' && b.kvm.mode === 'home', 'release returned home');
    const relAfter = timeline.slice(beforeRel);
    assert.strictEqual(relAfter.filter((x) => x === 'lane.home').length, 1, 'connected release homes driven lane once');
    assert.ok(relAfter.indexOf('lane.home') < relAfter.indexOf('releaseAll'), 'lane.home precedes releaseAll');
    assert.ok(!relAfter.includes('lane.hold:false'), 'connected release never drains held moves via lane.hold:false');
    resolveRel();

    // 2c. Continuing fences (lock, replace, timeout): inject k.mu BEFORE lane.hold:false, zero lane.home.
    await enterDrag();
    let resolveLock = null;
    b.helper.commitHook = (_args, doCommit) => {
      const out = doCommit();
      return new Promise((res) => { resolveLock = () => res(out); });
    };
    b.helper.pushReturnPortal(0);
    await waitFor(() => !!resolveLock, 'lock commit in flight');
    b.kvm._onK({ t: T.K_UP, b: 0 }, A.id);
    b.kvm._onK({ t: T.K_MOVE, dx: 0, dy: 20 }, A.id);
    const beforeLock = timeline.length;
    b.kvm.setLocked(true);
    const lockAfter = timeline.slice(beforeLock);
    assert.ok(lockAfter.includes('inject:k.mu') && lockAfter.includes('lane.hold:false'));
    assert.ok(lockAfter.indexOf('inject:k.mu') < lockAfter.indexOf('lane.hold:false'), 'lock injects k.mu before releasing lane hold');
    assert.ok(!lockAfter.includes('lane.home'), 'lock keeps driven lane active');
    resolveLock();
    b.kvm.setLocked(false);

    b.helper.heldButtons.add(0);
    let resolveRep = null;
    b.helper.commitHook = (_args, doCommit) => {
      const out = doCommit();
      return new Promise((res) => { resolveRep = () => res(out); });
    };
    const oldRoute = b.kvm.peerRoute;
    b.helper.pushReturnPortal(0);
    await waitFor(() => !!resolveRep, 'replace commit in flight');
    b.kvm._onK({ t: T.K_UP, b: 0 }, A.id);
    b.kvm._onK({ t: T.K_MOVE, dx: 0, dy: 20 }, A.id);
    const beforeRep = timeline.length;
    b.kvm._onTake({ route: oldRoute + 1, mouse: true, side: 'left' }, A.id);
    const repAfter = timeline.slice(beforeRep);
    assert.ok(repAfter.indexOf('inject:k.mu') < repAfter.indexOf('lane.hold:false'), 'replace injects k.mu before releasing lane hold');
    assert.ok(!repAfter.includes('lane.home'), 'replace keeps driven lane active');
    resolveRep();
    b.helper.commitHook = null;
    b.kvm._drivenHome('');
    a.kvm.goHome('');
    await waitFor(() => a.kvm.mode === 'home' && b.kvm.mode === 'home', 'synced home after synthetic replace');

    await enterDrag();
    b.kvm.portalCommitTimeoutMs = 45;
    b.helper.commitHook = (_args, doCommit) => sleep(100).then(() => doCommit());
    b.helper.pushReturnPortal(0);
    await waitFor(() => b.kvm.pendingPortalCheck && b.kvm.pendingPortalCheck.phase === 'committing', 'timeout commit in flight');
    b.kvm._onK({ t: T.K_UP, b: 0 }, A.id);
    b.kvm._onK({ t: T.K_MOVE, dx: 0, dy: 20 }, A.id);
    const beforeTo = timeline.length;
    await sleep(130);
    const toAfter = timeline.slice(beforeTo);
    assert.ok(toAfter.indexOf('inject:k.mu') < toAfter.indexOf('lane.hold:false'), 'timeout injects k.mu before releasing lane hold');
    assert.ok(!toAfter.includes('lane.home'), 'timeout keeps driven lane active');

    b.kvm.portalCommitTimeoutMs = undefined;
    b.helper.commitHook = null;
    b.kvm._drivenHome('');
    a.kvm.goHome('');
    await waitFor(() => a.kvm.mode === 'home' && b.kvm.mode === 'home', 'cleaned up');
  } finally {
    close(A, B);
  }
});

runTests(tests, { virtualTime: true });
