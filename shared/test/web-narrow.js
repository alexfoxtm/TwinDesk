// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// TwinDesk Web on a phone (DESIGN.md, section 5): every page at 390 and 320 px, in every language of
// web/lang, drawn by the real web/ in headless Chrome with a stub computer. No control is cut by its
// card or the window, no control covers its row's words, a segmented control, the accent swatches and
// a text field sit under their label, the Send screen panel grows with its words, and the tab bar's
// labels stay apart and inside the bar. At
// 768 px, where the sidebar leaves a narrow column, nothing is cut or covered either. The remote's note
// (remote.html, which the phone apps show too) never lies over a button of the touchpad or the
// presentation remote, and the page goes back when the note does. On a touch screen segmented and small
// buttons, the accent swatches and the remote's key strip take touches 48 px high.
// Run with: node shared/test/web-narrow.js (needs Chrome and a Node with WebSocket)
'use strict';

const assert = require('assert');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');

const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
if (typeof WebSocket !== 'function' || !fs.existsSync(CHROME)) {
  console.log(`web-narrow: skipped (needs Chrome at ${CHROME} and a Node with WebSocket; a skipped run proves nothing)`);
  process.exit(0);
}

const WEB = path.resolve(__dirname, '../../web');
const cdp = require('./deck-browser/cdp.js');
const LANGS = ['en', ...fs.readdirSync(path.join(WEB, 'lang')).filter((f) => f.endsWith('.js') && f !== 'pick.js').map((f) => f.slice(0, -3))];
const WIDTHS = [390, 320, 768];

const TYPES = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.png': 'image/png', '.woff2': 'font/woff2' };
const server = http.createServer((req, res) => {
  const file = path.join(WEB, decodeURIComponent(new URL(req.url, 'http://localhost').pathname).replace(/^\/+/, '') || 'index.html');
  if (!file.startsWith(WEB + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' });
  return fs.createReadStream(file).pipe(res);
});

// The computer: it welcomes this paired browser and has a long link in its clipboard history.
const stub = (lang) => `
localStorage.setItem('twindesk.web.lang', ${JSON.stringify(lang)});
localStorage.setItem('twindesk.web', JSON.stringify({ creds: { id: 'web-1', key: 'stub', token: 'stub' } }));
window.WebSocket = class extends EventTarget {
  constructor() {
    super();
    this.readyState = 0;
    const at = Date.now();
    setTimeout(() => {
      this.readyState = 1;
      if (this.onopen) this.onopen({});
      for (const m of [
        { t: 'welcome', token: 'stub', link: 'Wi-Fi', pc: { id: 'pc-1', name: 'Work Mac', os: 'mac', version: '3.3.4', host: 'work-mac.local', port: 47870, ips: ['192.0.2.10'], control: true, extend: true, media: null, mount: null, devices: [] } },
        { t: 'clip', text: 'A line', at, from: 'pc', history: [{ text: 'A line', at, from: 'pc' }, { text: 'https://example.com/a/long/address/that/has/to/fit/on/a/phone', at, from: 'me' }] },
      ]) if (this.onmessage) this.onmessage({ data: JSON.stringify(m) });
    }, 0);
  }
  send() {}
  close() { this.readyState = 3; }
};
window.fetch = () => Promise.reject(new Error('no network'));`;

// Runs in the page, on the page that is open now: what is wrong, as text.
function wrong() {
  const out = [];
  const box = (n) => n.getBoundingClientRect();
  // Not by opacity: a page fades in, so on its first frames that would hide everything from the check.
  const shown = (n) => n.checkVisibility({ visibilityProperty: true }) && box(n).width > 1;
  const name = (n) => `${n.tagName.toLowerCase()} "${(n.getAttribute('aria-label') || n.placeholder || n.textContent || '').trim().slice(0, 40)}"`;
  const lines = (n) => { const r = document.createRange(); r.selectNodeContents(n); return [...r.getClientRects()].filter((x) => x.width > 1 && x.height > 1); };
  const CONTROLS = 'button, input, select, textarea, a[href]';
  for (const n of document.querySelectorAll(`#root :is(${CONTROLS})`)) {
    if (!shown(n)) continue;
    const r = box(n);
    let left = 0;
    let right = innerWidth;
    for (let p = n.parentElement; p; p = p.parentElement) {
      const x = getComputedStyle(p).overflowX;
      if (/auto|scroll/.test(x) && p.scrollWidth > p.clientWidth + 1) { left = -1e6; right = 1e6; break; } // reached by scrolling
      if (x !== 'visible') { left = Math.max(left, box(p).left); right = Math.min(right, box(p).right); }
    }
    if (r.right > right + 1 || r.left < left - 1) out.push(`${name(n)} is cut`);
    else if (n.matches('.btn') && r.right > box(n.parentElement).right + 1) out.push(`${name(n)} sticks out of its line`);
    else if (n.matches('.btn, .seg button') && lines(n).some((l) => l.right > r.right + 1 || l.left < r.left - 1)) out.push(`${name(n)} is narrower than its label`);
  }
  for (const row of document.querySelectorAll('.row')) {
    const text = row.querySelector(':scope > .text');
    if (!text || !shown(text)) continue;
    const words = lines(text);
    if (words.some((l) => l.right > box(row).right + 1)) out.push(`the row "${text.textContent.slice(0, 40)}" is cut`);
    for (const c of row.querySelectorAll(':scope > .ctl > *')) {
      if (!shown(c)) continue;
      const r = box(c);
      if (words.some((l) => l.top < r.bottom - 1 && l.bottom > r.top + 1 && l.right > r.left + 1 && l.left < r.right - 1)) out.push(`${name(c)} covers "${text.textContent.slice(0, 40)}"`);
      if (innerWidth < 600 && c.matches('.seg, .swatches, .field') && r.top < Math.max(...words.map((l) => l.bottom)) - 1) out.push(`${name(c)} is beside its label`);
    }
  }
  // Touched 48 high though drawn lower, except towards a control of its own group on the next line; and
  // a control always gets the touches on what is drawn of it.
  if (matchMedia('(pointer: coarse)').matches) {
    const at = (x, y) => { const h = document.elementFromPoint(x, y); return h && h.closest(CONTROLS); };
    for (const n of document.querySelectorAll('#root :is(.seg button, .btn.small, .swatches button)')) {
      if (!shown(n) || n.disabled) continue;
      n.scrollIntoView({ block: 'center' });
      const r = box(n);
      const x = r.left + r.width / 2;
      if (at(x, r.top + 1) !== n || at(x, r.bottom - 1) !== n) out.push(`${name(n)} loses touches to a neighbour`);
      const out48 = (48 - r.height) / 2 - 1;
      const near = (above) => [...n.parentElement.children].some((o) => { const b = box(o); return o !== n && (above ? b.bottom <= r.top && b.bottom > r.top - 16 : b.top >= r.bottom && b.top < r.bottom + 16); });
      if ((at(x, r.top - out48) !== n && !near(true)) || (at(x, r.bottom + out48) !== n && !near(false))) out.push(`${name(n)} is touched less than 48 px high`);
    }
  }
  for (const p of document.querySelectorAll('.present-stage.idle')) {
    const inset = parseFloat(getComputedStyle(p).paddingTop);
    if ([...p.children].some((c) => box(c).top < box(p).top + inset - 1 || box(c).bottom > box(p).bottom - inset + 1)) out.push('the words of the Send screen panel touch its edge');
  }
  const nav = document.querySelector('.nav');
  if (nav) {
    const labels = [...nav.querySelectorAll('button > span:last-child')].map((n) => box(n)).sort((a, b) => a.left - b.left);
    if (labels[0].left < box(nav).left + 4 || labels.at(-1).right > box(nav).right - 4) out.push('a tab bar label touches the edge of the bar');
    if (labels.some((l) => Math.abs(l.top - labels[0].top) > 1 || l.height > labels[0].height + 1)) out.push('the tab bar labels are not on one line');
    labels.slice(1).forEach((l, i) => { if (l.left < labels[i].right + 2) out.push('two tab bar labels touch'); });
  }
  return out;
}

// Opens page n of web/app.js as a person does: the tab bar and its More list, or the sidebar.
const OPEN = (n) => `(() => {
  const side = document.querySelectorAll('.side .nav-item');
  const tabs = document.querySelectorAll('.nav button');
  if (side.length) { if (${n} >= side.length) return false; side[${n}].click(); return true; }
  if (${n} < tabs.length) { tabs[${n}].click(); return true; }
  tabs[tabs.length - 1].click();
  const row = document.querySelectorAll('.more-row')[${n} - tabs.length];
  if (row) row.click();
  return !!row;
})()`;

// The remote with its note up, then without: the buttons the note covers, and where the first one starts.
const REMOTE = 'file://' + path.resolve(__dirname, '../../android/app/src/main/assets/web/remote.html');
const APP = `window.TD = new Proxy({}, { get: (_, k) => (k === 'lang' || k === 'tr' || k === 'move' || k === 'motion' ? undefined : () => {}) });`;
const NOTE = (mode, state) => `(async () => {
  const drawn = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 0))));
  tdRecv({ t: 'opts', mode: ${JSON.stringify(mode)}, name: 'Work Mac', connected: true });
  tdRecv({ t: 'remote.state', allowed: true });
  await drawn();
  const first = document.querySelector(${JSON.stringify(mode)} === 'pad' ? '#keys' : '#p-row');
  const before = first.getBoundingClientRect().top;
  tdRecv(${JSON.stringify(state)});
  await drawn();
  const note = document.getElementById('note').getBoundingClientRect();
  const covered = [...document.querySelectorAll('#pad-view button, #present-view button')].filter((b) => b.checkVisibility()).filter((b) => {
    const r = b.getBoundingClientRect();
    return r.top < note.bottom && r.bottom > note.top && r.left < note.right && r.right > note.left;
  }).map((b) => b.textContent.trim());
  const cut = first.parentElement.lastElementChild.getBoundingClientRect().bottom > innerHeight;
  tdRecv({ t: 'remote.state', allowed: true });
  await drawn();
  return { up: note.height > 0, covered, cut, back: first.getBoundingClientRect().top === before };
})()`;

// The viewer's display sheet: Mirror and Extend stand right on the list and leave the first display all its touches.
const SHEET = `(() => {
  const d = document.createElement('dialog');
  d.className = 'viewer-displays';
  d.innerHTML = '<div class="viewer-display-modes"><button class="btn small">Mirror</button><button class="btn small">Extend</button></div><div class="viewer-display-list"><section class="viewer-display-group"><button>Display 1</button></section></div>';
  document.body.append(d);
  d.showModal();
  const mode = d.querySelector('.btn').getBoundingClientRect();
  const first = d.querySelector('.viewer-display-group button');
  const r = first.getBoundingClientRect();
  let lost = 0;
  for (let y = r.top + 0.5; y < r.bottom; y++) if (document.elementFromPoint(mode.left + mode.width / 2, y) !== first) lost++;
  d.remove();
  return lost;
})()`;

// The touchpad's key strip: each key is touched 48 high, and the strip still counts as 40 in the stack that
// Remote.kt and Pages.swift add up, so the pad under it starts at 48 + 12 + 40 + 8.
const KEYS = `(async () => {
  tdRecv({ t: 'opts', mode: 'pad', name: 'Work Mac', connected: true });
  tdRecv({ t: 'remote.state', allowed: true });
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  const low = [...document.querySelectorAll('#keys button')].filter((b) => {
    b.scrollIntoView({ inline: 'center', block: 'nearest' });
    const r = b.getBoundingClientRect();
    const x = r.left + r.width / 2;
    return r.height !== 40 || [r.top - 3.5, r.bottom + 3.5].some((y) => document.elementFromPoint(x, y) !== b);
  }).map((b) => b.textContent);
  const strip = document.getElementById('keys');
  return { low, scrollsDown: strip.scrollHeight > strip.clientHeight, pad: document.getElementById('pad').getBoundingClientRect().top };
})()`;

async function remoteNote(inst) {
  const { targetId, sessionId: sid } = await cdp.newPage(inst.conn, 'about:blank');
  await inst.conn.send('Page.addScriptToEvaluateOnNewDocument', { source: APP }, sid);
  for (const [width, height] of [[360, 640], [320, 568], [720, 360]]) {
    await inst.conn.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: true }, sid);
    const loaded = cdp.waitEvent(inst.conn, 'Page.loadEventFired', sid, 15000);
    await inst.conn.send('Page.navigate', { url: REMOTE }, sid);
    await loaded;
    assert.deepEqual(await cdp.evaluate(inst.conn, sid, KEYS), { low: [], scrollsDown: false, pad: 108 }, `remote pad at ${width}x${height}: every key is touched 48 px high`);
    // A low window keeps the touchpad's keys in place: the pane heights in Remote.kt count on it.
    for (const mode of height < 480 ? ['present'] : ['present', 'pad']) {
      for (const state of [{ t: 'remote.state', allowed: false, off: true }, { t: 'remote.state', allowed: false, why: 'A longer reason, which takes more than one line on a phone that is held upright.' }]) {
        const r = await cdp.evaluate(inst.conn, sid, NOTE(mode, state));
        assert.deepEqual(r, { up: true, covered: [], cut: false, back: true }, `remote ${mode} at ${width}x${height}: the note covers no button`);
      }
    }
  }
  await inst.conn.send('Target.closeTarget', { targetId }).catch(() => {});
}

async function main() {
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const found = new Map(); // what is wrong -> where
  let drawn = 0;
  // The page reads its language from localStorage, so each worker needs its own profile.
  const pending = [...LANGS];
  async function worker(_, index) {
    const inst = await cdp.launch({ profile: path.join(os.tmpdir(), 'twindesk-web-narrow') });
    try {
      if (index === 0) await remoteNote(inst);
      while (pending.length) {
        const lang = pending.shift();
        const { targetId, sessionId: sid } = await cdp.newPage(inst.conn, 'about:blank');
        await inst.conn.send('Page.addScriptToEvaluateOnNewDocument', { source: stub(lang) }, sid);
        await inst.conn.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] }, sid);
        for (const width of WIDTHS) {
          await inst.conn.send('Emulation.setTouchEmulationEnabled', { enabled: width < 600 }, sid);
          await inst.conn.send('Emulation.setDeviceMetricsOverride', { width, height: 844, deviceScaleFactor: 1, mobile: width < 600 }, sid);
          const loaded = cdp.waitEvent(inst.conn, 'Page.loadEventFired', sid, 15000);
          await inst.conn.send('Page.navigate', { url: `http://127.0.0.1:${server.address().port}/` }, sid);
          await loaded;
          const ready = await cdp.evaluate(inst.conn, sid, `(async () => { for (let i = 0; i < 100; i++) { if (document.querySelector('.identity .dot.good')) return true; await new Promise((r) => setTimeout(r, 50)); } return false; })()`);
          assert.ok(ready, `${lang} at ${width}: the paired page drew`);
          assert.equal(await cdp.evaluate(inst.conn, sid, "matchMedia('(pointer: coarse)').matches"), width < 600, 'a phone has a touch screen');
          assert.equal(await cdp.evaluate(inst.conn, sid, 'document.documentElement.lang'), lang, 'the page is in the language asked for');
          if (width < 600) assert.equal(await cdp.evaluate(inst.conn, sid, SHEET), 0, `${lang} at ${width}: Mirror takes touches of the first display`);
          let n = 0;
          for (; await cdp.evaluate(inst.conn, sid, OPEN(n)); n++) {
            const list = await cdp.evaluate(inst.conn, sid, `new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))).then(() => (${wrong})().map((w) => (document.querySelector('.page h1, .page h2') || {}).textContent + ': ' + w))`);
            for (const w of list) found.set(w, [...(found.get(w) || []), `${lang} ${width}`]);
            drawn += 1;
          }
          assert.ok(n >= 16, `${lang} at ${width}: opened all pages (${n})`);
        }
        await inst.conn.send('Target.closeTarget', { targetId }).catch(() => {});
      }
    } finally {
      await cdp.close(inst);
    }
  }
  try {
    const results = await Promise.allSettled(Array.from({ length: 3 }, worker));
    for (const result of results) if (result.status === 'rejected') throw result.reason;
  } finally {
    server.closeAllConnections();
    server.close();
  }
  assert.equal(found.size, 0, `${found.size} faults on narrow pages:\n  ${[...found].map(([w, at]) => `${w} (${at.join(', ')})`).join('\n  ')}`);
  console.log(`web-narrow: ok (${drawn} pages, ${LANGS.length} languages, ${WIDTHS.join(', ')} px; touches 48 px high; the remote's note covers no button)`);
}

main().catch((e) => { console.log(`FAIL ${e && e.message ? e.message : e}`); process.exitCode = 1; });
