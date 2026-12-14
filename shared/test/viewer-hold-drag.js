// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The viewer's one-finger gesture: a hold presses the right button and keeps it down, so a slide
// after the hold is a right-drag and a lift is the right click; a drag before the hold stays left.
'use strict';
const assert = require('assert');
const fs = require('fs');
const vm = require('vm');
const path = require('path');
function fixture(touch = 'direct') {
  const events = new Map(), docEvents = new Map(), videoEvents = new Map(), sent = [], timers = new Map(), frames = [], peers = [];
  let now = 10000, timerId = 0;
  const video = { videoWidth: 1920, videoHeight: 1080, readyState: 2, paused: false, style: {}, play: async () => {}, requestVideoFrameCallback() {}, addEventListener(k, fn) { videoEvents.set(k, fn); } };
  const ctx = { setTransform() {}, clearRect() {} };
  const nodes = { video, audio: {}, overlay: { classList: { toggle() {} } }, kbd: { value: '', addEventListener() {}, blur() {}, focus() {} } };
  const window = { innerWidth: 1000, innerHeight: 800, devicePixelRatio: 1,
    addEventListener(k, fn) { events.set(k, fn); },
    TD: { send: (m) => sent.push(JSON.parse(m)), ready() {}, playing() {}, haptic() {} } };
  const document = { hidden: false, getElementById: (id) => nodes[id], addEventListener(k, fn) { docEvents.set(k, fn); },
    documentElement: { addEventListener() {} }, body: { appendChild() {}, classList: { toggle() {} } },
    createElement: () => ({ style: {}, getContext: () => ctx }) };
  class Peer {
    constructor() { peers.push(this); this.connectionState = 'connected'; this.localDescription = { sdp: 'fixture' }; }
    close() { this.connectionState = 'closed'; }
    async setRemoteDescription() {} async addIceCandidate() {} async createAnswer() { return {}; } async setLocalDescription() {}
    getReceivers() { return []; }
  }
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../../android/app/src/main/assets/web/viewer.js'), 'utf8'), {
    HTMLMediaElement: { HAVE_CURRENT_DATA: 2 },
    RTCPeerConnection: Peer, MediaStream: class { constructor(tracks) { this.tracks = tracks; } }, window, document, console: { log() {} }, performance: { now: () => now },
    setTimeout: (fn, delay = 0) => { const id = ++timerId; timers.set(id, { fn, at: now + delay }); return id; }, clearTimeout: (id) => timers.delete(id), requestAnimationFrame: fn => frames.push(fn),
  });
  const pointer = (type, id, x, y, extra = {}) => events.get(type)({ pointerId: id, pointerType: 'touch', button: 0,
    clientX: x, clientY: y, preventDefault() {}, ...extra });
  window.tdRecv({ t: 'opts', viewGestures: false, touch, tap: true });
  const advance = ms => {
    now += ms;
    for (const [id, timer] of [...timers]) if (timer.at <= now) { timers.delete(id); timer.fn(); }
  };
  const kinds = () => sent.map((m) => `${m.t}${m.b === undefined ? '' : ':' + m.b}`);
  return { window, sent, pointer, advance, hold: () => advance(600), kinds };
}
function direct() {
  const f = fixture('direct');
  f.pointer('pointerdown', 1, 400, 400); f.pointer('pointerup', 1, 400, 400);
  assert.deepStrictEqual(f.kinds(), ['in.mm', 'in.md:0', 'in.mu:0'], 'a tap is still a left click at the lift');
  f.sent.length = 0;
  f.pointer('pointerdown', 1, 400, 400); f.pointer('pointermove', 1, 500, 400); f.pointer('pointerup', 1, 500, 400);
  assert.deepStrictEqual(f.kinds(), ['in.mm', 'in.md:0', 'in.mm', 'in.mu:0'], 'a drag before the hold is still a left drag');
  // Held past 550 ms: the right button goes down and stays down over the slide, then lifts once.
  f.sent.length = 0;
  f.pointer('pointerdown', 1, 400, 400); f.hold();
  assert.deepStrictEqual(f.kinds(), ['in.mm', 'in.md:1'], 'the hold presses right and does not release it');
  f.pointer('pointermove', 1, 500, 400); f.pointer('pointerup', 1, 500, 400);
  assert.deepStrictEqual(f.kinds(), ['in.mm', 'in.md:1', 'in.mm', 'in.mu:1'], 'a slide after the hold is a right-drag, released at the lift');
  // The explicit right-click gesture: hold and lift with no slide.
  f.sent.length = 0;
  f.pointer('pointerdown', 1, 400, 400); f.hold(); f.pointer('pointerup', 1, 400, 400);
  assert.deepStrictEqual(f.kinds(), ['in.mm', 'in.md:1', 'in.mu:1'], 'a stationary hold still right-clicks, with no left click');
  // A second finger after the hold lets go of the right button before it scrolls.
  f.sent.length = 0;
  f.pointer('pointerdown', 1, 400, 400); f.hold(); f.pointer('pointerdown', 2, 600, 400);
  assert.deepStrictEqual(f.kinds(), ['in.mm', 'in.md:1', 'in.mu:1'], 'a second finger releases the held right button');
  f.pointer('pointerup', 1, 600, 400); f.pointer('pointerup', 2, 400, 400);
  // A cancelled touch after the hold lets go too.
  f.sent.length = 0;
  f.pointer('pointerdown', 1, 400, 400); f.hold(); f.pointer('pointercancel', 1, 400, 400);
  assert.deepStrictEqual(f.kinds(), ['in.mm', 'in.md:1', 'in.mu:1'], 'a cancel releases the held right button');
}
function pad() {
  const f = fixture('pad');
  f.pointer('pointerdown', 1, 500, 400); f.pointer('pointerup', 1, 500, 400);
  assert.deepStrictEqual(f.kinds(), ['in.md:0', 'in.mu:0'], 'a touchpad tap is still a left click');
  f.sent.length = 0;
  f.pointer('pointerdown', 1, 500, 400); f.hold();
  assert.deepStrictEqual(f.kinds(), ['in.md:1'], 'the touchpad hold presses right and does not release it');
  f.pointer('pointermove', 1, 560, 400); f.pointer('pointerup', 1, 560, 400);
  assert.deepStrictEqual(f.kinds(), ['in.md:1', 'in.mm', 'in.mu:1'], 'a slide after the touchpad hold moves the pointer with right down');
}
direct();
pad();
console.log('viewer-hold-drag: hold-then-slide right-drags, hold-then-lift right-clicks, tap and drag unchanged');
