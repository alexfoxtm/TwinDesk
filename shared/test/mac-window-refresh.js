// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Mac window's rooms, each rendered twice with the same state (a deep copy the second time):
// the second push must create no node, drop none, and rewrite no value a node already had. The
// main process pushes the whole state often, and a room that rebuilds or rewrites on an unchanged
// push loses the keyboard focus, a selection, an open menu or a scroll position in it.
// Every script of mac/control.html is loaded, in its order, into one synthetic DOM that counts
// the writes; each tab registers itself as the window boots. No Electron, no device.
// Run: node shared/test/mac-window-refresh.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const REPO = path.resolve(__dirname, '../..');

// The scripts mac/control.html loads, in its order, with modload's data-src written out and
// ui-start.js (the shell that boots the window) left out: this builds the tabs, not the chrome.
const SCRIPTS = [
  'shared/lang/en.js', 'shared/i18n.js', 'mac/i18n.js', 'shared/protocol.js', 'mac/control.js',
  'shared/ui-kinds.js', 'shared/modules.js', 'shared/app-font.js', 'shared/ui-look.js', 'shared/otp.js', 'shared/qr.js',
  'shared/ui-nowplaying.js', 'shared/ui-connection-doctor.js', 'shared/ui-meshmgr.js',
  'mac/ui-overview.js', 'mac/ui-display.js', 'mac/ui-display-pc.js', 'shared/kvm-geom.js', 'shared/kvm-map-ui.js',
  'shared/cursor-portals.js', 'shared/ui-cursor-portals.js', 'mac/ui-cursor.js', 'shared/ui-modmap.js', 'mac/ui-keyboard.js',
  'shared/ui-share-lists.js', 'shared/ui-new.js', 'shared/ui-shelf.js', 'shared/ui-feed.js', 'shared/timeline.js',
  'shared/ui-timeline.js', 'mac/ui-clipboard.js', 'shared/timeline-receipts.js', 'shared/ui-mic.js', 'shared/ui-sound-mix.js',
  'mac/ui-audio.js', 'shared/ui-pads.js', 'shared/ui-camera.js', 'shared/ui-remote.js',
  'shared/deck-model.js', 'shared/deck-catalog.js', 'shared/deck-icons.js', 'shared/ui-deck.js',
  'mac/ui-terminal.js', 'mac/ui-notifs.js', 'shared/ui-localsend.js', 'shared/ui-drive.js', 'shared/ui-outbox.js',
  'mac/ui-files.js', 'mac/ui-mount.js', 'shared/ui-rezume.js', 'mac/ui-apps.js', 'shared/ui-adbqr.js', 'shared/ui-adb.js',
  'shared/ui-qrpair.js', 'shared/ui-device-parts.js', 'shared/ui-device-pc.js', 'shared/ui-device-android.js',
  'shared/ui-device-tv.js', 'shared/ui-device-ios.js', 'shared/ui-mirror.js', 'shared/ui-ios-screen.js', 'shared/ui-ios-sign.js',
  'shared/ui-engines.js', 'shared/ui-modules.js', 'shared/ui-history.js', 'shared/clipact.js', 'shared/ui-notifrules.js',
  'shared/ui-arrange.js', 'shared/search-index.js', 'shared/pinyin.js', 'shared/ui-search.js', 'shared/ui-relay.js',
  'mac/ui-general.js', 'shared/ui-editions.js', 'shared/ui-feedback.js', 'mac/ui-about.js', 'mac/ui-setup.js',
  'shared/feature-art.js', 'shared/mesh-intro.js', 'mac/ui-multi.js', 'shared/ui-hub.js', 'shared/contact-search.js',
  'shared/ui-calls.js', 'shared/ui-messages.js', 'shared/ui-media.js', 'shared/ui-pfiles.js', 'shared/pairpop.js',
  'shared/ui-updater-modal.js', 'shared/ui-web.js', 'shared/ui-drop.js', 'shared/ui-tour.js', 'shared/ui-away.js',
  'shared/aurora-shell.js',
];

// A state with a connected computer and the settings every room reads. The second push is a deep
// copy of it, so a room that compares by identity (instead of by value) is caught.
const STATE = {
  macName: 'Mac', macId: 'local', fp: 'aa:bb', version: '3.3.4', addresses: ['192.0.2.10'],
  client: { id: 'peer-1', name: 'Work Mac', os: 'mac', transport: 'lan', rttMs: 12, version: '3.3.4', capabilities: {} },
  serverError: null, paired: [], found: [],
  input: { where: 'home', message: '' }, pairing: null,
  permissions: { screen: 'granted', accessibility: true, inputMonitoring: true, camera: 'granted', microphone: 'granted', notifications: 'granted', localNetwork: true, location: 'granted' },
  helper: { running: true }, discovery: { on: true, error: '', localNetwork: true },
  connect: { busy: false, message: '', error: false },
  guest: { status: { state: 'idle', message: '' }, hosts: [], pairing: null },
  sharing: { screen: true, input: true, files: true, clipboard: true, audio: true, notifs: true, displays: [], virtual: { active: false }, pace: 'fast', bitrateMbps: 20, streamMaxHeight: 1080 },
  streamInput: true, displayMode: 'extend', stream: {},
  clipboard: { sync: true, images: true, history: [{ text: 'hello', at: 1700000000000, dir: 'in' }] },
  audio: { send: true, receive: true, peerAccepts: true, sending: { status: 'live' }, receiving: { status: 'live' } },
  phone: { nearby: [], settings: {}, connected: null, top: [], assets: 0, bridge: { state: 'idle' } },
  phoneMedia: null, camera: { on: false }, vcam: { checked: true, supported: true },
  papps: { apps: [], windows: [], launch: {} }, apps: { list: [], launched: [] }, terminal: { toPc: {} },
  files: { clip: {}, incoming: [], sending: [], receiving: [], recent: [], sent: [], defaultFolder: '/Users/test/Downloads', folders: [] },
  notifs: { history: [], apps: [], receive: true, send: true }, smb: {},
  about: { app: { name: 'TwinDesk', version: '3.3.4' }, pc: {} }, hub: { connected: false }, updates: {},
  net: { radio: 'on', ble: true, blePc: true, bleWifiOff: false, fallback: true, tailscale: true, tailnet: ['100.1.1.1'], relay: null },
  mount: { state: 'idle' }, wake: { peers: {}, womp: true }, mesh: {}, peers: [],
  web: { cfg: {}, devices: [] }, localsend: { cfg: {}, peers: [], offers: [], transfers: [] },
  look: { style: 'glass', theme: 'dark', accent: '#007aff', font: 'system', bigText: false },
  modules: { off: [] },
  app: { version: '3.3.4', openAtLogin: false, proximityLock: false, lockTogether: false, hud: true, keepPinging: false, inputProtocol: 'udp', keepAwake: true },
  ui: { tab: 'general', overview: {}, setupDone: true },
  engines: { input: { rttMs: 3 } }, helperStatus: {}, localApi: null,
  display: { displays: [], selected: null }, cursor: {}, keyboard: {}, history: {}, hubState: {},
};

// A synthetic DOM that counts the writes a render makes: nodes created and removed, and every
// write that sets a value a node already had (text, attribute, value, hidden, disabled, checked,
// style property).
function createDom() {
  class Node {}
  const counters = { on: false, created: 0, removed: 0, redundant: [] };
  const note = (tag, what, value) => { if (counters.on) counters.redundant.push({ tag, what, value: String(value) }); };
  const document = { activeElement: null };

  function classListOf(n) {
    return {
      add(...cs) { for (const c of cs) n._class.add(c); },
      remove(...cs) { for (const c of cs) n._class.delete(c); },
      toggle(c, force) {
        const on = force === undefined ? !n._class.has(c) : !!force;
        if (on) n._class.add(c); else n._class.delete(c);
        return on;
      },
      contains(c) { return n._class.has(c); },
      replace(a, b) { n._class.delete(a); n._class.add(b); },
      item: (i) => [...n._class][i],
      get length() { return n._class.size; },
    };
  }

  function el(tag, ns) {
    if (counters.on) counters.created++;
    const n = {
      tag, tagName: String(tag).toUpperCase(), namespaceURI: ns || 'http://www.w3.org/1999/xhtml',
      _children: [], parentNode: null, ownerDocument: document, nodeType: 1,
      attrs: Object.create(null), dataset: {}, _class: new Set(), _style: {},
      _text: '', _value: '', _title: '', _hidden: false, _disabled: false, _checked: false,
      _innerHTML: '', listeners: new Map(),
      scrollTop: 0, scrollLeft: 0, scrollHeight: 0, clientHeight: 0, offsetWidth: 0, offsetHeight: 0,
      onclick: null, onchange: null, oninput: null, onkeydown: null, onkeyup: null, onfocus: null, onblur: null,
      onpointerdown: null, onpointerup: null, onpointermove: null, onwheel: null,
    };
    Object.defineProperty(n, 'childNodes', { get: () => n._children });
    // Read-only, as in a browser: a script that assigns children (instead of using append,
    // replaceChildren, ...) must fail here, not pass and break in the window.
    Object.defineProperty(n, 'children', { get: () => n._children });
    Object.defineProperty(n, 'parentElement', { get: () => (n.parentNode && n.parentNode.tag ? n.parentNode : null) });
    Object.defineProperty(n, 'firstChild', { get: () => n._children[0] || null });
    Object.defineProperty(n, 'lastChild', { get: () => n._children[n._children.length - 1] || null });
    Object.defineProperty(n, 'firstElementChild', { get: () => n._children.find((c) => c && c.tag) || null });
    Object.defineProperty(n, 'isConnected', { get: () => { let p = n; while (p.parentNode) p = p.parentNode; return p === document.documentElement || p === document.body; } });
    Object.defineProperty(n, 'classList', { get: () => classListOf(n) });
    // tabIndex reflects the tabindex attribute, as in a browser (a button with none reads 0).
    Object.defineProperty(n, 'tabIndex', {
      get: () => (n.attrs.tabindex === undefined ? (n.tag === 'button' || n.tag === 'input' || n.tag === 'select' || n.tag === 'textarea' || n.tag === 'a' ? 0 : -1) : Number(n.attrs.tabindex)),
      set: (v) => { n.attrs.tabindex = String(Number(v) || 0); },
    });
    Object.defineProperty(n, 'className', {
      get: () => [...n._class].join(' '),
      set(v) { n._class = new Set(String(v || '').split(/\s+/).filter(Boolean)); const c = [...n._class].join(' '); if (c) n.attrs.class = c; else delete n.attrs.class; },
    });
    Object.defineProperty(n, 'textContent', {
      get: () => (n._children.length ? n._children.map((c) => (c && c.tag ? c.textContent : String(c))).join('') : n._text),
      set(v) {
        v = String(v == null ? '' : v);
        if (counters.on) {
          if (!n._children.length && v === n._text) note(tag, 'text', v);
          counters.removed += n._children.length;
        }
        n._children.length = 0;
        n._text = v;
      },
    });
    Object.defineProperty(n, 'innerHTML', {
      get: () => n._innerHTML,
      set(v) {
        v = String(v == null ? '' : v);
        if (counters.on) {
          if (v === n._innerHTML) note(tag, 'innerHTML', v);
          counters.removed += n._children.length;
        }
        n._children.length = 0;
        n._innerHTML = v;
      },
    });
    Object.defineProperty(n, 'value', {
      get: () => n._value,
      set(v) { v = String(v == null ? '' : v); if (counters.on && n._value === v) note(tag, 'value', v); n._value = v; },
    });
    Object.defineProperty(n, 'title', {
      get: () => n._title,
      set(v) { v = String(v == null ? '' : v); if (counters.on && n._title === v) note(tag, 'title', v); n._title = v; },
    });
    Object.defineProperty(n, 'hidden', {
      get: () => n._hidden,
      set(v) { v = !!v; if (counters.on && n._hidden === v) note(tag, 'hidden', v); n._hidden = v; },
    });
    Object.defineProperty(n, 'disabled', {
      get: () => n._disabled,
      set(v) { v = !!v; if (counters.on && n._disabled === v) note(tag, 'disabled', v); n._disabled = v; },
    });
    Object.defineProperty(n, 'checked', {
      get: () => n._checked,
      set(v) { v = !!v; if (counters.on && n._checked === v) note(tag, 'checked', v); n._checked = v; },
    });
    Object.defineProperty(n, 'selected', {
      get: () => !!n._selected,
      set(v) { v = !!v; if (counters.on && !!n._selected === v) note(tag, 'selected', v); n._selected = v; },
    });
    Object.defineProperty(n, 'style', {
      get: () => {
        const s = n._style;
        s.setProperty = (k, v) => { v = String(v); if (counters.on && s[k] === v) note(tag, k, v); s[k] = v; };
        s.removeProperty = (k) => { delete s[k]; };
        s.getPropertyValue = (k) => s[k] || '';
        return s;
      },
      set: (v) => {
        if (v && typeof v === 'object') Object.assign(n._style, v);
        else for (const [k, val] of String(v || '').split(';').map((x) => x.split(':')).filter((x) => x.length === 2)) n._style[k.trim()] = val.trim();
      },
    });
    Object.defineProperty(n, 'options', { get: () => n._children.filter((c) => c && c.tag === 'option') });
    Object.defineProperty(n, 'nodeValue', { get: () => n._text, set: (v) => { n._text = String(v); } });

    Object.assign(n, {
      setAttribute(k, v) {
        v = String(v);
        if (counters.on && n.attrs[k] === v) note(tag, k, v);
        n.attrs[k] = v;
        if (k === 'class') n._class = new Set(v.split(/\s+/).filter(Boolean));
        if (k === 'value') n._value = v;
        if (k === 'hidden') n._hidden = true;
      },
      getAttribute(k) { return n.attrs[k] === undefined ? null : n.attrs[k]; },
      removeAttribute(k) { delete n.attrs[k]; },
      hasAttribute(k) { return n.attrs[k] !== undefined; },
      toggleAttribute(k, force) {
        const has = n.attrs[k] !== undefined;
        const on = force === undefined ? !has : !!force;
        if (on) n.attrs[k] = ''; else delete n.attrs[k];
        return on;
      },
      getAttributeNames() { return Object.keys(n.attrs); },
      append(...cs) {
        for (const c of cs) {
          if (c == null || c === false) continue;
          if (typeof c === 'object') { if (c.parentNode) c.remove(); c.parentNode = n; }
          n._children.push(c);
        }
      },
      appendChild(c) { n.append(c); return c; },
      prepend(...cs) {
        const items = cs.filter((c) => c != null && c !== false);
        for (const c of items) if (c && c.tag) c.parentNode = n;
        n._children.unshift(...items);
      },
      insertBefore(c, ref) {
        if (c && c.tag) c.parentNode = n;
        const i = ref ? n._children.indexOf(ref) : -1;
        if (i < 0) n._children.push(c); else n._children.splice(i, 0, c);
        return c;
      },
      replaceChildren(...cs) {
        if (counters.on) counters.removed += n._children.filter((c) => c && c.tag).length;
        const items = cs.filter((c) => c != null && c !== false);
        for (const c of n._children) if (c && c.tag) c.parentNode = null;
        n._children = items;
        for (const c of items) if (c && c.tag) c.parentNode = n;
      },
      replaceWith(...cs) {
        const p = n.parentNode;
        if (!p) return;
        const i = p._children.indexOf(n);
        p._children.splice(i, 1, ...cs);
        n.parentNode = null;
      },
      removeChild(c) {
        const i = n._children.indexOf(c);
        if (i >= 0) { n._children.splice(i, 1); if (c && c.tag) c.parentNode = null; }
        return c;
      },
      remove() { if (n.parentNode) n.parentNode.removeChild(n); },
      contains(c) { for (let p = c; p; p = p.parentNode) if (p === n) return true; return false; },
      cloneNode(deep) {
        const c = el(tag, ns);
        Object.assign(c.attrs, n.attrs);
        c._text = n._text; c._value = n._value; c._title = n._title; c._hidden = n._hidden;
        c._disabled = n._disabled; c._checked = n._checked; c._class = new Set(n._class);
        if (deep) for (const k of n._children) c._children.push(k && k.tag ? k.cloneNode(true) : k);
        return c;
      },
      matches(sel) { return matchSel(n, sel); },
      closest(sel) { for (let p = n; p && p.tag; p = p.parentNode) if (matchSel(p, sel)) return p; return null; },
      querySelector(sel) { return find(n, sel, true); },
      querySelectorAll(sel) { return find(n, sel, false); },
      getElementsByTagName(t) { return find(n, t, false, 'tag'); },
      focus() { document.activeElement = n; if (n.onfocus) n.onfocus({ type: 'focus', target: n }); },
      blur() { if (document.activeElement === n) document.activeElement = null; },
      click() { if (n.onclick) n.onclick({ type: 'click', target: n, button: 0, preventDefault() {}, stopPropagation() {} }); n.dispatchEvent({ type: 'click', target: n }); },
      scrollIntoView() {},
      getBoundingClientRect() { return { top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0, x: 0, y: 0 }; },
      getClientRects() { return []; },
      setPointerCapture() {}, releasePointerCapture() {}, hasPointerCapture() { return false; },
      addEventListener(type, fn) { if (!n.listeners.has(type)) n.listeners.set(type, []); n.listeners.get(type).push(fn); },
      removeEventListener(type, fn) { const l = n.listeners.get(type) || []; const i = l.indexOf(fn); if (i >= 0) l.splice(i, 1); },
      dispatchEvent(ev) {
        ev.target = ev.target || n;
        for (const fn of (n.listeners.get(ev.type) || []).slice()) fn(ev);
        const prop = n['on' + ev.type];
        if (typeof prop === 'function') prop(ev);
        if (ev.bubbles) for (let p = n.parentNode; p; p = p.parentNode) for (const fn of (p.listeners?.get(ev.type) || []).slice()) fn(ev);
        return true;
      },
      getRootNode() { let p = n; while (p.parentNode) p = p.parentNode; return p; },
    });
    Object.setPrototypeOf(n, Node.prototype);
    return n;
  }

  function matchOne(n, s) {
    const parts = s.match(/([a-zA-Z][\w-]*)?((?:[.#][\w-]+)*)/);
    if (!parts) return false;
    if (parts[1] && n.tag !== parts[1]) return false;
    for (const m of parts[2].matchAll(/([.#])([\w-]+)/g)) {
      if (m[1] === '.' && !n._class.has(m[2])) return false;
      if (m[1] === '#' && n.attrs.id !== m[2]) return false;
    }
    return true;
  }
  function matchSel(n, sel) {
    if (!sel || !n || !n.tag) return false;
    return String(sel).split(',').map((s) => s.trim()).filter(Boolean).some((s) => {
      const parts = s.split(/\s+/);
      if (!matchOne(n, parts[parts.length - 1])) return false;
      let p = n.parentNode;
      for (let i = parts.length - 2; i >= 0; i--) {
        while (p && p.tag && !matchOne(p, parts[i])) p = p.parentNode;
        if (!p || !p.tag) return false;
        p = p.parentNode;
      }
      return true;
    });
  }
  function find(root, sel, one, mode) {
    const out = [];
    const walk = (n) => {
      for (const c of n._children) {
        if (!c || !c.tag) continue;
        if (mode === 'tag' ? c.tag === sel : matchSel(c, sel)) { out.push(c); if (one) return true; }
        if (walk(c)) return true;
      }
      return false;
    };
    walk(root);
    return one ? out[0] || null : out;
  }

  const ids = new Map();
  document.createElement = (tag) => el(tag);
  document.createElementNS = (ns, tag) => el(tag, ns);
  document.createTextNode = (text) => {
    const tn = { tag: null, nodeType: 3, parentNode: null, _text: String(text) };
    Object.defineProperty(tn, 'textContent', { get: () => tn._text, set: (v) => { tn._text = String(v); } });
    Object.defineProperty(tn, 'nodeValue', { get: () => tn._text, set: (v) => { tn._text = String(v); } });
    return tn;
  };
  document.createDocumentFragment = () => el('#fragment');
  document.getElementById = (id) => { if (!ids.has(id)) { const n = el('div'); n.attrs.id = id; ids.set(id, n); } return ids.get(id); };
  document.querySelector = () => null;
  document.querySelectorAll = () => [];
  document.getElementsByTagName = () => [];
  document.addEventListener = () => {};
  document.removeEventListener = () => {};
  document.body = el('body');
  document.documentElement = Object.assign(el('html'), { lang: 'en', dir: 'ltr' });
  document.head = el('head');
  document.visibilityState = 'visible';
  document.hidden = false;
  document.activeElement = null;
  document.execCommand = () => false;
  document.hasFocus = () => true;
  document.getSelection = () => null;
  document.createRange = () => ({ setStart() {}, setEnd() {}, getBoundingClientRect: () => ({}) });
  document.write = () => {};
  document.currentScript = null;

  return { document, Node, counters };
}

function makeContext(apiOverrides = {}) {
  const { document, Node, counters } = createDom();
  const api = new Proxy({}, {
    get: (_t, key) => {
      if (key === 'then') return undefined;
      if (Object.hasOwn(apiOverrides, key)) return apiOverrides[key];
      return () => Promise.resolve();
    },
  });
  const listeners = new Map();
  const localStorage = { getItem: () => null, setItem() {}, removeItem() {}, clear() {} };
  const location = { search: '', pathname: '/control.html', href: 'file:///control.html', hash: '', origin: 'file://' };
  const navigator = { platform: 'MacIntel', userAgent: 'TwinDesk test', language: 'en', languages: ['en'], clipboard: { readText: async () => '', writeText: async () => {} } };
  const matchMedia = () => ({ matches: false, media: '', addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });
  class CustomEvent {
    constructor(type, opts = {}) { this.type = type; this.detail = opts.detail; this.bubbles = !!opts.bubbles; }
    preventDefault() {} stopPropagation() {}
  }
  class Event { constructor(type, opts = {}) { this.type = type; Object.assign(this, opts); } preventDefault() {} stopPropagation() {} }
  class KeyboardEvent extends Event { constructor(type, opts = {}) { super(type, opts); this.key = opts.key; } }
  class MouseEvent extends Event {}
  class ObserverStub { observe() {} unobserve() {} disconnect() {} takeRecords() { return []; } }
  // A timer a page leaves pending (a caret blink, the web page's walkthrough) must not hold the
  // test open after the last room: unref'd, it runs only while something else does.
  const timer = (fn, ms, ...args) => { const h = setTimeout(fn, ms, ...args); if (h && h.unref) h.unref(); return h; };
  const addEventListener = (type, fn) => { if (!listeners.has(type)) listeners.set(type, []); listeners.get(type).push(fn); };
  const dispatchEvent = (ev) => { for (const fn of (listeners.get(ev.type) || []).slice()) fn(ev); return true; };
  const getComputedStyle = (n) => ({ getPropertyValue: (k) => (n && n._style && n._style[k]) || '', ...(n && n._style) });
  const requestAnimationFrame = (cb) => timer(cb, 0);
  const context = {
    document, navigator, location, localStorage, console, macshare: api, Node,
    setTimeout: timer, clearTimeout, setInterval: () => 0, clearInterval: () => {},
    queueMicrotask, structuredClone, Promise, URLSearchParams, URL,
    CustomEvent, Event, KeyboardEvent, MouseEvent,
    addEventListener, removeEventListener() {}, dispatchEvent,
    requestAnimationFrame, cancelAnimationFrame() {}, getComputedStyle, matchMedia,
    MutationObserver: ObserverStub, IntersectionObserver: ObserverStub, ResizeObserver: ObserverStub,
    innerWidth: 1080, innerHeight: 850, devicePixelRatio: 2,
  };
  vm.createContext(context);
  // In the window, `window` and `self` are the global object, so a script that sets
  // window.X makes X readable as a global to the next one.
  vm.runInContext('globalThis.window = globalThis; globalThis.self = globalThis;', context);
  return { context, counters };
}

// A room's own page, as ui-start.js builds it: the header (h1 span, description) some pages read
// back, and the body the tab fills.
function pageFor(document, I18n, def) {
  const tr = I18n ? I18n.t : (k) => k;
  const page = document.createElement('section');
  page.className = 'page';
  page.attrs.id = `page-${def.id}`;
  page.attrs.role = 'tabpanel';
  page._hidden = true;
  const h1 = document.createElement('h1');
  const h1Text = document.createElement('span');
  h1Text.textContent = tr(def.heading || def.title);
  h1.append(h1Text);
  const descEl = document.createElement('p');
  descEl.textContent = tr(def.desc || '', { me: tr('this computer') });
  const titles = document.createElement('div');
  titles.className = 'titles';
  titles.append(h1, descEl);
  const header = document.createElement('header');
  header.className = 'page-head';
  header.append(titles);
  page.append(header);
  const body = document.createElement('div');
  body.className = 'page-body';
  page.append(body);
  return { page, body };
}

function main() {
  const { context, counters } = makeContext();
  for (const rel of SCRIPTS) {
    const file = path.join(REPO, rel);
    assert.ok(fs.existsSync(file), `the Mac window loads ${rel}`);
    vm.runInContext(fs.readFileSync(file, 'utf8'), context, { filename: file });
  }
  assert.ok(context.UI && Array.isArray(context.UI.tabs), 'the window registered its tabs');
  const results = [];
  for (const def of context.UI.tabs) {
    const { page, body } = pageFor(context.document, context.I18n, def);
    let render;
    try {
      render = def.build(body, page) || (() => {});
    } catch (e) {
      results.push({ id: def.id, error: 'build: ' + e.message });
      continue;
    }
    context.UI.state = structuredClone(STATE);
    try {
      render(context.UI.state);
    } catch (e) {
      results.push({ id: def.id, error: 'first render: ' + e.message });
      continue;
    }
    // The same state again, as the main process pushes it: a new object, the same values.
    const push = structuredClone(STATE);
    context.UI.state = push;
    counters.created = 0; counters.removed = 0; counters.redundant = []; counters.on = true;
    let error = null;
    try { render(push); } catch (e) { error = e.message; }
    counters.on = false;
    results.push({ id: def.id, created: counters.created, removed: counters.removed, redundant: counters.redundant.length, error });
  }

  // iOS signing and Calls stay quiet when a later push repeats a refresh or a call.
  // The shared state above has neither, which is why these are pushed on their own.
  function quiet(id, patch) {
    const def = context.UI.tabs.find((d) => d.id === id);
    assert.ok(def, id);
    const { page, body } = pageFor(context.document, context.I18n, def);
    page._hidden = false;
    context.document.body.append(page);
    const s = Object.assign(structuredClone(STATE), patch);
    context.UI.state = s;
    const render = def.build(body, page);
    render(s);
    const push = structuredClone(s);
    context.UI.state = push;
    counters.created = 0; counters.removed = 0; counters.redundant = []; counters.on = true;
    let error = null;
    try { render(push); } catch (e) { error = e.message; }
    counters.on = false;
    return { id, created: counters.created, removed: counters.removed, redundant: counters.redundant.length, error, render, page };
  }
  const sign = {
    available: true, on: true, mode: 'apple', ready: true, appleReady: true, bundled: true,
    devices: [{ udid: 'u1', name: 'iPad', seen: true }], udid: 'u1', apps: [], last: {},
    auto: true, cache: true, keep: false, canKeep: true,
  };
  const phone = {
    client: { id: 'p', name: 'Pixel 9', os: 'android', transport: 'lan', rttMs: 9 },
    phone: { connected: { id: 'p', name: 'Pixel 9', os: 'android' }, info: { model: 'Pixel 9', caps: [] }, nearby: [], settings: {}, top: [], bridge: { state: 'ready' } },
  };
  const held = [
    ['iOS signing, idle', quiet('iossign', { iosSign: { ...sign } })],
    ['iOS signing, refresh running', quiet('iossign', { iosSign: { ...sign, run: { step: 'sign', seen: ['auth'], percent: 40, items: [{ name: 'TwinDesk', status: 'sign' }] } } })],
    ['iOS signing, refresh finished', quiet('iossign', { iosSign: { ...sign, last: { done: { failed: 0, name: 'TwinDesk', expires: 1700000000 } } } })],
    ['iOS signing, refresh failed', quiet('iossign', { iosSign: { ...sign, last: { error: { message: 'The operation failed', detail: 'x' } } } })],
    ['Calls, on a call', quiet('calls', { ...phone, hub: { connected: true, calls: true, canAudio: false, perm: { calls: { missing: [] } }, call: { name: 'Ada', number: '1', state: 'active', dir: 'in', since: Date.now() - 5000, can: ['hold'] } } })],
  ];
  for (const [label, row] of held) {
    assert.deepStrictEqual(
      { error: row.error || null, created: row.created, removed: row.removed, redundant: row.redundant },
      { error: null, created: 0, removed: 0, redundant: 0 },
      label,
    );
  }
  const running = held[1][1];
  const again = structuredClone(STATE);
  again.iosSign = { ...sign, run: { step: 'sign', seen: ['auth'], percent: 41, items: [{ name: 'TwinDesk', status: 'sign' }] } };
  context.UI.state = again;
  counters.created = 0; counters.on = true;
  running.render(again);
  counters.on = false;
  assert.ok(running.page.isConnected && counters.created > 0, 'a new refresh percent still rebuilds the steps');
  const calling = held[4][1];
  const renamed = structuredClone(STATE);
  renamed.client = phone.client;
  renamed.phone = phone.phone;
  renamed.hub = { connected: true, calls: true, canAudio: false, perm: { calls: { missing: [] } }, call: { name: 'Bea', number: '1', state: 'active', dir: 'in', since: Date.now() - 5000, can: ['hold'] } };
  context.UI.state = renamed;
  counters.created = 0; counters.on = true;
  calling.render(renamed);
  counters.on = false;
  assert.ok(counters.created > 0, 'a different caller still rebuilds the avatar');
  for (const [, row] of held) row.page.remove();

  // The rooms of this window that were left to another lane: the Mixer and pairing.
  const LEFT = new Set(['audio', 'connection']);
  const rows = results.map((r) => `${r.id}: ${r.error ? 'ERROR ' + r.error : `made ${r.created} dropped ${r.removed} rewrote ${r.redundant}${LEFT.has(r.id) ? ' (left)' : ''}`}`);
  console.log(rows.join('\n'));
  const failed = results.filter((r) => !LEFT.has(r.id) && (r.error || r.created || r.removed || r.redundant));
  assert.deepStrictEqual(failed, [], 'an unchanged state push writes nothing in any room');
  console.log(`mac-window-refresh: ok (${results.length} rooms, ${LEFT.size} left to another lane)`);
}

if (require.main === module) main();

// The Mac window's loader and stand-in DOM, reused by shared/test/mac-window-a11y.js.
module.exports = { REPO, SCRIPTS, STATE, createDom, makeContext, pageFor };
