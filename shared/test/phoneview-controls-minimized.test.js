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

function testWindowsPhoneControlsSetting() {
  const { normalize } = require('../../windows/settings.js');
  assert.strictEqual(normalize({ rev: 12, phone: { controls: 'bottom' } }).phone.controls, 'bottom', 'a saved Bottom bar stays');
  assert.strictEqual(normalize({ phone: { controls: 'bottom' } }).phone.controls, 'bottom', 'Bottom bar is not an old-revision upgrade');
  assert.strictEqual(normalize({ rev: 12, phone: { controls: 'side' } }).phone.controls, 'side', 'a saved Side panel stays');
  assert.strictEqual(normalize({ phone: { controls: 'side' } }).phone.controls, 'top', 'rev 11 still moves an old side panel to the title bar');
  assert.strictEqual(normalize({ rev: 12, phone: { controls: 'elsewhere' } }).phone.controls, 'top', 'an unknown choice is the title bar');
}

function testWindowsMirrorUi() {
  const made = { selects: [], switches: [], tabs: [], setPhone: [] };
  const el = (tag) => ({ tag, hidden: false, replaceChildren() {} });
  const api = { setPhone: (p) => made.setPhone.push(p), phoneScreen() {} };
  const UI = {
    api,
    el,
    card: (title, rows) => ({ title, rows, hidden: false }),
    row: (label, hint, controls = []) => ({ label, hint, controls, hidden: false, setHint(h) { this.hint = h; } }),
    button: (text) => ({ text, disabled: false }),
    segmented: (options) => ({ el: el('segmented'), options, set() {} }),
    select: (options, onchange) => {
      const s = { options, onchange, value: null, set(v) { this.value = v; } };
      made.selects.push(s);
      return s;
    },
    switch: (onchange, opts) => {
      const s = { onchange, opts, value: null, set(v) { this.value = v; }, disable() {} };
      made.switches.push(s);
      return s;
    },
    go() {},
    onBle: () => false,
    tab(def) { made.tabs.push(def); },
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../ui-mirror.js'), 'utf8'), { window: {}, navigator: { platform: 'Win32' }, UI });
  const mirror = made.tabs.find((t) => t.id === 'mirror');
  const update = mirror.build({ append() {} });
  const controls = made.selects.find((s) => s.options.some((o) => o.label === 'Window toolbar'));
  assert.deepStrictEqual([...controls.options].map((o) => o.label), ['Window toolbar', 'Side panel', 'Bottom bar'], 'Windows offers the title bar, side panel and bottom bar');
  controls.onchange('side');
  controls.onchange('bottom');
  assert.deepStrictEqual(made.setPhone.map((p) => p.controls), ['side', 'bottom'], 'choosing side or bottom saves it');
  update({ phone: { settings: { controls: 'bottom' } } });
  assert.strictEqual(controls.value, 'bottom', 'a saved bottom choice shows as Bottom bar');
  update({ phone: { settings: { controls: 'side' } } });
  assert.strictEqual(controls.value, 'side', 'a saved side choice shows as Side panel');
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
    const phoneSettings = { controls: 'bottom' };
    const pv = new PhoneViews({
      server: Object.assign(new EventEmitter(), { current: { name: 'Moto G64' } }),
      phone: Object.assign(new EventEmitter(), { apps: [], info: {} }),
      bridge: Object.assign(new EventEmitter(), { state: 'ready', sessionOpts: (_k, extra) => extra, via: 'wifi', adb: {}, serial: 's', _tellPhone() {}, _sound() {} }),
      getSettings: () => ({ phone: phoneSettings }),
      i18n: () => ({ locale: 'en', t: (k) => k }),
    });
    assert.strictEqual(pv._controls(), 'bottom');
    assert.deepStrictEqual(pv._chrome('bottom'), { w: 0, h: 68 }, 'adds 36px bottom bar height to 32px title bar');
    assert.deepStrictEqual(pv._chrome('bottom', 'camera'), { w: 0, h: 32 }, 'camera has no bottom navigation');
    assert.deepStrictEqual(pv._chrome('top'), { w: 0, h: 32 });
    assert.deepStrictEqual(pv._chrome('side'), { w: 44, h: 32 });
    pv._input({}, { t: 'sidePanel' });
    assert.strictEqual(phoneSettings.controls, 'bottom', 'the side panel button keeps a Bottom bar choice');
    phoneSettings.controls = 'top';
    pv._input({}, { t: 'sidePanel' });
    assert.strictEqual(phoneSettings.controls, 'side', 'the side panel button still opens the side panel from the title bar');
    phoneSettings.controls = 'bottom';

    pv.views.set(1, { kind: 'app', app: 'com.example.app', win: new FakeBrowserWindow({}) });
    pv.views.get(1).win._min = true;
    pv.openApp('com.example.app', 'Example');
    assert.strictEqual(pv.views.get(1).win.isMinimized(), false, 'reopening a minimized app restores the window');

    // openCable and openRelay size the picture from the window, not from the whole height: the
    // title bar and, in Bottom mode, the Bottom bar sit inside it. On an 880 px work area a
    // controlled cable keeps the 800 px window, and its 9/19.5 picture is 800 - 32 - 36 = 732,
    // so 338 wide, not round(800 * 9 / 19.5) = 369.
    workHeight = 880;
    pv._start = async () => {};
    pv.cableFor = () => ({ udid: 'usb-controlled', control: true });
    pv.openCable('iPhone', 'iPhone');
    const cableView = [...pv.views.values()].find((v) => v.usb === 'usb-controlled');
    assert.deepStrictEqual([cableView.win.opts.width, cableView.win.opts.height], [338, 800], 'a controlled cable keeps the Bottom bar inside the 800 px window');
    pv.cableFor = () => ({ udid: 'usb-view-only', control: false });
    pv.openCable('iPhone', 'iPhone');
    const viewOnly = [...pv.views.values()].find((v) => v.usb === 'usb-view-only');
    assert.deepStrictEqual([viewOnly.win.opts.width, viewOnly.win.opts.height], [354, 800], 'a view-only cable has only the title bar inside the window');
    pv.makeRelay = () => new FakeSession();
    pv.openRelay({ host: 'fixture', id: 'relay-one', name: 'Phone' });
    const relayView = [...pv.views.values()].find((v) => v.relay && v.relay.id === 'relay-one');
    assert.deepStrictEqual([relayView.win.opts.width, relayView.win.opts.height], [338, 800], 'a relayed phone keeps the Bottom bar inside the 800 px window');
    workHeight = 912;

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
    // A window with no navigation row shows neither the toolbar nor the Bottom bar: it must not
    // lose their 68 pixels from its picture.
    const navlessHeight = (extra) => {
      const requested = [];
      const navless = new LinuxPhoneViews(Object.assign({
        server: Object.assign(new EventEmitter(), { current: { name: 'iPhone', os: 'ios' } }),
        phone: { info: { display: { w: 400, h: 800 } } },
        getSettings: () => ({ phone }),
      }, extra));
      if (extra.cableFor) navless.cableFor = extra.cableFor;
      navless._open = (o) => requested.push(o);
      navless.openScreen();
      return requested[0].height;
    };
    assert.strictEqual(navlessHeight({ bridge: Object.assign(new EventEmitter(), { serial: 'fixture', mirrorVia: 'native', sessionOpts: () => ({}), _tellPhone() {}, _sound() {} }) }), 800, 'an iPhone Native screen keeps the height it has without bars');
    assert.strictEqual(navlessHeight({ bridge: Object.assign(new EventEmitter(), { serial: 'fixture', sessionOpts: () => ({}), _tellPhone() {}, _sound() {} }), cableFor: () => ({ udid: 'usb-fixture', control: false }) }), 800, 'a USB cable without control keeps the height it has without bars');
    // A locally cabled iPhone with USB control takes the USB route, not the mesh bridge's Native one:
    // the toolbar and Bottom bar it adds must come out of the picture first (880 - 44 - 68 = 768 -> 836).
    const usbControl = new LinuxPhoneViews({
      server: Object.assign(new EventEmitter(), { current: { name: 'iPhone', os: 'ios' } }),
      phone: { info: { display: { w: 400, h: 800 } } },
      bridge: Object.assign(new EventEmitter(), { serial: 'fixture', mirrorVia: 'native', sessionOpts: () => ({}), _tellPhone() {}, _sound() {} }),
      getSettings: () => ({ phone }),
    });
    usbControl.cableFor = () => ({ udid: 'usb-fixture', control: true });
    usbControl._start = async () => {}; // no real USB helper: only the window's size matters
    usbControl.openScreen();
    const [usbView] = usbControl.views.values();
    assert.deepStrictEqual(usbView.win.getContentSize(), [384, 836], 'a USB cable with control fits both bars: 384 x 836, not 400 x 868');
    // openCable and openRelay size the picture themselves: they must take the same navigation
    // decision _open will take. On an 880 px work area with control the picture is 768, so the
    // window is 768 + 32 toolbar + 36 Bottom bar = 836, under the 44 px title bar.
    const cableSize = (control) => {
      const views = new LinuxPhoneViews({
        server: Object.assign(new EventEmitter(), { current: { name: 'iPhone', os: 'ios' } }),
        phone: { info: { display: { w: 400, h: 800 } } },
        bridge: Object.assign(new EventEmitter(), { serial: 'fixture', sessionOpts: () => ({}), _tellPhone() {}, _sound() {} }),
        getSettings: () => ({ phone }),
      });
      views.cableFor = () => ({ udid: `usb-cable-${control}`, control });
      views._start = async () => {};
      views.openCable('iPhone', 'iPhone');
      return [...views.views.values()][0].win.getContentSize();
    };
    assert.deepStrictEqual(cableSize(true), [354, 836], 'openCable with control fits both bars: 836, not 868');
    assert.deepStrictEqual(cableSize(false), [369, 800], 'openCable without control shows no bars and keeps its 800 px picture');
    const relaySize = (os) => {
      const views = new LinuxPhoneViews({
        server: Object.assign(new EventEmitter(), { current: { name: 'Phone', os } }),
        phone: { info: { display: { w: 400, h: 800 } } },
        bridge: Object.assign(new EventEmitter(), { serial: 'fixture', sessionOpts: () => ({}), _tellPhone() {}, _sound() {} }),
        getSettings: () => ({ phone }),
      });
      views.makeRelay = () => new FakeSession();
      views.openRelay({ host: 'fixture', id: `relay-${os}`, os, name: 'Phone' });
      return [...views.views.values()][0].win.getContentSize();
    };
    assert.deepStrictEqual(relaySize('android'), [354, 836], 'an Android relay that shows the bars fits them: 836');
    assert.deepStrictEqual(relaySize('ios'), [369, 800], 'an iOS relay shows no navigation, so its picture keeps 800');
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

testWindowsPhoneControlsSetting();
testWindowsMirrorUi();
testRendererMinimized('windows/phoneview-renderer.js');
testRendererMinimized('linux/phoneview-renderer.js');
testWindowControls();
console.log('phoneview minimized + bottom bar tests ok');
