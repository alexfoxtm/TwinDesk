// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Activity timeline: normalize clipboard, notifications, files and calls already in state.
// Run with: node shared/test/timeline.js
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const TL = require('../timeline.js');
const { withMeshPhoneActions } = require('../notifacts.js');
const Modules = require('../modules.js');
const Side = require('../sidebar-model.js');
const Search = require('../search-index.js');

const root = path.join(__dirname, '../..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');

assert.deepStrictEqual(TL.KINDS, ['clip', 'notif', 'file', 'call']);
assert.strictEqual(TL.atOf(undefined), 0);
assert.strictEqual(TL.atOf(null), 0);
assert.strictEqual(TL.atOf(-5), 0);
assert.strictEqual(TL.atOf(0), 0);
assert.strictEqual(TL.atOf(NaN), 0);
assert.strictEqual(TL.atOf('nope'), 0);
assert.strictEqual(TL.atOf(' 1500 '), 1500);
assert.strictEqual(TL.atOf(42.5), 42.5);
assert.strictEqual(TL.str(null), '');
assert.strictEqual(TL.str({ a: 1 }), '');
assert.strictEqual(TL.str(false), 'false');
assert.strictEqual(TL.str(3), '3');
assert.strictEqual(TL.str('abcdef', 3), 'abc');
assert.strictEqual(TL.baseName('C:\\Users\\a\\Report.PDF'), 'Report.PDF');
assert.strictEqual(TL.baseName('/tmp/dir/notes.txt'), 'notes.txt');
assert.strictEqual(TL.baseName(''), '');

const xss = '<script>alert(1)</script>';
const raw = 'literal {name} &lt;b&gt;';
const long = ('line\n'.repeat(4000)) + 'TAIL';
const state = {
  clipboard: { history: [
    null, 1, 'nope',
    { dir: 'in', at: 3000, text: xss + ' hello', from: 'Pixel' },
    { dir: 'out', at: 1000, text: '   ' },
    { at: -8, text: 'old' },
    { at: 2500, text: '', image: { w: 10, h: 20, shot: true, copy: false } },
    { at: 2400, text: 'cap', image: { w: '4', h: 'no', copy: true } },
    { at: 2200, text: 'see', file: { name: 'shot.png', path: '/tmp/shot.png' } },
    { at: 2100, path: '/tmp/only.txt' },
    { at: 4000, text: long },
    { at: '1500', text: raw },
  ] },
  notifs: {
    history: [
      { id: 'nx', at: 100, appName: 'Mail', title: 'Hi', subtitle: 'Re', body: 'Body ' + xss },
      { id: 'n1', at: 5000, appName: 'Mail', title: 'Hi newer', body: 'updated' },
      { at: 800, title: 12, body: { no: true }, app: 7 },
    ],
    active: [{ id: 'n1', at: 100, title: 'stale' }],
  },
  files: {
    recent: [
      { name: 'Report.PDF', size: 3, path: '/Users/a/Report.PDF', at: 3500, ok: true },
      { name: '', path: '/tmp/noname.bin', at: 600, ok: false, error: 'disk full' },
    ],
    sent: [
      { name: 'up.txt', size: 1, path: '/secret/up.txt', at: 3400, ok: true, where: 'Phone/Downloads' },
      { name: 'bad.txt', at: 900, ok: false, error: 'refused' },
    ],
    outbox: [{ id: 'ob1', state: 'paused', name: '', files: 2, peerName: 'MacBook', at: 3300 }],
  },
  drop: { recent: [{ name: 'Report.PDF', path: '/Users/a/Report.PDF', at: 3500, ok: true }] },
  outbox: [{ id: 'ob1', state: 'paused', name: '', files: 2, peerName: 'MacBook', at: 100 }],
  hub: {
    calls: true,
    call: { state: 'offhook', number: '+15551212', name: 'Ada', dir: 'out', since: 4500 },
    ended: { state: 'ringing', number: '+15550000', name: 'Bea', dir: 'in', missed: true, at: 500 },
    callLog: [
      { number: '123', name: 'Cy', type: 'missed', at: 700, dur: 0 },
      { number: 404, type: 'out', at: 650 },
    ],
  },
  calls: [{ id: 'c9', number: '999', name: 'Dee', type: 'voicemail', at: 640 }],
};

const boom = {};
Object.defineProperty(boom, 'text', { get() { throw new Error('boom'); } });
assert.doesNotThrow(() => TL.build({
  clipboard: { history: [boom] }, notifs: null, files: 'nope', drop: 4,
  hub: { calls: true, call: 'nope', ended: [], callLog: 'x' }, calls: { no: true },
}));

const items = TL.build(state);
const byKind = (k) => items.filter((it) => it.kind === k);

const clipXss = items.find((it) => it.copyText && it.copyText.includes(xss) && it.kind === 'clip');
assert.ok(clipXss, 'clipboard text kept');
assert.strictEqual(clipXss.copyText, xss + ' hello');
assert.ok(!clipXss.copyText.includes('&lt;'), 'no HTML escaping');
assert.strictEqual(clipXss.title, xss + ' hello');
assert.strictEqual(clipXss.peer, 'Pixel');
assert.strictEqual(clipXss.at, 3000);

const blank = items.find((it) => it.meta && it.meta.blank);
assert.ok(blank, 'whitespace clip kept');
assert.strictEqual(blank.title, '');
assert.strictEqual(blank.copyText, '   ');

const old = items.find((it) => it.copyText === 'old');
assert.strictEqual(old.at, 0, 'negative time sorts as oldest');

const shot = items.find((it) => it.meta && it.meta.shot);
assert.strictEqual(shot.kind, 'clip');
assert.strictEqual(shot.meta.image, true);
assert.strictEqual(shot.meta.copy, false);
assert.strictEqual(shot.meta.w, 10);
assert.strictEqual(shot.path, '');

const pic = items.find((it) => it.meta && it.meta.image && !it.meta.shot);
assert.strictEqual(pic.meta.copy, true);
assert.strictEqual(pic.meta.w, 4);
assert.strictEqual(pic.meta.h, 0);

const clipFile = items.find((it) => it.kind === 'clip' && it.meta && it.meta.file && it.title === 'shot.png');
assert.ok(clipFile);
assert.strictEqual(clipFile.path, '/tmp/shot.png');
const clipPath = items.find((it) => it.path === '/tmp/only.txt');
assert.strictEqual(clipPath.kind, 'clip');

const big = items.find((it) => it.kind === 'clip' && it.copyText && it.copyText.length === TL.COPY);
assert.ok(big);
assert.ok(big.title.length <= TL.PREVIEW && big.title.startsWith('line'));
assert.ok(!big.title.includes('\n'));
assert.ok(big.copyText.includes('\n'), 'copy keeps whitespace');

const braces = items.find((it) => it.copyText === raw);
assert.strictEqual(braces.title, raw);
assert.strictEqual(braces.at, 1500);

const note = items.find((it) => it.id === 'notif:n1');
assert.ok(note);
assert.strictEqual(note.at, 5000, 'same id keeps the newer one');
assert.strictEqual(note.title, 'Hi newer');
assert.strictEqual(items.filter((it) => it.id === 'notif:n1').length, 1);
const noteBody = items.find((it) => it.kind === 'notif' && it.body && it.body.includes(xss));
assert.strictEqual(noteBody.body, 'Body ' + xss);
assert.strictEqual(noteBody.peer, 'Mail');
assert.ok(noteBody.copyText.includes('Hi') && noteBody.copyText.includes(xss));

const got = items.find((it) => it.path === '/Users/a/Report.PDF');
assert.ok(got);
assert.strictEqual(got.kind, 'file');
assert.strictEqual(items.filter((it) => it.path === '/Users/a/Report.PDF').length, 1, 'files.recent and drop.recent collapse');
const noname = items.find((it) => it.path === '/tmp/noname.bin');
assert.strictEqual(noname.title, 'noname.bin');
assert.strictEqual(noname.meta.ok, false);
assert.strictEqual(noname.body, 'disk full');

const sent = items.find((it) => it.title === 'up.txt');
assert.strictEqual(sent.path, '', 'a sent file has no local path to reveal');
assert.strictEqual(sent.subtitle, 'Phone/Downloads');
assert.strictEqual(sent.meta.dir, 'out');
const failed = items.find((it) => it.title === 'bad.txt');
assert.strictEqual(failed.meta.ok, false);
assert.strictEqual(failed.body, 'refused');

const wait = items.filter((it) => it.id === 'file:wait:ob1');
assert.strictEqual(wait.length, 1, 'the same outbox id collapses');
assert.strictEqual(wait[0].at, 3300);
assert.strictEqual(wait[0].meta.waiting, true);
assert.strictEqual(wait[0].meta.files, 2);
assert.strictEqual(wait[0].meta.state, 'paused');
assert.strictEqual(wait[0].peer, 'MacBook');

assert.ok(!items.some((it) => it.kind === 'call' && it.title === 'true'), 'hub.calls true is a setting, not a call');
const live = items.find((it) => it.meta && it.meta.live);
assert.strictEqual(live.kind, 'call');
assert.strictEqual(live.title, 'Ada');
assert.strictEqual(live.body, '+15551212');
assert.strictEqual(live.at, 4500);
assert.strictEqual(live.meta.dir, 'out');
const missed = items.find((it) => it.title === 'Bea');
assert.strictEqual(missed.meta.missed, true);
const cy = items.find((it) => it.title === 'Cy');
assert.strictEqual(cy.meta.type, 'missed');
const num = items.find((it) => it.title === '404');
assert.strictEqual(num.kind, 'call');
assert.strictEqual(num.meta.type, 'out');
const dee = items.find((it) => it.id === 'call:c9');
assert.strictEqual(dee.meta.type, 'voicemail');

for (let i = 1; i < items.length; i++) assert.ok(items[i - 1].at >= items[i].at, 'newest first');
assert.strictEqual(items[items.length - 1].copyText, 'old');
const tied = TL.build({
  clipboard: { history: [{ at: 5, text: 'first' }] },
  notifs: { history: [{ at: 5, title: 'second' }] },
});
assert.deepStrictEqual(tied.map((it) => it.kind), ['clip', 'notif'], 'equal times keep source order');

// One id in two lists: the newer row wins wherever it is, and an equal time keeps the first seen.
const sameId = (state) => TL.build(state).map((it) => [it.id, it.at, it.title]);
assert.deepStrictEqual(
  sameId({ notifs: { history: [{ id: 'same', at: 100, title: 'history older' }], active: [{ id: 'same', at: 200, title: 'active newer' }] } }),
  [['notif:same', 200, 'active newer']], 'a newer active row replaces an older history row');
assert.deepStrictEqual(
  sameId({ notifs: { history: [{ id: 'same', at: 200, title: 'history newer' }], active: [{ id: 'same', at: 100, title: 'active older' }] } }),
  [['notif:same', 200, 'history newer']], 'an older active row never replaces a newer history row');
assert.deepStrictEqual(
  sameId({ notifs: { history: [{ id: 'same', at: 200, title: 'first' }], active: [{ id: 'same', at: 200, title: 'second' }] } }),
  [['notif:same', 200, 'first']], 'equal times keep the first seen');

// Two phones can post one notification id. Mesh keeps both by origin, and Activity must keep both
// rows too: a notification dedupes on its origin and id, while the id the renderer sees stays
// notif:<id>. The items come from the real remember()/historyView() of a mesh notification list.
{
  const at = 1700000000000;
  class MeshNotifs { constructor() { this.history = []; } changed() {} }
  withMeshPhoneActions(MeshNotifs);
  const notices = new MeshNotifs();
  const post = (from, id, title, when) => notices.remember(
    { id, at: when, app: 'mail', appName: 'Mail', title, body: 'body ' + title },
    { from, origin: from, on: from });
  const rows = () => TL.build({ notifs: { history: notices.historyView().history } });
  const brief = (list) => list.map((it) => [it.id, it.meta.origin, it.at, it.title]);

  post('phone-a', 'same', 'from A', at);
  post('phone-b', 'same', 'from B', at);
  assert.deepStrictEqual(
    brief(rows()),
    [['notif:same', 'phone-b', at, 'from B'], ['notif:same', 'phone-a', at, 'from A']],
    'both phones keep a row for one id, each with its origin and the same renderer id');

  // Same origin and id: the newer row replaces the older one, as before.
  post('phone-a', 'same', 'A newer', at + 1000);
  assert.deepStrictEqual(
    brief(rows()),
    [['notif:same', 'phone-a', at + 1000, 'A newer'], ['notif:same', 'phone-b', at, 'from B']],
    'a newer row from one origin replaces only that origin');

  // Same origin in two source lists: newer wins, and a tie keeps the first seen.
  const one = (state) => TL.build(state).map((it) => [it.meta.origin || '', it.at, it.title]);
  assert.deepStrictEqual(
    one({ notifs: { history: [{ id: 'same', at: 100, from: 'A', title: 'history older' }], active: [{ id: 'same', at: 200, from: 'A', title: 'active newer' }] } }),
    [['A', 200, 'active newer']], 'same origin keeps the newer row');
  assert.deepStrictEqual(
    one({ notifs: { history: [{ id: 'same', at: 200, from: 'A', title: 'first' }], active: [{ id: 'same', at: 200, from: 'A', title: 'second' }] } }),
    [['A', 200, 'first']], 'same origin and time keeps the first seen');

  // A row with no origin is its own bucket: it never answers for a named origin's row.
  assert.deepStrictEqual(
    one({ notifs: { history: [{ id: 'same', at: 100, title: 'no origin' }], active: [{ id: 'same', at: 100, from: 'A', title: 'origin A' }] } }),
    [['', 100, 'no origin'], ['A', 100, 'origin A']], 'an unknown origin is its own bucket');
}

assert.deepStrictEqual(byKind('clip').map((it) => it.kind).every((k) => k === 'clip'), true);
const clips = TL.filter(items, { category: 'clip' });
assert.ok(clips.length && clips.every((it) => it.kind === 'clip'));
assert.ok(TL.filter(items, { category: 'nope' }).length === items.length);
assert.deepStrictEqual(TL.filter(null, { category: 'file' }), []);

const found = TL.filter(items, { query: 'REPORT pdf' });
assert.deepStrictEqual(found.map((it) => it.path), ['/Users/a/Report.PDF']);
const both = TL.filter(items, { query: 'pixel SCRIPT' });
assert.ok(both.some((it) => it.copyText && it.copyText.startsWith(xss)));
assert.deepStrictEqual(TL.filter(items, { query: 'pixel missing' }), []);
assert.deepStrictEqual(TL.filter(items, { query: '   ' }).length, items.length);
assert.ok(TL.filter(items, { category: 'call', query: 'ADA' }).some((it) => it.title === 'Ada'));
assert.ok(TL.matchQuery({ title: 'A', subtitle: '', body: '', peer: 'Bee', path: '' }, 'bee'));
assert.ok(!TL.matchQuery({ title: 'A', subtitle: '', body: '', peer: '', path: '/x/y/Zed.txt' }, 'nope'));
assert.ok(TL.matchQuery({ title: '', subtitle: '', body: '', peer: '', path: '/x/y/Zed.txt' }, 'zed'));

const c = TL.counts(items, 'report');
assert.strictEqual(c.file, 1);
assert.strictEqual(c.all, 1);
assert.strictEqual(c.clip, 0);
const many = [];
for (let i = 0; i < 3; i++) many.push({ at: i + 1, text: 't' + i });
assert.strictEqual(TL.build({ clipboard: { history: many } }).length, 3);
const over = [];
for (let i = 0; i < 600; i++) over.push({ at: i + 1, text: 'n' + i });
assert.strictEqual(TL.build({ clipboard: { history: over } }).length, 500);

const meta = Object.create(null);
meta.__proto__ = 'nope';
meta['bad key'] = 1;
meta.ok = true;
assert.doesNotThrow(() => TL.build({ files: { recent: [{ name: 'm', path: '/m', at: 3, ok: true, extra: meta }] } }));

// Wiring for Mac Direct and Multi-device.
const pageSrc = read('shared/ui-timeline.js'); // one page for every computer
assert.ok(!/innerHTML|insertAdjacentHTML|outerHTML|document\.write/.test(pageSrc));
assert.ok(!/search\.value\s*=/.test(pageSrc));
assert.ok(!/shell\.|exec\(|spawn\(/.test(pageSrc));
for (const f of ['mac/ipc.js', 'mac/mesh/ipc.js']) {
  const s = read(f);
  assert.ok(s.includes('copyLiteral'), f);
  assert.ok(s.includes("'activity'"), f);
  assert.ok(!/copyLiteral\(text\) \{[^}]*shell/.test(s), f);
}
for (const f of ['mac/preload-control.js', 'mac/mesh/preload-control.js']) assert.ok(read(f).includes("'copyLiteral'"), f);
assert.strictEqual(Modules.ofPage('activity'), 'activity');
assert.ok(!Modules.scriptOn(['activity'], 'ui-timeline.js'));
assert.ok(Modules.scriptOn([], 'shared/ui-timeline.js'));
assert.ok(!Modules.scriptOn(['activity'], 'timeline.js'));
assert.ok(!Modules.scriptOn(['activity'], 'timeline-receipts.js')); // the data part too: nothing of Activity loads while it's off
assert.ok(!Side.isScoped('activity'));
assert.ok(Side.sectionVisible('activity', 'phone') && Side.sectionVisible('activity', 'computer'));
assert.ok(Search.forApp('mac').some((e) => e.id === 'activity' && e.t === 'Activity'));
for (const [os, id] of [['android', 'Activity'], ['ios', 'activity']]) {
  assert.ok(Search.forApp(os).some((e) => e.id === id && e.page === 'activity'), os);
}
assert.strictEqual(Search.match('activity timeline', Search.forApp('mac'))[0].t, 'Activity');
assert.strictEqual(Search.match('activity timeline', Search.forApp('windows'))[0].t, 'Activity');
assert.strictEqual(Search.match('activity timeline', Search.forApp('linux'))[0].t, 'Activity');
assert.ok(read('mac/control.js').includes("activity:"));
const pageSrcWin = read('shared/ui-timeline.js');
assert.ok(!/innerHTML|insertAdjacentHTML|outerHTML|document\.write/.test(pageSrcWin));
assert.ok(!/search\.value\s*=/.test(pageSrcWin));
assert.ok(!/shell\.|exec\(|spawn\(/.test(pageSrcWin));
assert.ok(pageSrcWin.includes('Show in Finder') && pageSrcWin.includes('Show in Explorer') && pageSrcWin.includes('Show in folder'));
assert.ok(pageSrcWin.includes('TL.revealItem'));
assert.ok(!pageSrcWin.includes('showItemInFolder'));
for (const html of ['mac/control.html', 'mac/mesh/control.html']) {
  const s = read(html);
  assert.ok(s.includes('data-src="../shared/timeline.js"'), html);
  assert.ok(s.includes('data-src="../shared/timeline-receipts.js"'), html); // through modload: not loaded while Activity is off
  assert.ok(s.includes('data-src="../shared/ui-timeline.js"'), html);
  assert.ok(s.indexOf('../shared/timeline.js') < s.indexOf('data-src="../shared/ui-timeline.js"'), html);
}
for (const locale of ['zh-CN', 'ru', 'pt-BR', 'tr']) {
  const catalog = require(`../lang/${locale}.js`);
  for (const key of ['Activity', 'No activity yet', 'No matching items', 'Search activity', 'Clipboard, notifications, files and calls, newest first.', 'Show in Explorer', 'Show in folder']) {
    assert.notStrictEqual(catalog[key], key, `${locale} ${key}`);
  }
}

// The page: literal text, search caret, copy and reveal, history unlock only while it is open.
function harness(api, src = 'shared/ui-timeline.js', platform = 'MacIntel', opts = {}) {
  // Enough of a document that a row replacement drops the focused control, as a real one does.
  const doc = { activeElement: null, body: null };
  class El {
    constructor(tag, props = {}, children = []) {
      this.tag = tag; this.children = []; this.attrs = {}; this.hidden = false; this._text = '';
      this.ownerDocument = doc;
      this.classList = { toggle: (c, on) => { const set = new Set((this.className || '').split(/\s+/).filter(Boolean)); if (on) set.add(c); else set.delete(c); this.className = [...set].join(' '); }, contains: (c) => (this.className || '').split(/\s+/).includes(c) };
      for (const [k, v] of Object.entries(props || {})) {
        if (k === 'class') this.className = v;
        else if (k === 'text') this.textContent = v;
        else if (k === 'attrs') for (const [a, av] of Object.entries(v)) this.setAttribute(a, av);
        else this[k] = v;
      }
      this.append(...[].concat(children || []));
    }
    setAttribute(k, v) { this.attrs[k] = String(v); }
    getAttribute(k) { return Object.prototype.hasOwnProperty.call(this.attrs, k) ? this.attrs[k] : null; }
    contains(node) {
      if (!node) return false;
      if (node === this) return true;
      return this.children.some((c) => c && typeof c === 'object' && typeof c.contains === 'function' && c.contains(node));
    }
    get tabIndex() {
      const v = this.attrs.tabindex;
      return v != null ? Number(v) : (this.tag === 'button' ? 0 : -1);
    }
    set tabIndex(v) { this.attrs.tabindex = String(v); }
    focus(focusOpts) {
      const from = doc.activeElement;
      if (from && from !== this && typeof from.onblur === 'function') from.onblur({ type: 'blur', target: from, relatedTarget: this });
      this.focusedWith = focusOpts || null;
      doc.activeElement = this;
      if (typeof this.onfocus === 'function') this.onfocus({ type: 'focus', target: this, relatedTarget: from });
    }
    dispatch(type, extra = {}) {
      const ev = {
        type, target: this, currentTarget: this, defaultPrevented: false,
        altKey: false, ctrlKey: false, metaKey: false, shiftKey: false,
        preventDefault() { ev.defaultPrevented = true; }, ...extra,
      };
      const handler = this['on' + type];
      if (typeof handler === 'function') handler.call(this, ev);
      return ev;
    }
    append(...items) { for (const c of items) if (c != null && c !== false) this.children.push(c); }
    replaceChildren(...items) {
      const removed = this.children;
      this.children = items.filter((c) => c != null && c !== false);
      if (doc.activeElement && removed.some((c) => c && typeof c === 'object' && typeof c.contains === 'function' && c.contains(doc.activeElement))) doc.activeElement = doc.body;
    }
    replaceChild(next, old) {
      const i = this.children.indexOf(old);
      if (i >= 0) this.children[i] = next;
      if (doc.activeElement && old && typeof old.contains === 'function' && old.contains(doc.activeElement)) doc.activeElement = doc.body;
      return old;
    }
    get textContent() { return this._text + this.children.map((c) => typeof c === 'string' ? c : c.textContent).join(''); }
    set textContent(v) { this._text = v == null ? '' : String(v); this.children = []; }
  }
  const el = (tag, props, children) => new El(tag, props, children);
  let tab;
  const UI = {
    api, state: null, tabs: [],
    tab(v) { tab = v; },
    el, icon: () => el('svg'),
    card(_t, rows) { return el('div', {}, rows); },
    button(label, onClick, cls) { const b = el('button', { class: cls || '', text: label }); b.onclick = onClick; return b; },
    ago: opts.ago || ((ts) => (ts ? 'ago' : 'never')),
  };
  const I18n = { t: (s, v) => (v && v.count != null ? String(s).replace('{count}', v.count) : s) };
  const window = {};
  // Direction comes from the element the page asks about; the chips group carries dir in the test.
  const getComputedStyle = (n) => ({ direction: (n && n.attrs && n.attrs.dir) || 'ltr' });
  const sandbox = { UI, I18n, window, navigator: { platform }, getComputedStyle };
  if (opts.Date) sandbox.Date = opts.Date;
  vm.runInNewContext(read('shared/timeline.js') + '\n' + read(src), sandbox, { filename: src });
  const page = { isConnected: false, hidden: true, offsetParent: null };
  const body = el('div');
  doc.body = body;
  doc.activeElement = body;
  const render = tab.build(body, page);
  const card = body.children[0];
  const search = card.children[0].children[0];
  const chipRow = card.children[0].children[1];
  const chips = chipRow.children;
  const list = card.children[1];
  const empty = card.children[2];
  return { tab, render, page, search, chipRow, chips, list, empty, UI, doc, body };
}

{
  const { render, page, search, list, empty, tab } = harness(null);
  assert.strictEqual(tab.id, 'activity');
  assert.strictEqual(empty.textContent, 'No activity yet');
  assert.doesNotThrow(() => render({
    clipboard: { history: [{ at: 5, text: xss }] },
    history: { save: true, open: {} },
    hub: { calls: true },
  }));
  assert.strictEqual(list.children.length, 1);
  const title = list.children[0].children[1].children[0];
  assert.strictEqual(title.textContent, xss);
  assert.strictEqual(title.attrs['data-literal'], '');
  search.value = 'keep me';
  search.selectionStart = 4;
  render({ clipboard: { history: [{ at: 5, text: xss }] } });
  assert.strictEqual(search.value, 'keep me');
  assert.strictEqual(search.selectionStart, 4);
  page.isConnected = true; page.hidden = false; page.offsetParent = {};
  assert.doesNotThrow(() => render({ history: { save: true, open: {} }, clipboard: { history: [] } }));
  assert.strictEqual(empty.textContent, 'No activity yet');
}

{
  const calls = [];
  const unlocked = () => calls.map((m) => ({ do: String(m.do), what: String(m.what) }));
  const api = {
    history: (m) => calls.push(m),
    copyHistory: (request) => calls.push(['hist', structuredClone(request)]),
    copyLiteral: (t) => calls.push(['lit', t]),
    copyText: (t) => calls.push(['short', t]),
    revealDrop: (i) => calls.push(['reveal', i]),
  };
  const h = harness(api);
  h.render({ history: { save: true, open: {} }, clipboard: { history: [{ at: 1, text: 'hidden' }] } });
  assert.deepStrictEqual(calls, [], 'locked history stays locked until the page is open');
  h.page.isConnected = true; h.page.hidden = false; h.page.offsetParent = {};
  h.render({ history: { save: true, open: {} }, clipboard: { history: [] } });
  assert.deepStrictEqual(calls.map((m) => m.what).sort(), ['clip', 'notifs']);
  calls.length = 0;
  h.render({ history: { save: true, open: {} }, clipboard: { history: [] } });
  assert.deepStrictEqual(calls, [], 'unlock once');
  h.render({ history: { save: false } });
  calls.length = 0;
  h.render({ history: { save: true, open: { clip: true, notifs: true } }, clipboard: { history: [] } });
  assert.deepStrictEqual(calls, [], 'already open: nothing to unlock');
  h.render({ history: { save: false } });
  h.render({ history: { save: true, open: { clip: true, notifs: false } }, clipboard: { history: [] } });
  assert.deepStrictEqual(unlocked(), [{ do: 'unlock', what: 'notifs' }]);

  const sample = {
    clipboard: { history: [
      { at: 20, historyId: 31, dir: 'in', text: 'alpha {me}' },
      { at: 30, historyId: 32, text: '', image: { w: 8, h: 9, copy: true } },
      { at: 28, historyId: 33, text: '', image: { w: 1, h: 1, copy: false } },
    ] },
    notifs: { history: [{ id: 'z', at: 40, appName: 'Chat', title: 'Ping', body: 'hello {name}' }] },
    files: {
      recent: [{ name: 'a.txt', path: '/tmp/a.txt', at: 50, ok: true }, { name: 'b.txt', path: '/tmp/b.txt', at: 49, ok: true }],
      sent: [{ name: 'c.txt', path: '/tmp/c.txt', at: 48, ok: true, where: 'there' }],
      outbox: [{ id: 'w', state: 'queued', files: 3, peerName: 'Other', at: 47 }],
    },
    hub: { calls: false, call: { state: 'ringing', dir: 'in', since: 60 }, ended: { state: 'idle', number: '+100', name: 'Ada', dir: 'out', at: 10 } },
  };
  h.render(sample);
  assert.strictEqual(h.empty.hidden, true);
  assert.strictEqual(h.list.hidden, false);
  const rows = h.list.children;
  const titleOf = (row) => row.children[1].children[0].textContent;
  const buttons = (row) => row.children.filter((c) => c.tag === 'button').map((b) => b.textContent);
  assert.ok(rows.map(titleOf).includes('alpha {me}'));
  assert.ok(rows.map(titleOf).includes('Ping — hello {name}'));
  assert.ok(rows.map(titleOf).includes('Picture · 8 × 9'));
  assert.ok(rows.map(titleOf).includes('3 files'));
  assert.ok(rows.map(titleOf).includes('Unknown number'));
  const alpha = rows.find((r) => titleOf(r) === 'alpha {me}');
  assert.ok(alpha.children[1].children[0].attrs['data-literal'] === '');
  assert.ok(!rows.find((r) => titleOf(r) === 'Picture · 8 × 9').children[1].children[0].attrs['data-literal']);
  calls.length = 0;
  alpha.children.find((c) => c.tag === 'button').onclick();
  assert.deepStrictEqual(calls, [['hist', { id: 31 }]]);
  const pic = rows.find((r) => titleOf(r) === 'Picture · 8 × 9');
  calls.length = 0;
  pic.children.find((c) => c.tag === 'button').onclick();
  assert.deepStrictEqual(calls, [['hist', { id: 32 }]]);
  const locked = rows.find((r) => titleOf(r) === 'Picture · 1 × 1');
  assert.ok(!buttons(locked).includes('Copy'));
  const note = rows.find((r) => titleOf(r).startsWith('Ping'));
  calls.length = 0;
  note.children.find((c) => c.tag === 'button').onclick();
  assert.deepStrictEqual(calls, [['lit', 'Ping\nhello {name}']]);
  const file = rows.find((r) => titleOf(r) === 'a.txt');
  assert.deepStrictEqual(buttons(file), ['Show in Finder']);
  calls.length = 0;
  file.children.find((c) => c.tag === 'button').onclick();
  assert.deepStrictEqual(calls, [['reveal', 0]]);
  const other = rows.find((r) => titleOf(r) === 'b.txt');
  calls.length = 0;
  other.children.find((c) => c.tag === 'button').onclick();
  assert.deepStrictEqual(calls, [['reveal', 1]]);
  const sent = rows.find((r) => titleOf(r) === 'c.txt');
  assert.ok(!buttons(sent).includes('Show in Finder'));
  assert.ok(sent.textContent.includes('there'));
  h.search.value = 'a.txt';
  h.search.oninput();
  assert.strictEqual(h.search.value, 'a.txt');
  assert.ok(h.list.children.every((r) => titleOf(r) === 'a.txt'));
  assert.strictEqual(h.chips[0].textContent.includes('1'), true);
  h.search.value = 'zzz qq';
  h.search.oninput();
  assert.strictEqual(h.empty.hidden, false);
  assert.strictEqual(h.empty.textContent, 'No matching items');
  h.search.value = '';
  h.search.oninput();
  const filesChip = h.chips[3];
  filesChip.onclick();
  assert.ok(h.list.children.every((r) => buttons(r).includes('Show in Finder') || titleOf(r) === 'c.txt' || titleOf(r) === '3 files'));
  assert.strictEqual(filesChip.attrs['aria-checked'], 'true');
}

{
  const calls = [];
  const h = harness({
    copyHistory: (request) => calls.push(structuredClone(request)),
    copyLiteral: (text) => calls.push(['literal', text]),
    copyText: () => calls.push('text'),
  });
  const clip = { at: 1, historyId: 7, text: 'same preview' };
  const button = () => h.list.children[0].children.find((c) => c.tag === 'button');
  h.render({ clipboard: { history: [clip] } });
  const stale = button();
  h.render({ clipboard: { history: [{ ...clip, truncated: true }] } });
  assert.ok(!button(), 'a kept prefix has no Copy');
  stale.onclick();
  h.render({ clipboard: { history: [] } });
  stale.onclick();
  assert.deepStrictEqual(calls, [], 'never fall back to copying a stale preview');
  h.render({ clipboard: { history: [{ ...clip, historyId: 8, truncated: true }, clip] } });
  h.list.children[1].children.find((c) => c.tag === 'button').onclick();
  assert.deepStrictEqual(calls, [{ id: 7 }], 'same time and preview, different history rows');

  const pic = { at: 1, historyId: 9, image: { w: 4, h: 4, copy: true } };
  h.render({ clipboard: { history: [pic] } });
  const oldPicture = button();
  h.render({ clipboard: { history: [{ ...pic, historyId: 10 }] } });
  oldPicture.onclick();
  button().onclick();
  h.render({ clipboard: { history: [{ at: 1, file: { name: 'label.txt' } }] } });
  button().onclick();
  assert.deepStrictEqual(calls, [{ id: 7 }, { id: 10 }, ['literal', 'label.txt']]);
}

{
  const calls = [];
  const h = harness({ copyText: (t) => calls.push(t) });
  h.render({ notifs: { history: [{ id: 's', at: 2, title: 'short' }] } });
  h.list.children[0].children.find((c) => c.tag === 'button').onclick();
  assert.deepStrictEqual(calls, ['short']);
  assert.doesNotThrow(() => h.render(null));
}

for (const [platform, label] of [['Win32', 'Show in Explorer'], ['Linux x86_64', 'Show in folder']]) {
  const calls = [];
  const h = harness({
    history: (m) => calls.push(m),
    copyLiteral: (t) => calls.push(['lit', t]),
    revealDrop: (i) => calls.push(['reveal', i]),
  }, 'shared/ui-timeline.js', platform);
  assert.strictEqual(h.tab.id, 'activity');
  h.render({ history: { save: true, open: {} }, clipboard: { history: [{ at: 1, text: 'hidden' }] } });
  assert.deepStrictEqual(calls, [], platform + ' stays locked until the page is open');
  h.page.isConnected = true; h.page.hidden = false; h.page.offsetParent = {};
  h.render({
    history: { save: true, open: { clip: true, notifs: true } },
    notifs: { history: [{ id: 'n', at: 8, title: 'Ping', body: 'hello' }] },
    files: {
      recent: [{ name: 'a.txt', path: '/tmp/a.txt', at: 50, ok: true, revealId: '941debe6-4828-4376-8182-f2c570239a3a' },
        { name: 'bad.txt', at: 49, ok: false }],
      sent: [{ name: 'c.txt', at: 48, ok: true }],
    },
  });
  const titleOf = (row) => row.children[1].children[0].textContent;
  const buttons = (row) => row.children.filter((c) => c.tag === 'button').map((b) => b.textContent);
  const file = h.list.children.find((r) => titleOf(r) === 'a.txt');
  assert.deepStrictEqual(buttons(file), [label], platform);
  assert.strictEqual(file.children[1].children[0].attrs['data-literal'], '');
  calls.length = 0;
  file.children.find((c) => c.tag === 'button').onclick();
  assert.deepStrictEqual(calls, [['reveal', '941debe6-4828-4376-8182-f2c570239a3a']], platform);
  const failed = h.list.children.find((r) => titleOf(r) === 'bad.txt');
  assert.ok(!buttons(failed).includes(label), platform);
  const sent = h.list.children.find((r) => titleOf(r) === 'c.txt');
  assert.ok(!buttons(sent).includes(label), platform);
  const note = h.list.children.find((r) => titleOf(r).startsWith('Ping'));
  calls.length = 0;
  note.children.find((c) => c.tag === 'button').onclick();
  assert.deepStrictEqual(calls, [['lit', 'Ping\nhello']], platform);
}

// Off does not build a list or unlock kept history, even while the page is visible.
{
  const calls = [];
  const h = harness({ history: (m) => calls.push(m) });
  h.page.isConnected = true; h.page.hidden = false; h.page.offsetParent = {};
  h.tab.master.set(false);
  h.render({ history: { save: true, open: {} }, clipboard: { history: [{ at: 5, text: 'fixture' }] } });
  assert.deepStrictEqual(calls, []);
  assert.strictEqual(h.list.children.length, 0);
  h.tab.master.set(true);
  assert.strictEqual(h.list.children.length, 1);
  assert.deepStrictEqual(calls.map((m) => m.what).sort(), ['clip', 'notifs']);
}

// An unchanged list ages its times in place: the 15 s repaint (mac/ui-start.js's timer, or any
// state push after a bucket) keeps every row, its focusable buttons, their state and their
// origin-bound actions, and rebuilds the rows only when what they show really changed.
{
  let now = 1700000000000;
  class FakeDate extends Date {
    constructor(...a) { if (a.length) super(...a); else super(now); }
    static now() { return now; }
  }
  const calls = [];
  const h = harness({
    copyLiteral: (t) => calls.push(['lit', t]),
    copyText: (t) => calls.push(['short', t]),
    history: (m) => calls.push(m),
  }, 'shared/ui-timeline.js', 'MacIntel', {
    Date: FakeDate,
    ago: (ts) => `ago ${Math.round((now - ts) / 1000)}`,
  });
  const state = {
    history: { save: true, open: { clip: true, notifs: true } },
    notifs: {
      history: [
        { id: 'n1', at: now, appName: 'Mail', title: 'Ping', body: 'hello' },
        { id: 'n2', at: now - 60000, appName: 'Chat', title: 'Second', body: 'there' },
      ],
    },
  };
  h.render(state);
  const first = h.list.children[0];
  const hintOf = (row) => row.children[1].children[1];
  const timeOf = (row) => hintOf(row).children[hintOf(row).children.length - 1];
  assert.strictEqual(h.list.children.length, 2);
  assert.strictEqual(timeOf(first).textContent, ' · ago 0');
  const copy = first.children[first.children.length - 1];
  assert.strictEqual(copy.tag, 'button');
  copy.textContent = 'Copied'; // the state a click leaves behind

  now += 15000;
  h.render(state);
  assert.strictEqual(h.list.children[0], first, 'the same row node, not a rebuild');
  assert.strictEqual(timeOf(first).textContent, ' · ago 15', 'its time text is the only thing updated');
  assert.strictEqual(first.children[first.children.length - 1], copy, 'the same button');
  assert.strictEqual(copy.textContent, 'Copied', 'its action state is kept');
  calls.length = 0;
  copy.onclick();
  assert.deepStrictEqual(calls, [['lit', 'Ping\nhello']], 'the action still belongs to its own row');

  // Filtering stays exact across the bucket: only the matching row is shown, and its time ages.
  h.search.value = 'second';
  h.search.oninput();
  const only = h.list.children[0];
  assert.strictEqual(h.list.children.length, 1);
  now += 15000;
  h.render(state);
  assert.strictEqual(h.list.children[0], only);
  assert.ok(timeOf(only).textContent.startsWith(' · ago '));

  // A real change to a row (same id and time, new title) still reaches the list at the bucket.
  h.search.value = '';
  h.search.oninput();
  const titleOfRow = (r) => r.children[1].children[0].textContent;
  const before = h.list.children.find((r) => titleOfRow(r).startsWith('Ping'));
  assert.ok(before, 'the row is there first');
  state.notifs.history[0] = { ...state.notifs.history[0], title: 'Ping edited' };
  now += 15000;
  h.render(state);
  const after = h.list.children.find((r) => titleOfRow(r).startsWith('Ping edited'));
  assert.ok(after, 'the edited title is shown');
  assert.notStrictEqual(after, before, 'a real change rebuilds the row');
}

// A change past the row's 400-char preview is still a changed operand: the in-place tick keeps
// the row node and its buttons, so those buttons must read the current item, never the one they
// were built with.
{
  let now = 1700000000000;
  class FakeDate extends Date {
    constructor(...a) { if (a.length) super(...a); else super(now); }
    static now() { return now; }
  }
  const calls = [];
  const h = harness({ copyLiteral: (t) => calls.push(t) }, 'shared/ui-timeline.js', 'MacIntel', {
    Date: FakeDate,
    ago: (ts) => `ago ${Math.round((now - ts) / 1000)}`,
  });
  const prefix = 'p'.repeat(400); // the visible body cap (TL.BODY)
  const state = { notifs: { history: [{ id: 'n1', at: now, appName: 'Mail', title: 'Ping', body: prefix + ' first' }] } };
  h.render(state);
  const copy = () => h.list.children[0].children.find((c) => c.tag === 'button');
  const first = copy();
  assert.ok(first, 'the notification has a Copy button');
  now += 15000;
  state.notifs.history[0] = { ...state.notifs.history[0], body: prefix + ' second' };
  h.render(state);
  assert.strictEqual(copy(), first, 'same id, time and preview: the same button, not a rebuild');
  first.onclick();
  assert.deepStrictEqual(calls, ['Ping\n' + prefix + ' second'], 'Copy reads the current item, not the stale one');
}

// The same change +1 ms later, still inside one 15 s bucket: there is no time to age, so the
// repaint returns early, and Copy must still read the current item rather than the one its
// button was built with.
{
  let now = 1700000000000;
  class FakeDate extends Date {
    constructor(...a) { if (a.length) super(...a); else super(now); }
    static now() { return now; }
  }
  const calls = [];
  const h = harness({ copyLiteral: (t) => calls.push(t) }, 'shared/ui-timeline.js', 'MacIntel', {
    Date: FakeDate,
    ago: (ts) => `ago ${Math.round((now - ts) / 1000)}`,
  });
  const prefix = 'p'.repeat(400); // the visible body cap (TL.BODY)
  const state = { notifs: { history: [{ id: 'n1', at: now, appName: 'Mail', title: 'Ping', body: prefix + ' first' }] } };
  h.render(state);
  const row = h.list.children[0];
  const copy = () => row.children.find((c) => c.tag === 'button');
  const first = copy();
  assert.ok(first, 'the notification has a Copy button');
  const bucketOf = (ms) => Math.floor(ms / 15000);
  now += 1;
  assert.strictEqual(bucketOf(now), bucketOf(now - 1), 'the fixture stays inside the bucket');
  state.notifs.history[0] = { ...state.notifs.history[0], body: prefix + ' second' };
  h.render(state);
  assert.strictEqual(h.list.children[0], row, 'same bucket: the same row node, not a rebuild');
  assert.strictEqual(copy(), first, 'same id, time and preview: the same button');
  first.onclick();
  assert.deepStrictEqual(calls, ['Ping\n' + prefix + ' second'], 'Copy reads the current item within the bucket too');
}

// A visible edit +1 ms later, still inside one 15 s bucket: the row must show the new title.
// Reusing the row only to refresh the item it acts on would leave the old title on screen
// while Copy reads the new one.
{
  let now = 1700000000000;
  class FakeDate extends Date {
    constructor(...a) { if (a.length) super(...a); else super(now); }
    static now() { return now; }
  }
  const calls = [];
  const h = harness({ copyLiteral: (t) => calls.push(t) }, 'shared/ui-timeline.js', 'MacIntel', {
    Date: FakeDate,
    ago: (ts) => `ago ${Math.round((now - ts) / 1000)}`,
  });
  const state = {
    notifs: {
      history: [
        { id: 'n1', at: now, appName: 'Mail', title: 'Room A', body: 'hello' },
        { id: 'n2', at: now - 1000, appName: 'Chat', title: 'Other', body: 'there' },
      ],
    },
  };
  h.render(state);
  const titleOfRow = (r) => r.children[1].children[0].textContent;
  const copyOf = (r) => r.children.find((c) => c.tag === 'button');
  const first = h.list.children[0];
  const other = h.list.children[1];
  const otherCopy = copyOf(other);
  assert.ok(titleOfRow(first).startsWith('Room A'));
  const bucketOf = (ms) => Math.floor(ms / 15000);
  now += 1;
  assert.strictEqual(bucketOf(now), bucketOf(now - 1), 'the fixture stays inside the bucket');
  state.notifs.history[0] = { ...state.notifs.history[0], title: 'Room B' };
  h.render(state);
  assert.ok(titleOfRow(h.list.children[0]).startsWith('Room B'), 'the edited title is shown, not the old one');
  assert.strictEqual(h.list.children[1], other, 'an unchanged row keeps its node');
  assert.strictEqual(copyOf(h.list.children[1]), otherCopy, 'an unchanged row keeps its button');
  calls.length = 0;
  copyOf(h.list.children[0]).onclick();
  assert.deepStrictEqual(calls, ['Room B\nhello'], 'Copy reads the item the row shows');
}

// A visible edit replaces its row. When that row's Copy or Show had focus, the same item's same
// action gets it back without scrolling; a row that lost the action, or a different item at that
// index, is never focused instead.
{
  let now = 1700000000000;
  class FakeDate extends Date {
    constructor(...a) { if (a.length) super(...a); else super(now); }
    static now() { return now; }
  }
  const h = harness({ copyLiteral: () => {} }, 'shared/ui-timeline.js', 'MacIntel', {
    Date: FakeDate,
    ago: (ts) => `ago ${Math.round((now - ts) / 1000)}`,
  });
  const buttonOf = (row, label) => row.children.find((c) => c.tag === 'button' && (!label || c.textContent === label));
  const state = {
    notifs: {
      history: [
        { id: 'n1', at: now, appName: 'Mail', title: 'Room A', body: 'hello' },
        { id: 'n2', at: now - 1000, appName: 'Chat', title: 'Other', body: 'there' },
      ],
    },
  };
  h.render(state);
  const rowA = h.list.children[0];
  const rowB = h.list.children[1];
  const copyA = buttonOf(rowA, 'Copy');
  const copyB = buttonOf(rowB, 'Copy');
  assert.ok(copyA && copyB);
  copyA.focus({ preventScroll: true });
  assert.strictEqual(h.doc.activeElement, copyA);

  state.notifs.history[0] = { ...state.notifs.history[0], title: 'Room B' };
  h.render(state);
  const edited = h.list.children[0];
  assert.notStrictEqual(edited, rowA, 'the visible edit really replaced the row');
  assert.strictEqual(buttonOf(edited, 'Copy'), h.doc.activeElement, 'focus follows the same item and action');
  assert.strictEqual(buttonOf(edited, 'Copy').focusedWith.preventScroll, true, 'the restored focus does not scroll');
  assert.strictEqual(h.list.children[1], rowB, 'the other row is untouched');
  assert.strictEqual(buttonOf(rowB, 'Copy'), copyB, 'and keeps its own button');

  // An edit that removes Copy leaves focus on the body: another control is not focused instead.
  buttonOf(edited, 'Copy').focus();
  state.notifs.history[0] = { ...state.notifs.history[0], title: '', body: '' };
  h.render(state);
  assert.strictEqual(buttonOf(h.list.children[0], 'Copy'), undefined, 'no Copy is left to focus');
  assert.strictEqual(h.doc.activeElement, h.doc.body, 'a lost action is not replaced with another');

  // Show is preserved by the same rule, and lost the same way when the file can no longer be revealed.
  const file = { name: 'a.txt', path: '/tmp/a.txt', at: now, ok: true };
  h.render({ files: { recent: [file] } });
  const show = buttonOf(h.list.children[0], 'Show in Finder');
  assert.ok(show);
  show.focus({ preventScroll: true });
  h.render({ files: { recent: [{ ...file, ok: false }] } });
  assert.strictEqual(buttonOf(h.list.children[0], 'Show in Finder'), undefined);
  assert.strictEqual(h.doc.activeElement, h.doc.body, 'Show is not handed to another control');

  // A filtered-out item hands focus to no other row.
  const fresh = {
    notifs: {
      history: [
        { id: 'm1', at: now, appName: 'Mail', title: 'Alpha', body: 'a' },
        { id: 'm2', at: now - 1000, appName: 'Chat', title: 'Beta', body: 'b' },
      ],
    },
  };
  h.render(fresh);
  const betaCopy = buttonOf(h.list.children[1], 'Copy');
  betaCopy.focus();
  h.search.value = 'Alpha';
  h.search.oninput();
  assert.strictEqual(h.list.children.length, 1);
  assert.strictEqual(h.doc.activeElement, h.doc.body, 'a filtered-out item hands focus to no other');
}

// The same restoration for Show, positively: a visible edit that keeps the row's identity and
// its Show action gives that Show the focus back without scrolling, and the restored button
// still reveals the edited item. The row's title is its file count (an empty name and a folder
// path), so a count change edits what the row shows without changing its id.
{
  let now = 1700000000000;
  class FakeDate extends Date {
    constructor(...a) { if (a.length) super(...a); else super(now); }
    static now() { return now; }
  }
  const calls = [];
  const h = harness({ revealDrop: (i) => calls.push(['reveal', i]) }, 'shared/ui-timeline.js', 'MacIntel', {
    Date: FakeDate,
    ago: () => 'ago',
  });
  const titleOfRow = (r) => r.children[1].children[0].textContent;
  const buttonOf = (row, label) => row.children.find((c) => c.tag === 'button' && (!label || c.textContent === label));
  const file = { name: '', path: '/tmp/inbox/', at: now, ok: true, files: 3, revealId: 'rid-1' };
  const idOf = (entry) => TL.build({ files: { recent: [entry] } })[0].id;
  h.render({ files: { recent: [file] } });
  const row = h.list.children[0];
  const show = buttonOf(row, 'Show in Finder');
  assert.strictEqual(titleOfRow(row), '3 files');
  assert.ok(show, 'the file row has a Show action');
  assert.strictEqual(show.getAttribute('data-action'), 'reveal');
  show.focus({ preventScroll: true });
  assert.strictEqual(h.doc.activeElement, show);

  const editedFile = { ...file, files: 4 };
  assert.strictEqual(idOf(editedFile), idOf(file), 'the visible edit keeps the row identity');
  h.render({ files: { recent: [editedFile] } });
  const edited = h.list.children[0];
  assert.notStrictEqual(edited, row, 'the visible edit really replaced the row');
  assert.strictEqual(titleOfRow(edited), '4 files', 'the edited title is shown');
  const restored = buttonOf(edited, 'Show in Finder');
  assert.ok(restored, 'Show is still offered after the edit');
  assert.strictEqual(restored, h.doc.activeElement, 'focus follows the same item and the Show action');
  assert.strictEqual(restored.focusedWith.preventScroll, true, 'the restored focus does not scroll');
  calls.length = 0;
  restored.onclick();
  assert.deepStrictEqual(calls, [['reveal', 'rid-1']], 'the restored Show reveals the edited item');
}

// Two mesh peers can post the same notification id at the same time. Mesh keeps one row per origin
// and id, so Activity keeps both rows, and the focus guard is unique per id and origin: the second
// phone's row must not stop the first phone's own row from getting focus back after an edit. The
// items come from the real remember()/historyView() of a mesh notification list.
{
  const at = 1700000000000;
  const prefix = 'p'.repeat(180); // the row shows only this much of title + body
  class MeshNotifs { constructor() { this.history = []; } changed() {} }
  withMeshPhoneActions(MeshNotifs);
  const notices = new MeshNotifs();
  const post = (from, tail, when = at, title = prefix) => notices.remember(
    { id: 'same', at: when, app: 'mail', appName: 'Mail', title, body: 'body ' + tail },
    { from, origin: from, on: from });
  const view = () => notices.historyView().history;

  const calls = [];
  class FakeDate extends Date {
    constructor(...a) { if (a.length) super(...a); else super(at + 60000); }
    static now() { return at + 60000; }
  }
  const h = harness({ copyLiteral: (t) => calls.push(t) }, 'shared/ui-timeline.js', 'MacIntel', {
    Date: FakeDate,
    ago: () => 'ago',
  });
  const copyOf = (r) => r.children.find((c) => c.tag === 'button');

  post('peer-a', 'from A', at);
  post('peer-b', 'from B', at - 1000);
  h.render({ notifs: { history: view() } });
  assert.strictEqual(h.list.children.length, 2, 'both peers keep a row for one id');
  const rowA = h.list.children[0];
  const rowB = h.list.children[1];
  const copyA = copyOf(rowA);
  const copyB = copyOf(rowB);
  assert.ok(copyA && copyB, 'both notifications have a Copy button');
  copyA.focus({ preventScroll: true });
  copyA.textContent = 'Copied'; // the state a click leaves behind
  assert.strictEqual(h.doc.activeElement, copyA);

  // Edit peer A's own row. The id is shared with peer B, but the origin is not, so focus and
  // action come back to A's new Copy, and B's row is not rebuilt.
  post('peer-a', 'from A edited');
  h.render({ notifs: { history: view() } });
  assert.strictEqual(h.list.children.length, 2, 'still one row per peer');
  const editedA = h.list.children[0];
  assert.notStrictEqual(editedA, rowA, 'the edited row is rebuilt');
  assert.strictEqual(copyOf(editedA), h.doc.activeElement, 'the same peer keeps focus despite the shared id');
  assert.strictEqual(copyOf(editedA).focusedWith.preventScroll, true, 'the restored focus does not scroll');
  assert.strictEqual(copyOf(editedA).textContent, 'Copy', 'the Copy state is rebuilt, not inherited');
  assert.strictEqual(h.list.children[1], rowB, 'the other peer keeps its row');
  assert.strictEqual(copyOf(rowB), copyB, 'and its button');
  calls.length = 0;
  copyOf(editedA).onclick();
  assert.deepStrictEqual(calls, [prefix + '\nbody from A edited'], 'Copy reads the edited item');

  // A visible title edit rebuilds the row again and still restores the same action.
  copyOf(editedA).focus({ preventScroll: true });
  post('peer-a', 'from A edited', at, 'r'.repeat(180));
  h.render({ notifs: { history: view() } });
  const reeditedA = h.list.children[0];
  assert.notStrictEqual(reeditedA, editedA, 'the visible edit rebuilt the row');
  assert.strictEqual(copyOf(reeditedA), h.doc.activeElement, 'the same item and action keep focus');
  calls.length = 0;
  copyOf(reeditedA).onclick();
  assert.deepStrictEqual(calls, ['r'.repeat(180) + '\nbody from A edited'], 'Copy reads the edited title');
}

// A single-row peer switch: one row per id, and that one row changes origin. The switched row is
// rebuilt and inherits neither focus nor the Copy state a click left; its Copy reads the new
// peer's text. An unchanged sibling at a stable position keeps its node, button and focus. The
// state is built here, so no producer is asserted to emit this shape.
{
  const at = 1700000000000;
  const prefix = 'p'.repeat(180); // the title the row shows
  // TL caps a notification body at 400 on its own, so the common part is the whole shown body and
  // only the suffix past it differs: the shown preview is identical for both peers, Copy is not.
  const common = 'f'.repeat(400);
  const calls = [];
  class FakeDate extends Date {
    constructor(...a) { if (a.length) super(...a); else super(at + 60000); }
    static now() { return at + 60000; }
  }
  const h = harness({ copyLiteral: (t) => calls.push(t) }, 'shared/ui-timeline.js', 'MacIntel', {
    Date: FakeDate,
    ago: () => 'ago',
  });
  const copyOf = (r) => r.children.find((c) => c.tag === 'button');
  const previewOf = (r) => r.children[1].children[0].textContent;
  const item = (id, from, body, when) => ({ id, from, at: when, app: 'mail', appName: 'Mail', title: prefix, body });
  const state = (from) => ({ notifs: { history: [item('same', from, common + ' ' + from, at), item('other', 'peer-a', 'body two', at - 5000)] } });
  const normalized = (from) => {
    const it = TL.build(state(from)).find((x) => x.id === 'notif:same');
    return { title: it.title, body: it.body };
  };

  h.render(state('peer-a'));
  assert.strictEqual(h.list.children.length, 2);
  const row1 = h.list.children[0];
  const row2 = h.list.children[1];
  const row2Copy = copyOf(row2);
  const switchedCopy = copyOf(row1);
  const shownBefore = previewOf(row1);
  const normBefore = normalized('peer-a');
  assert.ok(shownBefore && normBefore.title && normBefore.body, 'the preview, title and body are nonempty');
  assert.strictEqual(normBefore.body, common, 'the body is capped at 400 before the suffix');
  switchedCopy.focus({ preventScroll: true });
  switchedCopy.textContent = 'Copied'; // the state a click leaves behind
  assert.strictEqual(h.doc.activeElement, switchedCopy);

  h.render(state('peer-b'));
  assert.strictEqual(h.list.children.length, 2, 'the switch keeps one row for the id');
  const switched = h.list.children[0];
  assert.notStrictEqual(switched, row1, 'the switched row is rebuilt');
  assert.strictEqual(h.doc.activeElement, h.doc.body, 'the switched row drops focus instead of handing it on');
  assert.strictEqual(copyOf(switched).textContent, 'Copy', 'the switched row does not inherit Copy state');
  assert.strictEqual(previewOf(switched), shownBefore, 'the shown preview is identical after the switch');
  assert.deepStrictEqual(normalized('peer-b'), normBefore, 'the normalized title and body are identical after the switch');
  calls.length = 0;
  copyOf(switched).onclick();
  assert.deepStrictEqual(calls, [prefix + '\n' + common + ' peer-b'], 'the switched row copies the new peer, not the old text');
  assert.strictEqual(h.list.children[1], row2, 'the unchanged sibling keeps its node');
  assert.strictEqual(copyOf(h.list.children[1]), row2Copy, 'and its button');

  // At a stable position (no row moves) the sibling keeps focus across the other row's switch.
  row2Copy.focus({ preventScroll: true });
  h.render(state('peer-a'));
  assert.strictEqual(h.doc.activeElement, row2Copy, 'an unchanged sibling at a stable position keeps focus');
  assert.strictEqual(previewOf(h.list.children[0]), shownBefore, 'the switched-back row shows the same preview');
  calls.length = 0;
  copyOf(h.list.children[1]).onclick();
  assert.deepStrictEqual(calls, [prefix + '\nbody two'], 'the sibling still copies its own item');
}

// A reorder of two peers' rows for one id at one time. Both post through the real
// remember()/historyView(), with an identical rendered preview (their bodies share 400 characters
// before the distinct suffixes, and TL caps a body at 400) and the order goes from B,A to A,B.
// The paint key is unchanged (same ids and times), so the rows are reconciled index-wise: each
// index now holds the other peer, so focus is not handed across peers and each rebuilt Copy
// reads its own current suffix. A reorder intentionally drops focus; it is not a
// stable-position repaint.
{
  const at = 1700000000000;
  const preview = 'p'.repeat(180);
  const common = 'f'.repeat(400); // the whole shown body: TL caps it at 400 on its own
  class MeshNotifs { constructor() { this.history = []; } changed() {} }
  withMeshPhoneActions(MeshNotifs);
  const notices = new MeshNotifs();
  const post = (from, tail) => notices.remember(
    { id: 'same', at, app: 'mail', appName: 'Mail', title: preview, body: common + ' ' + tail },
    { from, origin: from, on: from });
  const view = () => notices.historyView().history;
  const calls = [];
  class FakeDate extends Date {
    constructor(...a) { if (a.length) super(...a); else super(at + 60000); }
    static now() { return at + 60000; }
  }
  const h = harness({ copyLiteral: (t) => calls.push(t) }, 'shared/ui-timeline.js', 'MacIntel', {
    Date: FakeDate,
    ago: () => 'ago',
  });
  const copyOf = (r) => r.children.find((c) => c.tag === 'button');
  const previewOf = (r) => r.children[1].children[0].textContent;
  const shown = () => h.list.children.map(previewOf);
  const normalized = () => TL.build({ notifs: { history: view() } })
    .map((it) => ({ origin: it.meta.origin, title: it.title, body: it.body }))
    .sort((a, b) => (a.origin < b.origin ? -1 : a.origin > b.origin ? 1 : 0));
  const text = (tail) => preview + '\n' + common + ' ' + tail;

  post('peer-a', 'tail A');
  post('peer-b', 'tail B'); // remember() prepends, so the order is B,A
  h.render({ notifs: { history: view() } });
  assert.strictEqual(h.list.children.length, 2, 'both peers keep a row for one id');
  const shownBefore = shown();
  const normBefore = normalized();
  assert.ok(shownBefore[0] && shownBefore[0] === shownBefore[1], 'both rendered previews are nonempty and identical');
  assert.ok(normBefore.every((n) => n.title && n.body), 'the normalized title and body are nonempty');
  assert.deepStrictEqual(normBefore.map((n) => n.body), [common, common], 'both bodies are the common 400 characters');
  const rowB = h.list.children[0];
  const rowA = h.list.children[1];
  const copyB = copyOf(rowB);
  assert.ok(copyOf(rowA) && copyB, 'both rows have a Copy button');
  copyB.focus({ preventScroll: true });
  copyB.textContent = 'Copied'; // the state a click leaves behind
  assert.strictEqual(h.doc.activeElement, copyB);

  post('peer-a', 'tail A'); // a newer arrival from A moves its row to the front: A,B
  h.render({ notifs: { history: view() } });
  assert.strictEqual(h.list.children.length, 2, 'the reorder keeps both rows');
  assert.notStrictEqual(h.list.children[0], rowB, 'the row that moved is rebuilt');
  assert.notStrictEqual(h.list.children[1], rowA, 'and so is the row it moved past');
  assert.strictEqual(h.doc.activeElement, h.doc.body, 'a reorder drops focus, never across peers');
  assert.deepStrictEqual(shown(), shownBefore, 'the rendered previews are identical after the reorder');
  assert.deepStrictEqual(normalized(), normBefore, 'the normalized title and body are identical after the reorder');
  assert.strictEqual(copyOf(h.list.children[0]).textContent, 'Copy', 'the moved row gets a fresh Copy');
  assert.strictEqual(copyOf(h.list.children[1]).textContent, 'Copy', 'and so does the other');
  calls.length = 0;
  copyOf(h.list.children[0]).onclick();
  assert.deepStrictEqual(calls, [text('tail A')], 'the first row copies its own current suffix');
  calls.length = 0;
  copyOf(h.list.children[1]).onclick();
  assert.deepStrictEqual(calls, [text('tail B')], 'the second row copies its own current suffix');
}

// The Activity filter chips: one roving tab stop, RTL-aware arrows and Home/End that move focus
// only, and Enter/Space left to the button's native activation (the Mac segmented control's rule).
{
  const h = harness(null);
  const chip = (label) => h.chips.find((b) => b.textContent.startsWith(label));
  const names = (list) => list.map((b) => b.textContent.split(' ')[0]);
  const stops = () => names(h.chips.filter((b) => b.tabIndex === 0));
  const checked = () => names(h.chips.filter((b) => b.getAttribute('aria-checked') === 'true'));
  const oneStop = () => assert.strictEqual(h.chips.filter((b) => b.tabIndex === 0).length, 1, 'exactly one chip is a tab stop');

  h.render({
    clipboard: { history: [{ at: 1, text: 'clip' }] },
    notifs: { history: [{ id: 'n', at: 2, title: 'note' }] },
  });
  const rowCount = () => h.list.children.length;

  oneStop();
  assert.deepStrictEqual(stops(), ['All'], 'before a choice the checked chip is the stop');

  h.search.value = 'keep me';
  h.search.focus();
  chip('Notifications').onclick();
  assert.deepStrictEqual(checked(), ['Notifications'], 'a click filters');
  assert.deepStrictEqual(stops(), ['Notifications'], 'the stop follows the checked chip while focus is outside');
  assert.strictEqual(h.doc.activeElement, h.search, 'repainting a choice keeps the search focus');
  assert.strictEqual(h.search.value, 'keep me', 'repainting a choice keeps the search text');
  const filtered = rowCount();
  assert.ok(filtered < 2, 'the choice filters the list');

  chip('All').focus();
  assert.deepStrictEqual(stops(), ['All'], 'a direct focus makes its chip the stop');
  const arrow = chip('All').dispatch('keydown', { key: 'ArrowRight' });
  assert.strictEqual(arrow.defaultPrevented, true, 'ArrowRight is handled');
  assert.strictEqual(h.doc.activeElement, chip('Clipboard'), 'ArrowRight focuses the next chip');
  assert.deepStrictEqual(stops(), ['Clipboard'], 'the stop follows the focused chip');
  assert.deepStrictEqual(checked(), ['Notifications'], 'an arrow never changes the filter');
  assert.strictEqual(rowCount(), filtered, 'an arrow never repaints the list');

  chip('All').focus();
  chip('All').dispatch('keydown', { key: 'ArrowLeft' });
  assert.strictEqual(h.doc.activeElement, chip('Calls'), 'ArrowLeft wraps to the last chip');
  chip('Calls').dispatch('keydown', { key: 'Home' });
  assert.strictEqual(h.doc.activeElement, chip('All'), 'Home goes to the first chip');
  chip('All').dispatch('keydown', { key: 'End' });
  assert.strictEqual(h.doc.activeElement, chip('Calls'), 'End goes to the last chip');

  h.chipRow.attrs.dir = 'rtl';
  chip('Files').focus();
  chip('Files').dispatch('keydown', { key: 'ArrowRight' });
  assert.strictEqual(h.doc.activeElement, chip('Notifications'), 'RTL: ArrowRight is previous');
  chip('Notifications').dispatch('keydown', { key: 'ArrowLeft' });
  assert.strictEqual(h.doc.activeElement, chip('Files'), 'RTL: ArrowLeft is next');
  chip('Files').dispatch('keydown', { key: 'ArrowDown' });
  assert.strictEqual(h.doc.activeElement, chip('Calls'), 'RTL: ArrowDown stays next');
  h.chipRow.attrs.dir = 'ltr';

  chip('All').focus();
  const modified = chip('All').dispatch('keydown', { key: 'ArrowRight', metaKey: true });
  assert.strictEqual(modified.defaultPrevented, false, 'a modified arrow is left alone');
  assert.strictEqual(h.doc.activeElement, chip('All'), 'a modified arrow moves nothing');

  chip('Clipboard').focus();
  const enter = chip('Clipboard').dispatch('keydown', { key: 'Enter' });
  assert.strictEqual(enter.defaultPrevented, false, 'Enter keeps its native activation');
  if (!enter.defaultPrevented) chip('Clipboard').onclick();
  assert.deepStrictEqual(checked(), ['Clipboard'], 'Enter activates the focused chip once');
  assert.strictEqual(rowCount(), 1, 'the Clipboard filter shows its one row');
  chip('Files').focus();
  const space = chip('Files').dispatch('keydown', { key: ' ' });
  assert.strictEqual(space.defaultPrevented, false, 'Space keeps its native activation');
  if (!space.defaultPrevented) chip('Files').onclick();
  assert.deepStrictEqual(checked(), ['Files'], 'Space activates the focused chip once');
  assert.strictEqual(rowCount(), 0, 'the Files filter shows no row');
  assert.strictEqual(h.empty.hidden, false, 'and the empty note is shown');

  chip('Notifications').disabled = true;
  chip('Clipboard').focus();
  chip('Clipboard').dispatch('keydown', { key: 'ArrowRight' });
  assert.strictEqual(h.doc.activeElement, chip('Files'), 'a disabled chip is skipped');
  chip('Notifications').disabled = false;

  chip('All').focus();
  chip('All').onblur({ relatedTarget: chip('Calls') });
  assert.deepStrictEqual(stops(), ['Calls'], 'moving inside follows the receiving chip');
  chip('Calls').onblur({ relatedTarget: null });
  assert.deepStrictEqual(stops(), ['Files'], 'leaving the group returns the stop to the checked chip');
}
