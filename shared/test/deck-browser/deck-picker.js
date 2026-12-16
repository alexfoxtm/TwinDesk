// Case 1: the Deck action picker, driven with real keyboard and mouse input in headless Chrome.
'use strict';
const path = require('path');
const os = require('os');
const fs = require('fs');
const cdp = require('./cdp');
const { deckHtml, writePage } = require('./pages');
const { check, finish, evalIn, press, rect, clickAt, clickSel, snap, active } = require('./util');

const LAYOUT = (extraTiles = []) => ({ orient: 'landscape', spaces: [{ id: 's', kind: 'tiles', pages: [
  { id: 'p', cols: 4, rows: 4, tiles: [{ id: 'one', x: 0, y: 0, label: 'One', action: { k: 'sys', what: 'lock' } }, ...extraTiles] },
] }] });
const STATE = (layout) => ({ deck: { layout, can: [], caps: {}, platform: 'mac', surface: ['Pixel'] } });

(async () => {
  const dir = path.join(os.tmpdir(), 'deck-browser-case1');
  fs.mkdirSync(dir, { recursive: true });
  const inst = await cdp.launch({ profile: path.join(dir, 'profile') });
  const errors = [];
  inst.conn.on((m) => {
    if (m.method === 'Runtime.exceptionThrown') errors.push(JSON.stringify(m.params.exceptionDetails).slice(0, 300));
    if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errors.push(m.params.args.map((a) => a.value || a.description).join(' ').slice(0, 300));
  });
  const h = { inst, page: null };
  try {
    h.page = await cdp.openPage(inst.conn, writePage(dir, 'deck.html', deckHtml()));
    const mount = async (layout) => {
      await evalIn(h, `__mountDeck(${JSON.stringify(STATE(layout))})`);
      await evalIn(h, 'new Promise((r) => setTimeout(r, 40))');
    };
    await mount(LAYOUT());
    const cell = '.deck-cell[data-cell="p:2,2"]';
    const cellExists = () => evalIn(h, `!!document.querySelector(${JSON.stringify(cell)})`);

    // --- Tab and Shift+Tab stay inside ---
    await clickSel(h, cell);
    let s = await snap(h);
    check('picker opens on a cell click with the search field focused', s.shade && s.active.cls.includes('deck-sheet-search'), s.active);
    const stops = await evalIn(h, `[...document.querySelector('.deck-sheet').querySelectorAll('button, input, select, textarea, a[href], [tabindex]')].filter((n) => !n.disabled && n.getAttribute('tabindex') !== '-1' && n.getClientRects().length).length`);
    let inside = true;
    let firstAfterLoop = null;
    for (let i = 0; i < stops; i++) {
      await press(h, 'Tab');
      const a = await active(h);
      if (!(await evalIn(h, `document.querySelector('.deck-sheet').contains(document.activeElement)`))) inside = false;
      if (i === stops - 1) firstAfterLoop = a;
    }
    check(`Tab cycles all ${stops} stops and stays inside the sheet`, inside && firstAfterLoop && firstAfterLoop.cls.includes('deck-sheet-search'), { stops, firstAfterLoop });
    await press(h, 'Tab', { shift: true });
    const last = await active(h);
    check('Shift+Tab from the first stop wraps to the last', last && last.tag === 'BUTTON', last);
    await press(h, 'Tab', { shift: true });
    const beforeLast = await active(h);
    check('Shift+Tab keeps going backwards inside the sheet', beforeLast && beforeLast.text !== last.text, { last: last.text, beforeLast: beforeLast.text });

    // --- Escape closes and returns focus to the opener ---
    await press(h, 'Escape');
    s = await snap(h);
    check('Escape closes the picker', !s.shade, s);
    check('Escape returns focus to the opener cell', s.active['data-cell'] === 'p:2,2', s.active);

    // --- a choice closes it and lands on the new tile ---
    await clickSel(h, cell);
    const pick = await evalIn(h, `(() => { const b = [...document.querySelectorAll('.deck-sheet-item')].find((n) => !n.disabled); b.className = b.className + ' harness-pick'; return b.textContent; })()`);
    await clickSel(h, '.deck-sheet-item.harness-pick');
    await evalIn(h, 'new Promise((r) => setTimeout(r, 60))');
    s = await snap(h);
    check('a chosen action closes the picker', !s.shade, { picked: pick, snap: s });
    check('a chosen action lands the keyboard on the new tile', s.active['data-tile'] != null && s.active.role === 'button', s.active);
    check('the chosen tile was added', s.tiles === 2, { tiles: s.tiles });

    // --- outside click closes it ---
    await mount(LAYOUT());
    await clickSel(h, cell);
    const shade = await rect(h, '.deck-sheet-shade');
    const sheet = await rect(h, '.deck-sheet');
    let px = shade.left + 10;
    let py = shade.top + 10;
    if (px > sheet.left && px < sheet.right && py > sheet.top && py < sheet.bottom) { px = shade.left + 10; py = shade.bottom - 10; }
    await clickAt(h, px, py);
    s = await snap(h);
    check('an outside click closes the picker', !s.shade, s);
    check('an outside click returns focus to the opener cell', s.active['data-cell'] === 'p:2,2', s.active);

    // --- a redraw while it was open keeps the opener ---
    await clickSel(h, cell);
    const oldCell = await evalIn(h, `(() => { const n = document.querySelector(${JSON.stringify(cell)}); n.__old = true; return !!n; })()`);
    await evalIn(h, `__renderDeck(${JSON.stringify(STATE(LAYOUT([{ id: 'two', x: 1, y: 1, label: 'Two', action: { k: 'sys', what: 'lock' } }])))})`);
    const replaced = await evalIn(h, `(() => { const n = document.querySelector(${JSON.stringify(cell)}); return !!n && !n.__old; })()`);
    await press(h, 'Escape');
    s = await snap(h);
    check('a redraw while open replaces the opener', oldCell && replaced, { oldCell, replaced });
    check('after a redraw, Escape focuses the equivalent cell', s.active['data-cell'] === 'p:2,2', s.active);

    // --- a redrawn opener that is now disabled falls back inside the stage, never the body ---
    await mount(LAYOUT());
    await clickSel(h, cell);
    await evalIn(h, `(() => { const n = document.querySelector(${JSON.stringify(cell)}); n.disabled = true; })()`);
    await press(h, 'Escape');
    s = await snap(h);
    const want = await evalIn(h, `(() => { const a = [...document.querySelector('.deck-stage').querySelectorAll('button, input, select, textarea, a[href], [tabindex]')].filter((n) => !n.disabled && n.getAttribute('tabindex') !== '-1' && n.getClientRects().length); return a[0] ? a[0].className : null; })()`);
    check('a disabled opener hands focus to the stage, never the body', s.active.tag !== 'BODY' && s.active.cls === want, { active: s.active, want });
  } finally {
    await cdp.close(inst);
    console.log('page errors:', errors.length ? errors : 'none');
    finish('case 1: ');
  }
})().catch((e) => { console.error(e); process.exit(1); });
