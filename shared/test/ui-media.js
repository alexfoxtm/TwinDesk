// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Photos (shared/ui-media.js): localized day headings over loaded items, Select mode
// local-calendar day selection, preserved flows, Remove disarming, the 300-item selection
// cap, and thumbnail lifetime.
// Run: node --test shared/test/ui-media.js
'use strict';

const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const vm = require('node:vm');
const { test } = require('node:test');
// These fixtures cross UTC midnight so UTC grouping cannot pass by coincidence.
process.env.TZ = 'America/Los_Angeles';

const source = fs.readFileSync(require.resolve('../ui-media.js'), 'utf8');
const updaterSource = fs.readFileSync(require.resolve('../ui-updater-modal.js'), 'utf8');
const I18n = require('../i18n.js');
const P = require('../protocol.js');
const { PhoneHub } = require('../phonehub.js');

function mountMedia({ canRemove = true, canTrash = false, deviceId = 'fixture-phone', session = 0, locale = 'en', updater = false, updaterAfterPage = false } = {}) {
  const received = new Map();
  const asked = [];
  const acted = [];
  const deviceListeners = [];
  const stateListeners = [];
  const docListeners = new Map();
  const winListeners = new Map();
  // Deterministic operation counts for the cost tests: a repaint's class toggles, a
  // day label's date formatting and a picker option's creation, whatever the size of
  // the loaded library.
  const ops = { toggles: 0, dayLabels: 0, options: 0, optionMoves: 0, optionRemoves: 0 };
  class CountingDate extends Date {
    toLocaleDateString(...args) { ops.dayLabels++; return super.toLocaleDateString(...args); }
  }

  function makeEmitter(map) {
    return {
      addEventListener(type, fn, opts) {
        const cap = typeof opts === 'boolean' ? opts : !!(opts && opts.capture);
        if (!map.has(type)) map.set(type, []);
        map.get(type).push({ fn, cap });
      },
      removeEventListener(type, fn) {
        const list = map.get(type);
        if (!list) return;
        const i = list.findIndex((x) => x.fn === fn);
        if (i >= 0) list.splice(i, 1);
      },
      dispatch(type, event = {}) {
        const ev = { defaultPrevented: false, stopped: false, preventDefault() { this.defaultPrevented = true; }, stopPropagation() { this.stopped = true; }, ...event };
        const list = (map.get(type) || []).slice();
        for (const l of list.filter((x) => x.cap)) l.fn(ev);
        if (!ev.stopped) for (const l of list.filter((x) => !x.cap)) l.fn(ev);
        return ev;
      },
    };
  }

  function makeClassList(node) {
    const set = new Set();
    const sync = (cls) => {
      set.clear();
      for (const c of String(cls || '').split(/\s+/).filter(Boolean)) set.add(c);
    };
    return {
      sync,
      add(...cls) { for (const c of cls) if (c) set.add(c); node._className = [...set].join(' '); },
      remove(...cls) { for (const c of cls) set.delete(c); node._className = [...set].join(' '); },
      toggle(c, force) {
        ops.toggles++;
        const on = force === undefined ? !set.has(c) : !!force;
        if (on) set.add(c); else set.delete(c);
        node._className = [...set].join(' ');
        return on;
      },
      contains(c) { return set.has(c); },
    };
  }

  // Focus, as much as the photos grid needs it: a button or a control with tabindex can take
  // focus, a plain div (a day heading) cannot, and removing or hiding the focused node hands
  // the focus back to the body, as a browser does.
  const focusState = { active: null };
  const inside = (node, root) => {
    for (let cur = node; cur; cur = cur.parentNode) if (cur === root) return true;
    return false;
  };
  const detach = (n) => {
    if (focusState.active && inside(focusState.active, n)) focusState.active = null;
    n.parentNode = null;
  };

  const el = (tag, props = {}, children = []) => {
    const listeners = new Map();
    const em = makeEmitter(listeners);
    if (String(tag).toLowerCase() === 'option') ops.options++;
    const node = {
      tag: String(tag).toLowerCase(),
      children: [],
      parentNode: null,
      attrs: { ...(props.attrs || {}) },
      dataset: {},
      style: {},
      _hidden: false,
      disabled: false,
      value: '',
      title: '',
      textContent: '',
      _className: '',
      _rect: null,
      capturedPointers: new Set(),
      setPointerCapture(id) { this.capturedPointers.add(id); },
      releasePointerCapture(id) { this.capturedPointers.delete(id); },
      get tabIndex() {
        if (this.attrs.tabindex !== undefined) return Number(this.attrs.tabindex);
        if (this.disabled) return -1;
        return ['button', 'select', 'input', 'textarea', 'a'].includes(this.tag) ? 0 : -1;
      },
      focus() { if (this.tabIndex >= 0) focusState.active = this; },
      blur() { if (focusState.active === this) focusState.active = null; },
      // A browser button's click: nothing happens while it is disabled.
      click() { if (!this.disabled && typeof this.onclick === 'function') this.onclick(); },
      getBoundingClientRect() { return typeof this._rect === 'function' ? this._rect() : (this._rect || { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 }); },
      // Visibility as the layout reports it: nothing in a hidden subtree. The real
      // shared/ui-media.js reads it through getClientRects, as ui-search.js reads its dialogs.
      getClientRects() {
        for (let cur = this; cur; cur = cur.parentNode) if (cur._hidden) return [];
        return [{ left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 }];
      },
      closest(sel) {
        let cur = this;
        while (cur) {
          if (cur.matches && cur.matches(sel)) return cur;
          cur = cur.parentNode;
        }
        return null;
      },
      addEventListener: em.addEventListener,
      removeEventListener: em.removeEventListener,
      dispatch: em.dispatch,
      setAttribute(k, v) { this.attrs[k] = String(v); },
      getAttribute(k) { return this.attrs[k]; },
      removeAttribute(k) { delete this.attrs[k]; },
      remove() {
        if (!this.parentNode) return;
        const i = this.parentNode.children.indexOf(this);
        if (i >= 0) this.parentNode.children.splice(i, 1);
        if (this.tag === 'option') ops.optionRemoves++;
        detach(this);
      },
      insertBefore(n, ref) {
        if (!n || typeof n !== 'object') return n;
        if (n.parentNode) {
          const i = n.parentNode.children.indexOf(n);
          if (i >= 0) n.parentNode.children.splice(i, 1);
        }
        const at = ref ? this.children.indexOf(ref) : -1;
        if (at >= 0) this.children.splice(at, 0, n); else this.children.push(n);
        n.parentNode = this;
        if (n.tag === 'option') ops.optionMoves++;
        return n;
      },
      matches(selector) {
        return selector.split(',').map((s) => s.trim()).some((s) => {
          if (s.startsWith('.')) return this.classList.contains(s.slice(1));
          if (s.startsWith('[') && s.endsWith(']')) {
            const m = s.slice(1, -1).match(/^([^=]+)(?:="([^"]*)")?$/);
            if (!m) return false;
            const name = m[1].trim();
            const actual = name.startsWith('data-') ? this.dataset[name.slice(5)] : this.attrs[name];
            return m[2] === undefined ? actual !== undefined : String(actual) === m[2];
          }
          return this.tag === s.toLowerCase();
        });
      },
      querySelector(selector) {
        const stack = [...this.children];
        while (stack.length) {
          const cur = stack.shift();
          if (!cur || typeof cur !== 'object') continue;
          if (cur.matches(selector)) return cur;
          if (cur.children) stack.unshift(...cur.children);
        }
        return null;
      },
      querySelectorAll(selector) {
        const out = [];
        const stack = [...this.children];
        while (stack.length) {
          const cur = stack.shift();
          if (!cur || typeof cur !== 'object') continue;
          if (cur.matches(selector)) out.push(cur);
          if (cur.children) stack.unshift(...cur.children);
        }
        return out;
      },
      append(...nodes) {
        for (const n of nodes) {
          if (n == null || n === false) continue;
          if (typeof n === 'object') {
            n.parentNode = this;
            if (n.tag === 'option') ops.optionMoves++;
          }
          this.children.push(n);
        }
      },
      replaceChildren(...nodes) {
        for (const c of this.children) {
          if (c && typeof c === 'object') {
            if (c.tag === 'option') ops.optionRemoves++;
            detach(c);
          }
        }
        this.children = [];
        this.append(...nodes);
      },
    };
    node.classList = makeClassList(node);
    Object.defineProperty(node, 'className', {
      get() { return node._className; },
      set(v) { node._className = String(v || ''); node.classList.sync(node._className); },
    });
    Object.defineProperty(node, 'hidden', {
      get() { return node._hidden; },
      set(v) {
        node._hidden = !!v;
        if (node._hidden && focusState.active && inside(focusState.active, node)) focusState.active = null;
      },
    });
    if (tag === 'img') Object.defineProperty(node, 'src', {
      get() { return node.getAttribute('src'); },
      set(v) { node.setAttribute('src', v); },
    });
    for (const [k, v] of Object.entries(props)) {
      if (k === 'class') node.className = v;
      else if (k === 'text') node.textContent = v;
      else if (k === 'attrs') continue;
      else node[k] = v;
    }
    node.append(...[].concat(children));
    return node;
  };
  const bodyEl = el('body');

  let tab;
  const state = {
    hub: {
      media: true, connected: true,
      ...(deviceId ? { deviceId, session } : {}),
      perm: { media: { perm: 'ok', remove: canRemove, trash: canTrash, alerts: false } },
      name: 'Galaxy',
    },
  };
  const UI = {
    el,
    state,
    api: { hub: (msg) => acted.push(JSON.parse(JSON.stringify(msg))), photoBackup() {}, onState: (fn) => stateListeners.push(fn) },
    tab(def) { tab = def; },
    hubTop: () => ({ el: el('div'), render() {} }),
    segmented(options, onChange) {
      const box = el('div', { class: 'seg' });
      const btns = options.map((o) => {
        const b = el('button', { text: o.label });
        b.onclick = () => onChange(o.value);
        box.append(b);
        return [o.value, b];
      });
      return {
        el: box,
        set(v) { for (const [val, b] of btns) b.classList.toggle('on', val === v); },
        click(v) { btns.find(([val]) => val === v)[1].onclick(); },
      };
    },
    button(label, onClick, cls = '') {
      const b = el('button', { class: `btn ${cls}`.trim(), text: label });
      b.onclick = onClick;
      return b;
    },
    switch: () => { const s = el('input', { type: 'checkbox' }); return { el: s, set(v) { s.checked = !!v; }, disable() {} }; },
    saveFolderButton() {
      const b = el('button', { class: 'btn small' });
      b.update = () => {};
      return b;
    },
    row(label, hint, controls = []) {
      const r = el('div', { class: 'row' }, controls.map((c) => (c && c.el) || c));
      r.setHint = () => {};
      return r;
    },
    card(title, rows) { return el('div', { class: 'card-wrap' }, rows); },
    fill: (s) => String(s || '').replace('{me}', 'Mac'),
    receivedName: () => 'Downloads',
    duration: (s) => `0:${String(Math.floor(s)).padStart(2, '0')}`,
    bytes: (n) => `${n} B`,
    hubOn: (type, fn) => received.set(type, fn),
    hubAsk: (msg) => asked.push(JSON.parse(JSON.stringify(msg))),
    hubReady: (s) => !!(s?.hub?.media && s.hub.connected && ['ok', 'partial'].includes(s.hub.perm.media.perm)),
    onBle: (s) => s?.client?.transport === 'ble',
    onShown() {},
    onDeviceChange: (fn) => deviceListeners.push(fn),
  };

  class FakeObserver {
    observe() {}
    unobserve() {}
  }

  const contentEl = el('div', { attrs: { id: 'content' } });
  const winEm = makeEmitter(winListeners);
  const docEm = makeEmitter(docListeners);
  const win = { I18n: I18n.create(locale), addEventListener: winEm.addEventListener, removeEventListener: winEm.removeEventListener, dispatch: winEm.dispatch };
  const doc = {
    readyState: 'complete',
    body: bodyEl,
    createElement: (tag) => el(tag),
    get activeElement() { return focusState.active || bodyEl; },
    set activeElement(v) { focusState.active = v === bodyEl ? null : v; },
    getElementById: (id) => (id === 'content' ? contentEl : null),
    querySelectorAll: (selector) => bodyEl.querySelectorAll(selector),
    addEventListener: docEm.addEventListener,
    removeEventListener: docEm.removeEventListener,
    dispatch: docEm.dispatch,
  };
  const context = {
    UI,
    window: win,
    document: doc,
    navigator: { platform: 'MacIntel' },
    IntersectionObserver: FakeObserver,
    Date: CountingDate,
    setTimeout,
    clearTimeout,
    console,
  };
  vm.runInNewContext(source, context);
  // The real update prompt, so its focus and its own Escape handler are the shipped ones.
  // Its keydown listener is registered when its elements are made: loading it before the page
  // puts the prompt's listener first, loading it after puts the viewer's first.
  if (updater && !updaterAfterPage) vm.runInNewContext(updaterSource, context);

  const body = el('section');
  const page = el('div');
  const render = tab.build(body, page);
  render(state);
  if (updater && updaterAfterPage) vm.runInNewContext(updaterSource, context);
  const updaterOverlay = updater
    ? bodyEl.children.find((n) => n.classList && n.classList.contains('updater-overlay')) || null
    : null;
  const pushState = () => {
    if (!page.hidden) render(state);
    for (const fn of stateListeners) fn(state);
  };

  const wrap = body.children[3];
  const viewer = body.children[4];
  const [viewerStage, viewerBar] = viewer.children;
  const [prevBtn, bigImg, nextBtn] = viewerStage.children;
  const [, bigRemove, bigCopy, , , , bigSave, , closeBtn] = viewerBar.children;
  const [albumList, main] = wrap.children;
  const [bar, moveBar, grid] = main.children;
  const [moveNote, moveTrash, moveKeep, moveRetry] = moveBar.children;
  const [filterEl, , status, dayWrap, , removeBtn, saveBtn, selectBtn, selectionLimit, startMove] = bar.children;
  const [daySelect, dayBtn] = dayWrap.children;

  const tiles = () => grid.children.filter((n) => n.classList.contains('hub-tile'));
  const dayHeadings = () => grid.children.filter((n) => n.classList.contains('hub-day'));
  const tileIds = () => tiles().map((t) => t.dataset.id);
  const chosenIds = () => tiles().filter((t) => t.classList.contains('chosen')).map((t) => t.dataset.id);
  const tileById = (id) => tiles().find((t) => t.dataset.id === id);
  const dragBox = () => grid.children.find((n) => n.classList.contains('hub-drag-box'));
  const deliverList = (items, extra = {}) => {
    const { deviceId, session } = state.hub;
    received.get('media.list')({ kind: 'all', before: '', more: false, next: '', items, phone: { deviceId, session }, ...extra });
  };
  const deliver = (type, msg) => {
    const { deviceId, session } = state.hub;
    received.get(type)({ phone: { deviceId, session }, ...msg });
  };
  const deliverAlbums = (items) => deliver('media.albums', { items });
  const deliverDelete = (m) => deliver('media.delete', m);
  const deliverView = (m) => deliver('media.view', m);
  const deliverThumb = (m) => deliver('media.thumb', m);
  const pickDay = (key) => { daySelect.value = key; daySelect.onchange(); };
  const clickFilter = (label) => filterEl.children.find((b) => b.textContent === label).onclick();
  const changeDevice = () => { page.hidden = true; for (const fn of deviceListeners) fn(); };

  return {
    state, asked, acted, startMove, moveBar, moveNote, moveTrash, moveKeep, moveRetry, ops,
    deliverMove: (m) => deliver('media.move', { key: state.hub.photoMoveKey, ...m }), wrap, viewer, viewerStage, prevBtn, bigImg, nextBtn, bigRemove, bigCopy, bigSave, closeBtn, grid, contentEl, doc, win, page, pushState, updaterOverlay,
    albumList, status, selectionLimit, dayWrap, daySelect, dayBtn, removeBtn, saveBtn, selectBtn, dragBox,
    tiles, tileIds, chosenIds, tileById, dayHeadings, deliverList, deliverAlbums, deliverDelete, deliverView, deliverThumb, pickDay, clickFilter, changeDevice, render,
  };
}

function localTs(y, m, d, h, min = 0) {
  return new Date(y, m - 1, d, h, min, 0, 0).getTime();
}

test('Select mode selects loaded items for one local-calendar day without fetching, preserves order/flows, and disarms Remove', () => {
  const f = mountMedia({ canRemove: true });
  const day27Late = localTs(2026, 11, 27, 23, 55);
  const day27Early = localTs(2026, 11, 27, 0, 5);
  const day26Late = localTs(2026, 11, 26, 23, 50);
  const day26Noon = localTs(2026, 11, 26, 12, 0);

  f.deliverList([
    // A photo recently copied onto the phone can have an older capture date than the next row.
    { id: 'i3', video: false, at: day26Late, name: 'IMG_3.jpg', size: 100 },
    { id: 'i1', video: false, at: day27Late, name: 'IMG_1.jpg', size: 100 },
    { id: 'i2', video: false, at: day27Early, name: 'IMG_2.jpg', size: 100 },
    { id: 'v4', video: true, at: day26Noon, name: 'VID_4.mp4', size: 200, dur: 4000 },
  ], { more: true, next: '100:4' });

  // Outside Select mode: day selector hidden, tile click still opens preview.
  assert.equal(f.dayWrap.hidden, true);
  assert.deepEqual(f.tileIds(), ['i3', 'i1', 'i2', 'v4']);
  f.tileById('i1').onclick();
  assert.equal(f.viewer.hidden, false);
  // Close viewer before entering Select mode.
  f.viewer.hidden = true;

  const asksBeforeSelect = f.asked.length;
  f.selectBtn.onclick();
  assert.equal(f.dayWrap.hidden, false);
  assert.equal(f.daySelect.getAttribute('aria-label'), 'Loaded day to select');
  assert.equal(f.dayBtn.textContent, 'Select loaded day');
  assert.equal(f.dayBtn.getAttribute('aria-label'), undefined, 'the visible label is the accessible name');
  assert.equal(f.daySelect.children.length, 2);
  assert.equal(f.daySelect.children[0].value, '2026-11-27');
  assert.match(f.daySelect.children[0].textContent, /\(2 loaded\)$/);
  assert.equal(f.daySelect.children[1].value, '2026-11-26');
  assert.match(f.daySelect.children[1].textContent, /\(2 loaded\)$/);

  // Selecting the newest loaded day adds its loaded items without fetching or reordering.
  f.dayBtn.onclick();
  assert.equal(f.asked.length, asksBeforeSelect, 'day selection must not fetch more pages');
  assert.deepEqual(f.tileIds(), ['i3', 'i1', 'i2', 'v4'], 'list order preserved');
  assert.deepEqual(f.chosenIds(), ['i1', 'i2']);
  assert.equal(f.dayBtn.disabled, true, 'already-selected day disables no-op re-add');

  // Per-tile toggle still works alongside day selection.
  f.tileById('i2').onclick();
  assert.deepEqual(f.chosenIds(), ['i1']);
  assert.equal(f.dayBtn.disabled, false);

  // Arm permission-gated two-step Remove, then additively select another loaded day -> disarms Remove.
  f.removeBtn.onclick();
  assert.equal(f.removeBtn.textContent, 'Remove 1 item from the phone?');
  assert.equal(f.removeBtn.classList.contains('danger'), true);

  f.pickDay('2026-11-26');
  assert.equal(f.dayBtn.disabled, false);
  f.dayBtn.onclick();
  assert.deepEqual(f.chosenIds(), ['i3', 'i1', 'v4']);
  assert.equal(f.removeBtn.textContent, 'Remove', 'additive day selection disarms Remove');
  assert.equal(f.removeBtn.classList.contains('danger'), false);
  assert.equal(f.asked.length, asksBeforeSelect, 'additive day selection still does not fetch');

  // Fresh two-step Remove sends media.delete for the combined selection.
  f.removeBtn.onclick();
  assert.equal(f.removeBtn.textContent, 'Remove 3 items from the phone?');
  f.removeBtn.onclick();
  assert.deepEqual(f.asked.at(-1), { t: 'media.delete', ids: ['i1', 'i3', 'v4'], phone: { deviceId: 'fixture-phone', session: 0 } });

  // Save flow works with day-selected items and respects remove permission hiding.
  f.state.hub.perm.media.remove = false;
  f.selectBtn.onclick();
  assert.equal(f.removeBtn.hidden, true, 'Remove remains permission-gated');
  f.pickDay('2026-11-27');
  f.dayBtn.onclick();
  f.saveBtn.onclick();
  assert.deepEqual(f.asked.at(-1), { t: 'media.save', ids: ['i1', 'i2'] });

  // Album, filter, and device changes scope loaded days cleanly.
  f.deliverAlbums([{ id: '10', name: 'Camera', n: 1, cover: 'i9' }]);
  f.selectBtn.onclick();
  f.albumList.children[1].onclick();
  assert.equal(f.dayWrap.hidden, true, 'album switch clears previous loaded days');
  f.deliverList([{ id: 'i9', video: false, at: localTs(2026, 11, 20, 9), name: 'CAM.jpg', size: 50 }], { album: '10' });
  assert.equal(f.dayWrap.hidden, false);
  assert.deepEqual(f.daySelect.children.map((o) => o.value), ['2026-11-20']);

  f.clickFilter('Videos');
  assert.equal(f.dayWrap.hidden, true, 'filter switch clears previous loaded days');
  f.deliverList([{ id: 'v5', video: true, at: day27Late }], { kind: 'videos', album: '10' });
  assert.equal(f.dayWrap.hidden, false, 'there are day controls to retire');
  f.dayBtn.onclick();
  assert.deepEqual(f.chosenIds(), ['v5']);
  f.changeDevice();
  assert.equal(f.dayWrap.hidden, true, 'device switch exits Select mode and clears days');
  assert.equal(f.selectBtn.textContent, 'Select');
  assert.deepEqual(f.tileIds(), [], 'old photos are retired even while the page is hidden');
});

test('Day headings group loaded photos by local day, keep order and unknown dates, page without repeats, and leave with removed days', () => {
  const f = mountMedia();
  const outline = () => f.grid.children.map((n) => (n.classList.contains('hub-day') ? `D:${n.textContent}`
    : n.classList.contains('hub-tile') ? n.dataset.id : '?'));
  // Each date label is a level-2 heading under the page's h1, so a screen reader can jump by day.
  const headingSemantics = () => f.dayHeadings().map((n) => `${n.getAttribute('role')}:${n.getAttribute('aria-level')}`);
  const day27Late = localTs(2026, 11, 27, 23, 55);
  const day27Early = localTs(2026, 11, 27, 0, 5);
  const day26Late = localTs(2026, 11, 26, 23, 50);
  const day26Noon = localTs(2026, 11, 26, 12, 0);

  f.deliverList([
    { id: 'i1', video: false, at: day27Late, name: 'IMG_1.jpg', size: 100 },
    { id: 'i2', video: false, at: day27Early, name: 'IMG_2.jpg', size: 100 },
    { id: 'i3', video: false, at: day26Late, name: 'IMG_3.jpg', size: 100 },
    { id: 'u1', video: false, name: 'No date.jpg', size: 100 },
    { id: 'i4', video: false, at: day26Noon, name: 'IMG_4.jpg', size: 100 },
    { id: 'i5', video: false, at: localTs(2026, 11, 27, 10), name: 'IMG_5.jpg', size: 100 },
  ], { more: true, next: 'n1' });

  assert.deepEqual(outline(), [
    'D:Nov 27, 2026', 'i1', 'i2',
    'D:Nov 26, 2026', 'i3', 'u1', 'i4',
    'D:Nov 27, 2026', 'i5',
  ], 'a heading starts each run of a day in list order; an unknown date keeps its tile and gets none');
  assert.deepEqual(headingSemantics(), ['heading:2', 'heading:2', 'heading:2'], 'each date label is a level-2 heading');

  // The next page continues the last day: no repeated heading.
  f.deliverList([{ id: 'i6', video: false, at: localTs(2026, 11, 27, 9), name: 'IMG_6.jpg', size: 100 }],
    { before: 'n1', more: false, next: '' });
  assert.deepEqual(outline().slice(-2), ['i5', 'i6']);
  assert.equal(f.dayHeadings().length, 3);

  // Select mode and its day controls keep every heading; they act on tiles only.
  f.selectBtn.onclick();
  f.tileById('i3').onclick();
  assert.deepEqual(f.chosenIds(), ['i3']);
  assert.equal(f.dayHeadings().length, 3);

  // Removing both items of the middle day removes its heading, and the two Nov 27 runs that
  // become adjacent merge under one heading; tiles keep their order and the unknown tile stays.
  f.deliverDelete({ ids: ['i3', 'i4'], failed: 0, confirm: 0 });
  assert.deepEqual(f.tileIds(), ['i1', 'i2', 'u1', 'i5', 'i6']);
  assert.deepEqual(outline(), ['D:Nov 27, 2026', 'i1', 'i2', 'u1', 'i5', 'i6'],
    'adjacent runs of the same day share one heading');
  assert.deepEqual(f.chosenIds(), [], 'a removed selected tile leaves the selection');

  // A page continuing the merged day adds no heading again.
  f.deliverList([{ id: 'i7', video: false, at: localTs(2026, 11, 27, 8), name: 'IMG_7.jpg', size: 100 }],
    { before: 'n1', more: false, next: '' });
  assert.deepEqual(outline().slice(-2), ['i6', 'i7']);
  assert.equal(f.dayHeadings().length, 1, 'the merged heading is still the last day for the next page');
  assert.deepEqual(headingSemantics(), ['heading:2'], 'a merged heading keeps its level-2 heading semantics');

  // A list with no known timestamps has no headings at all.
  const u = mountMedia();
  u.deliverList([{ id: 'n1', name: 'One.jpg' }, { id: 'n2', at: 0, name: 'Two.jpg' }]);
  assert.deepEqual(u.dayHeadings(), []);
  assert.deepEqual(u.tileIds(), ['n1', 'n2']);
});

test('Paging a large library repaints only what changed and formats each day once', () => {
  const dayTs = (n) => { const d = new Date(2026, 10, 27, 12); d.setDate(d.getDate() - n); return d.getTime(); };
  const page = (p) => Array.from({ length: 120 }, (_, i) => {
    const n = p * 120 + i;
    return { id: `p${n}`, video: false, at: dayTs(Math.floor(n / 2)), name: `P_${n}.jpg`, size: 1 };
  });

  // Not selecting: a page appends tiles and repaints, and the repaint must not walk the whole grid.
  const f = mountMedia();
  let next = '';
  f.ops.toggles = 0;
  for (let p = 0; p < 10; p++) {
    f.deliverList(page(p), { before: next, more: p < 9, next: `n${p + 1}` });
    next = `n${p + 1}`;
  }
  // Two toggles per page (the wrap and Remove's state). Walking every tile on each page was 6600.
  assert.ok(f.ops.toggles <= 20, `10 pages toggled ${f.ops.toggles} classes`);

  // Selecting: the day picker follows the loaded days, and each day's label is formatted once.
  const s = mountMedia();
  s.selectBtn.onclick();
  s.ops.dayLabels = 0;
  s.ops.options = 0;
  next = '';
  for (let p = 0; p < 10; p++) {
    s.deliverList(page(p), { before: next, more: p < 9, next: `n${p + 1}` });
    next = `n${p + 1}`;
  }
  // 600 distinct days over 10 pages. Formatting every loaded day again on each page was 3300 more.
  assert.ok(s.ops.dayLabels <= 600, `formatted ${s.ops.dayLabels} day labels`);
  // One option per loaded day, each made once: rebuilding the whole list on each page was 3300.
  assert.equal(s.ops.options, 600, `created ${s.ops.options} picker options for 600 days`);
  assert.equal(s.daySelect.children.length, 600);

  // Removing one item changes one day's count in place: the option is reused, not remade,
  // and the picker keeps the day the person chose.
  const kept = s.daySelect.children[1];
  const keptDay = kept.value;
  s.pickDay(keptDay);
  s.ops.options = 0;
  s.deliverDelete({ ids: ['p1'], failed: 0, confirm: 0 });
  assert.equal(s.ops.options, 0, 'removing one item created no picker option');
  assert.equal(s.daySelect.value, keptDay, 'the picker keeps its chosen day');
  assert.equal(s.daySelect.children[1], kept, 'a day that did not change keeps its option');
  assert.match(s.daySelect.children[0].textContent, /\(1 loaded\)$/);
});

test('Paging a large library reattaches each day option once and removes none', () => {
  const dayTs = (n) => { const d = new Date(2026, 10, 27, 12); d.setDate(d.getDate() - n); return d.getTime(); };
  const page = (p) => Array.from({ length: 120 }, (_, i) => {
    const n = p * 120 + i;
    return { id: `p${n}`, video: false, at: dayTs(Math.floor(n / 2)), name: `P_${n}.jpg`, size: 1 };
  });
  const f = mountMedia();
  f.selectBtn.onclick();
  f.ops.optionMoves = 0;
  f.ops.optionRemoves = 0;
  let next = '';
  for (let p = 0; p < 10; p++) {
    f.deliverList(page(p), { before: next, more: p < 9, next: `n${p + 1}` });
    next = `n${p + 1}`;
  }
  assert.equal(f.daySelect.children.length, 600);
  // Rebuilding the whole option list per page reattached 3300 options and detached 2700.
  // A page only adds days after the loaded ones, so each option is attached once and none leaves.
  assert.deepEqual([f.ops.optionMoves, f.ops.optionRemoves], [600, 0],
    `reattached ${f.ops.optionMoves} options, removed ${f.ops.optionRemoves}`);

  // The order stays newest day first, and the chosen day is the real selected option.
  const values = f.daySelect.children.map((o) => o.value);
  assert.deepEqual(values, [...values].sort().reverse());
  const chosen = f.daySelect.children[3];
  f.pickDay(chosen.value);
  assert.equal(f.daySelect.value, chosen.value);
  f.deliverDelete({ ids: ['p0'], failed: 0, confirm: 0 });
  assert.equal(f.daySelect.value, chosen.value, 'the chosen day survives a count change');
  assert.equal(f.daySelect.children[3], chosen, 'the selected option element is reused');
  assert.match(f.daySelect.children[0].textContent, /\(1 loaded\)$/);

  // A later page with a day newer than every loaded one moves that single option to the
  // front; the rest keep their order and identity.
  const last = f.daySelect.children[f.daySelect.children.length - 1];
  f.ops.optionMoves = 0;
  f.ops.optionRemoves = 0;
  f.deliverList([{ id: 'newer', video: false, at: dayTs(-1), name: 'N.jpg', size: 1 }], { before: next, more: false, next: '' });
  assert.equal(f.daySelect.children.length, 601);
  const newer = new Date(dayTs(-1));
  const newerKey = `${newer.getFullYear()}-${String(newer.getMonth() + 1).padStart(2, '0')}-${String(newer.getDate()).padStart(2, '0')}`;
  assert.equal(f.daySelect.children[0].value, newerKey);
  assert.equal(f.ops.optionMoves, 1, 'only the out-of-place option is reattached');
  assert.equal(f.ops.optionRemoves, 0);
  assert.equal(f.daySelect.children[f.daySelect.children.length - 1], last, 'the rest keep their identity');
  assert.equal(f.daySelect.value, chosen.value, 'the chosen day is still selected after a reorder');
});

test('Photos grid keyboard: day headings are not tab stops and a removed focused tile hands focus to a tile', () => {
  const f = mountMedia({ canRemove: true });
  const d27 = localTs(2026, 11, 27, 12);
  const d26 = localTs(2026, 11, 26, 12);
  f.deliverList([
    { id: 'a1', video: false, at: d26, name: 'A1.jpg', size: 10 },
    { id: 'a2', video: false, at: d26, name: 'A2.jpg', size: 10 },
    { id: 'b1', video: false, at: d27, name: 'B1.jpg', size: 10 },
    { id: 'a3', video: false, at: d26, name: 'A3.jpg', size: 10 },
    { id: 'u1', video: false, name: 'U1.jpg', size: 10 },
  ]);

  // The tab order is the tiles only: a day heading is a plain div with the heading role.
  const stops = () => f.grid.children.filter((n) => n.tabIndex >= 0);
  assert.deepEqual(f.dayHeadings().map((h) => h.getAttribute('role')), ['heading', 'heading', 'heading']);
  assert.deepEqual(f.dayHeadings().map((h) => h.tabIndex), [-1, -1, -1], 'a day heading is not a tab stop');
  assert.deepEqual(stops().map((n) => n.dataset.id), ['a1', 'a2', 'b1', 'a3', 'u1'], 'every tile is, in list order');

  f.tileById('a1').focus();
  f.dayHeadings()[0].focus();
  assert.equal(f.doc.activeElement, f.tileById('a1'), 'a heading cannot take the focus');

  // The focused tile leaves: the next tile gets the focus, never the heading, and the two
  // A headings that become adjacent merge under one.
  f.tileById('b1').focus();
  f.deliverDelete({ ids: ['b1'], failed: 0, confirm: 0 });
  assert.equal(f.doc.activeElement, f.tileById('a3'), 'focus moves to the next tile');
  assert.equal(f.dayHeadings().length, 1, 'the merged heading is the only one left');

  // At the end of the list the focus goes back to the tile before it.
  f.tileById('u1').focus();
  f.deliverDelete({ ids: ['u1'], failed: 0, confirm: 0 });
  assert.equal(f.doc.activeElement, f.tileById('a3'), 'focus moves to the previous tile at the end');

  // No tile is left: the toolbar, never the page body.
  f.tileById('a1').focus();
  f.deliverDelete({ ids: ['a1', 'a2', 'a3'], failed: 0, confirm: 0 });
  assert.deepEqual(f.tileIds(), []);
  assert.deepEqual(f.dayHeadings(), []);
  assert.equal(f.doc.activeElement, f.selectBtn, 'with no tiles left the focus falls back to Select');
});

test('Photos grid keyboard: deleting several tiles picks the next survivor from the old list, not the old index', () => {
  const f = mountMedia({ canRemove: true });
  const day = localTs(2026, 11, 27, 12);
  f.deliverList(['a', 'b', 'c', 'd'].map((id) => ({ id, video: false, at: day, name: `${id.toUpperCase()}.jpg`, size: 10 })));

  // A and B leave while B holds the focus. The survivor after B is C; indexing the filtered
  // [C, D] at B's old index (1) would reach D instead.
  f.tileById('b').focus();
  f.deliverDelete({ ids: ['a', 'b'], failed: 0, confirm: 0 });
  assert.deepEqual(f.tileIds(), ['c', 'd']);
  assert.equal(f.doc.activeElement, f.tileById('c'), 'focus moves to the next survivor, C');

  // With nothing after it, the focus still goes back to the nearest survivor before it.
  f.tileById('d').focus();
  f.deliverDelete({ ids: ['d'], failed: 0, confirm: 0 });
  assert.equal(f.doc.activeElement, f.tileById('c'), 'focus moves to the previous tile at the end');

  // With no tile left, the toolbar, never the page body.
  f.tileById('c').focus();
  f.deliverDelete({ ids: ['c'], failed: 0, confirm: 0 });
  assert.deepEqual(f.tileIds(), []);
  assert.equal(f.doc.activeElement, f.selectBtn, 'with no tiles left the focus falls back to Select');
});

test('Photos grid keyboard: confirming Remove keeps the focus on a visible control', () => {
  const f = mountMedia({ canRemove: true });
  f.deliverList([{ id: 'i1', video: false, at: localTs(2026, 11, 27, 12), name: 'IMG_1.jpg', size: 10 }]);
  f.selectBtn.onclick();
  f.tileById('i1').onclick();
  f.removeBtn.focus();
  assert.equal(f.doc.activeElement, f.removeBtn);
  f.removeBtn.onclick(); // arms the question
  f.removeBtn.onclick(); // confirms and sends media.delete
  assert.equal(f.asked.at(-1).t, 'media.delete');
  assert.equal(f.removeBtn.hidden, true, 'the Remove button leaves with Select mode');
  assert.equal(f.doc.activeElement, f.selectBtn, 'the focus moves to the control that stays');
});

test('Photos viewer keyboard: closing returns focus to the grid after navigation and when the opener is gone', () => {
  const f = mountMedia({ canRemove: true });
  const day = localTs(2026, 11, 27, 12);
  f.deliverList(['i1', 'i2', 'i3'].map((id) => ({ id, video: false, at: day, name: `${id}.jpg`, size: 10 })));

  // Open from a tile, step to another picture, then Escape: the keyboard comes back to the
  // tile that opened the viewer, not to the page body.
  f.tileById('i1').focus();
  f.tileById('i1').onclick();
  f.nextBtn.focus();
  f.nextBtn.onclick();
  assert.equal(f.asked.at(-1).id, 'i2', 'the viewer moved to the next picture');
  f.doc.dispatch('keydown', { key: 'Escape' });
  assert.equal(f.viewer.hidden, true);
  assert.equal(f.doc.activeElement, f.tileById('i1'), 'Escape returns focus to the opener after navigation');

  // The opener leaves while the viewer is open: closing lands on the picture last shown.
  f.tileById('i1').focus();
  f.tileById('i1').onclick();
  f.nextBtn.focus();
  f.nextBtn.onclick();
  f.deliverDelete({ ids: ['i1'], failed: 0, confirm: 0 });
  assert.equal(f.tileById('i1'), undefined);
  f.doc.dispatch('keydown', { key: 'Escape' });
  assert.equal(f.doc.activeElement, f.tileById('i2'), 'with the opener gone focus lands on the last viewed tile');

  // The last pictures leave while the viewer is open: the toolbar takes the keyboard, never the body.
  f.tileById('i2').focus();
  f.tileById('i2').onclick();
  f.nextBtn.focus();
  f.deliverDelete({ ids: ['i2', 'i3'], failed: 0, confirm: 0 });
  assert.deepEqual(f.tileIds(), []);
  assert.equal(f.viewer.hidden, true);
  assert.equal(f.doc.activeElement, f.selectBtn, 'with no tile left the focus falls back to Select');
});

test('Photos viewer keyboard: removing the opener while another picture shows keeps the picture shown', () => {
  const f = mountMedia({ canRemove: true });
  const day = localTs(2026, 11, 27, 12);
  f.deliverList(['a', 'b', 'c'].map((id) => ({ id, video: false, at: day, name: `${id}.jpg`, size: 10 })));

  // Open from A and step to C with the arrow keys: opening puts the keyboard on the viewer's
  // Close control, and arrow navigation does not move it off the viewer.
  f.tileById('a').focus();
  f.tileById('a').onclick();
  f.doc.dispatch('keydown', { key: 'ArrowRight' });
  f.doc.dispatch('keydown', { key: 'ArrowRight' });
  assert.equal(f.asked.at(-1).id, 'c', 'the viewer shows C');
  assert.equal(f.doc.activeElement, f.closeBtn, 'the viewer owns the keyboard, not the tile behind it');

  // A leaves while the viewer is open. Nothing in the grid may take the keyboard: on close it
  // goes to the opener (gone), then the picture last shown (C), never to a neighbour like B.
  f.deliverDelete({ ids: ['a'], failed: 0, confirm: 0 });
  const afterRemove = f.doc.activeElement;
  assert.equal(!!(afterRemove && afterRemove.classList && afterRemove.classList.contains('hub-tile')), false, 'the grid takes no keyboard while the viewer is open');
  f.doc.dispatch('keydown', { key: 'Escape' });
  assert.equal(f.viewer.hidden, true);
  assert.equal(f.doc.activeElement, f.tileById('c'), 'Escape returns to the picture last shown, C, not B');
});

test('Photos viewer keyboard: a tile focused behind the viewer does not take the close focus', () => {
  const f = mountMedia({ canRemove: true });
  const day = localTs(2026, 11, 27, 12);
  f.deliverList(['a', 'b', 'c'].map((id) => ({ id, video: false, at: day, name: `${id}.jpg`, size: 10 })));

  f.tileById('b').focus();
  f.tileById('b').onclick();
  f.tileById('c').focus(); // a stray focus behind the open viewer
  f.doc.dispatch('keydown', { key: 'Escape' });
  assert.equal(f.doc.activeElement, f.tileById('b'), 'closing goes to the opener, not the tile focused behind it');
});

test('Photos viewer keyboard: an open context menu takes Escape and the arrows before the viewer', () => {
  const f = mountMedia({ canRemove: true });
  const day = localTs(2026, 11, 27, 12);
  f.deliverList(['a', 'b', 'c'].map((id) => ({ id, video: false, at: day, name: `${id}.jpg`, size: 10 })));

  f.tileById('a').focus();
  f.tileById('a').onclick();
  const menu = () => f.doc.body.children.find((n) => n.classList && n.classList.contains('hub-menu'));
  const asks = () => f.asked.length;

  // Right click opens the menu and moves the keyboard to its first item.
  const ev = f.viewerStage.dispatch('contextmenu', { clientX: 10, clientY: 10 });
  assert.equal(ev.defaultPrevented, true, 'the viewer takes the right click');
  assert.ok(menu(), 'the menu opens');
  const first = menu().querySelectorAll('button').find((b) => !b.disabled);
  // The synthetic DOM has no :not() selector, so the page's own first-item focus cannot be
  // replayed by opening; put the keyboard where a browser would.
  first.focus();
  assert.equal(f.doc.activeElement, first, 'the menu takes the keyboard');

  // The arrows do not step the picture behind the menu.
  const before = asks();
  f.doc.dispatch('keydown', { key: 'ArrowRight' });
  f.doc.dispatch('keydown', { key: 'ArrowLeft' });
  assert.equal(asks(), before, 'no picture change behind the menu');
  assert.equal(f.asked.at(-1).id, 'a', 'the viewer still shows A');

  // The first Escape dismisses the menu only; the next one closes the viewer and returns
  // the keyboard to the opener, as it does without a menu.
  f.doc.dispatch('keydown', { key: 'Escape' });
  assert.equal(menu(), undefined, 'the first Escape dismisses the menu');
  assert.equal(f.viewer.hidden, false, 'the viewer stays open');
  f.doc.dispatch('keydown', { key: 'Escape' });
  assert.equal(f.viewer.hidden, true, 'the second Escape closes the viewer');
  assert.equal(f.doc.activeElement, f.tileById('a'), 'the close focus still goes to the opener');

  // Closing the viewer by another route (the last pictures removed) removes the menu too.
  f.tileById('a').onclick();
  f.viewerStage.dispatch('contextmenu', { clientX: 10, clientY: 10 });
  assert.ok(menu(), 'the menu opens again');
  f.deliverDelete({ ids: ['a', 'b', 'c'], failed: 0, confirm: 0 });
  assert.equal(f.viewer.hidden, true, 'the removal closed the viewer');
  assert.equal(menu(), undefined, 'no orphan menu is left behind');
});

test('Photos viewer keyboard: Shift+F10 and the Menu key open the context menu at the picture center, and a pointer click keeps its own anchor', () => {
  const f = mountMedia({ canRemove: true });
  bindViewerRects(f);
  f.win.innerWidth = 800;
  f.win.innerHeight = 600;
  const day = localTs(2026, 11, 27, 12);
  f.deliverList([{ id: 'a', video: false, at: day, name: 'A.jpg', size: 10 }]);
  f.tileById('a').focus();
  f.tileById('a').onclick();

  const menu = () => f.doc.body.children.find((n) => n.classList && n.classList.contains('hub-menu'));
  const first = () => menu().querySelectorAll('button').find((b) => !b.disabled);

  // The keyboard has no pointer position: both keys open the menu at the picture's center
  // (the 400×300 stage at 100,50, so 300,200), never at 0,0.
  for (const key of [{ key: 'F10', shiftKey: true }, { key: 'ContextMenu' }]) {
    const ev = f.doc.dispatch('keydown', key);
    assert.equal(ev.defaultPrevented, true, `${key.key} is taken by the viewer`);
    assert.ok(menu(), `${key.key} opens the menu`);
    assert.equal(menu().style.left, '300px', `${key.key} anchors at the picture center, x`);
    assert.equal(menu().style.top, '200px', `${key.key} anchors at the picture center, y`);
    assert.equal(f.doc.activeElement, first(), `${key.key} moves the keyboard to the first item`);
    f.doc.dispatch('keydown', { key: 'Escape' });
    assert.equal(menu(), undefined, `${key.key} menu dismisses on Escape`);
    assert.equal(f.doc.activeElement, f.closeBtn, 'Escape gives the keyboard back to Close');
  }

  // Zoom in from the keyboard menu is centered on the picture too: no pan.
  f.doc.dispatch('keydown', { key: 'ContextMenu' });
  first().onclick();
  assert.deepEqual(parseTransform(f.bigImg.style.transform), { x: 0, y: 0, z: 2 }, 'the keyboard zoom is centered on the picture');
  assert.equal(f.doc.activeElement, f.closeBtn, 'activating an item gives the keyboard back too');

  // A pointer right click keeps its own anchor, and its zoom keeps that point pinned.
  f.doc.dispatch('keydown', { key: 'ContextMenu' });
  first().onclick(); // Actual size
  assert.equal(f.bigImg.style.transform, '');
  const ev = f.viewerStage.dispatch('contextmenu', { clientX: 400, clientY: 200, button: 2 });
  assert.equal(ev.defaultPrevented, true, 'the viewer takes the right click');
  assert.equal(menu().style.left, '400px');
  assert.equal(menu().style.top, '200px');
  first().onclick();
  const z = parseTransform(f.bigImg.style.transform);
  assert.equal(z.z, 2);
  assert.ok(Math.abs(300 + z.x + z.z * 100 - 400) < 1, 'the point under the pointer stays under it');

  // The items still act through the bar's own buttons, and give the keyboard back first.
  f.deliverView({ id: 'a', data: 'data:image/jpeg;base64,AAAA' });
  f.doc.dispatch('keydown', { key: 'ContextMenu' });
  const saveItem = menu().querySelectorAll('button').find((b) => b.textContent === 'Save');
  assert.ok(saveItem && !saveItem.disabled, 'the menu offers Save');
  saveItem.onclick();
  assert.deepEqual(f.asked.at(-1), { t: 'media.save', ids: ['a'] });
  assert.equal(f.doc.activeElement, f.closeBtn, 'the item gives the keyboard back before it acts');
});

test('Photos viewer menu: after a deep pan the keyboard anchor is clamped into the window on both axes', () => {
  const f = mountMedia({ canRemove: true });
  bindViewerRects(f);
  f.win.innerWidth = 800;
  f.win.innerHeight = 600;
  const day = localTs(2026, 11, 27, 12);
  f.deliverList([{ id: 'a', video: false, at: day, name: 'A.jpg', size: 10 }]);
  f.tileById('a').focus();
  f.tileById('a').onclick();
  const menu = () => f.doc.body.children.find((n) => n.classList && n.classList.contains('hub-menu'));
  const openAfterPan = (dx, dy) => {
    f.viewerStage.dispatch('pointerdown', { target: f.bigImg, button: 0, pointerId: 5, clientX: 300, clientY: 200 });
    f.viewerStage.dispatch('pointermove', { pointerId: 5, clientX: 300 + dx, clientY: 200 + dy });
    f.viewerStage.dispatch('pointerup', { pointerId: 5 });
    f.doc.dispatch('keydown', { key: 'ContextMenu' });
    assert.ok(menu(), 'the menu opens');
    return { left: parseFloat(menu().style.left), top: parseFloat(menu().style.top) };
  };

  // Two wheel zooms (2.05 each) reach the 4x limit.
  f.viewerStage.dispatch('wheel', { target: f.bigImg, deltaY: -240, deltaMode: 0, clientX: 300, clientY: 200 });
  f.viewerStage.dispatch('wheel', { target: f.bigImg, deltaY: -240, deltaMode: 0, clientX: 300, clientY: 200 });
  assert.equal(parseTransform(f.bigImg.style.transform).z, 4, 'zoomed to the 4x limit');

  // Panned to the top-left corner the picture's center is outside the window (-300, -250):
  // the menu is pinned to the margin instead of opening offscreen.
  assert.deepEqual(openAfterPan(-5000, -5000), { left: 8, top: 8 }, 'the anchor is pinned to the top-left margin');
  f.doc.dispatch('keydown', { key: 'Escape' });

  // A small window keeps both axes inside it too.
  f.win.innerWidth = 200;
  f.win.innerHeight = 150;
  const at = openAfterPan(0, 0);
  assert.ok(at.left >= 8 && at.left <= 192, `left stays inside the small window: ${at.left}`);
  assert.ok(at.top >= 8 && at.top <= 142, `top stays inside the small window: ${at.top}`);
  f.doc.dispatch('keydown', { key: 'Escape' });
});

test('Photos viewer menu: Remove arms the toolbar confirmation and never removes on its own', () => {
  const f = mountMedia({ canRemove: true });
  const day = localTs(2026, 11, 27, 12);
  f.deliverList([{ id: 'a', video: false, at: day, name: 'A.jpg', size: 10 }]);
  f.tileById('a').onclick();
  const menu = () => f.doc.body.children.find((n) => n.classList && n.classList.contains('hub-menu'));
  const removeItem = () => menu().querySelectorAll('button').find((b) => b.textContent === 'Remove from the phone');
  const deletes = () => f.asked.filter((m) => m.t === 'media.delete');
  const openMenu = () => { f.viewerStage.dispatch('contextmenu', { clientX: 10, clientY: 10 }); assert.ok(menu(), 'the menu opens'); };

  // The menu item arms the ordinary toolbar confirmation: nothing goes to the phone, and the
  // toolbar button is the one that now asks.
  openMenu();
  removeItem().onclick();
  assert.equal(menu(), undefined, 'an item closes the menu');
  assert.deepEqual(deletes(), [], 'the menu never removes without a confirmation');
  assert.equal(f.bigRemove.textContent, 'Remove from the phone?');
  assert.equal(f.bigRemove.classList.contains('danger'), true, 'the toolbar button shows the armed state');

  // An already armed button is left armed, not clicked again: that second click is the removal.
  openMenu();
  removeItem().onclick();
  assert.deepEqual(deletes(), [], 'the menu does not confirm an armed removal');
  assert.equal(f.bigRemove.textContent, 'Remove from the phone?');

  // The explicit confirmation is the toolbar button itself.
  f.bigRemove.onclick();
  assert.deepEqual(deletes(), [{ t: 'media.delete', ids: ['a'], phone: { deviceId: 'fixture-phone', session: 0 } }]);
});

test('Photos viewer keyboard: blur, a newer modal, or a closing viewer dismisses the context menu without pulling the keyboard', () => {
  const menu = (f) => f.doc.body.children.find((n) => n.classList && n.classList.contains('hub-menu'));
  const open = (f) => { f.doc.dispatch('keydown', { key: 'ContextMenu' }); assert.ok(menu(f), 'the menu opens'); };
  const day = localTs(2026, 11, 27, 12);

  // Window blur: the menu goes with the window, and the keyboard is not put back into the
  // viewer on the way out.
  const f = mountMedia({ canRemove: true });
  f.deliverList([{ id: 'a', video: false, at: day, name: 'A.jpg', size: 10 }]);
  f.tileById('a').focus();
  f.tileById('a').onclick();
  open(f);
  f.win.dispatch('blur');
  assert.equal(menu(f), undefined);
  assert.notEqual(f.doc.activeElement, f.closeBtn, 'blur does not give the keyboard to Close');

  // A newer modal owns the keyboard: closing the viewer under it leaves that focus alone.
  const g = mountMedia({ canRemove: true, updater: true });
  g.deliverList([{ id: 'b', video: false, at: day, name: 'B.jpg', size: 10 }]);
  g.tileById('b').focus();
  g.tileById('b').onclick();
  open(g);
  g.win.UpdaterModal.show({ latest: '3.3.4-172', current: '3.3.4-168', releaseNotes: '' });
  const updateBtn = g.updaterOverlay._refs.updateBtn;
  assert.equal(g.doc.activeElement, updateBtn, 'the prompt takes the keyboard');
  g.deliverDelete({ ids: ['b'], failed: 0, confirm: 0 });
  assert.equal(g.viewer.hidden, true);
  assert.equal(menu(g), undefined);
  assert.equal(g.doc.activeElement, updateBtn, 'the closing viewer does not steal the prompt focus');

  // With no modal, the close order still runs: the grid gets the keyboard, not Close.
  const h = mountMedia({ canRemove: true });
  h.deliverList([{ id: 'c', video: false, at: day, name: 'C.jpg', size: 10 }]);
  h.tileById('c').focus();
  h.tileById('c').onclick();
  open(h);
  h.deliverDelete({ ids: ['c'], failed: 0, confirm: 0 });
  assert.equal(h.viewer.hidden, true);
  assert.equal(menu(h), undefined);
  assert.equal(h.doc.activeElement, h.selectBtn, 'the keyboard returns to the grid');
});

test('Photos viewer keyboard: ArrowDown, ArrowUp, Home and End reach every enabled menu item, Save included, and Tab still leaves', () => {
  const f = mountMedia({ canRemove: true });
  const day = localTs(2026, 11, 27, 12);
  f.deliverList([{ id: 'a', video: false, at: day, name: 'A.jpg', size: 10 }]);
  f.tileById('a').focus();
  f.tileById('a').onclick();
  const menu = () => f.doc.body.children.find((n) => n.classList && n.classList.contains('hub-menu'));
  const items = () => menu().querySelectorAll('button').filter((b) => !b.disabled);
  const labels = () => items().map((b) => b.textContent);

  f.doc.dispatch('keydown', { key: 'ContextMenu' });
  const list = labels();
  assert.equal(f.doc.activeElement, items()[0], 'the first enabled item has the keyboard');
  assert.ok(list.includes('Save'), 'Save is one of the enabled items');

  // ArrowDown walks every enabled item in order and wraps; ArrowUp wraps the other way.
  const down = [];
  for (let i = 1; i <= list.length; i++) {
    const ev = f.doc.dispatch('keydown', { key: 'ArrowDown' });
    assert.equal(ev.defaultPrevented, true, 'ArrowDown is taken by the menu, not left to scroll the page');
    down.push(f.doc.activeElement.textContent);
  }
  assert.deepEqual(down, [...list.slice(1), list[0]], 'ArrowDown reaches each item once and wraps');
  f.doc.dispatch('keydown', { key: 'ArrowUp' });
  assert.equal(f.doc.activeElement.textContent, list[list.length - 1], 'ArrowUp from the first wraps to the last');
  f.doc.dispatch('keydown', { key: 'Home' });
  assert.equal(f.doc.activeElement.textContent, list[0], 'Home goes to the first item');
  f.doc.dispatch('keydown', { key: 'End' });
  assert.equal(f.doc.activeElement.textContent, list[list.length - 1], 'End goes to the last item');

  // Save is reachable by the arrows, and Enter keeps the browser's native button activation
  // instead of being swallowed; that activation clicks the focused item.
  f.doc.dispatch('keydown', { key: 'Home' });
  for (let i = 0; i < list.length && f.doc.activeElement.textContent !== 'Save'; i++) f.doc.dispatch('keydown', { key: 'ArrowDown' });
  assert.equal(f.doc.activeElement.textContent, 'Save', 'the arrows reach Save');
  const save = f.doc.activeElement;
  const enter = f.doc.dispatch('keydown', { key: 'Enter' });
  assert.equal(enter.defaultPrevented, false, 'Enter keeps the button’s native activation');
  save.click();
  assert.deepEqual(f.asked.at(-1), { t: 'media.save', ids: ['a'] }, 'activating Save saves the shown picture');
  assert.equal(menu(), undefined, 'the item closes the menu');

  // Tab exits the menu and stays trapped in the viewer, as before.
  f.doc.dispatch('keydown', { key: 'ContextMenu' });
  assert.ok(menu(), 'the menu reopens');
  const tab = f.doc.dispatch('keydown', { key: 'Tab' });
  assert.equal(tab.defaultPrevented, true, 'the viewer still handles Tab');
  assert.equal(menu(), undefined, 'Tab dismisses the menu');
  let inside = false;
  for (let cur = f.doc.activeElement; cur; cur = cur.parentNode) if (cur === f.viewer) inside = true;
  assert.equal(inside, true, 'Tab keeps the keyboard in the viewer');
});

test('Photos viewer keyboard: the menu closes when its picture is replaced, and a detached item cannot act on the next one', () => {
  const f = mountMedia({ canRemove: true });
  const day = localTs(2026, 11, 27, 12);
  f.deliverList(['a', 'b'].map((id) => ({ id, video: false, at: day, name: `${id}.jpg`, size: 10 })));
  const menu = () => f.doc.body.children.find((n) => n.classList && n.classList.contains('hub-menu'));

  f.tileById('a').focus();
  f.tileById('a').onclick();
  f.doc.dispatch('keydown', { key: 'ContextMenu' });
  assert.ok(menu(), 'the menu opens on A');
  const staleSave = menu().querySelectorAll('button').find((b) => b.textContent === 'Save');
  assert.ok(staleSave && !staleSave.disabled, 'the menu offers Save for A');

  // A is removed: the viewer switches to B, so the menu built for A must not stay.
  f.deliverDelete({ ids: ['a'], failed: 0, confirm: 0 });
  assert.equal(f.viewer.hidden, false, 'the viewer stays open on B');
  assert.equal(menu(), undefined, 'the menu for A closes when B replaces it');

  // Even called directly on the detached item, Save must not reach the bar's live button,
  // which now saves B.
  const saves = () => f.asked.filter((m) => m.t === 'media.save').length;
  const before = saves();
  staleSave.onclick();
  assert.equal(saves(), before, 'the detached Save sends nothing for B');
});

test('Photos viewer keyboard: opening moves the focus into the viewer and Tab cycles there, never behind it', () => {
  const f = mountMedia({ canRemove: true });
  const day = localTs(2026, 11, 27, 12);
  f.deliverList(['a', 'b', 'c'].map((id) => ({ id, video: false, at: day, name: `${id}.jpg`, size: 10 })));

  const inside = (n) => {
    for (let cur = n; cur; cur = cur.parentNode) if (cur === f.viewer) return true;
    return false;
  };

  // Opening from a tile moves the keyboard into the viewer's own controls, so the tile behind
  // the overlay is not left holding the focus.
  f.tileById('a').focus();
  f.tileById('a').onclick();
  assert.equal(f.viewer.hidden, false);
  assert.equal(inside(f.doc.activeElement), true, 'opening moves the focus into the viewer');

  // Tab and Shift+Tab are handled by the viewer, so the browser never moves to the controls
  // behind it, and both directions cycle every focusable viewer control.
  const controls = f.viewer.querySelectorAll('button').filter((b) => !b.hidden && !b.disabled);
  assert.ok(controls.length >= 3, 'the viewer has several controls to cycle');
  const walk = (shiftKey) => {
    const seen = [];
    for (let i = 0; i < controls.length + 1; i++) {
      const ev = f.doc.dispatch('keydown', { key: 'Tab', shiftKey });
      assert.equal(ev.defaultPrevented, true, 'the viewer handles Tab');
      assert.equal(inside(f.doc.activeElement), true, 'Tab stays in the viewer');
      seen.push(f.doc.activeElement);
    }
    return seen;
  };
  const forward = walk(false);
  assert.equal(new Set(forward.slice(0, controls.length)).size, controls.length, 'Tab reaches every control');
  assert.equal(forward[controls.length], forward[0], 'Tab wraps around');
  const backward = walk(true);
  assert.equal(new Set(backward.slice(0, controls.length)).size, controls.length, 'Shift+Tab reaches every control');
  assert.equal(backward[controls.length], backward[0], 'Shift+Tab wraps around');

  // The trap does not change the reviewed close behavior: Escape still returns to the opener.
  f.doc.dispatch('keydown', { key: 'Escape' });
  assert.equal(f.viewer.hidden, true);
  assert.equal(f.doc.activeElement, f.tileById('a'), 'Escape returns focus to the opener');
});

test('Photos viewer keyboard: an update prompt opened over it owns Tab and Escape until it closes', () => {
  const f = mountMedia({ canRemove: true, updater: true });
  const day = localTs(2026, 11, 27, 12);
  f.deliverList([{ id: 'a', video: false, at: day, name: 'A.jpg', size: 10 }]);
  const insideViewer = (n) => {
    for (let cur = n; cur; cur = cur.parentNode) if (cur === f.viewer) return true;
    return false;
  };

  f.tileById('a').focus();
  f.tileById('a').onclick();
  assert.equal(insideViewer(f.doc.activeElement), true, 'the viewer owns the keyboard first');

  // The newer update prompt opens above the viewer and focuses Update Now.
  f.win.UpdaterModal.show({ latest: '3.3.4-172', current: '3.3.4-168', releaseNotes: '' });
  const overlay = f.updaterOverlay;
  const updateBtn = overlay._refs.updateBtn;
  assert.equal(overlay.hidden, false, 'the update prompt is open');
  assert.equal(f.doc.activeElement, updateBtn, 'the prompt takes the keyboard to Update Now');

  // The prompt owns Tab: at its ends it wraps over its own controls, and a Tab between them is
  // left to the browser. The viewer behind it never handles the key or pulls the focus back.
  const promptControls = overlay.querySelectorAll('button').filter((b) => !b.disabled && !b.hidden);
  const firstControl = promptControls[0];
  const lastControl = promptControls[promptControls.length - 1];
  const insidePrompt = (n) => {
    for (let cur = n; cur; cur = cur.parentNode) if (cur === overlay) return true;
    return false;
  };
  assert.equal(f.doc.activeElement, lastControl, 'Update Now is the prompt’s last control and holds the focus');

  let event = f.doc.dispatch('keydown', { key: 'Tab' });
  assert.equal(event.defaultPrevented, true, 'the prompt handles Tab at its last control');
  assert.equal(f.doc.activeElement, firstControl, 'Tab wraps to the prompt’s first control');
  assert.equal(insidePrompt(f.doc.activeElement), true, 'the focus stays in the prompt');
  assert.equal(insideViewer(f.doc.activeElement), false, 'the viewer behind it never takes the focus');

  event = f.doc.dispatch('keydown', { key: 'Tab', shiftKey: true });
  assert.equal(event.defaultPrevented, true, 'the prompt handles Shift+Tab at its first control');
  assert.equal(f.doc.activeElement, lastControl, 'Shift+Tab wraps to the prompt’s last control');
  assert.equal(insidePrompt(f.doc.activeElement), true, 'the focus stays in the prompt');
  assert.equal(insideViewer(f.doc.activeElement), false, 'the viewer behind it never takes the focus');

  promptControls[1].focus();
  event = f.doc.dispatch('keydown', { key: 'Tab' });
  assert.equal(event.defaultPrevented, false, 'a Tab between prompt controls is left to the browser');
  assert.equal(f.doc.activeElement, promptControls[1], 'the middle Tab moves no focus itself');
  assert.equal(insideViewer(f.doc.activeElement), false);

  // Escape closes the prompt, not the viewer behind it.
  const esc = f.doc.dispatch('keydown', { key: 'Escape' });
  assert.equal(esc.defaultPrevented, true, 'the prompt handles Escape');
  assert.equal(overlay.hidden, true, 'Escape closes the prompt');
  assert.equal(f.viewer.hidden, false, 'the viewer behind it stays open');

  // With the prompt gone the viewer traps again, and its Escape still restores the opener.
  const tab = f.doc.dispatch('keydown', { key: 'Tab' });
  assert.equal(tab.defaultPrevented, true, 'the viewer handles Tab again');
  assert.equal(insideViewer(f.doc.activeElement), true, 'the keyboard is back in the viewer');
  f.doc.dispatch('keydown', { key: 'Escape' });
  assert.equal(f.viewer.hidden, true);
  assert.equal(f.doc.activeElement, f.tileById('a'), 'Escape still returns to the opener');
});

test('Photos viewer keyboard: an update prompt over the open menu dismisses it without taking the keyboard, and its Escape returns to a control still there', () => {
  const day = localTs(2026, 11, 27, 12);
  for (const updaterAfterPage of [false, true]) {
    const order = updaterAfterPage ? 'the viewer listener first' : 'the prompt listener first';
    const f = mountMedia({ canRemove: true, updater: true, updaterAfterPage });
    f.deliverList([{ id: 'a', video: false, at: day, name: 'A.jpg', size: 10 }]);
    const menu = () => f.doc.body.children.find((n) => n.classList && n.classList.contains('hub-menu'));

    f.tileById('a').focus();
    f.tileById('a').onclick();
    assert.equal(f.doc.activeElement, f.closeBtn, 'the viewer opens on Close');
    f.doc.dispatch('keydown', { key: 'ContextMenu' });
    assert.ok(menu(), `the menu opens (${order})`);
    const zoom = menu().querySelectorAll('button')[0];
    assert.equal(f.doc.activeElement, zoom, `the menu's first item holds the keyboard (${order})`);

    // The update prompt opens over the menu, as a state sync does. It takes the keyboard,
    // so the menu must go, and its dismissal must not pull the keyboard back out.
    f.win.UpdaterModal.show({ latest: '3.3.4-172', current: '3.3.4-168', releaseNotes: '' });
    const updateBtn = f.updaterOverlay._refs.updateBtn;
    assert.equal(f.doc.activeElement, updateBtn, `the prompt takes the keyboard (${order})`);
    assert.equal(menu(), undefined, `the menu dismisses (${order})`);
    assert.notEqual(f.doc.activeElement, f.closeBtn, `the dismissal does not give the keyboard away (${order})`);

    // Escape closes the prompt. Its opener was the menu item, which is detached now: the
    // keyboard must go to the control the menu came from, never to that item or the body.
    const esc = f.doc.dispatch('keydown', { key: 'Escape' });
    assert.equal(esc.defaultPrevented, true, `the prompt handles Escape (${order})`);
    assert.equal(f.updaterOverlay.hidden, true, `Escape closes the prompt (${order})`);
    assert.notEqual(f.doc.activeElement, zoom, `the keyboard does not return to the detached item (${order})`);
    assert.notEqual(f.doc.activeElement, f.doc.body, `the keyboard does not fall to the body (${order})`);
    assert.equal(f.doc.activeElement, f.closeBtn, `the keyboard returns to the menu's control (${order})`);
    assert.equal(f.viewer.hidden, false, `the viewer stays open (${order})`);
    assert.equal(menu(), undefined, `the menu stays dismissed (${order})`);

    // The viewer's own Escape still closes it and returns to the tile that opened it.
    f.doc.dispatch('keydown', { key: 'Escape' });
    assert.equal(f.viewer.hidden, true, `the viewer's Escape still closes it (${order})`);
    assert.equal(f.doc.activeElement, f.tileById('a'), `and returns to the opener tile (${order})`);
  }
});


test('Photos viewer keyboard: a control hidden or disabled by the next picture hands the focus to one still there, both ways', () => {
  const f = mountMedia({ canRemove: true });
  const day = localTs(2026, 11, 27, 12);
  f.deliverList([
    { id: 'p', video: false, at: day, name: 'P.jpg', size: 10 },
    { id: 'v', video: true, at: day, name: 'V.mp4', size: 20, dur: 4000 },
  ]);

  // The overlay is a modal dialog, so the keyboard that stays inside it has a named place.
  assert.equal(f.viewer.getAttribute('role'), 'dialog', 'the viewer is a dialog');
  assert.equal(f.viewer.getAttribute('aria-modal'), 'true', 'the viewer is modal');

  const inside = (n, root = f.viewer) => {
    for (let cur = n; cur; cur = cur.parentNode) if (cur === root) return true;
    return false;
  };
  const available = () => f.viewer.querySelectorAll('button').filter((b) => !b.hidden && !b.disabled);
  const assertValidFocus = (why) => {
    assert.equal(inside(f.doc.activeElement), true, why);
    assert.equal(available().includes(f.doc.activeElement), true, why);
  };
  const tabTo = (target) => {
    for (let i = 0; i < 12 && f.doc.activeElement !== target; i++) f.doc.dispatch('keydown', { key: 'Tab' });
    assert.equal(f.doc.activeElement, target, 'Tab reaches the control');
  };

  // A loaded photo gives Copy its picture, so Copy is one of the controls the keyboard reaches.
  f.tileById('p').focus();
  f.tileById('p').onclick();
  f.deliverView({ id: 'p', data: 'data:image/jpeg;base64,AAAA' });
  tabTo(f.bigCopy);

  // The next picture is a video: Copy leaves. The focus must not fall to the page body.
  f.doc.dispatch('keydown', { key: 'ArrowRight' });
  assert.equal(f.asked.at(-1).id, 'v', 'the viewer shows the video');
  assertValidFocus('a hidden control hands the focus to one still there, not the body');

  // Back to the photo: the control that took it is still available and keeps it.
  const held = f.doc.activeElement;
  f.doc.dispatch('keydown', { key: 'ArrowLeft' });
  assert.equal(f.asked.at(-1).id, 'p', 'the viewer shows the photo again');
  assert.equal(f.doc.activeElement, held, 'a control that stays available keeps the focus');
  assertValidFocus('the reverse step keeps a valid control focused');

  // Escape still restores the reviewed target: the tile that opened the viewer.
  f.doc.dispatch('keydown', { key: 'Escape' });
  assert.equal(f.viewer.hidden, true);
  assert.equal(f.doc.activeElement, f.tileById('p'), 'Escape still returns to the opener');

  // The same when the control is disabled rather than hidden: stepping to another photo
  // drops the copied picture, so Copy stays visible but disabled.
  const g = mountMedia({ canRemove: true });
  g.deliverList([
    { id: 'x', video: false, at: day, name: 'X.jpg', size: 10 },
    { id: 'y', video: false, at: day, name: 'Y.jpg', size: 10 },
  ]);
  g.tileById('x').focus();
  g.tileById('x').onclick();
  g.deliverView({ id: 'x', data: 'data:image/jpeg;base64,BBBB' });
  for (let i = 0; i < 12 && g.doc.activeElement !== g.bigCopy; i++) g.doc.dispatch('keydown', { key: 'Tab' });
  assert.equal(g.doc.activeElement, g.bigCopy, 'Tab reaches Copy');
  g.doc.dispatch('keydown', { key: 'ArrowRight' });
  assert.equal(g.asked.at(-1).id, 'y', 'the viewer shows the next photo');
  assert.equal(g.bigCopy.disabled, true, 'Copy has no picture for the new one yet');
  assert.equal(inside(g.doc.activeElement, g.viewer), true, 'a disabled control hands the focus to one still there, not the body');
  assert.equal(g.viewer.querySelectorAll('button').filter((b) => !b.hidden && !b.disabled).includes(g.doc.activeElement), true, 'the new focus is an available control');
});

test('Photos viewer keyboard: dropping the previous or next picture hands the keyboard off the disabled step button', () => {
  const day = localTs(2026, 11, 27, 12);
  const list = ['a', 'b', 'c'].map((id) => ({ id, video: false, at: day, name: `${id}.jpg`, size: 10 }));
  const available = (f) => f.viewer.querySelectorAll('button').filter((b) => !b.hidden && !b.disabled);
  const inside = (n, root) => {
    for (let cur = n; cur; cur = cur.parentNode) if (cur === root) return true;
    return false;
  };

  // Previous holds the focus and its picture leaves: B is now first, so Previous disables.
  const f = mountMedia({ canRemove: true });
  f.deliverList(list);
  f.tileById('b').focus();
  f.tileById('b').onclick();
  f.prevBtn.focus();
  assert.equal(f.doc.activeElement, f.prevBtn, 'Previous holds the focus');
  f.deliverDelete({ ids: ['a'], failed: 0, confirm: 0 });
  assert.equal(f.prevBtn.disabled, true, 'Previous is disabled once A is gone and B is first');
  assert.equal(inside(f.doc.activeElement, f.viewer), true, 'the focus stays in the viewer, not on the body');
  assert.equal(available(f).includes(f.doc.activeElement), true, 'the focus is on a control still there');

  // The mirror: Next holds the focus and the last picture leaves, so Next disables.
  const g = mountMedia({ canRemove: true });
  g.deliverList(list);
  g.tileById('b').focus();
  g.tileById('b').onclick();
  g.nextBtn.focus();
  assert.equal(g.doc.activeElement, g.nextBtn, 'Next holds the focus');
  g.deliverDelete({ ids: ['c'], failed: 0, confirm: 0 });
  assert.equal(g.nextBtn.disabled, true, 'Next is disabled once C is gone and B is last');
  assert.equal(inside(g.doc.activeElement, g.viewer), true, 'the focus stays in the viewer, not on the body');
  assert.equal(available(g).includes(g.doc.activeElement), true, 'the focus is on a control still there');
});

test('Photos viewer keyboard: deleting the last picture under the update prompt leaves the prompt its focus', () => {
  const f = mountMedia({ canRemove: true, updater: true });
  const day = localTs(2026, 11, 27, 12);
  f.deliverList([{ id: 'a', video: false, at: day, name: 'A.jpg', size: 10 }]);
  f.tileById('a').focus();
  f.tileById('a').onclick();

  f.win.UpdaterModal.show({ latest: '3.3.4-172', current: '3.3.4-168', releaseNotes: '' });
  const updateBtn = f.updaterOverlay._refs.updateBtn;
  assert.equal(f.doc.activeElement, updateBtn, 'the prompt holds the focus');

  // The only picture leaves, so the viewer closes under the prompt.
  f.deliverDelete({ ids: ['a'], failed: 0, confirm: 0 });
  assert.equal(f.viewer.hidden, true, 'the viewer closed with its last picture');
  assert.equal(f.doc.activeElement, updateBtn, 'the closing viewer does not steal the prompt focus');
});

test('Photos viewer keyboard: a visible prompt with the body focused owns Tab, Shift+Tab, the arrows and Escape, whichever listener ran first', () => {
  const day = localTs(2026, 11, 27, 12);
  const insideViewer = (f, n) => {
    for (let cur = n; cur; cur = cur.parentNode) if (cur === f.viewer) return true;
    return false;
  };
  for (const updaterAfterPage of [false, true]) {
    const order = updaterAfterPage ? 'the viewer listener first' : 'the prompt listener first';
    const f = mountMedia({ canRemove: true, updater: true, updaterAfterPage });
    f.deliverList(['a', 'b'].map((id) => ({ id, video: false, at: day, name: `${id}.jpg`, size: 10 })));
    f.tileById('a').focus();
    f.tileById('a').onclick();
    f.win.UpdaterModal.show({ latest: '3.3.4-172', current: '3.3.4-168', releaseNotes: '' });

    // Nothing in the prompt holds the focus: the body does, and the prompt is still visibly open.
    f.updaterOverlay._refs.updateBtn.blur();
    assert.equal(f.doc.activeElement, f.doc.body, `with ${order}, nothing is focused`);

    const promptControls = f.updaterOverlay.querySelectorAll('button').filter((b) => !b.disabled && !b.hidden);
    const insidePrompt = (n) => {
      for (let cur = n; cur; cur = cur.parentNode) if (cur === f.updaterOverlay) return true;
      return false;
    };
    const asked = f.asked.length;
    const tab = f.doc.dispatch('keydown', { key: 'Tab' });
    assert.equal(tab.defaultPrevented, true, `the prompt handles Tab (${order})`);
    assert.equal(f.doc.activeElement, promptControls[0], `Tab reaches the prompt’s first control (${order})`);
    const shiftTab = f.doc.dispatch('keydown', { key: 'Tab', shiftKey: true });
    assert.equal(shiftTab.defaultPrevented, true, `the prompt handles Shift+Tab (${order})`);
    assert.equal(f.doc.activeElement, promptControls[promptControls.length - 1], `Shift+Tab wraps to the prompt’s last control (${order})`);
    for (const key of ['ArrowLeft', 'ArrowRight']) {
      const ev = f.doc.dispatch('keydown', { key });
      assert.equal(ev.defaultPrevented, false, `the viewer does not handle ${key} (${order})`);
    }
    assert.equal(f.asked.length, asked, `the arrows do not step the viewer (${order})`);
    assert.equal(f.viewer.hidden, false, `the viewer stays open (${order})`);
    assert.equal(insideViewer(f, f.doc.activeElement), false, `the viewer does not pull the focus in (${order})`);
    assert.equal(insidePrompt(f.doc.activeElement), true, `the prompt keeps the focus (${order})`);

    // Escape closes the prompt only; the viewer's own Escape still works after it.
    const esc = f.doc.dispatch('keydown', { key: 'Escape' });
    assert.equal(esc.defaultPrevented, true, `the prompt handles Escape (${order})`);
    assert.equal(f.updaterOverlay.hidden, true, `Escape closes the prompt (${order})`);
    assert.equal(f.viewer.hidden, false, `the viewer behind the prompt stays open (${order})`);
    f.doc.dispatch('keydown', { key: 'Escape' });
    assert.equal(f.viewer.hidden, true, `the viewer's Escape still closes it after the prompt (${order})`);
    assert.equal(f.doc.activeElement, f.tileById('a'), `and returns to the opener (${order})`);
  }
});

test('Day headings follow the app language', () => {
  const ts = localTs(2026, 11, 27, 12);
  const f = mountMedia({ locale: 'de' });
  f.deliverList([{ id: 'i1', video: false, at: ts, name: 'IMG_1.jpg', size: 100 }]);
  const label = (locale) => new Date(ts).toLocaleDateString(locale, { year: 'numeric', month: 'short', day: 'numeric' });
  assert.equal(f.dayHeadings()[0].textContent, label('de'));
  assert.notEqual(label('de'), label('en'));
});

test('Photo day headings are styled inside the photos grid only, so the other hubs keep their separator', () => {
  const css = fs.readFileSync(require.resolve('../phonehub.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const rules = Array.from(css.matchAll(/([^{}]+)\{([^{}]*)\}/g), (m) => [m[1].trim().replace(/\s+/g, ' '), m[2].trim().replace(/\s+/g, ' ')]);
  const body = (selector) => rules.filter(([sel]) => sel.split(',').map((part) => part.trim()).includes(selector)).map(([, text]) => text).join(' ');
  // Messages, Feed, Drop and Web share .hub-day as a centered separator; only the photos grid
  // turns it into a full-row heading.
  const separator = body('.hub-day');
  assert.match(separator, /font-size:\s*11px/);
  assert.match(separator, /align-self:\s*center/);
  assert.doesNotMatch(separator, /grid-column/, 'the shared separator is not laid out as a photos heading');
  assert.doesNotMatch(separator, /(?:^|[; ])display:\s*flex/, 'the shared separator keeps its inline layout');
  const heading = body('.hub-grid > .hub-day');
  assert.match(heading, /grid-column:\s*1 \/ -1/);
  assert.match(heading, /pointer-events:\s*none/);
});

test('300-item selection cap disables over-limit loaded days with clear feedback and never truncates silently', () => {
  const f = mountMedia({ canRemove: true });

  // Day A has 305 loaded items (>300); Day B has 250; Day C has 60; Day D has 50.
  const makeItems = (prefix, count, ts) => Array.from({ length: count }, (_, idx) => ({
    id: `${prefix}${idx + 1}`, video: false, at: ts - idx * 1000, name: `${prefix}_${idx + 1}.jpg`, size: 10,
  }));
  f.deliverList([
    ...makeItems('i10', 305, localTs(2026, 11, 27, 18)),
    ...makeItems('i20', 250, localTs(2026, 11, 26, 18)),
    ...makeItems('i30', 60, localTs(2026, 11, 25, 18)),
    ...makeItems('i40', 50, localTs(2026, 11, 24, 18)),
  ]);

  f.selectBtn.onclick();
  // Default picked day (2026-11-27, 305 items) exceeds 300 immediately.
  assert.equal(f.daySelect.value, '2026-11-27');
  assert.equal(f.dayBtn.disabled, true);
  assert.equal(f.selectionLimit.textContent, 'Can’t select more than 300 items at once');
  assert.equal(f.status.textContent, '665 items');
  // Guard also blocks direct invocation without mutating selection.
  f.dayBtn.onclick();
  assert.equal(f.chosenIds().length, 0);

  // Day B (250 items) fits cleanly.
  f.pickDay('2026-11-26');
  assert.equal(f.dayBtn.disabled, false);
  assert.equal(f.selectionLimit.textContent, '');
  f.dayBtn.onclick();
  assert.equal(f.chosenIds().length, 250);

  // Additive Day C (250 + 60 = 310 > 300) is disabled with visible feedback and leaves selection at 250.
  f.pickDay('2026-11-25');
  assert.equal(f.dayBtn.disabled, true);
  assert.equal(f.selectionLimit.textContent, 'Can’t select more than 300 items at once');
  assert.equal(f.status.textContent, '665 items');
  f.dayBtn.onclick();
  assert.equal(f.chosenIds().length, 250);

  // Additive Day D (250 + 50 = 300) fits exactly at the cap.
  f.pickDay('2026-11-24');
  assert.equal(f.dayBtn.disabled, false);
  f.dayBtn.onclick();
  assert.equal(f.chosenIds().length, 300);

  // Per-tile selection also refuses a 301st item visibly instead of creating >300 IDs.
  f.tileById('i301').onclick();
  assert.equal(f.chosenIds().length, 300);
  assert.equal(f.selectionLimit.textContent, 'Can’t select more than 300 items at once');
  assert.equal(f.status.textContent, '665 items');
});

function setupPhoneHub(os = P.OS.ANDROID) {
  const sent = [];
  const data = [];
  const ws = { readyState: 1 };
  const phone = { deviceId: 'phone-1', os, name: 'Pixel', authed: true, ws };
  const server = Object.assign(new EventEmitter(), {
    current: phone,
    sendToClient: (m) => sent.push(m),
  });
  const settings = { hub: { media: true, calls: false, messages: false, files: false } };
  const hub = new PhoneHub({ server, getSettings: () => settings, save() {} });
  hub.on('data', (m) => data.push(m));
  hub.started();
  const deliverState = (media, ctx = phone) => server.emit(`t:${P.T.HUB_STATE}`, { t: P.T.HUB_STATE, media }, ctx, ctx.ws);
  return { hub, server, phone, sent, data, deliverState };
}

test('Trash capability labels Move to Trash, keeps previews until consent, and reconciles on confirmation', () => {
  const { hub, server, phone, sent, data, deliverState } = setupPhoneHub(P.OS.ANDROID);
  deliverState({ perm: 'ok', remove: true, trash: true, alerts: false });
  assert.equal(hub.view.perm.media.trash, true);

  const f = mountMedia({ canRemove: true, canTrash: true, deviceId: phone.deviceId, session: hub.view.session });
  f.deliverAlbums([{ id: '1', name: 'Camera', n: 2, cover: 'i1' }]);
  f.deliverList([
    { id: 'i1', video: false, at: localTs(2026, 11, 27, 12), name: 'IMG_1.jpg', size: 100 },
    { id: 'i2', video: false, at: localTs(2026, 11, 27, 11), name: 'IMG_2.jpg', size: 100 },
  ]);

  // Viewer confirmation uses Move to Trash wording and forwards scoped trash action.
  f.tileById('i1').onclick();
  assert.equal(f.bigRemove.textContent, 'Move to Trash');
  f.bigRemove.onclick();
  assert.equal(f.bigRemove.textContent, 'Move to Trash?');
  assert.equal(f.bigRemove.classList.contains('danger'), true);
  f.bigRemove.onclick();
  const req = f.asked.at(-1);
  assert.deepEqual(req, { t: 'media.delete', ids: ['i1'], action: 'trash', phone: { deviceId: phone.deviceId, session: hub.view.session } });
  assert.equal(hub.ask(req), true);
  assert.deepEqual(sent.at(-1), { t: 'media.delete', ids: ['i1'], action: 'trash' });

  // Before on-phone consent: preview and tile stay intact.
  server.emit(`t:${P.T.MEDIA_DELETE}`, { t: P.T.MEDIA_DELETE, ids: [], failed: 0, confirm: 1, action: 'trash' }, phone, phone.ws);
  f.deliverDelete(data.at(-1));
  assert.equal(f.viewer.hidden, false, 'viewer stays open before confirmation');
  assert.deepEqual(f.tileIds(), ['i1', 'i2'], 'tiles stay until confirmation');
  assert.equal(f.status.textContent, 'Tap the notification on the phone to move 1 to Trash');

  // After on-phone consent: confirmed media.delete reply retires item and refreshes albums.
  const asksBefore = f.asked.length;
  server.emit(`t:${P.T.MEDIA_DELETE}`, { t: P.T.MEDIA_DELETE, ids: ['i1'], failed: 0, confirm: 0, action: 'trash' }, phone, phone.ws);
  f.deliverDelete(data.at(-1));
  assert.deepEqual(f.tileIds(), ['i2']);
  assert.equal(f.asked.slice(asksBefore).some((m) => m.t === 'media.albums'), true, 'albums refresh after reconciled trash');
});

test('PhoneHub and Photos never fall back to permanent delete on failed/unsupported Trash and keep legacy/iOS unchanged', () => {
  // Older Android without trash capability & iOS never expose trash and refuse action:'trash'.
  for (const os of [P.OS.ANDROID, P.OS.IOS]) {
    const { hub, server, phone, sent, data, deliverState } = setupPhoneHub(os);
    sent.length = 0; // ignore initial hub.policy
    deliverState({ perm: 'ok', remove: true, ...(os === P.OS.IOS ? { trash: true } : {}) });
    const list = { t: P.T.MEDIA_LIST, kind: 'all', items: [] };
    const retired = { ...phone, ws: { readyState: 1 } };
    server.emit(`t:${P.T.MEDIA_LIST}`, list, retired, retired.ws);
    assert.equal(data.length, 0, 'same device ID on a retired socket cannot publish the listing');
    server.emit(`t:${P.T.MEDIA_LIST}`, list, { ...phone }, phone.ws);
    assert.deepEqual(data.at(-1), { ...list, phone: { deviceId: phone.deviceId, session: hub.view.session } });
    assert.equal(hub.view.perm.media.trash, false, `${os} without Android 11+ trash does not expose trash`);
    assert.equal(hub.ask({ t: P.T.MEDIA_DELETE, ids: ['i1'], action: 'trash', phone: { deviceId: phone.deviceId, session: hub.view.session } }), false);
    assert.equal(sent.length, 0, 'refused Trash must never fall back to permanent delete');
    assert.equal(hub.ask({ t: P.T.MEDIA_DELETE, ids: ['i1'] }), true, 'explicit legacy remove still works');
    assert.deepEqual(sent.at(-1), { t: P.T.MEDIA_DELETE, ids: ['i1'] });
  }

  // Android 11+ with trash capability enforces permission, current session, scoped action, and <=300 valid IDs.
  const { hub, phone, sent, data, deliverState } = setupPhoneHub(P.OS.ANDROID);
  sent.length = 0;
  deliverState({ perm: 'ok', remove: true, trash: true });
  const binding = { deviceId: phone.deviceId, session: hub.view.session };
  assert.equal(hub.ask({ t: P.T.MEDIA_DELETE, ids: ['i1'], action: 'trash' }), false, 'Trash requires exact renderer binding');
  assert.equal(hub.ask({ t: P.T.MEDIA_DELETE, ids: ['i1'], action: 'delete', phone: binding }), false, 'unscoped action rejected');
  assert.equal(hub.ask({ t: P.T.MEDIA_DELETE, ids: ['i1'], action: 'trash', phone: { ...binding, session: 999 } }), false, 'stale session rejected');
  assert.equal(hub.ask({ t: P.T.MEDIA_DELETE, ids: Array.from({ length: 301 }, (_, i) => `i${i + 1}`), action: 'trash', phone: binding }), false, '>300 IDs rejected');
  assert.equal(hub.ask({ t: P.T.MEDIA_DELETE, ids: ['bad'], action: 'trash', phone: binding }), false, 'invalid ID rejected');
  deliverState({ perm: 'ask', remove: true, trash: true });
  const refused = { t: P.T.MEDIA_DELETE, ids: ['i1'], action: 'trash', phone: binding };
  assert.equal(hub.act({ do: 'send', msg: refused }), false, 'missing media permission rejected');
  assert.deepEqual(data.at(-1), { t: P.T.MEDIA_DELETE, ids: [], failed: 1, confirm: 0, phone: binding, action: 'trash' },
    'fire-and-forget IPC still gets a scoped failure reply');
  assert.equal(sent.length, 0);

  const f = mountMedia({ canRemove: true, canTrash: true, deviceId: phone.deviceId, session: hub.view.session });
  const items = [{ id: 'i1', video: false, at: localTs(2026, 11, 27, 12), name: 'IMG_1.jpg', size: 100 }];
  f.deliverList(items);
  f.tileById('i1').onclick();
  f.bigRemove.onclick();
  assert.equal(f.bigRemove.textContent, 'Move to Trash?');
  const deletes = () => f.asked.filter((m) => m.t === 'media.delete');
  f.state.hub.perm.media.trash = false;
  f.bigRemove.onclick();
  assert.deepEqual(deletes(), [], 'a Trash prompt cannot switch into permanent deletion');
  assert.equal(f.bigRemove.textContent, 'Remove');

  // Even reporting a new phone without an intermediate unavailable render retires the old IDs.
  const oldPicture = 'data:image/jpeg;base64,QUFB';
  f.deliverThumb({ id: 'i1', data: oldPicture });
  assert.equal(f.tileById('i1').querySelector('img').src, oldPicture);
  f.state.hub.perm.media.trash = true;
  f.bigRemove.onclick();
  f.state.hub.deviceId = 'different-phone-with-overlapping-media-ids';
  f.state.hub.session++;
  f.bigRemove.onclick();
  assert.deepEqual(deletes(), [], 'an armed request is refused after a phone or session change');
  assert.equal(f.viewer.hidden, true);
  assert.deepEqual(f.tileIds(), []);
  f.deliverList(items, { phone: binding });
  assert.deepEqual(f.tileIds(), [], 'a queued reply from the previous phone is also refused');
  f.deliverList(items);
  f.deliverThumb({ id: 'i1', data: oldPicture, phone: binding });
  assert.equal(f.tileById('i1').querySelector('img').src, undefined, 'no cached or delayed thumbnail from a different phone');
  const replacementPicture = 'data:image/jpeg;base64,QkJC';
  f.deliverThumb({ id: 'i1', data: replacementPicture });
  assert.equal(f.tileById('i1').querySelector('img').src, replacementPicture);
  f.tileById('i1').onclick();

  // Failed Trash reply keeps previews and reports Trash failure wording.
  f.deliverDelete({ t: 'media.delete', ids: [], failed: 1, confirm: 0, action: 'trash' });
  assert.equal(f.viewer.hidden, false);
  assert.deepEqual(f.tileIds(), ['i1']);
  assert.equal(f.status.textContent, '1 couldn’t be moved to Trash');
});

test('Photos clears pictures whenever the same phone becomes unavailable and waits for fresh thumbnails', () => {
  const disconnect = (s, unavailable) => { s.hub.connected = !unavailable; };
  const gaps = [
    { setUnavailable: disconnect },
    { setUnavailable: (s, unavailable) => { s.hub.media = !unavailable; } },
    { setUnavailable: (s, unavailable) => { s.hub.perm.media.perm = unavailable ? 'none' : 'ok'; } },
    { setUnavailable: (s, unavailable) => { s.client = { transport: unavailable ? 'ble' : 'wifi' }; } },
    { setUnavailable: disconnect, hidden: true },
  ];
  const photo = { id: 'i1', at: localTs(2026, 11, 27, 12), name: 'IMG_1.jpg' };
  const latePhoto = { ...photo, id: 'i2' };
  const albums = [{ id: '1', name: 'Camera', n: 2, cover: photo.id }];
  const old = 'data:image/jpeg;base64,QUFB';
  const late = 'data:image/jpeg;base64,QkJC';
  const fresh = 'data:image/jpeg;base64,Q0ND';

  for (const { setUnavailable, hidden = false } of gaps) {
    const f = mountMedia();
    const tileSrc = (id) => f.tileById(id).querySelector('img').src;
    const cover = () => f.albumList.querySelector('[data-cover]')?.style.backgroundImage;
    f.deliverList([photo]);
    f.deliverAlbums(albums);
    f.deliverThumb({ id: photo.id, data: old });
    f.tileById(photo.id).onclick();
    f.deliverView({ id: photo.id, data: old });
    f.render(f.state);
    f.deliverAlbums(albums);
    assert.equal(tileSrc(photo.id), old);
    assert.equal(cover(), `url("${old}")`);
    assert.equal(f.bigImg.src, old);

    f.page.hidden = hidden;
    setUnavailable(f.state, true);
    f.pushState();
    assert.equal(f.wrap.hidden, true);
    assert.equal(f.viewer.hidden, true);
    assert.deepEqual(f.tileIds(), [], 'unavailable Photos clears the grid');
    assert.equal(cover(), undefined);
    assert.equal(f.bigImg.src, undefined);
    f.deliverList([latePhoto]);
    f.deliverThumb({ id: latePhoto.id, data: late });
    assert.deepEqual(f.tileIds(), [], 'a list reply cannot refill the unavailable grid');

    setUnavailable(f.state, false);
    f.pushState();
    f.page.hidden = false;
    f.render(f.state);
    f.deliverList([photo, latePhoto]);
    f.deliverAlbums(albums);
    assert.equal(tileSrc(photo.id), undefined, 'the same phone cannot reuse its old picture');
    assert.equal(tileSrc(latePhoto.id), undefined, 'a thumbnail received during the gap is discarded');
    assert.equal(cover(), undefined);
    f.deliverThumb({ id: photo.id, data: fresh });
    assert.equal(tileSrc(photo.id), fresh);
    assert.equal(cover(), `url("${fresh}")`);
  }
});

test('A phone disconnect drops its held thumbnails, and another phone keeps its own', () => {
  const photo = { id: 'i1', video: false, at: localTs(2026, 11, 27, 12), name: 'IMG_1.jpg', size: 100 };
  const old = 'data:image/jpeg;base64,QUFB';
  const late = 'data:image/jpeg;base64,QkJC';
  const fresh = 'data:image/jpeg;base64,Q0ND';
  const tileSrc = (f, id) => f.tileById(id).querySelector('img').src;

  // Another phone's Photos page, holding its own picture for the same media id.
  const other = mountMedia({ deviceId: 'other-phone' });
  other.deliverList([photo]);
  other.deliverThumb({ id: photo.id, data: late });
  assert.equal(tileSrc(other, photo.id), late);

  const f = mountMedia();
  f.deliverList([photo]);
  f.deliverThumb({ id: photo.id, data: old });
  f.tileById(photo.id).onclick();
  assert.equal(tileSrc(f, photo.id), old);
  assert.equal(f.bigImg.src, old);
  f.deliverAlbums([{ id: '10', name: 'Camera', cover: 'c1' }]);
  f.deliverThumb({ id: 'c1', data: old });
  const coverHas = (page, needle) => [...page.albumList.querySelectorAll('[data-cover]')].some((p) => (p.style.backgroundImage || '').includes(needle));
  assert.equal(coverHas(f, 'QUFB'), true, 'the album cover is showing');

  // The phone goes away while its identity (device and session) stays: only connected turns false.
  f.state.hub.connected = false;
  f.render(f.state);
  assert.equal(f.wrap.hidden, true, 'the page is unavailable');
  assert.equal(f.viewer.hidden, true, 'the open picture closes');
  assert.equal(f.bigImg.src, undefined, 'the viewer drops its picture');
  assert.deepEqual(f.tileIds(), [], 'the grid drops its tiles');
  assert.equal(coverHas(f, 'QUFB'), false, 'album covers are cleared');

  // A reply during the gap is not kept for the reconnect.
  f.deliverAlbums([{ id: '11', name: 'Late', cover: 'c2' }]);
  f.deliverThumb({ id: 'c2', data: late });
  assert.equal(coverHas(f, 'QkJC'), false, 'an albums reply while gone is ignored');
  f.deliverThumb({ id: photo.id, data: late });
  f.deliverList([photo]);

  f.state.hub.connected = true;
  f.render(f.state);
  f.deliverList([photo]);
  assert.equal(tileSrc(f, photo.id), undefined, 'the old thumbnail is not shown before a new one arrives');
  f.deliverThumb({ id: photo.id, data: fresh });
  assert.equal(tileSrc(f, photo.id), fresh, 'a fresh thumbnail paints');

  assert.equal(tileSrc(other, photo.id), late, 'another phone keeps its own thumbnail');
});

function parseTransform(tr) {
  const m = /^translate3d\(([-\d.]+)px,\s*([-\d.]+)px,\s*0\)\s*scale\(([-\d.]+)\)$/.exec(tr || '');
  return m ? { x: Number(m[1]), y: Number(m[2]), z: Number(m[3]) } : { x: 0, y: 0, z: 1 };
}

function bindViewerRects(f, baseW = 400, baseH = 300, stageW = 400, stageH = 300) {
  f.viewerStage._rect = () => ({ left: 100, top: 50, right: 100 + stageW, bottom: 50 + stageH, width: stageW, height: stageH });
  f.bigImg._rect = () => {
    const { x, y, z } = parseTransform(f.bigImg.style.transform);
    const w = baseW * z;
    const h = baseH * z;
    const cx = 100 + stageW / 2 + x;
    const cy = 50 + stageH / 2 + y;
    return { left: cx - w / 2, top: cy - h / 2, right: cx + w / 2, bottom: cy + h / 2, width: w, height: h };
  };
}

test('Viewer supports cursor-centered wheel zoom, double-click fit/reset, clamped drag-to-pan, and usable controls', () => {
  const f = mountMedia();
  bindViewerRects(f);
  f.deliverList([
    { id: 'i1', video: false, at: localTs(2026, 11, 27, 12), name: 'IMG_1.jpg', size: 100 },
    { id: 'i2', video: false, at: localTs(2026, 11, 27, 11), name: 'IMG_2.jpg', size: 100 },
  ]);
  f.tileById('i1').onclick();
  const asksAfterOpen = f.asked.length;

  // Wheel zoom centered at (400, 200) — 100px right of unscaled center (300, 200).
  f.viewerStage.dispatch('wheel', { target: f.bigImg, deltaY: -200, deltaMode: 0, clientX: 400, clientY: 200 });
  const z1 = parseTransform(f.bigImg.style.transform);
  assert.ok(z1.z > 1.5 && z1.z <= 4, `zoomed in: ${z1.z}`);
  assert.equal(f.viewerStage.classList.contains('zoomed'), true);
  // Image point dx=+100 stays pinned under clientX=400: 300 + panX + z * 100 ≈ 400.
  assert.ok(Math.abs((300 + z1.x + z1.z * 100) - 400) < 1, 'cursor-centered zoom keeps point under cursor');
  assert.equal(f.asked.length, asksAfterOpen, 'zooming triggers no extra network requests');

  // Drag-to-pan moves and clamps cleanly within bounds.
  f.viewerStage.dispatch('pointerdown', { target: f.bigImg, button: 0, pointerId: 7, clientX: 300, clientY: 200 });
  assert.equal(f.viewerStage.classList.contains('panning'), true);
  f.viewerStage.dispatch('pointermove', { target: f.bigImg, pointerId: 7, clientX: 1200, clientY: -800 });
  const panned = parseTransform(f.bigImg.style.transform);
  const maxX = (400 * z1.z - 400) / 2;
  const maxY = (300 * z1.z - 300) / 2;
  assert.ok(Math.abs(panned.x - maxX) < 1, 'panX clamped to positive bound');
  assert.ok(Math.abs(panned.y + maxY) < 1, 'panY clamped to negative bound');
  f.viewerStage.dispatch('pointerup', { target: f.bigImg, pointerId: 7 });
  assert.equal(f.viewerStage.classList.contains('panning'), false);

  // Double-click while zoomed resets to fit; double-click at fit zooms in.
  f.viewerStage.dispatch('dblclick', { target: f.bigImg, clientX: 300, clientY: 200 });
  assert.equal(f.bigImg.style.transform, '');
  assert.equal(f.viewerStage.classList.contains('zoomed'), false);
  f.viewerStage.dispatch('dblclick', { target: f.bigImg, clientX: 300, clientY: 200 });
  assert.equal(parseTransform(f.bigImg.style.transform).z, 2);

  // Buttons and keyboard navigation remain usable while zoomed.
  f.viewerStage.dispatch('wheel', { target: f.nextBtn, deltaY: -100, deltaMode: 0, clientX: 520, clientY: 200 });
  assert.equal(parseTransform(f.bigImg.style.transform).z, 2, 'wheel on button ignored');
  f.doc.dispatch('keydown', { key: 'ArrowRight' });
  assert.equal(f.bigImg.style.transform, '', 'stepping via keyboard resets zoom');
  f.doc.dispatch('keydown', { key: 'Escape' });
  assert.equal(f.viewer.hidden, true, 'Escape closes viewer');
});

test('Viewer keyboard: Ctrl/Cmd +, - and 0 zoom the shown photo only, never a video, a menu or a text field', () => {
  const f = mountMedia();
  bindViewerRects(f);
  f.deliverList([
    { id: 'p1', video: false, at: localTs(2026, 11, 27, 12), name: 'P1.jpg', size: 100 },
    { id: 'v1', video: true, at: localTs(2026, 11, 27, 11), name: 'V1.mp4', size: 100 },
  ]);
  f.tileById('p1').onclick();
  const z = () => parseTransform(f.bigImg.style.transform).z;
  const approx = (a, b, why) => assert.ok(Math.abs(a - b) < 0.01, `${why}: ${a} vs ${b}`);

  // Ctrl/Cmd with + (or =) and - steps the zoom, and 0 goes back to fit.
  const plus = f.doc.dispatch('keydown', { key: '=', ctrlKey: true });
  assert.equal(plus.defaultPrevented, true, 'the handled key does not also zoom the page');
  approx(z(), 1.25, 'Ctrl+= zooms in');
  f.doc.dispatch('keydown', { key: '+', metaKey: true });
  approx(z(), 1.563, 'Cmd++ zooms in again');
  f.doc.dispatch('keydown', { key: '-', metaKey: true });
  approx(z(), 1.25, 'Cmd+- zooms out');
  f.doc.dispatch('keydown', { key: '0', metaKey: true });
  assert.equal(f.bigImg.style.transform, '');
  assert.equal(f.viewerStage.classList.contains('zoomed'), false, 'Cmd+0 returns to fit');
  f.doc.dispatch('keydown', { key: '-', ctrlKey: true });
  assert.equal(f.bigImg.style.transform, '', '- at fit stays at fit');
  f.doc.dispatch('keydown', { key: '=' }); // no modifier
  assert.equal(f.bigImg.style.transform, '', 'a bare = is not a zoom key');

  // A video's still is never zoomed by the keys.
  f.tileById('v1').onclick();
  f.doc.dispatch('keydown', { key: '=', metaKey: true });
  assert.equal(f.bigImg.style.transform, '', 'a video is not zoomed from the keyboard');
  f.tileById('p1').onclick();

  // The right-click menu owns the keyboard while it is open.
  f.viewerStage.dispatch('contextmenu', { target: f.bigImg, clientX: 300, clientY: 200 });
  const menu = () => f.doc.body.children.find((n) => n.classList && n.classList.contains('hub-menu'));
  assert.ok(menu(), 'the right-click menu opened');
  f.doc.dispatch('keydown', { key: '=', ctrlKey: true });
  assert.equal(f.bigImg.style.transform, '', 'no zoom while the menu is open');
  f.win.dispatch('blur');
  assert.equal(menu(), undefined, 'blur closes the menu');

  // A text field keeps its own keys.
  const input = f.doc.createElement('input');
  f.doc.body.append(input);
  input.focus();
  assert.equal(f.doc.activeElement, input);
  f.doc.dispatch('keydown', { key: '=', ctrlKey: true });
  assert.equal(f.bigImg.style.transform, '', 'no zoom while a text field has the keyboard');
  input.remove();
  f.closeBtn.focus();
  f.doc.dispatch('keydown', { key: '=', metaKey: true });
  approx(z(), 1.25, 'the viewer controls do not block the keys');
});

test('Viewer ignores drag at 1x, cancels pan on pointercancel, and clears zoom on load/close/filter/album/device changes', () => {
  const f = mountMedia();
  bindViewerRects(f);
  f.deliverAlbums([{ id: '1', name: 'Camera', n: 2, cover: 'i1' }]);
  f.deliverList([
    { id: 'i1', video: false, at: localTs(2026, 11, 27, 12), name: 'IMG_1.jpg', size: 100 },
    { id: 'i2', video: false, at: localTs(2026, 11, 27, 11), name: 'IMG_2.jpg', size: 100 },
  ]);
  f.tileById('i1').onclick();

  // Dragging at 1x does not pan.
  f.viewerStage.dispatch('pointerdown', { target: f.bigImg, button: 0, pointerId: 1, clientX: 300, clientY: 200 });
  assert.equal(f.viewerStage.classList.contains('panning'), false);
  f.viewerStage.dispatch('pointermove', { target: f.bigImg, pointerId: 1, clientX: 380, clientY: 260 });
  assert.equal(f.bigImg.style.transform, '');

  // Zoom, start pan, then pointercancel releases capture cleanly.
  f.viewerStage.dispatch('dblclick', { target: f.bigImg, clientX: 300, clientY: 200 });
  f.viewerStage.dispatch('pointerdown', { target: f.bigImg, button: 0, pointerId: 2, clientX: 300, clientY: 200 });
  assert.equal(f.viewerStage.classList.contains('panning'), true);
  f.viewerStage.dispatch('pointercancel', { target: f.bigImg, pointerId: 2 });
  assert.equal(f.viewerStage.classList.contains('panning'), false);

  // Preview load (media.view) resets zoom cleanly.
  f.deliverView({ t: 'media.view', id: 'i1', data: 'data:image/jpeg;base64,AAAA' });
  assert.equal(f.bigImg.style.transform, '');

  // Filter, album, and device changes clear zoom.
  f.viewerStage.dispatch('dblclick', { target: f.bigImg, clientX: 300, clientY: 200 });
  assert.equal(f.viewerStage.classList.contains('zoomed'), true);
  f.clickFilter('Photos');
  assert.equal(f.bigImg.style.transform, '');
  f.deliverList([{ id: 'i1', video: false, at: localTs(2026, 11, 27, 12), name: 'IMG_1.jpg', size: 100 }], { kind: 'photos' });
  f.tileById('i1').onclick();
  f.viewerStage.dispatch('dblclick', { target: f.bigImg, clientX: 300, clientY: 200 });
  f.albumList.children[1].onclick();
  assert.equal(f.bigImg.style.transform, '');
  f.deliverList([{ id: 'i1', video: false, at: localTs(2026, 11, 27, 12), name: 'IMG_1.jpg', size: 100 }], { kind: 'photos', album: '1' });
  f.tileById('i1').onclick();
  f.viewerStage.dispatch('dblclick', { target: f.bigImg, clientX: 300, clientY: 200 });
  f.changeDevice();
  assert.equal(f.viewer.hidden, true);
  assert.equal(f.bigImg.style.transform, '');
});

function layoutGrid(f, cols = 2, tileSize = 100, scrollOffsetRef = { y: 0 }) {
  f.grid._rect = () => {
    const rows = Math.max(1, Math.ceil(f.tiles().length / cols));
    const top = 100 - scrollOffsetRef.y;
    return { left: 20, top, right: 20 + cols * tileSize, bottom: top + rows * tileSize, width: cols * tileSize, height: rows * tileSize };
  };
  f.tiles().forEach((t, idx) => {
    t._rect = () => {
      const col = idx % cols;
      const row = Math.floor(idx / cols);
      const left = 20 + col * tileSize;
      const top = 100 - scrollOffsetRef.y + row * tileSize;
      return { left, top, right: left + tileSize, bottom: top + tileSize, width: tileSize, height: tileSize };
    };
  });
}

test('Select mode drag-box draws clipped rectangle, additively intersects across scroll, preserves click, and disarms Remove', () => {
  const f = mountMedia({ canRemove: true });
  const scroll = { y: 0 };
  f.deliverList([
    { id: 'i1', video: false, at: localTs(2026, 11, 27, 12), name: 'IMG_1.jpg', size: 100 },
    { id: 'i2', video: false, at: localTs(2026, 11, 27, 11), name: 'IMG_2.jpg', size: 100 },
    { id: 'i3', video: false, at: localTs(2026, 11, 26, 12), name: 'IMG_3.jpg', size: 100 },
    { id: 'i4', video: false, at: localTs(2026, 11, 26, 11), name: 'IMG_4.jpg', size: 100 },
  ], { more: true, next: '1:4' });
  layoutGrid(f, 2, 100, scroll);

  // Enter Select mode, pick i1 by click, and arm Remove.
  f.selectBtn.onclick();
  f.tileById('i1').onclick();
  f.removeBtn.onclick();
  assert.equal(f.removeBtn.classList.contains('danger'), true);
  const asksBefore = f.asked.length;

  // Start drag on i2 (130, 130), scroll down by 80px mid-drag, drag past grid right edge to (400, 200) -> covers i2 and i4!
  f.grid.dispatch('pointerdown', { button: 0, pointerId: 3, clientX: 130, clientY: 130 });
  f.grid.dispatch('pointermove', { buttons: 1, pointerId: 3, clientX: 150, clientY: 150 });
  assert.equal(f.dragBox().hidden, false, 'drag box visible once past threshold');
  scroll.y = 80;
  f.contentEl.dispatch('scroll');
  f.grid.dispatch('pointermove', { buttons: 1, pointerId: 3, clientX: 400, clientY: 200 });
  // Clipped to grid right edge (20 + 200 = 220 -> width 220 - 130 = 90px).
  assert.equal(f.dragBox().style.left, '110px');
  assert.equal(f.dragBox().style.width, '90px');
  f.grid.dispatch('pointerup', { button: 0, pointerId: 3 });

  assert.equal(f.dragBox().hidden, true);
  assert.deepEqual(f.chosenIds(), ['i1', 'i2', 'i4'], 'additive intersection kept i1 and added i2 + i4 across scroll');
  assert.equal(f.removeBtn.classList.contains('danger'), false, 'armed Remove disarmed on changed selection');
  assert.equal(f.asked.length, asksBefore, 'drag-box never fetches more pages');

  // Post-drag click is suppressed once, then normal click toggle still works.
  const suppressed = f.grid.dispatch('click', {});
  assert.equal(suppressed.defaultPrevented, true);
  f.tileById('i2').onclick();
  assert.deepEqual(f.chosenIds(), ['i1', 'i4']);
});

test('Select mode drag-box handles pointercancel and enforces 300-item cap without silent truncation', () => {
  const f = mountMedia({ canRemove: true });
  const makeItems = (count) => Array.from({ length: count }, (_, idx) => ({
    id: `i${idx + 1}`, video: false, at: localTs(2026, 11, 27, 18) - idx * 1000, name: `IMG_${idx + 1}.jpg`, size: 10,
  }));
  f.deliverList(makeItems(305));
  layoutGrid(f, 5, 20);

  f.selectBtn.onclick();
  f.tileById('i1').onclick();
  f.removeBtn.onclick();
  assert.equal(f.removeBtn.classList.contains('danger'), true);

  // Pointer cancellation hides box and leaves selection & armed Remove untouched.
  f.grid.dispatch('pointerdown', { button: 0, pointerId: 4, clientX: 25, clientY: 105 });
  f.grid.dispatch('pointermove', { buttons: 1, pointerId: 4, clientX: 80, clientY: 120 });
  assert.equal(f.dragBox().hidden, false);
  f.grid.dispatch('pointercancel', { pointerId: 4 });
  assert.equal(f.dragBox().hidden, true);
  assert.deepEqual(f.chosenIds(), ['i1']);
  assert.equal(f.removeBtn.classList.contains('danger'), true, 'cancelled drag keeps armed Remove unchanged');

  // If the button went up outside the grid before capture, re-entry is a hover only.
  f.grid.dispatch('pointerdown', { button: 0, pointerId: 6, clientX: 25, clientY: 105 });
  f.grid.dispatch('pointermove', { buttons: 0, pointerId: 6, clientX: 80, clientY: 120 });
  assert.equal(f.dragBox().hidden, true);
  f.grid.dispatch('pointerup', { button: 2, pointerId: 6 });
  assert.deepEqual(f.chosenIds(), ['i1'], 'hover and right-click cannot finish an abandoned drag');

  // Dragging over all 305 loaded items refuses exceeding 300 with clear feedback.
  f.grid.dispatch('pointerdown', { button: 0, pointerId: 5, clientX: 20, clientY: 100 });
  f.grid.dispatch('pointermove', { buttons: 1, pointerId: 5, clientX: 200, clientY: 2000 });
  assert.equal(f.selectionLimit.textContent, 'Can’t select more than 300 items at once');
  f.grid.dispatch('pointerup', { button: 0, pointerId: 5 });
  assert.deepEqual(f.chosenIds(), ['i1'], 'never silently truncates over-limit drag selection');
  assert.equal(f.selectionLimit.textContent, 'Can’t select more than 300 items at once');
});

test('Photo Move starts from gallery selection and shows Trash only for an all-verified operation', () => {
  const s = mountMedia();
  s.state.hub.photoMoveKey = 'current-key';
  s.pushState();
  const photo = { id: 'i1', name: 'Fixture.jpg', at: Date.now(), w: 100, h: 100, size: 12 };
  s.deliverList([photo], { moveKey: 'current-key' });
  s.selectBtn.onclick();
  s.tileById('i1').onclick({});
  assert.equal(s.startMove.hidden, false);
  s.startMove.onclick();
  const phone = { deviceId: s.state.hub.deviceId, session: s.state.hub.session };
  assert.deepEqual(s.acted[0], { do: 'move', a: 'start', key: 'current-key', phone, ids: ['i1'] });
  s.deliverMove({ op: 'op', state: 'copying', done: 0, total: 1 });
  assert.equal(s.moveTrash.hidden, true);
  assert.equal(s.moveKeep.textContent, 'Stop');
  s.deliverMove({ op: 'op', state: 'verified', done: 1, total: 1, folder: '/fixture/{me}' });
  assert.equal(s.moveTrash.hidden, false);
  assert.ok(s.moveNote.textContent.includes('/fixture/{me}'));
  s.moveTrash.onclick();
  assert.deepEqual(s.acted[1], { do: 'move', a: 'trash', op: 'op', key: 'current-key', phone });
  s.deliverMove({ op: 'op', state: 'armed', done: 1, total: 1, folder: '/fixture' });
  assert.equal(s.moveTrash.textContent, 'Move 1 original to Trash on the phone?');
});

test('Photos tile and step button names: a tile is named by its file, a video keeps its duration or Video, and the steps use the translated Previous and Next', () => {
  const f = mountMedia();
  const day = localTs(2026, 11, 27, 12);
  f.deliverList([
    { id: 'p1', video: false, at: day, name: '/sdcard/DCIM/Camera/IMG_1.jpg', size: 10 },
    { id: 'p2', video: false, at: day, name: 'IMG_2.jpg', size: 10 },
    { id: 'v1', video: true, at: day, name: 'VID_1.mp4', size: 20, dur: 4000 },
    { id: 'v2', video: true, at: day, name: 'VID_2.mp4', size: 20 },
  ]);

  // A tile's name is the file it shows, never its path.
  assert.equal(f.tileById('p1').getAttribute('aria-label'), 'IMG_1.jpg');
  assert.equal(f.tileById('p2').getAttribute('aria-label'), 'IMG_2.jpg');
  // A video keeps what the tile shows: its duration, or the Video fallback with none.
  assert.equal(f.tileById('v1').getAttribute('aria-label'), 'VID_1.mp4, 0:04');
  assert.equal(f.tileById('v2').getAttribute('aria-label'), 'VID_2.mp4, Video');
  const durText = (id) => f.tileById(id).children.find((n) => n.classList && n.classList.contains('hub-dur')).textContent;
  assert.equal(durText('v1'), '0:04', 'the visible duration stays');
  assert.equal(durText('v2'), 'Video', 'the visible Video fallback stays');

  // The step buttons keep their glyphs and are named by the existing translated keys.
  assert.equal(f.prevBtn.textContent, '‹');
  assert.equal(f.nextBtn.textContent, '›');
  assert.equal(f.prevBtn.getAttribute('aria-label'), 'Previous');
  assert.equal(f.nextBtn.getAttribute('aria-label'), 'Next');
  const ru = mountMedia({ locale: 'ru' });
  assert.equal(ru.prevBtn.getAttribute('aria-label'), 'Назад', 'the name is translated, not hardcoded');
  assert.equal(ru.nextBtn.getAttribute('aria-label'), 'Далее');
});

test('Photo Move hides for mixed selections, stale listings and partial verification', () => {
  const s = mountMedia();
  s.state.hub.photoMoveKey = 'current-key';
  s.pushState();
  const item = { name: 'Fixture', at: Date.now(), w: 100, h: 100, size: 12 };
  s.deliverList([{ ...item, id: 'i1' }, { ...item, id: 'v2', video: true }], { moveKey: 'current-key' });
  s.selectBtn.onclick();
  s.tileById('i1').onclick({});
  s.tileById('v2').onclick({});
  assert.equal(s.startMove.hidden, true);
  s.startMove.onclick();
  assert.deepEqual(s.acted, []);
  s.deliverMove({ op: 'op', state: 'partial', done: 1, total: 2 });
  assert.equal(s.moveTrash.hidden, true);
  assert.equal(s.moveRetry.hidden, false);
  s.state.hub.photoMoveKey = 'next-key';
  s.pushState();
  assert.equal(s.moveRetry.hidden, true);
  s.deliverList([{ ...item, id: 'i1' }], { moveKey: 'next-key' });
  s.tileById('i1').onclick({});
  assert.equal(s.startMove.hidden, false);
  assert.equal(s.startMove.disabled, false);
});
