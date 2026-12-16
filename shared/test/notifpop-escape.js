// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/notifpop-page.js + preload-notifpop.js + notifpop.js: Escape on an empty Reply ends the
// typing protection and re-arms the timer, so three cancelled Replies do not pin every window and
// drop every new pop-up; a non-empty draft keeps its protection. Also the Reply field's name: the
// translated Reply and the app alone, never the device, the notification's title or text, and
// plain Reply when no app is shown even if a device is. The page, the preload and the manager are
// the real scripts, with a synthetic DOM, window, IPC and a controlled clock (no real message,
// timer, device or input), so a re-armed timer is proven by the stub window's closed flag, not
// only by the entry leaving pop.wins.
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const Module = require('module');

const ROOT = path.join(__dirname, '..');
const handlers = {};
const windows = [];
const replies = [];

const tick = () => new Promise((resolve) => setImmediate(resolve));

// The manager's SHOW_MS (shared/notifpop.js): a pop-up closes this long after it last changed.
const SHOW_MS = 7000;

// The page has no i18n runtime here, so t() shows the English source: the expired notice must
// point at the next notification, never suggest that the kept draft can send to the expired offer.
const EXPIRED_NOTICE = 'This notification expired. Reply from the next notification.';

// The manager's own timers run on a controlled clock, so advancing time fires what is due in
// order. A truthy handle only says a timer was once set; this proves the window actually closes,
// and that a mutant which skips the re-arm leaves it open.
function makeClock() {
  let now = 0;
  let seq = 0;
  const timers = new Map();
  return {
    setTimeout(fn, ms) { const id = ++seq; timers.set(id, { id, fn, at: now + (Number(ms) || 0) }); return id; },
    clearTimeout(id) { timers.delete(id); },
    advance(ms) {
      const target = now + ms;
      for (;;) {
        const due = [...timers.values()].filter((t) => t.at <= target).sort((a, b) => a.at - b.at || a.id - b.id)[0];
        if (!due) break;
        timers.delete(due.id);
        now = due.at;
        due.fn();
      }
      now = target;
    },
    pending() { return timers.size; },
  };
}

function makeElement(tag) {
  const listeners = {};
  const el = {
    tag, style: {}, textContent: '', hidden: false, value: '', disabled: false, src: '', children: [],
    classList: {
      _s: new Set(),
      add(c) { this._s.add(c); },
      remove(c) { this._s.delete(c); },
      toggle(c, on) { const want = on === undefined ? !this._s.has(c) : !!on; if (want) this._s.add(c); else this._s.delete(c); return want; },
      contains(c) { return this._s.has(c); },
    },
    attrs: {},
    getAttribute(name) { return name in el.attrs ? el.attrs[name] : name === 'src' ? el.src : null; },
    setAttribute(name, v) { el.attrs[name] = v; if (name === 'src') el.src = v; },
    replaceChildren(...kids) { el.children = kids; },
    appendChild(kid) { el.children.push(kid); return kid; },
    addEventListener(type, fn) { (listeners[type] = listeners[type] || []).push(fn); },
    dispatch(type, ev) { for (const fn of listeners[type] || []) fn(ev); },
    focus() { el.focused = (el.focused || 0) + 1; },
    getBoundingClientRect() { return { height: 120 }; },
  };
  return el;
}

const IDS = ['icon', 'app', 'time', 'avatar', 'title', 'body', 'pic', 'live', 'fill', 'pct', 'buttons',
  'replyRow', 'notice', 'send', 'replyBox', 'main', 'x', 'card'];

function makeDocument() {
  const els = {};
  for (const id of IDS) els[id] = makeElement('div');
  const body = makeElement('body');
  const listeners = {};
  return {
    els, body,
    getElementById(id) { return els[id] || (els[id] = makeElement('div')); },
    createElement(tag) { return makeElement(tag); },
    addEventListener(type, fn) { (listeners[type] = listeners[type] || []).push(fn); },
    dispatch(type, ev) { for (const fn of listeners[type] || []) fn(ev); },
  };
}

// One real preload and one real page per window, wired to that window's webContents.
function openRenderer(win) {
  const wc = win.webContents;
  const ipcRenderer = {
    send(channel, ...args) { const h = handlers[channel]; if (h) h({ sender: wc }, ...args); },
    invoke(channel, ...args) { return Promise.resolve().then(() => (handlers[channel] ? handlers[channel]({ sender: wc }, ...args) : undefined)); },
    on(channel, fn) { (wc.listeners[channel] = wc.listeners[channel] || []).push(fn); },
  };
  const preloadWindow = {};
  const contextBridge = { exposeInMainWorld(name, api) { preloadWindow[name] = api; } };
  const electron = { contextBridge, ipcRenderer };
  const preloadSrc = fs.readFileSync(path.join(ROOT, 'preload-notifpop.js'), 'utf8');
  new Function('require', 'window', preloadSrc)((n) => (n === 'electron' ? electron : require(n)), preloadWindow);

  const document = makeDocument();
  const window = { notifpop: preloadWindow.notifpop };
  const pageSrc = fs.readFileSync(path.join(ROOT, 'notifpop-page.js'), 'utf8');
  new Function('window', 'document', 'location', 'requestAnimationFrame', 'setInterval', 'setTimeout', pageSrc)(
    window, document, { search: '' }, (fn) => fn(), () => 0, (fn) => { fn(); return 0; });
  win.page = { document, window };
}

class BrowserWindow {
  constructor() {
    this.webContents = {
      listeners: {},
      send(channel, payload) { for (const fn of this.listeners[channel] || []) fn({}, payload); },
      on(channel, fn) { (this.listeners[channel] = this.listeners[channel] || []).push(fn); },
      focus() {},
    };
    this.closed = false;
    windows.push(this);
  }
  setAlwaysOnTop() {} setVisibleOnAllWorkspaces() {} on() {} setBounds() {} showInactive() {}
  setFocusable() {} focus() {}
  loadFile() { openRenderer(this); }
  close() { this.closed = true; }
  isDestroyed() { return false; }
}

const electron = {
  ipcMain: { handle: (n, f) => { handlers[n] = f; }, on: (n, f) => { handlers[n] = f; } },
  BrowserWindow, nativeTheme: {},
  screen: { getPrimaryDisplay: () => ({ workArea: { x: 0, y: 0, width: 1000, height: 800 } }) },
};
const load = Module._load;
Module._load = function (request, ...rest) { return request === 'electron' ? electron : load.call(this, request, ...rest); };
const clock = makeClock();
const realSetTimeout = global.setTimeout;
const realClearTimeout = global.clearTimeout;
global.setTimeout = clock.setTimeout;
global.clearTimeout = clock.clearTimeout;
const { NotifPop } = require('../notifpop.js');

const item = (id) => ({ id, app: 'com.fixture', title: id, reply: true });
const winOf = (pop, id) => pop.wins.find((w) => w.id === id);
const pageOf = (pop, id) => windows.find((x) => x.page && pop.wins.some((w) => w.win === x && w.id === id)).page;

function fresh() {
  windows.length = 0;
  replies.length = 0;
  return new NotifPop({ reply: (item, text) => { replies.push({ item, text }); return true; } });
}
function clickReply(pop, id) {
  const page = pageOf(pop, id);
  const button = page.document.els.buttons.children.find((b) => b.textContent === 'Reply');
  assert.ok(button, `Reply is offered for ${id}`);
  button.onclick({ stopPropagation() {} });
  return page;
}
function escape(page) {
  page.document.els.replyBox.dispatch('keydown', { key: 'Escape' });
}

// Three Replies opened and cancelled empty: each window stops being a draft, so a new pop-up opens,
// and each re-armed timer really closes its window when its time comes.
(async () => {
  {
    const pop = fresh();
    for (const id of ['A', 'B', 'C']) pop.show(item(id));
    await tick();
    for (const id of ['A', 'B', 'C']) {
      const page = clickReply(pop, id);
      page.document.els.replyBox.value = '';
      escape(page);
      assert.strictEqual(winOf(pop, id).typing, false, `${id}: an empty cancelled Reply ends typing`);
      assert.ok(winOf(pop, id).timer, `${id}: the close timer is re-armed`);
    }
    assert.ok(clock.pending() >= 3, 'every cancelled Reply holds a live timer');
    const aWin = winOf(pop, 'A').win;
    const d = pop.show(item('D'));
    assert.ok(d, 'a new distinct pop-up opens after three cancelled empty Replies');
    assert.strictEqual(pop.wins.length, 3, 'the cap still holds');
    assert.ok(pop.wins.some((w) => w.id === 'D'), 'D is the newest window');
    assert.strictEqual(aWin.closed, true, 'the cap closes A’s window, not just its entry');
    const survivors = ['B', 'C', 'D'].map((id) => [id, winOf(pop, id).win]);
    clock.advance(SHOW_MS - 1);
    assert.strictEqual(pop.wins.length, 3, 'no cancelled Reply closes before its time');
    for (const [id, win] of survivors) assert.strictEqual(win.closed, false, `${id}: its window is still open before its time`);
    clock.advance(1);
    assert.strictEqual(pop.wins.length, 0, 'each cancelled Reply closes on its re-armed timer');
    for (const [id, win] of survivors) assert.strictEqual(win.closed, true, `${id}: its window really closed, not just its entry removed`);
    pop.closeAll();
  }

  // A non-empty draft keeps its protection and its words when Escape hides the Reply row, and
  // time passing does not close it while the others do.
  {
    const pop = fresh();
    for (const id of ['A', 'B', 'C']) pop.show(item(id));
    await tick();
    const page = clickReply(pop, 'A');
    page.document.els.replyBox.value = 'half a thought';
    escape(page);
    assert.strictEqual(winOf(pop, 'A').typing, true, 'a non-empty draft stays typing');
    assert.strictEqual(page.document.els.replyBox.value, 'half a thought', 'the draft words stay');
    const aWin = winOf(pop, 'A').win;
    pop.show(item('D'));
    assert.ok(pop.wins.some((w) => w.id === 'A'), 'the draft is not closed to make room');
    clock.advance(SHOW_MS);
    assert.ok(pop.wins.some((w) => w.id === 'A'), 'the draft outlives the other windows’ timers');
    assert.strictEqual(aWin.closed, false, 'the draft’s window is not closed by the others’ timers');
    pop.closeAll();
  }

  // An offer that expired while typing still keeps its window until Escape ends the empty Reply,
  // and then closes on its own timer rather than being pinned forever.
  {
    const pop = fresh();
    pop.show(item('A'));
    await tick();
    const page = clickReply(pop, 'A');
    const aWin = winOf(pop, 'A').win;
    pop.gone('A');
    assert.strictEqual(winOf(pop, 'A').expired, true, 'the offer expired but the draft window stays');
    assert.strictEqual(aWin.closed, false, 'the expired draft’s window stays while typing');
    assert.strictEqual(page.document.els.notice.textContent, EXPIRED_NOTICE, 'without a draft: the notice points at the next notification');
    assert.strictEqual(page.document.els.send.disabled, true, 'an expired offer cannot send');
    page.document.els.replyBox.value = 'half a thought';
    escape(page);
    assert.strictEqual(page.document.els.notice.textContent, EXPIRED_NOTICE, 'with a kept draft: the same notice, not a promise to resend it');
    assert.strictEqual(page.document.els.send.disabled, true, 'the kept draft cannot send to the expired offer');
    assert.strictEqual(page.document.els.replyBox.value, 'half a thought', 'the draft words stay');
    page.document.els.replyBox.value = '';
    escape(page);
    assert.strictEqual(winOf(pop, 'A').typing, false, 'the expired draft stops typing');
    assert.ok(winOf(pop, 'A').timer, 'the expired window is armed to close');
    clock.advance(SHOW_MS);
    assert.strictEqual(winOf(pop, 'A'), undefined, 'the expired window closes on its timer');
    assert.strictEqual(aWin.closed, true, 'the expired window really closed, not just its entry removed');
    pop.closeAll();
  }

  // A non-empty draft Escape hid is still reachable after its offer expires: the Reply row comes
  // back with its words, Send is refused, and Enter sends nothing. It does not take focus.
  {
    const pop = fresh();
    pop.show(item('A'));
    await tick();
    const page = clickReply(pop, 'A');
    const box = page.document.els.replyBox;
    const asked = [];
    const realReply = page.window.notifpop.reply;
    page.window.notifpop.reply = (text) => { asked.push(text); return realReply(text); };
    box.value = 'half a thought';
    escape(page);
    assert.strictEqual(page.document.els.replyRow.hidden, true, 'Escape hides the draft row');
    const focused = box.focused;
    pop.gone('A');
    assert.strictEqual(winOf(pop, 'A').expired, true, 'the offer expired');
    assert.strictEqual(page.document.els.replyRow.hidden, false, 'the draft row comes back after expiry');
    assert.strictEqual(box.value, 'half a thought', 'with the draft words');
    assert.strictEqual(page.document.els.send.disabled, true, 'an expired offer cannot be sent');
    page.document.els.replyRow.onsubmit({ preventDefault() {} });
    assert.strictEqual(asked.length, 0, 'the page does not even ask to send an expired draft');
    assert.strictEqual(replies.length, 0, 'submitting an expired draft sends nothing');
    assert.strictEqual(box.focused, focused, 'coming back does not take focus');
    assert.strictEqual(winOf(pop, 'A').typing, true, 'the draft is still protected');
    pop.closeAll();
  }

  // A different offer reusing the ID gets its own window: the draft stays on the old, expired one,
  // readable but unsendable, never retargeted to the replacement.
  {
    const pop = fresh();
    pop.show({ ...item('A'), replySession: 'offer-a' });
    await tick();
    const page = clickReply(pop, 'A');
    page.document.els.replyBox.value = 'half a thought';
    escape(page);
    pop.gone('A');
    pop.show({ ...item('A'), replySession: 'offer-b', body: 'replacement' });
    assert.strictEqual(pop.wins.filter((w) => w.id === 'A').length, 2, 'the replacement is its own window');
    assert.strictEqual(page.document.els.replyRow.hidden, false, 'the old draft is still reachable');
    assert.strictEqual(page.document.els.replyBox.value, 'half a thought', 'with its own words');
    assert.strictEqual(page.document.els.send.disabled, true, 'a replaced offer cannot be sent');
    page.document.els.replyRow.onsubmit({ preventDefault() {} });
    assert.strictEqual(replies.length, 0, 'the draft never sends to the replacement');
    pop.closeAll();
  }

  // The same offer shown again is no longer expired: its draft is still there and can be sent.
  {
    const pop = fresh();
    pop.show(item('A'));
    await tick();
    const page = clickReply(pop, 'A');
    page.document.els.replyBox.value = 'half a thought';
    escape(page);
    pop.gone('A');
    pop.show(item('A'));
    assert.strictEqual(page.document.els.replyRow.hidden, true, 'a live offer hides the Escape-hidden row again');
    assert.strictEqual(page.document.els.send.disabled, false, 'a re-shown offer can be sent');
    clickReply(pop, 'A');
    page.document.els.replyRow.onsubmit({ preventDefault() {} });
    assert.deepStrictEqual(replies.map((r) => r.text), ['half a thought'], 'the kept draft sends to the same offer');
    pop.closeAll();
  }

  // The Reply field is named by the translated Reply and the app alone, never the device or the
  // notification's title or text; with no app shown, the plain translated Reply stays even when a
  // device is. The displayed app line keeps the device.
  {
    const pop = fresh();
    pop.show({ id: 'N', app: 'com.whatsapp', appName: 'WhatsApp', title: 'Fixture title', body: 'Fixture body', reply: true }, { from: 'Pixel 9' });
    await tick();
    const page = clickReply(pop, 'N');
    const box = page.document.els.replyBox;
    assert.strictEqual(page.document.els.app.textContent, 'WhatsApp · Pixel 9', 'the app line still shows the app and the device');
    assert.strictEqual(box.getAttribute('aria-label'), 'Reply · WhatsApp', 'the field is named by Reply and the app, not the device');
    for (const leak of ['Pixel 9', 'Fixture title', 'Fixture body']) {
      assert.ok(!box.getAttribute('aria-label').includes(leak), `the name never carries the ${leak}`);
    }
    // An in-place update renames the field with the app it now shows.
    pop.show({ id: 'N', app: 'com.whatsapp', appName: 'WhatsApp Business', title: 'Fixture title', reply: true });
    assert.strictEqual(page.document.els.app.textContent, 'WhatsApp Business · Pixel 9', 'the app line follows the update');
    assert.strictEqual(box.getAttribute('aria-label'), 'Reply · WhatsApp Business', 'the name follows the app');
    pop.closeAll();
  }
  {
    const pop = fresh();
    pop.show({ id: 'N', title: 'Fixture title', reply: true }, { from: 'Pixel 9' });
    await tick();
    const page = clickReply(pop, 'N');
    assert.strictEqual(page.document.els.app.textContent, 'Pixel 9', 'the app line shows the device alone');
    assert.strictEqual(page.document.els.replyBox.getAttribute('aria-label'), 'Reply', 'no app shown: the plain translated Reply remains, without the device');
    pop.closeAll();
  }
  {
    const pop = fresh();
    pop.show({ id: 'N', title: 'Fixture title', reply: true });
    await tick();
    const page = clickReply(pop, 'N');
    assert.strictEqual(page.document.els.replyBox.getAttribute('aria-label'), 'Reply', 'no app shown: the plain translated Reply remains');
    pop.closeAll();
  }

  global.setTimeout = realSetTimeout;
  global.clearTimeout = realClearTimeout;
  Module._load = load;
  console.log('notifpop escape ok');
})();
