// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// mac/pcview-renderer.js: a button pressed on the other computer's picture and let go over the
// viewer's toolbar is released there. A click that is the toolbar's own never reaches it.
// The renderer runs in a vm context with a small DOM whose events bubble.
// Run: node mac/test/pcview-toolbar-release.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const P = require('../../shared/protocol.js');

class Node {
  constructor(parent = null) {
    Object.assign(this, { parent, listeners: {}, style: {}, dataset: {} });
    const names = new Set();
    this.classList = {
      add: (n) => names.add(n), remove: (n) => names.delete(n), contains: (n) => names.has(n),
      toggle: (n, on = !names.has(n)) => { if (on) names.add(n); else names.delete(n); },
    };
  }
  addEventListener(type, fn) { (this.listeners[type] || (this.listeners[type] = [])).push(fn); }
  setAttribute() {}
  matches() { return false; }
  contains(n) { for (; n; n = n.parent) if (n === this) return true; return false; }
  fire(type, init) {
    let stopped = false;
    const e = { target: this, preventDefault() {}, stopPropagation() { stopped = true; }, ...init };
    for (let n = this; n && !stopped; n = n.parent) for (const fn of n.listeners[type] || []) fn(e);
  }
}

const window = new Node();
const body = new Node(window);
const bar = new Node(body);
const video = Object.assign(new Node(body), {
  videoWidth: 1600, videoHeight: 900, getBoundingClientRect: () => ({ left: 0, top: 0, width: 1600, height: 900 }), play: async () => {},
});
const button = new Node(bar);
const ids = { video, bar, overlay: new Node(body) };
const document = {
  body, querySelector: () => new Node(), getElementById: (id) => ids[id] || (ids[id] = new Node(bar)),
};
const sent = [];
let push = null;
Object.assign(window, {
  MacShareProtocol: P,
  PlayerI18n: { translate() {}, text() {}, literal() {} },
  TDViewerPen: { recent: () => false, attach() {} },
  pcview: { on: (fn) => { push = fn; }, send: (m) => sent.push(m), state() {}, ctl() {}, ready() {} },
});
let now = 0, timeout, scheduled = 0, generating = false, finishIce;
const intervals = new Set();
window.FrameGen = class {
  start() { generating = true; }
  stop() { generating = false; }
};
class RTCPeerConnection {
  async setRemoteDescription() {}
  getTransceivers() { return []; }
  async createAnswer() { return { sdp: 'answer' }; }
  async setLocalDescription(m) { this.localDescription = m; }
  addIceCandidate() { return new Promise((resolve) => { finishIce = resolve; }); }
  close() {}
}
vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'pcview-renderer.js'), 'utf8'), {
  window, document, location: { search: '' }, URLSearchParams, RTCPeerConnection, MediaStream: class {},
  HTMLVideoElement: class { requestVideoFrameCallback() {} }, performance: { now: () => now },
  setTimeout(fn, ms) { timeout = { fn, ms }; scheduled++; return timeout; }, clearTimeout() {},
  setInterval(fn) { intervals.add(fn); return fn; }, clearInterval(fn) { intervals.delete(fn); }, console,
});
push({ t: 'offer', session: 1, input: true, sdp: 'x', volume: 1 });

const buttons = () => sent.splice(0).filter((m) => m.t === P.T.IN_DOWN || m.t === P.T.IN_UP).map((m) => [m.t, m.b]);
const LEFT = P.BUTTON.LEFT;
const picture = { button: 0, clientX: 800, clientY: 450 };
const toolbar = { button: 0, clientX: 800, clientY: 10 };

// A drag from the picture that ends on the toolbar: one press, one release.
video.fire('mousedown', picture);
button.fire('mouseup', toolbar);
assert.deepStrictEqual(buttons(), [[P.T.IN_DOWN, LEFT], [P.T.IN_UP, LEFT]]);

// The toolbar's own click, and its wheel, stay here.
button.fire('mousedown', toolbar);
button.fire('mouseup', toolbar);
button.fire('wheel', { ...toolbar, deltaMode: 0, deltaX: 0, deltaY: 10 });
assert.deepStrictEqual(sent.splice(0), []);

// Another button's release on the toolbar is not the held one's.
video.fire('mousedown', picture);
button.fire('mouseup', { ...toolbar, button: 2 });
assert.deepStrictEqual(buttons(), [[P.T.IN_DOWN, LEFT]]);
button.fire('mouseup', toolbar);
assert.deepStrictEqual(buttons(), [[P.T.IN_UP, LEFT]]);

// Raw mouse events on a toolbar button extend its deadline without going to the PC.
for (now = 0; now < 1000; now++) button.fire('mousemove', toolbar);
assert.equal(scheduled, 1);
assert.equal(sent.length, 0);
now = 2000;
timeout.fn();
assert.equal(timeout.ms, 999);
assert.ok(bar.classList.contains('show'));
now = 2999;
timeout.fn();
assert.ok(!bar.classList.contains('show'));

require('node:test').test('only a live screen polls stats and Stop retires frame generation even during ICE', async () => {
  const flush = () => new Promise((resolve) => setImmediate(resolve));
  await flush();
  assert.equal(intervals.size, 0, 'app window has no stats consumer');
  const offer = { t: 'offer', session: 2, input: true, sdp: 'x', volume: 1, framegen: true, stats: true };
  push(offer);
  await flush();
  assert.equal(intervals.size, 1);
  assert.ok(generating);
  video.fire('mousedown', picture);
  push({ t: 'stop' });
  push({ t: 'pacing', framegen: true });
  assert.deepStrictEqual(buttons(), [[P.T.IN_DOWN, LEFT], [P.T.IN_UP, LEFT]]);
  assert.equal(intervals.size, 0);
  assert.ok(!generating);
  push({ ...offer, session: 3 });
  push({ t: P.T.RTC2_ICE, session: 3, candidate: 'ice' });
  await flush();
  assert.ok(generating);
  push({ t: 'stop' });
  finishIce();
  await flush();
  assert.equal(intervals.size, 0, 'late ICE completion must not restart polling');
  assert.ok(!generating);
});
