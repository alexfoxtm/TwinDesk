// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Tests for shared/viewer-pointer.js: the computer's pointer mapped into the phone viewer's
// drawn picture. Run with: node shared/test/viewer-pointer.js
'use strict';

const assert = require('assert');
const V = require('../viewer-pointer.js');

const frame = { x: 100, y: 40, w: 800, h: 400 };

// ---- inside the frame ----
assert.deepStrictEqual(V.map({ x: 0, y: 0 }, frame), { x: 100, y: 40 });
assert.deepStrictEqual(V.map({ x: 0.5, y: 0.5 }, frame), { x: 500, y: 240 });
assert.deepStrictEqual(V.map({ x: 1, y: 1 }, frame), { x: 900, y: 440 }, 'the frame edges count as inside');
assert.deepStrictEqual(V.map({ x: 0.25, y: 0.75 }, frame), { x: 300, y: 340 });

// ---- outside the frame ----
assert.strictEqual(V.map({ x: 1.01, y: 0.5 }, frame), null, 'past the right edge');
assert.strictEqual(V.map({ x: -0.2, y: 0.5 }, frame), null, 'left of the picture (a pointer on another display)');
assert.strictEqual(V.map({ x: 0.5, y: -0.01 }, frame), null, 'above the top edge');
assert.strictEqual(V.map({ x: 0.5, y: 1.2 }, frame), null, 'below the bottom edge');

// ---- a missing or unusable position ----
assert.strictEqual(V.map(null, frame), null);
assert.strictEqual(V.map(undefined, frame), null);
assert.strictEqual(V.map({ x: 0.5 }, frame), null);
assert.strictEqual(V.map({ x: NaN, y: 0.5 }, frame), null);
assert.strictEqual(V.map({ x: 0.5, y: Infinity }, frame), null);
assert.strictEqual(V.map({ x: 0.5, y: 0.5 }, null), null);
assert.strictEqual(V.map({ x: 0.5, y: 0.5 }, { x: 0, y: 0, w: 0, h: 100 }), null, 'nothing drawn yet');

// ---- read: the wire value, checked ----
assert.deepStrictEqual(V.read({ x: 0.2, y: 0.3 }), { x: 0.2, y: 0.3 });
assert.deepStrictEqual(V.read({ x: 0, y: 1 }), { x: 0, y: 1 });
assert.strictEqual(V.read(null), null);
assert.strictEqual(V.read(undefined), null);
assert.strictEqual(V.read({ x: '0.2', y: 0.3 }), null, 'strings are not numbers');
assert.strictEqual(V.read({ x: 0.2 }), null);
assert.strictEqual(V.read({ x: 0.2, y: Infinity }), null);

console.log('viewer-pointer: inside, outside and missing positions passed');

// ---- the phone's web folder ships the same module, byte for byte ----
// viewer.html loads viewer-pointer.js from its own folder, and Android serves that folder while
// iOS bundles it. A missing or stale copy leaves ViewerPointer undefined on a device.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

{
  const shared = path.join(__dirname, '../viewer-pointer.js');
  const web = path.join(__dirname, '../../android/app/src/main/assets/web/viewer-pointer.js');
  assert.ok(fs.existsSync(web), `the web folder is missing ${path.basename(web)}`);
  assert.ok(fs.readFileSync(web).equals(fs.readFileSync(shared)),
    'the web copy differs from shared/viewer-pointer.js; copy it again');
  console.log('viewer-pointer: the web folder ships the same module passed');
}

{
  const events = new Map(), videoEvents = new Map(), frames = new Map(), decoded = [];
  let id = 0;
  const pointerEl = { hidden: true, style: {} };
  const video = { style: {}, videoWidth: 1600, videoHeight: 900, paused: false, readyState: 2,
    play: async () => {}, requestVideoFrameCallback: (fn) => { decoded.push(fn); return decoded.length; },
    addEventListener: (event, fn) => videoEvents.set(event, fn) };
  const nodes = { video, 'pointer-cue': { hidden: true, style: {} }, pointer: pointerEl, audio: {},
    overlay: { classList: { toggle() {} } }, kbd: { addEventListener() {}, blur() {} } };
  const window = { innerWidth: 800, innerHeight: 600, devicePixelRatio: 1,
    addEventListener: (name, fn) => events.set(name, fn),
    ViewerPointer: V,
    TD: { send() {}, ready() {}, playing() {}, videoState() {} } };
  const document = { hidden: false, getElementById: (name) => nodes[name], addEventListener() {},
    documentElement: { addEventListener() {} }, body: { appendChild() {}, classList: { toggle() {} } },
    createElement: () => ({ style: {}, getContext: () => ({ setTransform() {}, clearRect() {} }) }) };
  class Peer {
    constructor() { this.connectionState = 'connected'; peers.push(this); }
    close() { this.connectionState = 'closed'; }
    getReceivers() { return []; }
    async setRemoteDescription() {}
    async createAnswer() { return {}; }
    async setLocalDescription() {}
  }
  const peers = [];
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../../android/app/src/main/assets/web/viewer.js'), 'utf8'), {
    window, document, RTCPeerConnection: Peer, MediaStream: class { constructor(tracks) { this.tracks = tracks; } },
    console: { log() {} }, performance: { now: () => 10000 },
    requestAnimationFrame: (fn) => { frames.set(++id, fn); return id; }, cancelAnimationFrame: (ref) => frames.delete(ref),
    setTimeout: () => 0, clearTimeout() {},
  });
  const recv = (m) => window.tdRecv(m);
  const frame = () => {
    for (const [n, fn] of [...frames]) if (frames.delete(n)) fn();
    for (const fn of decoded.splice(0)) fn();
  };
  recv({ t: 'opts', inputOn: false, touch: 'pad' });
  recv({ t: 'rtc.offer', session: 1, viewerGeneration: 1, sdp: '' });
  peers.at(-1).ontrack({ track: { kind: 'video' }, receiver: {} });
  recv({ t: 'screen.state', on: true, remote: false });
  // The video exists and plays: 1600x900 fitted in 800x600 is at (0, 75), 800x450.
  videoEvents.get('playing')();
  frame();

  recv({ t: 'screen.state', pointer: { x: 0.5, y: 0.5 } });
  frame();
  assert.strictEqual(pointerEl.hidden, false, 'a position in the picture draws it');
  assert.strictEqual(pointerEl.style.transform, 'translate(400px, 300px)');

  recv({ t: 'screen.state', pointer: { x: 1.2, y: 0.5 } });
  frame();
  assert.strictEqual(pointerEl.hidden, true, 'a position outside the picture draws nothing');

  recv({ t: 'screen.state', pointer: { x: 0.5, y: 0.5 } });
  frame();
  recv({ t: 'screen.state', pointer: null });
  frame();
  assert.strictEqual(pointerEl.hidden, true, 'a missing position hides it, as before');

  recv({ t: 'screen.state', pointer: { x: 0.25, y: 0.75 } });
  frame();
  recv({ t: 'opts', viewGestures: true, touch: 'direct', inputOn: true });
  frame();
  const touch = (type, id, x) => events.get(type)({ pointerId: id, pointerType: 'touch', button: 0,
    clientX: x, clientY: 300, preventDefault() {} });
  touch('pointerdown', 1, 300);
  touch('pointerdown', 2, 500);
  touch('pointermove', 2, 700);
  frame();
  assert.strictEqual(video.style.transform, 'translate(100px, 0px) scale(2)');
  console.log('pointer after pinch frame', pointerEl.style.transform);
  frame();
  assert.strictEqual(pointerEl.style.transform, 'translate(100px, 525px)');
  recv({ t: 'stream.stop' });
  frame();
  assert.strictEqual(pointerEl.hidden, true, 'a stopped stream hides it');

  console.log('viewer-pointer: the viewer draws inside, hides outside and missing passed');
}
