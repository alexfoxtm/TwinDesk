// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// General (mac/ui-general.js): a state push that changes nothing writes nothing and keeps every
// control - the switches, the hints, the permission pills and buttons, the helper and computer
// names - while a real change still reaches the screen. The kit here is a stand-in with the real
// kit's own habits (a switch's set() always writes its checked value, a row's setHint() always
// writes hidden), so only the page's own guards can make a repeated push silent. A synthetic DOM
// that counts the nodes made and dropped and every write of a value a node already had.
// Run: node shared/test/ui-general-refresh.js
// GENERAL_SRC points it at another ui-general.js (a receipt against an older one: the checkout one otherwise).
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const counts = { on: false, created: 0, removed: 0, redundant: [] };
const start = () => { counts.created = 0; counts.removed = 0; counts.redundant = []; counts.on = true; };
const stop = () => { counts.on = false; return { created: counts.created, removed: counts.removed, redundant: counts.redundant }; };

function el(tag, props = {}, kids = []) {
  if (counts.on) counts.created++;
  const classes = new Set();
  const node = {
    tag,
    children: [],
    attrs: {},
    style: { setProperty(k, v) { node.style[k] = v; } },
    _hidden: false,
    _checked: false,
    disabled: false,
    value: '',
    title: '',
    textContent: '',
    className: '',
    parentNode: null,
    classList: {
      add(...cs) { for (const c of cs) classes.add(c); },
      remove(...cs) { for (const c of cs) classes.delete(c); },
      toggle(c, force) { const on = force === undefined ? !classes.has(c) : !!force; if (on) classes.add(c); else classes.delete(c); return on; },
      contains: (c) => classes.has(c),
    },
    setAttribute(k, v) {
      if (counts.on && node.attrs[k] === String(v)) counts.redundant.push({ tag, what: k, value: String(v) });
      node.attrs[k] = String(v);
    },
    getAttribute(k) { return node.attrs[k]; },
    removeAttribute(k) { delete node.attrs[k]; },
    append(...cs) {
      for (const c of cs) {
        if (c == null || c === false) continue;
        if (typeof c === 'object') c.parentNode = node;
        node.children.push(c);
      }
    },
    prepend(...cs) { for (const c of cs) { if (c == null || c === false) continue; if (typeof c === 'object') c.parentNode = node; node.children.unshift(c); } },
    replaceChildren(...cs) {
      if (counts.on) counts.removed += node.children.filter((c) => c && typeof c === 'object').length;
      node.children = cs.filter((c) => c != null && c !== false);
      for (const c of node.children) if (typeof c === 'object') c.parentNode = node;
    },
    remove() {
      if (!node.parentNode) return;
      const i = node.parentNode.children.indexOf(node);
      if (i >= 0) node.parentNode.children.splice(i, 1);
      if (counts.on) counts.removed++;
      node.parentNode = null;
    },
    querySelector() { return null; },
    querySelectorAll() { return []; },
    closest() { return null; },
    addEventListener() {},
    focus() {},
    getBoundingClientRect() { return { top: 0, left: 0, width: 0, height: 0 }; },
    getClientRects() { return [{}]; },
    scrollIntoView() {},
  };
  {
    let text = '';
    Object.defineProperty(node, 'textContent', {
      configurable: true,
      get: () => text,
      set(v) {
        if (counts.on) {
          if (String(v) === text && !node.children.length) counts.redundant.push({ tag, what: 'text', value: text });
          counts.removed += node.children.length;
        }
        node.children = [];
        text = String(v);
      },
    });
    Object.defineProperty(node, 'hidden', {
      configurable: true,
      get: () => node._hidden,
      set(v) {
        if (counts.on && node._hidden === !!v) counts.redundant.push({ tag, what: 'hidden', value: String(!!v) });
        node._hidden = !!v;
      },
    });
    Object.defineProperty(node, 'checked', {
      configurable: true,
      get: () => node._checked,
      set(v) {
        if (counts.on && node._checked === !!v) counts.redundant.push({ tag, what: 'checked', value: String(!!v) });
        node._checked = !!v;
      },
    });
  }
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class') node.className = v;
    else if (k === 'text') node.textContent = v;
    else if (k === 'attrs') for (const [a, av] of Object.entries(v)) node.setAttribute(a, av);
    else node[k] = v;
  }
  for (const c of [].concat(kids)) if (c != null && c !== false) node.append(c);
  return node;
}

// The kit, as mac/control.js behaves: a switch's set() writes checked every time, a row's
// setHint() writes its text only when it differs but always writes hidden.
const rowWith = (label, hint, controls = []) => {
  const labelEl = el('span', { class: 'label', text: label });
  const hintEl = el('span', { class: 'hint', text: hint || '' });
  const controlsEl = el('div', { class: 'controls' }, [].concat(controls).map((c) => (c && c.el) || c).filter(Boolean));
  const row = el('div', { class: 'row' }, [el('div', { class: 'text' }, [labelEl, hintEl]), controlsEl]);
  row.hint = hintEl;
  row.setHint = (t) => {
    const text = t || '';
    if (hintEl.textContent !== text) hintEl.textContent = text;
    hintEl.hidden = !t;
  };
  row.querySelector = (sel) => (String(sel) === '.controls' ? controlsEl : String(sel) === '.text' ? row.children[0] : null);
  return row;
};
const switchOf = (onChange, { label = '' } = {}) => {
  const input = el('input', { type: 'checkbox', attrs: { 'aria-label': label } });
  input.onchange = () => onChange(input.checked);
  return { el: input, set(v) { input.checked = !!v; }, disable(d) { input.disabled = !!d; } };
};
const selectOf = (options, onChange) => {
  const s = el('select');
  const items = options.map((o) => { const b = el('option', { text: o.label, value: o.value }); s.append(b); return [o.value, b]; });
  s.onchange = () => onChange(s.value);
  return { el: s, set(v) { s.value = v; for (const [val, b] of items) b.selected = val === v; } };
};

const api = new Proxy({}, { get: () => () => {} });
const UI = {
  el, api,
  tab(def) { UI.spec = def; },
  row: rowWith,
  switch: switchOf,
  select: selectOf,
  segmented(options, onChange) {
    const box = el('div');
    const items = options.map((o) => { const b = el('button', { text: o.label }); b.onclick = () => onChange(o.value); box.append(b); return [o.value, b]; });
    return { el: box, set(v) { for (const [val, b] of items) b.classList.toggle('on', val === v); } };
  },
  card(title, rows, { actions } = {}) {
    return el('div', { class: 'card-wrap' }, [el('h2', { text: title || '' }), el('div', { class: 'card' }, [].concat(rows).filter(Boolean).concat(actions || []))]);
  },
  button(text, onClick, cls = '') { const b = el('button', { text }); b.onclick = onClick; b.className = `btn ${cls}`; return b; },
  icon: (n) => el('span', { class: `icon ${n}` }),
  note: (k, text) => el('div', { class: 'note', text }),
  fill: (s) => String(s || '').replace('{me}', 'Mac'),
  peer: () => ({ name: 'Desk' }),
  sections(cards) { return Object.assign(el('div', { class: 'sections' }, cards), { spy() {} }); },
  styleRow: () => Object.assign(rowWith('Style', ''), { render() {} }),
  themeRow: () => Object.assign(rowWith('Theme', ''), { render() {} }),
  accentRow: () => Object.assign(rowWith('Accent', ''), { render() {} }),
  fontRow: () => Object.assign(rowWith('Font', ''), { render() {} }),
  bigTextRow: () => Object.assign(rowWith('Bigger text', ''), { render() {} }),
  arrangeRow: () => Object.assign(rowWith('Sidebar order', ''), { render() {} }),
  mediaControlsRow: () => Object.assign(rowWith('Media controls', ''), { update() {} }),
  enginesRows: () => ({ rows: [], update() {} }),
  debugCard: () => ({ card: el('div'), update() {} }),
  modulesCard: () => ({ card: el('div'), update() {} }),
  relayCard: () => { const c = el('div'); c.update = () => {}; return c; },
};

const document = {
  body: el('body'),
  activeElement: null,
  createElement: (t) => el(t),
  createElementNS: (_n, t) => el(t),
  getElementById: () => null,
  querySelector: () => null,
  querySelectorAll: () => [],
  addEventListener() {},
};
const I18n = { t: (k, v) => String(k).replace(/\{(\w+)\}/g, (m, key) => (v && key in v ? v[key] : m)), locale: 'en' };
const window = { addEventListener() {}, I18n };
const localStorage = { getItem: () => null, setItem() {}, removeItem() {} };

const filename = process.env.GENERAL_SRC ? path.resolve(process.env.GENERAL_SRC) : require.resolve('../../mac/ui-general.js');
const source = fs.readFileSync(filename, 'utf8');
const context = { UI, I18n, document, localStorage, window, console, location: { pathname: '/control.html' }, navigator: { platform: 'MacIntel' }, setTimeout, clearTimeout };
vm.runInNewContext(source, context, { filename });

const body = el('section');
const page = el('div');
document.body.append(page);
page.append(body);
const render = UI.spec.build(body);

const state = {
  permissions: { screen: 'granted', accessibility: true, inputMonitoring: true, camera: 'granted', microphone: 'granted' },
  discovery: { localNetwork: true },
  notifs: { nativeAccess: { authorization: 'authorized', alerts: 'enabled' } },
  net: { radio: 'on', ble: true, blePc: true, bleWifiOff: false, fallback: true, tailscale: true, tailnet: ['100.1.1.1'], relay: null },
  wake: { womp: true },
  helper: { running: true },
  macName: 'Mac',
  look: { style: 'glass', theme: 'dark', accent: '#007aff', font: 'system', bigText: false },
  modules: { off: [] },
  app: { version: '3.3.4', openAtLogin: false, proximityLock: false, lockTogether: false, hud: true, keepPinging: false, inputProtocol: 'udp' },
};
render(state);

// ---- The second identical push (a new object, the same values): nothing written again. ----
start();
render(JSON.parse(JSON.stringify(state)));
const again = stop();
assert.strictEqual(again.created, 0, 'a repeated push creates no node');
assert.strictEqual(again.removed, 0, 'a repeated push removes no node');
assert.deepStrictEqual(again.redundant, [], 'a repeated push rewrites no unchanged text, hint, pill or switch');

// ---- A real change still reaches the screen. ----
const walk = (n, out = []) => { out.push(n); for (const c of n.children || []) if (c && c.tag) walk(c, out); return out; };
const all = () => walk(body);
const swFor = (label) => all().find((n) => n.tag === 'input' && n.attrs['aria-label'] === label);
const rowOf = (control) => all().find((n) => n.className === 'row' && n.children[1] && n.children[1].children.includes(control));
assert.strictEqual(all().find((n) => n.tag === 'span' && n.className === 'value' && n.textContent === 'Running').textContent, 'Running');

render({ ...state, helper: { running: false }, wake: { womp: null }, app: { ...state.app, openAtLogin: true }, permissions: { ...state.permissions, screen: 'denied' } });
assert.ok(all().some((n) => n.tag === 'span' && n.className === 'value' && n.textContent === 'Not running'), 'the helper status follows');
assert.strictEqual(swFor('Open at login').checked, true, 'the switch follows');
assert.strictEqual(rowOf(swFor('Wake from the network')).hint.textContent, 'Checking…', 'the hint follows');

console.log('ui-general-refresh: ok');
