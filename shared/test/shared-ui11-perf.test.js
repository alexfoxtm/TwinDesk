// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Hot-path DOM work in Arrange, Search and the Apps grid: a drag, a keystroke and a
// repeated filter must not rebuild the rows that are already where they should be.
// Translations are read again on the next paint, so a locale change is not kept.
// Run: env -u NODE_PATH node --test shared/test/shared-ui11-perf.test.js
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '../..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

function dom() {
  const stats = { created: 0, layouts: 0, moves: 0, writes: 0 };
  const byId = new Map();
  const document = { activeElement: null, body: null, documentElement: null };
  const Node = class {};

  function classListOf(node) {
    return {
      add(...names) {
        for (const name of names) if (!node._class.has(name)) { node._class.add(name); stats.writes++; }
      },
      remove(...names) {
        for (const name of names) if (node._class.delete(name)) stats.writes++;
      },
      contains: (name) => node._class.has(name),
      toggle(name, force) {
        const on = force === undefined ? !node._class.has(name) : !!force;
        if (on) this.add(name); else this.remove(name);
      },
    };
  }

  function element(tag) {
    stats.created++;
    const node = {
      tag, tagName: String(tag).toUpperCase(), nodeType: 1, ownerDocument: document,
      parentNode: null, _children: [], _class: new Set(), attrs: Object.create(null),
      dataset: {}, style: {}, listeners: new Map(), _text: '', hidden: false, disabled: false, value: '',
    };
    const kids = () => node._children.filter((child) => child && child.nodeType === 1);
    Object.defineProperty(node, 'children', { get: kids });
    Object.defineProperty(node, 'childNodes', { get: () => node._children });
    Object.defineProperty(node, 'parentElement', { get: () => (node.parentNode && node.parentNode.nodeType === 1 ? node.parentNode : null) });
    Object.defineProperty(node, 'nextElementSibling', {
      get() {
        const list = node.parentNode && node.parentNode.children;
        if (!list) return null;
        const at = list.indexOf(node);
        return at >= 0 ? list[at + 1] || null : null;
      },
    });
    Object.defineProperty(node, 'previousElementSibling', {
      get() {
        const list = node.parentNode && node.parentNode.children;
        if (!list) return null;
        const at = list.indexOf(node);
        return at > 0 ? list[at - 1] : null;
      },
    });
    Object.defineProperty(node, 'firstElementChild', { get: () => kids()[0] || null });
    Object.defineProperty(node, 'lastElementChild', { get: () => kids().at(-1) || null });
    Object.defineProperty(node, 'isConnected', {
      get() { let n = node; while (n.parentNode) n = n.parentNode; return n === document.body || n === document.documentElement; },
    });
    Object.defineProperty(node, 'classList', { get: () => classListOf(node) });
    Object.defineProperty(node, 'className', {
      get: () => [...node._class].join(' '),
      set(value) { node._class = new Set(String(value || '').split(/\s+/).filter(Boolean)); },
    });
    Object.defineProperty(node, 'textContent', {
      get: () => (node._children.length ? node._children.map((child) => (child && child.tag ? child.textContent : '')).join('') : node._text),
      set(value) {
        value = String(value == null ? '' : value);
        if (!node._children.length && node._text === value) stats.writes++;
        node._children.length = 0;
        node._text = value;
      },
    });
    Object.defineProperty(node, 'id', {
      get: () => node.attrs.id || '',
      set(value) { node.attrs.id = String(value); byId.set(node.attrs.id, node); },
    });
    Object.assign(node, {
      setAttribute(name, value) {
        value = String(value);
        if (node.attrs[name] === value) stats.writes++;
        node.attrs[name] = value;
        if (name === 'class') node._class = new Set(value.split(/\s+/).filter(Boolean));
        if (name === 'id') byId.set(value, node);
        if (name.startsWith('data-')) node.dataset[name.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase())] = value;
      },
      getAttribute: (name) => (node.attrs[name] === undefined ? null : node.attrs[name]),
      removeAttribute(name) { delete node.attrs[name]; },
      hasAttribute: (name) => node.attrs[name] !== undefined,
      append(...items) {
        for (const item of items) {
          if (item == null || item === false) continue;
          if (item.parentNode) item.remove();
          item.parentNode = node;
          node._children.push(item);
        }
      },
      appendChild(child) { node.append(child); return child; },
      insertBefore(child, ref) {
        if (child === ref) return child;
        const before = child.parentNode === node ? node.children.indexOf(child) : -1;
        if (child.parentNode) child.remove();
        child.parentNode = node;
        const at = ref ? node._children.indexOf(ref) : -1;
        if (at < 0) node._children.push(child); else node._children.splice(at, 0, child);
        const after = node.children.indexOf(child);
        if (before !== after) stats.moves++;
        return child;
      },
      replaceChildren(...items) {
        for (const child of node._children) if (child && child.tag) child.parentNode = null;
        node._children = [];
        node.append(...items);
      },
      remove() { if (node.parentNode) node.parentNode.removeChild(node); },
      removeChild(child) {
        const at = node._children.indexOf(child);
        if (at >= 0) node._children.splice(at, 1);
        if (child) child.parentNode = null;
        return child;
      },
      contains(other) { for (let n = other; n; n = n.parentNode) if (n === node) return true; return false; },
      cloneNode(deep) {
        const copy = element(tag);
        Object.assign(copy.attrs, node.attrs);
        Object.assign(copy.dataset, node.dataset);
        copy._class = new Set(node._class);
        copy._text = node._text;
        if (deep) for (const child of node._children) if (child && child.cloneNode) copy.append(child.cloneNode(true));
        return copy;
      },
      closest(sel) { for (let n = node; n && n.tag; n = n.parentNode) if (matches(n, sel)) return n; return null; },
      querySelector: (sel) => walk(node, sel, true),
      querySelectorAll: (sel) => walk(node, sel, false),
      focus() { document.activeElement = node; },
      scrollIntoView() { stats.layouts++; },
      getBoundingClientRect() {
        stats.layouts++;
        const list = node.parentNode && node.parentNode.children;
        const at = list ? list.indexOf(node) : 0;
        const top = Math.max(0, at) * 36;
        return { top, left: 0, right: 220, bottom: top + 36, width: 220, height: 36, x: 0, y: top };
      },
      getClientRects() { return [node.getBoundingClientRect()]; },
      addEventListener(type, fn) {
        if (!node.listeners.has(type)) node.listeners.set(type, []);
        node.listeners.get(type).push(fn);
      },
      removeEventListener(type, fn) {
        const list = node.listeners.get(type) || [];
        const at = list.indexOf(fn);
        if (at >= 0) list.splice(at, 1);
      },
      dispatchEvent(event) {
        event.target = event.target || node;
        event.currentTarget = node;
        for (const fn of (node.listeners.get(event.type) || []).slice()) fn(event);
        return true;
      },
    });
    Object.setPrototypeOf(node, Node.prototype);
    return node;
  }

  function matches(node, sel) {
    if (sel === '.nav-item[data-base]') return node._class.has('nav-item') && node.dataset.base !== undefined;
    if (sel.startsWith('.')) return node._class.has(sel.slice(1));
    return node.tag === sel;
  }
  function walk(root, sel, one) {
    const out = [];
    const visit = (node) => {
      for (const child of node._children) {
        if (!child || !child.tag) continue;
        if (matches(child, sel)) { out.push(child); if (one) return true; }
        if (visit(child)) return true;
      }
      return false;
    };
    visit(root);
    return one ? out[0] || null : out;
  }

  document.createElement = element;
  document.createElementNS = (_ns, tag) => element(tag);
  document.getElementById = (id) => byId.get(id) || null;
  document.querySelector = (sel) => walk(document.body || { _children: [] }, sel, true);
  document.querySelectorAll = (sel) => (sel.startsWith('#nav') ? walk(byId.get('nav') || { _children: [] }, '.nav-item[data-base]', false) : []);
  document.addEventListener = () => {};
  document.removeEventListener = () => {};
  document.body = element('body');
  document.documentElement = element('html');
  const nav = element('div');
  nav.id = 'nav';
  document.body.append(nav);
  const pages = element('div');
  pages.id = 'pages';
  document.body.append(pages);
  return { document, stats, element };
}

function arrangeHarness() {
  const { document, stats } = dom();
  const listeners = new Map();
  const pages = ['Overview', 'Screen', 'Sound', 'Files', 'Keyboard', 'Cursor', 'Calls', 'Messages'];
  const nav = document.getElementById('nav');
  for (const name of pages) {
    const button = document.createElement('button');
    button.className = 'nav-item';
    button.dataset.base = name.toLowerCase();
    const label = document.createElement('span');
    label.className = 'label';
    label.textContent = name;
    button.append(label);
    const item = document.createElement('li');
    item.append(button);
    nav.append(item);
  }
  const UI = {
    el(tag, props = {}, children = []) {
      const node = document.createElement(tag);
      for (const [key, value] of Object.entries(props)) {
        if (key === 'class') node.className = value;
        else if (key === 'text') node.textContent = value;
        else if (key === 'attrs') for (const [name, attr] of Object.entries(value)) node.setAttribute(name, attr);
        else node[key] = value;
      }
      for (const child of [].concat(children)) if (child != null && child !== false) node.append(child);
      return node;
    },
    button(text, onclick, cls) {
      const node = document.createElement('button');
      node.className = cls || '';
      node.textContent = text;
      node.onclick = onclick;
      return node;
    },
    tabs: [],
    baseOf: (def) => def.id,
  };
  const windowListeners = new Map();
  const context = {
    UI, document, navigator: { platform: 'MacIntel' },
    I18n: { t: (text) => text },
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    location: { reload() {} },
    window: {
      addEventListener(type, fn) {
        if (!windowListeners.has(type)) windowListeners.set(type, []);
        windowListeners.get(type).push(fn);
      },
      removeEventListener(type, fn) {
        const list = windowListeners.get(type) || [];
        const at = list.indexOf(fn);
        if (at >= 0) list.splice(at, 1);
      },
    },
    console,
  };
  vm.createContext(context);
  vm.runInContext('globalThis.window = window;', context);
  vm.runInContext(read('shared/ui-arrange.js'), context, { filename: 'shared/ui-arrange.js' });
  context.UI.arrangeOpen();
  const list = document.body.querySelector('.arrange-list');
  const overlay = document.body.querySelector('.arrange-overlay');
  const items = () => list.children.filter((node) => node._class.has('arrange-item'));
  return { document, stats, list, overlay, items, windowListeners };
}

test('sidebar dragging measures and moves only when the hole changes, and the order matches a full move', () => {
  const h = arrangeHarness();
  const orderOf = () => h.items().map((node) => node.dataset.id);
  const start = orderOf();
  const labelOf = Object.fromEntries(h.items().map((node) => [node.dataset.id, node.querySelector('.arrange-label').textContent]));
  assert.equal(h.document.activeElement, h.list.querySelector('button'));
  assert.equal(h.list.getAttribute('role'), 'listbox');
  assert.equal(h.list.getAttribute('aria-label'), 'Sidebar order');
  const dragging = h.items()[0];
  const label = dragging.querySelector('.arrange-label');
  dragging.dispatchEvent({ type: 'dragstart', dataTransfer: { setData() {}, effectAllowed: '' } });
  h.stats.layouts = 0;
  h.stats.moves = 0;
  let model = start.slice();
  let moved = 0;
  const events = [];
  for (let group = 0; group < 80; group++) {
    const overId = start[1 + (group % (start.length - 1))];
    for (let repeat = 0; repeat < 5; repeat++) events.push({ overId, half: 'bottom' });
  }
  assert.equal(events.length, 400);
  for (const event of events) {
    const over = h.items().find((node) => node.dataset.id === event.overId);
    const rect = { top: h.items().indexOf(over) * 36, height: 36 };
    const clientY = rect.top + (event.half === 'bottom' ? 30 : 4);
    const index = new Map(model.map((id, at) => [id, at]));
    const beforeId = clientY > rect.top + rect.height / 2 ? (model[index.get(event.overId) + 1] ?? null) : event.overId;
    const dragAt = index.get(dragging.dataset.id);
    const nextId = model[dragAt + 1] ?? null;
    if (!(beforeId === dragging.dataset.id || beforeId === nextId)) {
      model = model.filter((id) => id !== dragging.dataset.id);
      const at = beforeId == null ? model.length : model.indexOf(beforeId);
      model.splice(at, 0, dragging.dataset.id);
      moved++;
    }
    h.list.dispatchEvent({
      type: 'dragover', target: over.querySelector('.arrange-label'), clientY, preventDefault() {},
    });
    assert.equal(label.textContent, 'Overview');
  }
  assert.deepEqual(orderOf(), model);
  assert.equal(h.stats.moves, moved);
  assert.ok(moved > 40 && moved < 120, `the pointer changes holes ${moved} times across 400 events`);
  assert.ok(h.stats.layouts < events.length / 2, `layouts ${h.stats.layouts} stay under the event count`);
  assert.ok(h.stats.layouts <= moved * 2, `each hole is measured at most twice, saw ${h.stats.layouts}`);
  const layouts = h.stats.layouts;
  h.list.dispatchEvent({ type: 'scroll' });
  const over = h.items().find((node) => node.dataset.id === start[1]);
  h.list.dispatchEvent({ type: 'dragover', target: over.querySelector('.arrange-label'), clientY: 4, preventDefault() {} });
  assert.ok(h.stats.layouts > layouts, 'scrolling the list measures the row again');
  dragging.dispatchEvent({ type: 'dragend' });
  assert.equal(h.document.activeElement.tag, 'button');
  assert.equal(h.overlay.contains(h.document.activeElement), true);
  assert.deepEqual(h.items().map((node) => node.querySelector('.arrange-label').textContent), orderOf().map((id) => labelOf[id]));
});

test('search reuses its result rows across keystrokes and repaints when the language changes', () => {
  const { document, stats } = dom();
  const catalog = Array.from({ length: 80 }, (_, i) => ({
    t: `Feature ${i}`, k: `feature ${i}`, id: 'general', pageTitle: 'General',
  }));
  let translate = (text) => text;
  const UI = {
    tabs: [{ id: 'general' }],
    baseOf: (def) => def.id,
    pageEl: () => null,
    ensureAllBuilt() {},
    go() {},
    icon: () => document.createElement('i'),
    el(tag, props = {}, children = []) {
      const node = document.createElement(tag);
      for (const [key, value] of Object.entries(props)) {
        if (key === 'class') node.className = value;
        else if (key === 'text') node.textContent = value;
        else if (key === 'attrs') for (const [name, attr] of Object.entries(value)) node.setAttribute(name, attr);
        else node[key] = value;
      }
      for (const child of [].concat(children)) if (child != null && child !== false) node.append(child);
      return node;
    },
  };
  const navButton = document.createElement('button');
  navButton.className = 'nav-item';
  navButton.dataset.base = 'general';
  const navLabel = document.createElement('span');
  navLabel.className = 'label';
  navLabel.textContent = 'General';
  navButton.append(navLabel);
  document.getElementById('nav').append(navButton);
  const context = {
    UI, document, navigator: { platform: 'MacIntel' },
    I18n: { t: (text) => translate(text) },
    setTimeout: (fn) => fn(),
    window: {
      TDSearch: {
        forApp: () => catalog,
        match: (query, entries, title) => entries.filter((entry) => String(title(entry)).toLowerCase().includes(query.trim().toLowerCase())).slice(0, 40),
      },
      addEventListener() {},
      matchMedia: () => ({ matches: true }),
    },
  };
  vm.createContext(context);
  vm.runInContext('globalThis.window = window;', context);
  vm.runInContext(read('shared/ui-search.js'), context, { filename: 'shared/ui-search.js' });
  context.UI.search();
  const input = document.body.querySelector('input') || document.body._children.flatMap((node) => node.querySelectorAll ? node.querySelectorAll('input') : []).find(Boolean);
  // querySelector in this DOM does not walk every tag. Read the field the dialog focused.
  const field = document.activeElement;
  assert.equal(field.getAttribute('role'), 'combobox');
  assert.equal(field.getAttribute('aria-expanded'), 'true');
  const list = document.getElementById('td-search-results');
  const paint = (value) => {
    field.value = value;
    field.listeners.get('input').forEach((fn) => fn({ target: field }));
  };
  const titles = () => list.children.map((row) => row.children[0].textContent);
  const wheres = () => list.children.map((row) => row.children[1].textContent);
  stats.created = 0;
  const queries = [];
  for (let i = 0; i < 40; i++) queries.push(`feature ${i % 8}`, `feature ${i % 8} `);
  for (const query of queries) paint(query);
  assert.ok(stats.created <= 12 * 3, `result nodes created ${stats.created}, the list is twelve rows`);
  assert.deepEqual(titles(), catalog.filter((entry) => entry.t.toLowerCase().includes('feature 7')).slice(0, 12).map((entry) => entry.t));
  assert.deepEqual(wheres(), titles().map(() => 'General'));
  assert.equal(list.children.filter((row) => row.getAttribute('aria-selected') === 'true').length, 1);
  assert.equal(list.children[0].getAttribute('aria-selected'), 'true');
  assert.equal(list.children[0].classList.contains('on'), true);
  assert.equal(field.getAttribute('aria-activedescendant'), list.children[0].id);
  assert.equal(document.activeElement, field);
  field.listeners.get('keydown').forEach((fn) => fn({ key: 'ArrowDown', isComposing: false, preventDefault() {}, stopPropagation() {} }));
  assert.equal(list.children[1].getAttribute('aria-selected'), 'true');
  assert.equal(list.children[0].getAttribute('aria-selected'), 'false');
  assert.equal(field.getAttribute('aria-activedescendant'), list.children[1].id);
  assert.equal(document.activeElement, field);
  translate = (text) => (text.startsWith('Feature') ? `XX ${text}` : text);
  paint('feature 0');
  assert.deepEqual(titles(), ['XX Feature 0']);
  assert.deepEqual(wheres(), ['General']);
  assert.equal(list.children[0].getAttribute('aria-selected'), 'true');
  assert.equal(document.activeElement, field);
});

function appsHarness(assets) {
  const created = { n: 0 };
  const element = (tag, props = {}, children = []) => {
    created.n++;
    const node = { tag, ...props, children: [], listeners: {}, value: '' };
    node.append = (...items) => { for (const item of items) if (item != null && item !== false) node.children.push(item); };
    node.replaceChildren = (...items) => { node.children = items.filter((item) => item != null && item !== false); };
    node.addEventListener = (type, fn) => { node.listeners[type] = fn; };
    for (const child of [].concat(children)) if (child != null && child !== false) node.append(child);
    return node;
  };
  let tab;
  const opened = [];
  const UI = {
    tab: (spec) => { if (spec.id === 'papps') tab = spec; },
    el: element,
    row: () => ({ setHint() {} }),
    card: (_title, children) => element('div', { class: 'card' }, children),
    button: (text, onclick) => element('button', { text, onclick }),
    appIcon: () => element('img'),
    deviceParts: { phoneAppsNotice: () => ({ el: element('div'), update() {} }) },
    phoneAssets: assets,
    phoneAssetsLoad: { status: 'ready' },
    state: { phone: { connected: { id: 'pixel', os: 'android', name: 'Pixel' }, bridge: { state: 'ready' }, assets: 1 } },
    api: {
      phoneOpenApp: (arg) => opened.push(arg),
      phoneAppInfo: (arg) => opened.push(arg),
      phoneAppMenu: (arg) => opened.push(arg),
    },
  };
  const context = {
    UI, navigator: { platform: 'MacIntel' },
    I18n: { t: (text, vars) => String(text).replace(/\{(\w+)\}/g, (_, key) => (vars && vars[key] != null ? vars[key] : `{${key}}`)) },
    window: {},
  };
  context.window.I18n = context.I18n;
  vm.createContext(context);
  vm.runInContext(read('shared/ui-mirror.js'), context, { filename: 'shared/ui-mirror.js' });
  const body = element('div');
  const render = tab.build(body);
  const grid = body.children.at(-1).children[0];
  const search = body.children[1].children[0];
  return { UI, render, grid, search, opened, created, context };
}

test('the Apps grid keeps tiles that are still on screen while a search narrows', () => {
  const apps = Array.from({ length: 400 }, (_, i) => ({ id: `app.${i}`, name: `App ${String(i).padStart(3, '0')}`, icon: `icon-${i}` }));
  const assets = {
    deviceId: 'pixel', apps,
    profileCatalog: { snapshot: 'snap-1', groups: [
      { kind: 'managed', state: 'ready', apps: [{ name: 'Work Mail', handle: 'work-mail' }] },
    ] },
  };
  const h = appsHarness(assets);
  h.render(h.UI.state);
  const first = h.created.n;
  const names = () => h.grid.children.filter((node) => node.class === 'phone-app-entry').map((node) => node.children[0].children[1].text);
  // A click's argument is built inside the page's realm, so compare its fields, not the object.
  const sent = () => JSON.parse(JSON.stringify(h.opened.at(-1)));
  assert.equal(names().length, 400);
  assert.equal(h.grid.children.at(-1).attrs['aria-label'], 'Work profile');
  const type = (value) => { h.search.value = value; h.search.oninput(); };
  type('app');
  type('app ');
  type('ap');
  type('App');
  assert.equal(h.created.n, first, 'a filter that still shows the same apps creates nothing');
  assert.equal(names().length, 400);
  assert.equal(names()[0], 'App 000');
  const tile = h.grid.children[12].children[0];
  tile.onclick();
  assert.deepEqual(sent(), { id: 'app.12', name: 'App 012' });
  type('app 01');
  assert.equal(h.created.n, first, 'narrowing reuses the tiles already built');
  assert.deepEqual(names(), Array.from({ length: 10 }, (_, i) => `App ${String(10 + i).padStart(3, '0')}`));
  h.grid.children[2].children[0].onclick();
  assert.deepEqual(sent(), { id: 'app.12', name: 'App 012' });
  type('');
  const stale = h.grid.children.find((node) => node.tag === 'section').children.at(-1);
  assert.equal(stale.attrs['aria-label'], 'Open Work Mail in Work profile');
  h.UI.phoneAssets = { ...assets, profileCatalog: { snapshot: 'snap-2', groups: [
    { kind: 'managed', state: 'ready', apps: [{ name: 'Work Mail', handle: 'work-mail-2' }] },
  ] } };
  h.render(h.UI.state);
  stale.onclick();
  assert.equal(h.opened.filter((arg) => arg.profile).length, 0, 'a replaced profile tile does not send the old handle');
  const fresh = h.grid.children.find((node) => node.tag === 'section').children.at(-1);
  fresh.onclick();
  assert.deepEqual(sent(), { profile: 'work-mail-2', profileSnapshot: 'snap-2' });
  const previous = h.context.I18n.t;
  h.context.I18n.t = (text, vars) => `DE ${previous(text, vars)}`;
  h.UI.state = { ...h.UI.state, phone: { ...h.UI.state.phone, assets: 2 } };
  h.render(h.UI.state);
  const section = h.grid.children.find((node) => node.tag === 'section');
  assert.equal(section.attrs['aria-label'], 'DE Work profile');
  assert.equal(section.children.at(-1).attrs['aria-label'], 'DE Open Work Mail in DE Work profile');
  assert.equal(h.grid.children[0].children[1].attrs['aria-label'], 'DE Open App 000’s App info on the phone');
});
