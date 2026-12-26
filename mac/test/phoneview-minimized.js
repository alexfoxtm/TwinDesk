// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');
const { EventEmitter } = require('node:events');
const { createRequire } = require('node:module');
const { AppPanel } = require('../app-panel.js');
const { TYPE } = require('../scrcpy.js');

const code = fs.readFileSync(path.join(__dirname, '../phoneview-renderer.js'), 'utf8');

function fixture(kind = 'app', { screenOS, actualRail = false, ipad = false, windowControls } = {}) {
  const events = new Map(), handlers = new Map(), decoders = [], sent = [], painted = [], blanks = [], pushed = [], statusKeys = [];
  const controls = new Map(), previewDraws = [], pointers = new Map();
  const timers = [];
  let now = 5000;
  let capture;
  const canvas = {
    width: 100, height: 200, style: {}, classList: { toggle() {} }, focus() {},
    setPointerCapture(id) { capture = id; }, hasPointerCapture(id) { return capture === id; },
    releasePointerCapture() { capture = null; }, addEventListener(name, fn) { pointers.set(name, fn); },
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 300, height: 600 }),
    getContext: () => ({
      fillStyle: '',
      drawImage: (frame) => painted.push(frame.id),
      fillRect: () => blanks.push(`${canvas.width}x${canvas.height}`),
    }),
  };
  const element = (hidden = true) => ({
    hidden, style: {}, dataset: {}, children: [], classList: { add() {}, toggle() {} },
    setAttribute() {}, addEventListener(name, fn) { this[name] = fn; },
    append(...children) { this.moveChildren(children, false); },
    prepend(...children) { this.moveChildren(children, true); },
    appendChild(child) { this.append(child); return child; },
    moveChildren(children, prepend) {
      for (const child of children) {
        if (child.parent) child.parent.children = child.parent.children.filter((node) => node !== child);
        child.parent = this;
      }
      if (prepend) this.children.unshift(...children);
      else this.children.push(...children);
    },
    focus() {}, blur() {},
  });
  const nodes = { screen: canvas, stage: { clientWidth: 400, clientHeight: 800 }, status: element(), title: element() };
  const toolbar = element();
  const body = element();
  if (windowControls) {
    nodes['bottom-nav'] = element();
    for (const k of ['back', 'home', 'recents', 'notifs', 'pin']) {
      const id = `b-${k}`;
      nodes[id] = Object.assign(element(false), { id });
      toolbar.append(nodes[id]);
    }
  }
  if (actualRail) {
    for (const k of ['back', 'home', 'recents', 'notifs', 'rotate', 'pin']) nodes[`b-${k}`] = element(false);
    const retryButton = element();
    nodes['retry-ipad'] = Object.assign(element(), { querySelector: () => retryButton, retryButton });
  }
  let recording = false;
  class Decoder {
    constructor(callbacks) { this.callbacks = callbacks; this.state = 'unconfigured'; this.decodeQueueSize = 0; this.resets = 0; decoders.push(this); }
    configure() { this.state = 'configured'; }
    decode(chunk) { this.chunks = (this.chunks || []).concat(chunk); }
    reset() { this.resets++; this.state = 'unconfigured'; }
    close() { this.state = 'closed'; }
  }
  const api = {
    on(name, fn) { if (!handlers.has(name)) handlers.set(name, []); handlers.get(name).push(fn); },
    send: m => sent.push(JSON.parse(JSON.stringify(m))),
  };
  const rail = {
    controls: ['shot', 'rec'].map(k => {
      const el = {
        onclick() { controls.set(`${k}:after`, painted.slice()); },
        addEventListener: (_event, fn) => controls.set(k, fn),
      };
      return { k, el };
    }),
    mount() {}, recording: () => recording,
  };
  const window = { phoneview: api,
    PlayerI18n: {
      translate() {},
      text(el, key) { if (el === nodes.status) statusKeys.push(key); },
      literal() {}, t: key => key, onChange() {},
    },
    addEventListener: (name, fn) => events.set(name, fn),
    MirrorRail: () => rail,
    CamOut: () => ({ push: (frame) => pushed.push(frame.id), onRotate() {} }),
  };
  function later(fn, ms) {
    const t = { fn, at: now + (ms || 0) };
    timers.push(t);
    return t;
  }
  function cancel(t) {
    const i = timers.indexOf(t);
    if (i >= 0) timers.splice(i, 1);
  }
  function advance(ms) {
    const end = now + ms;
    for (;;) {
      let next = null;
      for (const t of timers) if (t.at <= end && (!next || t.at < next.at)) next = t;
      if (!next) break;
      now = next.at;
      timers.splice(timers.indexOf(next), 1);
      next.fn();
    }
    now = end;
  }
  const env = vm.createContext({
    window, document: { body, getElementById: key => nodes[key] || null, querySelector: () => toolbar, addEventListener() {},
      createElement: (name) => name !== 'canvas' ? element() : ({
        getContext: () => ({ drawImage: (frame, _x, _y, w, h) => previewDraws.push([frame.id, w, h]) }),
        toDataURL: () => 'data:image/jpeg;base64,/9j/2Q==',
      }) },
    location: { search: new URLSearchParams({ kind, ...(screenOS && { screenOS }), ...(ipad && { ipad: '1' }), ...(windowControls && { controls: windowControls }) }).toString() },
    URLSearchParams, devicePixelRatio: 2, VideoDecoder: Decoder,
    EncodedVideoChunk: class { constructor(data) { Object.assign(this, data); } },
    ResizeObserver: class { observe() {} }, performance: { now: () => now }, console,
    setTimeout: later, clearTimeout: cancel,
  });
  if (actualRail) vm.runInContext(fs.readFileSync(require.resolve('../../shared/mirror-rail.js'), 'utf8'), env);
  vm.runInContext(code, env);
  const recv = (name, value) => { for (const fn of handlers.get(name) || []) fn(value); };
  const config = () => recv('video', { config: true, data: Uint8Array.from([0, 0, 1, 0x67, 0x42, 0, 0x1f]) });
  const frame = (id, timestamp) => ({ id, timestamp, displayWidth: 300, displayHeight: 600, closed: 0, close() { this.closed++; } });
  return { recv, config, frame, canvas, decoders, sent, painted, blanks, pushed, statusKeys, previewDraws, pointers, nodes, body, toolbar, status: nodes.status, events, controls, rail, advance,
    record(on) { recording = on; }, output(f) { decoders.at(-1).callbacks.output(f); } };
}

test('pinch keeps its anchor and last-event deadline, releases once on blur or unload, and leaves IME input alone', () => {
  const f = fixture('screen');
  let reads = 0;
  const rect = f.canvas.getBoundingClientRect;
  f.canvas.getBoundingClientRect = () => { reads++; return rect(); };
  const wheel = (x) => f.pointers.get('wheel')({ ctrlKey: true, deltaY: -1, clientX: x, clientY: 300, preventDefault() {} });
  const touches = () => f.sent.filter((m) => m.t === 'touch');
  wheel(150);
  f.advance(150);
  wheel(210);
  f.advance(159);
  assert.equal(reads, 1);
  assert.deepEqual(touches().map((m) => m.action), [0, 0, 2, 2, 2, 2]);
  assert.equal(touches()[4].x + touches()[5].x, 100);
  f.advance(1);
  assert.deepEqual(touches().slice(-2), touches().slice(4, 6).map((m) => ({ ...m, action: 1 })));

  wheel(60);
  f.events.get('blur')();
  assert.deepEqual(touches().slice(-2).map((m) => [m.action, m.pointer]), [[1, 0], [1, 1]]);
  assert.equal(f.sent.filter((m) => m.t === 'key' && !m.down).length, 8);
  const ime = f.body.children.find((n) => n.compositionend);
  let focused = false;
  ime.focus = () => { focused = true; };
  f.events.get('focus')();
  assert.ok(focused);
  f.sent.length = 0;
  f.events.get('keydown')({ type: 'keydown', isComposing: true, preventDefault() { assert.fail('IME intercepted'); } });
  ime.compositionend({ data: '漢' });
  assert.deepEqual(f.sent, [{ t: 'text', text: '漢' }]);
  wheel(90);
  f.events.get('beforeunload')();
  f.advance(500);
  assert.deepEqual(touches().map((m) => m.action), [0, 0, 2, 2, 1, 1]);
});

test('moving the navigation buttons leaves the closed-frame guard active', () => {
  const f = fixture('screen', { windowControls: 'bottom' });
  const bottom = f.nodes['bottom-nav'];
  const ids = (element) => element.children.map((button) => button.id);
  assert.deepEqual(ids(bottom), ['b-back', 'b-home', 'b-recents']);
  assert.deepEqual(ids(f.toolbar), ['b-notifs', 'b-pin']);
  f.config();
  f.output(f.frame(1));
  f.recv('status', { closed: 'stopped' });
  f.recv('opts', { controls: 'top' });
  assert.deepEqual(ids(bottom), []);
  assert.deepEqual(ids(f.toolbar), ['b-back', 'b-home', 'b-recents', 'b-notifs', 'b-pin']);
  const late = f.frame(2);
  f.output(late);
  assert.equal(late.closed, 1);
  assert.deepEqual(f.painted, [1]);
});

test('minimized app retains one latest frame, restores static content and keeps recording current', () => {
  const f = fixture();
  f.config();
  const decoder = f.decoders[0];
  const visible = f.frame(1);
  f.output(visible);
  f.recv('opts', { minimized: true });
  f.recv('status', { appFrame: 'capture-7' });
  const first = f.frame(2), latest = f.frame(3);
  f.output(first);
  f.recv('video', { key: true, pts: 123, data: Uint8Array.of(1) });
  f.recv('video', { key: false, pts: 124, data: Uint8Array.of(2) });
  f.output(latest);
  assert.deepEqual(f.painted, [1]);
  assert.equal(visible.closed, 1);
  assert.equal(first.closed, 1, 'replaced decoded frame is released');
  assert.equal(latest.closed, 0);
  assert.deepEqual(decoder.chunks.map(chunk => chunk.timestamp), [123, 124], 'decode input continues in order while painting pauses');
  assert.deepEqual(f.sent, [{ t: 'appFrame', capture: 'capture-7' }], 'decoded frame readiness still reaches panel ownership');

  f.recv('opts', { minimized: false });
  assert.deepEqual(f.painted, [1, 3], 'static content repaints without another encoded frame');
  assert.equal(latest.closed, 1);

  f.recv('opts', { minimized: true });
  const screenshot = f.frame(4);
  f.output(screenshot);
  f.rail.controls.find(c => c.k === 'shot').el.onclick();
  assert.equal(screenshot.closed, 1);
  assert.equal(f.painted.at(-1), 4, 'screenshot paints held frame before onclick handler reads canvas');
  assert.equal(f.controls.get('shot:after').at(-1), 4, 'onclick sees the freshly painted frame');
  f.record(true);
  const recording = f.frame(5);
  f.output(recording);
  assert.equal(f.painted.at(-1), 5);
  assert.equal(recording.closed, 1, 'recording consumes continuously updated canvas');
});

test('closed or replaced capture releases held frames and camera or screen windows keep painting', () => {
  const f = fixture();
  f.config();
  const old = f.decoders[0];
  f.recv('opts', { minimized: true });
  const held = f.frame(1);
  f.output(held);
  f.config();
  assert.equal(held.closed, 1, 'new decoder releases old captured content');
  const late = f.frame(2);
  old.callbacks.output(late);
  assert.equal(late.closed, 1);
  assert.deepEqual(f.painted, []);
  const current = f.frame(3);
  f.output(current);
  f.recv('status', { closed: 'stopped' });
  f.recv('opts', { minimized: false });
  assert.equal(current.closed, 1);
  assert.deepEqual(f.painted, [], 'restore cannot paint retired content');
  const afterClose = f.frame(4);
  f.output(afterClose);
  assert.equal(afterClose.closed, 1);
  f.config();
  f.recv('opts', { minimized: true });
  const onUnload = f.frame(5);
  f.output(onUnload);
  f.events.get('beforeunload')();
  assert.equal(onUnload.closed, 1);

  for (const kind of ['screen', 'camera']) {
    const independent = fixture(kind);
    independent.config();
    independent.recv('opts', { minimized: true });
    const frame = independent.frame(1);
    independent.output(frame);
    assert.deepEqual(independent.painted, [1]);
    assert.equal(frame.closed, 1);
  }
});

test('a minimized camera keeps feeding the virtual camera and the Camera tab', () => {
  const f = fixture('camera');
  f.config();
  f.recv('video', { key: true, pts: 1, data: Uint8Array.of(1) });
  f.output(f.frame(1, 1));
  assert.deepEqual(f.painted, [1]);
  assert.deepEqual(f.pushed, [1]);

  f.recv('opts', { minimized: true });
  assert.equal(f.decoders[0].resets, 0, 'minimize does not reset the camera decoder');
  f.recv('video', { key: false, pts: 2, data: Uint8Array.of(2) });
  assert.deepEqual(f.decoders[0].chunks.map((chunk) => chunk.timestamp), [1, 2], 'a minimized camera still decodes');
  const next = f.frame(2, 2);
  f.output(next);
  assert.deepEqual(f.painted, [1, 2], 'the feed is the same path that paints');
  assert.deepEqual(f.pushed, [1, 2], 'the virtual camera and the Camera tab still get the frame');
  assert.equal(next.closed, 1);
  assert.deepEqual(f.sent.filter((m) => m.t === 'resetVideo'), []);

  f.recv('opts', { minimized: false });
  assert.deepEqual(f.sent.filter((m) => m.t === 'resetVideo'), [], 'nothing was skipped, so restore does not wait');
  f.advance(5000);
  assert.deepEqual(f.sent.filter((m) => m.t === 'resetVideo'), []);
});

test('minimize keeps decoding and a failed decoder still retries', () => {
  const f = fixture('screen');
  f.config();
  f.recv('video', { key: false, pts: 1, data: Uint8Array.of(1) });
  assert.deepEqual(f.sent.filter((m) => m.t === 'resetVideo'), [{ t: 'resetVideo' }]);
  const resets = f.decoders[0].resets;
  f.recv('opts', { minimized: true });
  f.recv('video', { key: true, pts: 2, data: Uint8Array.of(2) });
  f.output(f.frame(2, 2));
  f.recv('opts', { minimized: false });
  assert.equal(f.decoders[0].resets, resets, 'minimize does not drop queued frames');
  assert.deepEqual(f.decoders[0].chunks.map((c) => c.timestamp), [2], 'a minimized screen keeps decoding');
  assert.deepEqual(f.painted, [2], 'a minimized screen keeps painting');
  assert.equal(f.sent.filter((m) => m.t === 'resetVideo').length, 1, 'restore does not ask for a keyframe');
  f.advance(5000);
  assert.equal(f.sent.filter((m) => m.t === 'resetVideo').length, 1, 'minimize does not arm a keyframe retry');

  const closed = fixture('screen');
  closed.config();
  closed.recv('status', { closed: 'stopped' });
  const asked = closed.sent.filter((m) => m.t === 'resetVideo').length;
  const said = closed.statusKeys.length;
  closed.recv('opts', { minimized: true });
  closed.recv('opts', { minimized: false });
  closed.advance(5000);
  assert.equal(closed.sent.filter((m) => m.t === 'resetVideo').length, asked, 'a capture that closed is not asked for a keyframe on restore');
  assert.equal(closed.statusKeys.length, said, 'and its message stays instead of Waiting for the picture');

  const failed = fixture('screen');
  failed.config();
  failed.decoders.at(-1).callbacks.error(new Error('refused'));
  failed.advance(0);
  const firstAsk = failed.sent.filter((m) => m.t === 'resetVideo').length;
  failed.advance(3000);
  assert.ok(failed.sent.filter((m) => m.t === 'resetVideo').length >= firstAsk + 2, 'a decoder that failed keeps asking until a keyframe is in');
  for (let i = 0; i < 8; i++) {
    failed.decoders.at(-1).callbacks.error(new Error('refused'));
    failed.advance(0);
  }
  failed.advance(2000);
  const gaveUp = failed.sent.filter((m) => m.t === 'resetVideo').length;
  failed.advance(10000);
  assert.equal(failed.sent.filter((m) => m.t === 'resetVideo').length, gaveUp, 'a stream that keeps failing is not asked forever');
});

test('restore waits for a keyframe only when frames were skipped', () => {
  const f = fixture('screen');
  f.config();
  f.record(true);
  f.recv('video', { key: true, pts: 1, data: Uint8Array.of(1) });
  f.output(f.frame(1, 1));
  f.recv('opts', { minimized: true });
  f.recv('video', { key: false, pts: 2, data: Uint8Array.of(2) });
  assert.deepEqual(f.decoders[0].chunks.map((chunk) => chunk.timestamp), [1, 2], 'recording keeps decoding while minimized');
  assert.equal(f.decoders[0].resets, 0, 'recording does not drop the decoder');
  f.recv('opts', { minimized: false });
  assert.deepEqual(f.sent.filter((m) => m.t === 'resetVideo'), [], 'nothing was skipped, so the picture is not held for a keyframe');
  assert.equal(f.blanks.length, 0);
});

test('recording still paints while minimized, and a retired frame is not shown on restore', () => {
  const f = fixture();
  f.config();
  f.recv('opts', { minimized: true });
  f.record(true);
  f.recv('video', { key: true, pts: 5, data: Uint8Array.of(5) });
  assert.deepEqual(f.decoders[0].chunks.map((chunk) => chunk.timestamp), [5], 'a recording keeps decoding');
  const recording = f.frame(5, 5);
  f.output(recording);
  assert.equal(f.painted.at(-1), 5);
  assert.equal(recording.closed, 1, 'recording consumes the canvas');
  f.record(false);

  const shot = fixture();
  shot.config();
  const shown = shot.frame(1, 1);
  shot.output(shown);
  shot.recv('opts', { minimized: true });
  shot.recv('video', { key: true, pts: 8, data: Uint8Array.of(8) });
  shot.rail.controls.find((c) => c.k === 'shot').el.onclick();
  assert.deepEqual(shot.painted, [1], 'a screenshot while minimized paints the frame already on screen');
  assert.equal(shot.controls.get('shot:after').at(-1), 1);

  const replaced = f.decoders.at(-1);
  f.config();
  const late = f.frame(2, 2);
  replaced.callbacks.output(late);
  assert.equal(late.closed, 1, 'a frame from the decoder that was replaced is dropped');
  f.recv('status', { closed: 'stopped' });
  f.recv('opts', { minimized: false });
  const afterClose = f.frame(4, 4);
  f.output(afterClose);
  assert.equal(afterClose.closed, 1);
  assert.ok(!f.painted.includes(4), 'restore cannot paint a frame from a capture that already closed');
  f.recv('opts', { minimized: true });
  const onUnload = f.frame(6, 6);
  f.output(onUnload);
  f.events.get('beforeunload')();
  assert.equal(onUnload.closed, 1);
});

test('background throttling stays off, and minimize is reported', () => {
  const host = fs.readFileSync(path.join(__dirname, '../phoneview.js'), 'utf8');
  assert.match(host, /backgroundThrottling:\s*false/);
  assert.match(host, /if \(view\.win\.isMinimized\(\)\) view\.win\.restore\(\)/);
  // mac-direct owns phoneview.js: fork tells every kind (tellMinimized); upstream tells app windows.
  assert.ok(host.includes("win.on('minimize', tellMinimized)") || host.includes("if (kind === 'app') this._send"), 'minimize is reported');
});

test('a terminal status clears pending app frames and ignores late requests until a capture is live', () => {
  for (const terminal of [{ closed: 'stopped' }, { error: 'connection failed' }]) {
    const f = fixture();
    f.config();
    f.recv('status', { appFrame: 'queued while visible' });
    f.output(f.frame(1, 1));
    assert.deepEqual(f.sent.filter((m) => m.t === 'appFrame'), [{ t: 'appFrame', capture: 'queued while visible' }]);
    f.recv('status', { ...terminal, appFrame: 'with terminal status' });
    f.recv('opts', { minimized: true });
    f.recv('status', { ...terminal, appFrame: 'with terminal status while minimized' });
    f.recv('status', { appFrame: 'after terminal status' });
    f.output(f.frame(2, 2));
    assert.deepEqual(f.sent.filter((m) => m.t === 'appFrame'), [{ t: 'appFrame', capture: 'queued while visible' }], 'a closed or failed capture drops later app-frame requests');

    f.recv('status', { ready: true, appFrame: 'new capture' });
    assert.deepEqual(f.sent.filter((m) => m.t === 'appFrame'), [{ t: 'appFrame', capture: 'queued while visible' }], 'status stores the capture until a frame from the live decoder arrives');
    if (terminal.closed) f.config();
    f.output(f.frame(3, 3));
    assert.deepEqual(f.sent.filter((m) => m.t === 'appFrame'), [
      { t: 'appFrame', capture: 'queued while visible' },
      { t: 'appFrame', capture: 'new capture' },
    ]);
  }
});

function appStartup(dark, adb = null, lockedDisplay = false) {
  const name = require.resolve('../phoneview.js');
  const localRequire = createRequire(name);
  const module = { exports: {} };
  const launches = [];
  let delay, lease = lockedDisplay ? { id: 'locked-phone' } : {};
  let unlock = () => Promise.resolve(true);
  class Session extends EventEmitter {
    constructor(adb, serial, opts) {
      super();
      this.adb = adb;
      this.serial = serial;
      this.opts = opts;
      this.scid = 'fixture-capture';
    }
    start() {
      if (adb || lockedDisplay) this.log = ['New display: 1080x2400/440 (id=12)'];
      return Promise.resolve();
    }
    startApp() { launches.push(this); }
    simple() {}
    stop() { this.closed = true; }
    tap() {}
  }
  vm.runInNewContext(fs.readFileSync(name, 'utf8'), {
    module, process, clearTimeout, __dirname: path.dirname(name),
    require(request) {
      if (request === 'electron') return { app: { on() {} } };
      if (request === './scrcpy') return { Session, TYPE };
      if (request === './dockstub') return {};
      return localRequire(request);
    },
    setTimeout(resolve, ms) {
      if (ms === 1500) return setTimeout(resolve, ms);
      assert.equal(ms, 300);
      delay = resolve;
    },
  });
  const view = { id: 1, app: 'io.example.app', kind: 'app', win: { isDestroyed: () => false, isMinimized: () => false } };
  const views = Object.assign(Object.create(module.exports.PhoneViews.prototype), {
    bridge: { serial: 'adb-phone', adb },
    phone: { infoId: lockedDisplay ? 'locked-phone' : null, info: { maker: adb ? 'Xiaomi' : 'Samsung', sdk: 35 } },
    views: new Map([[view.id, view]]),
    appPanel: {
      capture: () => null,
      begin: () => lease,
      owns: (panel) => panel === lease,
      deviceLocked: async () => true,
      waitForVirtualDisplay: async (session) => session.log?.some((line) => line.endsWith('(id=12)')),
      waitUnlocked: () => unlock(),
      waitForApp: async () => false,
    },
    getSettings: () => ({ phone: { keepPanelOff: dark } }),
    _send() {},
  });
  return {
    view, views, launches,
    start: () => views._start(view, lockedDisplay ? { newDisplay: '1080x2400/440' } : {}),
    finishDelay: () => delay(),
    waitForUnlock: () => new Promise((resolve) => { unlock = () => new Promise((done) => resolve(done)); }),
    releaseLease: () => { lease = null; },
  };
}

test('a dark app starts on its own display while the physical Galaxy stays locked', async () => {
  const f = appStartup(true, null, true);
  const statuses = [];
  f.views.appPanel.waitUnlocked = () => assert.fail('no physical unlock for a working independent display');
  f.views.appPanel.waitForApp = async (session, pkg, _current, resumed) => {
    assert.equal(session, f.view.session);
    assert.equal(pkg, f.view.app);
    assert.equal(resumed, true);
    return true;
  };
  f.views._send = (view, channel, message) => {
    if (channel !== 'phoneview:status' || !message.freshAppFrame) return;
    statuses.push(message);
    f.views._input(view, { t: 'appFrame', capture: message.appFrame });
  };
  await f.start();
  assert.deepEqual(f.launches, [f.view.session]);
  assert.equal(f.view.session.opts.powerOn, false);
  assert.equal(f.view.session.closed, undefined);
  assert.equal(statuses.length, 1);
});

function appWithVisibleKeyguard() {
  const f = appStartup(true, null, true);
  const { bridge } = f.views;
  const replies = {
    'dumpsys power': 'mWakefulness=Awake',
    'dumpsys window policy': 'KeyguardServiceDelegate\n  showing=true',
    'dumpsys trust': 'User "Owner" (current): deviceLocked=0',
    'input keyevent KEYCODE_WAKEUP': '',
    'dumpsys activity activities io.example.app': 'Display #12 (activities):\n  topResumedActivity: ActivityRecord{123 u0 io.example.app/.Main t6}',
  };
  bridge.adb = {
    async shell(serial, command) {
      assert.equal(serial, bridge.serial);
      assert.ok(Object.hasOwn(replies, command), command);
      return { code: 0, out: replies[command] };
    },
  };
  bridge.control = { serial: bridge.serial, adb: bridge.adb };
  const server = f.views.server = { current: { deviceId: 'locked-phone', os: 'android', authed: true, conn: { readyState: 1 } } };
  const panel = f.views.appPanel = new AppPanel(bridge, server);
  const waitUnlocked = panel.waitUnlocked.bind(panel);
  panel.waitUnlocked = (lease, live, waiting) => {
    // End the fixture's wait after the first unlock prompt instead of waiting 60 seconds.
    let expired = false;
    return waitUnlocked(lease, () => !expired && live(), () => { waiting(); expired = true; });
  };
  const statuses = [];
  f.views._send = (view, channel, message) => {
    if (channel !== 'phoneview:status') return;
    statuses.push(message);
    if (message.freshAppFrame) f.views._input(view, { t: 'appFrame', capture: message.appFrame });
  };
  return { ...f, statuses };
}

test('a visible keyguard starts the dark app on its own display even without a credential lock', async () => {
  const f = appWithVisibleKeyguard();
  await f.start();
  assert.deepEqual(f.launches, [f.view.session]);
  assert.equal(f.statuses.length, 1);
  assert.equal(f.statuses[0].freshAppFrame, true);
});

test('reopening a dark app with a visible keyguard resumes its independent display without an unlock prompt', async () => {
  const f = appWithVisibleKeyguard();
  await f.start();
  const { view, views, statuses } = f;
  const session = view.session;
  session.videoStarted = true;
  view.win.show = () => {};
  view.win.focus = () => {};
  statuses.length = 0;

  const resume = views._resumeDarkApp.bind(views);
  let resumed;
  views._resumeDarkApp = (openView) => { resumed = resume(openView); };
  views.openApp(view.app);
  assert.ok(resumed, 'openApp resumes the existing window');
  await resumed;

  assert.deepEqual(statuses.filter((message) => message.error).map((message) => message.error), []);
  assert.equal(statuses.length, 1);
  assert.equal(statuses[0].freshAppFrame, true);
  assert.equal(view.session, session);
  assert.deepEqual(f.launches, [session]);
});

test('a locked app receipt waits for a fresh decoded keyframe', () => {
  const f = fixture();
  f.config();
  f.recv('video', { key: true, pts: 1, data: Uint8Array.of(1) });
  f.recv('status', { ready: true, appFrame: 'locked attempt', freshAppFrame: true });
  f.output(f.frame(1, 1));
  f.recv('opts', { minimized: true });
  f.recv('video', { key: true, pts: 4, data: Uint8Array.of(4) });
  f.output(f.frame(4, 4));
  assert.deepEqual(f.sent.filter((message) => message.t === 'appFrame'), []);
  f.recv('opts', { minimized: false });
  f.output(f.frame(5, 5));
  assert.deepEqual(f.sent.filter((message) => message.t === 'appFrame'), [{ t: 'appFrame', capture: 'locked attempt' }]);
});

test('app startup cleans up the session when the view or lease is retired after start', async () => {
  const ending = appStartup(false);
  const end = ending.start();
  await new Promise(setImmediate);
  ending.view.ending = true;
  ending.finishDelay();
  await end;
  assert.equal(ending.view.session.closed, true);
  assert.deepEqual(ending.launches, []);

  const locked = appStartup(true);
  const revoke = locked.start();
  await new Promise(setImmediate);
  assert.equal(locked.view.started, true);
  const waiting = locked.waitForUnlock();
  locked.finishDelay();
  const finishUnlock = await waiting;
  locked.releaseLease();
  finishUnlock(false);
  await revoke;
  assert.equal(locked.view.session.closed, true);
  assert.deepEqual(locked.launches, []);

  const live = appStartup(true);
  const open = live.start();
  await new Promise(setImmediate);
  live.finishDelay();
  await open;
  assert.deepEqual(live.launches, [live.view.session]);
  assert.equal(live.view.session.closed, undefined);
});

test('app startup cleans up if the dark lease is lost during HyperOS activity lookup', async () => {
  const calls = [];
  let answer;
  const activity = new Promise((resolve) => { answer = resolve; });
  const f = appStartup(true, {
    shell(_, command) { calls.push(command); return activity; },
  });
  const opened = f.start();
  await new Promise(setImmediate);
  f.finishDelay();
  await new Promise(setImmediate);
  assert.match(calls[0], /^cmd package resolve-activity/);
  f.releaseLease();
  answer({ code: 0, out: 'io.example.app/.Main' });
  await opened;
  assert.equal(calls.length, 1, 'the revoked activity was never started');
  assert.deepEqual(f.launches, []);
  assert.equal(f.view.session.closed, true, 'the unused virtual display must stop');
});

test('unlock resumes panel blanking when no video preceded the app-frame request', async () => {
  const renderer = fixture();
  const { view, views } = appStartup(true);
  view.panelLease = views.appPanel.begin();
  view.session = {
    scid: 'resumed capture',
    videoStarted: true,
    simple(type) {
      assert.equal(type, TYPE.RESET_VIDEO);
      assert.deepEqual(renderer.sent.filter((m) => m.t === 'appFrame'), []);
      renderer.recv('video', { key: true, pts: 8, data: Uint8Array.of(8) });
      renderer.output(renderer.frame(8, 8));
    },
  };
  renderer.config();
  views._send = (_view, channel, status) => {
    assert.equal(channel, 'phoneview:status');
    renderer.recv('status', status);
  };
  views.appPanel.retry = () => {};
  views.appPanel.waitUnlocked = async (_panel, _live, waiting) => {
    waiting();
    return true;
  };
  views.appPanel.waitForApp = async () => true;
  await views._resumeDarkApp(view);
  assert.deepEqual(renderer.painted, [8]);
  assert.deepEqual(renderer.sent.filter((m) => m.t === 'appFrame'), [{ t: 'appFrame', capture: 'resumed capture' }]);
});

test('the preview reuses decoded frames and samples once per interval while the capture is live', () => {
  const f = fixture('screen');
  f.recv('opts', { mirrorPreview: 8 });
  f.config();
  f.output(f.frame(1, 1));
  f.output(f.frame(2, 2));
  f.advance(4000);
  f.output(f.frame(3, 3));
  f.recv('status', { closed: 'stopped' });
  f.advance(4000);
  f.output(f.frame(4, 4));
  assert.deepEqual(f.previewDraws, [[1, 100, 200], [3, 100, 200]]);
  assert.deepEqual(f.sent.filter((m) => m.t === 'mirrorPreview').map((m) => m.capture), [8, 8]);
});

test('iOS rail keeps local tools and removes legacy phone inputs, while Android keeps its controls', () => {
  const ipad = fixture('screen', { screenOS: 'ios', actualRail: true });
  const android = fixture('screen', { actualRail: true });
  const keys = (f) => f.body.children.find((n) => n.id === 'rail').children.map((b) => b.dataset.k);
  assert.deepEqual(keys(ipad), ['shot', 'rec']);
  assert.deepEqual(keys(android), ['shot', 'rec', 'volumeUp', 'volumeDown', 'rotate', 'autoRotate', 'power', 'screenOff']);
  for (const id of ['b-back', 'b-home', 'b-recents', 'b-notifs', 'b-rotate']) {
    assert.equal(ipad.nodes[id].hidden, true);
    assert.equal(android.nodes[id].hidden, false);
  }
  assert.equal(ipad.pointers.has('pointerdown'), false);
  assert.equal(android.pointers.has('pointerdown'), true);
  let prevented = false;
  const key = { code: 'Tab', type: 'keydown', preventDefault() { prevented = true; } };
  ipad.events.get('keydown')(key);
  assert.equal(prevented, false, 'Tab moves through the local controls');
  android.events.get('keydown')(key);
  assert.equal(prevented, true);
  assert.equal(android.sent.at(-1).t, 'key');
  assert.equal(ipad.sent.length, 0);
  ipad.nodes['b-pin'].onclick();
  ipad.recv('status', { error: 'Declined', retryIpad: true });
  const retry = ipad.nodes['retry-ipad'];
  assert.equal(retry.hidden, false);
  retry.retryButton.click();
  assert.deepEqual(ipad.sent, [{ t: 'pin' }, { t: 'retryIpad' }]);
});

test('the iPad viewer paints and previews while ignoring legacy control state and input', () => {
  const html = fs.readFileSync(path.join(__dirname, '../phoneview.html'), 'utf8');
  assert.doesNotMatch(html, /Control this iPad|id="ipad-(?:control|shortcuts|pointer)|phoneview-ipad-renderer[.]js/);
  const f = fixture('screen', { screenOS: 'ios', actualRail: true, ipad: true });
  f.recv('opts', { ipadState: 'connected', ipadGeneration: 'lease', ipadHardwareKeys: true, mirrorPreview: 11 });
  f.recv('size', { width: 300, height: 600 });
  f.config();
  f.recv('video', { key: true, pts: 1, data: Uint8Array.of(1) });
  f.output(f.frame(1, 1));
  assert.deepEqual(f.painted, [1]);
  assert.equal(f.sent.find((m) => m.t === 'mirrorPreview')?.capture, 11);
  assert.equal(f.nodes['b-home'].hidden, true);
  for (const type of ['pointerdown', 'pointerup', 'pointermove', 'wheel']) {
    assert.equal(f.pointers.has(type), false);
  }
  const sent = f.sent.length;
  const key = { key: 'a', code: 'KeyA', preventDefault() { assert.fail('iPad viewer intercepted the key'); } };
  f.events.get('keydown')({ ...key, type: 'keydown' });
  f.events.get('keyup')({ ...key, type: 'keyup' });
  f.events.get('blur')();
  assert.equal(f.sent.length, sent);
});
