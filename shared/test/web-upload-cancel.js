// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// TwinDesk Web upload cancel: cancelling one of two active uploads aborts only that request, and
// only once, is not reported as a failure, and a real error is still shown.
// Run with: node shared/test/web-upload-cancel.js
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { webcrypto } = require('node:crypto');

const app = fs.readFileSync(path.join(__dirname, '../../web/app.js'), 'utf8');
const start = app.indexOf('  // ---------------------------------------------------------------- start\n');
assert.ok(start > 0, 'run the app definitions without starting pairing or network services');

// Appended after the app's own code, still inside its closure: the test drives the real upload code
// through these, with the page building and feedback left out.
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
  toast = (t) => { globalThis.__toasts.push(t); };
  haptic = () => { globalThis.__haptics++; };
  setBadge = () => {};
  cur = 'files';
  globalThis.__toasts = [];
  globalThis.__haptics = 0;
  globalThis.__td = {
    upload,
    BUILD,
    get uploads() { return S.uploads; },
    set creds(c) { S.creds = c; },
    set pc(p) { S.pc = p; },
    set conn(c) { S.conn = c; },
  };
`;

// An XMLHttpRequest the test sends, progresses, finishes or aborts by hand. abort() behaves like the
// browser's: it ends the request once, and a later tap on a finished request does nothing.
class XHR {
  static all = [];

  constructor() {
    this.upload = {};
    this.status = 0;
    this.aborts = 0;
    this.done = false;
    XHR.all.push(this);
  }

  open(method, url) { this.method = method; this.url = url; }

  send(body) { this.body = body; this.sent = true; }

  // A progress event already queued when the request was aborted is still delivered, as a browser
  // does: the upload code, not the fixture, must ignore it.
  progress(loaded) { if (this.upload.onprogress) this.upload.onprogress({ loaded }); }

  finish(status) {
    if (this.done) return;
    this.done = true;
    this.status = status;
    if (this.onloadend) this.onloadend();
  }

  abort() {
    if (this.done) return;
    this.done = true;
    this.aborts++;
    if (this.onabort) this.onabort();
    if (this.onloadend) this.onloadend();
  }
}

// A minimal element for rendering the real page builders: it keeps children and attributes, so a
// rendered Cancel button can be found and pressed.
class El {
  constructor(tag) {
    this.tag = tag;
    this.children = [];
    this.attrs = {};
    this.style = {};
    this.classList = { add() {}, remove() {}, toggle() {}, contains: () => false };
    this.hidden = false;
    this.disabled = false;
    this.textContent = '';
    this.value = '';
    this.scrollTop = 0;
    this.scrollHeight = 100;
    this.clientHeight = 100;
  }

  append(...kids) { for (const k of kids) if (k != null && k !== false) this.children.push(k); }

  replaceChildren(...kids) { this.children = kids.filter((k) => k != null && k !== false); }

  setAttribute(k, v) { this.attrs[k] = String(v); }

  getAttribute(k) { return this.attrs[k]; }

  addEventListener() {}

  removeEventListener() {}

  querySelector(sel) { return this.find((e) => matches(e, sel)) || new El('span'); }

  find(pred) {
    for (const c of this.children) {
      if (!(c instanceof El)) continue;
      if (pred(c)) return c;
      const hit = c.find(pred);
      if (hit) return hit;
    }
    return null;
  }
}

const matches = (e, sel) => sel.startsWith('.') && String(e.className || '').split(/\s+/).includes(sel.slice(1));

function harness() {
  XHR.all = [];
  const document = {
    documentElement: { classList: { toggle() {}, add() {}, remove() {} }, style: { setProperty() {} } },
    body: new El('body'),
    hidden: false,
    addEventListener: () => {},
    removeEventListener() {},
    getElementById: () => null,
    querySelectorAll: () => [],
    createElement: (tag) => new El(tag),
    createElementNS: (ns, tag) => new El(tag),
    fullscreenElement: null,
  };
  const storage = () => ({ getItem: () => null, setItem() {}, removeItem() {} });
  const context = {
    XMLHttpRequest: XHR,
    WebSocket: class { close() {} },
    URLSearchParams,
    TextEncoder,
    AbortController,
    crypto: webcrypto,
    performance: { now: () => 0 },
    document,
    location: new URL('https://localhost/'),
    history: { replaceState() {} },
    localStorage: storage(),
    sessionStorage: storage(),
    navigator: { userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', maxTouchPoints: 0 },
    window: { isSecureContext: true },
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    addEventListener() {},
    removeEventListener() {},
    fetch: async () => { throw new Error('offline'); },
    setTimeout: (fn, ms) => setTimeout(fn, ms),
    clearTimeout,
    setInterval: () => 0,
    clearInterval() {},
    requestAnimationFrame: () => {},
    console,
  };
  vm.createContext(context);
  vm.runInContext(app.slice(0, start) + HOOK + '})();', context, { filename: 'web/app.js' });
  context.__td.creds = { token: 'test-token' };
  context.__td.pc = { id: 'pc', name: 'Mac' };
  context.__td.conn = 'online';
  return { td: context.__td, toasts: context.__toasts, haptics: () => context.__haptics, document };
}

// Two uploads at once: cancel one, twice. Only its request is aborted, the other keeps sending,
// and a cancel is never a failure toast.
{
  const h = harness();
  h.td.upload([{ name: 'a.txt', size: 10 }, { name: 'b.txt', size: 20 }], true);
  assert.equal(XHR.all.length, 2, 'one request per file');
  assert.equal(h.td.uploads.size, 2, 'both uploads are active');
  const [a, b] = [...h.td.uploads.values()];
  const [xa, xb] = XHR.all;

  a.cancel();
  a.cancel(); // the row can still be tapped while it is going away
  assert.equal(xa.aborts, 1, 'the cancelled upload is aborted once');
  assert.equal(xb.aborts, 0, 'the other upload is untouched');
  assert.equal(h.td.uploads.size, 1, 'only the cancelled upload is gone');
  assert.ok([...h.td.uploads.values()].includes(b), 'the other upload stays');
  assert.deepEqual([...h.toasts], [], 'a user cancel is not a failure');
  assert.equal(h.haptics(), 0, 'a user cancel is not a success either');

  xa.progress(7);
  assert.equal(a.sent, 0, 'a progress event queued before the abort and delivered after it changes nothing');

  // The other request finishing with a real error is still shown.
  xb.finish(500);
  assert.equal(h.td.uploads.size, 0, 'a finished upload leaves the list');
  assert.deepEqual([...h.toasts], ['Could not send b.txt'], 'a real failure is still reported');
}

// A successful upload reports no error, and cancelling it afterwards does nothing.
{
  const h = harness();
  h.td.upload([{ name: 'c.txt', size: 5 }], true);
  const [x] = XHR.all;
  const [u] = [...h.td.uploads.values()];
  x.finish(200);
  assert.deepEqual([...h.toasts], [], 'a successful upload says nothing');
  assert.equal(h.haptics(), 1, 'a successful upload gives its haptic');
  u.cancel();
  assert.equal(x.aborts, 0, 'a finished upload cannot be aborted');
}

// A network failure ends with status 0: it is an error, not a quiet cancel.
{
  const h = harness();
  h.td.upload([{ name: 'lost.txt', size: 5 }], true);
  XHR.all[0].finish(0);
  assert.deepEqual([...h.toasts], ['Could not send lost.txt'], 'a network failure is still reported');
}

// The rendered Drop bubble's Cancel is that upload's own.
{
  const h = harness();
  h.td.upload([{ name: 'd.txt', size: 5 }], true, 'drop');
  const [x] = XHR.all;
  const page = h.document.createElement('div');
  h.td.BUILD.drop(page)();
  const b = page.find((e) => e.attrs && e.attrs['aria-label'] === 'Cancel d.txt');
  assert.ok(b, 'the Drop bubble has a named Cancel');
  b.onclick();
  assert.equal(x.aborts, 1, 'the rendered Drop Cancel aborts that upload');
  assert.equal(h.td.uploads.size, 0, 'and the upload leaves the list');
  assert.deepEqual([...h.toasts], [], 'and it is not a failure');
}

// The rendered Files send row's Cancel is that upload's own.
{
  const h = harness();
  h.td.upload([{ name: 'e.txt', size: 5 }], true);
  const [x] = XHR.all;
  const page = h.document.createElement('div');
  h.td.BUILD.files(page)();
  const b = page.find((e) => e.attrs && e.attrs['aria-label'] === 'Cancel e.txt');
  assert.ok(b, 'the Files sending row has a named Cancel');
  b.onclick();
  assert.equal(x.aborts, 1, 'the rendered Files Cancel aborts that upload');
  assert.equal(h.td.uploads.size, 0, 'and the upload leaves the list');
}

console.log('web-upload-cancel: one upload cancels alone, once, without a failure toast');
