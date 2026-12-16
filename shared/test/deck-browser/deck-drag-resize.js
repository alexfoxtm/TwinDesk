// Case 2: Deck tile drag and corner resize under arriving state, with real mouse input.
'use strict';
const path = require('path');
const os = require('os');
const fs = require('fs');
const cdp = require('./cdp');
const { deckHtml, writePage } = require('./pages');
const { check, finish, evalIn, rect, clickSel, snap, settle, until, startDrag, dragTo, cancelDrag } = require('./util');

const LAYOUT = (label = 'Volume') => ({ orient: 'landscape', spaces: [{ id: 's', kind: 'tiles', pages: [{ id: 'p', cols: 4, rows: 4, tiles: [
  { id: 'vol', x: 0, y: 0, label, action: { k: 'volume', what: 'up' } },
  { id: 'mix', x: 2, y: 0, w: 2, h: 2, label: 'Mixer', action: { k: 'widget', what: 'mixer' } },
  { id: 'gh', x: 3, y: 3, label: 'Build', action: { k: 'widget', what: 'build', repo: 'o/r' } },
] }] }] });
const STATE = (layout) => ({ deck: { layout, can: [], caps: {}, platform: 'mac', surface: ['Pixel'] } });

(async () => {
  const dir = path.join(os.tmpdir(), 'deck-browser-case2');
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
      await evalIn(h, `window.__deckState = {}; window.__ghGet = null; window.__dragends = []; __mountDeck(${JSON.stringify(STATE(layout))})`);
      await settle(h);
    };
    const pendingGitHub = () => evalIn(h, `(() => { window.__ghGet = new Promise((res) => { window.__ghResolve = res; }); return true; })()`);
    const resolveGitHub = () => evalIn(h, `window.__ghResolve({ hasToken: true }); true`);
    const mixerBar = () => evalIn(h, `(() => { const t = document.querySelector('.deck-tile[data-tile="mix"]'); const b = t && t.querySelector('.deck-tile-bar > span'); return b ? b.style.width : null; })()`);
    const saved = () => evalIn(h, `window.__log.saves.length ? window.__log.saves[window.__log.saves.length - 1] : null`);

    // ---- 2a. a tile drag with a layout push, a 3 s refresh and a deckGitHub answer ----
    await mount(LAYOUT());
    await pendingGitHub();
    await clickSel(h, '.deck-tile[data-tile="gh"]');
    await settle(h);
    const ghPending = await evalIn(h, `!document.querySelector('.deck-side input[type="password"]')`);
    const data = await startDrag(h, '.deck-tile[data-tile="vol"]');
    await evalIn(h, `window.__src = document.querySelector('.deck-tile[data-tile="vol"]'); __watchStage()`);
    const tileCount = (await snap(h)).tiles;
    const fetches = await evalIn(h, `window.__log.deckState.length`);
    await evalIn(h, `__renderDeck(${JSON.stringify(STATE(LAYOUT('Volume pushed')))})`);
    await evalIn(h, `window.__deckState = { mix: [{ name: 'Spotify', level: 0.9 }] }`);
    await until(h, `window.__log.deckState.length > ${fetches}`, 5000); // the real 3 s refresh has fetched
    await resolveGitHub();
    await settle(h);
    const during = await evalIn(h, `({ mut: window.__mut, same: document.querySelector('.deck-tile[data-tile="vol"]') === window.__src, connected: window.__src.isConnected, tiles: document.querySelectorAll('.deck-tile').length, ghField: !!document.querySelector('.deck-side input[type="password"]') })`);
    check('a drag holds: push, 3 s refresh and deckGitHub answer draw nothing', during.mut === 0 && during.same && during.connected && during.tiles === tileCount, during);
    check('the pending deckGitHub answer was not drawn mid-drag', ghPending && !during.ghField, { ghPending, ghField: during.ghField });

    const cell = await rect(h, '.deck-cell[data-cell="p:1,3"]');
    await dragTo(h, cell.x, cell.y, data);
    const savesBeforeDrop = await evalIn(h, `window.__log.saves.length`);
    await cdp.mouse(inst.conn, h.page.sessionId, 'mouseReleased', cell.x, cell.y, { button: 'left', buttons: 0, clickCount: 1 });
    await until(h, 'window.__mut >= 1', 4000); // the drop's one redraw
    await until(h, `window.__log.saves.length > ${savesBeforeDrop}`, 4000); // and its save
    const after = await evalIn(h, `({ mut: window.__mut, tiles: document.querySelectorAll('.deck-tile').length })`);
    const last = await saved();
    const moved = last && last.spaces[0].pages[0].tiles.find((t) => t.id === 'vol');
    check('after the drop the held state is drawn exactly once', after.mut === 1, after);
    check('the dropped tile moved to the target cell', moved && moved.x === 1 && moved.y === 3, moved && { x: moved.x, y: moved.y });
    check('the deferred mixer level is painted after the gesture', (await mixerBar()) === '90%', { bar: await mixerBar() });
    check('the deferred deckGitHub answer is painted after the gesture', await evalIn(h, `!!document.querySelector('.deck-side input[type="password"]')`));
    check('the pushed layout label is painted after the gesture', await evalIn(h, `[...document.querySelectorAll('.deck-tile')].some((n) => n.textContent.includes('Volume pushed'))`));

    // ---- 2b. a corner resize with the same three arrivals ----
    await mount(LAYOUT());
    await pendingGitHub();
    await clickSel(h, '.deck-tile[data-tile="gh"]');
    await settle(h);
    await clickSel(h, '.deck-tile[data-tile="vol"]');
    await until(h, `!!document.querySelector('.deck-tile[data-tile="vol"] .deck-resize')`);
    const handle = await rect(h, '.deck-tile[data-tile="vol"] .deck-resize');
    if (!handle) throw new Error('no resize handle on the selected tile');
    const sid = h.page.sessionId;
    await cdp.mouse(inst.conn, sid, 'mouseMoved', handle.x, handle.y, { button: 'none' });
    await cdp.mouse(inst.conn, sid, 'mousePressed', handle.x, handle.y, { button: 'left', buttons: 1, clickCount: 1 });
    await cdp.mouse(inst.conn, sid, 'mouseMoved', handle.x + 40, handle.y + 40, { button: 'left', buttons: 1 });
    await settle(h);
    // Let the resize's own save land first: with a save pending, an incoming layout is ignored
    // by design (shared/ui-deck.js), so the push below would never be drawn.
    const savesAfterMove = await evalIn(h, `window.__log.saves.length`);
    await until(h, `window.__log.saves.length > ${savesAfterMove}`, 2000);
    await evalIn(h, `__watchStage()`);
    const beforeArrivals = await evalIn(h, `window.__mut`);
    const fetches2 = await evalIn(h, `window.__log.deckState.length`);
    await evalIn(h, `__renderDeck(${JSON.stringify(STATE(LAYOUT('Volume pushed')))})`);
    await evalIn(h, `window.__deckState = { mix: [{ name: 'Spotify', level: 0.6 }] }`);
    await until(h, `window.__log.deckState.length > ${fetches2}`, 5000); // the real 3 s refresh has fetched
    await resolveGitHub();
    await settle(h);
    const resizeDuring = await evalIn(h, `window.__mut`);
    check('a resize holds: push, 3 s refresh and deckGitHub answer draw nothing', resizeDuring === beforeArrivals, { beforeArrivals, resizeDuring });
    await cdp.mouse(inst.conn, sid, 'mouseReleased', handle.x + 40, handle.y + 40, { button: 'left', buttons: 0, clickCount: 1 });
    await until(h, `window.__mut > ${beforeArrivals}`, 4000); // the release's one redraw
    const resizeAfter = await evalIn(h, `window.__mut`);
    const sizeSaved = await evalIn(h, `(() => { const l = window.__log.saves.at(-1); const t = l && l.spaces[0].pages[0].tiles.find((x) => x.id === 'vol'); return t ? [t.w, t.h] : null; })()`);
    check('after the release the held state is drawn exactly once', resizeAfter === beforeArrivals + 1, { beforeArrivals, resizeAfter });
    check('the resize saved a bigger size', sizeSaved && (sizeSaved[0] > 1 || sizeSaved[1] > 1), sizeSaved);
    check('the deferred mixer level is painted after the resize', (await mixerBar()) === '60%', { bar: await mixerBar() });
    check('the pushed layout label is painted after the resize', await evalIn(h, `[...document.querySelectorAll('.deck-tile')].some((n) => n.textContent.includes('Volume pushed'))`));

    // ---- 2c. the dragged tile is removed mid-drag ----
    await mount(LAYOUT());
    await evalIn(h, `window.__dragends = []`);
    const data2 = await startDrag(h, '.deck-tile[data-tile="vol"]');
    await evalIn(h, `document.querySelector('.deck-tile[data-tile="vol"]').remove()`);
    const startRect = await rect(h, '.deck-cell[data-cell="p:1,2"]');
    await cancelDrag(h, startRect.x, startRect.y, data2);
    await cdp.mouse(inst.conn, sid, 'mouseReleased', startRect.x, startRect.y, { button: 'left', buttons: 0, clickCount: 1 });
    await settle(h); // two frames: a dragend, if the browser sent one, has arrived by now
    const dragends = await evalIn(h, `window.__dragends`);
    check('the browser sends no dragend for a source removed mid-drag', dragends.length === 0, { dragends });

    await evalIn(h, `window.__deckState = { mix: [{ name: 'Spotify', level: 0.3 }] }`);
    await until(h, `(() => { const t = document.querySelector('.deck-tile[data-tile="mix"]'); const b = t && t.querySelector('.deck-tile-bar > span'); return !!b && b.style.width === '30%'; })()`, 5000);
    check('the next changed refresh clears the detached drag and paints', (await mixerBar()) === '30%', { bar: await mixerBar() });

    await clickSel(h, '.deck-tile[data-tile="vol"]');
    await until(h, `!!document.querySelector('.deck-tile[data-tile="vol"] .deck-resize')`);
    const handle2 = await rect(h, '.deck-tile[data-tile="vol"] .deck-resize');
    const canResize = !!handle2;
    // A save from this resize only: the earlier one in 2b must not make this check pass.
    const savesBefore2 = await evalIn(h, `window.__log.saves.length`);
    if (canResize) {
      await cdp.mouse(inst.conn, sid, 'mouseMoved', handle2.x, handle2.y, { button: 'none' });
      await cdp.mouse(inst.conn, sid, 'mousePressed', handle2.x, handle2.y, { button: 'left', buttons: 1, clickCount: 1 });
      await cdp.mouse(inst.conn, sid, 'mouseMoved', handle2.x + 40, handle2.y + 40, { button: 'left', buttons: 1 });
      await cdp.mouse(inst.conn, sid, 'mouseReleased', handle2.x + 40, handle2.y + 40, { button: 'left', buttons: 0, clickCount: 1 });
      await until(h, `window.__log.saves.length > ${savesBefore2}`, 4000);
    }
    const size2 = await evalIn(h, `(() => { const ls = window.__log.saves.slice(${savesBefore2}); for (const l of ls) { const t = l.spaces[0].pages[0].tiles.find((x) => x.id === 'vol'); if (t) return [t.w, t.h]; } return null; })()`);
    check('resizing still works after the removed drag source', canResize && size2 && (size2[0] > 1 || size2[1] > 1), { canResize, size2 });
  } finally {
    await cdp.close(inst);
    console.log('page errors:', errors.length ? errors : 'none');
    finish('case 2: ');
  }
})().catch((e) => { console.error(e); process.exit(1); });
