// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// #236 in both real Mac shells (Direct and Multi-device), booted from their control.html script
// lists into the synthetic DOM of mac-window-refresh: the sidebar's "Devices" heading, ReZume's
// introduction (hidden while its switch is blocked, its name not repeated under the toolbar), and
// the compact device-row CSS. No Electron, browser or device; layout is not measured here.
// Run: node shared/test/mac-hig-sidebar-rezume.js
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');
const { REPO, STATE, makeContext } = require('./mac-window-refresh.js');

const source = (rel) => fs.readFileSync(path.join(REPO, rel), 'utf8');
const all = (node, cls, out = []) => {
  for (const c of node.children) {
    if (!c || !c.tag) continue;
    if (c.classList.contains(cls)) out.push(c);
    all(c, cls, out);
  }
  return out;
};

function boot(html) {
  const handlers = {};
  const on = (name) => (fn) => { (handlers[name] ||= []).push(fn); };
  const { context } = makeContext({ getState: () => new Promise(() => {}), onState: on('state'), onGo: on('go') });
  Object.assign(context, { TextEncoder, TextDecoder });
  const observers = [];
  context.MutationObserver = class { constructor(fn) { observers.push(fn); } observe() {} };
  const { document } = context;
  // The window's own order; a modload.js tag names its script in data-src.
  const scripts = [...source(html).matchAll(/<script\b[^>]*>/g)]
    .map(([tag]) => tag.match(/data-src="([^"]+)"/) || tag.match(/ src="([^"]+)"/))
    .map((m) => path.join('mac', m[1]));
  for (const rel of scripts) {
    vm.runInContext(source(rel), context, { filename: path.join(REPO, rel) });
  }
  // The synthetic DOM matches an attribute selector against every node, so the peer-naming pass
  // (mac/control.js, '[data-os]') would rewrite every class. Names are not under test.
  context.UI.names = () => {};
  // The synthetic DOM has no child combinator: answer the shell's two selectors that use one.
  const pages = document.getElementById('pages');
  const shown = () => pages.children.find((p) => !p.hidden);
  pages.querySelector = () => shown() || null;
  const inDom = (selector) => (selector === '.fa-hero > h2'
    ? all(shown(), 'fa-hero')[0]?.children.find((c) => c.tag === 'h2') || null : null);
  return {
    heading: () => all(document.getElementById('side-scroll'), 'au-devices-heading'),
    open(id, state) {
      for (const fn of handlers.state) fn(structuredClone(state));
      for (const fn of handlers.go) fn(id);
      const page = shown();
      assert.equal(page.attrs.id || page.id, `page-${id}`);
      const real = page.querySelector;
      page.querySelector = (selector) => inDom(selector) || (selector === '.fa-hero > h2' ? null : real(selector));
      for (const fn of observers) fn([]);
      return {
        art: all(page, 'feature-art')[0],
        h2: inDom('.fa-hero > h2'),
        title: all(document.getElementById('content'), 'au-title')[0].textContent,
      };
    },
  };
}

const idle = {
  ...STATE, client: null, mgr: { on: false }, guest: { status: { state: 'idle' }, hosts: [] },
  phone: { ...STATE.phone, nearby: [] }, stream: { status: 'off', displays: [], targets: [] },
};
const oneDevice = { ...idle, phone: { ...idle.phone, nearby: [{ id: 'ph-1', name: 'Test Phone', os: 'android', connected: false }] } };

for (const [mode, html] of [['Direct', 'mac/control.html'], ['Multi-device', 'mac/mesh/control.html']]) {
  test(`${mode}: the sidebar's Devices heading shows only while a device is listed`, () => {
    const s = boot(html);
    s.open('rezume', idle);
    const [heading, ...extra] = s.heading();
    assert.ok(heading, 'the sidebar has a Devices heading');
    assert.equal(extra.length, 0);
    assert.equal(heading.hidden, true, 'no orphan heading with no device');
    s.open('rezume', oneDevice); // not Overview or Connection
    assert.equal(heading.hidden, false);
    assert.equal(heading.textContent, 'Devices');
    assert.equal(heading.getAttribute('role'), 'heading');
    assert.equal(heading.getAttribute('aria-level'), '2');
  });

  test(`${mode}: ReZume's introduction repeats no title and gives way to a blocked switch`, () => {
    const s = boot(html);
    const blocked = s.open('rezume', idle); // no s.rezume: the switch is disabled
    assert.ok(!blocked.art || blocked.art.hidden, 'no introduction over a switch that cannot be turned on');
    const off = s.open('rezume', { ...idle, rezume: { on: false } });
    assert.equal(off.art.hidden, false, 'the introduction is shown while ReZume is off');
    assert.equal(off.h2.textContent, off.title);
    assert.ok(off.h2.classList.contains('au-dup-title'), 'the repeated name is marked');
  });
}

test('an introduction whose heading is not the toolbar title keeps it', () => {
  const cursor = boot('mac/control.html').open('cursor', { ...idle, client: STATE.client }); // Mouse needs a computer
  assert.notEqual(cursor.h2.textContent, cursor.title);
  assert.equal(cursor.h2.classList.contains('au-dup-title'), false);
});

test('device rows are compact, with one highlight and no border box', () => {
  const css = source('shared/aurora-shell.css').replace(/\/\*[\s\S]*?\*\//g, '');
  const rule = (selector) => {
    const found = css.split('}').map((r) => r.split('{')).find(([sel]) => sel.trim() === selector);
    assert.ok(found, `aurora-shell.css has ${selector}`);
    return found[1];
  };
  assert.match(rule('.au-shell #sidebar .phone-tile'), /min-height: 28px;[\s\S]*box-shadow: none;/);
  assert.match(rule('.au-shell #sidebar .phone-tile.active'), /background: var\(--accent\);[\s\S]*box-shadow: none;/);
  assert.match(rule('.au-shell #sidebar .phone-tile.selected:not(.active)'), /box-shadow: none;/);
  assert.match(rule('.au-shell #sidebar :is(.phone-wall, .pc-wall, .phone-wall.ios-frame, .phone-wall.computer-wall, .web-wall)'), /width: 20px;\s*height: 20px;/);
  assert.match(rule('.au-shell #content:has(> .au-topbar:not([hidden])) .fa-hero h2.au-dup-title'), /display: none;/);
});
