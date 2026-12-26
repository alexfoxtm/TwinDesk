// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// History ages update in place. Real clipboard changes or a re-layout keep focus on
// the same action of the same item and leave focus anywhere else alone.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const contains = (root, n) => { for (let x = n; x; x = x.parent) if (x === root) return true; return false; };

function setup() {
  let clock = 0;
  let created = 0;
  const document = { activeElement: null };
  const calls = [];
  class Node {
    constructor(tag) {
      created++;
      this.tag = tag;
      this.children = [];
      this.parent = null;
      this.dataset = {};
      this.attrs = {};
      this.style = { setProperty() {}, removeProperty() {} };
      const classes = new Set();
      this.classList = {
        add: (...cs) => cs.forEach((c) => classes.add(c)),
        remove: (...cs) => cs.forEach((c) => classes.delete(c)),
        contains: (c) => classes.has(c),
        toggle: (c, on) => { const want = on === undefined ? !classes.has(c) : !!on; if (want) classes.add(c); else classes.delete(c); return want; },
      };
      this.hidden = false;
      this.textContent = '';
      this.offsetHeight = 12;
    }
    // Like a browser: a focused element that leaves the document hands focus to the body (null
    // here). Inserting a node elsewhere is a remove and an insert, so moving an ancestor of the
    // focused element blurs it even though the node is back in the tree right after.
    detach(x) {
      if (!x.parent) return;
      const i = x.parent.children.indexOf(x);
      if (i >= 0) x.parent.children.splice(i, 1);
      if (document.activeElement && contains(x, document.activeElement)) document.activeElement = null;
      x.parent = null;
    }
    append(...items) {
      for (const x of items) {
        if (!x) continue;
        this.detach(x);
        x.parent = this;
        this.children.push(x);
      }
    }
    prepend(...items) {
      for (const x of items) { this.detach(x); x.parent = this; }
      this.children.unshift(...items);
    }
    replaceChildren(...items) {
      const gone = this.children;
      this.children = [];
      for (const c of gone) {
        c.parent = null;
        if (document.activeElement && contains(c, document.activeElement)) document.activeElement = null;
      }
      this.append(...items);
    }
    contains(n) { return contains(this, n); }
    setAttribute(k, v) { this.attrs[k] = String(v); }
    focus() { document.activeElement = this; }
    addEventListener() {}
    querySelector() { return null; }
  }
  const el = (tag, opts = {}, children = []) => {
    const n = new Node(tag);
    for (const [k, v] of Object.entries(opts || {})) {
      if (k === 'text') n.textContent = String(v);
      else if (k === 'class') n.classList.add(...String(v).split(/\s+/).filter(Boolean));
      else if (k === 'attrs') for (const [ak, av] of Object.entries(v)) n.setAttribute(ak, av);
      else n[k] = v;
    }
    n.append(...(children || []));
    return n;
  };
  const UI = {
    el,
    api: { copyHistory: (r) => calls.push(['copy', r]), openClip: (r) => calls.push(['open', r]) },
    row: (label, hint, controls = []) => el('row', { text: label }, controls),
    button(text, click) { const b = el('button', { text }); b.onclick = click; return b; },
    card(title, children, opts = {}) { return el('card', { title }, [...children, ...(opts.actions || [])]); },
    icon(name) { return el('icon', { name }); },
    ago(at) { return clock > at ? '15 s ago' : 'now'; },
    go() {},
  };
  const ClipAct = { of: (text) => (/^https?:/.test(text) ? { kind: 'link' } : /@/.test(text) ? { kind: 'mail' } : null) };
  // The narrow-window media query, driven by a test: set(matches) fires the change listener.
  const mq = {
    matches: false,
    listeners: [],
    addEventListener(type, fn) { if (type === 'change') this.listeners.push(fn); },
    set(matches) { this.matches = matches; for (const fn of this.listeners) fn(); },
  };
  const window = { matchMedia: () => mq, addEventListener() {}, ClipAct };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../ui-device-parts.js'), 'utf8'),
    { UI, window, document, ClipAct, Date: { now: () => clock } }, { filename: 'shared/ui-device-parts.js' });

  const all = (n) => [n, ...n.children.flatMap(all)];
  const byText = (root, text) => all(root).find((n) => n.tag === 'button' && n.textContent === text);
  const action = (root, id, kind) => all(root).find((n) => n.tag === 'button' && n.dataset.hist === String(id) && n.dataset.act === kind);
  const card = (root, title) => all(root).find((n) => n.tag === 'card' && n.title === title);
  const size = (root, title, h) => { card(root, title).offsetHeight = h; };
  const lower = UI.deviceParts.lower(UI.row);
  const update = (history, { clipboard = {}, state = {} } = {}) => lower.update({
    notifs: { receive: true },
    ...state,
    clipboard: { enabled: true, history, historySize: history.length, ...clipboard },
    ui: { overview: {} },
  }, { devName: 'Phone' });
  const tick = () => { clock += 15000; };
  return { UI, now: () => clock, document, lower, update, tick, byText, action, card, size, mq, all, calls, created: () => created };
}

// A 15 s tick only changes the age, even when the incoming rows are fresh objects.
{
  const { document, lower, update, tick, byText, calls, all, created } = setup();
  update([{ historyId: 11, at: 1, dir: 'in', text: 'hello' }]);
  const before = byText(lower.el, 'Copy');
  assert.ok(before, 'the item has a Copy action');
  const hint = all(lower.el).find((n) => n.textContent === 'From Phone, now');
  const count = created();
  before.focus();
  tick();
  update([{ historyId: 11, at: 1, dir: 'in', text: 'hello' }]);
  const after = byText(lower.el, 'Copy');
  assert.equal(created(), count);
  assert.equal(hint.textContent, 'From Phone, 15 s ago');
  assert.equal(after, before, 'the same Copy stays in the page');
  assert.equal(document.activeElement, after, 'focus follows the surviving Copy action');
  after.onclick();
  assert.equal(calls.length, 1, 'and copies once');
  assert.equal(calls[0][0], 'copy');
  assert.equal(calls[0][1].id, 11, 'and copies the item that was focused');
}

// Notification history retains both the focused control and the original hint node.
{
  const { UI, now, document, tick, byText, all, created } = setup();
  UI.api.copyNotif = () => true;
  UI.switch = UI.select = () => ({ el: UI.el('input'), set() {} });
  UI.note = () => Object.assign(UI.el('div'), { set() {} });
  UI.describe = () => {};
  UI.row = () => Object.assign(UI.el('row'), { setHint() {} });
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../ui-history.js'), 'utf8'),
    { UI, I18n: { t: (s) => s }, Date: { now } });
  const card = UI.historyCard('notifs', { list: true });
  const update = () => card.update({ history: { save: false }, notifs: { history: [
    { id: 'one', at: 1, appName: 'Mail', copySession: 'session' },
  ] } });
  update();
  const copy = byText(card.el, 'Copy text');
  const hint = all(card.el).find((n) => n.textContent === 'Mail, now');
  copy.focus();
  const count = created();
  tick();
  update();
  assert.equal(created(), count);
  assert.equal(hint.textContent, 'Mail, 15 s ago');
  assert.equal(document.activeElement, copy);
  // The next tick still formats to the same age. Even an identical write replaces the text node.
  Object.defineProperty(hint, 'textContent', { value: hint.textContent, writable: false });
  tick();
  update();
  assert.equal(created(), count);
}

// The same for Open, and by item, not by position: a new item above keeps focus on its own row.
{
  const { document, lower, update, tick, byText, calls } = setup();
  update([{ historyId: 21, at: 1, dir: 'in', text: 'https://example.invalid/' }]);
  byText(lower.el, 'Open').focus();
  tick();
  update([{ historyId: 22, at: 2, dir: 'out', text: 'mail@example.invalid' }, { historyId: 21, at: 1, dir: 'in', text: 'https://example.invalid/' }]);
  const focused = document.activeElement;
  assert.ok(focused && focused.textContent === 'Open', 'the rebuilt Open keeps the focus');
  focused.onclick();
  assert.equal(calls.length, 1, 'and opens once');
  assert.equal(calls[0][0], 'open');
  assert.equal(calls[0][1].id, 21, 'and it opens the item that was focused, not the first row');
}

// A narrow-window change re-lays out the cards with no rebuild: the focused Copy's card moves to
// the single column, which detaches and re-inserts it, and the same Copy gets the focus back.
{
  const { document, lower, update, byText, mq } = setup();
  update([{ historyId: 11, at: 1, dir: 'in', text: 'hello' }]);
  const copy = byText(lower.el, 'Copy');
  copy.focus();
  mq.set(true);
  assert.equal(document.activeElement, copy, 'a narrow-only re-layout keeps the focused Copy');
}

// Two columns packed by height: notifications 180 px, clipboard 210 -> 140 as its second item
// leaves. Send files then moves to the other column, re-inserting the clipboard card, and the
// focused Copy of item 1 survives on the rebuilt list.
{
  const { document, lower, update, action, card, size } = setup();
  const one = { historyId: 1, at: 1, dir: 'in', text: 'one' };
  const two = { historyId: 2, at: 2, dir: 'out', text: 'two' };
  update([one, two]);
  size(lower.el, 'Latest notifications', 180);
  size(lower.el, 'Clipboard', 210);
  size(lower.el, 'Send files', 100);
  const before = action(lower.el, 1, 'copy');
  assert.ok(before, 'item 1 has a Copy action');
  const dropBefore = card(lower.el, 'Send files').parent;
  before.focus();
  size(lower.el, 'Clipboard', 140);
  update([one]);
  const after = action(lower.el, 1, 'copy');
  assert.ok(after && after !== before, 'the second item leaving rebuilt the list');
  assert.notEqual(card(lower.el, 'Send files').parent, dropBefore, 'Send files shifted column');
  assert.equal(document.activeElement, after, 'the surviving Copy of item 1 keeps the focus across the move');
}

// Guard: focus on a control beside the list (the notifications card) stays there.
{
  const { document, lower, update, tick, byText } = setup();
  update([{ historyId: 11, at: 1, dir: 'in', text: 'hello' }]);
  const seeAll = byText(lower.el, 'See all');
  assert.ok(seeAll, 'the notifications card has its action');
  seeAll.focus();
  tick();
  update([{ historyId: 11, at: 1, dir: 'in', text: 'hello' }]);
  assert.equal(document.activeElement, seeAll, 'a clipboard age update does not steal focus from a card beside it');
}

// Guard: focus outside the Overview stays where it is.
{
  const { document, lower, update, tick } = setup();
  update([{ historyId: 11, at: 1, dir: 'in', text: 'hello' }]);
  const outside = { focus() { document.activeElement = this; } };
  outside.focus();
  tick();
  update([{ historyId: 11, at: 1, dir: 'in', text: 'hello' }]);
  assert.equal(document.activeElement, outside, 'focus outside the page is untouched');
}

// The focused item left the list: nothing takes the focus.
{
  const { document, lower, update, tick, byText } = setup();
  update([{ historyId: 11, at: 1, dir: 'in', text: 'hello' }]);
  byText(lower.el, 'Copy').focus();
  tick();
  update([{ historyId: 12, at: 2, dir: 'in', text: 'other' }]);
  assert.equal(document.activeElement, null, 'a gone item leaves focus on the body, not on another row');
}

// The item stays but its Open is no longer offered (a picture): the focused action is gone too.
{
  const { document, lower, update, tick, byText } = setup();
  update([{ historyId: 21, at: 1, dir: 'in', text: 'https://example.invalid/' }]);
  byText(lower.el, 'Open').focus();
  tick();
  update([{ historyId: 21, at: 1, dir: 'in', text: 'https://example.invalid/', image: { copy: true, w: 2, h: 2 } }]);
  assert.equal(document.activeElement, null, 'a surviving item with no surviving Open does not move focus to Copy');
}

console.log('device-overview-focus: ages update in place and surviving Copy/Open actions keep focus');
