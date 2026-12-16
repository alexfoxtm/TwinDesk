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
function node(tag, props = {}, children = []) {
  const n = {
    tag, children: [], hidden: false, textContent: '', value: '', listeners: {}, attrs: {},
    classList: { add() {}, remove() {}, toggle() {} },
    setAttribute(k, v) { this.attrs[k] = v; },
    addEventListener(type, fn) { this.listeners[type] = fn; },
    append(...xs) { this.children.push(...xs); },
    prepend(...xs) { this.children.unshift(...xs); },
    replaceChildren(...xs) { this.children = xs; },
  };
  Object.assign(n, props);
  n.children = children.filter(Boolean);
  return n;
}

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
const document = { activeElement: null };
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
// Each app's Show / No pop-ups / Hide group is named by that app's own label, as the row shows
// it: the name is an app name, so it is never translated.
for (const name of ['Quiet', 'Other']) {
  const appRow = rows.find((r) => r.label === name);
  assert.equal(appRow.controls[0].attrs['aria-label'], name, `the group of ${name} is named by the app`);
}
// The two top-level appearance groups are named by the translated label their row shows: here
// I18n.t echoes the English source, so each name is exactly the row's own label.
for (const label of ['Pop-ups', 'Look']) {
  const groupRow = rows.find((r) => r.label === label);
  assert.equal(groupRow.controls[0].attrs['aria-label'], label, `the ${label} group is named by its row`);
}

pauseBtn.onclick();
assert.deepEqual(calls, [['setNotifPause', true]], 'the button asks for a pause, never a settings write');
assert.equal(pauseBtn.textContent, 'Resume pop-ups');

card.update(state(true));
assert.equal(pauseBtn.textContent, 'Resume pop-ups', 'the card follows the process');
assert.equal(quietRow.controls[0].value, true, 'pausing leaves the schedule’s switch on');
assert.equal(rows.filter((r) => r.label === 'Other').length, 1, 'the app rows are not rebuilt');
pauseBtn.onclick();
assert.deepEqual(calls, [['setNotifPause', true], ['setNotifPause', false]], 'and resumes with the same button');

console.log('notif-pause ok');
