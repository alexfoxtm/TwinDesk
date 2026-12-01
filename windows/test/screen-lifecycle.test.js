'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { EventEmitter } = require('node:events');
const Module = require('node:module');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const P = require('../../shared/protocol');
const { T } = P;
const ipcMain = new EventEmitter();
const powerMonitor = new EventEmitter(); // unlock-screen / resume (#81)
const display = { id: 1, bounds: { x: 0, y: 0, width: 1920, height: 1080 } };
let attached = [display];
const displayEvents = Object.assign(new EventEmitter(), {
  getAllDisplays: () => attached, getPrimaryDisplay: () => display, dipToScreenRect: (_, r) => r,
});
let sources, fixtureHome, elevated, script;
class BrowserWindow extends EventEmitter {
  constructor() { super(); this.webContents = Object.assign(new EventEmitter(), { send() {} }); this.visible = false; }
  loadFile() { return Promise.resolve(); }
  destroy() { this.destroyed = true; this.emit('closed'); }
  isDestroyed() { return !!this.destroyed; }
  isVisible() { return this.visible; }
  isMinimized() { return false; }
  show() { this.visible = true; this.emit('show'); }
  focus() {}
  setTitle() {}
}
const load = Module._load;
Module._load = function (id, ...args) {
  if (id === 'electron') return { app: { getLocale: () => 'en', getPath: () => fixtureHome }, powerMonitor, ipcMain, BrowserWindow, desktopCapturer: { getSources: () => sources() }, screen: displayEvents };
  if (id === '../shared/edition.js' && args[0]?.filename === require.resolve('../helper')) return { fullKvm: () => false };
  if (id === './ps' && args[0]?.filename === require.resolve('../vdd')) {
    return { script: (...params) => script(...params), scriptElevated: (...params) => elevated(...params) };
  }
  return load.call(this, id, ...args);
};
const PcScreen = require('../pcscreen');
const MeshPcScreen = require('../mesh/pcscreen');
const Screen = require('../screen');
const Sender = require('../sender');
const Vdd = require('../vdd');
const setupMeshIpc = require('../mesh/ipc');
const { PcScreenSet } = require('../../shared/pcscreen-set');
const { fixture: ipadViewer } = require('../../shared/test/viewer-lock-revocation');
Module._load = load;
const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };
const tick = () => new Promise(r => setImmediate(r));
function fixture() {
  ipcMain.removeAllListeners();
  powerMonitor.removeAllListeners();
  displayEvents.removeAllListeners();
  attached = [display];
  const sent = [], starts = [], stops = [];
  const link = Object.assign(new EventEmitter(), { status: { state: 'connected' }, current: { transport: 'ip' }, send: m => { sent.push(m); return true; }, snapshot: () => ({ link: {} }) });
  const socket = { transport: 'ip' };
  link.outbound = () => socket;
  const sender = Object.assign(new EventEmitter(), { start: o => { starts.push(o); return starts.length; }, stop: s => stops.push(s) });
  const vdd = { state: { installed: true }, guardedInputBackend: {}, addMode() {}, setOn: async () => ({ name: 'virtual' }), setMode: async () => {}, find: async () => null, blocksMirror: () => false, view: () => ({}) };
  const settings = { pcScreen: { mbps: 20, input: true, extendSize: 'mac' }, keys: {}, windows: {}, monitor: {} };
  sources = async () => [{ id: 'screen:1', display_id: '1' }];
  const opts = { link, sender, settings, vdd, helper: { send() {} }, inputAllowed: () => true, onChange() {}, saveSettings() {}, isQuitting: () => false, clip: {} };
  return { link, sender, settings, vdd, opts, sent, starts, stops };
}
test('turning sharing off during source enumeration never starts capture', async () => {
  const f = fixture(), wait = deferred();
  sources = () => wait.promise;
  const pc = new PcScreen(f.opts);
  pc.mode = 'mirror'; pc.mac.accept = true;
  const applying = pc.apply(); await tick();
  await pc.setMode('off');
  wait.resolve([{ id: 'screen:1', display_id: '1' }]); await applying;
  assert.equal(f.starts.length, 0);
});
test('a permitted mirror starts capture and Off stops it immediately', async () => {
  const f = fixture(), pc = new PcScreen(f.opts); pc.mac.accept = true;
  await pc.setMode('mirror'); await tick();
  assert.equal(f.starts.length, 1); assert.equal(pc.sending.session, 1);
  await pc.setMode('off');
  assert.equal(pc.sending, null); assert.deepEqual(f.stops, [1]);
});
test('Extend setup failures settle and restore Off without leaving busy set', async () => {
  const f = fixture(), pc = new PcScreen(f.opts);
  f.vdd.setOn = async on => { if (on) throw new Error('driver unavailable'); return true; };
  await assert.doesNotReject(pc.setMode('extend'));
  assert.equal(pc.mode, 'off'); assert.equal(pc.busy, false); assert.match(pc.status.error, /driver unavailable/);
});
test('disconnect during source enumeration never starts capture', async () => {
  const f = fixture(), wait = deferred(); sources = () => wait.promise;
  const pc = new PcScreen(f.opts); pc.mode = 'mirror'; pc.mac.accept = true;
  const applying = pc.apply(); await tick();
  f.link.status.state = 'idle'; f.link.emit('closed');
  wait.resolve([{ id: 'screen:1', display_id: '1' }]); await applying;
  assert.equal(f.starts.length, 0);
});
test('Off cancels pending Extend setup and switches its display back off', async () => {
  const f = fixture(), wait = deferred(), calls = [];
  f.vdd.setOn = on => { calls.push(on); return on ? wait.promise : Promise.resolve(true); };
  const pc = new PcScreen(f.opts);
  const setting = pc.setMode('extend'); await tick();
  await pc.setMode('off'); assert.equal(pc.mode, 'off');
  wait.resolve({ name: 'virtual' }); await setting;
  assert.equal(calls.at(-1), false); assert.equal(pc.busy, false);
});
test('capture enumeration failures become a visible failure, without rejecting apply', async () => {
  const f = fixture(); sources = async () => { throw new Error('capture unavailable'); };
  const pc = new PcScreen(f.opts); pc.mode = 'mirror'; pc.mac.accept = true;
  await assert.doesNotReject(pc.apply());
  assert.equal(pc.status.status, 'failed'); assert.match(pc.status.error, /capture unavailable/);
});
test('sender failure remains visible after stopping capture', () => {
  const f = fixture(), pc = new PcScreen(f.opts);
  pc.sending = { session: 1 };
  f.sender.emit('state', 1, { status: 'failed', error: 'encoder stopped' });
  assert.equal(pc.sending, null); assert.equal(pc.status.status, 'failed');
});
test('a capture that ended by itself (the desktop locked) starts again a moment later (#81)', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const f = fixture(), pc = new PcScreen(f.opts); pc.mac.accept = true;
  await pc.setMode('mirror'); await tick();
  assert.equal(f.starts.length, 1);
  f.sender.emit('state', 1, { status: 'ended', error: 'The captured monitor went away' });
  assert.equal(pc.sending, null);
  t.mock.timers.tick(1999); await tick();
  assert.equal(f.starts.length, 1, 'not at once: the desktop is still locked');
  t.mock.timers.tick(1); await tick(); await tick();
  assert.equal(f.starts.length, 2, 'tried again');
  f.sender.emit('state', 2, { status: 'live' });
  assert.equal(pc.retries, 0, 'live: the next end waits 2 s again');
});
test('unlocking the screen starts the picture again at once, and not when sharing is off', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const f = fixture(), pc = new PcScreen(f.opts); pc.mac.accept = true;
  await pc.setMode('mirror'); await tick();
  f.sender.emit('state', 1, { status: 'ended' });
  powerMonitor.emit('unlock-screen'); await tick(); await tick();
  assert.equal(f.starts.length, 2, 'unlocked: again now');
  await pc.setMode('off');
  powerMonitor.emit('resume'); await tick();
  t.mock.timers.tick(30000); await tick();
  assert.equal(f.starts.length, 2, 'off: nothing starts');
});
test('partial viewer dimensions use a valid Extend fallback', () => {
  const f = fixture(), pc = new PcScreen(f.opts);
  pc.mac.width = 1920; pc.mac.height = 0;
  assert.deepEqual(pc._extendSize(), [1920, 1080]);
});
test('Off cancels a share request that is still waiting for Wi-Fi', async () => {
  const f = fixture(), wait = deferred(), pc = new PcScreen(f.opts);
  const starting = pc.setMode('mirror', () => wait.promise);
  assert.equal(pc.mode, 'off');
  await pc.setMode('off'); wait.resolve(true); await starting;
  assert.equal(pc.mode, 'off');
});
test('a failed Wi-Fi preparation does not enable sharing', async () => {
  const f = fixture(), pc = new PcScreen(f.opts);
  await pc.setMode('mirror', async () => false);
  assert.equal(pc.mode, 'off');
});
test('a delayed remote state cannot start sharing after the viewer stops watching', () => {
  const f = fixture(), screen = new Screen(f.opts);
  screen.wantStart = true;
  screen._onState({ on: false, remote: true });
  assert.equal(f.sent.some(m => m.t === P.T.SCREEN_CTL && m.share), false);
});
test('a remote state arriving before the viewer is shown starts sharing once it appears', () => {
  const f = fixture(), screen = new Screen(f.opts);
  screen.open(); screen._onState({ on: false, remote: true });
  assert.equal(f.sent.some(m => m.t === P.T.SCREEN_CTL && m.share), false);
  screen.win.show();
  assert.equal(f.sent.some(m => m.t === P.T.SCREEN_CTL && m.share), true);
});
test('Multi-device: a share another computer asked for opens no Monitor 2 here; ours or its own menu does', () => {
  const opened = (by) => {
    const f = fixture(); f.opts.selfId = 'me';
    const screen = new Screen(f.opts);
    screen._onState({ on: false, remote: true });
    screen._onState({ on: true, remote: true, ...(by === undefined ? {} : { by }) });
    return !!screen.win;
  };
  assert.equal(opened('someone-else'), false, 'it watches that one, not us (every computer opened one)');
  assert.equal(opened('me'), true, 'we asked');
  assert.equal(opened(''), true, 'its own menu');
  assert.equal(opened(undefined), true, 'an older sharer, as before');
});
test('receive input disabling releases the keys and buttons forwarded to the peer', () => {
  const f = fixture(); let allowed = true; f.opts.inputAllowed = () => allowed;
  const screen = new Screen(f.opts); screen.open(); screen.ready = true;
  screen.state.state = 'on';
  const e = { sender: screen.win.webContents };
  ipcMain.emit('rtc', e, { t: P.T.IN_KEY_DOWN, code: 'ControlLeft' });
  ipcMain.emit('rtc', e, { t: P.T.IN_DOWN, x: .2, y: .4, b: P.BUTTON.LEFT });
  allowed = false; screen.refreshInput();
  assert.ok(f.sent.some(m => m.t === P.T.IN_KEY_UP && m.code === 'ControlLeft'));
  assert.ok(f.sent.some(m => m.t === P.T.IN_UP && m.b === P.BUTTON.LEFT));
});
test('sender renderer loss fails all its sessions and clears queued starts', () => {
  const f = fixture(), sender = new Sender(f.link), states = [];
  sender.on('state', (s, st) => states.push([s, st.status]));
  const session = sender.start({ offer: { kind: 'screen' } });
  sender.win.webContents.emit('render-process-gone', {}, { reason: 'crashed' });
  assert.equal(sender.live.size, 0); assert.equal(sender.queue.length, 0);
  assert.deepEqual(states, [[session, 'failed']]);
});

test('Follow Size respects both dimensions, aspect ratio and native size in both modes', () => {
  for (const ScreenType of [PcScreen, MeshPcScreen]) {
    const context = { cfg: { maxHeight: 'extend' }, _extendSize: () => [1920, 1200] };
    for (const [width, height, expected] of [[1920, 1200, [1920, 1200]], [3840, 2400, [1920, 1200]],
      [3840, 2160, [1920, 1080]], [3840, 1080, [1920, 540]], [1080, 1920, [674, 1200]], [1280, 800, [1280, 800]]]) {
      assert.deepEqual(ScreenType.prototype._streamSize.call(context, { width, height }), expected);
    }
    context._extendSize = () => [2560, 1600];
    assert.deepEqual(ScreenType.prototype._streamSize.call(context, { width: 3840, height: 2400 }), [2560, 1600]);
  }
});

test('our capture receives native dimensions independently of the chosen stream size', async () => {
  const NativeScreen = require('../native-screen'), setting = NativeScreen.setting;
  const f = fixture(), pc = new PcScreen(f.opts), bounds = display.bounds;
  display.bounds = { x: -2560, y: 0, width: 2560, height: 1440 };
  NativeScreen.setting = () => 'auto';
  try {
    f.settings.pcScreen.maxHeight = 1080; pc.mac.accept = true;
    await pc.setMode('mirror'); await tick();
    assert.equal(f.starts[0].captureWidth, 2560); assert.equal(f.starts[0].captureHeight, 1440);
    assert.equal(f.starts[0].width, 1920); assert.equal(f.starts[0].height, 1080);
  } finally { NativeScreen.setting = setting; display.bounds = bounds; pc.shutdown(); }
});

test('Capture: Original (the default) starts the share as before, without our capture', async () => {
  const f = fixture(), pc = new PcScreen(f.opts), bounds = display.bounds;
  display.bounds = { x: -2560, y: 0, width: 2560, height: 1440 };
  try {
    f.settings.pcScreen.maxHeight = 1080; pc.mac.accept = true;
    await pc.setMode('mirror'); await tick();
    assert.equal(f.starts[0].captureRect, undefined); assert.equal(f.starts[0].captureWidth, undefined);
    assert.equal(f.starts[0].width, 1920); assert.equal(f.starts[0].height, 1080);
  } finally { display.bounds = bounds; pc.shutdown(); }
});

test('normalized pointer coordinates use native screen pixels, including a negative display origin', () => {
  const f = fixture(), pc = new PcScreen(f.opts), moved = [];
  pc.helper.send = (name, point) => { if (name === 'moveTo') moved.push(point); };
  const socket = f.link.outbound();
  pc.mode = 'mirror'; pc.mac.accept = true; pc.status.status = 'live';
  pc.sending = { socket, topology: null, displayId: display.id, rect: { x: -2560, y: 240, width: 2560, height: 1440 } };
  pc._input({ t: P.T.IN_MOVE, x: 0, y: 0 }, socket);
  pc._input({ t: P.T.IN_MOVE, x: .5, y: .5 }, socket);
  pc._input({ t: P.T.IN_MOVE, x: 1, y: 1 }, socket);
  assert.deepEqual(moved, [{ x: -2560, y: 240 }, { x: -1280, y: 960 }, { x: -1, y: 1679 }]);
});

test('the picture gets the session network: our adapter on the peer subnet, else none', () => {
  const os = require('node:os'), interfaces = os.networkInterfaces;
  os.networkInterfaces = () => ({
    'Ethernet 3': [{ family: 'IPv4', internal: false, address: '192.168.50.3', netmask: '255.255.255.0' }],
    'RDP adapter': [{ family: 'IPv4', internal: false, address: '10.6.0.1', netmask: '255.255.255.0' }],
  });
  try {
    const net = (current) => new Sender(Object.assign(new EventEmitter(), { current }))._net();
    assert.deepEqual(net({ transport: 'ip', address: '192.168.50.4' }), { address: '192.168.50.3', netmask: '255.255.255.0' });
    assert.deepEqual(net({ transport: 'ip', address: '::ffff:10.6.0.4' }), { address: '10.6.0.1', netmask: '255.255.255.0' });
    assert.equal(net({ transport: 'ip', address: '100.64.0.9' }), null); // through a router or VPN: any path
    assert.equal(net({ transport: 'ble', address: 'ble:x' }), null);
    assert.equal(net(null), null);
  } finally { os.networkInterfaces = interfaces; }
});

test('ordinary screen and app-window ICE reach the sender from the link callback', () => {
  const f = fixture(), sender = new Sender(f.link);
  const screen = sender.start({ offer: { kind: 'screen' } });
  const window = sender.start({ offer: { kind: 'window' } });
  const candidates = [];
  sender._toWin = (message) => candidates.push(message);
  for (const session of [screen, window]) f.link.emit(T.RTC2_ICE, { t: T.RTC2_ICE, session }, f.link.outbound());
  assert.deepEqual(candidates.map((m) => m.session), [screen, window]);
});

test('screen detail stays with its authenticated socket and capture session', () => {
  const f = fixture(), socket = { readyState: 1 };
  let current = socket;
  f.link.peerOs = P.OS.ANDROID;
  f.link.outbound = () => current;
  const sender = new Sender(f.link);
  const source = { width: 3840, height: 2160 };
  const session = sender.start({ offer: { kind: 'screen' }, detailSource: source });
  const delivered = [];
  sender._toWin = (m) => delivered.push(m);
  const detail = { t: 'rtc.detail', session, height: 1440 };
  f.link.emit('rtc.detail', detail, {});
  assert.equal(delivered.length, 0, 'a fallback or unrelated socket is refused');
  f.link.emit('rtc.detail', detail, socket);
  assert.deepEqual(delivered, [detail]);
  current = { readyState: 1 };
  f.link.emit('rtc.detail', detail, socket);
  assert.equal(delivered.length, 1, 'the old socket loses access after replacement');
  current = socket;
  sender.stop(session, false);
  delivered.length = 0;
  f.link.emit('rtc.detail', detail, socket);
  assert.equal(delivered.length, 0, 'a stopped session stays retired');
});

test('an added display only starts capture if live identity, socket and rectangle survive enumeration', async () => {
  const f = fixture();
  const wait = deferred();
  let slot = { slot: 2, instance: 1 }, topology = 1;
  const monitor = { ...display.bounds, identity: 'monitor-interface-1', name: 'DISPLAY1' };
  let failed = false;
  f.vdd.find = async () => { if (failed) throw Error('fixture enumeration failed'); };
  f.vdd.liveSlot = (v) => v?.instance === slot.instance ? { display, monitor, topology } : null;
  f.vdd.extras = [slot];
  f.vdd.blocksMirror = () => false;
  const pc = new MeshPcScreen(f.opts);
  pc.mode = 'mirror';
  pc.mac.accept = true;
  pc.virtualTarget = slot;
  sources = () => wait.promise;
  const applying = pc.apply();
  await tick();
  topology++;
  wait.resolve([{ id: 'screen:1', display_id: '1' }]);
  await applying;
  assert.equal(f.starts.length, 0, 'same Electron ID cannot hide a changed native observation');
  await pc.apply();
  assert.equal(f.starts.length, 1);
  failed = true;
  await pc.apply();
  assert.deepEqual(f.stops, [1], 'a helper query failure invalidates even an already live source');

  failed = false;
  await pc.setMode('off');
  await pc.setMode('last');
  assert.equal(pc.virtualTarget, slot, 'Share resumes the same saved slot');
  assert.equal(f.starts.length, 2);
  await pc.setMode('off');
  slot = { slot: 2, instance: 2 };
  f.vdd.extras = [slot];
  await pc.setMode('last');
  assert.equal(pc.mode, 'off');
  assert.equal(f.starts.length, 2, 'a replacement slot never falls back to a physical screen');
});

test('an added display needs a live capture, exact socket and negotiated input epoch', async () => {
  const f = fixture();
  const monitor = { ...display.bounds, identity: 'monitor-interface-1', name: 'DISPLAY1' };
  const slot = { slot: 2, instance: 1 };
  f.vdd.extras = [slot];
  f.vdd.liveSlot = (v) => v === slot ? { display, monitor, topology: 1 } : null;
  const injected = [];
  f.opts.helper.send = (...args) => injected.push(args);
  const pc = new MeshPcScreen(f.opts);
  pc.mode = 'mirror';
  pc.virtualTarget = slot;
  const ws = f.link.outbound();
  ws.nativeCallback = () => {};
  f.link.emit(T.SCREEN_POLICY, { accept: true, inputEpoch: true }, ws);
  assert.deepEqual(structuredClone(pc.view().mac), { accept: true, inputEpoch: true, width: 0, height: 0, told: true });
  await tick();
  const down = { t: T.IN_DOWN, x: 0.25, y: 0.25, b: 0, session: 1, inputEpoch: 1 };
  f.link.emit(T.IN_DOWN, down, ws);
  assert.deepEqual(injected, []);
  f.sender.emit('state', 1, { status: 'live' });
  f.link.emit(T.IN_DOWN, down, {});
  f.link.emit(T.IN_DOWN, { ...down, inputEpoch: undefined }, ws);
  assert.deepEqual(injected, []);
  f.link.emit(T.IN_DOWN, down, ws);
  assert.equal(injected[0][1].screenIdentity, monitor.identity);
  assert.equal(injected[1][0], 'inject');
  await pc.setMode('off');
  const off = injected.length;
  f.link.emit(T.IN_DOWN, down, ws);
  assert.equal(injected.length, off);
});

test('the iPad viewer consumes a fresh Windows policy on added-slot to physical and Extend transitions', async () => {
  const f = fixture(), viewer = ipadViewer(false);
  const slot = { slot: 1, instance: 2 };
  const extra = { id: 2, bounds: { ...display.bounds, x: 1920 } };
  const monitor = { ...extra.bounds, identity: 'virtual-1', name: 'DISPLAY2' };
  attached = [display, extra];
  sources = async () => attached.map(d => ({ id: 'screen:' + d.id, display_id: String(d.id) }));
  f.vdd.extras = [slot];
  f.vdd.liveSlot = (target, extend) => extend || target?.instance === slot.instance ? { display: extra, monitor, topology: 1 } : null;
  f.vdd.blocksMirror = d => d === extra;
  f.link.id = null;
  f.link.peerOs = P.OS.IOS;
  f.link.bind = id => { f.link.id = id; };
  const id = 'ipad';
  const hub = Object.assign(new EventEmitter(), { scoped: () => f.link, _connectedIds: () => [id],
    selectedId: id, sessions: new Map([[id, { connected: true }]]) });
  const units = new PcScreenSet({ hub, make: () => new MeshPcScreen(f.opts), model: MeshPcScreen.displayModel,
    resolveMirror: (_target, displayId) => displayId === '2' ? slot : null });
  const sent = f.link.send;
  const socket = f.link.outbound();
  f.link.send = m => {
    if (m.t === T.STREAM_INPUT || m.t === T.SCREEN_STATE) viewer.recv(m);
    if (m.t === T.RTC2_STOP) viewer.recv({ t: 'stream.stop' });
    return sent(m);
  };
  viewer.window.TD.send = text => {
    const m = JSON.parse(text);
    if (m.t.startsWith('in.')) f.link.emit(m.t, m, socket);
  };
  const commands = [];
  f.opts.helper.send = (...m) => commands.push(m);
  f.link.emit(T.SCREEN_POLICY, { accept: true, inputEpoch: true }, socket);
  let epoch = 0;
  try {
    for (const [index, choice] of [
      { mode: 'mirror', displayId: '2' }, { mode: 'mirror', displayId: '1' },
      { mode: 'mirror', displayId: '2' }, { mode: 'extend' },
    ].entries()) {
      assert.equal((await units.setTarget(id, choice)).ok, true);
      await tick();
      const session = index + 1;
      viewer.recv({ t: 'rtc.offer', session, sdp: 'fixture' });
      await tick();
      viewer.peers.at(-1).ontrack({ track: { kind: 'video' }, receiver: {} });
      f.sender.emit('state', session, { status: 'live' });
      units.sendState();
      const grant = f.sent.findLast(m => m.t === T.STREAM_INPUT);
      assert.equal(grant.session, session);
      assert.ok(grant.inputEpoch > epoch);
      epoch = grant.inputEpoch;
      commands.length = 0;
      viewer.pointer('pointerdown', 1, 500, 400);
      viewer.pointer('pointerup', 1, 500, 400);
      viewer.events.get('keydown')({ code: 'KeyA', preventDefault() {} });
      viewer.events.get('keyup')({ code: 'KeyA', preventDefault() {} });
      assert.equal(commands[0][0], 'touch');
      assert.equal(commands[0][1].screenIdentity, choice.displayId === '2' ? monitor.identity : undefined);
      assert.equal(commands.findLast(([type]) => type === 'inject')[1].ev.code, 'KeyA');
    }
  } finally { units.shutdown(); }
});

test('a newer unit intent and a retired Chromium source both stop deferred dispatch', async () => {
  const f = fixture(), wait = deferred();
  const id = 'viewer';
  f.link.id = null;
  f.link.bind = (next) => { f.link.id = next; };
  const hub = Object.assign(new EventEmitter(), { scoped: () => f.link, _connectedIds: () => [id], sessions: new Map() });
  const units = new PcScreenSet({ hub, make: () => new MeshPcScreen(f.opts), model: MeshPcScreen.displayModel });
  const pc = units.unit(id);
  units.prepareMode = (unit) => {
    assert.equal(unit, pc);
    return () => wait.promise;
  };
  const pending = units.setTarget(id, { mode: 'mirror', displayId: '1' });
  assert.equal(pc.monitorId, null);
  f.link.emit(T.SCREEN_CTL, { share: false, close: true }, f.link.outbound());
  wait.resolve(true);
  assert.equal((await pending).ok, false);
  assert.equal(pc.mode, 'off');
  assert.deepEqual(f.starts, []);
  units.prepareMode = () => async () => true;
  assert.equal((await units.setTarget(id, { mode: 'mirror', displayId: '1' })).ok, true);
  assert.equal(pc.monitorId, '1');
  assert.equal(pc.mode, 'mirror');
  units.shutdown();

  const sender = new Sender(f.link);
  const queued = new MeshPcScreen({ ...f.opts, sender });
  queued.mac.accept = true;
  await queued.setMode('mirror');
  const out = [];
  sender.win.webContents.send = (_channel, m) => out.push(m);
  sources = async () => []; // The capture source was withdrawn while the renderer loaded.
  ipcMain.emit('sender-ready', { sender: sender.win.webContents });
  await tick();
  assert.equal(out.some(m => m.t === 'start'), false);
  assert.equal(sender.live.size, 0);
  assert.equal(queued.sending, null);
});

test('the main card supplies Mirror to the requesting viewer while another monitor stays assigned', async (t) => {
  const f = fixture();
  const second = { id: 2, bounds: { ...display.bounds, x: 1920 } };
  attached = [display, second];
  sources = async () => attached.map((d) => ({ id: 'screen:' + d.id, display_id: String(d.id) }));
  f.settings.pcScreen.remote = true;
  const ids = ['requesting', 'other'];
  const hub = Object.assign(new EventEmitter(), {
    _connectedIds: () => ids, sessions: new Map(),
    scoped: (id) => {
      const socket = { transport: 'ip' };
      return Object.assign(new EventEmitter(), {
        id, outbound: () => socket, status: f.link.status, send: f.link.send, bind(next) { this.id = next; },
      });
    },
  });
  const set = new PcScreenSet({ hub, make: (link) => new MeshPcScreen({ ...f.opts, link }), model: MeshPcScreen.displayModel });
  t.after(() => set.shutdown());
  const requesting = set.unit('requesting'), other = set.unit('other');
  for (const unit of set.all) unit.link.emit(T.SCREEN_POLICY, { accept: true }, unit.link.outbound());
  await set.setTarget('other', { mode: 'mirror', displayId: '1' });
  await tick();
  const pinned = other.sending;
  assert.ok(pinned);
  assert.equal(set.setMainMirror('2'), true);
  assert.deepEqual(other._modes(), []);

  const start = { share: true, mode: 'mirror' };
  requesting.link.emit(T.SCREEN_CTL, start, other.link.outbound());
  assert.equal(requesting.mode, 'off');
  requesting.link.emit(T.SCREEN_CTL, start, requesting.link.outbound());
  await tick();
  assert.equal(requesting.sending.displayId, second.id);
  assert.deepEqual(requesting._modes(), ['extend', 'mirror']);
  other.link.emit(T.SCREEN_CTL, { share: true, mode: 'extend' }, other.link.outbound());
  await tick();
  assert.equal(other.sending, pinned);
  assert.equal(other.sending.displayId, display.id);
});

test('a first viewer Mirror waits for Windows topology and respects Stop, route changes and reassignment', async (t) => {
  const f = fixture();
  const second = { id: 2, bounds: { ...display.bounds, x: 1920 } };
  const replacement = { ...second, id: 3 };
  attached = [display, second];
  sources = async () => attached.map((d) => ({ id: 'screen:' + d.id, display_id: String(d.id) }));
  const helper = { request: async () => ({ displays: attached.map((d) => ({ ...d.bounds, adapter: 'Physical' })) }) };
  const vdd = new Vdd({ helper, onChange() {} });
  const ids = ['first', 'stopped', 'replaced', 'assigned'];
  const hub = Object.assign(new EventEmitter(), {
    _connectedIds: () => ids, sessions: new Map(),
    scoped: (id) => Object.assign(new EventEmitter(), {
      id, socket: { transport: 'ip' }, outbound() { return this.socket; }, status: f.link.status,
      send: f.link.send, bind(next) { this.id = next; },
    }),
  });
  f.settings.pcScreen.remote = true;
  const set = new PcScreenSet({
    hub, make: (link) => new MeshPcScreen({ ...f.opts, link, vdd }), model: MeshPcScreen.displayModel,
    resolveMirror: (_choice, id) => attached.some((d) => String(d.id) === id && !vdd.blocksMirror(d)) ? null : false,
  });
  t.after(() => set.shutdown());
  await vdd.find();
  assert.equal(set.setMainMirror('2'), true);
  const [first, stopped, replaced, assigned] = ids.map((id) => set.unit(id));
  vdd.onTopology = () => {
    for (const pc of set.all) pc.validateDisplay();
    if (vdd.pending) return;
    set.setTarget('assigned', { mode: 'mirror', displayId: '3' });
    set.apply();
  };
  const restartDriver = deferred();
  vdd._setOn = async () => {
    await restartDriver.promise;
    attached = [display, replacement];
    await vdd.find();
    return true;
  };
  const restarting = vdd.restart();
  for (const pc of set.all) {
    const socket = pc.link.outbound();
    pc.link.emit(T.SCREEN_POLICY, { accept: true }, socket);
    pc.link.emit(T.SCREEN_CTL, { share: true, mode: 'mirror' }, socket);
    assert.equal(pc.mode, 'off');
  }
  assert.equal(f.starts.length, 0);
  first.link.emit(T.SCREEN_CTL, { share: false }, stopped.link.outbound());
  stopped.link.emit(T.SCREEN_CTL, { share: false }, stopped.link.outbound());
  const oldSocket = replaced.link.socket;
  replaced.link.socket = { transport: 'ip' };
  replaced.link.emit('transport');
  replaced.link.socket = oldSocket; // coming back to the original transport does not revive its request
  replaced.link.emit('transport');
  restartDriver.resolve();
  await restarting;
  await tick();
  assert.equal(first.sending?.displayId, display.id, 'the vanished preferred source was revalidated');
  assert.equal(stopped.mode, 'off');
  assert.equal(replaced.mode, 'off');
  assert.equal(assigned.sending?.displayId, replacement.id);
  assert.equal(f.starts.length, 2);
});

test('a first viewer Mirror waits for a display-metrics observation with no driver mutation', async (t) => {
  const f = fixture();
  const second = { id: 2, bounds: { ...display.bounds, x: 1920 } };
  attached = [display, second];
  sources = async () => attached.map((d) => ({ id: 'screen:' + d.id, display_id: String(d.id) }));
  const held = deferred();
  const requested = deferred();
  const physical = { displays: attached.map((d) => ({ ...d.bounds, adapter: 'Physical' })) };
  let hold = false;
  const vdd = new Vdd({ onChange() {}, helper: { request() {
    if (!hold) return Promise.resolve(physical);
    requested.resolve();
    return held.promise;
  } } });
  const ids = ['first', 'stopped', 'replaced', 'revoked', 'assigned'];
  const hub = Object.assign(new EventEmitter(), {
    _connectedIds: () => ids, sessions: new Map(),
    scoped: (id) => Object.assign(new EventEmitter(), {
      id, socket: { transport: 'ip' }, outbound() { return this.socket; }, status: f.link.status,
      send: f.link.send, bind(next) { this.id = next; },
    }),
  });
  f.settings.pcScreen.remote = true;
  const set = new PcScreenSet({
    hub, make: (link) => new MeshPcScreen({ ...f.opts, link, vdd }), model: MeshPcScreen.displayModel,
    resolveMirror: (_choice, id) => attached.some((d) => String(d.id) === id && !vdd.blocksMirror(d)) ? null : false,
  });
  t.after(() => set.shutdown());
  const [first, stopped, replaced, revoked, assigned] = ids.map((id) => set.unit(id));
  await vdd.find();
  vdd.onTopology = () => {
    for (const pc of set.all) pc.validateDisplay();
    if (!vdd.pending) set.apply();
  };
  hold = true;
  displayEvents.emit('display-metrics-changed');
  await requested.promise;
  assert.equal(vdd.pending, 0);
  assert.equal(vdd.observed, false);

  const open = (pc) => {
    const socket = pc.link.outbound();
    pc.link.emit(T.SCREEN_POLICY, { accept: true }, socket);
    pc.link.emit(T.SCREEN_CTL, { share: true, mode: 'mirror' }, socket);
    assert.equal(pc.mode, 'off');
  };
  open(revoked);
  f.settings.pcScreen.remote = false;
  set.applyInput();
  f.settings.pcScreen.remote = true;
  for (const pc of [first, stopped, replaced, assigned]) open(pc);
  stopped.link.emit(T.SCREEN_CTL, { share: false }, stopped.link.outbound());
  const oldSocket = replaced.link.socket;
  replaced.link.socket = { transport: 'ip' };
  replaced.link.emit('transport');
  replaced.link.socket = oldSocket;
  replaced.link.emit('transport');
  const reapply = vdd.onTopology;
  vdd.onTopology = () => {
    vdd.onTopology = reapply;
    set.setTarget('assigned', { mode: 'mirror', displayId: '2' });
    reapply();
  };
  hold = false;
  held.resolve(physical);
  await tick();
  assert.equal(first.sending?.displayId, display.id);
  for (const pc of [stopped, replaced, revoked]) assert.equal(pc.mode, 'off');
  assert.equal(assigned.sending?.displayId, second.id);
  assert.equal(f.starts.length, 2);
});

test('resizing a Windows slot requires the verified live instance before another driver change', async (t) => {
  const f = fixture();
  const initial = { slot: 1, width: 1920, height: 1080 };
  f.settings.pcScreen.virtuals = [initial];
  const mon = { ...display.bounds, x: 1920 };
  attached = [display, { id: 2, bounds: mon }];
  const vdd = new Vdd({ onChange() {} });
  const slot = { ...initial, instance: 4 };
  Object.assign(vdd, { extras: [slot], extraMons: [mon], applied: { extras: [slot] },
    observed: true, observedMonitors: [mon], helperGuardedSlots: true, pending: 1 });
  const events = [];
  vdd.setExtras = async ([slot]) => {
    events.push('driver');
    vdd.extras = [{ ...slot, instance: 5 }];
    vdd.applied = { extras: vdd.extras };
  };
  const handlers = new Map();
  ipcMain.handle = (name, fn) => handlers.set(name, fn);
  t.after(() => delete ipcMain.handle);
  setupMeshIpc({ pcScreen: { removeVirtual: (slot) => events.push(['retire', slot]) }, vdd, settings: f.settings,
    save: () => events.push('save'), push() {} });
  const resize = handlers.get('resizeVirtual');
  assert.equal(vdd.view().addedSlots, true, 'capability is available during reconciliation');
  await resize({}, { slot: 1, instance: 4, width: 2560, height: 1440 });
  assert.deepEqual(events, [], 'no retirement, settings write or restart with an unverified slot');
  assert.deepEqual(f.settings.pcScreen.virtuals, [initial]);
  vdd.pending = 0;
  vdd.extras = [{ ...slot, instance: 5 }];
  assert.ok(vdd.liveSlot(slot), 'the old binding can outlive the desired instance');
  await resize({}, { slot: 1, instance: 4, width: 2560, height: 1440 });
  assert.deepEqual(events, [], 'the still-live but superseded instance cannot resize');
  vdd.extras = [slot];
  await resize({}, { slot: 1, instance: 4, width: 2560, height: 1440 });
  await resize({}, { slot: 1, instance: 4, width: 1280, height: 720 });
  assert.deepEqual(events, [['retire', 1], 'save', 'driver']);
  assert.deepEqual(f.settings.pcScreen.virtuals, [{ slot: 1, width: 2560, height: 1440 }]);
});

test('the physical picker saves a default without rebinding a second live mirror', async (t) => {
  const f = fixture();
  const second = { id: 2, bounds: { ...display.bounds, x: 1920 } };
  attached = [display, second];
  sources = async () => attached.map(d => ({ id: 'screen:' + d.id, display_id: String(d.id) }));
  const make = link => {
    const socket = f.link.outbound();
    Object.assign(link, { outbound: () => socket, status: f.link.status, current: f.link.current, send: f.link.send, bind(id) { this.id = id; } });
    return new MeshPcScreen({ ...f.opts, link });
  };
  const ids = ['first', 'second'];
  const hub = Object.assign(new EventEmitter(), { _connectedIds: () => ids, scoped: id => Object.assign(new EventEmitter(), { id }), sessions: new Map() });
  const set = new PcScreenSet({ hub, make, model: MeshPcScreen.displayModel });
  t.after(() => set.shutdown());
  for (const unit of set.all) { unit.mac.accept = true; await unit.setMode('mirror'); await unit.apply(); }
  const other = set.unit('second');
  const start = other.sending.session;
  const handlers = new Map();
  ipcMain.handle = (name, fn) => handlers.set(name, fn);
  t.after(() => delete ipcMain.handle);
  let saved;
  setupMeshIpc({ hub, pcScreen: set, settings: f.settings, save() { saved = structuredClone(f.settings); } });
  await handlers.get('setPcScreenMonitor')({}, 'first', '2');
  await other.apply();
  assert.equal(saved.pcScreen.monitor, '2');
  assert.equal(other.sending.session, start);
  assert.equal(other.sending.displayId, display.id);
  await other.setMode('off');
  await other.setMode('mirror');
  assert.equal(other.sending.displayId, second.id, 'the same unit reads the new default after Off');
  const first = set.unit('first');
  f.settings.pcScreen.monitor = '1';
  await first.setMode('off');
  await first.setMode('mirror');
  assert.equal(first.sending.displayId, second.id, 'an explicit assignment survives Off');
  const restarted = new MeshPcScreen({ ...f.opts, settings: saved });
  restarted.mac.accept = true;
  await restarted.setMode('mirror');
  assert.equal(restarted.sending.displayId, second.id);
});

test('a native start failure only dispatches Chromium for a current source', async (t) => {
  const f = fixture(), native = require('../native-screen');
  const started = deferred(), finish = deferred();
  t.mock.method(native, 'available', () => true);
  t.mock.method(native.prototype, 'start', async () => { started.resolve(); await finish.promise; throw new Error('native startup failed'); });
  t.mock.method(native.prototype, 'stop', () => {});
  const sender = new Sender(f.link);
  let current = true;
  const session = sender.start({ sourceId: 'screen:1', captureRect: display.bounds }, async () => current);
  const wc = sender.win.webContents;
  const replies = [];
  wc.send = (channel, msg) => { if (channel === 'sender-native-ready') replies.push(msg); };
  ipcMain.emit('sender-native-start', { sender: wc }, session);
  await started.promise;
  current = false;
  finish.resolve();
  await tick();
  assert.deepEqual(replies, [{ session, available: false, fallback: false }]);
  assert.equal(sender.live.has(session), false);
});

test('native video-only waits for a final binding check even when startup succeeds', async (t) => {
  const f = fixture(), native = require('../native-screen');
  t.mock.method(native, 'available', () => true);
  const started = deferred(), finish = deferred();
  t.mock.method(native.prototype, 'start', async () => { started.resolve(); await finish.promise; return { width: 1920, height: 1080 }; });
  const stopped = t.mock.method(native.prototype, 'stop', () => {});
  const sender = new Sender(f.link);
  let current = true;
  const session = sender.start({ sourceId: 'screen:1', captureRect: display.bounds, audio: false }, async () => current);
  const wc = sender.win.webContents;
  const replies = [];
  wc.send = (channel, msg) => { if (channel === 'sender-native-ready') replies.push(msg); };
  ipcMain.emit('sender-native-start', { sender: wc }, session);
  await started.promise;
  current = false;
  finish.resolve();
  await tick();
  assert.deepEqual(replies, [{ session, available: false, fallback: false }]);
  assert.equal(stopped.mock.callCount(), 1);
  assert.equal(sender.live.has(session), false);
});

test('saved Windows slots reconcile once the driver exists, and quit clears hardware last', async () => {
  const vdd = new Vdd({ onChange() {} });
  const calls = [];
  const desired = [{ slot: 1, width: 1920, height: 1080 }];
  vdd.helperGuardedSlots = true;
  vdd._setOn = async (on, extras) => {
    calls.push([on, extras.map(v => v.slot)]);
    vdd.state.on = on || extras.length > 0;
    return true;
  };
  await vdd.setExtras(desired);
  assert.deepEqual(calls, []);
  vdd.state.installed = true;
  await vdd.setExtras(desired);
  await vdd.setExtras(desired);
  assert.deepEqual(calls, [[false, [1]]]);
  await vdd.setOn(true);
  await vdd.shutdown();
  await vdd.setExtras(desired);
  assert.deepEqual(calls, [[false, [1]], [true, [1]], [false, []]]);
});

test('two screens arbitrate held input on one helper and ordinary mirrors reject retired tags', async () => {
  const a = fixture(), b = fixture();
  b.opts.helper = a.opts.helper;
  const commands = [];
  a.opts.helper.send = (command) => commands.push(command);
  const first = new MeshPcScreen(a.opts), second = new MeshPcScreen(b.opts);
  for (const [pc, f] of [[first, a], [second, b]]) {
    pc.mac.accept = true;
    await pc.setMode('mirror');
    f.sender.emit('state', 1, { status: 'live' });
  }
  const down = { t: T.IN_DOWN, x: 0.25, y: 0.25, b: 0 };
  a.link.emit(T.IN_DOWN, down, a.link.outbound());
  b.link.emit(T.IN_DOWN, down, b.link.outbound());
  await second.setMode('off');
  assert.deepEqual(commands, ['moveTo', 'inject']);
  a.link.emit(T.IN_UP, { ...down, t: T.IN_UP }, a.link.outbound());
  assert.deepEqual(commands, ['moveTo', 'inject', 'moveTo', 'inject']);
  await first.setMode('off');
  await first.setMode('mirror');
  a.sender.emit('state', 2, { status: 'live' });
  const count = commands.length;
  a.link.emit(T.IN_DOWN, { ...down, session: 1, inputEpoch: 1 }, a.link.outbound());
  assert.equal(commands.length, count);
  a.link.emit(T.IN_DOWN, down, a.link.outbound());
  assert.deepEqual(commands.slice(count), ['moveTo', 'inject']);
});

test('Extend and existing slots keep their connectors and unknown observations block sharing', async () => {
  const f = fixture();
  const phys = { ...display.bounds, adapter: 'Physical display' };
  const monitor = (n) => ({ ...display.bounds, name: 'DISPLAY' + n, identity: 'intf-' + n,
    adapter: 'Virtual Display Driver', x: n * 1920 });
  const virtuals = [monitor(1), monitor(2), monitor(3)];
  let count = 0, active = 0, queryError = false, observed = virtuals;
  const vdd = new Vdd({ onChange() {}, helper: {
    request: async () => {
      if (queryError) throw new Error('Could not observe displays');
      return { displays: [phys, ...observed.slice(0, active)], guardedDisplaySlots: true };
    },
  } });
  vdd.state.installed = true;
  vdd._writeCount = (next) => { const changed = count !== next; count = next; return changed; };
  vdd._task = async (on) => {
    active = on ? count : 0;
    attached = [display, ...virtuals.slice(0, active).map((bounds, i) => ({ id: i + 2, bounds }))];
    return true;
  };
  const slot = (n) => ({ slot: n, width: 1920, height: 1080 });
  attached = [display, { id: 2, bounds: virtuals[0] }];
  await vdd.find();
  assert.equal(vdd.blocksMirror(attached[1]), true, 'an Electron-only monitor is not classified as physical');

  await vdd.setOn(true);
  await vdd.setExtras([{ ...slot(1), width: 1600 }]);
  const first = vdd.extrasView()[0];
  assert.equal(first.width, 1920, 'the refused mode reports the observed width');
  await vdd.setExtras([{ ...slot(1), width: 1600 }, slot(2)]);
  assert.equal(vdd.liveSlot(null, true).monitor.identity, virtuals[0].identity);
  assert.equal(vdd.liveSlot(first).monitor.identity, virtuals[1].identity);
  assert.equal(vdd.blocksMirror(display), false);
  assert.equal(vdd.blocksMirror(attached[1]), true);
  // The target switched connector without any Electron display event. An observation by another
  // unit must retire the existing capture at once, even with its original display ID and bounds.
  attached = attached.map((d, i) => i === 1 ? { ...d, bounds: { ...d.bounds, x: d.bounds.x + 1 } } : d);
  sources = async () => attached.map(d => ({ id: 'screen:' + d.id, display_id: String(d.id) }));
  const pc = new MeshPcScreen({ ...f.opts, vdd });
  vdd.onTopology = () => pc.validateDisplay();
  pc.mode = 'extend';
  pc.mac.accept = true;
  await pc.apply();
  assert.ok(pc.sending, 'a unique mixed-DPI Extend mapping can capture');
  assert.equal(pc.sending.rect.x, virtuals[0].x);
  observed = [{ ...virtuals[0], identity: 'replacement' }, ...virtuals.slice(1)];
  await vdd.find();
  assert.equal(pc.sending, null);
  assert.deepEqual(f.stops, [1]);
  assert.equal(pc.mode, 'off');
  await vdd.queue;

  queryError = true;
  await assert.rejects(vdd.find(), /Could not observe/);
  assert.equal(vdd.liveSlot(first), null);
  assert.equal(vdd.blocksMirror(display), true);
  queryError = false;
  await vdd.find();
  assert.equal(vdd.blocksMirror(display), false);
  const task = vdd._task;
  vdd._task = async () => false;
  assert.equal(await vdd.shutdown(), false);
  assert.equal(vdd.closing, false);
  vdd._task = task;
  assert.equal(await vdd.shutdown(), true);
});

test('a packaged helper can start the sole Extend and must re-observe after restart', async () => {
  const f = fixture();
  const phys = { ...display.bounds, adapter: 'Physical display' };
  const mon = { ...display.bounds, x: 1920, name: 'DISPLAY2', adapter: 'Virtual Display Driver' };
  const extra = { id: 2, bounds: mon };
  let active = false, readyObservation;
  const commands = [];
  const helper = Object.assign(new EventEmitter(), {
    request: async () => {
      if (readyObservation) await readyObservation.promise;
      return { displays: active ? [phys, mon] : [phys] };
    },
    send: (...args) => commands.push(args),
  });
  const vdd = new Vdd({ helper, onChange() {} });
  vdd.state.installed = true;
  vdd.helperOnline = true;
  vdd.startupCheck = null;
  vdd.addMode = () => false;
  vdd._writeCount = () => false;
  vdd._task = async (on) => { active = on; attached = on ? [display, extra] : [display]; return true; };
  sources = async () => attached.map(d => ({ id: 'screen:' + d.id, display_id: String(d.id) }));
  const pc = new MeshPcScreen({ ...f.opts, vdd, helper });
  vdd.onTopology = () => { pc.validateDisplay(); if (!vdd.pending) pc.apply(); };
  const ws = f.link.outbound();
  f.link.emit(T.SCREEN_POLICY, { accept: true, inputEpoch: true }, ws);
  await vdd.find();
  assert.equal(vdd.view().addedSlots, false);
  await vdd.setExtras([{ slot: 1, width: 1920, height: 1080 }]);
  assert.deepEqual(vdd.extrasView(), []);
  await pc.setMode('extend');
  await pc.apply();
  await tick();
  assert.equal(vdd.liveSlot(null, true).monitor, mon);
  const first = pc.sending.session;
  f.sender.emit('state', first, { status: 'live' });
  const grant = pc.inputGrant;
  assert.ok(grant);
  helper.emit('desktop-exit', 0);
  assert.equal(pc.sending, null);
  assert.equal(pc.inputGrant, null);
  assert.equal(vdd.liveSlot(null, true), null);

  readyObservation = deferred();
  helper.emit('desktop-ready');
  f.link.emit(T.IN_DOWN, { x: 0.25, y: 0.25, b: 0, session: first, inputEpoch: grant.epoch }, ws);
  assert.deepEqual(commands, []);
  await tick();
  assert.equal(f.starts.length, 1, 'readiness alone cannot restart a capture');
  readyObservation.resolve();
  await vdd.find();
  await tick();
  assert.equal(f.starts.length, 2);
  f.sender.emit('state', pc.sending.session, { status: 'live' });
  assert.ok(pc.inputGrant.epoch > grant.epoch);
  await pc.setMode('off');
  await vdd.queue;
});

test('Full KVM follows desktop readiness, restores saved slots and keeps service-backed slots view-only', async (t) => {
  const f = fixture();
  const { KVM } = require('../../shared/fullkvm/svc-link');
  const WindowsHelper = require('../helper');
  const desktop = [], service = [];
  const status = deferred();
  script = () => status.promise;
  const phys = { ...display.bounds, adapter: 'Physical display' };
  const mon = { ...display.bounds, x: 1920, name: 'DISPLAY2', identity: 'connector', adapter: 'Virtual Display Driver' };
  const extra = { id: 2, bounds: mon };
  const saved = [{ slot: 1, width: mon.width, height: mon.height }];
  let active = false;
  class Service extends EventEmitter {
    connected = false;
    start() {}
    send(cmd, args) { service.push([cmd, args]); return true; }
  }
  Module._load = function (id, parent, ...args) {
    if (parent?.filename === require.resolve('../../shared/fullkvm/route')) {
      if (id === './svc-link.js') return { SvcLink: Service, KVM };
      if (id === '../edition.js') return { fullKvm: () => true };
    }
    return load.call(this, id, parent, ...args);
  };
  let helper;
  try {
    const FullKvmHelper = require('../../shared/fullkvm/route')(WindowsHelper);
    helper = new FullKvmHelper();
  } finally {
    Module._load = load;
  }

  const announceDesktop = () => {
    helper.proc = { stdin: { write(line) {
      const m = JSON.parse(line);
      if (m.cmd === 'displays') queueMicrotask(() => helper._data(JSON.stringify({ id: m.id, ok: true,
        displays: active ? [phys, mon] : [phys], guardedDisplaySlots: true }) + '\n'));
      else desktop.push(m);
    } } };
    helper._data('{"event":"ready"}\n');
  };
  const vdd = new Vdd({ helper, savedExtras: () => saved, onChange() {} });
  vdd.addMode = vdd._writeCount = () => false;
  const commands = [];
  vdd._task = async (on) => {
    commands.push(on ? 'On' : 'Off');
    active = on;
    attached = on ? [display, extra] : [display];
    return true;
  };
  sources = async () => attached.map(d => ({ id: 'screen:' + d.id, display_id: String(d.id) }));
  const pc = new MeshPcScreen({ ...f.opts, vdd, helper });
  t.after(() => pc.shutdown());
  helper.on('ready', () => pc.applyInput());
  helper.svc.connected = true;
  helper.svc.emit('ready');
  assert.equal(vdd.startupCheck, undefined, 'service readiness does not run the display startup check');
  announceDesktop();
  helper.proc = null;
  helper.emit('desktop-exit', 1);
  status.resolve(JSON.stringify({ device: true, tasks: true, status: 'Off' }));
  await vdd.startupCheck;
  assert.deepEqual(vdd.extras, [], 'the interrupted startup has no known capability');

  announceDesktop();
  await vdd.find();
  await vdd.queue;
  assert.deepEqual(commands, ['On'], 'the first successful observation restores saved slots once');
  assert.deepEqual(vdd.extrasView().map(v => [v.slot, v.displayId]), [[1, '2']]);
  const ws = f.link.outbound();
  const slot = vdd.extrasView()[0];
  pc.virtualTarget = { slot: slot.slot, instance: slot.instance };
  f.link.emit(T.SCREEN_POLICY, { accept: true, inputEpoch: true }, ws);
  await pc.setMode('mirror');
  await tick();
  const session = pc.sending.session;
  f.sender.emit('state', session, { status: 'live' });
  assert.equal(pc.inputGrant, null);
  assert.equal(pc.sending.session, session, 'video stays live on the service route');

  helper.svc.connected = false;
  helper.svc.emit('exit');
  const grant = pc.inputGrant;
  assert.ok(grant);
  const down = { t: T.IN_DOWN, x: 0.25, y: 0.25, b: 0, session, inputEpoch: grant.epoch };
  f.link.emit(T.IN_DOWN, down, ws);
  assert.equal(desktop.findLast(m => m.cmd === 'inject').screenIdentity, mon.identity);
  helper.svc.connected = true;
  helper.svc.emit('ready');
  assert.equal(pc.inputGrant, null);
  await pc.setMode('off');
  pc.virtualTarget = null;
  await pc.setMode('mirror');
  await tick();
  f.sender.emit('state', pc.sending.session, { status: 'live' });
  const mirror = pc.inputGrant;
  assert.ok(mirror);
  f.link.emit(T.IN_DOWN, { ...down, session: pc.sending.session, inputEpoch: mirror.epoch }, ws);
  assert.ok(service.some(([cmd, args]) => cmd === 'inject' && !args.screenIdentity), 'ordinary input still uses Full KVM');
});

test('resizing the driver retires an absent Extend connector and leaves a working retry', async () => {
  const f = fixture();
  const phys = { ...display.bounds, adapter: 'Physical display' };
  const mons = [1, 2].map((n) => ({ ...display.bounds, x: n * 1920, name: 'DISPLAY' + (n + 1),
    identity: 'intf-' + n, adapter: 'Virtual Display Driver' }));
  let count = 0, active = [];
  const helper = { request: async () => ({ displays: [phys, ...active], guardedDisplaySlots: true }), send() {} };
  const vdd = new Vdd({ helper, onChange() {} });
  vdd.state.installed = true;
  vdd.addMode = () => false;
  vdd._writeCount = (next) => { const changed = count !== next; count = next; return changed; };
  vdd._task = async (on) => {
    active = on ? mons.slice(0, count) : [];
    attached = [display, ...active.map((bounds, i) => ({ id: i + 2, bounds }))];
    return true;
  };
  const pc = new MeshPcScreen({ ...f.opts, vdd, helper });
  vdd.onTopology = () => pc.validateDisplay();
  await vdd.find();
  await vdd.setExtras([{ slot: 1, width: 1920, height: 1080 }]);
  await pc.setMode('extend');
  assert.equal(vdd.liveSlot(null, true).monitor, mons[1]);
  assert.equal(await vdd.setExtras([]), false);
  assert.equal(pc.mode, 'off');
  assert.match(pc.status.error, /didn’t appear/);
  await vdd.queue;
  await pc.setMode('extend');
  assert.equal(pc.mode, 'extend');
  assert.equal(vdd.liveSlot(null, true).monitor, mons[0]);
  assert.equal(vdd.state.message, '');
  await pc.setMode('off');
  await vdd.queue;
});

test('declining driver removal reconciles the latest Off and saved slots', async () => {
  fixtureHome = fs.mkdtempSync(path.join(os.tmpdir(), 'td-vdd-test-'));
  try {
    const prompting = deferred(), answer = deferred();
    elevated = async () => {
      prompting.resolve();
      await answer.promise;
      throw new Error('cancelled');
    };
    const vdd = new Vdd({ onChange() {} });
    const operations = [];
    vdd._setOn = async (on, extras) => {
      operations.push([on, extras.map((v) => v.slot)]);
      vdd.state.on = on || extras.length > 0;
      return on ? { name: 'virtual' } : true;
    };
    vdd.check = async () => vdd.reconcile();
    vdd.helperGuardedSlots = true;
    vdd.state.installed = true;
    await vdd.setOn(true);
    const removing = vdd.remove();
    await prompting.promise;
    const off = vdd.setOn(false);
    await vdd.setExtras([{ slot: 2, width: 1920, height: 1080 }]);
    answer.resolve();
    await removing;
    assert.equal(await off, true);
    assert.deepEqual(operations, [[true, []], [false, []], [false, [2]]]);
  } finally {
    fs.rmdirSync(fixtureHome);
  }
});


test('verified removal retires Extend and ownership before an external driver can reappear', async () => {
  const f = fixture();
  const phys = { ...display.bounds, adapter: 'Physical display' };
  const external = { ...display.bounds, x: 1920, adapter: 'Virtual Display Driver', name: 'External', identity: 'external-connector' };
  let active = true;
  const commands = [];
  fixtureHome = fs.mkdtempSync(path.join(os.tmpdir(), 'td-vdd-removed-'));
  try {
    elevated = async (_script, { Log }) => fs.writeFileSync(Log, 'ok');
    const vdd = new Vdd({ onChange() {}, helper: { request: async () => ({ displays: active ? [phys, external] : [phys] }) } });
    vdd.check = async () => vdd.find();
    vdd.state.installed = true;
    vdd.state.on = true;
    vdd._task = async (on) => { commands.push(on); active = on; return true; };
    const pc = new PcScreen({ ...f.opts, vdd });
    pc.mode = 'extend';
    vdd.onTopology = () => pc.validateDisplay();
    await vdd.remove();
    await vdd.queue;
    assert.equal(pc.mode, 'off');
    assert.match(pc.status.error, /driver not installed/);
    assert.equal(vdd.state.installed, false);
    assert.equal(vdd.managed, false);
    active = true;
    await vdd.find();
    assert.equal(await vdd.shutdown(), true);
    assert.deepEqual(commands, [false], 'quit leaves the externally reactivated driver alone');
  } finally { fs.rmSync(fixtureHome, { recursive: true, force: true }); }
});
