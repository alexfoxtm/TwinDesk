// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Regression tests for Windows and Linux phoneview minimized-app handling and Bottom bar controls.
'use strict';

const assert = require('assert');
const { EventEmitter } = require('events');
const fs = require('fs');
const Module = require('module');
const path = require('path');
const vm = require('vm');

function runRendererFixture(relPath, kind = 'app', searchExtra = '') {
  const code = fs.readFileSync(path.join(__dirname, '..', '..', relPath), 'utf8');
  const handlers = new Map(), decoders = [], sent = [], painted = [];
  let recording = false;
  const makeEl = () => ({
    hidden: true, disabled: false, style: {}, dataset: {},
    children: [],
    classList: {
      set: new Set(),
      add(c) { this.set.add(c); },
      toggle(c, on) { if (on === undefined) { if (this.set.has(c)) this.set.delete(c); else this.set.add(c); } else if (on) this.set.add(c); else this.set.delete(c); },
      contains(c) { return this.set.has(c); },
    },
    replaceChildren(...kids) { this.children = kids; },
    append(...kids) { this.children.push(...kids); },
    prepend(...kids) { this.children.unshift(...kids); },
    appendChild(kid) { this.children.push(kid); return kid; },
    setAttribute() {},
    addEventListener() {},
    focus() {},
    blur() {},
  });
  const canvas = Object.assign(makeEl(), {
    width: 100, height: 200,
    focus() {},
    toBlob(cb) { cb(null); },
    getContext: () => ({ drawImage: (frame) => painted.push(frame.id) }),
  });
  const nodes = {
    screen: canvas,
    stage: { clientWidth: 400, clientHeight: 800 },
    status: makeEl(),
    title: makeEl(),
    panel: makeEl(),
    tools: makeEl(),
    fullBtn: makeEl(),
    'b-rail': makeEl(),
    'b-pin': Object.assign(makeEl(), { parentNode: { insertBefore() {} } }),
    'panelBtn': makeEl(),
  };
  if (relPath.startsWith('linux/')) {
    nodes['bottom-nav'] = makeEl();
    for (const key of ['back', 'home', 'recents', 'notifs']) nodes[`b-${key}`] = makeEl();
  }
  class Decoder {
    constructor(callbacks) { this.callbacks = callbacks; this.state = 'unconfigured'; this.decodeQueueSize = 0; decoders.push(this); }
    configure() { this.state = 'configured'; }
    decode(chunk) { this.chunks = (this.chunks || []).concat(chunk); }
    close() { this.state = 'closed'; }
  }
  const api = {
    on(name, fn) { if (!handlers.has(name)) handlers.set(name, []); handlers.get(name).push(fn); },
    send: (m) => sent.push(JSON.parse(JSON.stringify(m))),
  };
  const rail = {
    controls: ['shot', 'rec'].map((k) => {
      const el = Object.assign(makeEl(), { onclick() {} });
      return { k, el };
    }),
    mount() { return { btn: makeEl() }; },
    recording: () => recording,
  };
  const body = makeEl();
  const windowObj = {
    phoneview: api,
    PlayerI18n: { translate() {}, text() {}, literal() {}, t: (k) => k, onChange() {} },
    addEventListener() {},
    MirrorRail: () => rail,
  };
  const doc = {
    body,
    getElementById: (id) => nodes[id] || null,
    querySelector: (sel) => (sel === '#bar .tools' ? nodes.tools : makeEl()),
    createElement: (tag) => Object.assign(makeEl(), { tagName: tag.toUpperCase() }),
    addEventListener() {},
  };
  vm.runInNewContext(code, {
    window: windowObj,
    document: doc,
    location: { search: `?kind=${kind}${searchExtra}` },
    URLSearchParams,
    devicePixelRatio: 2,
    VideoDecoder: Decoder,
    EncodedVideoChunk: class { constructor(d) { Object.assign(this, d); } },
    ResizeObserver: class { observe() {} },
    performance: { now: () => 5000 },
    console,
    setTimeout,
    clearTimeout,
  });
  const recv = (name, value) => { for (const fn of handlers.get(name) || []) fn(value); };
  const config = () => recv('video', { config: true, data: Uint8Array.from([0, 0, 1, 0x67, 0x42, 0, 0x1f]) });
  const frame = (id) => ({ id, displayWidth: 300, displayHeight: 600, closed: 0, close() { this.closed++; } });
  return { recv, config, frame, decoders, sent, painted, nodes, body, record(on) { recording = on; }, output(f) { decoders.at(-1).callbacks.output(f); } };
}

function testRendererMinimized(relPath) {
  const f = runRendererFixture(relPath, 'app');
  f.config();
  const visible = f.frame(1);
  f.output(visible);
  f.recv('opts', { minimized: true });
  const skipped = f.frame(2);
  const latest = f.frame(3);
  f.output(skipped);
  f.output(latest);

  assert.deepStrictEqual(f.painted, [1], `${relPath}: pauses painting while minimized`);
  assert.strictEqual(visible.closed, 1);
  assert.strictEqual(skipped.closed, 1, `${relPath}: releases superseded frame`);
  assert.strictEqual(latest.closed, 0, `${relPath}: retains latest frame`);

  f.recv('opts', { minimized: false });
  assert.deepStrictEqual(f.painted, [1, 3], `${relPath}: repaints held frame upon restore`);
  assert.strictEqual(latest.closed, 1);

  f.recv('opts', { minimized: true });
  f.record(true);
  const recFrame = f.frame(4);
  f.output(recFrame);
  assert.strictEqual(f.painted.at(-1), 4, `${relPath}: continues painting while recording`);
  assert.strictEqual(recFrame.closed, 1);
}

function testWindowControls() {
  const f = runRendererFixture('windows/phoneview-renderer.js', 'screen', '&controls=bottom');
  assert.strictEqual(f.body.dataset.controls, 'bottom', 'sets data-controls=bottom on body');
  assert.deepStrictEqual(f.nodes.panel.children.map((c) => c.dataset.k), ['back', 'home', 'recents'], 'places nav controls in bottom #panel');
  assert.deepStrictEqual(f.nodes.tools.children.map((c) => c.dataset.k), ['notifications', 'pin'], 'keeps top tools in #bar .tools');

  f.recv('opts', { controls: 'side' });
  assert.strictEqual(f.body.dataset.controls, 'side', 'switches dynamically to side controls');
  f.recv('opts', { controls: 'bottom' });
  assert.strictEqual(f.body.dataset.controls, 'bottom', 'switches back to bottom controls');

  const realLoad = Module._load;
  const fakeWindows = [];
  // The desktop keeps 44 pixels of the work area for its title bar; 912 leaves exactly a
  // 400 x 800 picture above the 32 px toolbar and the 36 px bar.
  let workHeight = 912;
  class FakeBrowserWindow extends EventEmitter {
    constructor(opts) {
      super();
      this.opts = opts;
      this._min = false;
      this.contentSize = [opts.width, opts.height];
      this.webContents = Object.assign(new EventEmitter(), {
        sent: [],
        send(ch, m) { this.sent.push([ch, m]); },
        setWindowOpenHandler() {},
      });
      fakeWindows.push(this);
    }
    loadFile(_file, { query } = {}) { this.query = query; }
    getContentSize() { return this.contentSize; }
    setContentSize(width, height) { this.contentSize = [width, height]; }
    setAspectRatio(...args) { this.aspect = args; }
    isDestroyed() { return false; }
    isMinimized() { return this._min; }
    isNormal() { return !this._min; }
    restore() { this._min = false; this.emit('restore'); }
    show() { this.emit('show'); }
    focus() {}
    isAlwaysOnTop() { return false; }
    setMenuBarVisibility() {}
    setAlwaysOnTop() {}
  }
  class FakeSession extends EventEmitter {
    async start() {} // no capture or device input
  }
  Module._load = function (request, parent, isMain) {
    if (request === './scrcpy' && parent.filename.endsWith('/linux/phoneview.js')) return { Session: FakeSession };
    if (request === 'electron') {
      return {
        app: { on() {}, getPath: () => '.', getLocale: () => 'en', isPackaged: true },
        BrowserWindow: FakeBrowserWindow,
        screen: { getPrimaryDisplay: () => ({ workAreaSize: { width: 1920, height: workHeight }, scaleFactor: 1 }) },
        clipboard: {},
        nativeImage: { createFromBuffer: () => ({}) },
        ipcMain: new EventEmitter(),
        shell: {},
      };
    }
    return realLoad.call(this, request, parent, isMain);
  };
  try {
    const { PhoneViews } = require('../../windows/phoneview.js');
    const controls = 'bottom';
    const pv = new PhoneViews({
      server: Object.assign(new EventEmitter(), { current: { name: 'Moto G64' } }),
      phone: Object.assign(new EventEmitter(), { apps: [], info: {} }),
      bridge: Object.assign(new EventEmitter(), { state: 'ready', sessionOpts: (_k, extra) => extra, via: 'wifi', adb: {}, serial: 's' }),
      getSettings: () => ({ phone: { controls } }),
      i18n: () => ({ locale: 'en', t: (k) => k }),
    });
    assert.strictEqual(pv._controls(), 'bottom');
    assert.deepStrictEqual(pv._chrome('bottom'), { w: 0, h: 68 }, 'adds 36px bottom bar height to 32px title bar');
    assert.deepStrictEqual(pv._chrome('bottom', 'camera'), { w: 0, h: 32 }, 'camera has no bottom navigation');
    assert.deepStrictEqual(pv._chrome('top'), { w: 0, h: 32 });
    assert.deepStrictEqual(pv._chrome('side'), { w: 44, h: 32 });

    pv.views.set(1, { kind: 'app', app: 'com.example.app', win: new FakeBrowserWindow({}) });
    pv.views.get(1).win._min = true;
    pv.openApp('com.example.app', 'Example');
    assert.strictEqual(pv.views.get(1).win.isMinimized(), false, 'reopening a minimized app restores the window');

    const { PhoneViews: LinuxPhoneViews } = require('../../linux/phoneview.js');
    const phone = require('../../linux/settings.js').normalize({ phone: { controls: 'bottom' } }).phone;
    // A short work area: the picture, both bars and the desktop's title bar must still fit.
    workHeight = 880;
    const short = new LinuxPhoneViews({
      server: new EventEmitter(),
      phone: { info: { display: { w: 400, h: 800 } } },
      bridge: Object.assign(new EventEmitter(), { serial: 'fixture', sessionOpts: () => ({}), _tellPhone() {}, _sound() {} }),
      getSettings: () => ({ phone }),
    });
    short.openScreen();
    const [shortView] = short.views.values();
    assert.deepStrictEqual(shortView.win.getContentSize(), [384, 836], 'Linux fits a short work area under the title bar and both bars');
    assert.ok(shortView.win.getContentSize()[1] <= 880 - 44, 'Linux leaves the desktop its 44px title bar');
    workHeight = 912;
    const linux = new LinuxPhoneViews({
      server: new EventEmitter(),
      phone: { info: { display: { w: 400, h: 800 } } },
      bridge: Object.assign(new EventEmitter(), { serial: 'fixture', sessionOpts: () => ({}), _tellPhone() {}, _sound() {} }),
      getSettings: () => ({ phone }),
    });
    linux.openScreen();
    const [mirrorView] = linux.views.values();
    const open = (kind) => linux._open({ kind, title: 'Phone', width: 400, height: 832, opts: {} });
    const appView = open('app');
    const cameraView = open('camera');
    const mirror = mirrorView.win;
    assert.strictEqual(mirror.opts.useContentSize, true);
    assert.deepStrictEqual(mirror.getContentSize(), [400, 868], 'Linux opens with room for the picture, toolbar and bottom bar');
    assert.deepStrictEqual(appView.win.getContentSize(), [400, 868], 'Linux app windows get the same 36px');
    assert.deepStrictEqual(cameraView.win.getContentSize(), [400, 832], 'Linux camera has no bottom navigation');

    const picture = { width: 400, height: 800 };
    for (const view of [mirrorView, appView, cameraView]) view.session.emit('size', picture);
    assert.deepStrictEqual(mirror.aspect, [400 / 868], 'Linux locks the full content including both bars');
    assert.strictEqual(appView.win.aspect, undefined, 'Linux app windows stay unlocked');
    assert.deepStrictEqual(cameraView.win.aspect, [400 / 800], 'Linux camera keeps the picture ratio');

    const f = runRendererFixture('linux/phoneview-renderer.js', mirror.query.kind, `&controls=${mirror.query.controls}`);
    const navigation = ['back', 'home', 'recents'].map((key) => f.nodes[`b-${key}`]);
    assert.strictEqual(f.body.dataset.controls, 'bottom');
    assert.deepStrictEqual(f.nodes['bottom-nav'].children, navigation, 'Linux moves the three existing navigation buttons');
    assert.strictEqual(f.nodes['bottom-nav'].children.includes(f.nodes['b-notifs']), false);

    mirror.webContents.emit('did-finish-load');
    phone.controls = 'top';
    linux.applyControls();
    assert.deepStrictEqual(mirror.getContentSize(), [400, 800], 'Linux restores the Window toolbar height');
    assert.deepStrictEqual(mirror.aspect, [400 / 800], 'Linux restores the toolbar-only aspect lock');
    const [channel, message] = mirror.webContents.sent.at(-1);
    assert.strictEqual(channel, 'phoneview:opts');
    f.recv('opts', message);
    assert.strictEqual(f.body.dataset.controls, 'top');
    assert.deepStrictEqual(f.nodes.tools.children, navigation, 'Linux returns navigation to the toolbar');

    mirror._min = true;
    phone.controls = 'bottom';
    linux.applyControls();
    assert.deepStrictEqual(mirror.getContentSize(), [400, 800], 'Linux waits to resize a minimized window');
    mirror.restore();
    assert.deepStrictEqual(mirror.getContentSize(), [400, 868], 'Linux adds the pending bottom bar on restore');
    assert.deepStrictEqual(mirror.aspect, [400 / 868], 'Linux updates the lock when the pending bar is added');

    phone.autoRotate = false;
    mirrorView.session.emit('size', { width: 800, height: 400 });
    mirror.setContentSize(500, 1068);
    mirror.emit('resize');
    assert.deepStrictEqual(mirror.aspect, [500 / 1068], 'Linux updates the lock after a resize and retains the picture shape with auto-rotate off');

    f.recv('opts', { controls: 'bottom' });
    f.config();
    f.recv('status', { closed: 'stopped' });
    const lateFrame = f.frame(1);
    f.output(lateFrame);
    assert.deepStrictEqual(f.painted, [], 'Linux still drops late frames in Bottom mode');
    assert.strictEqual(lateFrame.closed, 1);
    assert.strictEqual(f.nodes.status.hidden, false);
  } finally {
    Module._load = realLoad;
  }
}

testRendererMinimized('windows/phoneview-renderer.js');
testRendererMinimized('linux/phoneview-renderer.js');
testWindowControls();
console.log('phoneview minimized + bottom bar tests ok');
