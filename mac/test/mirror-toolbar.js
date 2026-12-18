// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');

function fixture(deviceId, saved = new Map(), { title = '', rail = false } = {}) {
  class Element {
    constructor() {
      this.children = []; this.attrs = {}; this.dataset = {}; this.listeners = {};
      this.textContent = ''; this.title = ''; this.className = ''; this.innerHTML = '';
      this.classList = { add() {}, toggle() {} };
      this.style = { setProperty: (k, v) => { this.attrs[k] = v; } };
    }
    addEventListener(type, listener) { this.listeners[type] = listener; }
    append(...children) {
      for (const child of children) {
        if (child.parent) child.parent.children = child.parent.children.filter((c) => c !== child);
        this.children.push(child);
        child.parent = this;
      }
    }
    insertBefore(child, before) { this.append(child); this.children.splice(this.children.indexOf(child), 1); this.children.splice(this.children.indexOf(before), 0, child); }
    querySelector() { return tools; }
    setAttribute(k, v) { this.attrs[k] = v; }
    get options() { return this.children; }
    getBoundingClientRect() { return { height: 72 }; }
  }
  const body = new Element(), bar = new Element(), tools = new Element(), nav = new Element();
  const titleEl = new Element();
  titleEl.textContent = title;
  bar.append(titleEl, tools);
  body.append(bar, nav);
  const sent = [];
  const changes = [];
  const root = {
    localStorage: { getItem: (k) => saved.get(k), setItem: (k, v) => saved.set(k, v) },
    ResizeObserver: class { observe() {} },
    PlayerI18n: { t: (s) => s, onChange: (fn) => changes.push(fn) },
    addEventListener() {},
  };
  const api = { send: (m) => sent.push(m), on() {} };
  const document = {
    body,
    title: '',
    getElementById: (id) => (id === 'bar' ? bar : id === 'title' ? titleEl : null),
    createElement: () => new Element(),
  };
  const context = vm.createContext({ window: root, document });
  vm.runInContext(fs.readFileSync(require.resolve('../mirror-toolbar'), 'utf8'), context);
  let railUi = null;
  let mounted = { nav };
  if (rail) {
    // The real side rail, so its buttons' names are the ones the window gets.
    vm.runInContext(fs.readFileSync(require.resolve('../../shared/mirror-rail'), 'utf8'), context);
    railUi = root.MirrorRail({ api, canvas: { focus() {} }, kind: 'screen' });
    mounted = railUi.mount(tools);
  }
  const ui = root.MirrorToolbar({ deviceId, rail: mounted, api });
  const select = (value) => { ui.select.value = value; ui.select.onchange(); };
  return { body, bar, tools, nav, ui, select, saved, sent, document, titleEl, railUi, changes };
}

test('dock moves the real controls and rail, reserves picture space, and persists only for the paired device', () => {
  const f = fixture('phone-A');
  assert.equal(f.tools.parent, f.bar);
  f.select('above');
  assert.equal(f.tools.parent, f.ui.dock);
  assert.equal(f.nav.parent, f.ui.dock);
  assert.equal(f.body.dataset.toolbar, 'above');
  assert.equal(f.body.attrs['--toolbar-height'], '72px');
  assert.equal(f.sent.at(-1).height, 72);
  f.select('below');
  assert.equal(f.body.dataset.toolbar, 'below');
  assert.equal(fixture('phone-A', f.saved).body.dataset.toolbar, 'below');
  assert.equal(fixture('phone-B', f.saved).body.dataset.toolbar, 'window');
  f.select('window');
  assert.equal(f.tools.parent, f.bar);
  assert.equal(f.nav.parent, f.body);
  assert.equal(f.sent.at(-1).height, 0);
  assert.equal(f.ui.select.attrs['aria-label'], 'Toolbar position');
  let stopped = 0;
  f.ui.select.listeners.keydown({ stopPropagation() { stopped++; } });
  f.ui.select.listeners.keyup({ stopPropagation() { stopped++; } });
  assert.equal(stopped, 2, 'local selector keys never become phone input');
});

test('corrupt saved positions fall back safely and an unidentified viewer writes no shared preference', () => {
  const saved = new Map([['twindesk.mirrorToolbar.phone-A', 'unexpected']]);
  const f = fixture('phone-A', saved);
  assert.equal(f.body.dataset.toolbar, 'window');
  f.select('not-a-position');
  assert.equal(f.tools.parent, f.bar);
  const unknown = fixture('');
  unknown.select('below');
  assert.equal(unknown.saved.size, 0);
  assert.equal(unknown.body.dataset.toolbar, 'below');
});

test('every toolbar button has a name and a tooltip, and the window title names the device', () => {
  const html = fs.readFileSync(path.join(__dirname, '../phoneview.html'), 'utf8');
  const iconButtons = [...html.matchAll(/<button\b[^>]*>[\s\S]*?<\/button>/g)]
    .map((m) => m[0]).filter((tag) => tag.includes('<svg'));
  assert.ok(iconButtons.length >= 8, 'the toolbar is icon buttons');
  const ids = iconButtons.map((tag) => /id="([^"]+)"/.exec(tag)?.[1]);
  for (const id of ['b-back', 'b-home', 'b-recents', 'b-notifs', 'b-torch', 'b-flip', 'b-zoomin', 'b-zoomout', 'b-pin']) {
    assert.ok(ids.includes(id), `${id} stays in the toolbar`);
  }
  for (const tag of iconButtons) {
    const name = /id="([^"]+)"/.exec(tag)?.[1] || tag.slice(0, 40);
    assert.match(tag, /\stitle="[^"]+"/, `${name} has a tooltip`);
    assert.match(tag, /\saria-label="[^"]+"/, `${name} has an accessible name`);
  }
  const f = fixture('phone-A', new Map(), { title: 'Alex Z8U', rail: true });
  assert.equal(f.document.title, 'Alex Z8U', 'the window title carries the device name');
  assert.equal(f.ui.select.title, 'Toolbar position');
  assert.equal(f.ui.select.attrs['aria-label'], 'Toolbar position');
  assert.ok(f.railUi.mount && f.railUi.controls.length, 'the real rail is mounted');
  for (const control of f.railUi.controls) {
    assert.ok(control.el.title, `${control.k} has a tooltip`);
    assert.ok(control.el.attrs['aria-label'], `${control.k} has an accessible name`);
  }
  f.titleEl.textContent = 'MJ iPad';
  for (const change of f.changes) change();
  assert.equal(f.document.title, 'MJ iPad', 'a retitled toolbar retitles the window');
});

test('both view windows place the traffic lights on their toolbar row', () => {
  const sources = {
    '../phoneview.js': ["titleBarStyle: 'hiddenInset'", 'trafficLightPosition: { x: 18, y: 10 }'],
    '../pcview.js': ["titleBarStyle: 'hiddenInset'", 'trafficLightPosition: { x: 18, y: 18 }'],
  };
  for (const [file, lines] of Object.entries(sources)) {
    const src = fs.readFileSync(path.join(__dirname, file), 'utf8');
    for (const line of lines) assert.ok(src.includes(line), `${file} has ${line}`);
  }
});
