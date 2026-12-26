// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The update page (shared/ui-updater-modal.js) with synthetic release objects: the version it
// names is the release's own, the version it says you have is the installed one, and neither is
// made up when the metadata lacks it. Release notes are formatted by the page's own parser:
// a long body stays whole, an empty or missing one says so, and HTML is shown as text.
// No DOM library, no Electron, no network: a fake document runs the real page script.
'use strict';

const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { runInNewContext } = require('node:vm');
const { join } = require('node:path');

let activeElement = null;

function el(tag) {
  return {
    tag, className: '', hidden: false, disabled: false, inert: false, title: '', textContent: '', innerHTML: '',
    attrs: {}, children: [], parent: null, lastFocus: null, focusCount: 0,
    scrollHeight: 0, clientHeight: 0, scrollWidth: 0, clientWidth: 0,
    setAttribute(k, v) { this.attrs[k] = v; },
    getAttribute(k) { return this.attrs[k]; },
    append(...items) { for (const item of items) { item.parent = this; this.children.push(item); } },
    insertBefore(node, before) {
      const i = this.children.indexOf(before);
      this.children.splice(i < 0 ? this.children.length : i, 0, node);
      node.parent = this;
    },
    remove() {
      if (!this.parent) return;
      const i = this.parent.children.indexOf(this);
      if (i >= 0) this.parent.children.splice(i, 1);
      this.parent = null;
    },
    contains(other) {
      for (let node = other; node; node = node.parent) if (node === this) return true;
      return false;
    },
    matches(selector) {
      return selector.split(',').map((s) => s.trim()).some((s) => {
        const m = s.match(/^\[([^=\]]+)(?:="([^"]*)")?\]$/);
        if (!m) return this.tag.toUpperCase() === s.toUpperCase();
        const name = m[1];
        const value = this.attrs[name];
        if (m[2] !== undefined) return value === m[2];
        if (value !== undefined) return true;
        // As in a browser, the hidden and inert properties reflect their attributes,
        // so closest('[hidden], [inert]') sees a property set by the page, not only one
        // written with setAttribute.
        if (name === 'hidden') return this.hidden === true;
        if (name === 'inert') return this.inert === true;
        return false;
      });
    },
    closest(selector) {
      for (let node = this; node; node = node.parent) if (node.matches(selector)) return node;
      return null;
    },
    get isConnected() {
      let node = this;
      while (node.parent) node = node.parent;
      return node === body;
    },
    getClientRects() { return this.hidden ? [] : [{}]; },
    focus(options) { this.focusCount += 1; activeElement = this; this.lastFocus = options || null; },
    blur() { if (activeElement === this) activeElement = null; },
    get firstElementChild() { return this.children[0] || null; },
    querySelectorAll(selector) {
      const want = selector.toUpperCase();
      const found = [];
      const walk = (node) => {
        for (const child of node.children) {
          if (String(child.tag).toUpperCase() === want) found.push(child);
          walk(child);
        }
      };
      walk(this);
      return found;
    },
  };
}

const content = el('main');
const body = el('body');
const listeners = {};
const document = {
  readyState: 'complete',
  body,
  createElement: (tag) => el(tag),
  getElementById: (id) => (id === 'content' ? content : null),
  get activeElement() { return activeElement; },
  contains: (node) => body.contains(node),
  addEventListener(type, fn) { (listeners[type] = listeners[type] || []).push(fn); },
};
const window = { addEventListener() {} };

runInNewContext(readFileSync(join(__dirname, '..', 'ui-updater-modal.js'), 'utf8'), { window, document });
const modal = window.UpdaterModal;
assert.ok(modal, 'the page script publishes its modal');
const refs = () => document.body.children[0]._refs;

// A release that names its version and has notes: both versions are the real ones, apart.
modal.show({
  latest: '3.3.4-172', current: '3.3.4-168',
  releaseNotes: '## What changed\n- Cursor portals by @alex in #204',
});
let r = refs();
assert.equal(r.pillNew.textContent, 'v3.3.4-172', 'the release keeps its own version and build');
assert.equal(r.pillCur.textContent, 'Current: v3.3.4-168', 'the installed version and build are their own fact');
assert.equal(r.pillCur.hidden, false);
assert.equal(r.title.textContent, 'TwinDesk 3.3.4-172 is available');
assert.match(r.notesBox.innerHTML, /<h4 class="updater-heading">What changed<\/h4>/);
assert.match(r.notesBox.innerHTML, /<span class="updater-issue">#204<\/span>/);

// No version named: no version is invented (no v, no 0), and no installed one is shown.
modal.show({ releaseNotes: '' });
r = refs();
assert.equal(r.pillNew.textContent, 'New Version', 'a nameless release says so instead of a made-up version');
assert.equal(r.pillCur.textContent, '', 'nothing is claimed about the installed version');
assert.equal(r.pillCur.hidden, true);
for (const shown of [r.title.textContent, r.pillNew.textContent]) assert.doesNotMatch(shown, /v?undefined|v?null|v?0\b|NaN/);

// Release notes: a long body stays whole, an empty or missing one says so, HTML is text.
const long = '## Changes\n' + Array.from({ length: 80 }, (_, i) => `- item ${i} by @u in #${i}`).join('\n');
modal.show({ latest: '3.3.5-1', current: '3.3.4-168', releaseNotes: long });
const longHtml = refs().notesBox.innerHTML;
assert.equal((longHtml.match(/<li>/g) || []).length, 80, 'every line of a long body is rendered');

for (const releaseNotes of ['', '   \n ', undefined, null]) {
  modal.show({ latest: '3.3.5-1', releaseNotes });
  assert.match(refs().notesBox.innerHTML, /No release notes provided for this version\./, String(releaseNotes));
}

const dirty = '<img src=x onerror=alert(1)><script>alert(2)</script> **bold**';
modal.show({ latest: '3.3.5-1', releaseNotes: dirty });
const safe = refs().notesBox.innerHTML;
assert.ok(!safe.includes('<img'), 'no element comes from the notes');
assert.ok(!safe.includes('<script'), 'no script comes from the notes');
assert.ok(safe.includes('&lt;img') && safe.includes('&lt;script&gt;'), 'the HTML is shown as text');
assert.ok(safe.includes('<strong>bold</strong>'), 'markdown is still formatted');

// Keyboard containment: Tab and Shift+Tab wrap at the open dialog's ends, Escape still closes it,
// and none of them acts while it is closed.
const overlay = document.body.children[0];
const keydown = listeners.keydown[listeners.keydown.length - 1];
assert.equal(typeof keydown, 'function', 'the dialog listens for keys');
const press = (key, shiftKey) => {
  const event = { key, shiftKey: !!shiftKey, prevented: false, preventDefault() { this.prevented = true; } };
  keydown(event);
  return event;
};
const controls = () => overlay.querySelectorAll('button').filter((b) => !b.disabled && !b.hidden);

modal.show({ latest: '3.3.5-1', current: '3.3.4-168', releaseNotes: 'x' });
const items = controls();
assert.ok(items.length >= 2, 'the open dialog has controls');
assert.equal(document.activeElement, items[items.length - 1], 'the primary action is focused');

let event = press('Tab');
assert.equal(event.prevented, true, 'Tab at the last control is contained');
assert.equal(document.activeElement, items[0], 'Tab wraps to the first control');

event = press('Tab', true);
assert.equal(event.prevented, true, 'Shift+Tab at the first control is contained');
assert.equal(document.activeElement, items[items.length - 1], 'Shift+Tab wraps to the last control');

items[1].focus();
event = press('Tab');
assert.equal(event.prevented, false, 'Tab in the middle is left to the browser');

event = press('Escape');
assert.equal(event.prevented, true, 'Escape is still handled');
assert.equal(overlay.hidden, true, 'Escape closes the dialog');

items[0].focus();
event = press('Tab');
assert.equal(event.prevented, false, 'Tab is free while the dialog is closed');
assert.equal(document.activeElement, items[0], 'Tab does not move focus while closed');
event = press('Escape');
assert.equal(event.prevented, false, 'Escape is not consumed while closed');

// The notes body is capped by CSS, so an overflowing one is a native focus stop before the
// buttons: Tab from the last control lands on it, and Shift+Tab from it goes back. A short
// body that fits is not a stop, so the buttons keep wrapping between themselves.
modal.show({ latest: '3.3.5-1', current: '3.3.4-168', releaseNotes: long });
const notes = refs().notesBox;
notes.scrollHeight = 900;
notes.clientHeight = 220;
const longItems = controls();
assert.equal(document.activeElement, longItems[longItems.length - 1], 'the primary action is focused again');

event = press('Tab');
assert.equal(event.prevented, true, 'Tab at the last control is contained with overflowing notes');
assert.equal(document.activeElement, notes, 'Tab wraps to the overflowing notes before the first control');

event = press('Tab');
assert.equal(event.prevented, false, 'Tab from the notes is left to the browser');

notes.focus();
event = press('Tab', true);
assert.equal(event.prevented, true, 'Shift+Tab at the overflowing notes is contained');
assert.equal(document.activeElement, longItems[longItems.length - 1], 'Shift+Tab wraps from the notes to the last control');

longItems[0].focus();
event = press('Tab', true);
assert.equal(event.prevented, false, 'Shift+Tab from the first control is left to the browser, to reach the notes');

notes.scrollHeight = 120;
notes.clientHeight = 120;
longItems[longItems.length - 1].focus();
event = press('Tab');
assert.equal(event.prevented, true, 'Tab at the last control is still contained with short notes');
assert.equal(document.activeElement, longItems[0], 'a short notes body is skipped: Tab wraps to the first control');

// A one-line digest (a long unbroken hash) widens the notes without making it taller, and the
// box scrolls sideways too, so a body that only overflows horizontally is the same focus stop.
notes.scrollHeight = 120;
notes.clientHeight = 120;
notes.scrollWidth = 900;
notes.clientWidth = 220;
longItems[longItems.length - 1].focus();
event = press('Tab');
assert.equal(event.prevented, true, 'Tab at the last control is contained with wide notes');
assert.equal(document.activeElement, notes, 'Tab wraps to the sideways-overflowing notes');

notes.focus();
event = press('Tab', true);
assert.equal(event.prevented, true, 'Shift+Tab at the wide notes is contained');
assert.equal(document.activeElement, longItems[longItems.length - 1], 'Shift+Tab wraps from the wide notes to the last control');

notes.scrollWidth = 220;
notes.clientWidth = 220;
longItems[longItems.length - 1].focus();
event = press('Tab');
assert.equal(event.prevented, true, 'Tab at the last control is contained when the notes fit both ways');
assert.equal(document.activeElement, longItems[0], 'a body that fits both ways is skipped: Tab wraps to the first control');

// Focus return: dismissing the dialog gives the keyboard back to the control that opened it,
// even when that control sits in a modal underneath (the Photos viewer). A later show() while
// the dialog is already open does not replace the opener, a newer modal that holds the
// keyboard keeps it, and a removed opener is never replaced by an unrelated control.
modal.hide();

const viewer = el('div');
viewer.setAttribute('role', 'dialog');
viewer.setAttribute('aria-modal', 'true');
const tile = el('button');
const sibling = el('button');
viewer.append(tile, sibling);
body.append(viewer);

tile.focus();
modal.show({ latest: '3.3.5-1', releaseNotes: 'x' });
assert.equal(document.activeElement, refs().updateBtn, 'the dialog takes the keyboard');
refs().linkBtn.focus();
modal.show({ latest: '3.3.5-1', releaseNotes: 'x' }); // already open: the opener is not recaptured
event = press('Escape');
assert.equal(overlay.hidden, true, 'Escape closes the dialog');
assert.equal(document.activeElement, tile, 'the keyboard goes back to the opener, not a control of the dialog');
assert.equal(tile.lastFocus && tile.lastFocus.preventScroll, true, 'the return does not scroll to the opener');
assert.equal(viewer.hidden, false, 'the Photos viewer underneath stays open');

tile.focus();
modal.show({ latest: '3.3.5-1', releaseNotes: 'x' });
const other = el('div');
other.setAttribute('aria-modal', 'true');
const otherBtn = el('button');
other.append(otherBtn);
body.append(other);
otherBtn.focus();
modal.hide();
assert.equal(document.activeElement, otherBtn, 'a newer modal holding the keyboard keeps it');

tile.focus();
modal.show({ latest: '3.3.5-1', releaseNotes: 'x' });
tile.remove();
refs().updateBtn.blur();
modal.hide();
assert.equal(document.activeElement, null, 'a removed opener leaves nothing focused');
assert.equal(document.activeElement === sibling, false, 'no unrelated control is focused instead');

// An opener that is still connected can be unreachable when the dialog closes: an ancestor
// hidden meanwhile, the control itself disabled, or an inert subtree. A browser drops a
// focus() there silently, so the page checks first. focusCount proves no focus was even
// attempted, not merely that it did not take. The hidden ancestor keeps the opener
// connected (isConnected ignores visibility), which is the case that matters.
function unreachableCase(name, mutate) {
  const wrap = el('div');
  const btn = el('button');
  wrap.append(btn);
  body.append(wrap);
  btn.focus();
  modal.show({ latest: '3.3.5-1', releaseNotes: 'x' });
  assert.equal(document.activeElement, refs().updateBtn, `the dialog takes the keyboard from the ${name} opener`);
  mutate(wrap, btn);
  assert.equal(btn.isConnected, true, `the ${name} opener is still connected`);
  const attempts = btn.focusCount;
  modal.hide();
  assert.equal(btn.focusCount, attempts, `no focus is attempted on an opener with ${name}`);
  assert.notEqual(document.activeElement, btn, `the keyboard does not go to an opener with ${name}`);
  wrap.remove();
}

unreachableCase('a hidden ancestor', (wrap) => { wrap.hidden = true; });
unreachableCase('a disabled control', (wrap, btn) => { btn.disabled = true; });
unreachableCase('an inert subtree', (wrap) => { wrap.setAttribute('inert', ''); });

// A menu is a snapshot of the control it came from. The prompt asks it to dismiss before it
// captures the opener, so Escape returns to that control, never to a detached menu item.
const menuOpener = el('button');
body.append(menuOpener);
const menu = el('div');
menu.setAttribute('role', 'menu');
const menuItem = el('button');
menu.append(menuItem);
body.append(menu);
menuItem.focus();
let menuDismissed = false;
menu.dismissForModal = () => { menuDismissed = true; menu.remove(); menuOpener.focus(); };
modal.show({ latest: '3.3.5-1', releaseNotes: 'x' });
assert.equal(menuDismissed, true, 'the menu is dismissed before the opener is captured');
assert.equal(document.activeElement, refs().updateBtn, 'the dialog takes the keyboard');
press('Escape');
assert.equal(document.activeElement, menuOpener, 'Escape returns to the menu\'s control, not its item');

// focus({ preventScroll }) is not everywhere: a control that rejects the option still gets
// the plain focus rather than losing it.
const plain = el('button');
plain.focus = function (options) {
  if (options) throw new TypeError('focus options are not supported');
  activeElement = this;
};
body.append(plain);
plain.focus();
modal.show({ latest: '3.3.5-1', releaseNotes: 'x' });
modal.hide();
assert.equal(document.activeElement, plain, 'without focus options the plain focus is used');

// A failure is part of the dialog: the reason is shown, and the button stays usable (#220).
modal.show({ latest: '3.3.5-1', current: '3.3.4-168', releaseNotes: '', error: 'This release has no Mac download yet' });
assert.equal(refs().errorEl.hidden, false, 'the error is shown');
assert.equal(refs().errorEl.textContent, 'This release has no Mac download yet');
assert.equal(refs().updateBtn.disabled, false, 'the button is not disabled by an error');
modal.show({ latest: '3.3.5-1', releaseNotes: '' });
assert.equal(refs().errorEl.hidden, true, 'no error, no line');

// A browser fallback can reject after the click, even when the release has a file.
const offer = { latest: '3.3.5-1', available: true, download: { name: 'TwinDesk.dmg' }, canInstall: true, installable: false };
const actions = [];
window.macshare = { openUpdate: () => actions.push('update'), openLink: (key) => actions.push(key) };
modal.sync({ updates: offer });
modal.show();
refs().updateBtn.onclick();
assert.equal(overlay.hidden, false, 'keep the browser fallback visible');
refs().linkBtn.onclick();
assert.deepEqual(actions, ['update', 'downloadUpdate']);
const failure = 'Couldn’t open the browser.';
modal.sync({ updates: { ...offer, installError: failure } });
assert.equal(refs().errorEl.textContent, failure);
assert.equal(content.firstElementChild._refs.lead.textContent, failure);
modal.sync({ updates: { ...offer, stage: 'installing' } });
assert.ok(refs().linkBtn.disabled);
assert.ok(content.firstElementChild._refs.getBtn.disabled);
modal.sync({ updates: offer });
assert.equal(refs().linkBtn.disabled, false);
assert.notEqual(content.firstElementChild._refs.lead.textContent, failure);

// A tray install closes the dialog. Dismissing the offer must not hide a later failure.
modal.hide();
actions.length = 0;
const install = { ...offer, installable: true };
const banner = content.firstElementChild;
const dismiss = banner.querySelectorAll('button').find((b) => b.title === 'Dismiss banner');
modal.sync({ updates: install });
dismiss.onclick();
modal.show();
refs().updateBtn.onclick();
assert.equal(overlay.hidden, true);
modal.sync({ updates: { ...install, stage: 'downloading' } });
assert.equal(banner.hidden, true, 'the offer stays dismissed during the download');
const failed = { ...install, installError: 'Download failed' };
modal.sync({ updates: failed });
assert.equal(banner.hidden, false);
assert.equal(banner._refs.lead.textContent, failed.installError);
assert.equal(banner._refs.getBtn.disabled, false);
banner._refs.getBtn.onclick();
assert.deepEqual(actions, ['update', 'update']);
modal.sync({ updates: install });
assert.equal(banner.hidden, true, 'clearing the failure respects the original dismissal');
modal.sync({ updates: failed });
assert.equal(banner.hidden, false, 'a failed retry is visible again');
dismiss.onclick();
modal.sync({ updates: { ...failed } });
assert.equal(banner.hidden, true, 'a state refresh respects dismissal of this failure');
modal.sync({ updates: install });
modal.sync({ updates: failed });
assert.equal(banner.hidden, false, 'dismissing a failure does not silence the next attempt');

window.macshare.skipUpdate = (version) => actions.push(version);
modal.show();
controls().find((b) => b.className.includes('updater-btn-skip')).onclick();
assert.equal(actions.at(-1), failed.latest);
assert.equal(banner.hidden, true);
modal.sync({ updates: { ...failed, skipped: true } });
assert.equal(banner.hidden, true, 'skipping a failed update keeps its banner hidden');

// A coalesced state push can omit the clear between two identical failures.
const attempt = { ...failed, installErrorSeq: 1 };
modal.sync({ updates: attempt });
assert.equal(banner.hidden, false);
dismiss.onclick();
modal.sync({ updates: { ...attempt } });
assert.equal(banner.hidden, true, 'the same attempt stays dismissed');
modal.sync({ updates: { ...attempt, installErrorSeq: 2 } });
assert.equal(banner.hidden, false, 'the next failed attempt is visible without a clear');

console.log('ui-updater-modal: synthetic releases render their own versions and notes');
