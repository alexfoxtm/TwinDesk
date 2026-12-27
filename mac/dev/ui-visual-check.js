#!/usr/bin/env node
// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The look of the real screens (DESIGN.md): the Mac windows (mac/control.html, mac/mesh/control.html,
// mac/settings.html) and TwinDesk Web (web/) from this checkout, with their own scripts and
// stylesheets, a stub bridge and fixture state only, in headless Chrome. Every page is drawn at the
// normal and the minimum window size, light and dark, saved as a PNG, and measured for horizontal
// overflow, clipped controls and row text under a control. Look at the PNGs: the measurements say nothing about hierarchy.
//
//   node mac/dev/ui-visual-check.js --out DIR [--only mac,mesh,settings,web] [--pages overview,files|all] [--lang de] [--peer android]
//
// --lang draws the Mac windows with that catalog of shared/lang; TwinDesk Web stays in English.
// --peer android draws the Mac windows beside a phone (the default is a computer): some rows are only there then.
// DIR must be outside the repository. The browser is one this script starts itself, with a new
// temporary profile that is removed afterwards; it never attaches to a running Chrome. No Electron:
// the traffic lights and the Simple look's vibrancy are the system's and are not in the pictures.
// CHROME overrides the browser path. Exit: 0 nothing found; 1 any of those, or a page
// that threw or did not draw; 2 bad arguments, no Chrome or no WebSocket (nothing was checked).
'use strict';

const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');

const REPO = fs.realpathSync(path.join(__dirname, '../..'));
const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const stop = (msg) => { console.error(`ui-visual-check: ${msg}`); process.exit(2); };

const SURFACES = ['mac', 'mesh', 'settings', 'web'];
const DEFAULT_PAGES = ['overview', 'connection', 'share', 'receive', 'clipboard', 'files', 'notifications', 'audio', 'keyboard', 'deck', 'web', 'about', 'general'];
const args = {};
for (let i = 2; i < process.argv.length; i += 2) {
  const m = /^--(out|only|pages|lang|peer)$/.exec(process.argv[i]);
  if (!m || process.argv[i + 1] == null) stop('usage: --out DIR [--only mac,mesh,settings,web] [--pages overview,files|all] [--lang de] [--peer android]');
  args[m[1]] = process.argv[i + 1];
}
if (!args.out) stop('--out DIR is required (a folder outside the repository)');
const only = args.only ? args.only.split(',') : SURFACES;
for (const s of only) if (!SURFACES.includes(s)) stop(`unknown surface "${s}"; use ${SURFACES.join(', ')}`);
const lang = args.lang || 'en';
if (!fs.existsSync(path.join(REPO, 'shared/lang', `${lang}.js`))) stop(`no catalog shared/lang/${lang}.js`);
const peerOs = args.peer || 'mac';
if (!['mac', 'android'].includes(peerOs)) stop(`unknown peer "${peerOs}"; use mac or android`);
const pages = args.pages === 'all' ? null : (args.pages ? args.pages.split(',') : DEFAULT_PAGES);

// The nearest folder that exists, resolved, so a link into the repository is seen as one.
function resolved(p) {
  const abs = path.resolve(p);
  return fs.existsSync(abs) ? fs.realpathSync(abs) : path.join(resolved(path.dirname(abs)), path.basename(abs));
}
const OUT = resolved(args.out);
if (OUT === REPO || OUT.startsWith(REPO + path.sep)) stop(`--out must be outside the repository (${REPO})`);
if (!fs.existsSync(CHROME)) stop(`no Chrome at ${CHROME}; set CHROME=<path>. Nothing was checked.`);
if (typeof WebSocket !== 'function') stop('this Node has no WebSocket; use the version in .node-version. Nothing was checked.');
fs.mkdirSync(OUT, { recursive: true });

const cdp = require('../../shared/test/deck-browser/cdp.js');
const { STATE } = require('../../shared/test/mac-window-refresh.js');
const { MIN } = require('../window-bounds.js');

const SCHEMES = ['light', 'dark'];
// The windows' own sizes: createWindow in mac/main.js, MIN in mac/window-bounds.js, and the one
// size of mac/settings-window.js. The web page at a phone, a small phone and a computer.
const MAC_SIZES = [{ name: 'normal', width: 960, height: 650 }, { name: 'min', ...MIN }];
const SETTINGS_SIZES = [{ name: 'normal', width: 760, height: 600 }];
const WEB_SIZES = [
  { name: 'wide', width: 1280, height: 800 },
  { name: 'phone', width: 390, height: 844, mobile: true },
  { name: 'min', width: 320, height: 568, mobile: true },
];

// ---- the stubs ----

// The preload's API: the shell reads its state from it, every other call resolves to nothing.
const BRIDGE = (state) => `
window.__STATE = ${JSON.stringify(state)};
window.macshare = new Proxy({
  getState() { return Promise.resolve(JSON.parse(JSON.stringify(window.__STATE))); },
  pageVisible() { return false; },
}, {
  get(t, k) {
    if (k in t) return t[k];
    if (k === 'then' || k === 'openSettingsWindow' || typeof k !== 'string') return undefined;
    return () => Promise.resolve();
  },
});`;

// The computer TwinDesk Web talks to: it welcomes a paired browser and answers its pings.
const WEB_PEER = `
(() => {
  if (!PAIRED) return;
  localStorage.setItem('twindesk.web', JSON.stringify({ creds: { id: 'web-1', key: 'stub', token: 'stub' } }));
  const at = Date.now();
  const first = [
    { t: 'welcome', token: 'stub', link: 'Wi-Fi', pc: { id: 'pc-1', name: 'Work Mac', os: 'mac', version: '3.3.4', host: 'work-mac.local', port: 47870, ips: ['192.0.2.10'], control: true, media: null, mount: null, devices: [] } },
    { t: 'clip', text: 'A copied line of text', at, from: 'pc', history: [{ text: 'A copied line of text', at, from: 'pc' }, { text: 'https://example.com/a/long/address/that/has/to/fit', at: at - 60000, from: 'me' }] },
    { t: 'chat.all', items: [{ id: 'c1', from: 'pc', at, text: 'A note from the computer' }, { id: 'c2', from: 'me', at, file: { fid: 'f1', name: 'A photo with a rather long file name.jpg', size: 2400000, got: 2400000 } }] },
    { t: 'notifs.all', items: [{ id: 'n1', app: 'Mail', title: 'New message', body: 'The body of a notification that is long enough to wrap', at }] },
  ];
  window.WebSocket = class extends EventTarget {
    constructor() {
      super();
      this.readyState = 0;
      setTimeout(() => { this.readyState = 1; this.onopen && this.onopen({}); for (const m of first) this.push(m); }, 0);
    }
    push(m) { if (this.onmessage) this.onmessage({ data: JSON.stringify(m) }); }
    send(raw) { try { const m = JSON.parse(raw); if (m.t === 'ping') this.push({ t: 'pong', at: m.at - 12 }); } catch (_) {} }
    close() { this.readyState = 3; }
  };
})();
window.fetch = () => Promise.reject(new Error('ui-visual-check: no network'));`;

// web/ on a loopback port of its own: the page asks for /app.css, so a file address cannot serve it.
const TYPES = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.png': 'image/png', '.woff2': 'font/woff2' };
function serveWeb() {
  const root = path.join(REPO, 'web');
  const server = http.createServer((req, res) => {
    const rel = decodeURIComponent(new URL(req.url, 'http://localhost').pathname).replace(/^\/+/, '') || 'index.html';
    const file = path.join(root, rel);
    if (!file.startsWith(root + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' });
    return fs.createReadStream(file).pipe(res);
  });
  return new Promise((res) => server.listen(0, '127.0.0.1', () => res(server)));
}

// ---- what is measured, in the page ----

// Horizontal overflow: the document, or a vertical scroller that also scrolls sideways. A clipped
// control: a visible control that a clipping ancestor or the window cuts at the left or right, or
// (a clip that cannot scroll) at the top or bottom; or whose own label is wider than its box.
// Covered text: a row's words under that row's own controls.
function measure() {
  const out = [];
  const name = (n) => `${n.tagName.toLowerCase()}${n.id ? `#${n.id}` : ''}${typeof n.className === 'string' && n.className ? `.${n.className.trim().split(/\s+/).join('.')}` : ''}`;
  const text = (n) => (n.getAttribute('aria-label') || n.textContent || n.value || '').trim().replace(/\s+/g, ' ').slice(0, 40);
  const shown = (n) => n.checkVisibility({ opacityProperty: true, visibilityProperty: true });
  const root = document.scrollingElement;
  if (root.scrollWidth > root.clientWidth + 1) out.push(`overflow: the document is ${root.scrollWidth - root.clientWidth}px wider than the window`);
  const style = new Map();
  const css = (n) => { let s = style.get(n); if (!s) style.set(n, s = getComputedStyle(n)); return s; };
  for (const n of document.body.querySelectorAll('*')) {
    if (n.scrollWidth <= n.clientWidth + 1 || !n.clientWidth) continue;
    const s = css(n);
    if (/auto|scroll/.test(s.overflowX) && /auto|scroll/.test(s.overflowY) && n.scrollHeight > n.clientHeight + 1 && shown(n)) {
      out.push(`overflow: ${name(n)} scrolls sideways by ${n.scrollWidth - n.clientWidth}px`);
    }
  }
  const CONTROLS = 'button, input:not([type=hidden]), select, textarea, a[href], [role=button], [role=switch], [role=tab], [role=link]';
  for (const n of document.querySelectorAll(CONTROLS)) {
    if (!shown(n)) continue;
    const r = n.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) continue;
    const label = `${name(n)} "${text(n)}"`;
    if (r.right > innerWidth + 1 || r.left < -1) {
      let reach = false; // inside something that scrolls sideways it can still be reached
      for (let p = n.parentElement; p; p = p.parentElement) if (/auto|scroll/.test(css(p).overflowX) && p.scrollWidth > p.clientWidth) reach = true;
      if (!reach) out.push(`clipped: ${label} is cut by the window`);
    }
    for (let p = n.parentElement; p && p !== document.body; p = p.parentElement) {
      const s = css(p);
      if (s.overflowX === 'visible' && s.overflowY === 'visible') continue;
      const b = p.getBoundingClientRect();
      const x = Math.max(r.right - b.right, b.left - r.left);
      const y = Math.max(r.bottom - b.bottom, b.top - r.top);
      if (/hidden|clip/.test(s.overflowX) && x > 1) { out.push(`clipped: ${label} sticks out of ${name(p)} by ${Math.round(x)}px sideways`); break; }
      if (/hidden|clip/.test(s.overflowY) && y > 1) { out.push(`clipped: ${label} sticks out of ${name(p)} by ${Math.round(y)}px up or down`); break; }
      if (/auto|scroll/.test(s.overflowX) || /auto|scroll/.test(s.overflowY)) break; // reachable by scrolling
    }
    for (const t of [n, ...n.querySelectorAll('*')]) {
      if (/hidden|clip/.test(css(t).overflowX) && t.clientWidth && t.scrollWidth > t.clientWidth + 1 && t.textContent.trim() && !/^(INPUT|SELECT|TEXTAREA)$/.test(t.tagName)) {
        out.push(`cut label: ${label} needs ${t.scrollWidth - t.clientWidth}px more`);
        break;
      }
    }
  }
  // A row's words under its own controls: the real line rectangles against each control's box.
  for (const row of document.querySelectorAll('.row')) {
    const words = row.querySelector(':scope > .text');
    if (!words || !shown(words)) continue;
    const range = document.createRange();
    range.selectNodeContents(words);
    // Words behind an ellipsis are measured to the edge of the box that cuts them.
    const edges = [words, ...words.querySelectorAll('*')].filter((n) => /hidden|clip/.test(css(n).overflowX)).map((n) => n.getBoundingClientRect());
    const lines = [...range.getClientRects()].filter((r) => r.width > 1 && r.height > 1).map((r) => {
      const cut = edges.filter((e) => e.top <= r.top + 1 && e.bottom >= r.bottom - 1);
      return { top: r.top, bottom: r.bottom, left: Math.max(r.left, ...cut.map((e) => e.left)), right: Math.min(r.right, ...cut.map((e) => e.right)) };
    });
    for (const n of row.querySelectorAll(CONTROLS)) {
      if (words.contains(n) || !shown(n)) continue;
      const c = n.getBoundingClientRect();
      const under = Math.max(0, ...lines.map((r) => (r.top < c.bottom - 1 && r.bottom > c.top + 1 ? Math.min(r.right, c.right) - Math.max(r.left, c.left) : 0)));
      if (under > 1) { out.push(`covered: ${name(n)} "${text(n)}" lies over the row text "${text(words)}" by ${Math.round(under)}px`); break; }
    }
  }
  return [...new Set(out)];
}

// ---- the run ----

const settle = (conn, sid) => cdp.evaluate(conn, sid, 'document.fonts.ready.then(() => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 120))))');

async function until(conn, sid, expression, what) {
  for (let i = 0; i < 60; i++) {
    if (await cdp.evaluate(conn, sid, expression)) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`${what} did not draw`);
}

async function open(conn, { url, size, scheme, stub }) {
  const page = await cdp.newPage(conn, 'about:blank');
  const sid = page.sessionId;
  const errors = [];
  const off = conn.on((m) => {
    if (m.sessionId !== sid || m.method !== 'Runtime.exceptionThrown') return;
    const d = m.params.exceptionDetails;
    errors.push(`threw: ${((d.exception && d.exception.description) || d.text).split('\n')[0]}`);
  });
  await conn.send('Emulation.setDeviceMetricsOverride', { width: size.width, height: size.height, deviceScaleFactor: 2, mobile: !!size.mobile }, sid);
  if (size.mobile) await conn.send('Emulation.setTouchEmulationEnabled', { enabled: true }, sid);
  await conn.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }, { name: 'prefers-reduced-motion', value: 'reduce' }] }, sid);
  await conn.send('Page.addScriptToEvaluateOnNewDocument', { source: stub }, sid);
  const loaded = cdp.waitEvent(conn, 'Page.loadEventFired', sid, 15000);
  loaded.catch(() => {}); // a failed navigation is reported by the line below, not by this timer
  const nav = await conn.send('Page.navigate', { url }, sid);
  if (nav.errorText) throw new Error(`${url}: ${nav.errorText}`);
  await loaded;
  return { sid, errors, close: async () => { off(); await conn.send('Target.closeTarget', { targetId: page.targetId }).catch(() => {}); } };
}

let shots = 0;
const problems = new Map(); // what was found -> the pictures it was found in
const problem = (label, what) => problems.set(what, [...(problems.get(what) || []), label]);
async function shoot(conn, page, label) {
  await settle(conn, page.sid);
  const found = await cdp.evaluate(conn, page.sid, `(${measure})()`);
  const { data } = await conn.send('Page.captureScreenshot', { format: 'png', optimizeForSpeed: true }, page.sid);
  fs.writeFileSync(path.join(OUT, `${label}.png`), Buffer.from(data, 'base64'));
  shots += 1;
  for (const f of [...page.errors.splice(0), ...found]) problem(label, f);
}

async function macWindow(conn, mode) {
  const file = mode === 'mesh' ? 'mac/mesh/control.html' : 'mac/control.html';
  const state = JSON.parse(JSON.stringify(STATE));
  state.ui.tab = 'overview';
  // The app always sends these two (mac/main.js); without them Mouse and Keyboard draw an empty note.
  state.kvm = { pcSide: 'right', along: null, mouse: true, keyboard: true, linked: true, driveOther: true, beDriven: true, resistancePx: 120, speed: 1, scrollSpeed: 1, gestures: true, ble: true };
  state.keys = { hotkey: 'AltRight' };
  if (peerOs === 'android') Object.assign(state.client, { id: 'phone-1', name: 'Pixel Fold', os: 'android' });
  const url = `${pathToFileURL(path.join(REPO, file)).href}?language=${lang}&look=glass&tab=overview`;
  for (const size of MAC_SIZES) {
    for (const scheme of SCHEMES) {
      state.look = { ...state.look, theme: scheme };
      const page = await open(conn, { url, size, scheme, stub: BRIDGE(state) });
      try {
        await until(conn, page.sid, `!!document.querySelector('#nav .nav-item') && !!document.querySelector('.page:not([hidden]) h1')`, file);
        const ids = await cdp.evaluate(conn, page.sid, `[...document.querySelectorAll('.page')].map((p) => p.id.replace('page-', ''))`);
        for (const id of ids.filter((x) => !pages || pages.includes(x))) {
          await cdp.evaluate(conn, page.sid, `dispatchEvent(new CustomEvent('macshare-go', { detail: ${JSON.stringify(id)} })); document.getElementById('content').scrollTop = 0`);
          // A page with no device for it sends the window elsewhere; that page has its own picture.
          if (await cdp.evaluate(conn, page.sid, `!document.getElementById('page-${id}') || document.getElementById('page-${id}').hidden`)) continue;
          await shoot(conn, page, `${mode}-${id}-${size.name}-${scheme}`);
        }
      } finally { await page.close(); }
    }
  }
}

async function settingsWindow(conn) {
  const url = `${pathToFileURL(path.join(REPO, 'mac/settings.html')).href}?language=${lang}&look=glass&pane=general`;
  for (const size of SETTINGS_SIZES) {
    for (const scheme of SCHEMES) {
      const page = await open(conn, { url, size, scheme, stub: BRIDGE({ ...STATE, look: { ...STATE.look, theme: scheme } }) });
      try {
        await until(conn, page.sid, `!!document.querySelector('.settings-tab') && !!document.querySelector('.settings-pane:not([hidden]) .row')`, 'mac/settings.html');
        const n = await cdp.evaluate(conn, page.sid, `document.querySelectorAll('.settings-tab').length`);
        for (let i = 0; i < n; i++) {
          const pane = await cdp.evaluate(conn, page.sid, `(() => { document.querySelectorAll('.settings-tab')[${i}].click(); return document.querySelector('.settings-pane:not([hidden])').id.replace('pane-', ''); })()`);
          await shoot(conn, page, `settings-${pane}-${size.name}-${scheme}`);
        }
      } finally { await page.close(); }
    }
  }
}

async function webClient(conn, origin) {
  // Its pages by the ids of web/app.js, opened the way a person opens them: the sidebar or the tab
  // bar, and More for the ones the bar does not hold.
  const src = fs.readFileSync(path.join(REPO, 'web/app.js'), 'utf8');
  const list = [...src.matchAll(/^ {4}\{ id: '([a-z]+)', title: tr\('([^']+)'\)/gm)].map(([, id, title]) => ({ id, title }));
  if (list.length < 10) throw new Error(`web/app.js: found ${list.length} pages in PAGES; the pattern in this script is out of date`);
  for (const size of WEB_SIZES) {
    for (const scheme of SCHEMES) {
      const promo = await open(conn, { url: origin, size, scheme, stub: WEB_PEER.replace('PAIRED', 'false') });
      try {
        await until(conn, promo.sid, `!!document.querySelector('.page') && document.querySelector('.page').textContent.trim().length > 40`, 'web/ unpaired');
        await shoot(conn, promo, `web-unpaired-${size.name}-${scheme}`);
      } finally { await promo.close(); }
      const page = await open(conn, { url: origin, size, scheme, stub: WEB_PEER.replace('PAIRED', 'true') });
      try {
        await until(conn, page.sid, `document.querySelector('.identity .dot.good') && document.querySelectorAll('.nav button, .side .nav-item').length > 3`, 'web/ paired');
        for (const p of list.filter((x) => !pages || pages.includes(x.id))) {
          const ok = await cdp.evaluate(conn, page.sid, `(async () => {
            const wide = document.documentElement.classList.contains('wide');
            const hit = (sel) => [...document.querySelectorAll(sel)].find((b) => b.checkVisibility() && b.textContent.trim().startsWith(${JSON.stringify(p.title)}));
            if (wide) { const b = hit('.side .nav-item'); if (!b) return false; b.click(); return true; }
            const tabs = document.querySelectorAll('.nav button');
            const i = ['overview', 'receive', 'files', 'drop'].indexOf(${JSON.stringify(p.id)});
            if (i >= 0) { tabs[i].click(); return true; }
            tabs[tabs.length - 1].click();
            await new Promise((r) => setTimeout(r, 60));
            const b = hit('.sheet button, .sheet .row');
            if (!b) return false;
            b.click();
            return true;
          })()`);
          if (!ok) { problem(`web-${p.id}-${size.name}-${scheme}`, 'could not be opened from the navigation'); continue; }
          await shoot(conn, page, `web-${p.id}-${size.name}-${scheme}`);
        }
      } finally { await page.close(); }
    }
  }
}

async function main() {
  const inst = await cdp.launch({ profile: path.join(os.tmpdir(), 'twindesk-ui-visual') });
  let server = null;
  try {
    if (only.includes('mac')) await macWindow(inst.conn, 'mac');
    if (only.includes('mesh')) await macWindow(inst.conn, 'mesh');
    if (only.includes('settings')) await settingsWindow(inst.conn);
    if (only.includes('web')) {
      server = await serveWeb();
      await webClient(inst.conn, `http://127.0.0.1:${server.address().port}/`);
    }
  } finally {
    if (server) { server.closeAllConnections(); server.close(); }
    await cdp.close(inst);
  }
  if (!shots) throw new Error('no page matched, so nothing was checked');
  for (const [what, where] of problems) console.log(`${what}\n    in ${where.length > 4 ? `${where.length} pictures, first ${where[0]}` : where.join(', ')}`);
  console.log(`ui-visual-check: ${shots} screenshots in ${OUT}, ${problems.size} different problem${problems.size === 1 ? '' : 's'}`);
  if (problems.size) process.exitCode = 1;
}

main().catch((e) => { console.error(`ui-visual-check: FAIL ${e.stack || e.message}`); process.exitCode = 1; });
