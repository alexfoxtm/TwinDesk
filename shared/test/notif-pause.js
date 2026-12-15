// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The session-only pause (Notifications › Showing here): pop-ups stop, but the list, Messages,
// Hide, each app's choice and the saved quiet schedule stay exactly as they are, and nothing is
// ever saved. The card's button asks the Mac process; a restart starts unpaused.
// Run: node shared/test/notif-pause.js
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const R = require('../notifrules.js');
const { present } = require('../notifacts.js');

const noon = new Date(2026, 0, 1, 12, 0);
const cfg = R.saved({
  quiet: { on: true, from: '22:00', to: '07:00' },
  phoneApps: { 'com.quiet': { mode: 'quiet', name: 'Quiet' }, 'com.hidden': { mode: 'hide', name: 'Hidden' } },
});
const plain = { app: 'com.plain' };

assert.equal(R.modeOf(cfg, plain, noon), 'show', 'unpaused: a pop-up as before');
R.setPaused(true);
assert.equal(R.isPaused(), true);
assert.equal(R.modeOf(cfg, plain, noon), 'quiet', 'paused: the list only');
assert.equal(R.modeOf(cfg, { app: 'com.hidden' }, noon), 'hide', 'Hide stays Hide');
assert.equal(R.modeOf(cfg, { app: 'com.quiet' }, noon), 'quiet', 'an app set to No pop-ups stays that way');
assert.equal(R.modeOf({ ...cfg, quiet: { on: true, from: '12:00', to: '13:00' } }, plain, noon), 'quiet', 'the schedule still applies');
assert.deepEqual(cfg.quiet, { on: true, from: '22:00', to: '07:00' }, 'pause never rewrites the schedule');

// It is not a setting: the page's change and the saved file both drop it.
assert.deepEqual(R.clean({ paused: true }, cfg), {}, 'clean() never carries a pause');
assert.deepEqual(R.saved({ paused: true }), {
  style: '', look: 'card', otpCopy: false, takeAll: false,
  quiet: { on: false, from: '22:00', to: '07:00' }, phoneApps: {}, fromApps: {},
}, 'saved() never carries a pause');

// What a paused notification gets: no pop-up (none, not hidden), and no change to the item.
const n = { cfg: R.saved({ style: 'twindesk' }), copyOtp() {}, emit() {} };
const item = { id: '1', app: 'com.plain' };
assert.equal(present(n, item, plain, {}), 'none', 'paused: no pop-up');
assert.deepEqual(item, { id: '1', app: 'com.plain' }, 'the item is left alone');
R.setPaused(false);
assert.equal(present(n, item, plain, {}), 'native', 'resumed: it shows again (the system’s under plain node)');
assert.equal(R.isPaused(), false, 'resume clears the flag');

// The card itself: the pause button is an action, not a saved switch.
// A small DOM with keyboard focus: focus()/blur() move document.activeElement, and a
// replaceChildren that takes the focused node out drops it back to the body (as a browser does).
const document = { activeElement: null };
const inside = (node, root) => {
  for (let cur = node; cur; cur = cur.parentNode) if (cur === root) return true;
  return false;
};
function node(tag, props = {}, children = []) {
  const n = {
    tag, children: [], parentNode: null, hidden: false, textContent: '', value: '', listeners: {},
    classList: { add() {}, remove() {}, toggle() {} },
    setAttribute() {},
    addEventListener(type, fn) { this.listeners[type] = fn; },
    append(...xs) {
      for (const x of xs) {
        if (x == null || x === false) continue;
        if (x && typeof x === 'object') x.parentNode = n;
        n.children.push(x);
      }
    },
    prepend(...xs) {
      const keep = xs.filter((x) => x != null && x !== false);
      for (const x of keep) if (x && typeof x === 'object') x.parentNode = n;
      n.children.unshift(...keep);
    },
    replaceChildren(...xs) {
      for (const c of n.children) if (document.activeElement && inside(document.activeElement, c)) document.activeElement = document.body;
      n.children = [];
      n.append(...xs);
    },
    focus() { document.activeElement = n; },
    blur() {
      if (document.activeElement !== n) return;
      document.activeElement = document.body;
      if (n.listeners.blur) n.listeners.blur();
    },
    contains(other) { return inside(other, n); },
  };
  Object.assign(n, props);
  for (const c of children.filter(Boolean)) n.append(c);
  return n;
}
document.body = node('body');
document.activeElement = document.body;

const calls = [];
const rows = [];
const UI = {
  api: { setNotifs: (p) => calls.push(['setNotifs', p]), setNotifPause: (v) => calls.push(['setNotifPause', v]) },
  el: (tag, props, children) => node(tag, props, children),
  button: (label, onClick, cls) => node('button', { textContent: label, onclick: onClick, cls }),
  switch: (onChange) => ({ el: node('input'), set(v) { this.value = v; }, onChange }),
  segmented: (options, onChange) => ({ el: node('div'), options, set(v) { this.value = v; }, onChange }),
  row(label, hint, controls = []) {
    const r = node('div', { label, hint, controls });
    r.setHint = (text) => { r.hint = text; };
    rows.push(r);
    return r;
  },
  card(title, list) { const c = node('div', { title }); c.children = list; return c; },
  avatar: (name) => node('span', { textContent: name }),
};
const navigator = { platform: 'MacIntel', userAgent: 'Macintosh' };
const I18n = { t: (s) => s };

vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../ui-notifrules.js'), 'utf8'), { UI, I18n, document, navigator });
const card = UI.notifShowCard();
const state = (paused) => ({
  notifs: {
    receive: true, style: 'twindesk', look: 'card', quiet: { on: true, from: '22:00', to: '07:00' },
    phoneApps: { 'com.quiet': { mode: 'quiet', name: 'Quiet' } },
    history: [{ app: 'com.other', appName: 'Other' }], historyIcons: {}, paused,
  },
});

card.update(state(false));
const pauseRow = rows.find((r) => r.label === 'Pause pop-ups');
const pauseBtn = pauseRow.controls[0];
const quietRow = rows.find((r) => r.label === 'Pause pop-ups on a schedule');
assert.equal(pauseBtn.textContent, 'Pause pop-ups');
assert.equal(quietRow.controls[0].value, true, 'the schedule’s switch is untouched');
assert.equal(rows.find((r) => r.label === 'Paused').hidden, false, 'the hours stay shown');

pauseBtn.onclick();
assert.deepEqual(calls, [['setNotifPause', true]], 'the button asks for a pause, never a settings write');
assert.equal(pauseBtn.textContent, 'Resume pop-ups');

card.update(state(true));
assert.equal(pauseBtn.textContent, 'Resume pop-ups', 'the card follows the process');
assert.equal(quietRow.controls[0].value, true, 'pausing leaves the schedule’s switch on');
assert.equal(rows.filter((r) => r.label === 'Other').length, 1, 'the app rows are not rebuilt');
pauseBtn.onclick();
assert.deepEqual(calls, [['setNotifPause', true], ['setNotifPause', false]], 'and resumes with the same button');

// Keyboard: activating the button keeps the focus. While that press is unconfirmed, a redraw
// that still carries the state from before it (a push already in flight, the 15-second repaint)
// does not undo the answer the person gave; the focus leaving or the process confirming it ends
// that guard, so the process is the truth again.
card.update(state(false));
pauseBtn.focus();
assert.equal(document.activeElement, pauseBtn, 'the button takes the keyboard focus');
pauseBtn.onclick();
assert.equal(document.activeElement, pauseBtn, 'activating it keeps the focus');
assert.equal(pauseBtn.textContent, 'Resume pop-ups');
card.update(state(false)); // the older state, again
assert.equal(pauseBtn.textContent, 'Resume pop-ups', 'an unconfirmed press is not undone by a stale redraw');

// A blur ends the guard even when no redraw arrives while the button is away. Otherwise coming
// back re-arms it for a press the person already left, and the stale answer outlives the press.
pauseBtn.blur();
pauseBtn.focus();
card.update(state(false)); // stale, from before the press
assert.equal(pauseBtn.textContent, 'Pause pop-ups', 'a refocus does not revive an ended press');

// The guard used to follow the focus alone: leave the button, let a stale redraw arrive, come
// back - it then ignored the process's real answers, and the next press sent the same pause.
pauseBtn.blur();
card.update(state(false)); // stale, from before the press; the focus is gone
assert.equal(pauseBtn.textContent, 'Pause pop-ups', 'with the focus gone, the process is the truth');
pauseBtn.focus();
card.update(state(true)); // the process really is paused
card.update(state(true)); // and says it twice
assert.equal(pauseBtn.textContent, 'Resume pop-ups', 'a refocused button follows the process');
pauseBtn.onclick();
assert.deepEqual(calls.slice(-1), [['setNotifPause', false]], 'so the next press resumes, not pauses again');

// Confirmed, the guard is over even while the button keeps the focus.
card.update(state(false)); // confirms the Resume just sent
assert.equal(pauseBtn.textContent, 'Pause pop-ups');
pauseBtn.onclick(); // Pause
card.update(state(true)); // the process agrees
assert.equal(pauseBtn.textContent, 'Resume pop-ups');
card.update(state(false)); // a later change from the process
assert.equal(pauseBtn.textContent, 'Pause pop-ups', 'once confirmed, the process wins again');

console.log('notif-pause ok');
