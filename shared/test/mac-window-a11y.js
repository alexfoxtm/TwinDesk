// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Every Mac window room, in several fixture states, walked in a real browser's accessibility
// tree: the real mac/control.html (Direct) and mac/mesh/control.html (Multi-device) from this
// checkout, a fake bridge and fixture states only, driven in headless Chrome over the DevTools
// protocol (shared/test/deck-browser/cdp.js). A control a person can operate (button, link,
// check box, radio, switch, tab, slider, combo box, text field, menu item) must have an
// accessible name in every state; no id may appear twice in one page; a clickable thing that is
// not a control must not be left without a keyboard path; the pairing banner's message must be
// one polite live region that leaves the pairing code out.
// The small windows the Mac opens as their own HTML file are loaded too, each with fake preload
// globals, and the test fails when a window file the Mac loads is missing from its list.
// A case passes only when it exits 0; a failure names each unnamed control by window, state and room.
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
// The Mac window's fixture state, shared with the redraw test.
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

const clone = (v) => JSON.parse(JSON.stringify(v));
function merge(into, patch) {
  for (const [k, v] of Object.entries(patch || {})) {
    if (v && typeof v === 'object' && !Array.isArray(v) && into[k] && typeof into[k] === 'object' && !Array.isArray(into[k])) merge(into[k], v);
    else into[k] = v;
  }
  return into;
}

const many = (n, make) => Array.from({ length: n }, (_, i) => make(i));
// One paired web device, so its pages (wd-*) render their rows and labels.
const WEB_DEV = { id: 'web-1', name: 'Synthetic iPad', os: 'ios', online: true, allow: {}, alerts: {}, chat: [], pairedAt: 1700000000000 };

// Every state the window has to hold up in. `web: false` leaves no paired web device.
const STATES = [
  ['connected', {}],
  ['nothing paired', {
    web: false, client: null, paired: [], found: [], pairing: null,
    connect: { busy: false, message: '', error: false },
    guest: { status: { state: 'idle', message: '' }, hosts: [], pairing: null },
    phone: { nearby: [], settings: {}, connected: null, top: [], assets: 0, bridge: { state: 'idle' } },
  }],
  ['a device away', { client: merge(clone(STATE.client), { transport: 'tailnet' }), stream: {}, display: { displays: [], selected: null } }],
  ['a pairing in progress', { pairing: { name: 'Synthetic phone', code: '123456', allowed: false, confirmed: false } }],
  ['a pairing refused', {
    pairing: { name: 'Synthetic phone', code: '123456', allowed: true, confirmed: false },
    guest: { status: { state: 'idle', message: '' }, hosts: [], pairing: { name: 'Synthetic phone', code: '123456', phase: 'failed', error: 'The codes didn’t match' } },
  }],
  ['a feature refused by the OS', { permissions: { screen: 'denied', accessibility: false, inputMonitoring: false, camera: 'denied', microphone: 'denied', notifications: 'denied', localNetwork: false, location: 'denied' } }],
  ['an update waiting', { updates: { ready: { version: '3.3.5', tag: 'v3.3.5-169' }, auto: true } }],
  ['a long list', {
    files: merge(clone(STATE.files), {
      recent: many(40, (i) => ({ text: `Recent item ${i}`, at: 1700000000000 - i, dir: i % 2 ? 'in' : 'out' })),
      sent: many(40, (i) => ({ name: `Sent ${i}.txt`, at: 1700000000000 - i })),
      incoming: many(10, (i) => ({ id: `in-${i}`, name: `In ${i}.txt`, size: 1000 + i, got: i * 10 })),
    }),
    notifs: merge(clone(STATE.notifs), { history: many(60, (i) => ({ id: `n-${i}`, app: 'com.test', appName: 'Test', title: `Notice ${i}`, body: `Body ${i}`, at: 1700000000000 - i })) }),
    clipboard: merge(clone(STATE.clipboard), { history: many(60, (i) => ({ id: `c-${i}`, text: `Clip ${i}`, at: 1700000000000 - i, dir: i % 2 ? 'in' : 'out' })) }),
  }],
  ['an error under a switch', {
    history: { save: true, days: 7, error: 'Couldn’t unlock the saved history' },
    files: merge(clone(STATE.files), { error: 'Couldn’t read the folder' }),
    sharing: merge(clone(STATE.sharing), { error: 'Screen Recording isn’t allowed' }),
    web: { cfg: {}, devices: [], share: { on: true, busy: true, error: 'Couldn’t share the folder' } },
  }],
  ['mesh managers off', { mgr: { on: false, canManage: true, computers: [], asks: [], grants: [] } }],
  ['first run', {
    web: false, client: null, paired: [], found: [], ui: { tab: 'setup', overview: {}, setupDone: false },
    sharing: merge(clone(STATE.sharing), { screen: false, input: false, files: false, clipboard: false, audio: false, notifs: false }),
  }],
];

// The rooms each window must still have. A new room not listed here fails the run, so it gets a
// look instead of slipping past. Generated from the two windows themselves.
const ROOMS = {
  direct: ['meshmgr', 'connection', 'share', 'receive', 'cursor', 'keyboard', 'activity', 'clipboard', 'audio', 'camera', 'remote', 'deck', 'terminal', 'notifications', 'files', 'mount', 'rezume', 'apps', 'overview', 'android-overview', 'tv-overview', 'ios-overview', 'mirror', 'papps', 'ios-mirror', 'iossign', 'general', 'about', 'multi', 'calls', 'messages', 'media', 'pfiles', 'web', 'airplay', 'wd-overview', 'wd-share', 'wd-receive', 'wd-remote', 'wd-clipboard', 'wd-notifications', 'wd-files', 'wd-drop', 'wd-audio', 'wd-camera', 'drop'],
  mesh: ['connection', 'share', 'receive', 'cursor', 'keyboard', 'activity', 'clipboard', 'audio', 'camera', 'remote', 'deck', 'iossign', 'rezume', 'terminal', 'notifications', 'files', 'mount', 'apps', 'phone', 'overview', 'android-overview', 'tv-overview', 'ios-overview', 'mirror', 'papps', 'ios-mirror', 'general', 'about', 'meshmgr', 'multi', 'debug', 'calls', 'messages', 'media', 'pfiles', 'web', 'airplay', 'wd-overview', 'wd-share', 'wd-receive', 'wd-remote', 'wd-clipboard', 'wd-notifications', 'wd-files', 'wd-drop', 'wd-audio', 'wd-camera', 'drop'],
};

// The small windows the Mac opens as their own HTML file, each with the preload globals its
// renderer reads. Every `.html` a Mac source loads must be listed, or the run fails.
const WINDOWS = [
  { file: 'mac/control.html' }, { file: 'mac/mesh/control.html' },
  { file: 'mac/appsend.html', globals: ['appsend'] }, { file: 'mac/audio.html', globals: ['audioApi'] }, { file: 'mac/capture.html', globals: ['capture'] },
  { file: 'mac/file-shelf-edge.html', globals: ['fileShelf'] }, { file: 'mac/file-shelf.html', globals: ['fileShelf'] }, { file: 'mac/hud.html', globals: ['hud'] },
  { file: 'mac/own-sound.html', globals: ['ownSound'] }, { file: 'mac/pcview.html', globals: ['pcview'] }, { file: 'mac/phoneview.html', globals: ['phoneview'] },
  { file: 'shared/callpop.html', globals: ['callpop'] }, { file: 'shared/camera-send.html', globals: ['cam'] }, { file: 'shared/camera-view.html', globals: ['cam'] },
  { file: 'shared/mic.html', globals: ['mic'] },
  // These two get their content from their preload, so the real preload runs with a stub ipc.
  { file: 'shared/notifpop.html', preload: 'shared/preload-notifpop.js', invoke: { 'notifpop:get': { title: 'Test', body: 'Hello', appName: 'Test', actions: ['Open'], reply: true, code: '' } } },
  { file: 'shared/proximity-lock.html', preload: 'shared/preload-proximity-lock.js' },
  { file: 'shared/rzpick.html', globals: ['rzpick'] },
];
const WINDOW_QUERY = '?language=en&lang=en&title=Test&titleKey=&titleName=Test&kind=screen&controls=1&deviceId=dev-1&screenOS=ios&phoneOS=ios&sink=default&virtual=1&w=1280&h=720&cancel=Cancel&remaining=10&seconds=10';

// The Mac sources that open a window, so a new window file cannot be added unnoticed.
const WINDOW_SOURCES = [
  'mac/main.js', 'mac/mesh/main.js', 'mac/audio.js', 'mac/appsend.js', 'mac/file-shelf.js', 'mac/hud.js', 'mac/pcapps.js',
  'mac/pcview.js', 'mac/phoneview.js', 'mac/stream.js', 'mac/mesh/stream.js', 'mac/services.js',
  'shared/camshare.js', 'shared/notifpop.js', 'shared/rzpick.js', 'shared/callwin.js', 'shared/proximity-lock-prompt.js',
  'shared/mic.js', 'shared/own-sound.js',
];

function windowsOpened() {
  const out = new Set();
  for (const rel of WINDOW_SOURCES) {
    const src = fs.readFileSync(path.join(REPO, rel), 'utf8');
    for (const m of src.matchAll(/(['"`])([\w.-]+\.html)\1/g)) {
      // A source may name the file from another folder (path.join(__dirname, '..', 'capture.html'),
      // or a dir the main process passes in): the quoted name alone is not the whole path. Take
      // the first folder it exists in, from the source's own folder upwards.
      let dir = path.dirname(path.join(REPO, rel));
      while (dir.startsWith(REPO) && !fs.existsSync(path.join(dir, m[2]))) dir = path.dirname(dir);
      if (fs.existsSync(path.join(dir, m[2]))) out.add(path.relative(REPO, path.join(dir, m[2])));
    }
  }
  return [...out].sort();
}

async function openPage(conn, url, bridge) {
  const page = await cdp.newPage(conn, 'about:blank');
  const { sessionId } = page;
  await conn.send('Accessibility.enable', {}, sessionId);
  await conn.send('Page.addScriptToEvaluateOnNewDocument', { source: bridge }, sessionId);
  const loaded = new Promise((res, rej) => {
    const timer = setTimeout(() => { off(); rej(new Error(`${url} did not load`)); }, 15000);
    const off = conn.on((m) => {
      if (m.sessionId === sessionId && m.method === 'Page.loadEventFired') { clearTimeout(timer); off(); res(); }
    });
  });
  await conn.send('Page.navigate', { url }, sessionId);
  await loaded;
  return page;
}

const WIDGET = new Set(['button', 'link', 'checkbox', 'radio', 'switch', 'tab', 'slider', 'spinbutton', 'combobox', 'textbox', 'searchbox', 'menuitem', 'menuitemcheckbox', 'menuitemradio', 'option', 'treeitem', 'gridcell']);

// Every widget in the page's accessibility tree that has no accessible name.
async function unnamedWidgets(conn, sessionId) {
  const { nodes } = await conn.send('Accessibility.getFullAXTree', {}, sessionId);
  const out = [];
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
    out.push(`${role} ${what}`);
  }
  return out;
}

// Build every room of one window from `state`, as ui-start.js builds it, and show one at a time.
async function buildRooms(conn, sessionId, state) {
  return cdp.evaluate(conn, sessionId, `(() => {
    window.__rooms = [];
    window.__STATE = ${JSON.stringify(state)};
    window.__DUP = [];
    // The shell's own pages go: this builds every room itself, and two nodes with one id would
    // make the walk (and a selector) ambiguous.
    document.getElementById('pages').replaceChildren();
    UI.webDev = ${JSON.stringify(state.web && state.web.devices && state.web.devices.length ? state.web.devices[0].id : null)};
    for (const def of UI.tabs) {
      // Only what the shell can show in this state: a web device's page needs a device, and a
      // feature page hides itself when the feature is off (ui-start.js).
      if (def.web && !UI.webDev) continue;
      if (def.hidden && def.hidden(window.__STATE)) continue;
      const page = document.createElement('section');
      page.className = 'page'; page.id = 'page-' + def.id; page.setAttribute('role', 'tabpanel'); page.hidden = true;
      const h1 = document.createElement('h1'); const span = document.createElement('span');
      span.textContent = I18n.t(def.heading || def.title); h1.append(span);
      const desc = document.createElement('p');
      desc.textContent = I18n.t(def.desc || '', { me: I18n.t('this computer') });
      const titles = document.createElement('div'); titles.className = 'titles'; titles.append(h1, desc);
      const head = document.createElement('header'); head.className = 'page-head'; head.append(titles);
      page.append(head);
      const body = document.createElement('div'); body.className = 'page-body';
      // As ui-start.js builds it: the master switch is a labelled row at the top, not a header control.
      if (def.master) {
        const master = UI.switch((v) => def.master.set(v), { label: I18n.t(def.master.label || def.title) });
        body.append(UI.card('', [UI.row(I18n.t(def.master.label || def.title), '', [master.el])], { cls: 'keep-on' }));
      }
      page.append(body);
      document.getElementById('pages').append(page);
      let render = () => {};
      try { render = def.build(body, page) || (() => {}); } catch (e) { window.__rooms.push({ id: def.id, error: 'build: ' + e.message }); continue; }
      UI.state = JSON.parse(JSON.stringify(window.__STATE));
      try { render(UI.state); } catch (e) { window.__rooms.push({ id: def.id, error: 'render: ' + e.message }); continue; }
      // No id twice in one page: two nodes with the same id make aria-labelledby and labels ambiguous.
      const seen = new Map();
      for (const n of page.querySelectorAll('[id]')) {
        const id = n.getAttribute('id');
        if (seen.has(id)) window.__DUP.push(def.id + ': #' + id + ' on ' + seen.get(id) + ' and ' + n.tagName);
        else seen.set(id, n.tagName);
      }
      window.__rooms.push({ id: def.id, page });
    }
    // No id twice in the whole window either (sidebar, banners, pages together).
    const docIds = new Map();
    for (const n of document.querySelectorAll('[id]')) {
      const id = n.getAttribute('id');
      if (docIds.has(id)) window.__DUP.push('document: #' + id + ' on ' + docIds.get(id) + ' and ' + n.tagName);
      else docIds.set(id, n.tagName);
    }
    return { rooms: window.__rooms.map((r) => ({ id: r.id, error: r.error || '' })), dup: window.__DUP, tabs: UI.tabs.map((t) => t.id) };
  })()`);
}

// One window, every state: build, walk each room's accessibility tree, collect unnamed controls
// and duplicate ids.
async function window(conn, mode) {
  const url = pathToFileUrl(path.join(REPO, mode === 'mesh' ? 'mac/mesh/control.html' : 'mac/control.html'));
  const unnamed = [];
  const dups = [];
  const reached = new Set();
  let tabs = [];
  for (const [name, patch] of STATES) {
    const state = clone(STATE);
    merge(state, patch);
    if (patch.web !== false) state.web = merge(clone(state.web || {}), { devices: [clone(WEB_DEV)] });
    const page = await openPage(conn, url, `${BRIDGE}\nwindow.__STATE = ${JSON.stringify(state)};`);
    try {
      const built = await buildRooms(conn, page.sessionId, state);
      const errors = built.rooms.filter((r) => r.error);
      assert.deepStrictEqual(errors, [], `${mode}, ${name}: every room builds and renders`);
      // The sidebar carries no New pill (#263 1.9): a badge there is a count or status.
      const navPills = await cdp.evaluate(conn, page.sessionId, `document.querySelectorAll('#nav .new-pill').length`);
      assert.strictEqual(navPills, 0, `${mode}, ${name}: no New pill in the sidebar`);
      tabs = built.tabs;
      for (const r of built.rooms) reached.add(r.id);
      dups.push(...built.dup.map((d) => `${mode}, ${name}: ${d}`));
      for (const room of built.rooms) {
        await cdp.evaluate(conn, page.sessionId, `(() => { for (const r of window.__rooms) if (r.page) r.page.hidden = r.id !== ${JSON.stringify(room.id)}; })()`);
        for (const line of await unnamedWidgets(conn, page.sessionId)) unnamed.push(`${mode}, ${name}, ${room.id}: ${line}`);
        // An error under a switch reaches the switch's accessibility description.
        if (name === 'an error under a switch' && room.id === 'notifications') {
          const { nodes } = await conn.send('Accessibility.getFullAXTree', {}, page.sessionId);
          const sw = nodes.find((n) => !n.ignored && (n.role && n.role.value) === 'switch' && n.name && n.name.value === 'Keep history');
          const desc = sw && sw.description ? sw.description.value : '';
          assert.match(desc, /unlock the saved history/, 'an error under a switch is read with it');
        }
        // A busy switch says so, and its error is its description.
        if (name === 'an error under a switch' && room.id === 'airplay') {
          const { nodes } = await conn.send('Accessibility.getFullAXTree', {}, page.sessionId);
          const sws = nodes.filter((n) => !n.ignored && (n.role && n.role.value) === 'switch');
          const sw = sws.find((n) => n.name && n.name.value === 'Share a folder') || sws[0];
          const busy = sw && (sw.properties || []).find((p) => p.name === 'busy');
          const desc = sw && sw.description ? sw.description.value : '';
          assert.ok(busy && busy.value.value, 'a busy switch says it is busy');
          assert.match(desc, /share the folder/, 'the folder-sharing error is read with its switch');
        }
      }
      // A clickable thing that is not a control and holds no control: no keyboard path at all.
      const clickable = await cdp.evaluate(conn, page.sessionId, `(() => {
        const bad = [];
        for (const r of window.__rooms) {
          for (const n of r.page.querySelectorAll('*')) {
            if (typeof n.onclick !== 'function') continue;
            if (n.closest('[hidden]')) continue;
            const tag = n.tagName.toLowerCase();
            if (tag === 'button' || tag === 'a' || tag === 'input' || tag === 'select' || tag === 'textarea') continue;
            if (n.tabIndex >= 0 || n.getAttribute('role')) continue;
            if (n.querySelector('input,select,textarea,button,a[href],[tabindex],[role="button"]')) continue;
            bad.push(r.id + ': ' + n.tagName + '.' + String(n.className || '').split(/\\s+/)[0] + ' "' + (n.textContent || '').trim().slice(0, 30) + '"');
          }
        }
        return bad;
      })()`);
      for (const c of clickable) unnamed.push(`${mode}, ${name}: clickable but not focusable, ${c}`);
    } finally {
      await conn.send('Target.closeTarget', { targetId: page.targetId }).catch(() => {});
    }
  }
  return { unnamed, dups, reached: [...reached].sort(), tabs };
}

// The small windows: each real HTML file with fake preload globals (or its real preload and a
// stub ipc), checking every widget's name.
function preloadSource(file, invoke) {
  const src = fs.readFileSync(path.join(REPO, file), 'utf8');
  return `
    (() => {
      window.__preErrors = [];
      window.addEventListener('error', (e) => window.__preErrors.push(String(e.message)));
      const invoke = ${JSON.stringify(invoke || {})};
      const ipcRenderer = {
        send(ch) { (window.__sent = window.__sent || []).push(ch); }, removeListener() {},
        invoke(ch) { return Promise.resolve(invoke[ch]); },
        on() {}, once() {},
      };
      window.require = (m) => (m === 'electron' ? { ipcRenderer, contextBridge: { exposeInMainWorld(k, v) { window[k] = v; } } } : {});
      window.process = window.process || { platform: 'darwin' };
      try {
        ${src}
      } catch (e) {
        window.__preErrors.push('preload: ' + e.message);
      }
    })();`;
}

async function smallWindows(conn) {
  const unnamed = [];
  for (const w of WINDOWS) {
    if (w.file === 'mac/control.html' || w.file === 'mac/mesh/control.html') continue;
    const fake = w.preload ? preloadSource(w.preload, w.invoke) : `
      (() => {
        const make = () => new Proxy({}, { get(t, k) {
          if (k === 'then' || typeof k !== 'string') return undefined;
          if (!(k in t)) t[k] = (...a) => Promise.resolve();
          return t[k];
        } });
        for (const name of ${JSON.stringify(w.globals || [])}) window[name] = make();
        window.macshare = make();
      })();`;
    const page = await openPage(conn, pathToFileUrl(path.join(REPO, w.file)) + WINDOW_QUERY, fake);
    try {
      for (const line of await unnamedWidgets(conn, page.sessionId)) unnamed.push(`${w.file}: ${line}`);
    } finally {
      await conn.send('Target.closeTarget', { targetId: page.targetId }).catch(() => {});
    }
  }
  return unnamed;
}

function pathToFileUrl(p) { return require('url').pathToFileURL(p).href; }

// The accessibility node of one element: its role and name, from Chrome's AX tree.
async function axOf(conn, sessionId, selector) {
  const { root } = await conn.send('DOM.getDocument', { depth: 0 }, sessionId);
  const { nodeId } = await conn.send('DOM.querySelector', { nodeId: root.nodeId, selector }, sessionId);
  if (!nodeId) return null;
  const { node } = await conn.send('DOM.describeNode', { nodeId }, sessionId);
  const { nodes } = await conn.send('Accessibility.getPartialAXTree', { backendNodeId: node.backendNodeId, fetchRelatives: false }, sessionId);
  const n = nodes.find((x) => !x.ignored) || nodes[0];
  return n ? { role: (n.role && n.role.value) || '', name: (n.name && n.name.value) || '' } : null;
}

// A real Cmd+K (Meta is modifier 4 in the DevTools protocol).
async function cmdK(conn, sessionId) {
  const base = { key: 'k', code: 'KeyK', windowsVirtualKeyCode: 75, nativeVirtualKeyCode: 75, modifiers: 4 };
  await conn.send('Input.dispatchKeyEvent', { ...base, type: 'rawKeyDown' }, sessionId);
  await conn.send('Input.dispatchKeyEvent', { ...base, type: 'keyUp' }, sessionId);
}

const wait = (conn, sessionId, ms = 60) => cdp.evaluate(conn, sessionId, `new Promise((r) => setTimeout(r, ${ms}))`);

// One overlay's contract: it is open, it has a role and a name, focus is inside, Tab stays inside
// (a modal promises the rest is blocked), Escape closes it, and focus goes back to the opener.
async function overlay(conn, sessionId, name, selector, expectedRoles) {
  const out = [];
  if (!(await cdp.evaluate(conn, sessionId, `!!document.querySelector(${JSON.stringify(selector)})`))) return [`${name}: did not open`];
  const ax = await axOf(conn, sessionId, selector);
  if (!ax) return [`${name}: no accessibility node`];
  if (!expectedRoles.includes(ax.role)) out.push(`${name}: role is ${ax.role}, not ${expectedRoles.join('/')}`);
  if (!ax.name.trim()) out.push(`${name}: no accessible name`);
  const inside = () => cdp.evaluate(conn, sessionId, `(() => { const o = document.querySelector(${JSON.stringify(selector)}); return !!o && o.contains(document.activeElement); })()`);
  if (!(await inside())) out.push(`${name}: focus is not inside when it opens`);
  for (const key of ['Tab', 'Tab', 'Tab']) {
    await cdp.key(conn, sessionId, key);
    if (!(await inside())) { out.push(`${name}: Tab left it`); break; }
  }
  await cdp.key(conn, sessionId, 'Tab', { shift: true });
  if (!(await inside())) out.push(`${name}: Shift+Tab left it`);
  await cdp.key(conn, sessionId, 'Escape');
  await wait(conn, sessionId);
  if (await cdp.evaluate(conn, sessionId, `!!document.querySelector(${JSON.stringify(selector)})`)) out.push(`${name}: Escape did not close it`);
  const back = await cdp.evaluate(conn, sessionId, `(() => { const a = document.activeElement; return a && a !== document.body && a.isConnected ? (a.tagName + '.' + String(a.className || '').split(/\\s+/)[0]) : 'none'; })()`);
  if (back === 'none') out.push(`${name}: focus was not returned`);
  return out;
}

// One popup from a room row: the row's own button, focused and pressed with Enter, then the contract.
async function popupCase(conn, mode, state, rowLabel, name, selector) {
  const problems = [];
  const page = await openPage(conn, pathToFileUrl(path.join(REPO, mode === 'mesh' ? 'mac/mesh/control.html' : 'mac/control.html')), `${BRIDGE}\nwindow.__STATE = ${JSON.stringify(state)};`);
  try {
    await buildRooms(conn, page.sessionId, state);
    const opener = await cdp.evaluate(conn, page.sessionId, `(() => {
      for (const r of window.__rooms) r.page.hidden = r.id !== 'multi';
      const card = [...document.querySelectorAll('#page-multi .card-wrap')].find((c) => ((c.querySelector('.card-title') || {}).textContent || '').startsWith(${JSON.stringify(rowLabel)}));
      const btn = card && [...card.querySelectorAll('button')].find((b) => !b.disabled);
      if (!btn) return false;
      btn.focus();
      return document.activeElement === btn;
    })()`);
    if (!opener) return [`${name}: no button in the ${rowLabel} row`];
    await cdp.key(conn, page.sessionId, 'Enter');
    await wait(conn, page.sessionId);
    problems.push(...await overlay(conn, page.sessionId, name, selector, ['dialog']));
  } finally {
    await conn.send('Target.closeTarget', { targetId: page.targetId }).catch(() => {});
  }
  return problems;
}

// The pairing request: a modal alert over the window that names the phone, shows the code,
// starts on Allow, keeps the keyboard, closes on Escape and gives focus back.
async function pairAlertCase(conn) {
  const problems = [];
  const state = merge(clone(STATE), { pairing: { name: 'Synthetic phone', code: '123456', allowed: false, confirmed: false } });
  const page = await openPage(conn, pathToFileUrl(path.join(REPO, 'mac/control.html')), `${BRIDGE}\nwindow.__STATE = ${JSON.stringify(state)};`);
  try {
    await wait(conn, page.sessionId, 300);
    if (!(await cdp.evaluate(conn, page.sessionId, `!!document.querySelector('.pair-pop')`))) return ['Pairing alert: did not open'];
    const ax = await axOf(conn, page.sessionId, '.pair-pop');
    if (!ax || ax.role !== 'alertdialog') problems.push(`Pairing alert: role is ${ax && ax.role}, not alertdialog`);
    if (!ax || !ax.name.trim()) problems.push('Pairing alert: no accessible name');
    const view = await cdp.evaluate(conn, page.sessionId, `(() => {
      const p = document.querySelector('.pair-pop');
      const buttons = p ? [...p.querySelectorAll('button')] : [];
      const allow = buttons.find((b) => b.textContent === 'Allow');
      return {
        text: p ? p.textContent : '',
        buttons: buttons.map((b) => b.textContent),
        allowIsActive: !!allow && document.activeElement === allow,
        active: document.activeElement ? document.activeElement.tagName + (document.activeElement.id ? '#' + document.activeElement.id : '') : 'none',
      };
    })()`);
    if (!view.text.includes('Synthetic phone')) problems.push('Pairing alert: does not name the phone');
    if (!view.text.includes('123 456')) problems.push('Pairing alert: does not show the code');
    if (!view.buttons.includes('Allow')) problems.push('Pairing alert: no Allow');
    if (!view.allowIsActive) problems.push(`Pairing alert: focus is on ${view.active}, not Allow`);
    for (const shift of [false, false, false, true]) {
      await cdp.key(conn, page.sessionId, 'Tab', shift ? { shift: true } : undefined);
      const inside = await cdp.evaluate(conn, page.sessionId, `(() => { const p = document.querySelector('.pair-pop'); return !!p && p.contains(document.activeElement); })()`);
      if (!inside) { problems.push(`Pairing alert: ${shift ? 'Shift+' : ''}Tab left it`); break; }
    }
    await cdp.key(conn, page.sessionId, 'Escape');
    await wait(conn, page.sessionId);
    if (await cdp.evaluate(conn, page.sessionId, `!!document.querySelector('.pair-pop')`)) problems.push('Pairing alert: Escape did not close it');
    const back = await cdp.evaluate(conn, page.sessionId, `(() => { const a = document.activeElement; return a && a !== document.body && a.isConnected ? (a.id || a.tagName) : 'none'; })()`);
    if (back === 'none') problems.push('Pairing alert: focus was not returned');
  } finally {
    await conn.send('Target.closeTarget', { targetId: page.targetId }).catch(() => {});
  }
  return problems;
}

// The notification toast: its text is a named keyboard button that opens it, and its progress
// is a named progress bar with its value, not only a width.
async function notifToastCase(conn) {
  const problems = [];
  const w = WINDOWS.find((x) => x.file === 'shared/notifpop.html');
  const invoke = { 'notifpop:get': { title: 'Hello', body: 'From the phone', appName: 'Test', app: 'Test', actions: ['Open'], reply: true, code: '', live: { v: 3, max: 10 } } };
  const page = await openPage(conn, pathToFileUrl(path.join(REPO, w.file)) + WINDOW_QUERY, preloadSource(w.preload, invoke));
  try {
    await wait(conn, page.sessionId, 200);
    const view = await cdp.evaluate(conn, page.sessionId, `(() => {
      const m = document.getElementById('main');
      const l = document.getElementById('live');
      return {
        tab: m.tabIndex, role: m.getAttribute('role'), name: m.getAttribute('aria-label') || '',
        live: { role: l.getAttribute('role'), name: l.getAttribute('aria-label') || '', now: l.getAttribute('aria-valuenow') },
      };
    })()`);
    if (view.tab < 0) problems.push('Notification toast: its text is not a keyboard stop');
    if (view.role !== 'button') problems.push('Notification toast: its text is not a button');
    if (!view.name.trim()) problems.push('Notification toast: its open button has no name');
    if (view.live.role !== 'progressbar') problems.push('Notification toast: the progress bar has no role');
    if (!view.live.name) problems.push('Notification toast: the progress bar has no name');
    if (view.live.now !== '3') problems.push(`Notification toast: the progress bar reads ${view.live.now}, not 3`);
    await cdp.evaluate(conn, page.sessionId, `(() => { window.__sent = []; document.getElementById('main').focus(); })()`);
    await cdp.key(conn, page.sessionId, 'Enter');
    await wait(conn, page.sessionId, 100);
    const sent = await cdp.evaluate(conn, page.sessionId, `window.__sent || []`);
    if (!sent.includes('notifpop:open')) problems.push('Notification toast: Enter did not open it');
  } finally {
    await conn.send('Target.closeTarget', { targetId: page.targetId }).catch(() => {});
  }
  return problems;
}

async function overlayContracts(conn) {
  const problems = [];
  const page = await openPage(conn, pathToFileUrl(path.join(REPO, 'mac/mesh/control.html')), `${BRIDGE}\nwindow.__STATE = ${JSON.stringify(STATE)};`);
  try {
    // The sidebar's Search, opened from a focused control with the real Cmd+K.
    await cdp.evaluate(conn, page.sessionId, `(() => { const n = document.querySelector('#nav .nav-item'); if (n) n.focus(); return !!n; })()`);
    await cmdK(conn, page.sessionId);
    problems.push(...await overlay(conn, page.sessionId, 'Search', '.search-pop', ['dialog']));
  } finally {
    await conn.send('Target.closeTarget', { targetId: page.targetId }).catch(() => {});
  }
  // Multi-device's warning that turns Mesh on, and the mesh manager's warning.
  problems.push(...await popupCase(conn, 'direct', clone(STATE), 'Mesh mode', 'Multi-device warning', '.pair-pop.mesh-pop'));
  problems.push(...await popupCase(conn, 'mesh', merge(clone(STATE), { mgr: { on: false, canManage: true, computers: [], asks: [], grants: [] } }), 'Mesh managers', 'Mesh managers warning', '.pair-pop.mesh-pop'));
  return problems;
}


async function main() {
  // The row kit draws only in the two Mac windows: nowhere else can its naming double.
  const loaders = WINDOWS.map((w) => w.file).filter((rel) => /<script[^>]+src="[^"]*control\.js"/.test(fs.readFileSync(path.join(REPO, rel), 'utf8')));
  assert.deepStrictEqual(loaders, ['mac/control.html', 'mac/mesh/control.html'], 'only the two Mac windows load the row kit');

  // Every window file the Mac loads is in the list.
  const opened = windowsOpened();
  const listed = new Set(WINDOWS.map((w) => w.file));
  assert.deepStrictEqual(opened.filter((rel) => !listed.has(rel)), [], 'every window file the Mac loads is in WINDOWS');

  const profile = path.join(os.tmpdir(), 'twindesk-mac-a11y');
  const inst = await cdp.launch({ profile });
  try {
    // Separate profiles keep all three walks in the foreground. Run keyboard
    // and overlay checks only after the walks have finished.
    const isolated = async (walk) => {
      const other = await cdp.launch({ profile });
      try { return await walk(other.conn); }
      finally { await cdp.close(other); }
    };
    const walks = await Promise.allSettled([
      window(inst.conn, 'direct'), isolated(conn => window(conn, 'mesh')), isolated(smallWindows),
    ]);
    for (const walk of walks) if (walk.status === 'rejected') throw walk.reason;
    const [direct, mesh, windows] = walks.map(walk => walk.value);
    // Every room it shows is listed, and every listed room still exists (a new room fails).
    for (const [mode, r] of [['direct', direct], ['mesh', mesh]]) {
      assert.deepStrictEqual(r.reached.filter((id) => !ROOMS[mode].includes(id)), [], `${mode}: every room it shows is in ROOMS`);
      assert.deepStrictEqual(ROOMS[mode].filter((id) => !r.tabs.includes(id)), [], `${mode}: every room in ROOMS still exists`);
    }
    const all = [...direct.unnamed, ...mesh.unnamed, ...windows];
    if (all.length) {
      console.log(`mac-window-a11y: ${all.length} problem(s)`);
      for (const line of all) console.log('  ' + line);
    }
    assert.deepStrictEqual(all, [], 'every control has an accessible name, and a clickable thing is a control');
    const dups = [...direct.dups, ...mesh.dups];
    assert.deepStrictEqual(dups, [], 'no id is used twice in one page');
    console.log(`mac-window-a11y: ok (${STATES.length} states, ${ROOMS.direct.length} Direct rooms, ${ROOMS.mesh.length} Multi-device rooms, ${WINDOWS.length} window files, 0 unnamed)`);

    // The pairing banner: its message is one polite live region, and the code is not in it.
    const { conn } = inst;
    const page = await openPage(conn, pathToFileUrl(path.join(REPO, 'mac/control.html')), `${BRIDGE}\nwindow.__STATE = ${JSON.stringify(STATE)};`);
    try {
      await cdp.evaluate(conn, page.sessionId, `(() => {
        const s = Object.assign({}, window.__STATE, { pairing: { name: 'Synthetic phone', code: '123456', wired: false, allowed: false, confirmed: false } });
        for (const fn of window.__onStateFns || []) fn(s);
      })()`);
      const banner = await cdp.evaluate(conn, page.sessionId, `(() => {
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
      await conn.send('Target.closeTarget', { targetId: page.targetId }).catch(() => {});
    }

    const overlays = await overlayContracts(conn);
    if (overlays.length) {
      console.log(`mac-window-a11y: ${overlays.length} overlay problem(s)`);
      for (const line of overlays) console.log('  ' + line);
    }
    assert.deepStrictEqual(overlays, [], 'an overlay names itself, holds focus, closes on Escape and returns it');
    console.log('mac-window-a11y: ok (Search, the Multi-device warning and the mesh managers warning: named, focus held, Escape, focus back)');

    const pair = await pairAlertCase(conn);
    if (pair.length) {
      console.log(`mac-window-a11y: ${pair.length} pairing alert problem(s)`);
      for (const line of pair) console.log('  ' + line);
    }
    assert.deepStrictEqual(pair, [], 'the pairing request is a named alert that keeps the keyboard');
    console.log('mac-window-a11y: ok (the pairing alert: named, code shown, Allow default, Escape, focus back)');

    const toast = await notifToastCase(conn);
    if (toast.length) {
      console.log(`mac-window-a11y: ${toast.length} notification toast problem(s)`);
      for (const line of toast) console.log('  ' + line);
    }
    assert.deepStrictEqual(toast, [], 'the notification toast is reachable and says what it is');
    console.log('mac-window-a11y: ok (the notification toast: a named keyboard button, a named progress bar)');
  } finally {
    await cdp.close(inst);
  }
}

const started = Date.now();
main().then(() => {
  if (Date.now() - started > 300000) { console.log('mac-window-a11y: the run took over five minutes'); process.exitCode = 1; }
}, (e) => {
  console.log('FAIL ' + (e && e.message ? e.message : e));
  process.exitCode = 1;
});
