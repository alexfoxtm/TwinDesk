// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Hotkey layout (upstream 8249ef7a): the picker leaves the Keyboard page. That commit does not put it
// on the Mouse page, so this fork keeps the same select, saved keys.hotkey and keep-on card there,
// in one-to-one and Multi-device. Keyboard-only switching stays on Keyboard and hides in Multi-device.
// The five guarded Mouse pages also get one portals case: the card is built when CursorPortalsUI is the
// classic-script binding, and left out when that script is absent. Mac Direct is unchanged.
// Run: node shared/test/hotkey-picker.js
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const path = require('node:path');
const vm = require('node:vm');
const P = require('../protocol.js');

const root = path.join(__dirname, '../..');
const SWITCH = 'Switch the keyboard with the mouse sharing shortcut';

class Element {
  constructor(tag) {
    this.tag = tag;
    this.children = [];
    this.attributes = {};
    this.dataset = {};
    this.style = {};
    this.className = '';
    this.textContent = '';
    this.hidden = false;
    this.disabled = false;
    this.checked = false;
    this.parent = null;
    this._value = '';
    const cls = new Set();
    this.classList = {
      add: (c) => cls.add(c),
      toggle: (c, on) => (on ? cls.add(c) : cls.delete(c)),
      contains: (c) => cls.has(c),
    };
  }

  setAttribute(name, value) { this.attributes[name] = String(value); }

  append(...nodes) {
    for (const node of nodes) {
      if (node && typeof node === 'object') node.parent = this;
      this.children.push(node);
    }
    if (this.tag === 'select' && !this._value) {
      const first = this.children.find((child) => child && child.value);
      if (first) this._value = first.value;
    }
  }

  replaceChildren(...nodes) {
    this.children = [];
    if (this.tag === 'select') this._value = '';
    this.append(...nodes);
  }

  get options() { return this.children; }
  get value() { return this._value; }
  set value(v) { this._value = String(v); }
  get firstChild() { return this.children[0] || null; }
  get lastChild() { return this.children[this.children.length - 1] || null; }

  querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
  querySelectorAll(sel) { return walk(this).filter((node) => matches(node, sel)); }
  closest(sel) {
    let node = this;
    while (node) {
      if (matches(node, sel)) return node;
      node = node.parent;
    }
    return null;
  }
}

function walk(node, out = []) {
  if (!node || typeof node !== 'object') return out;
  out.push(node);
  for (const child of node.children || []) walk(child, out);
  return out;
}

function matches(node, sel) {
  if (!node || !node.tag) return false;
  if (sel === 'input') return node.tag === 'input';
  if (sel === '[data-side]') return !!(node.dataset && Object.prototype.hasOwnProperty.call(node.dataset, 'side'));
  if (sel === '[data-os]') return !!(node.dataset && Object.prototype.hasOwnProperty.call(node.dataset, 'os'));
  if (sel === '[data-peer]') return !!(node.dataset && Object.prototype.hasOwnProperty.call(node.dataset, 'peer'));
  if (sel === '[data-literal]') return !!(node.dataset && Object.prototype.hasOwnProperty.call(node.dataset, 'literal'));
  if (sel === '.route') return String(node.className).split(/\s+/).includes('route');
  return false;
}

function hotkeySelects(root) {
  return walk(root).filter((node) => node.tag === 'select' && (node.options || []).some((option) => option.value === 'AltRight'));
}

function cardWrap(root, title) {
  const span = walk(root).find((node) => node.tag === 'span' && node.textContent === title);
  let node = span;
  while (node && !String(node.className).includes('card-wrap')) node = node.parent;
  return node;
}

function rowOf(node) {
  let current = node;
  while (current && !String(current.className).split(/\s+/).includes('row')) current = current.parent;
  return current;
}

function hintOf(row) {
  return walk(row).find((node) => String(node.className).split(/\s+/).includes('hint'));
}

function state(over = {}) {
  const hotkey = Object.prototype.hasOwnProperty.call(over, 'hotkey') ? over.hotkey : 'ControlLeft';
  return {
    mesh: over.mesh,
    macName: 'Studio',
    device: { name: 'Studio' },
    client: { id: 'peer', name: 'Office', os: 'win' },
    peer: { name: 'Office', os: 'win' },
    keys: {
      hotkey, swapCtrlCmd: false, lockKeys: '', emergencyKeys: 'Control+Alt+Command+Escape',
    },
    kvm: {
      mouse: !!over.mouse, linked: over.linked !== false, hotkeySwitch: !!over.hotkeySwitch,
      keyboard: true, shared: true, beDriven: true, driveOther: true, gestures: true,
      syncPads: false, shakeHome: true, ble: true, speed: 1, scrollSpeed: 1, reverseScroll: false,
      resistancePx: 120, crossingModifier: '', portalsOn: false, pcSide: 'right',
    },
    kvmState: {
      linked: over.linked !== false, paused: false, locked: false, mode: 'home', helper: '', message: '',
      map: { mine: [], theirs: [], along: null },
    },
    link: { state: 'connected' },
    input: { where: 'home', locked: false },
    phone: {},
  };
}

function portalCard() {
  const wrap = new Element('div');
  wrap.className = 'card-wrap cp-card';
  const title = new Element('span');
  title.textContent = 'Cursor portals';
  wrap.append(title);
  return { el: wrap, update() {} };
}

function load(kit, page, portals) {
  const calls = { keys: [], kvm: [] };
  const document = {
    activeElement: null,
    createElement: (tag) => new Element(tag),
    createElementNS: (_ns, tag) => new Element(tag),
    createTextNode: (text) => ({ textContent: text }),
    querySelectorAll: () => [],
  };
  const ctx = {
    document,
    console,
    MacShareProtocol: P,
    I18n: {
      t(text, vars) {
        if (!vars) return text;
        return String(text).replace(/\{(\w+)\}/g, (match, name) => (
          Object.prototype.hasOwnProperty.call(vars, name) ? String(vars[name]) : match
        ));
      },
    },
    macshare: {
      setKeys(value) { calls.keys.push({ ...value }); },
      setKvm(value) { calls.kvm.push({ ...value }); },
      setNet() {},
      setPhone() {},
      moveKvm() {},
      identifyDisplays() {},
    },
    addEventListener() {},
    removeEventListener() {},
    dispatchEvent() {},
    KvmMapUI: { create: () => ({ el: new Element('div'), update() {} }) },
  };
  if (portals === 'lexical') ctx.__portalsCard = portalCard();
  else if (portals !== 'absent') ctx.CursorPortalsUI = { create: () => ({ el: new Element('div'), update() {} }) };
  ctx.window = ctx;
  vm.createContext(ctx);
  for (const file of [kit, page]) {
    if (portals === 'lexical' && file === page) {
      vm.runInContext('const CursorPortalsUI = { create() { return __portalsCard; } };', ctx, { filename: 'shared/ui-cursor-portals.js' });
    }
    vm.runInContext(fs.readFileSync(path.join(root, file), 'utf8'), ctx, { filename: file });
    if (ctx.UI && typeof ctx.UI.dirSection !== 'function') {
      ctx.UI.dirSection = (rows) => {
        const sec = new Element('div');
        sec.className = 'dir-sec';
        sec.append(...[].concat(rows || []).filter(Boolean));
        return sec;
      };
    }
    if (ctx.UI && typeof ctx.UI.groupedSections !== 'function') {
      ctx.UI.groupedSections = (groups) => {
        const wrap = new Element('div');
        wrap.className = 'grouped';
        wrap.append(...(groups || []).flatMap((g) => g.cards || []));
        return wrap;
      };
    }
    if (ctx.UI && typeof ctx.UI.dirOne !== 'function') {
      ctx.UI.dirOne = (a, b) => ctx.UI.el('div', { class: 'card dir-one' }, [a, b].filter(Boolean));
    }
  }
  const tab = ctx.UI.tabs.find((item) => item.id === (page.includes('keyboard') ? 'keyboard' : 'cursor'));
  const body = new Element('div');
  const render = tab.build(body);
  return { calls, body, render, ctx };
}

function keyboard(os) {
  const { calls, body, render } = load(`${os}/ui-kit.js`.replace('mac/ui-kit.js', 'mac/control.js'), `${os}/ui-keyboard.js`);
  assert.equal(hotkeySelects(body).length, 0, `${os} keyboard no longer has the hotkey picker`);
  const card = cardWrap(body, 'Keyboard switching');
  assert.ok(card, `${os} keyboard switching card`);
  const sw = walk(body).find((node) => node.attributes && node.attributes['aria-label'] === SWITCH);
  assert.ok(sw, `${os} keyboard switching switch`);

  render(state({ mouse: true, linked: true }));
  assert.equal(card.hidden, false, `${os} one-to-one shows keyboard switching`);
  assert.equal(sw.disabled, true, `${os} switching waits until mouse sharing is off`);
  assert.equal(hintOf(rowOf(sw)).textContent, 'Only while mouse sharing is off');

  render(state({ mouse: true, linked: false }));
  assert.equal(sw.disabled, false, `${os} sharing already off by the shortcut still allows keyboard switching`);

  render(state({ mouse: false, linked: true }));
  assert.equal(sw.disabled, false);
  assert.equal(hintOf(rowOf(sw)).textContent, 'Double-tap the shortcut to type on Office and back');
  sw.checked = true;
  sw.onchange();
  assert.deepEqual(calls.kvm.at(-1), { hotkeySwitch: true, mouse: false, shared: true });
  const saved = { ...state().kvm, ...calls.kvm.at(-1) };
  sw.checked = false;
  sw.onchange();
  assert.deepEqual(calls.kvm.at(-1), { hotkeySwitch: false });
  assert.deepEqual(calls.keys, [], `${os} keyboard switching does not rewrite the saved hotkey`);

  render(state({ mesh: { autoJoin: true, shareLogs: true }, mouse: false }));
  assert.equal(card.hidden, true, `${os} multi-device hides keyboard switching`);
  return saved;
}

function meshKeyboardRestart(os, direct) {
  const entry = path.join(root, os, 'mesh/kvm.js');
  const loadModule = Module._load;
  let Kvm;
  try {
    Module._load = function (id, parent, ...args) {
      if (id === './store' && parent?.filename === entry) return { saveSettings() {} };
      return loadModule.call(this, id, parent, ...args);
    };
    const kvm = require(entry);
    Kvm = kvm.Kvm || kvm;
  } finally {
    Module._load = loadModule;
  }
  const settings = { kvm: JSON.parse(JSON.stringify(direct)) };
  const events = [];
  const kvm = Object.assign(Object.create(Kvm.prototype), {
    mode: 'home', settings, getSettings: () => settings,
    hub: { selectedId: 'peer', bus: { connectedIds: () => ['peer'] } },
    helper: { send: (...args) => events.push(args) },
    _transportOf: () => 'ip', _canDrive: () => true,
    _take: () => events.push(['take']),
    config: () => events.push(['config']), applyConfig: () => events.push(['config']),
    emit() {}, onChange() {},
  });
  kvm._onHelper('hotkey', {});
  assert.deepEqual(events, [['config']], `${os}: Mesh uses the cursor toggle after a Direct restart`);
  assert.equal(settings.kvm.mouse, true);
  assert.equal(settings.kvm.hotkeySwitch, true, `${os}: the saved Direct preference survives`);
}

function mouse(os, page) {
  const kit = os === 'mac' ? 'mac/control.js' : `${os}/ui-kit.js`;
  const { calls, body, render } = load(kit, page);
  const selects = hotkeySelects(body);
  assert.equal(selects.length, 1, `${page} keeps one hotkey picker`);
  const sel = selects[0];
  assert.deepEqual(sel.options.map((option) => option.value), P.HOTKEYS, `${page} lists the saved hotkey choices`);
  const card = cardWrap(body, 'Hotkey');
  assert.ok(card, `${page} hotkey card`);
  assert.equal(card.hidden, false);
  const inner = walk(card).find((node) => String(node.className).split(/\s+/).includes('keep-on'));
  assert.ok(inner, `${page} hotkey stays available when mouse sharing is off`);

  render(state({ hotkey: 'ShiftLeft', mouse: true }));
  assert.equal(sel.value, 'ShiftLeft', `${page} shows the saved hotkey`);
  render(state({ hotkey: '', mouse: false }));
  assert.equal(sel.value, 'AltRight', `${page} falls back to Right Alt`);
  sel.value = 'MetaRight';
  sel.onchange();
  assert.deepEqual(calls.keys.at(-1), { hotkey: 'MetaRight' }, `${page} writes settings.keys.hotkey`);
  assert.equal(calls.kvm.length, 0, `${page} picker does not change sharing by itself`);

  render(state({ mesh: { autoJoin: true }, hotkey: 'AltLeft' }));
  assert.equal(card.hidden, false, `${page} picker stays in multi-device`);
  assert.equal(sel.value, 'AltLeft');

  render(state({ hotkey: 'ControlRight', mouse: false }));
  assert.equal(sel.value, 'ControlRight', `${page} shows the saved hotkey while sharing is off`);
}

for (const os of ['mac', 'linux', 'windows']) {
  meshKeyboardRestart(os, keyboard(os));
  mouse(os, `${os}/ui-cursor.js`);
  mouse(os, `${os}/mesh/ui-cursor.js`);
}

// One case per guarded renderer. Mac Direct keeps its unconditional CursorPortalsUI.create().
for (const [os, page] of [
  ['mac', 'mac/mesh/ui-cursor.js'],
  ['windows', 'windows/ui-cursor.js'],
  ['windows', 'windows/mesh/ui-cursor.js'],
  ['linux', 'linux/ui-cursor.js'],
  ['linux', 'linux/mesh/ui-cursor.js'],
]) {
  const kit = os === 'mac' ? 'mac/control.js' : `${os}/ui-kit.js`;
  const loaded = load(kit, page, 'lexical');
  assert.equal(loaded.ctx.CursorPortalsUI, undefined, `${page} module is a lexical binding, not window.CursorPortalsUI`);
  assert.ok(cardWrap(loaded.body, 'Cursor portals'), `${page} constructs the card when the module is loaded`);
  const absent = load(kit, page, 'absent');
  assert.equal(cardWrap(absent.body, 'Cursor portals'), undefined, `${page} does not construct the card when the module is absent`);
}

console.log('hotkey picker: keyboard switching is one-to-one; the saved shortcut stays on Mouse for direct and mesh');
