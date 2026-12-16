// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Web page's views on a repeated state push: the same state a second time (a deep copy)
// writes nothing to the DOM, and a real change still reaches the screen. Run with
// node shared/test/web-refresh.js. WEB_VIEW=name[,name] runs only those views; WEB_APP=path
// points it at another copy of web/app.js (used to show it fails on the old code).
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const { webcrypto } = require('node:crypto');
const path = require('node:path');
const vm = require('node:vm');

const APP = process.env.WEB_APP || path.join(__dirname, '../../web/app.js');
const ONLY = process.env.WEB_VIEW || '';
const app = fs.readFileSync(APP, 'utf8');
const start = app.indexOf('  // ---------------------------------------------------------------- start\n');
assert.ok(start > 0, 'run the app definitions without starting pairing or network services');

// Counters: nodes made, nodes dropped by a rebuild, and each write that set a value a node
// already had (rewrote) or a new one (wrote): text, class, attribute, value, hidden, disabled,
// checked, a style property, a classList change.
const C = { made: 0, dropped: 0, rewrote: 0, wrote: 0, moved: 0 };
const count = (equal) => { if (equal) C.rewrote++; else C.wrote++; };

class Text {
  constructor(text) { this.text = String(text); this.parentNode = null; }
  get textContent() { return this.text; }
  set textContent(v) { v = String(v); count(this.text === v); this.text = v; }
}

class Element {
  constructor(tag) {
    this.tagName = String(tag).toUpperCase();
    this.children = [];
    this.parentNode = null;
    this._text = '';
    this._class = '';
    this._attrs = {};
    this._hidden = false; this._checked = false; this._disabled = false; this._value = '';
    this.dataset = {};
    this.scrollTop = 0; this.scrollHeight = 100; this.clientHeight = 100; this.offsetWidth = 100;
    this.open = false;
    C.made++;
    const self = this;
    this.classList = {
      add(c) { const s = new Set(self._class.split(' ').filter(Boolean)); if (s.has(c)) C.rewrote++; else { s.add(c); C.wrote++; } self._class = [...s].join(' '); },
      remove(c) { const s = new Set(self._class.split(' ').filter(Boolean)); if (!s.has(c)) C.rewrote++; else { s.delete(c); C.wrote++; } self._class = [...s].join(' '); },
      toggle(c, on) { const has = self._class.split(' ').includes(c); const want = on === undefined ? !has : !!on; if (want === has) C.rewrote++; else { C.wrote++; const s = new Set(self._class.split(' ').filter(Boolean)); if (want) s.add(c); else s.delete(c); self._class = [...s].join(' '); } return want; },
      contains(c) { return self._class.split(' ').includes(c); },
    };
    const store = { cssText: '', setProperty(k, v) { count(store[k] === v); store[k] = v; } };
    this.style = new Proxy(store, { set(t, k, v) { count(t[k] === v); t[k] = v; return true; }, get(t, k) { return t[k]; } });
  }
  get textContent() { return this.children.length ? this.children.map((n) => n.textContent).join('') : this._text; }
  set textContent(v) { v = String(v); count(this.textContent === v); this._text = v; this.children = []; }
  get className() { return this._class; }
  set className(v) { v = String(v); count(this._class === v); this._class = v; }
  get hidden() { return this._hidden; }
  set hidden(v) { v = !!v; count(this._hidden === v); this._hidden = v; }
  get checked() { return this._checked; }
  set checked(v) { v = !!v; count(this._checked === v); this._checked = v; }
  get disabled() { return this._disabled; }
  set disabled(v) { v = !!v; count(this._disabled === v); this._disabled = v; }
  get value() { return this._value; }
  set value(v) { v = String(v); count(this._value === v); this._value = v; }
  get firstChild() { return this.children[0]; }
  get lastChild() { return this.children[this.children.length - 1]; }
  setAttribute(k, v) { v = String(v); count(this._attrs[k] === v); this._attrs[k] = v; }
  getAttribute(k) { return this._attrs[k]; }
  removeAttribute(k) { delete this._attrs[k]; }
  append(...nodes) {
    for (const raw of nodes) {
      if (raw == null) continue;
      const n = raw instanceof Element || raw instanceof Text ? raw : new Text(raw);
      if (n instanceof Element) {
        if (n.parentNode === this) { C.moved++; this.children = this.children.filter((c) => c !== n); }
        else if (n.parentNode) { C.moved++; n.parentNode.children = n.parentNode.children.filter((c) => c !== n); }
      }
      n.parentNode = this;
      this.children.push(n);
    }
  }
  prepend(...nodes) { const kept = this.children; this.children = []; this.append(...nodes); this.children.push(...kept); }
  replaceChildren(...nodes) {
    const next = nodes.filter((n) => n != null).map((n) => (n instanceof Element || n instanceof Text ? n : new Text(n)));
    for (const old of this.children) if (old instanceof Element && !next.includes(old)) C.dropped++;
    if (active && this.contains(active) && !next.some((n) => n === active || (n instanceof Element && n.contains(active)))) active = null;
    this.children = [];
    this.append(...next);
  }
  remove() {
    if (active && this.contains(active)) active = null;
    if (this.parentNode) this.parentNode.children = this.parentNode.children.filter((c) => c !== this);
    this.parentNode = null;
  }
  addEventListener(n, f) { const m = listeners.get(this) || {}; (m[n] = m[n] || []).push(f); listeners.set(this, m); }
  removeEventListener() {}
  contains(n) { for (let x = n; x; x = x.parentNode) if (x === this) return true; return false; }
  closest(sel) { for (let x = this; x; x = x.parentNode) if (matches(x, sel)) return x; return null; }
  querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
  querySelectorAll(sel) {
    const out = [];
    const walk = (n) => { for (const c of n.children) { if (!(c instanceof Element)) continue; if (matches(c, sel)) out.push(c); walk(c); } };
    walk(this);
    return out;
  }
  focus() { active = this; }
  blur() { if (active === this) active = null; }
  select() {}
  setSelectionRange(s, e) { this.selectionStart = s; this.selectionEnd = e; }
  click() { if (this.onclick) this.onclick({}); }
  play() { return Promise.resolve(); }
  pause() {}
  close() { this.open = false; }
  showModal() { this.open = true; }
  requestFullscreen() { return Promise.resolve(); }
}
function matches(e, sel) {
  if (sel.startsWith('.')) return e._class.split(' ').includes(sel.slice(1));
  if (sel === '[data-k]') return e.dataset.k !== undefined;
  if (sel.startsWith('[')) { const m = /^\[data-k="(.*)"\]$/.exec(sel); return m ? e.dataset.k === m[1] : false; }
  return e.tagName.toLowerCase() === sel;
}
let active = null;
const listeners = new WeakMap();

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
    get activeElement() { return active; },
    createElement: (tag) => new Element(tag),
    createElementNS: (_, tag) => new Element(tag),
    createTextNode: (text) => new Text(text),
    getElementById: (id) => { if (!byId.has(id)) byId.set(id, new Element(id)); return byId.get(id); },
    querySelectorAll: () => [],
    addEventListener() {},
    hasFocus: () => true,
    exitFullscreen: () => Promise.resolve(),
  };
  const storage = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }; };
  const matchMedia = () => ({ matches: false, addEventListener() {} });
  const sandbox = {
    assert, console, document, C,
    window: { isSecureContext: true, addEventListener() {} },
    location: new URL('http://localhost:47870/'),
    navigator: { userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', maxTouchPoints: 0, standalone: false, clipboard: { writeText: async () => {} }, mediaDevices: { getDisplayMedia: async () => ({}) } },
    localStorage: storage(), sessionStorage: storage(),
    history: { replaceState() {} },
    crypto: webcrypto,
    URL, URLSearchParams, TextEncoder, TextDecoder, AbortController,
    matchMedia,
    getComputedStyle: () => ({ backgroundColor: '#ffffff' }),
    screen: { width: 800, height: 600, orientation: {} },
    devicePixelRatio: 2,
    performance: { now: () => Date.now() },
    fetch: async () => { throw new Error('offline'); },
    WebSocket: class {},
    setTimeout: setTimer, clearTimeout: clearTimer, setInterval: setTimer, clearInterval: clearTimer,
    requestAnimationFrame: (fn) => fn(),
    addEventListener() {},
    timers,
  };

  const scenario = `
    (() => {
      const ONLY = ${JSON.stringify(ONLY)};
      const done = [];
      const DC = (x) => (x === undefined ? x : JSON.parse(JSON.stringify(x)));
      const AT = 1766000000000;
      const text = (id) => built.get(id).el.textContent;
      const page = (id) => built.get(id).el;
      const zeros = () => { C.made = C.dropped = C.rewrote = C.wrote = C.moved = 0; };
      const measure = (name, setup, real) => {
        if (ONLY && !ONLY.split(',').includes(name)) return;
        setup(); show(name);
        zeros(); setup(); renderPage();
        assert.deepEqual([C.made, C.dropped, C.rewrote, C.wrote], [0, 0, 0, 0], name + ': an unchanged state push writes nothing');
        if (real) real();
        done.push(name);
      };

      S.creds = { id: 'dev', key: 'key', token: 'tok' };
      S.pc = { id: 'pc1', name: 'Test Mac', os: 'mac', version: '3.3.4', host: 'mac.local', port: 47870, ips: ['192.168.1.5'], control: true, media: true, extend: true, mount: true, cable: [], devices: [] };
      S.conn = 'online';
      S.serving = { name: 'Test Mac', version: '3.3.4', host: 'mac.local' };
      S.link = 'Wi-Fi';
      S.rtt = 12;
      S.unseen = 2;
      frame();

      const stream = (id, audio) => ({ id, getVideoTracks: () => [{ id }], getAudioTracks: () => (audio ? [{ id: 'au' }] : []) });
      const chat = () => [
        { id: 'm1', from: 'pc', kind: 'drop', text: 'hello there', at: AT - 1000 },
        { id: 'm2', from: 'phone', kind: 'drop', text: 'hi', at: AT - 500 },
        { id: 'f1', from: 'pc', kind: 'files', at: AT - 200, file: { name: 'report.pdf', size: 2048, fid: 'fa', got: 1024, saved: 0 } },
        { id: 'f2', from: 'phone', kind: 'files', at: AT - 100, file: { name: 'pic.png', size: 10, fid: 'fb', got: 10, saved: 0 } },
      ];
      const clip = () => ({ text: 'copied text', at: AT, from: 'pc', history: [
        { text: 'copied text', at: AT, from: 'pc' }, { text: 'older', at: AT - 9999, from: 'pc' }] });
      const notifs = () => [
        { id: 'n1', appName: 'Mail', title: 'Hi', body: 'Body one', at: AT },
        { id: 'n2', appName: 'Messages', title: 'Code 123456', body: 'Your code is 123456', at: AT - 10 },
      ];
      const screenState = () => ({ status: 'live', on: true, modes: ['mirror', 'extend'], mode: 'mirror', desktops: { displays: [{ id: 'd1', name: 'Main', primary: true, selectable: true, spaces: [1, 2], current: 0, count: 2 }], viewing: 'd1' }, displayPicker: true, desktopControl: true });

      measure('overview', () => {
        S.pc = DC({ id: 'pc1', name: 'Test Mac', os: 'mac', version: '3.3.4', host: 'mac.local', port: 47870, ips: ['192.168.1.5'], control: true, media: true, extend: true, mount: true, cable: [], devices: [] });
        S.devs = { can: { ring: true, lock: true, sleep: true, bluetooth: true, dnd: true }, state: { ringing: false, bluetooth: true, dnd: false } };
        S.media = { title: 'Song', artist: 'Artist', album: 'Album', playing: true, art: '' };
        S.clip = clip(); S.notifs = notifs(); S.chat = chat();
      }, () => {
        S.media = { title: 'New Song', artist: 'B', playing: false };
        S.clip = { text: 'fresh', at: AT + 1000, history: [] };
        renderPage();
        assert.ok(text('overview').includes('New Song'), 'overview shows a new track');
        assert.ok(text('overview').includes('fresh'), 'overview shows the new clipboard');
      });

      measure('connection', () => {
        S.pc = DC({ id: 'pc1', name: 'Test Mac', os: 'mac', version: '3.3.4', host: 'mac.local', port: 47870, ips: ['192.168.1.5'], control: true, cable: [] });
        S.peers = [{ id: 'pc1', name: 'Test Mac', ip: '192.168.1.5', port: 47870, host: 'mac.local', self: true }, { id: 'pc2', name: 'Other', ip: '192.168.1.6', port: 47870, host: 'other.local' }];
      }, () => {
        S.rtt = 30; renderPage();
        assert.ok(text('connection').includes('30 ms'), 'connection shows the new latency');
      });

      measure('receive', () => {
        S.pc = DC({ id: 'pc1', name: 'Test Mac', os: 'mac', version: '3.3.4', extend: true, control: true });
        S.screen = screenState(); S.picture = [1920, 1080];
      }, () => {
        S.picture = [800, 600]; S.screen = { ...screenState(), status: 'error: boom' };
        renderPage();
        assert.ok(text('receive').includes('800 × 600'), 'receive shows the new picture size');
        assert.ok(text('receive').includes('boom'), 'receive shows the new error');
      });

      measure('send', () => { S.scr = { on: true, status: 'live', stream: stream('a', true) }; }, () => {
        const video = page('send').querySelector('video');
        assert.ok(video, 'the preview video is there');
        S.scr = { on: true, status: 'connecting', stream: stream('b', false) };
        renderPage();
        assert.equal(page('send').querySelector('video'), video, 'the preview video is not replaced by a push');
        assert.equal(video.srcObject.id, 'b', 'the preview plays the new stream');
        assert.ok(text('send').includes('Connecting…'), 'send shows the new status');
        S.scr = { on: false, status: 'off', stream: null };
        renderPage();
        assert.ok(text('send').includes('Present to'), 'send shows the idle panel when stopped');
      });

      measure('remote', () => { S.remote = { allowed: true }; }, () => {
        S.remote = { allowed: false, why: 'Remote is off' }; renderPage();
        assert.ok(text('remote').includes('Remote is off'), 'remote shows the reason');
      });

      measure('clipboard', () => { S.clip = clip(); }, () => {
        S.clip = { text: 'newest', at: AT + 1000, history: [{ text: 'newest', at: AT + 1000, from: 'pc' }, { text: 'old', at: AT, from: 'pc' }] };
        renderPage();
        assert.ok(text('clipboard').includes('newest'), 'clipboard shows the new text');
        assert.ok(text('clipboard').includes('old'), 'clipboard shows its history');
      });

      measure('notifications', () => { S.notifs = notifs(); S.alerts = { notifs: true }; }, () => {
        const first = page('notifications').querySelector('[data-k="n2"]');
        assert.ok(first, 'the notification row is keyed');
        const code = first.querySelector('button');
        assert.ok(code, 'the code row has its Copy button');
        code.focus();
        S.notifs = [{ id: 'n3', appName: 'Calendar', title: 'New', body: '', at: AT + 10 }, ...S.notifs];
        renderPage();
        assert.ok(text('notifications').includes('Calendar'), 'notifications shows the new one');
        assert.equal(document.activeElement && document.activeElement.tagName, 'BUTTON', 'the focused button keeps the keyboard');
        assert.ok(document.activeElement.textContent.includes('Copy code'), 'and it is the same button');
      });

      measure('files', () => { S.chat = chat(); S.uploads = new Map([[1, { name: 'up.bin', size: 100, sent: 50, to: 'files' }]]); }, () => {
        S.chat = S.chat.map((x) => (x.id === 'f1' ? { ...x, file: { ...x.file, saved: AT } } : x));
        renderPage();
        assert.ok(text('files').includes('Saved'), 'files shows the saved file');
      });

      measure('drop', () => { S.chat = chat(); S.uploads = new Map(); }, () => {
        const ta = page('drop').querySelector('textarea');
        ta.value = 'half typed';
        S.chat = [...S.chat, { id: 'm3', from: 'pc', kind: 'drop', text: 'a new note', at: AT }];
        renderPage();
        assert.equal(page('drop').querySelector('textarea'), ta, 'the message box is not replaced');
        assert.equal(ta.value, 'half typed', 'a half-typed message stays');
        assert.ok(text('drop').includes('a new note'), 'drop shows the new message');
      });

      measure('mount', () => { S.mount = { on: true, host: 'mac.local', share: 'TwinDesk', user: 'me', password: 'pw', path: '/Users/me/Received', url: 'smb://mac.local/TwinDesk' }; }, () => {
        S.mount = { ...S.mount, user: 'other' }; renderPage();
        assert.ok(text('mount').includes('other'), 'mount shows the new user');
      });

      measure('sound', () => { S.listening = false; S.mic = { on: false, status: 'off', out: '' }; S.screen = screenState(); }, () => {
        S.listening = true; renderPage();
        assert.ok(text('sound').includes('Playing'), 'sound shows it is playing');
      });

      measure('camera', () => { S.cam = { on: true, status: 'live', facing: 'user', stream: stream('cam1') }; }, () => {
        const video = page('camera').querySelector('video');
        assert.ok(video, 'the camera preview is there');
        S.cam = { ...S.cam, stream: stream('cam2') };
        renderPage();
        assert.equal(page('camera').querySelector('video'), video, 'the camera preview is not replaced');
        assert.equal(video.srcObject.id, 'cam2', 'the preview shows the new stream');
      });

      measure('background', () => { S.alerts = { clip: true, notifs: true, preview: true, badge: true }; S.pc = DC({ id: 'pc1', name: 'Test Mac', os: 'mac', media: true }); S.push = true; }, () => {
        S.pc = { ...S.pc, media: false }; renderPage();
        assert.ok(text('background').includes('Connected to'), 'background shows the lock-screen fallback');
      });

      measure('shortcuts', () => { S.pc = DC({ id: 'pc1', name: 'Test Mac', os: 'mac', host: 'mac.local', port: 47870, ips: ['192.168.1.5'] }); }, () => {
        S.creds = { ...S.creds, token: 'tok2' }; renderPage();
        assert.ok(text('shortcuts').includes('tok2'), 'shortcuts shows the new link token');
        S.creds = { ...S.creds, token: 'tok' };
      });

      measure('general', () => {}, () => {
        localStorage.setItem('twindesk.web', JSON.stringify({ name: 'Renamed' }));
        renderPage();
        assert.equal(page('general').querySelector('input').value, 'Renamed', 'general shows the new device name');
        localStorage.setItem('twindesk.web', '{}');
      });

      measure('about', () => { S.pc = DC({ id: 'pc1', name: 'Test Mac', os: 'mac', version: '3.3.4' }); }, () => {
        S.pc = { ...S.pc, version: '9.9.9' }; renderPage();
        assert.ok(text('about').includes('9.9.9'), 'about shows the new version');
      });

      // Frame-level pieces.
      if (!ONLY || ONLY.split(',').includes('top')) {
        zeros(); topEl.update();
        assert.deepEqual([C.made, C.rewrote, C.wrote], [0, 0, 0], 'top: an unchanged update writes nothing');
        S.rtt = 42; topEl.update();
        assert.ok(topEl.textContent.includes('42 ms'), 'top shows the new latency');
        done.push('top');
      }
      if (!ONLY || ONLY.split(',').includes('nav')) {
        zeros(); renderNav();
        assert.deepEqual([C.made, C.dropped, C.rewrote, C.wrote], [0, 0, 0, 0], 'nav: an unchanged update writes nothing');
        const before = navEl.children.length;
        cur = 'sound'; renderNav();
        assert.equal(navEl.children.length, before, 'nav keeps its shape on a change');
        assert.ok(navEl.children[4].className.includes('on'), 'nav marks More for a page inside it');
        done.push('nav');
      }
      if (!ONLY || ONLY.split(',').includes('keepfocus')) {
        // The helper itself: a focused field with a selection and a scrolled box keep both.
        const box = el('div');
        box.scrollTop = 40;
        const field = el('input');
        field.dataset.k = 'field';
        box.append(field);
        field.focus();
        field.setSelectionRange(2, 4);
        keepFocus(box, () => {
          const again = el('input');
          again.dataset.k = 'field';
          box.replaceChildren(again);
          box.scrollTop = 0;
        });
        assert.equal(document.activeElement.dataset.k, 'field', 'keepFocus gives the keyboard back');
        assert.equal(document.activeElement.selectionStart, 2, 'keepFocus keeps the selection start');
        assert.equal(document.activeElement.selectionEnd, 4, 'keepFocus keeps the selection end');
        assert.equal(box.scrollTop, 40, 'keepFocus keeps the scroll');
        done.push('keepfocus');
      }

      return done.join(', ');
    })()
  `;

  const out = vm.runInNewContext(app.slice(0, start) + 'return (' + scenario + ');\n})();', sandbox, { filename: APP });
  console.log(`web-refresh: ${out} write nothing on an unchanged push, and a real change still shows`);
}

run();
