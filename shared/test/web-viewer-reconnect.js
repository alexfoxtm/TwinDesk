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
    (() => {
      S.creds = { id: 'dev', key: 'key', token: 'tok' };
      S.pc = { id: 'pc1', name: 'Test Mac', cable: [] };
      S.conn = 'online';
      // What a lost pairing does with notifications; a computer only away must not do it.
      let unsubscribed = 0, cleared = 0, marks = [];
      const order = [];
      unsubscribePush = async () => { unsubscribed++; order.push('unsubscribe'); };
      clearShownNotifications = async () => { cleared++; order.push('clear'); };
      markPairing = async (on) => { marks.push(on); if (on === false) order.push('mark'); };
      connect();
      const first = WebSocket.last;
      first.open();
      first.receive({ t: 'welcome', token: 'tok2', pc: S.pc });

      openViewer();
      assert.ok(overlay && overlay.kind === 'viewer', 'the viewer opens');
      const win = { tdRecv() {} };
      win.contentWindow = win;
      overlay.frame.contentWindow = win;
      window.TDHost.ready('viewer', win);
      assert.equal(first.sent.filter((m) => m.t === 'screen.start').length, 1, 'opening the viewer asks for the picture');

      // An ordinary flap: the socket drops with nobody asking it to.
      first.drop(1006);
      assert.ok(overlay && overlay.kind === 'viewer', 'an ordinary close keeps the viewer open');
      assert.ok(!first.sent.some((m) => m.t === 'screen.stop'), 'an ordinary close does not stop the screen');
      const retry = timers.filter((t) => t.live && t.ms >= 800).pop();
      assert.ok(retry, 'the close schedules a reconnect');
      retry.fn();
      const second = WebSocket.last;
      assert.notEqual(second, first, 'the retry dials a new socket');
      second.open();
      second.receive({ t: 'welcome', token: 'tok3', pc: S.pc });
      assert.ok(overlay && overlay.kind === 'viewer', 'the viewer is still open after the reconnect');
      assert.equal(second.sent.filter((m) => m.t === 'screen.start').length, 1, 'the stream is asked for again on the new socket');

      // A deliberate stop from the viewer's own bar closes it and tells the computer.
      closeOverlay();
      assert.equal(overlay, null, 'a deliberate stop closes the viewer');
      assert.ok(second.sent.some((m) => m.t === 'screen.stop'), 'a deliberate stop tells the computer');

      // A disconnect from the computer's side is deliberate too.
      openViewer();
      const win2 = { tdRecv() {} };
      win2.contentWindow = win2;
      overlay.frame.contentWindow = win2;
      window.TDHost.ready('viewer', win2);
      assert.ok(overlay, 'the viewer opens again');
      second.drop(4002);
      assert.equal(overlay, null, 'a disconnect from the computer closes the viewer');
      assert.equal(S.paused, 'computer', 'and the page waits for Connect');
      assert.equal(unsubscribed, 0, 'a computer only away keeps the push subscription');
      assert.equal(cleared, 0, 'and its notifications');
      assert.equal(marks.filter((x) => x === false).length, 0, 'and is still marked as paired');

      // A removed pairing is deliberate too: Connect, open the viewer, then the 4001 close.
      reconnect();
      const third = WebSocket.last;
      third.open();
      third.receive({ t: 'welcome', token: 'tok4', pc: S.pc });
      openViewer();
      const win3 = { tdRecv() {} };
      win3.contentWindow = win3;
      overlay.frame.contentWindow = win3;
      window.TDHost.ready('viewer', win3);
      assert.ok(overlay, 'the viewer opens after Connect');
      // A removed pairing also stops what this device is sharing or hearing, not only the viewer.
      const stopped = [];
      const stream = (what) => ({ getTracks: () => [{ stop: () => stopped.push(what) }] });
      S.mic = { on: true, stream: stream('mic'), status: 'live' };
      S.cam = { on: true, stream: stream('cam'), status: 'live' };
      S.scr = { on: true, stream: stream('scr'), status: 'live' };
      S.listening = true;
      let audioClosed = false;
      lpc = { close: () => { audioClosed = true; } };
      third.drop(4001);
      assert.equal(overlay, null, 'a removed pairing closes the viewer');
      assert.equal(S.creds, null, 'and the page forgets the pairing');
      assert.equal(unsubscribed, 1, 'the push subscription is dropped');
      assert.equal(cleared, 1, 'shown notifications and the badge are cleared');
      assert.deepEqual(order, ['mark', 'unsubscribe', 'clear'], 'the worker hears first, then the subscription goes, then what was shown');
      assert.equal(marks.filter((x) => x === false).length, 1, 'and the service worker is told there is no pairing');
      assert.deepEqual(stopped.sort(), ['cam', 'mic', 'scr'], 'the camera, microphone and screen stop');
      assert.equal(audioClosed, true, 'the sound from the computer stops');
      assert.equal(S.listening, false, 'the page is no longer listening');

      // A forgotten socket is told nothing: the quiet stop sends no screen.stop.
      reconnect();
      const fourth = WebSocket.last;
      fourth.open();
      S.listening = true;
      lpc = { close() {} };
      fourth.receive({ t: 'forgotten' });
      assert.ok(!fourth.sent.some((m) => m.t === 'screen.stop'), 'a forgotten socket is told nothing');
      assert.equal(unsubscribed, 2, 'a page told it was forgotten drops its subscription too');
      assert.equal(cleared, 2, 'and its notifications');
      assert.equal(marks.filter((x) => x === false).length, 2, 'and marks itself unpaired');
    })();
  `;

  vm.runInNewContext(app.slice(0, start) + scenario + '\n})();', sandbox, { filename: 'web/app.js' });
}

run();
console.log('web-viewer-reconnect: the viewer survives an ordinary flap and closes on a deliberate stop');
