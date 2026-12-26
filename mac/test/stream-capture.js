// TwinDesk — Copyright (C) 2026. GPL-3.0, see LICENSE.
// Run with: node --test mac/test/stream-capture.js
'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { EventEmitter } = require('events');
const Module = require('module');

const originalLoad = Module._load;
const ipcMain = new EventEmitter();
ipcMain.handle = () => {};
let captureSources = [{ id: 'screen:2:0', display_id: '2' }];
let captureLoad = null;
let useLoopback = true;
const windows = [];
const displayHandlers = [];
let webDisplayRequest;
const load = function (request, parent, isMain) {
  if (request === 'electron') return {
    BrowserWindow: class extends EventEmitter {
      constructor() {
        super();
        this.destroyed = false;
        this.sent = [];
        this.webContents = new EventEmitter();
        this.webContents.id = windows.push(this);
        this.webContents.send = (ch, msg) => { this.sent.push({ ch, msg }); };
      }
      async loadFile(file) { this.file = file; await captureLoad?.(); }
      isDestroyed() { return this.destroyed; }
      destroy() { this.destroyed = true; this.emit('closed'); }
    }, ipcMain,
    session: {
      defaultSession: { setDisplayMediaRequestHandler: (fn) => displayHandlers.push(fn) },
      fromPartition: () => ({ setDisplayMediaRequestHandler: (fn) => { webDisplayRequest = fn; } }),
    },
    webContents: { fromFrame: (frame) => frame },
    desktopCapturer: { getSources: async () => captureSources },
    systemPreferences: { getMediaAccessStatus: () => 'granted' },
  };
  if (request === './audiohub.js' || request === '../audiohub.js') return { loopback: () => useLoopback };
  return originalLoad.apply(this, arguments);
};
Module._load = load;
const { Stream } = require('../stream.js');
const { Stream: MeshStream } = require('../mesh/stream.js');
const { WebCap } = require('../../shared/web/webcap.js');

Module._load = originalLoad;

// Multi-device registers its display handler once per module, so a fresh copy gives the test
// the handler that belongs to a fresh stream.
function freshMeshStream() {
  const file = require.resolve('../mesh/stream.js');
  delete require.cache[file];
  Module._load = load;
  try {
    return require('../mesh/stream.js').Stream;
  } finally {
    Module._load = originalLoad;
  }
}

function captureFixture(Class, audio = false) {
  const server = new EventEmitter();
  server.current = { os: 'android', transport: 'ip', conn: {} };
  server.sendToClient = () => {};
  const displays = new EventEmitter();
  let target = { id: 2, label: 'TwinDesk virtual display', pixelWidth: 2160, pixelHeight: 1600, hz: 60 };
  displays.target = () => target;
  const stream = new Class(server, displays, () => ({ bitrateMbps: 12, sharing: { on: true, audio } }),
    { release() {}, loopback() {}, acquire: async () => true });
  return { stream, reshape(width, height) {
    target = { ...target, pixelWidth: width, pixelHeight: height };
    displays.emit('change');
  } };
}

const starts = (win) => win.sent.filter(({ ch }) => ch === 'start').map(({ msg }) => [msg.width, msg.height]);

test('reshaping the same display waits for the pending page and reuses the loaded window', async () => {
  for (const Class of [Stream, MeshStream]) {
    const { stream, reshape } = captureFixture(Class);
    let loaded;
    captureLoad = () => new Promise((resolve) => { loaded = resolve; });
    const initial = stream.restart('sharing on');
    const win = stream.win;
    try {
      reshape(2256, 2504);
      await new Promise(setImmediate);
      assert.deepEqual(starts(win), [], 'no start IPC before capture.html has loaded');
      loaded();
      await initial;
      await new Promise(setImmediate);
      assert.deepEqual(starts(win), [[2256, 2504]], 'the first start uses the current size');
      reshape(2504, 2256);
      await new Promise(setImmediate);
      assert.equal(stream.win, win);
      assert.equal(win.isDestroyed(), false);
      assert.deepEqual(starts(win), [[2256, 2504], [2504, 2256]]);
    } finally {
      loaded();
      captureLoad = null;
    }
  }
});

test('a killed capture and a failed reload are discarded, then sharing starts on a clean page', async () => {
  try {
    for (const Class of [Stream, MeshStream]) {
      captureLoad = null;
      const { stream } = captureFixture(Class, true);
      useLoopback = false; // The helper-audio load must reach the same retry path.
      await stream.restart('sharing on');
      const original = stream.win;
      const n = windows.length;
      let failed;
      captureLoad = () => {
        if (failed) return Promise.resolve();
        failed = stream.win;
        return Promise.reject(Object.assign(new Error('ERR_FAILED (-2)'), { code: 'ERR_FAILED' }));
      };
      original.webContents.emit('render-process-gone', {}, { reason: 'killed' });
      try {
        assert.equal(original.isDestroyed(), true);
        assert.equal(stream.retryTimer?._destroyed, false, 'the killed renderer schedules a live retry');
        // Drive each scheduled retry directly so the test also covers Direct's backoff.
        await stream.restart('retry');
        assert.equal(failed.isDestroyed(), true);
        assert.equal(stream.retryTimer?._destroyed, false, 'ERR_FAILED schedules a live retry');
        await stream.restart('retry');
        assert.equal(windows.length, n + 2);
        assert.equal(path.basename(stream.win.file), 'capture.html');
        assert.deepEqual(starts(stream.win), [[2160, 1600]]);
        assert.deepEqual(starts(failed), []);
      } finally {
        stream.stop();
        clearTimeout(stream.dropTimer);
      }
    }
  } finally {
    captureLoad = null;
    useLoopback = true;
  }
});

test('passes selected display, bounded dimensions and audio to the capture window', async () => {
  for (const Class of [Stream, MeshStream]) {
    const server = new EventEmitter();
    const socket = {};
    server.current = { os: 'android', transport: 'ip', conn: socket };
    server.sendToClient = () => {};
    server.outbound = (ctx) => ctx === server.current ? socket : null;
    const displays = new EventEmitter();
    displays.target = () => ({ id: 2, label: 'Display', pixelWidth: 5120, pixelHeight: 2880, hz: 60 });
    const settings = { bitrateMbps: 12, streamMaxHeight: 1080, sharing: { on: true, audio: true } };
    const stream = new Class(server, displays, () => settings, { release() {}, loopback() {} });
    const sent = [];
    stream._ensureWindow = async () => { stream.win = { isDestroyed: () => false, webContents: { send: (channel, msg) => sent.push({ channel, msg }) } }; };
    await stream.restart('test');
    const start = sent.find((entry) => entry.channel === 'start');
    assert.ok(start, 'capture window receives a start message');
    assert.equal(start.msg.sourceId, 'screen:2:0');
    assert.equal(start.msg.width, 1920);
    assert.equal(start.msg.height, 1080);
    assert.equal(start.msg.audio, 'loopback');
    assert.deepEqual(start.msg.detailSource, { width: 5120, height: 2880 });

    const detail = { t: 'rtc.detail', session: start.msg.session, height: 1440 };
    const from = (ws) => server.emit('t:rtc.detail', detail, Class === Stream ? server.current : { source: () => ws }, ws);
    from({});
    assert.equal(sent.length, 1, 'another socket cannot adjust this stream');
    from(socket);
    assert.deepEqual(sent.slice(1), [{ channel: 'remote', msg: detail }]);
    assert.equal(settings.streamMaxHeight, 1080, 'zoom does not change the saved baseline');
  }
});

// Keep all six capture probes. Each resolved getSources queues the next retry.
async function missingSource(t, stream, check) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const rejected = assert.rejects(stream._source(), check);
  for (let i = 0; i < 5; i++) {
    await new Promise((resolve) => setImmediate(resolve));
    t.mock.timers.tick(200);
  }
  await rejected;
}

test('refuses a capture source for a different selected display', async (t) => {
  const server = new EventEmitter();
  const displays = new EventEmitter();
  displays.target = () => ({ id: 3 });
  const stream = new Stream(server, displays, () => ({}), { release() {}, loopback() {} });
  // A selected display that is not in the capture list is refused. Headless recovery
  // reports NO_DISPLAY and waits, instead of the older "no screens" permission error.
  await missingSource(t, stream, (err) => err && err.code === 'NO_DISPLAY' && /no display to share/.test(err.message));
});

test('does not use an unnamed source for a different remaining display', async (t) => {
  const server = new EventEmitter();
  const displays = new EventEmitter();
  displays.target = () => ({ id: 3 });
  displays.list = () => [{ id: 2 }];
  const stream = new Stream(server, displays, () => ({}), { release() {}, loopback() {} });
  captureSources = [{ id: 'screen:2:0', display_id: '' }];
  try {
    await missingSource(t, stream, (err) => err && err.code === 'NO_DISPLAY');
  } finally {
    captureSources = [{ id: 'screen:2:0', display_id: '2' }];
  }
});

test('stats stay quiet until a window is watching or the stream is live, and frames still clear the retry', async () => {
  const { shouldSendStats } = require('../stats-send.js');
  assert.equal(shouldSendStats(undefined, { fps: 0, mbps: 0 }), true, 'mesh and an omitted flag still send every sample');
  assert.equal(shouldSendStats(true, { fps: 0, mbps: 0 }), true);
  assert.equal(shouldSendStats(false, { fps: 0, mbps: 0 }), false);
  assert.equal(shouldSendStats(false, { fps: 1, mbps: 0 }), true);
  assert.equal(shouldSendStats(false, { fps: 0, mbps: 0.1 }), true);
  const cap = fs.readFileSync(path.join(__dirname, '../capture.js'), 'utf8');
  const mac = fs.readFileSync(path.join(__dirname, '../stream.js'), 'utf8');
  const main = fs.readFileSync(path.join(__dirname, '../main.js'), 'utf8');
  assert.match(cap, /if \(!window\.TwinDeskStatsSend\.shouldSendStats\(me\.reportStats, \{ fps, mbps \}\)\) return;/);
  assert.match(mac, /if \(frames\) this\._captureReady\(\)/);
  assert.match(mac, /if \(!this\._statsOn\(\)\)/);
  assert.match(main, /svc\.stream\.setStatsWindow\(/);

  const server = new EventEmitter();
  server.current = { os: 'android', transport: 'ip' };
  server.sendToClient = () => {};
  const displays = new EventEmitter();
  displays.target = () => ({ id: 'd1', label: 'D', pixelWidth: 100, pixelHeight: 100, hz: 60 });
  const s = new Stream(server, displays, () => ({ sharing: { on: true, audio: false }, bitrateMbps: 8 }), { release() {}, loopback() {} });
  const sent = [];
  s._ensureWindow = async () => { s.win = { isDestroyed: () => false, webContents: { send: (ch, msg) => sent.push({ ch, msg }) } }; };
  s._source = async () => ({ id: 'screen:1:0' });
  let changes = 0;
  s.on('change', () => { changes += 1; });
  await s.restart('sharing on');
  const start = sent.find((e) => e.ch === 'start');
  assert.equal(start.msg.stats, false, 'a hidden window is not sent idle stats');
  const afterStart = changes;
  const emitStats = (fps, mbps) => ipcMain.emit('capture:stats', { sender: s.win.webContents }, { session: s.active.session, fps, mbps });
  s._retryN = 3;
  const waiting = {};
  s.retryTimer = waiting;
  emitStats(0, 0);
  assert.equal(s._retryN, 3, 'a zero sample does not clear the failure counter');
  assert.equal(s.retryTimer, waiting);
  assert.equal(changes, afterStart, 'a zero sample does not rebuild state');
  emitStats(24, 1);
  assert.equal(s._retryN, 0, 'frames clear the failure counter before the capture is live');
  assert.equal(s.retryTimer, waiting, 'frames do not cancel a retry until the capture is live');
  assert.equal(changes, afterStart, 'frames while hidden and not live do not rebuild state');
  assert.equal(s.view.fps, 24, 'the sample is kept for the next push');
  s.setStatsWindow(true);
  assert.equal(sent.some((e) => e.ch === 'stats-gate' && e.msg.on === true), true);
  emitStats(0, 0);
  assert.ok(changes > afterStart, 'a watched window receives the sample');
  const watched = changes;
  s.setStatsWindow(false);
  ipcMain.emit('capture:state', { sender: s.win.webContents }, { session: s.active.session, status: 'live' });
  emitStats(0, 0);
  assert.ok(changes > watched, 'a live stream still receives a zero sample while the window is hidden');
});

test('a crashed or dropped capture window still receives stats-gate on the next live or open window', async () => {
  const server = new EventEmitter();
  const peer = { os: 'android', transport: 'ip' };
  server.current = peer;
  server.sendToClient = () => {};
  const displays = new EventEmitter();
  displays.target = () => ({ id: '2', label: 'D', pixelWidth: 100, pixelHeight: 100, hz: 60 });
  const settings = { sharing: { on: true, audio: false }, bitrateMbps: 8 };
  const s = new Stream(server, displays, () => settings, { release() {}, loopback() {} });
  s._source = async () => ({ id: 'screen:2:0' });
  const gateOn = () => s.win.sent.filter((e) => e.ch === 'stats-gate' && e.msg.on === true).length;
  const live = () => {
    ipcMain.emit('capture:state', { sender: s.win.webContents }, { session: s.active.session, status: 'live' });
  };
  const crash = () => {
    s.win.webContents.emit('render-process-gone', {}, { reason: 'crashed' });
    assert.equal(s.win, null);
    assert.equal(s._statsGate, null, 'a crashed window forgets the stats gate');
    clearTimeout(s.retryTimer);
    s.retryTimer = null;
  };
  const boot = async (reason) => {
    await s.restart(reason);
    const start = s.win.sent.find((e) => e.ch === 'start');
    assert.equal(start.msg.stats, false, 'a hidden window that is not live starts with stats off');
    assert.equal(s._statsGate, start.msg.stats, 'start is the gate the new window was told');
  };

  await boot('sharing on');
  live();
  assert.equal(s.view.status, 'live');
  assert.equal(s._statsGate, true);
  assert.ok(gateOn() >= 1);

  crash();
  await boot('retry');
  const beforeLive = gateOn();
  live();
  assert.ok(gateOn() > beforeLive, 'live after a crash still sends stats-gate { on: true }');

  crash();
  await boot('retry');
  const beforeOpen = gateOn();
  s.setStatsWindow(true);
  assert.ok(gateOn() > beforeOpen, 'opening the window after a crash still sends stats-gate { on: true }');
  s.setStatsWindow(false);

  live();
  assert.equal(s.view.status, 'live');
  assert.equal(s._statsGate, true);
  s.active = null;
  server.current = null;
  s._drop();
  assert.equal(s.view.status, 'live', 'the drop ran while status was still live');
  assert.equal(s.win, null);
  assert.equal(s._statsGate, null, 'dropping the window forgets the stats gate');
  server.current = peer;
  await boot('again');
  const beforeDropLive = gateOn();
  live();
  assert.ok(gateOn() > beforeDropLive, 'live after a drop still sends stats-gate { on: true }');

  assert.equal(s.view.status, 'live');
  s.active = null;
  server.current = null;
  s._drop();
  assert.equal(s._statsGate, null);
  server.current = peer;
  await boot('again');
  const beforeDropOpen = gateOn();
  s.setStatsWindow(true);
  assert.ok(gateOn() > beforeDropOpen, 'opening the window after a drop still sends stats-gate { on: true }');

  clearTimeout(s.retryTimer);
  clearTimeout(s.dropTimer);
});

test('capture errors reach only the current viewer without raw error details', () => {
  for (const Class of [Stream, MeshStream]) {
    const sent = [];
    const context = Object.assign(Object.create(Class.prototype), {
      view: {}, server: { current: { deviceId: 'phone' }, sendToClient: (m) => sent.push(m) },
      getSettings: () => ({ sharing: { on: true } }), emit() {},
    });
    Class.prototype._setStatus.call(context, 'error: private system diagnostic');
    assert.deepEqual(sent, [{ t: 'stream.stop', reason: 'capture-unavailable' }]);
    Class.prototype._setStatus.call(context, 'starting');
    Class.prototype._setStatus.call(context, 'live');
    assert.equal(sent.length, 1, 'recovery is not mistaken for a capture failure');
    context.server.current = null;
    Class.prototype._setStatus.call(context, 'error: capture ended');
    assert.equal(sent.length, 1, 'no disconnected viewer receives status');
  }
});

// Answers a display request the way Electron's one-shot callback does: a second call, and a
// refusal of requested video, both throw. The handler must settle it at most once anyway.
async function request(handler, stream, source, active = true) {
  await stream._ensureWindow();
  stream.active = active ? { session: stream.session, displayId: 2, width: 2160, height: 1600 } : null;
  if (source) stream._source = source;
  let calls = 0;
  let video = false;
  const cb = (out) => {
    calls += 1;
    if (calls > 1) throw new Error('One-time callback was called more than once');
    video = !!(out && out.video);
    if (!video) throw new Error('Video was requested, but no video stream was provided');
  };
  await assert.doesNotReject(handler({ frame: stream.win.webContents, audioRequested: false }, cb));
  return { calls, video };
}

test('a display request is answered once when superseded, refused, or its source fails', async (t) => {
  const direct = captureFixture(Stream);
  const directHandler = displayHandlers.at(-1);
  const mesh = captureFixture(freshMeshStream());
  const meshHandler = displayHandlers.at(-1);
  for (const [name, { stream }, handler] of [['Direct', direct, directHandler], ['Mesh', mesh, meshHandler]]) {
    t.after(() => { stream.stop(); clearTimeout(stream.dropTimer); });
    assert.deepEqual(await request(handler, stream, async () => ({ id: 'screen:2:0' })),
      { calls: 1, video: true }, `${name}: a live request gets the picture once`);
    assert.deepEqual(await request(handler, stream, async () => { stream.active = null; return { id: 'screen:2:0' }; }),
      { calls: 1, video: false }, `${name}: a session replaced during the lookup is refused once`);
    assert.deepEqual(await request(handler, stream, null, false),
      { calls: 1, video: false }, `${name}: an early refusal answers once`);
    assert.deepEqual(await request(handler, stream, async () => { throw new Error('no source'); }),
      { calls: 1, video: false }, `${name}: a failed source is refused once`);
  }
});

test('a Web capture stopped during lookup refuses video once even when Electron throws', async (t) => {
  const capture = new WebCap({});
  t.after(() => { capture.stop(); clearTimeout(capture.idle); });
  await capture.start({ displayBinding: { target: () => ({ id: 2 }) } });
  const replies = [];
  const pending = webDisplayRequest({ audioRequested: true }, (streams) => {
    replies.push(streams);
    throw new Error('Video was requested, but no video stream was provided');
  });
  capture.stop();
  await assert.doesNotReject(pending);
  assert.deepEqual(replies, [{}]);
});

test('stats polling samples, survives a getStats failure, and drops a replaced session', async () => {
  const vm = require('node:vm');
  const { shouldSendStats } = require('../stats-send.js');
  let start;
  let tick;
  let getStats;
  const samples = [];
  const track = { stop() {} };
  const api = {
    onStart: (fn) => { start = fn; }, onStop() {}, onRemote() {}, onStatsGate() {}, onPcm() {},
    send() {}, state() {}, stats: (s) => samples.push(s), helperAudio: async () => false,
  };
  class Peer {
    addTransceiver() { return { sender: { getParameters: () => ({}), setParameters: async () => {} }, setCodecPreferences() {} }; }
    async createOffer() { return { sdp: 'v=0\r\n' }; }
    async setLocalDescription(desc) { this.localDescription = desc; }
    getSenders() { return [{ track }]; }
    async getStats() { return getStats(); }
    close() {}
  }
  const report = () => [
    { id: 'out', type: 'outbound-rtp', kind: 'video', bytesSent: 4000, framesEncoded: 25, framesPerSecond: 25, frameWidth: 720, frameHeight: 405, codecId: 'codec' },
    { id: 'codec', type: 'codec', mimeType: 'video/H264' },
  ];
  getStats = async () => report();
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../capture.js'), 'utf8'), {
    window: {
      MacShareProtocol: { T: { RTC_OFFER: 'offer', RTC_ANSWER: 'answer', RTC_ICE: 'ice', RTC_DETAIL: 'detail' } },
      capture: api,
      TwinDeskStatsSend: { shouldSendStats },
      TwinDeskScreenCodec: { order: (list) => list, RTPMAP: /a=rtpmap:(\d+) ([^/]+)\/(\d+)/ },
    },
    console: { log() {}, warn() {}, error() {} },
    navigator: { mediaDevices: { getDisplayMedia: async () => ({ getVideoTracks: () => [track], getAudioTracks: () => [], getTracks: () => [track] }) } },
    RTCPeerConnection: Peer,
    RTCRtpSender: { getCapabilities: () => ({ codecs: [] }) },
    setInterval: (fn) => { tick = fn; return 1; },
    clearInterval() {},
    performance: { now: () => 1000 },
  }, { filename: 'capture.js' });
  const begin = (session, stats) => start({ session, bitrateMbps: 3, sourceId: 'screen:2:0', width: 720, height: 405, audio: false, stats });

  await begin(7, true);
  await tick();
  assert.equal(samples.length, 1, 'an enabled stats flag polls the peer connection');
  assert.equal(samples[0].session, 7);
  assert.equal(samples[0].fps, 25);

  const unhandled = [];
  const onUnhandled = (e) => unhandled.push(e);
  process.on('unhandledRejection', onUnhandled);
  try {
    getStats = async () => { throw new Error('stats gone'); };
    await tick();
    await new Promise((resolve) => setImmediate(resolve));
  } finally {
    process.off('unhandledRejection', onUnhandled);
  }
  assert.deepEqual(unhandled, [], 'a failed getStats leaves no unhandled rejection');
  assert.equal(samples.length, 1, 'a failed getStats sends no sample');

  let release;
  getStats = () => new Promise((resolve) => { release = resolve; });
  await begin(8, true);
  const late = tick();
  await begin(9, true);
  release(report());
  await late;
  assert.equal(samples.length, 1, 'a sample from a replaced session is dropped');
});
