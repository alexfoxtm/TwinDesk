// Case 7: a save due while the Deck tab is hidden by its container waits, and when the tab is
// shown the push it never rendered is merged with the local edit. The container is hidden (not
// the Deck page itself), so the page must walk real parentElement links to see it.
'use strict';
const path = require('path');
const os = require('os');
const fs = require('fs');
const cdp = require('./cdp');
const { deckHtml, writePage } = require('./pages');
const { check, finish, evalIn, clickSel, settle, until } = require('./util');

const LAYOUT = () => ({ orient: 'landscape', spaces: [{ id: 's', kind: 'tiles', pages: [{ id: 'p', cols: 4, rows: 4, tiles: [
  { id: 'a', x: 0, y: 0, label: 'Alpha', action: { k: 'volume', what: 'up' } },
  { id: 'b', x: 2, y: 0, label: 'Beta', action: { k: 'volume', what: 'down' } },
] }] }] });
const STATE = (layout) => ({ deck: { layout, can: [], caps: {}, platform: 'mac', surface: ['Pixel'] } });

(async () => {
  const dir = path.join(os.tmpdir(), 'deck-browser-case7');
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
    await evalIn(h, `__mountDeck(${JSON.stringify(STATE(LAYOUT()))})`);
    await settle(h);
    await clickSel(h, '.deck-tile[data-tile="a"]');
    await evalIn(h, `(() => {
      const f = [...document.querySelectorAll('.deck-side input')].find((n) => n.getAttribute('aria-label') === 'Label');
      f.focus();
      f.value = 'Typed';
      f.dispatchEvent(new Event('input', { bubbles: true }));
      return f.value;
    })()`);
    await evalIn(h, `document.getElementById('pages').hidden = true; true`);
    await new Promise((r) => setTimeout(r, 500)); // the 300 ms save timer has run
    const whileHidden = await evalIn(h, `window.__log.saves.length`);
    check('a save due while the Deck tab is hidden saves nothing', whileHidden === 0, { saves: whileHidden });

    await evalIn(h, `document.getElementById('pages').hidden = false; true`);
    const pushed = LAYOUT();
    pushed.spaces[0].pages[0].tiles[1].label = 'Pushed';
    await evalIn(h, `__renderDeck(${JSON.stringify(STATE(pushed))})`);
    await until(h, 'window.__log.saves.length > 0', 4000);
    const last = await evalIn(h, `(() => { const l = window.__log.saves.at(-1); if (!l) return null; const ts = l.spaces[0].pages[0].tiles; return { a: (ts.find((t) => t.id === 'a') || {}).label, b: (ts.find((t) => t.id === 'b') || {}).label }; })()`);
    check('showing the tab saves once', (await evalIn(h, `window.__log.saves.length`)) === 1);
    check('both the local and the pushed edit are there', last && last.a === 'Typed' && last.b === 'Pushed', last);
    check('no page errors', errors.length === 0, errors);
  } finally {
    await cdp.close(inst);
  }
  finish('case 7: ');
})().catch((e) => { console.error(e); process.exit(1); });
