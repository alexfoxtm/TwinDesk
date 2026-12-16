// Case 3: the Deck Add space menu and the update prompt, with real keyboard and mouse input.
'use strict';
const path = require('path');
const os = require('os');
const fs = require('fs');
const cdp = require('./cdp');
const { deckHtml, writePage } = require('./pages');
const { check, finish, evalIn, press, rect, clickAt, clickSel, snap, active } = require('./util');

const LAYOUT = (label = 'One') => ({ orient: 'landscape', spaces: [{ id: 's', kind: 'tiles', pages: [{ id: 'p', cols: 4, rows: 4, tiles: [
  { id: 'one', x: 0, y: 0, label, action: { k: 'sys', what: 'lock' } },
] }] }] });
const STATE = (layout, caps = {}) => ({ deck: { layout, can: [], caps, platform: 'mac', surface: ['Pixel'] } });
const wait = (h, ms) => evalIn(h, `new Promise((r) => setTimeout(r, ${ms}))`);
const showUpdater = (h) => evalIn(h, `UpdaterModal.show({ latest: '3.3.4-172', current: '3.3.4-168', releaseNotes: '' }); true`);
const addBtn = '.deck-chip-add';

(async () => {
  const dir = path.join(os.tmpdir(), 'deck-browser-case3');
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
    const mount = async (caps) => {
      await evalIn(h, `__mountDeck(${JSON.stringify(STATE(LAYOUT(), caps))})`);
      await wait(h, 50);
      await evalIn(h, `UpdaterModal.hide(); true`);
    };
    await mount();

    // --- the menu's own keyboard ---
    await clickSel(h, addBtn);
    let s = await snap(h);
    check('the Add space menu opens with its first enabled item focused', s.menuOpen && s.active.role === 'menuitem', s.active);
    await press(h, 'ArrowDown');
    const second = await active(h);
    await press(h, 'End');
    const end = await active(h);
    await press(h, 'ArrowDown');
    const wrapped = await active(h);
    check('the arrows, End and wrap walk the menu items', second.role === 'menuitem' && end.role === 'menuitem' && wrapped.text === (await evalIn(h, `document.querySelectorAll('.deck-menu-item')[0].textContent`)), { second: second.text, end: end.text, wrapped: wrapped.text });
    await press(h, 'Escape');
    s = await snap(h);
    check('Escape closes the Add space menu and returns to its trigger', !s.menuOpen && s.active.cls.includes('deck-chip-add'), s.active);

    // --- the updater opens with the keyboard on a menu item, then a redraw while it is open ---
    await clickSel(h, addBtn);
    await press(h, 'ArrowDown');
    const onItem = await active(h);
    await showUpdater(h);
    s = await snap(h);
    check('the updater opening over the menu keeps its own focus', s.updaterShown && !s.menuOpen && s.active.tag === 'BUTTON' && !s.active.cls.includes('deck-menu-item'), s.active);
    await evalIn(h, `__renderDeck(${JSON.stringify(STATE(LAYOUT('One pushed')))})`);
    await wait(h, 50);
    const replaced = await evalIn(h, `(() => { const b = document.querySelector('.deck-chip-add'); return b ? b.outerHTML.slice(0, 80) : null; })()`);
    await press(h, 'Escape');
    s = await snap(h);
    check('after a redraw, closing the updater focuses the rebuilt Add space trigger', !s.updaterShown && s.active.cls.includes('deck-chip-add'), { active: s.active, onItem: onItem.text, replaced });

    // --- the updater opens with the keyboard on the menu's padding ---
    await clickSel(h, addBtn);
    const menu = await rect(h, '.deck-menu');
    await clickAt(h, menu.left + 4, menu.top + 4);
    const afterPadding = await snap(h);
    await showUpdater(h);
    await press(h, 'Escape');
    await wait(h, 50);
    s = await snap(h);
    check('a padding click leaves the menu open with nothing focused', afterPadding.menuOpen && afterPadding.active.tag === 'BODY', afterPadding.active);
    check('from the padding the updater closes the menu, and focus is left where it was', !s.menuOpen && s.active.tag === 'BODY', { active: s.active, menuOpen: s.menuOpen });

    // --- the updater opens with the keyboard elsewhere ---
    await clickSel(h, addBtn);
    let elsewhere = await active(h);
    for (let i = 0; i < 6; i++) {
      await press(h, 'Tab');
      elsewhere = await active(h);
      if (!(await evalIn(h, `document.querySelector('.deck-menu').contains(document.activeElement)`))) break;
    }
    const outside = await evalIn(h, `!document.querySelector('.deck-menu').contains(document.activeElement)`);
    await showUpdater(h);
    await press(h, 'Escape');
    await wait(h, 50);
    s = await snap(h);
    check('Tab leaves the Add space menu (with no window chrome, focus falls to the page body)', outside, elsewhere);
    check('from elsewhere the updater closes the menu and focus returns there', !s.menuOpen && s.active.tag === elsewhere.tag && s.active.text === elsewhere.text, { elsewhere, active: s.active });

    // --- a disabled item is not a keyboard stop ---
    await mount({ windows: false });
    await clickSel(h, addBtn);
    const stops = await evalIn(h, `[...document.querySelectorAll('.deck-menu-item')].filter((i) => !i.disabled).length`);
    await press(h, 'End');
    const endDisabled = await active(h);
    check('a disabled menu item is not a stop', stops === 1 && endDisabled.disabled === false, { stops, end: endDisabled.text });
  } finally {
    await cdp.close(inst);
    console.log('page errors:', errors.length ? errors : 'none');
    finish('case 3: ');
  }
})().catch((e) => { console.error(e); process.exit(1); });
