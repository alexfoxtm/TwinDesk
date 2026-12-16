// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The web screen viewer across socket flaps: an ordinary reconnect keeps it
// open and asks for the picture again on the new socket; a deliberate stop
// closes it. Run with node shared/test/web-viewer-reconnect.js.
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const { webcrypto } = require('node:crypto');
const path = require('node:path');
const vm = require('node:vm');

const app = fs.readFileSync(path.join(__dirname, '../../web/app.js'), 'utf8');
const start = app.indexOf('  // ---------------------------------------------------------------- start\n');
assert.ok(start > 0, 'run the app definitions without starting pairing or network services');

class Element {
  constructor(tag) {
    this.tag = tag;
    this.children = [];
    this.parent = null;
    this.style = { setProperty() {}, cssText: '' };
    this.classList = { add() {}, remove() {}, toggle() {}, contains() { return false; } };
    this.hidden = false;
    this.checked = false;
    this.open = false;
    this.value = '';
    this.scrollTop = 0;
    this.className = '';
  }

  get textContent() { return this.children.map((n) => (n instanceof Element ? n.textContent : String(n))).join(''); }
  set textContent(value) { this.children = [value]; }
  get firstChild() { return this.children[0]; }

  setAttribute(key, value) { this[key] = value; }
  getAttribute(key) { return this[key]; }
  append(...nodes) { for (const n of nodes) { if (n == null) continue; if (n instanceof Element) n.parent = this; this.children.push(n); } }
  prepend(...nodes) { const kept = this.children; this.children = []; this.append(...nodes); this.children.push(...kept); }
  replaceChildren(...nodes) { this.children = []; this.append(...nodes); }
  remove() { if (this.parent) this.parent.children = this.parent.children.filter((c) => c !== this); this.parent = null; }
  addEventListener() {}
  removeEventListener() {}
  querySelector() { return null; }
  querySelectorAll() { return []; }
  focus() {}
  blur() {}
  click() {}
  play() { return Promise.resolve(); }
  pause() {}
  close() { this.open = false; }
  showModal() { this.open = true; }
  requestFullscreen() { return Promise.resolve(); }
}

// A socket the test opens, feeds and drops. readyState follows the browser's.
class FakeSocket {
  static all = [];
  constructor(url) {
    this.url = url;
    this.readyState = 0;
    this.sent = [];
    this.onopen = null;
    this.onmessage = null;
    this.onclose = null;
    FakeSocket.all.push(this);
  }
  static get last() { return FakeSocket.all[FakeSocket.all.length - 1]; }
  open() { this.readyState = 1; if (this.onopen) this.onopen(); }
  send(data) { this.sent.push(JSON.parse(data)); }
  receive(message) { if (this.onmessage) this.onmessage({ data: JSON.stringify(message) }); }
  drop(code = 1006) { this.readyState = 3; if (this.onclose) this.onclose({ code }); }
}

function run() {
  const timers = [];
  const setTimer = (fn, ms) => { const t = { fn, ms, live: true }; timers.push(t); return t; };
  const clearTimer = (t) => { if (t) t.live = false; };
  const byId = new Map();
  const document = {
    documentElement: new Element('html'),
    body: new Element('body'),
    head: new Element('head'),
    hidden: false,
    fullscreenEnabled: false,
    fullscreenElement: null,
    createElement: (tag) => new Element(tag),
    createElementNS: (_, tag) => new Element(tag),
    getElementById: (id) => { if (!byId.has(id)) byId.set(id, new Element(id)); return byId.get(id); },
    querySelectorAll: () => [],
    addEventListener() {},
    hasFocus: () => true,
    exitFullscreen: () => Promise.resolve(),
  };
  const storage = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }; };
  const matchMedia = () => ({ matches: false, addEventListener() {} });
  const sandbox = {
    assert, console, document,
    window: { isSecureContext: true, addEventListener() {} },
    location: new URL('http://localhost:47870/'),
    navigator: { userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', maxTouchPoints: 0, standalone: false, clipboard: { writeText: async () => {} } },
    localStorage: storage(),
    sessionStorage: storage(),
    history: { replaceState() {} },
    crypto: webcrypto,
    URL, URLSearchParams, TextEncoder, TextDecoder, AbortController,
    matchMedia,
    getComputedStyle: () => ({ backgroundColor: '#ffffff' }),
    screen: { width: 800, height: 600, orientation: {} },
    devicePixelRatio: 2,
    performance: { now: () => Date.now() },
    fetch: async () => { throw new Error('offline'); },
    WebSocket: FakeSocket,
    setTimeout: setTimer,
    clearTimeout: clearTimer,
    setInterval: setTimer,
    clearInterval: clearTimer,
    requestAnimationFrame: (fn) => fn(),
    addEventListener() {},
    timers,
  };
  const scenario = `
    globalThis.__done = (async () => {
      S.creds = { id: 'dev', key: 'key', token: 'tok' };
      S.pc = { id: 'pc1', name: 'Test Mac', cable: [] };
      S.conn = 'online';
      S.secure = true;
      const stopped = [];
      const stream = (label, kind = 'video') => {
        const t = { kind, stop: () => stopped.push(label) };
        return { getTracks: () => [t], getVideoTracks: () => (kind === 'video' ? [t] : []), getAudioTracks: () => (kind === 'audio' ? [t] : []) };
      };
      const camAnswers = [], micAnswers = [], scrAnswers = [];
      navigator.mediaDevices = {
        getUserMedia: (c) => new Promise((r) => (c.video ? camAnswers : micAnswers).push(r)),
        getDisplayMedia: () => new Promise((r) => scrAnswers.push(r)),
      };
      class FakePc {
        addTrack() {}
        getSenders() { return []; }
        createOffer() { return Promise.resolve({}); }
        setLocalDescription() { return Promise.resolve(); }
        close() {}
        get localDescription() { return { sdp: 'x' }; }
      }
      globalThis.RTCPeerConnection = FakePc;
      // An open socket, so an offer that should not be sent is visible.
      connect();
      const sock = WebSocket.last;
      sock.open();
      const offers = (kind) => sock.sent.filter((m) => m.t === kind + '.offer').length;

      // Two camera prompts: the older answer stops its own tracks and offers nothing, the newest keeps its.
      sock.sent.length = 0;
      const cam1 = startCam();
      const cam2 = startCam();
      camAnswers.shift()(stream('cam-old'));
      await cam1;
      assert.ok(stopped.includes('cam-old'), 'a superseded camera prompt stops its own tracks');
      assert.strictEqual(offers('cam'), 0, 'and sends no offer');
      camAnswers.shift()(stream('cam-live'));
      await cam2;
      assert.ok(!stopped.includes('cam-live'), 'the newest camera prompt keeps its tracks');
      assert.strictEqual(offers('cam'), 1, 'and sends its offer');

      // Forget while each prompt is open: its tracks stop at once, with no offer.
      S.creds = { id: 'dev', key: 'key', token: 't2' };
      sock.sent.length = 0;
      const cam3 = startCam();
      dropCreds('');
      camAnswers.shift()(stream('cam-forgotten'));
      await cam3;
      assert.ok(stopped.includes('cam-forgotten'), 'a camera prompt open at Forget stops its tracks');
      assert.strictEqual(offers('cam'), 0, 'and sends no camera offer');

      S.creds = { id: 'dev', key: 'key', token: 't3' };
      sock.sent.length = 0;
      const mic = startMic();
      dropCreds('');
      micAnswers.shift()(stream('mic', 'audio'));
      await mic;
      assert.ok(stopped.includes('mic'), 'a microphone prompt open at Forget stops its tracks');
      assert.strictEqual(offers('mic'), 0, 'and sends no microphone offer');

      S.creds = { id: 'dev', key: 'key', token: 't4' };
      sock.sent.length = 0;
      const scr = startScr();
      dropCreds('');
      scrAnswers.shift()(stream('screen-start'));
      await scr;
      assert.ok(stopped.includes('screen-start'), 'a screen prompt open at Forget stops its tracks');
      assert.strictEqual(offers('scr'), 0, 'and sends no screen offer');

      S.creds = { id: 'dev', key: 'key', token: 't5' };
      S.scr = { on: true, stream: stream('screen-old'), status: 'live' };
      outs.scr = { pc: new FakePc() };
      const swap = switchScr();
      dropCreds('');
      scrAnswers.shift()(stream('screen-switch'));
      await swap;
      assert.ok(stopped.includes('screen-switch'), 'Share another opened before Forget stops the new screen');

      // A file fetched for sharing is not offered again after Forget.
      blobs.set('fid', { fake: true });
      dropCreds('');
      assert.strictEqual(blobs.size, 0, 'a file fetched for the old pairing is not offered again');
    })();
  `;

  vm.runInNewContext(app.slice(0, start) + scenario + '\n})();', sandbox, { filename: 'web/app.js' });
  return sandbox.__done;
}

run().then(() => console.log('web-capture-forget: a capture prompt open at Forget starts nothing')).catch((e) => { console.error(e); process.exit(1); });
