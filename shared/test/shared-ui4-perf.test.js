// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Run: node --test shared/test/shared-ui4-perf.test.js
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const { test } = require('node:test');
const vm = require('node:vm');
const { REPO, STATE, makeContext, pageFor } = require('./mac-window-refresh.js');

function photos() {
  const { context } = makeContext();
  for (const file of ['shared/lang/en.js', 'shared/i18n.js', 'mac/i18n.js', 'shared/protocol.js', 'mac/control.js',
    'shared/ui-kinds.js', 'shared/ui-share-lists.js', 'shared/ui-hub.js', 'shared/ui-media.js']) {
    vm.runInContext(fs.readFileSync(REPO + '/' + file, 'utf8'), context, { filename: file });
  }
  const { UI, document, I18n } = context;
  const phone = { deviceId: 'phone', session: 1 };
  UI.state = { ...STATE, hub: { ...phone, connected: true, media: true, perm: { media: { perm: 'ok' } } } };
  const handlers = new Map();
  const requests = [];
  UI.hubOn = (type, fn) => handlers.set(type, fn);
  UI.hubAsk = (m) => { if (m.t === 'media.thumb') requests.push([...m.ids]); };
  let visible, flush;
  context.IntersectionObserver = class {
    constructor(fn) { this.notify = fn; }
    observe(node) { if (node.classList.contains('hub-tile')) visible = this.notify; }
    unobserve() {}
  };
  context.setTimeout = (fn) => { flush = fn; };
  const tab = UI.tabs.find((d) => d.id === 'media');
  const { body, page } = pageFor(document, I18n, tab);
  document.body.append(page);
  const render = tab.build(body, page);
  render(UI.state);
  const load = (items) => handlers.get('media.list')({ kind: 'all', phone, items });
  const show = (...tiles) => {
    visible(tiles.map((target) => ({ target, isIntersecting: true })));
    flush();
  };
  return { context, body, load, render, show, requests };
}

test('Photos formats a page of days once and refreshes the same dates after reconnecting', () => {
  const { context, body, load, render } = photos();
  vm.runInContext(`
    globalThis.formats = 0;
    Intl.DateTimeFormat = class extends Intl.DateTimeFormat {
      constructor(...args) { super(...args); formats++; }
    };
  `, context);
  const items = Array.from({ length: 12 }, (_, i) => ({ id: String(i), at: +new Date(2026, 5, 15 - i, 12) }));
  const state = context.UI.state;
  for (const locale of ['en', 'de', 'he']) {
    context.I18n.locale = locale;
    context.formats = 0;
    state.hub.connected = true;
    render(state);
    load(items);
    assert.deepEqual(body.querySelectorAll('.hub-day').map((h) => h.textContent),
      items.map(({ at }) => new Date(at).toLocaleDateString(locale, { year: 'numeric', month: 'short', day: 'numeric' })));
    assert.equal(context.formats, 1);
    state.hub.connected = false;
    render(state);
    assert.equal(body.querySelectorAll('.hub-day').length, 0);
  }
});

test('Photos reads the visible set once and prefetches past an already requested last tile', () => {
  const { context, body, load, show, requests } = photos();
  const items = Array.from({ length: 120 }, (_, i) => ({ id: String(i) }));
  load(items);
  const tiles = body.querySelectorAll('.hub-tile');
  show(tiles[70]);
  vm.runInContext(`
    globalThis.scans = 0;
    const iterate = Set.prototype[Symbol.iterator];
    Set.prototype[Symbol.iterator] = function () { if (this.has('70')) scans++; return iterate.call(this); };
  `, context);
  show(tiles[69], tiles[82]);
  assert.deepEqual(requests, [items.slice(70, 83).map((x) => x.id), ['69', ...items.slice(83, 95).map((x) => x.id)]]);
  assert.equal(context.scans, 1);
});

test('Photos clears dayFormat after each pass so a timezone change before Select never poisons dayLabels', () => {
  const { context, body, load } = photos();
  context.I18n.locale = 'en';
  // Simulate a live timezone switch from UTC to America/New_York without relying on host TZ mutation.
  vm.runInContext(`
    globalThis.currentTz = 'UTC';
    const RealDTF = Intl.DateTimeFormat;
    Intl.DateTimeFormat = class extends RealDTF {
      constructor(locale, opts = {}) { super(locale, { ...opts, timeZone: currentTz }); }
    };
    const RealDate = Date;
    globalThis.Date = class extends RealDate {
      getFullYear() { return Number(new RealDTF('en-CA', { timeZone: currentTz, year: 'numeric' }).format(this)); }
      getMonth() { return Number(new RealDTF('en-CA', { timeZone: currentTz, month: '2-digit' }).format(this)) - 1; }
      getDate() { return Number(new RealDTF('en-CA', { timeZone: currentTz, day: '2-digit' }).format(this)); }
    };
  `, context);

  const ts = Date.parse('2026-06-15T01:00:00Z');
  load([{ id: 'p1', at: ts }]);
  assert.deepEqual(body.querySelectorAll('.hub-day').map((h) => [h.dataset.day, h.textContent]),
    [['2026-06-15', 'Jun 15, 2026']]);

  // Switch timezone to America/New_York (UTC-4): same timestamp is now local day 2026-06-14.
  context.currentTz = 'America/New_York';
  // Enter Select mode so loadedDays() formats the new local day key outside appendItems().
  const selectBtn = body.querySelectorAll('button').find((b) => b.textContent === 'Select');
  assert.ok(selectBtn, 'Select button present');
  selectBtn.click();
  const options = body.querySelectorAll('option').map((o) => [o.value, o.textContent]);
  assert.ok(options.some(([v, text]) => v === '2026-06-14' && text.includes('Jun 14, 2026')),
    `expected 2026-06-14 to format as Jun 14, 2026, got ${JSON.stringify(options)}`);

  // Loading another photo on 2026-06-14 must also render Jun 14, 2026 (dayLabels not poisoned).
  load([{ id: 'p2', at: Date.parse('2026-06-14T16:00:00Z') }]);
  assert.deepEqual(body.querySelectorAll('.hub-day').map((h) => [h.dataset.day, h.textContent]),
    [['2026-06-15', 'Jun 15, 2026'], ['2026-06-14', 'Jun 14, 2026']]);
});
