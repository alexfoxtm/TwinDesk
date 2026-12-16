// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Run with node mac/test/clipboard-page-feed.js
// The Clipboard page paints its feed from the data, not the 15 s clock, and keeps no
// second, detached Recent list rebuilding behind it (see the clip-history audit, F1).
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.join(__dirname, '../..');

// A fake clock: only the pages' Date.now() reads it.
let now = 0;
const FakeDate = { now: () => now };

function makeDom() {
  const created = [];
  const node = (tag, opts = {}, children = []) => {
    const n = {
      tag, children: [...children], dataset: {}, rebuilds: 0,
      class: opts.class || '', textContent: opts.text || '', hidden: false, disabled: false,
      style: { setProperty() {}, removeProperty() {} },
      classList: { contains: () => false, add() {}, toggle() {}, remove() {} },
      append(...items) { this.children.push(...items); },
      prepend(...items) { this.children.unshift(...items); },
      replaceChildren(...items) { this.rebuilds++; this.children = items; },
      querySelector() { return node('div'); },
      setAttribute(k, v) { (this.attrs ||= {})[k] = v; },
      set(v) { this.value = v; },
      disable(v) { this.disabled = v; },
      setHint(v) { this.hint.textContent = v; },
      options() {},
    };
    n.hint = { textContent: '' };
    created.push(n);
    return n;
  };
  const body = node('body');
  const attached = (n) => n === body || (n && Array.isArray(n.children) && n.children.some(attached));
  return { created, node, body, attached };
}

const { created, node, body, attached } = makeDom();
const historyLists = () => created.filter((n) => n.tag === 'div' && String(n.class).split(/\s+/).includes('history'));

// The feed's paint, as shared/ui-feed.js does it: a data key, never a clock.
const feed = { calls: 0, paints: 0, rows: 0, key: '' };

let tab;
const UI = {
  tab(v) { tab = v; },
  el: node,
  api: new Proxy({}, { get: (obj, key) => obj[key] || (() => {}) }),
  row(label, hint, controls = [], opts) {
    const n = node('row', { literal: opts && opts.literal, literalHint: opts && opts.literalHint }, controls);
    n.label = node('label', { text: label });
    n.hint = node('hint', { text: hint });
    return n;
  },
  note(kind, text, opts) { const n = node('note', { kind, text, literal: opts && opts.literal }); n.set = (v) => { n.textContent = v; }; return n; },
  button(text, click) { return node('button', { text, onclick: click }); },
  switch() { return node('switch'); },
  select() { return node('select'); },
  segmented(options) { const n = node('segment', { options }); n.el = n; return n; },
  card(title, children) { return node('card', { title }, children); },
  historyCard() { return { el: node('div'), update() {} }; },
  icon: () => node('icon'),
  fill: (s) => s,
  ago: () => 'now',
  bytes: (v) => String(v),
  feedPage(target, o) {
    target.append(...(o.settings || []));
    return {
      render(s) {
        feed.calls++;
        const items = (s.clipboard && s.clipboard.history) || [];
        const key = JSON.stringify(items.map((x) => [x.historyId, x.at, x.dir, x.text]));
        if (key === feed.key) return;
        feed.key = key;
        feed.paints++;
        feed.rows = items.length;
      },
    };
  },
};
const I18n = { t: (s) => s };
const context = { UI, I18n, window: {}, Date: FakeDate };
vm.runInNewContext(fs.readFileSync(path.join(root, 'mac/ui-clipboard.js'), 'utf8'), context, { filename: 'mac/ui-clipboard.js' });
const render = tab.build(body, node('page'));

const state = {
  client: { name: 'Phone' },
  history: { save: false },
  clipboard: {
    enabled: true, send: true, receive: true, mode: 'switch', maxKB: 64, skipApps: [], historySize: 100,
    history: Array.from({ length: 100 }, (_, i) => ({ historyId: 100 + i, at: 1000 + i, dir: i % 2 ? 'in' : 'out', text: `clip ${i}`, size: 3 })),
  },
};

render(state);
assert.strictEqual(feed.rows, 100, 'the feed shows the Recent rows');
assert.strictEqual(feed.paints, 1, 'the feed paints once');
const detached = historyLists().filter((n) => !attached(n));
const rebuilds = () => detached.reduce((sum, n) => sum + n.rebuilds, 0);
const before = rebuilds();

// One 15 s tick: a relative time ages, the feed's data does not change.
now += 15000;
render(state);
assert.strictEqual(rebuilds() - before, 0, 'a 15 s tick rebuilds no detached Recent list');
assert.strictEqual(detached.length, 0, 'the Clipboard page creates no detached Recent list');
assert.strictEqual(feed.calls, 2, 'the feed still renders on the tick');
assert.strictEqual(feed.paints, 1, 'the feed repaints only when its data changes');
assert.strictEqual(feed.rows, 100, 'the feed still shows its rows');

// A new clip is data: the feed repaints.
state.clipboard.history.unshift({ historyId: 999, at: 5000, dir: 'in', text: 'new', size: 3 });
render(state);
assert.strictEqual(feed.paints, 2, 'a new clip repaints the feed');
assert.strictEqual(feed.rows, 101);

console.log('clipboard-page-feed: the feed repaints on data, and no detached Recent list rebuilds on the 15 s tick');
