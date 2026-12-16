// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// UI.segmented keyboard behaviour, against the real mac/control.js kit in a synthetic DOM
// (both shells load that one file: mac/mesh/control.html has <base href="../">).
// One main case: a roving tab stop, arrows that move focus only, RTL, wrap, disabled skip,
// and Enter/Space activating once. One focus-and-hidden case: direct focus, the blur timing
// Chrome has, and a hidden radio skipped everywhere. One failure case: a refused or throwing host
// changes nothing, and a disabled group has no tab stop and cannot be activated.
// Run with: node shared/test/ui-segmented-keyboard.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

function makeDom() {
  const document = {
    activeElement: null,
    body: null,
    documentElement: null,
    createElement: (tag) => node(tag),
  };

  function node(tag) {
    const attrs = new Map();
    const classes = new Set();
    const children = [];
    const n = {
      ownerDocument: document,
      tagName: String(tag).toUpperCase(),
      children,
      parentNode: null,
      textContent: '',
      title: '',
      disabled: false,
      hidden: false,
      style: {},
      onclick: null,
      onkeydown: null,
      onfocus: null,
      onblur: null,
      get className() { return [...classes].join(' '); },
      set className(v) { classes.clear(); for (const c of String(v || '').split(/\s+/).filter(Boolean)) classes.add(c); },
      classList: {
        contains: (c) => classes.has(c),
        toggle(c, force) {
          const on = force === undefined ? !classes.has(c) : !!force;
          if (on) classes.add(c); else classes.delete(c);
          return on;
        },
      },
      get tabIndex() {
        const v = attrs.get('tabindex');
        return v != null ? Number(v) : (n.tagName === 'BUTTON' ? 0 : -1);
      },
      set tabIndex(v) { attrs.set('tabindex', String(v)); },
      get dir() { return attrs.get('dir') || ''; },
      set dir(v) { attrs.set('dir', String(v)); },
      append(...items) {
        for (const c of items) {
          if (c == null || c === false) continue;
          if (c && typeof c === 'object') c.parentNode = n;
          children.push(c);
        }
      },
      setAttribute(k, v) { attrs.set(String(k), String(v)); },
      getAttribute(k) { return attrs.has(String(k)) ? attrs.get(String(k)) : null; },
      focus() {
        if (n.disabled) return;
        const from = document.activeElement;
        // Chrome fires blur while document.activeElement is still the leaving element, and
        // names the receiving element as relatedTarget; a handler must not rely on the timing.
        if (from && from !== n && typeof from.onblur === 'function') from.onblur.call(from, { type: 'blur', target: from, relatedTarget: n });
        document.activeElement = n;
        if (typeof n.onfocus === 'function') n.onfocus.call(n, { type: 'focus', target: n, relatedTarget: from });
      },
      blur() {
        if (document.activeElement !== n) return;
        document.activeElement = null;
        if (typeof n.onblur === 'function') n.onblur.call(n, { type: 'blur', target: n, relatedTarget: null });
      },
      click() { if (!n.disabled && typeof n.onclick === 'function') n.onclick(); },
      dispatch(type, extra = {}) {
        if (n.disabled) return { type, target: n, defaultPrevented: false, preventDefault() {} };
        const ev = {
          type, target: n, currentTarget: n, defaultPrevented: false,
          altKey: false, ctrlKey: false, metaKey: false, shiftKey: false,
          preventDefault() { ev.defaultPrevented = true; },
          ...extra,
        };
        const handler = n['on' + type];
        if (typeof handler === 'function') handler.call(n, ev);
        return ev;
      },
    };
    return n;
  }

  function directionOf(n) {
    for (let cur = n; cur && cur.tagName; cur = cur.parentNode) {
      if (cur.style && cur.style.direction) return cur.style.direction;
      if (cur.getAttribute && cur.getAttribute('dir')) return cur.getAttribute('dir');
    }
    return (document.documentElement && document.documentElement.getAttribute('dir')) || 'ltr';
  }

  document.documentElement = node('html');
  document.body = node('body');
  document.body.parentNode = document.documentElement;

  return { document, getComputedStyle: (n) => ({ direction: directionOf(n) }) };
}

function loadKit() {
  const dom = makeDom();
  const sandbox = {
    window: {},
    document: dom.document,
    getComputedStyle: dom.getComputedStyle,
    I18n: { t: (s) => s, locale: 'en' },
    console,
  };
  sandbox.window.getComputedStyle = dom.getComputedStyle;
  sandbox.window.MacShareProtocol = { HOTKEYS: ['AltLeft'], hotkeyName: (c) => c };
  vm.createContext(sandbox);
  const kit = process.env.SEG_SRC ? path.resolve(process.env.SEG_SRC) : path.join(__dirname, '..', '..', 'mac/control.js');
  vm.runInContext(fs.readFileSync(kit, 'utf8'), sandbox, { filename: kit });
  return { UI: sandbox.window.UI, document: dom.document };
}

const OPTIONS = [
  { value: 'fast', label: 'Fastest' },
  { value: 'smooth', label: 'Smooth' },
  { value: 'steady', label: 'Steady' },
];

function setup(host = () => {}) {
  const { UI, document } = loadKit();
  const calls = [];
  const seg = UI.segmented(OPTIONS, (v) => { calls.push(v); return host(v); });
  document.body.append(seg.el);
  const radios = () => seg.el.children.filter((c) => c.tagName === 'BUTTON');
  const byText = (text) => radios().find((b) => b.textContent === text);
  const tabStops = () => radios().filter((b) => !b.disabled && !b.hidden && b.tabIndex === 0);
  const checked = () => radios().filter((b) => b.getAttribute('aria-checked') === 'true').map((b) => b.textContent);
  const keyOnActive = (key) => {
    const ev = document.activeElement.dispatch('keydown', { key });
    if (!ev.defaultPrevented && (key === 'Enter' || key === ' ')) document.activeElement.click();
    return ev;
  };
  return { seg, calls, document, radios, byText, tabStops, checked, keyOnActive };
}

// Main case: roving focus, arrows/Home/End move focus only, RTL, wrap, disabled skip,
// and the native Enter/Space click reaching onChange once.
{
  const t = setup();
  assert.deepStrictEqual(t.tabStops().map((b) => b.textContent), ['Fastest'], 'one tab stop before a selection, on the first enabled radio');
  // The attribute itself: a button with none reads tabIndex 0, so a guard that compares the
  // property leaves the checked radio without its explicit tabindex="0" (found in Chrome).
  assert.strictEqual(t.byText('Fastest').getAttribute('tabindex'), '0', 'the tab stop has its explicit tabindex');
  assert.strictEqual(t.byText('Smooth').getAttribute('tabindex'), '-1', 'the other radios are out of the tab order');

  t.seg.set('smooth');
  assert.deepStrictEqual(t.tabStops().map((b) => b.textContent), ['Smooth'], 'the tab stop follows the checked radio while focus is outside');

  t.byText('Fastest').focus();
  assert.strictEqual(t.keyOnActive('ArrowRight').defaultPrevented, true, 'ArrowRight is handled');
  assert.strictEqual(t.document.activeElement.textContent, 'Smooth', 'ArrowRight focuses the next radio');
  assert.deepStrictEqual(t.tabStops().map((b) => b.textContent), ['Smooth'], 'the tab stop follows focus inside the group');
  assert.deepStrictEqual(t.checked(), ['Smooth'], 'an arrow never changes the checked state');
  assert.deepStrictEqual(t.calls, [], 'an arrow never calls onChange');

  t.keyOnActive('ArrowLeft');
  assert.strictEqual(t.document.activeElement.textContent, 'Fastest', 'ArrowLeft goes back');
  t.keyOnActive('ArrowLeft');
  assert.strictEqual(t.document.activeElement.textContent, 'Steady', 'ArrowLeft wraps to the last radio');
  t.keyOnActive('Home');
  assert.strictEqual(t.document.activeElement.textContent, 'Fastest', 'Home goes to the first radio');
  t.keyOnActive('End');
  assert.strictEqual(t.document.activeElement.textContent, 'Steady', 'End goes to the last radio');

  t.byText('Smooth').disabled = true;
  t.byText('Fastest').focus();
  t.keyOnActive('ArrowRight');
  assert.strictEqual(t.document.activeElement.textContent, 'Steady', 'a disabled radio is skipped');
  t.byText('Smooth').disabled = false;

  t.seg.el.setAttribute('dir', 'rtl');
  t.byText('Smooth').focus();
  t.keyOnActive('ArrowRight');
  assert.strictEqual(t.document.activeElement.textContent, 'Fastest', 'RTL: ArrowRight is previous');
  t.keyOnActive('ArrowLeft');
  assert.strictEqual(t.document.activeElement.textContent, 'Smooth', 'RTL: ArrowLeft is next');
  t.keyOnActive('ArrowDown');
  assert.strictEqual(t.document.activeElement.textContent, 'Steady', 'RTL: ArrowDown stays next');
  t.seg.el.setAttribute('dir', 'ltr');

  t.seg.set('fast');
  t.byText('Smooth').focus();
  t.keyOnActive('Enter');
  t.byText('Steady').focus();
  t.keyOnActive(' ');
  assert.deepStrictEqual(t.calls, ['smooth', 'steady'], 'Enter and Space each call onChange once');

  t.document.activeElement.blur();
  assert.deepStrictEqual(t.tabStops().map((b) => b.textContent), ['Fastest'], 'leaving the group returns the tab stop to the checked radio');
}

// Focus and hidden: a direct focus makes its radio the tab stop, a blur restored from
// relatedTarget (not from activeElement, which Chrome has not moved yet), and a hidden radio
// (Large in a one-row editor, shared/ui-device-parts.js) is skipped by every key.
{
  const t = setup();
  t.seg.set('fast');
  t.byText('Steady').focus();
  assert.deepStrictEqual(t.tabStops().map((b) => b.textContent), ['Steady'], 'a direct focus sets the roving stop');

  // Real Chrome, checked 0: ArrowRight to 1, then outside.focus(), used to leave [-1,0,-1].
  t.seg.set('fast');
  t.byText('Fastest').focus();
  t.keyOnActive('ArrowRight');
  assert.deepStrictEqual(t.tabStops().map((b) => b.textContent), ['Smooth'], 'the arrow moved the stop');
  const outside = t.document.createElement('button');
  t.document.body.append(outside);
  outside.focus();
  assert.strictEqual(t.document.activeElement, outside, 'focus left the group');
  assert.deepStrictEqual(t.tabStops().map((b) => b.textContent), ['Fastest'], 'leaving restores the checked radio even when blur runs before activeElement moves');

  // Moving inside the group: follow where focus went, not the checked radio.
  t.byText('Fastest').focus();
  t.byText('Steady').focus();
  assert.deepStrictEqual(t.tabStops().map((b) => b.textContent), ['Steady'], 'moving inside follows the receiving radio');

  // Hidden: skipped by arrows, wrap, Home/End, and never a tab stop.
  t.seg.set('fast');
  t.byText('Steady').hidden = true;
  t.byText('Fastest').focus();
  t.keyOnActive('ArrowLeft');
  assert.strictEqual(t.document.activeElement.textContent, 'Smooth', 'a hidden radio is skipped when wrapping');
  t.keyOnActive('End');
  assert.strictEqual(t.document.activeElement.textContent, 'Smooth', 'End stops at the last shown radio');
  t.keyOnActive('Home');
  assert.strictEqual(t.document.activeElement.textContent, 'Fastest', 'Home is the first shown radio');
  t.keyOnActive('ArrowDown');
  assert.strictEqual(t.document.activeElement.textContent, 'Smooth', 'ArrowDown skips the hidden radio');
  t.byText('Fastest').focus();
  t.document.activeElement.blur();
  t.seg.set('steady');
  assert.deepStrictEqual(t.tabStops().map((b) => b.textContent), ['Fastest'], 'a hidden checked radio is not a tab stop');
  t.byText('Steady').hidden = false;
}

// Failure case: a host that refuses or throws changes nothing shown, and a disabled group
// is unreachable by Tab and by every activation.
{
  const refused = setup(() => {}); // the host does nothing with the request
  refused.seg.set('fast');
  refused.byText('Steady').click();
  refused.byText('Steady').focus();
  refused.keyOnActive('Enter');
  assert.deepStrictEqual(refused.calls, ['steady', 'steady'], 'each attempt still reaches the host');
  assert.deepStrictEqual(refused.checked(), ['Fastest'], 'a refused action shows no optimistic aria-checked');
  assert.deepStrictEqual(refused.radios().filter((b) => b.classList.contains('on')).map((b) => b.textContent), ['Fastest'], 'a refused action shows no optimistic .on');

  const throwing = setup(() => { throw new Error('host said no'); });
  throwing.seg.set('fast');
  const target = throwing.byText('Smooth');
  target.focus();
  assert.throws(() => target.click(), /host said no/, 'the host error surfaces');
  assert.deepStrictEqual(throwing.checked(), ['Fastest'], 'a throwing host leaves the shown state');
  assert.strictEqual(throwing.document.activeElement, target, 'a throwing host leaves focus where it was');

  const disabled = setup();
  disabled.seg.disable(true);
  assert.deepStrictEqual(disabled.tabStops(), [], 'a disabled group has no tab stop');
  const off = disabled.byText('Smooth');
  off.focus();
  assert.strictEqual(disabled.document.activeElement, null, 'a disabled radio cannot take focus');
  off.click();
  off.dispatch('keydown', { key: 'Enter' });
  off.dispatch('keydown', { key: ' ' });
  assert.deepStrictEqual(disabled.calls, [], 'a disabled group cannot be activated');
}

console.log('ui-segmented-keyboard: main, focus-and-hidden and failure cases passed');
