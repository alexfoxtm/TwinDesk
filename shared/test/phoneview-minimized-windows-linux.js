// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Windows and Linux phone windows: the minimized flag is reported, and a minimized app holds one
// frame while a screen, a camera and a recording keep painting (as mac/test/phoneview-minimized.js).
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');

const ROOT = path.join(__dirname, '../..');

function element(tag = 'div') {
  const el = {
    tagName: tag, hidden: false, style: {}, dataset: {}, children: [], className: '', innerHTML: '', textContent: '', tabIndex: 0, value: '',
    classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
    setAttribute() {}, getAttribute: () => null, removeAttribute() {},
    addEventListener() {}, removeEventListener() {},
    append(...children) { this.children.push(...children); },
    appendChild(child) { this.children.push(child); return child; },
    replaceChildren(...children) { this.children = children; },
    insertBefore(child) { this.children.push(child); return child; },
    querySelector: () => element(),
    focus() {}, blur() {},
    click() { if (this.onclick) this.onclick(); },
  };
  el.parentNode = el.owner = el;
  return el;
}

function fixture(platform, kind = 'app') {
  const code = fs.readFileSync(path.join(ROOT, platform, 'phoneview-renderer.js'), 'utf8');
  const handlers = new Map();
  const decoders = [];
  const painted = [];
  const pushed = [];
  const sent = [];
  let recording = false;

  const ctx = { drawImage: (frame) => painted.push(frame.id), fillRect() {} };
  const canvas = Object.assign(element('canvas'), { width: 100, height: 200, getContext: () => ctx });
  const stage = Object.assign(element(), { clientWidth: 400, clientHeight: 800 });
  const body = element('body');
  const title = element('title');
  const nodes = new Map([['screen', canvas], ['stage', stage], ['status', element()], ['title', title]]);
  const byId = (key) => {
    if (!nodes.has(key)) nodes.set(key, element());
    return nodes.get(key);
  };
  const document = {
    body, activeElement: null,
    getElementById: byId,
    querySelector: (sel) => (sel === 'title' ? title : byId(sel)),
    createElement: (tag) => (tag === 'canvas' ? Object.assign(element('canvas'), { getContext: () => ctx }) : element(tag)),
    addEventListener() {},
  };

  const api = {
    on(name, fn) { if (!handlers.has(name)) handlers.set(name, []); handlers.get(name).push(fn); },
    send: (m) => sent.push(JSON.parse(JSON.stringify(m))),
    drop() {},
  };
  const railControls = [
    { k: 'shot', el: Object.assign(element('button'), { onclick() {} }) },
    { k: 'rec', el: Object.assign(element('button'), { onclick() {} }) },
  ];
  const rail = { controls: railControls, mount: () => ({ btn: element('button') }), recording: () => recording };
  const window = {
    phoneview: api,
    PlayerI18n: { text() {}, literal() {}, translate() {}, t: (k) => k, onChange() {} },
    MirrorRail: () => rail,
    CamOut: () => ({ push: (frame) => pushed.push(frame.id), onRotate() {} }),
    addEventListener() {},
  };

  class Decoder {
    constructor(callbacks) { this.callbacks = callbacks; this.state = 'unconfigured'; this.decodeQueueSize = 0; decoders.push(this); }
    configure() { this.state = 'configured'; }
    decode(chunk) { (this.chunks || (this.chunks = [])).push(chunk); }
    close() { this.state = 'closed'; }
  }

  vm.runInContext(code, vm.createContext({
    window, document,
    location: { search: '?kind=' + kind },
    URLSearchParams,
    VideoDecoder: Decoder,
    EncodedVideoChunk: class { constructor(init) { Object.assign(this, init); } },
    ResizeObserver: class { observe() {} },
    performance: { now: () => 5000 },
    console,
    devicePixelRatio: 2,
    navigator: { mediaDevices: { addEventListener() {}, enumerateDevices: async () => [] } },
    setTimeout: () => 0,
    clearTimeout() {},
  }));

  const recv = (name, value) => { for (const fn of handlers.get(name) || []) fn(value); };
  const config = () => recv('video', { config: true, data: Uint8Array.from([0, 0, 1, 0x67, 0x42, 0, 0x1f]) });
  const frame = (id, timestamp = id) => ({ id, timestamp, displayWidth: 300, displayHeight: 600, closed: 0, close() { this.closed++; } });
  return {
    recv, config, frame, decoders, painted, pushed, sent,
    output: (f) => decoders.at(-1).callbacks.output(f),
    record(on) { recording = on; },
  };
}

test('Windows and Linux report a phone window minimized', () => {
  for (const platform of ['windows', 'linux']) {
    const host = fs.readFileSync(path.join(ROOT, platform, 'phoneview.js'), 'utf8');
    assert.match(host, /const tellMinimized = \(\) => this\._send\(v, 'phoneview:opts', \{ minimized: win\.isMinimized\(\) \}\)/, `${platform} sends the minimized flag`);
    for (const event of ['minimize', 'restore', 'show']) {
      assert.ok(host.includes(`win.on('${event}', tellMinimized)`), `${platform} sends it on ${event}`);
    }
    assert.match(host, /did-finish-load[\s\S]{0,400}tellMinimized\(\)/, `${platform} reports the window state once the page has loaded`);
  }
});

test('a minimized app on Windows and Linux keeps one latest frame and paints it on restore', () => {
  for (const platform of ['windows', 'linux']) {
    const f = fixture(platform, 'app');
    f.config();
    f.output(f.frame(1));
    assert.deepEqual(f.painted, [1], platform);
    f.recv('opts', { minimized: true });
    const first = f.frame(2), latest = f.frame(3);
    f.output(first);
    f.recv('video', { key: true, pts: 123, data: Uint8Array.of(1) });
    f.output(latest);
    assert.deepEqual(f.painted, [1], `${platform} paints no new frame while minimized`);
    assert.equal(first.closed, 1, `${platform} releases the replaced frame`);
    assert.equal(latest.closed, 0, `${platform} keeps the latest frame`);
    assert.deepEqual(f.decoders.at(-1).chunks.map((chunk) => chunk.timestamp), [123], `${platform} keeps decoding while minimized`);
    f.recv('opts', { minimized: false });
    assert.deepEqual(f.painted, [1, 3], `${platform} paints the held frame on restore`);
    assert.equal(latest.closed, 1, `${platform} releases it after painting`);
  }
});

test('a minimized recording, camera or screen keeps painting on Windows and Linux', () => {
  for (const platform of ['windows', 'linux']) {
    const recording = fixture(platform, 'app');
    recording.config();
    recording.record(true);
    recording.recv('opts', { minimized: true });
    recording.output(recording.frame(5));
    assert.deepEqual(recording.painted, [5], `${platform} keeps a recording current while minimized`);

    for (const kind of ['camera', 'screen']) {
      const f = fixture(platform, kind);
      f.config();
      f.recv('opts', { minimized: true });
      f.output(f.frame(1));
      assert.deepEqual(f.painted, [1], `${platform} ${kind} keeps painting while minimized`);
      if (kind === 'camera') assert.deepEqual(f.pushed, [1], `${platform} camera still feeds the virtual camera`);
    }
  }
});
