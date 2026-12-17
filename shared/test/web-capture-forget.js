// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Work started under one pairing that finishes under another: a push subscription
// must not follow the new computer's key, and Save All must not download the old
// files under the new token. Run with node shared/test/web-capture-forget.js.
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
  click() { clicks.push(this); }
  play() { return Promise.resolve(); }
  pause() {}
  close() { this.open = false; }
  showModal() { this.open = true; }
  requestFullscreen() { return Promise.resolve(); }
}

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

const clicks = [];

function sandbox() {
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
  return {
    assert, console, document,
    window: { isSecureContext: true, addEventListener() {} },
    location: new URL('http://localhost:47870/'),
    navigator: { userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', maxTouchPoints: 0, standalone: false, clipboard: { writeText: async () => {} } },
    localStorage: storage(),
    sessionStorage: storage(),
    history: { replaceState() {} },
    crypto: webcrypto,
    URL, URLSearchParams, TextEncoder, TextDecoder, AbortController, File, Blob, btoa, atob,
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
    Notification: { permission: 'granted', requestPermission: async () => 'granted' },
    timers,
    clicks,
  };
}

async function run(scenario) {
  clicks.length = 0;
  const box = sandbox();
  vm.runInNewContext(app.slice(0, start) + `globalThis.done = (async () => {\n${scenario}\n})();\n})();`, box, { filename: 'web/app.js' });
  await box.done;
}

async function main() {
  // Push: the subscription is made for the pairing at the start, never for a later one.
  await run(`
    S.creds = { id: 'dev', key: 'key', token: 'tok' };
    S.pc = { id: 'pc1', name: 'Test Mac', vapid: 'old-key' };
    S.secure = true;
    navigator.serviceWorker = {};
    window.PushManager = function () {};
    const sock = { readyState: 1, sent: [], send(d) { this.sent.push(JSON.parse(d)); } };
    ws = sock;

    const keyBytes = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), (c) => c.charCodeAt(0));
    const sub = (vapid, onUnsub) => {
      const s = { options: { applicationServerKey: keyBytes(vapid) }, unsubscribed: false, toJSON: () => ({ endpoint: 'e:' + vapid }) };
      s.unsubscribe = async () => { s.unsubscribed = true; if (onUnsub) onUnsub(); return true; };
      return s;
    };
    const reg = {
      pushManager: {
        current: null,
        made: 0,
        async getSubscription() { return this.current; },
        async subscribe() { this.made++; return sub('old-key'); },
      },
    };
    swReg = reg;
    const pushed = () => sock.sent.filter((m) => m.t === 'push.sub').length;

    // A new pairing while the other key's unsubscribe waits: nothing of the new one is touched.
    {
      const fresh = sub('new-key');
      const old = sub('otherkey', () => {
        S.creds = { id: 'dev', key: 'key', token: 'tok2' };
        S.pc = { id: 'pc2', name: 'Other Mac', vapid: 'new-key' };
        reg.pushManager.current = fresh;
      });
      reg.pushManager.current = old;
      const r = await subscribe(false);
      assert.equal(r, false, 'a replaced pairing during unsubscribe returns false');
      assert.equal(reg.pushManager.made, 0, 'and subscribes nothing');
      assert.equal(fresh.unsubscribed, false, 'and leaves the new pairing\\'s subscription alone');
      assert.equal(pushed(), 0, 'and sends no push.sub');
    }

    // Forgot while the other key's unsubscribe waits.
    {
      S.creds = { id: 'dev', key: 'key', token: 'tok' };
      S.pc = { id: 'pc1', name: 'Test Mac', vapid: 'old-key' };
      const old = sub('otherkey', () => { S.creds = null; S.pc = null; reg.pushManager.current = null; });
      reg.pushManager.current = old;
      const r = await subscribe(false);
      assert.equal(r, false, 'a forgotten pairing during unsubscribe returns false');
      assert.equal(reg.pushManager.made, 0, 'and subscribes nothing');
      assert.equal(pushed(), 0, 'and sends no push.sub');
    }

    // The pairing goes while the new subscription is being made: it is taken back.
    {
      S.creds = { id: 'dev', key: 'key', token: 'tok' };
      S.pc = { id: 'pc1', name: 'Test Mac', vapid: 'old-key' };
      let made;
      reg.pushManager.current = null;
      reg.pushManager.subscribe = async () => { made = sub('old-key'); S.creds = null; return made; };
      const r = await subscribe(false);
      assert.equal(r, false, 'a pairing gone while subscribing returns false');
      assert.equal(made.unsubscribed, true, 'and takes the new subscription back');
      assert.equal(pushed(), 0, 'and sends no push.sub');
    }

    // Unchanged: subscribes and tells the computer.
    {
      S.creds = { id: 'dev', key: 'key', token: 'tok' };
      S.pc = { id: 'pc1', name: 'Test Mac', vapid: 'old-key' };
      reg.pushManager.current = null;
      reg.pushManager.subscribe = async () => sub('old-key');
      const r = await subscribe(false);
      assert.equal(r, true, 'an unchanged pairing subscribes');
      assert.equal(pushed(), 1, 'and sends push.sub');
    }
  `);

  // Save All: the token at the tap, not the one a timer fires under.
  await run(`
    S.creds = { id: 'dev', key: 'key', token: 'tok' };
    S.pc = { id: 'pc1', name: 'Test Mac' };
    S.conn = 'online';
    const item = (n, fid) => ({ id: 'm' + n, kind: 'files', from: 'pc', at: Date.now(), file: { fid, name: fid + '.bin', size: 10, got: 10, saved: 0 } });
    const find = (n, f) => {
      if (!n || typeof n !== 'object' || !Array.isArray(n.children)) return null;
      if (f(n)) return n;
      for (const c of n.children) { const r = find(c, f); if (r) return r; }
      return null;
    };
    const draw = (items) => {
      S.chat = items;
      const page = document.createElement('div');
      BUILD.files(page);
      return find(page, (n) => n.tag === 'button' && n.textContent === 'Save All');
    };
    const fire = () => { for (const t of timers.slice()) if (t.live) t.fn(); };

    // A replaced pairing: its token is not the one these files were listed under.
    const replaced = draw([item(1, 'f1'), item(2, 'f2')]);
    assert.ok(replaced, 'Save All is drawn for two waiting files');
    timers.length = 0; clicks.length = 0;
    await replaced.onclick();
    assert.equal(timers.length, 2, 'one timer per waiting file');
    S.creds = { id: 'dev', key: 'key', token: 'tok2' };
    fire();
    assert.equal(clicks.length, 0, 'a changed token clicks no download');

    // The pairing forgotten before the timer fires.
    const forgotten = draw([item(3, 'f3'), item(4, 'f4')]);
    timers.length = 0; clicks.length = 0;
    await forgotten.onclick();
    S.creds = null;
    fire();
    assert.equal(clicks.length, 0, 'a forgotten pairing clicks no download');

    // Unchanged: both download under the token at the tap.
    S.creds = { id: 'dev', key: 'key', token: 'tok' };
    const kept = draw([item(5, 'f5'), item(6, 'f6')]);
    timers.length = 0; clicks.length = 0;
    await kept.onclick();
    fire();
    assert.equal(clicks.length, 2, 'an unchanged pairing clicks both downloads');
    assert.ok(clicks.every((a) => String(a.href).includes('t=tok')), 'under the token at the tap');

    // The phone share path fetches nothing more once the pairing changed.
    ME.mobile = true;
    let shared = 0;
    navigator.canShare = () => true;
    navigator.share = async () => { shared++; };
    const fetched = [];
    globalThis.fetch = async (u) => {
      fetched.push(u);
      if (fetched.length === 1) S.creds = { id: 'dev', key: 'key', token: 'tok2' };
      return { blob: async () => new Blob(['x']) };
    };
    S.creds = { id: 'dev', key: 'key', token: 'tok' };
    const phone = draw([item(7, 'f7'), item(8, 'f8')]);
    await phone.onclick();
    assert.equal(fetched.length, 1, 'the share path stops fetching once the pairing changed');
    assert.ok(fetched[0].includes('t=tok'), 'the fetch it did was under the token at the tap');
    assert.equal(shared, 0, 'and it shares nothing');
  `);

  console.log('web-capture-forget: work started under one pairing does not finish under another');
}

main().catch((e) => { console.error(e); process.exit(1); });
