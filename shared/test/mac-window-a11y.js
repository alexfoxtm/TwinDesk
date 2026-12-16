// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Every Mac window room, walked in a real browser's accessibility tree: the real
// mac/control.html (Direct) and mac/mesh/control.html (Multi-device) from this checkout,
// a fake bridge and fixture state only, driven in headless Chrome over the DevTools
// protocol (shared/test/deck-browser/cdp.js). A control a person can operate
// (button, link, check box, radio, switch, tab, slider, combo box, text field, menu item)
// must have an accessible name; the pairing banner's message must be one polite live
// region that leaves the pairing code out.
// A case passes only when it exits 0; a failure names each unnamed control by room.
// Skipped only without Chrome or without WebSocket, and a skipped run proves nothing.
// Run with: node shared/test/mac-window-a11y.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
if (typeof WebSocket !== 'function' || !fs.existsSync(CHROME)) {
  console.log(`mac-window-a11y: skipped (needs Chrome at ${CHROME} and a Node with WebSocket; a skipped run proves nothing)`);
  process.exit(0);
}

const REPO = path.resolve(__dirname, '../..');
const cdp = require(path.join(REPO, 'shared/test/deck-browser/cdp.js'));
// The Mac window's one fixture state, shared with the redraw test.
const { STATE } = require(path.join(REPO, 'shared/test/mac-window-refresh.js'));

// The shell asks for these by name; every other bridge call is a no-op that resolves.
const BRIDGE = `
window.macshare = new Proxy({
  onState(fn) { (window.__onStateFns = window.__onStateFns || []).push(fn); },
  onGo(fn) { window.__onGo = fn; },
  onRtt(fn) { window.__onRtt = fn; },
  getState() { return Promise.resolve(JSON.parse(JSON.stringify(window.__STATE))); },
  setTab() {}, pageVisible() { return false; },
}, {
  get(t, k) {
    if (k in t) return t[k];
    if (k === 'then' || typeof k !== 'string') return undefined;
    return () => Promise.resolve();
  },
});
`;

// One page per mode: the real shell, its own script list, the fake bridge first.
async function rooms(conn, mode) {
  const url = pathToFileUrl(path.join(REPO, mode === 'mesh' ? 'mac/mesh/control.html' : 'mac/control.html'));
  const page = await cdp.newPage(conn, 'about:blank');
  const { sessionId } = page;
  const state = JSON.parse(JSON.stringify(STATE));
  // A paired web device, so its pages (wd-*) render their rows and labels.
  state.web = state.web || {};
  state.web.devices = [{ id: 'web-1', name: 'Synthetic iPad', os: 'ios', online: true, allow: {}, alerts: {}, chat: [], pairedAt: 1700000000000 }];
  await conn.send('Accessibility.enable', {}, sessionId);
  await conn.send('Page.addScriptToEvaluateOnNewDocument', {
    source: `${BRIDGE}\nwindow.__STATE = ${JSON.stringify(state)};`,
  }, sessionId);
  const loaded = new Promise((res, rej) => {
    const timer = setTimeout(() => { off(); rej(new Error(`${mode}: the window did not load`)); }, 15000);
    const off = conn.on((m) => {
      if (m.sessionId === sessionId && m.method === 'Page.loadEventFired') { clearTimeout(timer); off(); res(); }
    });
  });
  await conn.send('Page.navigate', { url }, sessionId);
  await loaded;
  // Build each room as ui-start.js does: its page header and body, then one render.
  const built = await cdp.evaluate(conn, sessionId, `(() => {
    window.__rooms = [];
    UI.webDev = 'web-1';
    for (const def of UI.tabs) {
      const page = document.createElement('section');
      page.className = 'page'; page.id = 'page-' + def.id; page.setAttribute('role', 'tabpanel'); page.hidden = true;
      const h1 = document.createElement('h1'); const span = document.createElement('span');
      span.textContent = I18n.t(def.heading || def.title); h1.append(span);
      const desc = document.createElement('p');
      desc.textContent = I18n.t(def.desc || '', { me: I18n.t('this computer') });
      const titles = document.createElement('div'); titles.className = 'titles'; titles.append(h1, desc);
      const head = document.createElement('header'); head.className = 'page-head'; head.append(titles);
      page.append(head);
      const body = document.createElement('div'); body.className = 'page-body'; page.append(body);
      document.getElementById('pages').append(page);
      let render = () => {};
      try { render = def.build(body, page) || (() => {}); } catch (e) { window.__rooms.push({ id: def.id, error: 'build: ' + e.message }); continue; }
      UI.state = JSON.parse(JSON.stringify(window.__STATE));
      try { render(UI.state); } catch (e) { window.__rooms.push({ id: def.id, error: 'render: ' + e.message }); continue; }
      window.__rooms.push({ id: def.id, page });
    }
    return window.__rooms.map((r) => ({ id: r.id, error: r.error || '' }));
  })()`);
  const errors = built.filter((r) => r.error);
  assert.deepStrictEqual(errors, [], `${mode}: every room builds and renders`);

  // A control a person can operate, by role in the browser's accessibility tree.
  const WIDGET = new Set(['button', 'link', 'checkbox', 'radio', 'switch', 'tab', 'slider', 'spinbutton', 'combobox', 'textbox', 'searchbox', 'menuitem', 'menuitemcheckbox', 'menuitemradio', 'option', 'treeitem', 'gridcell']);
  const unnamed = [];
  for (const room of built) {
    await cdp.evaluate(conn, sessionId, `(() => { for (const r of window.__rooms) if (r.page) r.page.hidden = r.id !== ${JSON.stringify(room.id)}; })()`);
    const { nodes } = await conn.send('Accessibility.getFullAXTree', {}, sessionId);
    for (const n of nodes) {
      if (n.ignored) continue;
      const role = (n.role && n.role.value) || '';
      if (!WIDGET.has(role)) continue;
      const name = n.name && n.name.value ? n.name.value.trim() : '';
      if (name) continue;
      let what = '';
      if (n.backendDOMNodeId != null) {
        try {
          const { object } = await conn.send('DOM.resolveNode', { backendNodeId: n.backendDOMNodeId }, sessionId);
          const r = await conn.send('Runtime.callFunctionOn', {
            objectId: object.objectId, returnByValue: true,
            functionDeclaration: `function () {
              const row = this.closest && this.closest('.row');
              const lab = row && row.querySelector('.label');
              return this.tagName + (this.className ? '.' + String(this.className).split(/\\s+/).join('.') : '') +
                (this.type ? '[' + this.type + ']' : '') + (lab ? ' in the row "' + lab.textContent.trim().slice(0, 60) + '"' : '');
            }`,
          }, sessionId);
          what = (r.result && r.result.value) || '';
        } catch (e) { what = '(no node)'; }
      }
      unnamed.push(`${room.id}: ${role} ${what}`);
    }
  }
  return { count: built.length, unnamed, conn, sessionId };
}

function pathToFileUrl(p) { return require('url').pathToFileURL(p).href; }

async function main() {
  const profile = path.join(os.tmpdir(), 'twindesk-mac-a11y');
  const inst = await cdp.launch({ profile });
  try {
    const direct = await rooms(inst.conn, 'direct');
    const mesh = await rooms(inst.conn, 'mesh');
    const all = [...direct.unnamed, ...mesh.unnamed];
    if (all.length) {
      console.log(`mac-window-a11y: ${all.length} unnamed control(s)`);
      for (const line of all) console.log('  ' + line);
    }
    assert.deepStrictEqual(all, [], 'every control has an accessible name');
    console.log(`mac-window-a11y: ok (${direct.count} Direct rooms, ${mesh.count} Multi-device rooms, 0 unnamed)`);

    // The pairing banner: its message is one polite live region, and the code is not in it.
    const { conn } = inst;
    await cdp.evaluate(conn, direct.sessionId, `(() => {
      const s = Object.assign({}, window.__STATE, { pairing: { name: 'Synthetic phone', code: '123456', wired: false, allowed: false, confirmed: false } });
      for (const fn of window.__onStateFns || []) fn(s);
    })()`);
    const banner = await cdp.evaluate(conn, direct.sessionId, `(() => {
      const hint = document.getElementById('pair-hint');
      const code = document.getElementById('pair-code');
      const live = hint.closest('[aria-live], [role="status"], [role="alert"]');
      return { hint: hint.textContent, role: hint.getAttribute('role'), live: live ? (live.id || live.getAttribute('role')) : '', codeInLive: !!(live && live.contains(code)), code: code.textContent };
    })()`);
    assert.strictEqual(banner.role, 'status', 'the pairing message is a status region');
    assert.strictEqual(banner.live, 'pair-hint', 'the pairing message is its own live region');
    assert.strictEqual(banner.codeInLive, false, 'the pairing code is not read out');
    assert.ok(banner.hint.includes('Synthetic phone') && banner.code.trim(), `the message names the phone and the code is shown (${JSON.stringify(banner)})`);
    console.log('mac-window-a11y: ok (the pairing message is one polite live region without the code)');
  } finally {
    await cdp.close(inst);
  }
}

const started = Date.now();
main().then(() => {
  if (Date.now() - started > 180000) { console.log('mac-window-a11y: the run took over three minutes'); process.exitCode = 1; }
}, (e) => {
  console.log('FAIL ' + (e && e.message ? e.message : e));
  process.exitCode = 1;
});
