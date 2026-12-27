// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// TwinDesk Web socket liveness: a socket the browser still calls OPEN over a network that is gone
// (a phone slept, the Wi-Fi changed) must be declared dead after missed heartbeats, the page must
// stop saying Online, and a new socket must be dialed. Run with node shared/test/web-socket-liveness.js.
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { webcrypto } = require('node:crypto');

const app = fs.readFileSync(path.join(__dirname, '../../web/app.js'), 'utf8');
const start = app.indexOf('  // ---------------------------------------------------------------- start\n');
assert.ok(start > 0, 'run the app definitions without starting pairing or network services');

// Appended after the app's own code, still inside its closure: the test drives the real socket
// code through these, with the page-building and media side effects left out.
const HOOK = `
  frame = () => {};
  render = () => {};
  renderNav = () => {};
  renderPage = () => {};
  refresh = () => {};
  paintMedia = () => {};
  syncPush = () => {};
  takeShared = () => {};
  probeCable = async () => {};
  toast = () => {};
  haptic = () => {};
  setBadge = () => {};
  cur = 'about';
  globalThis.__td = {
    connect, send,
    get ws() { return ws; },
    get conn() { return S.conn; },
    set creds(c) { S.creds = c; },
    set pc(p) { S.pc = p; },
  };
`;

// A WebSocket the test opens, answers and closes by hand, and a clock with real timers on top of it.
class Socket {  static CONNECTING = 0;
  static OPEN = 1;
  static CLOSING = 2;
  static CLOSED = 3;
  static all = [];

  constructor(url) {
    this.url = url;
    this.readyState = 0;
    this.sent = [];
    this.closes = 0;
    Socket.all.push(this);
  }

  send(data) {
    if (this.readyState !== 1) throw new Error('send on a socket that is not open');
    this.sent.push(JSON.parse(data));
  }

  close() {
    if (this.readyState > 1) return;
    this.readyState = 3;
    this.closes++;
    if (this.onclose) this.onclose({ code: 1000 });
  }

  open() {
    this.readyState = 1;
    if (this.onopen) this.onopen();
  }

  message(m) {
    if (this.onmessage) this.onmessage({ data: JSON.stringify(m) });
  }
}

// A dead socket whose close() never delivers onclose: a browser can keep calling it OPEN until the
// handshake or TCP wait ends. The page must not depend on that callback to recover.
class StuckSocket extends Socket {
  close() {
    if (this.readyState > 1) return;
    this.readyState = 3;
    this.closes++;
  }
}

function harness(source, SocketClass = Socket) {
  Socket.all = [];
  let now = 1000;
  let nextId = 0;
  const timeouts = new Map();
  const intervals = new Map();
  const setTimeoutF = (fn, ms = 0) => { timeouts.set(++nextId, { fn, at: now + ms }); return nextId; };
  const clearTimeoutF = (id) => { timeouts.delete(id); };
  const setIntervalF = (fn, ms) => { const id = ++nextId; intervals.set(id, { fn, ms, next: now + ms }); return id; };
  const clearIntervalF = (id) => { intervals.delete(id); };
  // Run every timer due in the next ms milliseconds, in order, as a browser would.
  function tick(ms) {
    const end = now + ms;
    for (;;) {
      let best = null;
      for (const [id, t] of timeouts) if (t.at <= end && (!best || t.at < best.at)) best = { kind: 't', id, at: t.at, fn: t.fn };
      for (const [id, iv] of intervals) if (iv.next <= end && (!best || iv.next < best.at)) best = { kind: 'i', id, at: iv.next, fn: iv.fn };
      if (!best) break;
      now = best.at;
      if (best.kind === 't') timeouts.delete(best.id);
      else { const iv = intervals.get(best.id); iv.next += iv.ms; }
      best.fn();
    }
    now = end;
  }

  const document = {
    documentElement: { classList: { toggle() {}, add() {}, remove() {} }, style: { setProperty() {} } },
    body: { append() {}, classList: { toggle() {} } },
    hidden: false,
    addEventListener: (k, fn) => { document.listener = { ...(document.listener || {}), [k]: fn }; },
    removeEventListener() {},
    getElementById: () => null,
    querySelectorAll: () => [],
    createElement: () => ({ style: {}, classList: { toggle() {}, add() {}, remove() {} }, append() {}, setAttribute() {} }),
    createElementNS: () => ({ style: {}, classList: { toggle() {}, add() {}, remove() {} }, append() {}, setAttribute() {} }),
    fullscreenElement: null,
  };
  const storage = () => ({ getItem: () => null, setItem() {}, removeItem() {} });
  const listeners = {};
  const context = {
    WebSocket: SocketClass,
    URLSearchParams,
    TextEncoder,
    AbortController,
    crypto: webcrypto,
    performance: { now: () => now },
    document,
    location: new URL('https://localhost/'),
    history: { replaceState() {} },
    localStorage: storage(),
    sessionStorage: storage(),
    navigator: { userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', maxTouchPoints: 0 },
    window: { isSecureContext: true },
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    addEventListener: (k, fn) => { listeners[k] = fn; },
    removeEventListener() {},
    fetch: async () => { throw new Error('offline'); },
    setTimeout: setTimeoutF,
    clearTimeout: clearTimeoutF,
    setInterval: setIntervalF,
    clearInterval: clearIntervalF,
    requestAnimationFrame: () => {},
    console,
  };
  vm.createContext(context);
  vm.runInContext(source.slice(0, start) + HOOK + '})();', context, { filename: 'web/app.js' });
  return { td: context.__td, tick, document, listeners, clock: () => now };
}

// Pair the page and welcome the socket, as a real connection does after the computer's nonce.
function welcome(h) {
  h.td.creds = { id: 'dev', key: 'k', token: 't' };
  h.td.pc = { id: 'pc', name: 'Mac' };
  h.td.connect();
  const sock = Socket.all.at(-1);
  assert.ok(sock, 'connect dials a socket');
  sock.open();
  sock.message({ t: 'welcome', token: 't2', pc: { id: 'pc', name: 'Mac' } });
  assert.equal(h.td.conn, 'online', 'a welcomed socket is online');
  return sock;
}

// Three heartbeats with no answer: the socket is closed, the page leaves Online, and a retry dials.
{
  const h = harness(app);
  const sock = welcome(h);
  const pings = () => sock.sent.filter((m) => m.t === 'ping').length;
  h.tick(15000);
  assert.ok(sock.closes > 0, 'the silent socket is closed after the deadline');
  assert.notEqual(h.td.conn, 'online', 'the page stops saying Online');
  h.tick(1000);
  assert.equal(Socket.all.length, 2, 'onclose retries with a new socket');
  assert.ok(pings() >= 3, 'it pinged each heartbeat before giving up');
}

// A dead socket whose close() never delivers onclose (the browser still calls it OPEN until the
// handshake or TCP wait ends): the page must leave Online and redial anyway, promptly, and a late
// onclose must not dial a second time.
{
  const h = harness(app, StuckSocket);
  const sock = welcome(h);
  const pings = () => sock.sent.filter((m) => m.t === 'ping').length;
  h.tick(15000);
  assert.ok(sock.closes > 0, 'the silent socket is closed after the deadline');
  assert.notEqual(h.td.conn, 'online', 'the page stops saying Online with no onclose');
  h.tick(1000);
  assert.equal(Socket.all.length, 2, 'a new socket is dialed without waiting for onclose');
  assert.ok(pings() >= 3, 'it pinged each heartbeat before giving up');
  if (sock.onclose) sock.onclose({ code: 1006 });
  h.tick(10000);
  assert.equal(Socket.all.length, 2, 'a late onclose after the direct reconnect is a no-op');
}

// An answered heartbeat keeps the socket: no false deadline while pongs arrive.
{
  const h = harness(app);
  const sock = welcome(h);
  for (let i = 0; i < 5; i++) { h.tick(10000); sock.message({ t: 'pong', at: h.clock() }); }
  assert.equal(sock.closes, 0, 'an answered socket is not closed');
  assert.equal(h.td.conn, 'online');
}

// A hidden page's throttled timers are not evidence of death; waking probes once and then decides.
{
  const h = harness(app);
  const sock = welcome(h);
  h.document.hidden = true;
  h.tick(60000);
  assert.equal(sock.closes, 0, 'a hidden page does not call its socket dead');
  h.document.hidden = false;
  h.document.listener.visibilitychange();
  h.tick(5000);
  assert.ok(sock.closes > 0, 'one unanswered heartbeat after waking declares it dead');
}

// Network changes need not line up with the periodic heartbeat.
{
  const h = harness(app, StuckSocket);
  const sock = welcome(h);
  h.tick(100);
  h.listeners.online();
  const changed = h.clock();
  h.tick(4999);
  assert.equal(sock.closes, 0);
  while (Socket.all.length === 1 && h.clock() - changed < 11000) h.tick(1);
  assert.equal(h.clock() - changed, 5800, 'retry after one probe and the normal backoff');
}

// A replacement socket starts its own clock: the heartbeat that belonged to the dropped socket must
// not declare the new one dead on its next tick, before that socket is welcomed.
{
  const h = harness(app);
  const dead = welcome(h);
  h.tick(15000);
  assert.ok(dead.closes > 0, 'the silent socket is dropped');
  h.tick(1000);
  const fresh = Socket.all.at(-1);
  assert.notEqual(fresh, dead, 'the close dials a replacement');
  fresh.open();
  h.tick(5000);
  assert.equal(fresh.closes, 0, 'the replacement is not closed for the old socket’s missed heartbeats');
  fresh.message({ t: 'welcome', token: 't3', pc: { id: 'pc', name: 'Mac' } });
  h.tick(5000);
  assert.equal(fresh.closes, 0, 'the welcomed replacement keeps its own heartbeat');
}

// The mutation: with the deadline gone, the same scenario keeps the dead socket and stays Online.
// If the deadline is ever removed from the app, this replace stops matching and the test fails.
const DEADLINE = /const DEAD_MS = \d+;/;
assert.match(app, DEADLINE, 'the deadline constant is still in web/app.js');
{
  const h = harness(app.replace(DEADLINE, 'const DEAD_MS = 1e9;'));
  const sock = welcome(h);
  h.tick(15000);
  assert.equal(sock.closes, 0, 'without the deadline the socket is never closed');
  assert.equal(h.td.conn, 'online', 'without the deadline the page keeps saying Online');
}

// The mutation: a silent drop that only closes and waits for onclose. A stuck socket then never
// reconnects, so the prompt-redial case above turns red. If the direct path is removed from the
// app, this replace stops matching and the test fails.
const DIRECT = /\n    lostSocket\(dead, 1006, true\);/;
assert.match(app, DIRECT, 'the direct reconnect is still in web/app.js');
{
  const h = harness(app.replace(DIRECT, ''), StuckSocket);
  welcome(h);
  h.tick(15000);
  h.tick(1000);
  assert.equal(Socket.all.length, 1, 'waiting for onclose leaves a stuck socket unreconnected');
}

console.log('web-socket-liveness: a silently dead socket is detected, surfaced and redialed');
