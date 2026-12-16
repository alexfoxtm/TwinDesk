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

const app = fs.readFileSync(process.env.WEB_APP || path.join(__dirname, '../../web/app.js'), 'utf8');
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
    this.dataset = {};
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
  const listeners = {};
  const sandbox = {
    assert, console, document,
    window: { isSecureContext: true, addEventListener() {} },
    location: new URL('http://localhost:47870/'),
    navigator: { userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', maxTouchPoints: 0, standalone: false, clipboard: { writeText: async () => {} } },
    localStorage: storage(),
    sessionStorage: storage(),
    history: { replaceState() {} },
    crypto: webcrypto,
    URL, URLSearchParams, TextEncoder, TextDecoder, AbortController, atob, btoa,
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
    addEventListener: (t, f) => { listeners[t] = f; },
    listeners,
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

      // A saved pairing that is another tab's is not cleared by this tab losing its old one.
      let un2 = 0, cl2 = 0, mk2 = 0;
      unsubscribePush = async () => { un2++; };
      clearShownNotifications = async () => { cl2++; };
      markPairing = async (on) => { if (on === false) mk2++; };
      localStorage.setItem('twindesk.web', JSON.stringify({ creds: { id: 'new', key: 'newkey', token: 'n' } }));
      S.creds = { id: 'old', key: 'oldkey', token: 'o' };
      dropCreds('');
      assert.strictEqual(un2 + cl2 + mk2, 0, 'another tab’s pairing keeps its subscription, notifications and marker');
      assert.strictEqual(JSON.parse(localStorage.getItem('twindesk.web')).creds.id, 'new', 'and its saved record');
      assert.strictEqual(S.creds, null, 'while this tab drops its own');
      localStorage.setItem('twindesk.web', JSON.stringify({ creds: { id: 'old', key: 'oldkey', token: 'o' } }));
      S.creds = { id: 'old', key: 'oldkey', token: 'o' };
      dropCreds('');
      assert.ok(un2 === 1 && cl2 === 1 && mk2 === 1, 'and clears it when the saved pairing is its own');
      assert.ok(!JSON.parse(localStorage.getItem('twindesk.web') || '{}').creds, 'the saved record is gone');

      // An upload is aborted at Forget, and its row goes.
      const aborted = [];
      S.creds = { id: 'dev', key: 'key', token: 't9' };
      S.uploads.set(99, { name: 'u', size: 1, sent: 0, x: { abort: () => aborted.push(99) } });
      dropCreds('');
      assert.deepStrictEqual(aborted, [99], 'an upload is aborted at Forget');
      assert.strictEqual(S.uploads.size, 0, 'and its row goes');

      // A push subscription that finishes after Forget is removed again, and nothing is sent.
      S.creds = { id: 'dev', key: 'key', token: 't6' };
      S.pc = { ...S.pc, vapid: 'AAAA' };
      window.PushManager = function () {};
      globalThis.Notification = { permission: 'granted' };
      let ready, releaseSub;
      const made = { unsubscribed: 0 };
      const subObj = { toJSON: () => ({ endpoint: 'https://push.example/x', keys: { p256dh: 'a', auth: 'b' } }), unsubscribe: async () => { made.unsubscribed++; return true; } };
      const reg = { pushManager: {
        getSubscription: async () => null,
        subscribe: () => new Promise((r) => { releaseSub = () => r(subObj); }),
      } };
      navigator.serviceWorker = { ready: new Promise((r) => { ready = () => r(reg); }) };
      assert.ok(canPush(), 'push can be had in this fake');
      connect();
      const s3 = WebSocket.last;
      s3.open();
      s3.receive({ t: 'welcome', token: 't6', pc: S.pc });
      s3.sent.length = 0;
      const subP = subscribe(false);
      ready();
      for (let i = 0; i < 20 && !releaseSub; i++) await Promise.resolve();
      assert.ok(releaseSub, 'the subscription is being made');
      dropCreds('');
      releaseSub();
      await subP;
      assert.strictEqual(made.unsubscribed, 1, 'a subscription made after Forget is removed');
      assert.ok(!s3.sent.some((m) => m.t === 'push.sub'), 'and nothing is sent for it');

      // A subscription for another computer's key: Forget or a new pairing during that
      // unsubscribe must not subscribe again, and must not remove the new pairing's subscription.
      S.creds = { id: 'dev', key: 'key', token: 'told' };
      S.pc = { id: 'pc1', name: 'Test Mac', cable: [], vapid: 'AAAA' };
      const toast = document.getElementById('toast');
      toast.textContent = '';
      let releaseWrong;
      let subscribeCalls = 0;
      const wrong = {
        options: { applicationServerKey: new Uint8Array([1, 2, 3]) },
        unsubscribe: () => new Promise((r) => { releaseWrong = () => r(true); }),
      };
      const newer = { unsubscribed: 0, toJSON: () => ({ endpoint: 'https://push.example/new' }), unsubscribe: async () => { newer.unsubscribed++; return true; } };
      navigator.serviceWorker = { ready: Promise.resolve({ pushManager: {
        getSubscription: async () => wrong,
        subscribe: async () => { subscribeCalls++; return newer; },
      } }) };
      const wrongP = subscribe(true);
      for (let i = 0; i < 20 && !releaseWrong; i++) await Promise.resolve();
      assert.ok(releaseWrong, 'the other key’s subscription is being removed');
      S.creds = { id: 'dev', key: 'key', token: 'tnew' };
      S.pc = { id: 'pc2', name: 'New Mac', cable: [], vapid: 'CCCC' };
      releaseWrong();
      assert.strictEqual(await wrongP, false, 'the old subscribe stops once the pairing changed');
      assert.strictEqual(subscribeCalls, 0, 'it does not subscribe under the new pairing’s key');
      assert.strictEqual(newer.unsubscribed, 0, 'and does not remove the subscription the new pairing made');
      assert.ok(!s3.sent.some((m) => m.t === 'push.sub'), 'nothing is sent for the old attempt');

      S.creds = { id: 'dev', key: 'key', token: 'tgone' };
      S.pc = { id: 'pc1', name: 'Test Mac', cable: [], vapid: 'AAAA' };
      toast.textContent = '';
      releaseWrong = null;
      navigator.serviceWorker = { ready: Promise.resolve({ pushManager: {
        getSubscription: async () => wrong,
        subscribe: async () => { subscribeCalls++; return newer; },
      } }) };
      const goneP = subscribe(true);
      for (let i = 0; i < 20 && !releaseWrong; i++) await Promise.resolve();
      S.creds = null;
      S.pc = null;
      releaseWrong();
      assert.strictEqual(await goneP, false, 'Forget during the key change does not throw');
      assert.strictEqual(toast.textContent, '', 'and does not say push failed to turn on');

      // Save All after a new pairing: the download timers belong to the pairing that started
      // them. A non-empty link under the new token must not be clicked.
      S.creds = { id: 'demo', key: 'example', token: 'old-token' };
      S.conn = 'online';
      S.chat = [
        { id: 'f1', from: 'pc', kind: 'files', at: Date.now(), file: { name: 'a.txt', size: 3, fid: 'fa', got: 3, saved: 0 } },
        { id: 'f2', from: 'pc', kind: 'files', at: Date.now(), file: { name: 'b.txt', size: 3, fid: 'fb', got: 3, saved: 0 } },
      ];
      show('files');
      const clicks = [];
      const proto = Object.getPrototypeOf(document.createElement('a'));
      const click = proto.click;
      proto.click = function () { clicks.push(this.getAttribute('href') || ''); };
      const walk = (n, pred) => {
        if (!n || typeof n !== 'object') return null;
        if (pred(n)) return n;
        for (const c of n.children || []) { const f = walk(c, pred); if (f) return f; }
        return null;
      };
      const saveAll = walk(document.getElementById('root'), (n) => n.tag === 'button' && n.textContent === 'Save All');
      assert.ok(saveAll && saveAll.onclick, 'Save All is on the page');
      const saving = saveAll.onclick();
      S.creds = { id: 'demo', key: 'example', token: 'new-token' };
      for (const t of timers) if (t.live) { t.live = false; t.fn(); }
      await saving;
      proto.click = click;
      assert.deepStrictEqual(clicks, [], 'Save All does not download the old files under the new token');

      // Another tab forgot the pairing: this tab drops it, tells the computer while it can, and
      // never adopts what another tab writes back.
      localStorage.setItem('twindesk.web', JSON.stringify({ creds: { id: 'dev', key: 'key', token: 't7' } }));
      S.creds = { id: 'dev', key: 'key', token: 't7' };
      S.conn = 'online';
      localStorage.setItem('twindesk.web', JSON.stringify({}));
      listeners.storage({ key: 'twindesk.web' });
      assert.strictEqual(S.creds, null, 'the other tab’s Forget drops it here too');
      assert.ok(s3.sent.some((m) => m.t === 'forget'), 'and the computer is told while a socket with that key is here');
      S.creds = { id: 'dev', key: 'key', token: 't8' };
      forgetHere();
      assert.strictEqual(S.creds, null, 'Use another computer unpairs this tab');
      localStorage.setItem('twindesk.web', JSON.stringify({ creds: { id: 'dev', key: 'key', token: 't8' } }));
      listeners.storage({ key: 'twindesk.web' });
      assert.strictEqual(S.creds, null, 'and another tab’s write does not bring it back');
      assert.ok(!JSON.parse(localStorage.getItem('twindesk.web') || '{}').creds, 'the written record is removed again');
    })();
  `;

  vm.runInNewContext(app.slice(0, start) + scenario + '\n})();', sandbox, { filename: 'web/app.js' });
  return sandbox.__done;
}

run().then(() => console.log('web-capture-forget: a capture prompt open at Forget starts nothing')).catch((e) => { console.error(e); process.exit(1); });
