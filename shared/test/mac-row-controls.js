// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A row of options never covers its own text or leaves its card: Mouse › Control the phone with has
// a segmented control and a button that are wider than the card in some languages. The real page, in
// both Mac windows, beside an Android phone, at the first and the smallest window size, in English
// and German. The toolbar is measured too: the title, the status and the search field are not cut.
// So are the buttons of the update dialog, where Update Now is the one it is there for, and of
// Arrange the sidebar. The update dialog stays inside the window with Bigger text too.
// Run with: node shared/test/mac-row-controls.js (needs Chrome and a Node with WebSocket)
'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
if (typeof WebSocket !== 'function' || !fs.existsSync(CHROME)) {
  console.log(`mac-row-controls: skipped (needs Chrome at ${CHROME} and a Node with WebSocket; a skipped run proves nothing)`);
  process.exit(0);
}

const REPO = path.resolve(__dirname, '../..');
const cdp = require('./deck-browser/cdp.js');
const { STATE } = require('./mac-window-refresh.js');
const { MIN } = require('../../mac/window-bounds.js');

const state = JSON.parse(JSON.stringify(STATE));
state.client = { ...state.client, id: 'phone-1', name: 'Pixel Fold', os: 'android' };
state.kvm = { pcSide: 'right', along: null, mouse: true, keyboard: true, linked: true, driveOther: true, beDriven: true, resistancePx: 120, speed: 1, scrollSpeed: 1 };
state.keys = { hotkey: 'AltRight' };
const BRIDGE = `window.macshare = new Proxy({}, { get(_, k) {
  if (k === 'getState') return () => Promise.resolve(${JSON.stringify(state)});
  if (k === 'then' || k === 'openSettingsWindow' || typeof k !== 'string') return undefined;
  return () => (k === 'pageVisible' ? false : Promise.resolve());
} });`;

// The rows with a segmented control that are on screen: each control against the row's box and the
// real line rectangles of its text; and the narrowest a wrapped label got.
const MEASURE = `(() => {
  dispatchEvent(new CustomEvent('macshare-go', { detail: 'cursor' }));
  const shown = (n) => n.checkVisibility();
  const rows = [...document.querySelectorAll('#page-cursor .row')].filter((r) => shown(r) && r.querySelector(':scope > .controls > .seg'));
  const out = [];
  for (const row of rows) {
    const box = row.getBoundingClientRect();
    const range = document.createRange();
    range.selectNodeContents(row.querySelector('.text'));
    const lines = [...range.getClientRects()].filter((r) => r.width > 1);
    const label = document.createRange();
    label.selectNodeContents(row.querySelector('.label'));
    const name = row.querySelector('.label').textContent;
    const tops = new Set([...label.getClientRects()].map((r) => Math.round(r.top)));
    if (tops.size > 2) out.push(name + ': the label is squeezed to ' + tops.size + ' lines');
    for (const c of row.querySelectorAll('.controls button')) {
      if (!shown(c)) continue;
      const b = c.getBoundingClientRect();
      if (b.right > box.right + 1 || b.left < box.left - 1) out.push(name + ': "' + c.textContent + '" leaves its card by ' + Math.round(Math.max(b.right - box.right, box.left - b.left)) + 'px');
      if (lines.some((r) => r.top < b.bottom - 1 && r.bottom > b.top + 1 && r.left < b.right - 1 && r.right > b.left + 1)) out.push(name + ': "' + c.textContent + '" lies over the row text');
    }
  }
  const bar = document.querySelector('.au-topbar');
  for (const n of [bar.querySelector('.au-title'), bar.querySelector('#peer-text'), bar.querySelector('.au-command-text')]) {
    if (n.scrollWidth > n.clientWidth) out.push('toolbar: "' + n.textContent + '" is cut in the middle of a word');
  }
  if (bar.scrollWidth > bar.clientWidth) out.push('toolbar: wider than the window');
  // The update dialog as it is tallest, with a file, an error and long notes; Bigger text zooms it.
  for (const big of [false, true]) {
    document.documentElement.classList.toggle('big-text', big);
    UpdaterModal.show({ available: true, latest: '3.4.0', current: '3.3.4', canInstall: true, releaseUrl: 'https://example.com', releaseNotes: '- One change\\n'.repeat(40), download: { name: 'TwinDesk-3.4.0-arm64.dmg', size: 98000000 }, error: 'The download stopped.' });
    const dialog = 'update dialog' + (big ? ', Bigger text' : '');
    const pop = document.querySelector('.updater-pop');
    const inside = pop.getBoundingClientRect();
    if (inside.top < 20 || inside.bottom > innerHeight - 20) out.push(dialog + ': reaches the edge of the window');
    for (const b of pop.querySelectorAll('.updater-actions button')) {
      const r = b.getBoundingClientRect();
      if (shown(b) && (r.right > inside.right || r.left < inside.left || r.bottom > inside.bottom)) out.push(dialog + ': "' + b.textContent + '" is cut');
    }
    const notes = pop.querySelector('.updater-notes');
    if (notes.scrollHeight <= notes.clientHeight || notes.clientHeight < 60) out.push(dialog + ': the notes do not scroll');
    UpdaterModal.hide();
  }
  document.documentElement.classList.remove('big-text');
  UI.arrangeOpen();
  const arrange = document.querySelector('.arrange-pop').getBoundingClientRect();
  for (const b of document.querySelectorAll('.arrange-actions button')) {
    const r = b.getBoundingClientRect();
    if (r.right > arrange.right || r.left < arrange.left || r.bottom > innerHeight) out.push('arrange dialog: "' + b.textContent + '" is cut');
  }
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
  return { rows: rows.length, out };
})()`;

async function main() {
  const inst = await cdp.launch({ profile: path.join(os.tmpdir(), 'twindesk-row-controls') });
  const found = [];
  try {
    // A page per shell and locale. Only the two sizes of a page share state.
    const cases = ['mac/control.html', 'mac/mesh/control.html'].flatMap(file =>
      ['en', 'de'].map(lang => ({ file, lang })));
    const results = await Promise.allSettled(cases.map(async ({ file, lang }) => {
      const page = await cdp.newPage(inst.conn, 'about:blank');
      try {
        const sid = page.sessionId;
        await inst.conn.send('Page.addScriptToEvaluateOnNewDocument', { source: BRIDGE }, sid);
        const loaded = cdp.waitEvent(inst.conn, 'Page.loadEventFired', sid, 15000);
        await inst.conn.send('Page.navigate', { url: `${require('url').pathToFileURL(path.join(REPO, file)).href}?language=${lang}&look=glass&tab=cursor` }, sid);
        await loaded;
        for (const size of [{ width: 960, height: 650 }, MIN]) {
          await inst.conn.send('Emulation.setDeviceMetricsOverride', { ...size, deviceScaleFactor: 1, mobile: false }, sid);
          // Force layout at the new width and wait for the actual fonts before measuring.
          const r = await cdp.evaluate(inst.conn, sid, `(async () => {
            const deadline = performance.now() + 5000;
            do {
              if (window.UI && innerWidth === ${size.width}) {
                dispatchEvent(new CustomEvent('macshare-go', { detail: 'cursor' }));
                if (document.querySelector('#page-cursor .row .controls > .seg')?.checkVisibility()) break;
              }
              await new Promise(resolve => setTimeout(resolve, 50));
            } while (performance.now() < deadline);
            await document.fonts.ready;
            return ${MEASURE};
          })()`);
          assert.ok(r.rows, `${file} ${lang}: the phone's control row is on the Mouse page`);
          found.push(...r.out.map((x) => `${file} ${lang} ${size.width}: ${x}`));
        }
      } finally {
        await inst.conn.send('Target.closeTarget', { targetId: page.targetId }).catch(() => {});
      }
    }));
    for (const result of results) if (result.status === 'rejected') throw result.reason;
  } finally {
    await cdp.close(inst);
  }
  assert.deepEqual(found, []);
  console.log('mac-row-controls: ok (the phone control row, the toolbar and the buttons of the update and arrange dialogs fit, Direct and Multi-device, en and de, 960 and 760)');
}

main().catch((e) => {
  console.log('FAIL ' + (e && e.message ? e.message : e));
  process.exitCode = 1;
});
