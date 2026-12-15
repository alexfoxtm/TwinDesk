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

// A press id: {on, id} is applied and echoed as pauseAck; a bare boolean still works and leaves
// the ack alone; the echoed id is bounded.
assert.equal(R.pauseAck(), null, 'nothing applied yet');
R.setPaused(true);
assert.equal(R.pauseAck(), null, 'a boolean request carries no id');
R.setPaused({ on: true, id: 'p1' });
assert.equal(R.isPaused(), true);
assert.equal(R.pauseAck(), 'p1', 'the applied id is echoed');
R.setPaused(false);
assert.equal(R.isPaused(), false, 'an older page’s boolean still pauses and resumes');
assert.equal(R.pauseAck(), 'p1', 'a boolean request leaves the ack as it was');
R.setPaused({ on: false, id: 'p2' });
assert.equal(R.pauseAck(), 'p2');
R.setPaused({ on: true, id: 'x'.repeat(200) });
assert.equal(R.pauseAck().length, 64, 'the echoed id is bounded');
R.setPaused(false);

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
const state = (paused, pauseAck = null) => ({
  notifs: {
    receive: true, style: 'twindesk', look: 'card', quiet: { on: true, from: '22:00', to: '07:00' },
    phoneApps: { 'com.quiet': { mode: 'quiet', name: 'Quiet' } },
    history: [{ app: 'com.other', appName: 'Other' }], historyIcons: {}, paused, pauseAck,
  },
});

card.update(state(false));
const pauseRow = rows.find((r) => r.label === 'Pause pop-ups');
const pauseBtn = pauseRow.controls[0];
const quietRow = rows.find((r) => r.label === 'Pause pop-ups on a schedule');
assert.equal(pauseBtn.textContent, 'Pause pop-ups');
assert.equal(quietRow.controls[0].value, true, 'the schedule’s switch is untouched');
assert.equal(rows.find((r) => r.label === 'Paused').hidden, false, 'the hours stay shown');

const pauseCalls = () => calls.filter((c) => c[0] === 'setNotifPause').map((c) => c[1]);
const lastPause = () => pauseCalls()[pauseCalls().length - 1];
pauseBtn.onclick();
assert.equal(pauseCalls().length, 1, 'the button asks for a pause, never a settings write');
assert.equal(lastPause().on, true);
assert.equal(typeof lastPause().id, 'string', 'the press carries an id');
assert.equal(pauseBtn.textContent, 'Resume pop-ups');

// The process applied it and echoes the id: that is the confirmation.
card.update(state(true, lastPause().id));
assert.equal(pauseBtn.textContent, 'Resume pop-ups', 'the card follows the process');
assert.equal(quietRow.controls[0].value, true, 'pausing leaves the schedule’s switch on');
assert.equal(rows.filter((r) => r.label === 'Other').length, 1, 'the app rows are not rebuilt');
pauseBtn.onclick();
assert.equal(lastPause().on, false, 'and resumes with the same button');

// A press is held until the process echoes its id. A redraw that still carries an older answer
// (a push already in flight, the 15-second repaint) is ignored, not applied.
card.update(state(false));
pauseBtn.onclick();                 // Pause
const first = lastPause().id;
pauseBtn.onclick();                 // Resume, before any ack: the later press wins
const latest = lastPause().id;
assert.notEqual(first, latest, 'each press has its own id');
assert.equal(pauseBtn.textContent, 'Pause pop-ups');
card.update(state(true, first));    // the stale answer of the first press
assert.equal(pauseBtn.textContent, 'Pause pop-ups', 'a prior press’s ack does not undo the latest');
card.update(state(false, latest));  // the latest press is confirmed
assert.equal(pauseBtn.textContent, 'Pause pop-ups', 'the latest ack settles it');

// A foreign id is another view’s press, or the process’s own change: it is the truth.
pauseBtn.onclick();                 // Pause
card.update(state(true, 'another-view'));
assert.equal(pauseBtn.textContent, 'Resume pop-ups', 'a foreign ack is followed');

// Leaving the button ends the guard even with no redraw in between; a refocus does not revive it.
pauseBtn.onclick();                 // Resume
assert.equal(pauseBtn.textContent, 'Pause pop-ups');
pauseBtn.focus();
pauseBtn.blur();
pauseBtn.focus();
card.update(state(true));           // the process is paused, and the guard is gone
assert.equal(pauseBtn.textContent, 'Resume pop-ups', 'a blur ends the press');

// Once the latest press is confirmed, the process wins again.
pauseBtn.onclick();                 // Pause
card.update(state(true, lastPause().id));
assert.equal(pauseBtn.textContent, 'Resume pop-ups');
card.update(state(false, 'later'));
assert.equal(pauseBtn.textContent, 'Pause pop-ups', 'a later process change wins after the press');

// Both views echo the ack, and both IPC handlers take a boolean or {on, id}.
const src = (file) => fs.readFileSync(path.join(__dirname, '..', '..', file), 'utf8');
for (const file of ['mac/notifs.js', 'mac/mesh/notifs.js']) {
  assert.match(src(file), /pauseAck: pauseAck\(\)/, `${file} echoes the pause ack in its view`);
}
for (const file of ['mac/ipc.js', 'mac/mesh/ipc.js']) {
  assert.match(src(file), /setNotifPause\(v\)\s*\{\s*require\('[^']*shared\/notifrules\.js'\)\.setPaused\(v\);/, `${file} accepts a boolean or {on, id}`);
}

console.log('notif-pause ok');
