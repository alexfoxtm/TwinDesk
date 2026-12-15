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
    tag, className: '', hidden: false, disabled: false, title: '', textContent: '', innerHTML: '',
    attrs: {}, children: [], scrollHeight: 0, clientHeight: 0, scrollWidth: 0, clientWidth: 0,
    setAttribute(k, v) { this.attrs[k] = v; },
    append(...items) { this.children.push(...items); },
    insertBefore(node, before) {
      const i = this.children.indexOf(before);
      this.children.splice(i < 0 ? this.children.length : i, 0, node);
    },
    focus() { activeElement = this; },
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

console.log('ui-updater-modal: synthetic releases render their own versions and notes');
