// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
'use strict';
const assert = require('assert');
const fs = require('fs');
const vm = require('vm');
const path = require('path');
function fixture(local = true, touch = 'direct', webKit = false, segments = true) {
  const events = new Map(), docEvents = new Map(), videoEvents = new Map(), sent = [], timers = new Map(), frames = [], videoFrames = [], videoStates = [], peers = [], tdEvents = [];
  let now = 10000, timerId = 0;
  const video = { videoWidth: 1920, videoHeight: 1080, readyState: 2, paused: false, style: {}, play: async () => {}, requestVideoFrameCallback: fn => videoFrames.push(fn), addEventListener(k, fn) { videoEvents.set(k, fn); } };
  const ctx = { setTransform() {}, clearRect() {} };
  const nodes = { video, audio: {}, overlay: { classList: { toggle() {} } }, kbd: { value: '', handlers: {}, addEventListener(k, fn) { this.handlers[k] = fn; }, blur() {}, focus() {} } };
  const window = { innerWidth: 1000, innerHeight: 800, devicePixelRatio: 1,
    addEventListener(k, fn) { events.set(k, fn); },
    TD: { send: (m) => sent.push(JSON.parse(m)), ready() {}, playing() {}, videoState: (generation, session, playing, w, h) => videoStates.push({ generation, session, playing, w, h }), haptic() {},
      event: (name) => tdEvents.push(name) } };
  if (webKit) window.webkit = { messageHandlers: { td: {} } };
  const document = { hidden: false, getElementById: (id) => nodes[id], addEventListener(k, fn) { docEvents.set(k, fn); },
    documentElement: { addEventListener() {} }, body: { appendChild() {}, classList: { toggle() {} } },
    createElement: () => ({ style: {}, getContext: () => ctx }) };
  class Peer {
    constructor() { peers.push(this); this.connectionState = 'connected'; this.localDescription = { sdp: 'fixture' }; }
    close() { this.connectionState = 'closed'; }
    async setRemoteDescription() {} async addIceCandidate() {} async createAnswer() { return {}; } async setLocalDescription() {}
    getReceivers() { return []; }
  }
  const sandbox = {
    HTMLMediaElement: { HAVE_CURRENT_DATA: 2 },
    RTCPeerConnection: Peer, MediaStream: class { constructor(tracks) { this.tracks = tracks; } }, window, document, console: { log() {} }, performance: { now: () => now },
    setTimeout: (fn, delay = 0) => { const id = ++timerId; timers.set(id, { fn, at: now + delay }); return id; }, clearTimeout: (id) => timers.delete(id), requestAnimationFrame: fn => frames.push(fn),
  };
  // A WebView too old for Intl.Segmenter (the TV's) runs the viewer's own UAX #29 rules.
  if (!segments) sandbox.Intl = { Segmenter: undefined };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../../android/app/src/main/assets/web/viewer.js'), 'utf8'), sandbox);
  const pointer = (type, id, x, y, extra = {}) => events.get(type)({ pointerId: id, pointerType: 'touch', button: 0,
    clientX: x, clientY: y, preventDefault() {}, ...extra });
  const touchStart = (count, touchType = 'direct') => {
    let prevented = false;
    docEvents.get('touchstart')({ touches: Array(count), changedTouches: [{ touchType }], preventDefault() { prevented = true; } });
    return prevented;
  };
  const recv = (m) => window.tdRecv(m);
  recv({ t: 'opts', viewGestures: local, touch, tap: true });
  const advance = ms => {
    now += ms;
    for (const [id, timer] of [...timers]) if (timer.at <= now) { timers.delete(id); timer.fn(); }
  };
  return { frames, kbd: nodes.kbd, window, video, peers, videoStates, tdEvents, videoFrame() { for (const fn of videoFrames.splice(0)) fn(); }, overlay: nodes.overlay, sent, pointer, touchStart, events, recv, document, docEvents, videoEvents,
    frame() { for (const fn of frames.splice(0)) fn(); },
    advance, hold() { advance(600); } };
}
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-8, `${a} != ${b}`);
// Two- and three-finger taps click as on the Remote page's touchpad: two fingers right, three
// middle; a moved gesture, a held touch or a cancel is not a tap. Both the plain touch path and
// the Mac view-gesture path map them.
function multiFingerTaps() {
  const clicks = (f) => f.sent.filter(m => m.t === 'in.md' || m.t === 'in.mu').map(m => [m.t, m.b]);
  const down = (f, n) => { for (let id = 1; id <= n; id++) f.pointer('pointerdown', id, 300 + id * 100, 400); };
  const up = (f, n) => { for (let id = n; id >= 1; id--) f.pointer('pointerup', id, 300 + id * 100, 400); };
  for (const [local, touch] of [[false, 'pad'], [false, 'direct'], [true, 'pad'], [true, 'direct']]) {
    const f = fixture(local, touch, true);
    down(f, 2); up(f, 2);
    assert.deepStrictEqual(clicks(f), [['in.md', 1], ['in.mu', 1]], `${touch} (view gestures ${local}): a two-finger tap is a right click`);
    f.sent.length = 0;
    down(f, 3); up(f, 3);
    assert.deepStrictEqual(clicks(f), [['in.md', 2], ['in.mu', 2]], `${touch} (view gestures ${local}): a three-finger tap is a middle click`);
    f.sent.length = 0;
    down(f, 2); f.pointer('pointermove', 1, 400, 440); f.pointer('pointermove', 2, 500, 440); f.frame(); up(f, 2);
    assert.deepStrictEqual(clicks(f), [], `${touch} (view gestures ${local}): a moved two-finger gesture does not click`);
    f.sent.length = 0;
    down(f, 2); f.advance(400); up(f, 2);
    assert.deepStrictEqual(clicks(f), [], `${touch} (view gestures ${local}): a held two-finger touch is not a tap`);
  }
  const at = fixture(false, 'direct', true);
  at.pointer('pointerdown', 1, 400, 400); at.pointer('pointerdown', 2, 600, 400);
  at.pointer('pointerup', 1, 400, 400); at.pointer('pointerup', 2, 600, 400);
  const right = at.sent.find(m => m.t === 'in.md');
  near(right.x, 0.6); near(right.y, 0.5);
  const pad = fixture(false, 'pad', true);
  pad.pointer('pointerdown', 1, 400, 400); pad.pointer('pointerdown', 2, 600, 400);
  pad.pointer('pointerup', 1, 400, 400); pad.pointer('pointerup', 2, 600, 400);
  assert.deepStrictEqual([pad.sent.find(m => m.t === 'in.md').x, pad.sent.find(m => m.t === 'in.md').y], [0.5, 0.5], 'the touchpad right click lands on its cursor');
  const cancel = fixture(false, 'direct', true);
  down(cancel, 2); cancel.pointer('pointercancel', 1, 400, 400); cancel.pointer('pointercancel', 2, 500, 400); cancel.advance(400);
  assert.deepStrictEqual(clicks(cancel), [], 'a cancelled multi-touch clicks nothing');
  const single = fixture(false, 'direct', true);
  single.pointer('pointerdown', 1, 500, 400); single.pointer('pointerup', 1, 500, 400);
  assert.deepStrictEqual(clicks(single), [['in.md', 0], ['in.mu', 0]], 'a one-finger tap stays a left click');
}
async function streaming() {
  const f = fixture();
  const offer = { t: 'rtc.offer', session: 1, viewerGeneration: 1, sdp: 'fixture' };
  const ice = candidate => f.recv({ t: 'rtc.ice', session: 1, candidate });
  const applied = [];
  const send = f.window.TD.send;
  let answered, countAtAnswer;
  f.window.TD.send = raw => {
    if (JSON.parse(raw).t === 'rtc.answer') {
      answered = performance.now() - start;
      countAtAnswer = applied.length;
    }
    send(raw);
  };
  const start = performance.now();
  f.recv(offer);
  f.peers[0].addIceCandidate = async c => {
    applied.push(c);
    await new Promise(resolve => setTimeout(resolve, 3));
  };
  for (let i = 1; i <= 8; i++) ice(i);
  while ((answered === undefined || applied.length < 8) && performance.now() - start < 2000) {
    await new Promise(resolve => setTimeout(resolve, 5));
  }
  assert.ok(Number.isFinite(answered), 'answer sent');
  console.log('offer to answer (ms)', answered.toFixed(2), 'ICE calls before answer', countAtAnswer);
  assert.strictEqual(countAtAnswer, 0);
  assert.deepStrictEqual(applied, [1, 2, 3, 4, 5, 6, 7, 8]);

  f.frame();
  f.pointer('pointerdown', 1, 400, 400);
  f.pointer('pointerdown', 2, 600, 400);
  let reads = 0, callbacks = 0;
  Object.defineProperty(f.video, 'videoWidth', { get() { reads++; return 1920; } });
  for (let i = 0; i < 120; i++) {
    f.pointer('pointermove', 2, 700 + i, 400);
    callbacks += f.frames.length;
    f.frame();
  }
  assert.strictEqual(reads, 120, 'measure the video once per pinch step');
  assert.strictEqual(callbacks + f.frames.length, 120, 'no extra pointer frames without a pointer');

  // Stop while ICE is in flight. Its continuation cannot touch the next offer's queue.
  const g = fixture();
  g.recv(offer);
  let release;
  const old = [];
  g.peers[0].addIceCandidate = c => { old.push(c); return new Promise(resolve => { release = resolve; }); };
  g.recv({ t: 'rtc.ice', session: 1, candidate: 1 });
  g.recv({ t: 'rtc.ice', session: 1, candidate: 2 });
  await new Promise(setImmediate);
  g.recv({ t: 'stream.stop' });
  g.recv({ ...offer, session: 2 });
  release();
  await new Promise(setImmediate);
  assert.deepStrictEqual(old, [1]);
  assert.deepStrictEqual(g.sent.filter(m => m.t === 'rtc.answer').map(m => m.session), [1, 2]);
}

async function pinchPanAndControl() {
  const playback = fixture();
  playback.recv({ t: 'rtc.offer', session: 1, viewerGeneration: 10, sdp: 'fixture' });
  await new Promise(resolve => setImmediate(resolve));
  playback.peers[0].ontrack({ track: { kind: 'video' }, receiver: {} });
  playback.videoEvents.get('resize')();
  assert.deepStrictEqual(playback.videoStates, [], 'dimensions alone do not permit handoff');
  playback.videoEvents.get('playing')();
  playback.recv({ t: 'rtc.offer', session: 2, viewerGeneration: 11, sdp: 'fixture' });
  await new Promise(resolve => setImmediate(resolve));
  playback.videoFrame();
  assert.ok(!playback.videoStates.some(s => s.playing), 'old offer frame cannot permit handoff');
  playback.peers[1].ontrack({ track: { kind: 'video' }, receiver: {} });
  playback.videoEvents.get('playing')(); playback.videoFrame();
  assert.deepStrictEqual(playback.videoStates.at(-1), { generation: 11, session: 2, playing: true, w: 1920, h: 1080 });
  playback.videoEvents.get('playing')();
  playback.recv({ t: 'viewer.probe', session: 2, viewerGeneration: 12, accept: false });
  playback.videoEvents.get('resize')(); playback.videoFrame();
  assert.ok(!playback.videoStates.some(s => s.generation === 12 && s.playing), 'locked state cancels queued playback');
  playback.recv({ t: 'viewer.probe', session: 2, viewerGeneration: 13, accept: true });
  assert.ok(!playback.videoStates.some(s => s.generation === 13 && s.playing), 'unlock waits for a fresh frame');
  playback.videoFrame();
  assert.deepStrictEqual(playback.videoStates.at(-1), { generation: 13, session: 2, playing: true, w: 1920, h: 1080 });
  playback.video.videoWidth = 2560; playback.video.videoHeight = 1440;
  playback.videoEvents.get('resize')();
  assert.strictEqual(playback.videoStates.at(-1).w, 1920, 'new dimensions wait for an owned frame');
  playback.videoFrame();
  assert.deepStrictEqual(playback.videoStates.at(-1), { generation: 13, session: 2, playing: true, w: 2560, h: 1440 });
  playback.peers[1].connectionState = 'disconnected'; playback.peers[1].onconnectionstatechange();
  assert.strictEqual(playback.videoStates.at(-1).playing, false);
  playback.peers[1].connectionState = 'connected'; playback.peers[1].onconnectionstatechange(); playback.videoFrame();
  assert.strictEqual(playback.videoStates.at(-1).playing, true, 'transport recovery observes a frame without another playing event');
  playback.recv({ t: 'stream.stop' }); playback.videoEvents.get('playing')(); playback.videoFrame();
  assert.strictEqual(playback.videoStates.at(-1).playing, false, 'stop revokes playback readiness');
  const f = fixture(true, 'direct', true);
  assert.strictEqual(f.touchStart(1), false, 'WebKit single touch keeps its existing defaults');
  f.pointer('pointerdown', 1, 400, 400); f.pointer('pointerdown', 2, 600, 400);
  assert.strictEqual(f.touchStart(2), true, 'WebKit Mac multi-touch suppresses the native default');
  f.pointer('pointermove', 2, 800, 400);
  f.frame();
  assert.strictEqual(f.video.style.transform, 'translate(100px, 0px) scale(2)');
  f.pointer('pointermove', 1, 450, 450); f.pointer('pointermove', 2, 850, 450);
  f.frame();
  assert.strictEqual(f.video.style.transform, 'translate(150px, 50px) scale(2)');
  f.pointer('pointerup', 1, 450, 450); f.pointer('pointerup', 2, 850, 450);
  assert.deepStrictEqual(f.sent.map(m => m.t), ['in.mm'], 'pinch sends no wheel or click, including on lift');
  f.recv({ t: 'opts', viewGestures: true, touch: 'direct', tap: true });
  assert.strictEqual(f.video.style.transform, 'translate(150px, 50px) scale(2)', 'option repost retains custom zoom without viewScale');
  f.pointer('pointerdown', 3, 500, 400); f.pointer('pointerup', 3, 500, 400);
  const click = f.sent.find((m) => m.t === 'in.md'); near(click.x, .425); near(click.y, 512.5 / 1125);
  f.sent.length = 0;
  f.pointer('pointerdown', 1, 400, 400); f.pointer('pointerdown', 2, 500, 400); f.pointer('pointerdown', 3, 600, 400); f.sent.length = 0;
  f.pointer('pointermove', 1, 400, 460);
  f.frame();
  assert.deepStrictEqual(f.sent, [], 'three-finger pan sends no input to the Mac');
  assert.strictEqual(f.video.style.transform, 'translate(150px, 70px) scale(2)');
  const scroll = fixture();
  assert.strictEqual(scroll.touchStart(2), false, 'Android keeps its existing touch start');
  scroll.pointer('pointerdown', 1, 400, 400); scroll.pointer('pointerdown', 2, 600, 400); scroll.sent.length = 0;
  scroll.pointer('pointermove', 1, 400, 450); scroll.pointer('pointermove', 2, 600, 450); scroll.frame();
  assert.deepStrictEqual(scroll.sent, [], 'scroll waits briefly for a staggered third finger');
  scroll.advance(150);
  assert.deepStrictEqual(scroll.sent.map(m => m.t), ['in.wh']); near(scroll.sent[0].dy, -100);
  assert.strictEqual(scroll.video.style.transform, 'translate(0px, 0px) scale(1)', 'parallel fingers scroll without zooming');
  scroll.pointer('pointermove', 2, 650, 450); scroll.frame();
  assert.strictEqual(scroll.video.style.transform, 'translate(0px, 0px) scale(1)', 'finger spacing changes do not turn an active scroll into a pinch');
  const legacy = fixture(false, 'direct', true);
  assert.strictEqual(legacy.touchStart(2), false, 'WebKit non-Mac multi-touch keeps its existing defaults');
  assert.strictEqual(legacy.touchStart(1, 'stylus'), true, 'Pencil still suppresses the native default');
  legacy.pointer('pointerdown', 1, 400, 400); legacy.pointer('pointerdown', 2, 600, 400); legacy.sent.length = 0;
  legacy.pointer('pointermove', 2, 620, 400);
  assert.strictEqual(legacy.sent[0].t, 'in.wh', 'non-target viewer retains two-finger scroll');
  const pad = fixture(true, 'pad', true);
  pad.pointer('pointerdown', 1, 400, 400); pad.pointer('pointerdown', 2, 600, 400); pad.pointer('pointermove', 2, 1200, 400);
  assert.strictEqual(pad.touchStart(2), true, 'Touchpad claims multi-touch too');
  pad.pointer('pointerup', 1, 400, 400); pad.pointer('pointerup', 2, 1200, 400);
  assert.deepStrictEqual(pad.sent, [], 'touchpad pinch sends no remote input');
  pad.pointer('pointerdown', 1, 500, 400); pad.pointer('pointermove', 1, 950, 400);
  assert.ok(pad.video.style.transform.includes('scale(4)'), 'pinch clamps at 4x');
  const m = pad.sent.at(-1), pan = Number(/^translate\(([^p]+)/.exec(pad.video.style.transform)[1]);
  const cursorX = (1000 - 4000) / 2 + pan + m.x * 4000;
  assert.ok(cursorX >= 32 && cursorX <= 968, 'zoomed touchpad follows its cursor');
  pad.pointer('pointerup', 1, 950, 400);
  pad.pointer('pointerdown', 1, 500, 400); pad.pointer('pointerup', 1, 500, 400);
  assert.deepStrictEqual(pad.sent.map(m => m.t), ['in.mm', 'in.md', 'in.mu'], 'touchpad pointer and tap still work after pinch');
  const staggered = fixture();
  staggered.pointer('pointerdown', 1, 300, 400); staggered.pointer('pointerdown', 2, 500, 400);
  staggered.sent.length = 0;
  staggered.pointer('pointermove', 1, 300, 440); staggered.pointer('pointermove', 2, 500, 440); staggered.frame();
  staggered.advance(100); staggered.pointer('pointerdown', 3, 700, 440);
  staggered.pointer('pointermove', 3, 700, 460); staggered.frame();
  staggered.advance(100);
  assert.deepStrictEqual(staggered.sent, [], 'a slightly staggered three-finger swipe never scrolls the Mac');
  const flick = fixture();
  flick.pointer('pointerdown', 1, 300, 400); flick.pointer('pointerdown', 2, 500, 400); flick.sent.length = 0;
  flick.pointer('pointermove', 1, 300, 440); flick.pointer('pointermove', 2, 500, 440); flick.frame();
  flick.pointer('pointerup', 1, 300, 440); flick.pointer('pointerup', 2, 500, 440); flick.advance(200);
  assert.deepStrictEqual(flick.sent.map(m => m.t), ['in.wh'], 'a short two-finger flick commits once on lift');
}
async function scopedWheelTargets() {
  const wheels = {};
  for (const touch of ['direct', 'pad']) {
    const f = fixture(true, touch, true);
    // A 0.625 Fit scale keeps the drawn bounds exact in both modes.
    f.video.videoWidth = 1600;
    f.video.videoHeight = 900;
    f.recv({ t: 'rtc.offer', session: 3, viewerGeneration: 14, _embeddedOffer: touch === 'pad' ? 'offer' : undefined, sdp: 'fixture' });
    await new Promise(resolve => setImmediate(resolve));
    f.peers[0].ontrack({ track: { kind: 'video' }, receiver: {} });
    f.videoEvents.get('playing')();
    f.videoFrame();

    if (touch === 'pad') {
      f.pointer('pointerdown', 3, 400, 400);
      f.pointer('pointermove', 3, 580, 400);
      f.pointer('pointerup', 3, 580, 400);
    }
    f.recv({ t: 'stream.input', on: true, session: 3, inputEpoch: 7 });
    f.pointer('pointerdown', 1, 400, 400);
    f.pointer('pointerdown', 2, 700, 400);
    f.pointer('pointermove', 1, 400, 450);
    f.pointer('pointermove', 2, 700, 450);
    f.frame();
    f.advance(150);
    wheels[touch] = f.sent.filter(m => m.t === 'in.wh');
  }
  assert.deepStrictEqual(wheels, {
    direct: [{ t: 'in.wh', dx: 0, dy: -100, x: 0.55, y: (450 - 118.75) / 562.5, session: 3, inputEpoch: 7 }],
    pad: [{ t: 'in.wh', dx: 0, dy: -100, x: 0.86, y: 0.5, session: 3, inputEpoch: 7, _embeddedOffer: 'offer' }],
  }, 'scoped wheel targets the Touch midpoint and Touchpad cursor');
}
function cancellationAndBounds() {
  const f = fixture(true, 'direct', true);
  f.pointer('pointerdown', 1, 400, 400); f.pointer('pointermove', 1, 440, 400);
  f.pointer('pointerdown', 2, 600, 400);
  assert.strictEqual(f.sent.filter((m) => m.t === 'in.mu').length, 1, 'second finger releases direct drag');
  f.sent.length = 0; f.pointer('pointermove', 2, 900, 400); f.pointer('pointerup', 2, 900, 400);
  f.frame();
  f.pointer('pointermove', 1, 800, 600); f.hold(); f.pointer('pointerup', 1, 800, 600);
  assert.deepStrictEqual(f.sent, [], 'remaining finger cannot become a click or pointer');
  for (let id = 1; id <= 4; id++) f.pointer('pointerdown', id, 400 + id * 30, 400);
  f.sent.length = 0; f.pointer('pointermove', 1, 1000, 1000);
  f.frame();
  for (let id = 1; id <= 4; id++) f.pointer('pointerup', id, 500, 400);
  assert.deepStrictEqual(f.sent, [], 'four-finger gesture is ignored');
  f.pointer('pointerdown', 1, 500, 400); f.pointer('pointercancel', 1, 500, 400); f.sent.length = 0; f.hold();
  assert.deepStrictEqual(f.sent, [], 'cancel does not click or fire hold');
  f.pointer('pointerdown', 1, 500, 400); f.pointer('pointerup', 1, 500, 400);
  assert.deepStrictEqual(f.sent.slice(-2).map((m) => m.t), ['in.md', 'in.mu'], 'next tap works');
  f.pointer('pointerdown', 1, 400, 400); f.pointer('pointerdown', 2, 600, 400);
  f.pointer('pointermove', 1, 400, 450); f.pointer('pointermove', 2, 600, 450); f.frame();
  f.sent.length = 0;
  f.pointer('pointercancel', 1, 400, 450); f.pointer('pointerup', 2, 600, 450); f.advance(150);
  assert.deepStrictEqual(f.sent, [], 'native cancellation discards a queued two-finger scroll and the remaining finger');
  f.pointer('pointerdown', 1, 400, 400); f.pointer('pointerdown', 2, 600, 400); f.pointer('pointermove', 2, 1600, 400);
  f.window.innerWidth = 400; f.window.innerHeight = 1000; f.events.get('resize')();
  assert.ok(!f.video.style.transform.includes('NaN'), 'rotation clamps transform');
  f.video.videoWidth = 0; f.videoEvents.get('resize')();
  f.pointer('pointerdown', 1, 100, 400); f.pointer('pointerdown', 2, 300, 400); f.sent.length = 0; f.pointer('pointermove', 2, 390, 400);
  f.frame();
  assert.deepStrictEqual(f.sent, []); assert.ok(!f.video.style.transform.includes('NaN'));
  const presets = fixture();
  presets.recv({ t: 'viewer.scale', mode: 'fill' });
  near(Number(/scale\(([^)]+)/.exec(presets.video.style.transform)[1]), 800 / 562.5);
  assert.deepStrictEqual(presets.sent, [], 'Fill changes the local view only');
  presets.pointer('pointerdown', 1, 750, 200);
  presets.pointer('pointerup', 1, 750, 200);
  const filled = presets.sent.find(m => m.t === 'in.md');
  near(filled.x, .5 + 250 / (800 * 16 / 9)); near(filled.y, .25);
  presets.pointer('pointerdown', 1, 600, 300);
  presets.pointer('pointermove', 1, 630, 300);
  presets.sent.length = 0;
  presets.window.devicePixelRatio = 2;
  presets.recv({ t: 'viewer.scale', mode: 'actual' });
  near(Number(/scale\(([^)]+)/.exec(presets.video.style.transform)[1]) * 1000 * 2, 1920);
  presets.pointer('pointerup', 1, 630, 300);
  assert.deepStrictEqual(presets.sent.map(m => m.t), ['in.mu'], 'scaling releases the drag once without replaying it');
  presets.recv({ t: 'viewer.scale', mode: 'fit' });
  assert.strictEqual(presets.video.style.transform, 'translate(0px, 0px) scale(1)');
  const real = fixture(true, 'direct', true); real.recv({ t: 'screen.state', touch: true });
  assert.strictEqual(real.touchStart(2), false, 'real touch keeps its existing defaults');
  real.pointer('pointerdown', 1, 500, 400); real.pointer('pointerup', 1, 500, 400);
  assert.deepStrictEqual(real.sent.map((m) => m.t), ['in.tc', 'in.tc'], 'real touch remains unchanged');
  const pen = fixture();
  pen.pointer('pointerdown', 1, 400, 400); pen.pointer('pointerdown', 2, 600, 400);
  pen.pointer('pointermove', 2, 800, 400);
  pen.pointer('pointermove', 9, 500, 400, { pointerType: 'pen', buttons: 0, pressure: 0 });
  pen.sent.length = 0;
  pen.pointer('pointermove', 1, 800, 600); pen.pointer('pointerup', 1, 800, 600); pen.pointer('pointerup', 2, 800, 400);
  pen.frame();
  assert.deepStrictEqual(pen.sent, [], 'pen proximity drops the prior finger gesture');
  const resize = fixture();
  resize.videoEvents.get('resize')();
  resize.pointer('pointerdown', 9, 500, 400, { pointerType: 'mouse' });
  resize.events.get('keydown')({ code: 'ShiftLeft', preventDefault() {} });
  resize.sent.length = 0; resize.video.videoWidth = 1280; resize.video.videoHeight = 720;
  resize.videoEvents.get('resize')();
  assert.deepStrictEqual(resize.sent, [], 'same-aspect video resize preserves held input');
  const offscreen = fixture(true, 'pad');
  offscreen.pointer('pointerdown', 1, 400, 400); offscreen.pointer('pointerdown', 2, 600, 400);
  offscreen.pointer('pointermove', 2, 1200, 400); offscreen.pointer('pointerup', 1, 400, 400); offscreen.pointer('pointerup', 2, 1200, 400);
  offscreen.pointer('pointerdown', 3, 500, 400); offscreen.pointer('pointerup', 3, 500, 400);
  const pos = Number(/^translate\(([^p]+)/.exec(offscreen.video.style.transform)[1]);
  assert.ok((-1500 + pos + 2000) >= 32 && (-1500 + pos + 2000) <= 968, 'tap brings the touchpad cursor into view');
}
// opts.tapMark (the iOS app): a deliberate tap's release carries `tap`; a drag's, a cancelled touch's and
// every release without the option (Android's page) do not (ios/TwinDesk/Core/TextFocus.swift).
function tapMarks() {
  const ups = (f) => f.sent.filter((m) => m.t === 'in.mu');
  const f = fixture(true, 'direct', true);
  f.recv({ t: 'opts', viewGestures: true, touch: 'direct', tap: true, tapMark: true });
  f.pointer('pointerdown', 1, 500, 400); f.pointer('pointerup', 1, 500, 400);
  assert.strictEqual(f.sent.at(-2).t, 'in.md');
  assert.ok(!('tap' in f.sent.at(-2)), 'the press is not marked');
  assert.strictEqual(ups(f).at(-1).tap, true, 'a direct tap is marked');
  f.sent.length = 0;
  f.pointer('pointerdown', 1, 500, 400); f.pointer('pointermove', 1, 590, 400);
  f.pointer('pointermove', 1, 501, 400); f.pointer('pointercancel', 1, 501, 400);
  assert.deepStrictEqual(f.sent.filter((m) => m.t === 'in.md' || m.t === 'in.mu').map((m) => m.t), ['in.md', 'in.mu']);
  assert.ok(!('tap' in ups(f).at(-1)), 'a cancelled drag that came back is not a tap');
  f.sent.length = 0;
  f.pointer('pointerdown', 1, 500, 400); f.pointer('pointermove', 1, 600, 400); f.pointer('pointerup', 1, 600, 400);
  assert.ok(ups(f).length === 1 && !('tap' in ups(f)[0]), 'a drag is not a tap');
  const pad = fixture(true, 'pad', true);
  pad.recv({ t: 'opts', viewGestures: true, touch: 'pad', tap: true, tapMark: true });
  pad.pointer('pointerdown', 1, 500, 400); pad.pointer('pointerup', 1, 500, 400);
  assert.strictEqual(ups(pad).at(-1).tap, true, 'a touchpad tap is marked');
  const mouse = { pointerType: 'mouse' };
  f.pointer('pointerdown', 3, 500, 400, mouse); f.pointer('pointerup', 3, 500, 400, mouse);
  assert.strictEqual(ups(f).at(-1).tap, true, 'a primary mouse click asks about the field');
  f.sent.length = 0;
  f.pointer('pointerdown', 3, 500, 400, mouse); f.pointer('pointermove', 3, 501, 400, mouse);
  f.pointer('pointerup', 3, 501, 400, mouse);
  assert.deepStrictEqual(f.sent.map(m => m.t), ['in.md', 'in.mu'], 'pixel jitter cannot cancel the Swift press');
  assert.strictEqual(ups(f).at(-1).tap, true);
  f.sent.length = 0;
  f.pointer('pointerdown', 3, 500, 400, mouse); f.pointer('pointercancel', 3, 500, 400, mouse);
  f.pointer('pointerup', 3, 500, 400, mouse);
  assert.deepStrictEqual(f.sent.map(m => m.t), ['in.md', 'in.mu']);
  assert.ok(!ups(f)[0].tap, 'cancel releases without a focus request');
  // A cancelled touch is not a tap either, with or without local view gestures: it clicks nothing
  // and carries no tap mark (that would ask the Mac about a field the person never tapped).
  for (const [local, touch] of [[true, 'direct'], [false, 'direct'], [false, 'pad']]) {
    const c = fixture(local, touch, true);
    c.recv({ t: 'opts', viewGestures: local, touch, tap: true, tapMark: true });
    c.pointer('pointerdown', 1, 500, 400);
    c.sent.length = 0;
    c.pointer('pointercancel', 1, 500, 400);
    assert.deepStrictEqual(c.sent, [], `${touch} (view gestures ${local}): a cancelled touch sends no click`);
  }
  const drag = fixture(false, 'direct', true);
  drag.pointer('pointerdown', 1, 500, 400); drag.pointer('pointermove', 1, 560, 400);
  drag.sent.length = 0; drag.pointer('pointercancel', 1, 560, 400);
  assert.deepStrictEqual(drag.sent.map(m => m.t), ['in.mu'], 'a cancelled drag still releases its button');
  const secondary = { ...mouse, button: 2 };
  f.pointer('pointerdown', 3, 500, 400, secondary); f.pointer('pointerup', 3, 500, 400, secondary);
  assert.ok(!ups(f).at(-1).tap);
  f.pointer('pointerdown', 3, 500, 400, mouse); f.pointer('pointermove', 3, 700, 400, mouse);
  f.pointer('pointerup', 3, 500, 400, mouse);
  assert.ok(!ups(f).at(-1).tap, 'a mouse drag back to its origin is not a click');
  const plain = fixture(true, 'direct', true);
  plain.pointer('pointerdown', 1, 500, 400); plain.pointer('pointerup', 1, 500, 400);
  const up = ups(plain).at(-1);
  assert.deepStrictEqual(Object.keys(up).sort(), ['b', 't', 'x', 'y'], 'without opts.tapMark a tap is as before');
  assert.ok(!plain.tdEvents.includes('viewer.touch'), 'and the app hears of no touch');
  // A new touch tells the iOS app at once (`viewer.touch`), before the press and release sent at the lift.
  for (const [f, mode] of [[fixture(true, 'direct', true), 'direct'], [fixture(true, 'pad', true), 'pad']]) {
    f.recv({ t: 'opts', viewGestures: true, touch: mode, tap: true, tapMark: true });
    f.sent.length = 0; f.tdEvents.length = 0;
    f.pointer('pointerdown', 1, 500, 400);
    assert.deepStrictEqual(f.tdEvents, ['viewer.touch'], `${mode}: told at the touch`);
    assert.ok(!f.sent.some((m) => m.t === 'in.md'), `${mode}: before any press`);
    f.pointer('pointerup', 1, 500, 400);
    assert.strictEqual(ups(f).at(-1).tap, true, `${mode}: then the marked tap at the lift`);
  }
}
// The soft keyboard has no modifier state of its own: a tap keeps the modifiers a hardware key left
// held (Ctrl stays Ctrl), and a shifted character presses Shift only when it isn't held already.
function softKeyboardMods() {
  const f = fixture();
  const key = (type, extra) => f.events.get(type)({ code: 'ControlLeft', keyCode: 17, preventDefault() {}, ...extra });
  key('keydown', { ctrlKey: true });
  assert.strictEqual(f.sent.at(-1).mods, 2, 'Ctrl down is sent');
  f.sent.length = 0;
  f.kbd.value = 'a'; f.kbd.handlers.input({ isComposing: false });
  const a = f.sent.filter(m => m.t === 'in.kd').at(-1);
  assert.strictEqual(a.code, 'KeyA');
  assert.strictEqual(a.mods, 2, 'a soft-key tap keeps Ctrl held');
  f.sent.length = 0;
  key('keydown', { ctrlKey: true, shiftKey: true });
  f.kbd.value = 'aA'; f.kbd.handlers.input({ isComposing: false });
  const A = f.sent.filter(m => m.t === 'in.kd').at(-1);
  assert.strictEqual(A.code, 'KeyA');
  assert.strictEqual(A.mods, 3, 'Shift held is in the tap mods');
  assert.ok(!f.sent.some(m => m.code === 'ShiftLeft'), 'no second Shift press while it is held');
  key('keyup', {});
  f.sent.length = 0;
  f.kbd.value = 'aA!'; f.kbd.handlers.input({ isComposing: false });
  const bang = f.sent.filter(m => m.t === 'in.kd').at(-1);
  assert.deepStrictEqual(f.sent.filter(m => m.t === 'in.kd').map(m => m.code), ['ShiftLeft', 'Digit1'], 'Shift is pressed for a shifted character when nothing holds it');
  assert.strictEqual(bang.mods, 1);
  assert.deepStrictEqual(f.sent.filter(m => m.t === 'in.ku').map(m => m.code), ['Digit1', 'ShiftLeft'], 'and let go after');

  // A cancel (blur, or the page hidden) releases the held keys, so the mods they left must go too:
  // a soft key typed after it must not claim a modifier that was cancelled remotely.
  for (const [name, cancel] of [
    ['blur', () => f.events.get('blur')()],
    ['hidden', () => { f.document.hidden = true; f.docEvents.get('visibilitychange')(); f.document.hidden = false; f.docEvents.get('visibilitychange')(); }],
  ]) {
    f.sent.length = 0;
    key('keydown', { ctrlKey: true }); // a hardware Ctrl held again
    cancel();
    assert.deepStrictEqual(f.sent.filter(m => m.t === 'in.ku').map(m => m.code), ['ControlLeft'], `${name}: the held key is released`);
    f.sent.length = 0;
    f.kbd.value += 'b'; f.kbd.handlers.input({ isComposing: false });
    const b = f.sent.filter(m => m.t === 'in.kd').at(-1);
    assert.strictEqual(b.mods, 0, `${name}: a soft key after the cancel sends no stale modifier`);
  }
}
// What no US key types goes as text (in.text), batched at 64 UTF-16 units and in order with the keys
// around it; the Latin path stays keys, and deleting text the Mac received backspaces it once per
// grapheme. Runs on both segmenters: Intl.Segmenter, and the viewer's own UAX #29 rules where the
// WebView is too old for it.
function softKeyboardText(f, name) {
  const type = (value) => { f.kbd.value = value; f.kbd.handlers.input({ isComposing: false }); };
  // settle() empties the field and what was sent, so the next case starts from nothing.
  const next = () => { f.advance(0); f.sent.length = 0; };
  const texts = () => f.sent.filter(m => m.t === 'in.text').map(m => m.text);
  const backs = () => f.sent.filter(m => m.t === 'in.kd' && m.code === 'Backspace').length;
  // The Mac's field after the messages: text is typed as is, and a Backspace deletes one cluster.
  const seg = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
  const mac = () => {
    let field = '';
    for (const m of f.sent) {
      if (m.t === 'in.text') field += m.text;
      else if (m.t === 'in.kd' && m.code === 'Backspace') {
        const parts = [...seg.segment(field)].map(p => p.segment);
        parts.pop();
        field = parts.join('');
      }
    }
    return field;
  };
  // Type it, then delete all of it: the Backspace count and what the Mac loses.
  const deleted = (value) => {
    next();
    type(value);
    f.sent.length = 0;
    f.kbd.value = '';
    f.kbd.handlers.input({ isComposing: false });
    const n = backs();
    assert.strictEqual(mac(), '', `${name}: deleting ${JSON.stringify(value)} clears the Mac's field`);
    return n;
  };

  type('привет');
  assert.deepStrictEqual(texts(), ['привет'], `${name}: Cyrillic goes as one text message`);
  assert.ok(!f.sent.some(m => m.t === 'in.kd'), `${name}: no key is invented for Cyrillic`);
  next();
  type('שלום');
  assert.deepStrictEqual(texts(), ['שלום'], `${name}: Hebrew goes as text`);
  next();
  type('日本語');
  assert.deepStrictEqual(texts(), ['日本語'], `${name}: CJK goes as text`);
  next();
  type('😀');
  assert.deepStrictEqual(texts(), ['😀'], `${name}: an emoji goes as text`);

  next();
  type('café');
  assert.deepStrictEqual(f.sent.filter(m => m.t === 'in.kd').map(m => m.code), ['KeyC', 'KeyA', 'KeyF'], `${name}: Latin stays keys`);
  assert.deepStrictEqual(texts(), ['é'], `${name}: an accent no US key types goes as text`);

  // A key after text flushes the text first, so the Mac receives them in the order typed.
  next();
  type('café!');
  const order = f.sent.map(m => m.t + (m.text ? ':' + m.text : ':' + m.code));
  assert.ok(order.indexOf('in.text:é') > order.indexOf('in.ku:KeyF'), `${name}: text comes after the keys it follows`);
  assert.ok(order.indexOf('in.text:é') < order.indexOf('in.kd:Digit1'), `${name}: text comes before the key after it`);

  // 64 UTF-16 units per message: 33 emoji are 66 units, so 32 then 1.
  next();
  type('😀'.repeat(33));
  assert.deepStrictEqual(texts().map(s => s.length), [64, 2], `${name}: a batch stays at or under 64 UTF-16 units`);
  assert.strictEqual(texts().join(''), '😀'.repeat(33), `${name}: the batches join back to the input`);

  // One Backspace per grapheme cluster, the unit the Mac deletes and Inject.type types: exact counts
  // for the sequences a code-point count gets wrong.
  assert.strictEqual(deleted('a😀é'), 3, `${name}: a letter, an emoji and an accent are three`);
  assert.strictEqual(deleted('❤️'), 1, `${name}: a variation selector adds no Backspace`);
  assert.strictEqual(deleted('🏴󠁧󠁢󠁥󠁮󠁧󠁿'), 1, `${name}: an England flag (tag sequence) is one`);
  assert.strictEqual(deleted('🏳️‍🌈'), 1, `${name}: a ZWJ flag is one`);
  assert.strictEqual(deleted('🇫🇷'), 1, `${name}: a regional-indicator flag is one`);
  assert.strictEqual(deleted('🇫🇷🇩🇪'), 2, `${name}: two flags are two`);
  assert.strictEqual(deleted('👨‍👩‍👧'), 1, `${name}: a ZWJ family is one`);
  assert.strictEqual(deleted('👍🏽'), 1, `${name}: a skin tone adds no Backspace`);
  assert.strictEqual(deleted('میکنم'), 5, `${name}: a ZWNJ stays in the Persian letter before it`);
  assert.strictEqual(deleted('คำ'), 1, `${name}: a Thai SARA AM stays with its consonant`);
  assert.strictEqual(deleted('ຄຳ'), 1, `${name}: a Lao AM stays with its consonant`);
  assert.strictEqual(deleted('क्ष'), 1, `${name}: an Indic conjunct is one`);
  assert.strictEqual(deleted('क्‍ष'), 1, `${name}: an Indic ZWJ conjunct is one`);
  assert.strictEqual(deleted('a\u200Db'), 2, `${name}: a ZWJ before a non-emoji joins nothing new`);
  assert.strictEqual(deleted('\t'), 0, `${name}: a control character no key types is dropped`);
  assert.strictEqual(deleted('e\u0301'), 1, `${name}: a decomposed accent is one`);
  // A prefix ending inside a cluster backs up to its start and retypes it: the accent deleted from
  // "日́" leaves the Mac with "日", not with the stale "日́".
  next();
  type('日\u0301');
  f.sent.length = 0;
  f.kbd.value = '日';
  f.kbd.handlers.input({ isComposing: false });
  assert.strictEqual(backs(), 1, `${name}: deleting only the accent deletes the cluster`);
  assert.deepStrictEqual(texts(), ['日'], `${name}: and retypes the base letter`);

  // An open composition keeps the field, and what was sent with it: the preedit is already on the
  // Mac, so the next preedit change deletes it instead of typing a second copy.
  next();
  type('a');
  f.kbd.handlers.compositionstart();
  f.kbd.value = 'a🏴󠁧󠁢󠁥󠁮󠁧󠁿';
  f.kbd.handlers.input({ isComposing: true });
  f.sent.length = 0;
  f.advance(0); // settle's timeout, while composing
  f.kbd.value = 'a🇬🇧';
  f.kbd.handlers.input({ isComposing: true });
  assert.strictEqual(backs(), 1, `${name}: a preedit replaced while composing deletes the old one`);
  assert.deepStrictEqual(texts(), ['🇬🇧'], `${name}: and types only the new one`);
  f.kbd.handlers.compositionend();
  next();
}

streaming().then(pinchPanAndControl).then(scopedWheelTargets).then(() => { cancellationAndBounds(); tapMarks(); softKeyboardMods(); multiFingerTaps(); softKeyboardText(fixture(), 'segmenter'); softKeyboardText(fixture(true, 'direct', false, false), 'fallback'); console.log('viewer-viewport: gestures, input mapping, scoped wheel targets, legacy behavior, cancellation, tap marks, soft-keyboard mods, multi-finger taps and soft-keyboard text passed'); }).catch(e => { console.error(e); process.exitCode = 1; });
