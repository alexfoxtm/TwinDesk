// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/ui-deck.js's 3 s dashboard refresh: an unchanged widget state draws nothing, a changed
// one draws and gives the exact tile that had the keyboard its focus back (never the selected
// tile, never a tile when something else had it), and a field being typed in still pauses it.
// The synthetic DOM and stand-in UI kit follow shared/test/ui-deck-field.js.
// Run with: node shared/test/ui-deck-refresh.js
// DECK_SRC points it at another ui-deck.js (a receipt against an older one: the checkout one otherwise).
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const M = require('../deck-model.js');
const C = require('../deck-catalog.js');

const filename = process.env.DECK_SRC ? path.resolve(process.env.DECK_SRC) : require.resolve('../ui-deck.js');
const source = fs.readFileSync(filename, 'utf8');

// A synthetic DOM: the handful of node methods ui-deck.js and its fake UI kit use, plus the
// focus it can lose when a redraw detaches its node (as a browser does, to the body).
function makeNode(tag, props = {}, children = [], doc = () => null) {
  const style = { setProperty() {}, removeProperty() {} };
  const n = {
    tag, className: '', textContent: '', value: '', hidden: false, disabled: false,
    attrs: {}, children: [], dataset: {}, style, parent: null,
    append(...items) {
      for (const x of items.filter((v) => v != null && v !== false)) { this.children.push(x); if (x && typeof x === 'object') x.parent = this; }
    },
    prepend(...items) { items.reverse(); for (const x of items.filter((v) => v != null && v !== false)) { this.children.unshift(x); if (x && typeof x === 'object') x.parent = this; } },
    replaceChildren(...items) {
      const d = doc();
      if (d && d.activeElement && d.body && this.children.some((c) => c && c.contains && c.contains(d.activeElement))) d.activeElement = d.body;
      if (n.onReplace) n.onReplace();
      this.children = items.filter((v) => v != null && v !== false);
      for (const x of this.children) if (x && typeof x === 'object') x.parent = this;
    },
    setAttribute(k, v) { this.attrs[k] = String(v); },
    getAttribute(k) { return Object.hasOwn(this.attrs, k) ? this.attrs[k] : null; },
    removeAttribute(k) { delete this.attrs[k]; },
    addEventListener() {}, removeEventListener() {},
    focus() { const d = doc(); if (d) d.activeElement = n; },
    remove() {
      const d = doc();
      if (d && d.activeElement && n.contains && n.contains(d.activeElement)) d.activeElement = d.body;
      if (n.parent) n.parent.children = n.parent.children.filter((x) => x !== n);
    },
    contains(x) {
      if (x == null) return false;
      if (x === this) return true;
      return this.children.some((c) => c && c.contains && c.contains(x));
    },
    matches(sel) { return matches(n, sel); },
    querySelector(sel) { return n.querySelectorAll(sel)[0] || null; },
    querySelectorAll(sel) {
      const out = [];
      const walk = (x) => { for (const c of x.children || []) { if (c && c.matches && c.matches(sel)) out.push(c); if (c && c.children) walk(c); } };
      walk(n);
      return out;
    },
    getClientRects() { return [{}]; },
    getBoundingClientRect() { return { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 }; },
    get firstChild() { return this.children[0]; },
    classList: {
      add(c) { if (!hasClass(n, c)) n.className = `${n.className} ${c}`.trim(); },
      remove(c) { n.className = n.className.split(/\s+/).filter((x) => x && x !== c).join(' '); },
      contains(c) { return hasClass(n, c); },
      toggle(c, on) { if (on === undefined ? !this.contains(c) : on) this.add(c); else this.remove(c); },
    },
  };
  Object.assign(n, props);
  if (props.attrs) n.attrs = { ...props.attrs };
  n.children = [...children].filter((x) => x != null && x !== false);
  for (const c of n.children) if (c && typeof c === 'object') c.parent = n;
  return n;
}

const hasClass = (n, c) => String(n.className).split(/\s+/).includes(c);
// Tag names and class chains (enough for the selectors ui-deck.js uses on a drawn Deck).
const matches = (n, sel) => String(sel).split(',').some((part) => {
  part = part.trim();
  if (!part) return false;
  const tag = (part.match(/^[a-z][a-z0-9-]*/i) || [])[0];
  if (tag && String(n.tag).toLowerCase() !== tag.toLowerCase()) return false;
  return [...part.matchAll(/\.([\w-]+)/g)].map((m) => m[1]).every((c) => hasClass(n, c));
});
const flat = (n) => [n, ...(n.children || []).filter((c) => c && c.children).flatMap(flat)];

// The app's own I18n is a global; the text is already the English source.
const I18n = { t: (text, vars) => String(text).replace(/\{(\w+)\}/g, (m, k) => (vars && k in vars ? String(vars[k]) : m)) };

function mount() {
  const tabs = [];
  const stats = { created: 0, replaced: 0 };
  let document = null;
  const doc = () => document;
  const node = (tag, props, children) => { stats.created++; const n = makeNode(tag, props, children, doc); n.onReplace = () => { stats.replaced++; }; return n; };
  const el = (tag, props = {}, children = []) => {
    const p = { ...props };
    if (p.class) { p.className = p.class; delete p.class; }
    if (p.text != null) { p.textContent = p.text; delete p.text; }
    return node(tag, p, children);
  };

  // A clock the test drives: the real 3 s interval and the 300 ms save timer are callbacks here.
  let now = 0;
  let timerId = 0;
  const timers = [];
  const intervals = [];
  const setTimeoutFake = (fn, ms = 0) => { const id = ++timerId; timers.push({ id, fn, at: now + ms }); return id; };
  const clearTimeoutFake = (id) => { const i = timers.findIndex((x) => x.id === id); if (i >= 0) timers.splice(i, 1); };
  const advance = (ms) => {
    now += ms;
    let t;
    while ((t = timers.find((x) => x.at <= now))) { timers.splice(timers.indexOf(t), 1); t.fn(); }
  };

  const saves = [];
  let dev = { mix: [{ name: 'Music', level: 0.4, muted: false }], volume: 0.4, displays: [], bt: { radio: true, devices: [] }, agents: { sessions: [], usage: [] }, builds: [] };
  const UI = {
    el,
    api: {
      deckSave(l) { saves.push(JSON.parse(JSON.stringify(l))); },
      deckState: async () => JSON.parse(JSON.stringify(dev)),
      deckPick: async () => null, deckRun: async () => ({ ok: true }),
      deckApps: async () => [], deckGitHub: async () => ({ hasToken: false }),
      deckObs: async () => null, deckSetObs: async () => ({}),
    },
    tab: (def) => tabs.push(def),
    button: (label) => el('button', { text: label }),
    card: (title, children = []) => el('div', { class: 'card' }, children),
    row: (label, hint, controls = []) => el('div', { class: 'row' }, controls),
    segmented: () => ({ el: el('div', { class: 'seg' }), set() {} }),
    select: () => { const n = node('select'); return { el: n, options() {}, set(v) { n.value = String(v); } }; },
    slider: () => ({ el: el('div', { class: 'slider' }), set() {} }),
    switch: () => ({ el: el('input', { type: 'checkbox' }), set() {}, disable() {} }),
  };
  document = {
    head: node('head'), body: node('body'), activeElement: null, hidden: false,
    createElement: (tag) => node(tag),
    addEventListener() {}, removeEventListener() {},
  };
  document.activeElement = document.body;
  const window = {
    DeckModel: M, DeckCatalog: C, DeckIcons: { svg: () => node('svg') },
    I18n, innerWidth: 1400,
    addEventListener() {}, removeEventListener() {}, confirm: () => true,
  };
  const context = {
    UI, window, document, I18n, navigator: { platform: 'MacIntel' },
    setTimeout: setTimeoutFake, clearTimeout: clearTimeoutFake, setInterval: (fn) => intervals.push(fn), clearInterval() {},
  };
  vm.runInNewContext(source, context, { filename });
  assert.equal(tabs.length, 1, 'the Deck page is registered once');
  const body = node('main');
  const render = tabs[0].build(body);
  const settle = async () => { await Promise.resolve(); await new Promise((r) => setImmediate(r)); };
  const tick = () => { for (const fn of intervals) fn(); };
  const tile = (label) => flat(body).find((n) => hasClass(n, 'deck-tile') && n.getAttribute('aria-label') === label);
  return { body, render, document, stats, saves, settle, tick, advance, tile, dev: () => dev, el };
}

const layout = () => M.normalize({ orient: 'landscape', spaces: [{ id: 's', kind: 'tiles', pages: [{ id: 'p', cols: 4, rows: 4, tiles: [
  { id: 'mix', x: 0, y: 0, w: 2, h: 2, label: 'Mixer', action: { k: 'widget', what: 'mixer' } },
  { id: 'other', x: 2, y: 0, label: 'Volume', action: { k: 'volume', what: 'up' } },
] }] }] });
const state = (l) => ({ deck: { layout: l, can: [], caps: {}, platform: 'mac', surface: ['Pixel'] } });
const barWidth = (n) => { const bar = flat(n).find((x) => hasClass(x, 'deck-tile-bar')); return bar && bar.firstChild && bar.firstChild.style.width; };
const sizeRadio = (h, w, ht) => flat(h.body).find((n) => hasClass(n, 'deck-size') && flat(n).some((x) => x.textContent === `${w}×${ht}`));

(async () => {
  // Unchanged state: the 3 s tick creates nothing and leaves the focused tile alone.
  {
    const h = mount();
    h.render(state(layout()));
    await h.settle();
    const other = h.tile('Volume');
    other.focus();
    h.stats.created = 0; h.stats.replaced = 0;
    h.tick();
    await h.settle();
    assert.deepEqual(h.stats, { created: 0, replaced: 0 }, 'an unchanged refresh draws nothing');
    assert.equal(h.document.activeElement, other, 'and the focused tile is untouched');
  }

  // Changed state: it draws, the widget shows the new value, and the exact focused tile (not the
  // selected one) gets the focus back on its new node.
  {
    const h = mount();
    h.render(state(layout()));
    await h.settle();
    h.tile('Mixer').onclick();
    h.advance(0);
    assert.equal(h.document.activeElement, h.tile('Mixer'), 'the selected tile has the focus');
    const other = h.tile('Volume');
    other.focus();
    h.dev().mix[0].level = 0.6;
    h.stats.created = 0; h.stats.replaced = 0;
    h.tick();
    await h.settle();
    assert.ok(h.stats.created > 0, 'a changed refresh draws');
    assert.ok(h.stats.replaced > 0, 'and rebuilds the page');
    const again = h.tile('Volume');
    assert.notEqual(again, other, 'the tile was rebuilt');
    assert.equal(h.document.activeElement, again, 'focus follows the same tile, not the selected one');
    assert.ok(hasClass(h.tile('Mixer'), 'selected'), 'the selected tile stays selected');
    assert.notEqual(h.document.activeElement, h.tile('Mixer'), 'and is not given the focus');
    assert.equal(barWidth(h.tile('Mixer')), '60%', 'the widget shows the new level');
  }

  // Nothing was a tile: no tile takes the focus.
  {
    const h = mount();
    h.render(state(layout()));
    await h.settle();
    h.document.activeElement = h.document.body;
    h.dev().mix[0].level = 0.2;
    h.tick();
    await h.settle();
    assert.equal(h.document.activeElement, h.document.body, 'a redraw steals no focus');
  }

  // A field with the keyboard pauses the draw (the existing guard) and its save still lands.
  {
    const h = mount();
    const l = layout();
    h.render(state(l));
    await h.settle();
    const name = flat(h.body).find((n) => n.tag === 'input' && n.getAttribute('aria-label') === 'Name');
    assert.ok(name, 'the page Name field is drawn');
    name.focus();
    h.dev().mix[0].level = 0.9;
    h.stats.created = 0; h.stats.replaced = 0;
    h.tick();
    await h.settle();
    assert.deepEqual(h.stats, { created: 0, replaced: 0 }, 'no draw while typing');
    assert.equal(h.document.activeElement, name, 'and the field keeps the focus');

    name.value = 'Renamed';
    name.oninput();
    const stale = JSON.parse(JSON.stringify(l));
    stale.spaces[0].pages[0].tiles[1].label = 'Renamed on the phone';
    h.render(state(stale));
    const after = flat(h.body).find((n) => n.tag === 'input' && n.getAttribute('aria-label') === 'Name');
    assert.equal(after.value, 'Renamed', 'a device echo does not replace the edit while its save is pending');
    assert.equal(h.saves.length, 0, 'the save is still the 300 ms one');
    h.advance(300);
    assert.equal(h.saves.length, 1, 'the save lands once');
    assert.equal(h.saves[0].spaces[0].pages[0].name, 'Renamed');
  }

  // A fetch that lands while a field has the keyboard is still counted once an edit draws it:
  // the compare follows what the page shows, so the older value is drawn after the blur instead
  // of being skipped as unchanged.
  {
    const h = mount();
    h.render(state(layout()));
    await h.settle();
    assert.equal(barWidth(h.tile('Mixer')), '40%', 'the first fetch is shown');
    const name = flat(h.body).find((n) => n.tag === 'input' && n.getAttribute('aria-label') === 'Name');
    name.focus();
    h.dev().mix[0].level = 0.9;
    h.tick();
    await h.settle();
    assert.equal(barWidth(h.tile('Mixer')), '40%', 'the fetch while typing draws nothing');
    name.value = 'Renamed';
    name.oninput();
    assert.equal(barWidth(h.tile('Mixer')), '90%', 'the edit draws the newer fetch');
    h.document.activeElement = h.document.body; // the field loses the keyboard
    h.dev().mix[0].level = 0.4;
    h.tick();
    await h.settle();
    assert.equal(barWidth(h.tile('Mixer')), '40%', 'after the blur the older fetch is drawn, not skipped as unchanged');
  }

  // The Mac's Agents, Usage and Build widgets, shaped as shared/deck-agents.js returns them:
  // it recounts a session's ago, a quota's left and a build's ago on every poll. Only what the
  // page draws may redraw it: a session's age is not drawn at all, and a time is drawn as
  // dur()'s minute bucket, so a poll inside the same bucket changes nothing on the page.
  {
    const h = mount();
    const macLayout = () => M.normalize({ orient: 'landscape', spaces: [{ id: 's', kind: 'tiles', pages: [{ id: 'p', cols: 4, rows: 4, tiles: [
      { id: 'agents', x: 0, y: 0, w: 2, h: 2, label: 'Agents', action: { k: 'widget', what: 'agents' } },
      { id: 'quota', x: 2, y: 0, w: 2, h: 2, label: 'Usage', action: { k: 'widget', what: 'quota' } },
      { id: 'build', x: 0, y: 2, w: 2, h: 2, label: 'Build', action: { k: 'widget', what: 'build', repo: 'alexfoxtm/TwinDesk', branch: 'main' } },
    ] }] }] });
    h.dev().agents = {
      sessions: [
        { tool: 'claude', project: 'TwinDesk', branch: 'main', title: 'Fix the Deck digest', state: 'working', ago: 42000 },
        { tool: 'codex', project: 'Other', branch: '', title: '', state: 'waiting', ago: 300000 },
      ],
      usage: [
        { tool: 'claude', label: '5-hour', used: 0.31, left: 720000, limited: false },
        { tool: 'codex', label: 'Weekly', used: 0.5, left: 3600000, limited: false },
      ],
    };
    h.dev().builds = [{ repo: 'alexfoxtm/TwinDesk', branch: 'main', name: 'CI', title: 'Build the app', status: 'completed', conclusion: 'success', ago: 130000, url: 'https://github.com/alexfoxtm/TwinDesk/actions/runs/1', runs: ['success'] }];
    h.render(state(macLayout()));
    await h.settle();

    // The next poll, 3 s later: every age and time left is recounted, all in the same bucket.
    h.dev().agents.sessions.forEach((x) => { x.ago += 3000; });
    h.dev().agents.usage.forEach((x) => { x.left -= 3000; });
    h.dev().builds[0].ago += 3000;
    h.stats.created = 0; h.stats.replaced = 0;
    h.tick();
    await h.settle();
    assert.deepEqual(h.stats, { created: 0, replaced: 0 }, 'an age or time left inside the drawn minute draws nothing');

    // The usage text is a different one: it must draw, and show it.
    h.dev().agents.usage[0].left = 687000; // 11.45 min, drawn as 11 min; was 12
    h.tick();
    await h.settle();
    assert.ok(h.stats.created > 0, 'the usage minute changing draws');
    assert.ok(flat(h.body).some((n) => n.textContent === 'Resets in 11 min'), 'and the widget shows the new minute');

    h.stats.created = 0; h.stats.replaced = 0;
    h.dev().builds[0].ago = 163000; // 2.7 min, drawn as 3 min; was 2
    h.tick();
    await h.settle();
    assert.ok(h.stats.created > 0, 'the build minute changing draws');

    h.stats.created = 0; h.stats.replaced = 0;
    h.dev().agents.sessions[0].state = 'idle'; // what deck-agents.js does after 10 quiet minutes
    h.tick();
    await h.settle();
    assert.ok(h.stats.created > 0, 'a session state changing draws');

    h.stats.created = 0; h.stats.replaced = 0;
    h.dev().agents.sessions[1].ago += 3600e3;
    h.tick();
    await h.settle();
    assert.deepEqual(h.stats, { created: 0, replaced: 0 }, 'a session age alone, which is not drawn, draws nothing');

    h.stats.created = 0; h.stats.replaced = 0;
    h.dev().agents.usage[0].used = 0.44;
    h.tick();
    await h.settle();
    assert.ok(h.stats.created > 0, 'the usage bar changing draws');

    // A partial draw (the side left alone to keep a field's focus) leaves the digest unknown,
    // so the next refresh draws even when the state is the same.
    const name = flat(h.body).find((n) => n.tag === 'input' && n.getAttribute('aria-label') === 'Name');
    name.focus();
    name.value = 'Renamed';
    name.oninput();
    h.document.activeElement = h.document.body;
    h.stats.created = 0; h.stats.replaced = 0;
    h.tick();
    await h.settle();
    assert.ok(h.stats.created > 0, 'a partial draw makes the next refresh draw');
  }

  // perf (cpu, ram, temp) changes on every fetch and nothing on this page draws it: it alone
  // never rebuilds the page, while a change the page does show still does.
  {
    const h = mount();
    h.dev().perf = { cpu: 0.1, ram: 0.2, temp: 40 };
    h.render(state(layout()));
    await h.settle();
    h.stats.created = 0; h.stats.replaced = 0;
    h.dev().perf = { cpu: 0.8, ram: 0.5, temp: 61 };
    h.tick();
    await h.settle();
    assert.deepEqual(h.stats, { created: 0, replaced: 0 }, 'a perf-only change draws nothing');
    h.dev().mix[0].level = 0.7;
    h.tick();
    await h.settle();
    assert.ok(h.stats.created > 0, 'a change the page shows still draws');
    assert.equal(barWidth(h.tile('Mixer')), '70%', 'and the widget shows it');
  }

  // A changed widget poll redraws the side too: the exact size radio that had the keyboard keeps
  // it (the checked one, or another enabled one), and giving it back saves nothing.
  {
    const h = mount();
    h.render(state(layout()));
    await h.settle();
    h.tile('Mixer').onclick();
    h.advance(0);
    const checked = sizeRadio(h, 2, 2);
    assert.ok(checked, 'the checked size radio is drawn');
    assert.equal(checked.getAttribute('aria-checked'), 'true');
    checked.focus();
    h.dev().mix[0].level = 0.6;
    const saves = h.saves.length;
    h.stats.created = 0; h.stats.replaced = 0;
    h.tick();
    await h.settle();
    assert.ok(h.stats.created > 0, 'a changed poll draws');
    const again = sizeRadio(h, 2, 2);
    assert.ok(again !== checked, 'the radio was rebuilt');
    assert.ok(h.document.activeElement === again, 'the exact checked size keeps the focus');
    assert.equal(h.saves.length, saves, 'restoring the focus saves nothing');
  }

  // A size that is enabled but not checked is preserved exactly: the redraw does not move the
  // keyboard to the checked size.
  {
    const h = mount();
    h.render(state(layout()));
    await h.settle();
    h.tile('Mixer').onclick();
    h.advance(0);
    const small = sizeRadio(h, 1, 1);
    assert.ok(small && !small.disabled, 'an enabled, unchecked size is drawn');
    small.focus();
    h.dev().mix[0].level = 0.7;
    h.tick();
    await h.settle();
    assert.ok(h.document.activeElement === sizeRadio(h, 1, 1), 'the exact enabled size keeps the focus');
    assert.ok(h.document.activeElement !== sizeRadio(h, 2, 2), 'the checked size does not take it');
  }

  console.log('ui-deck-refresh: ok');
})().catch((e) => { console.error(e); process.exit(1); });
