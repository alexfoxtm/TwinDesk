// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Deck page (Mac, PC and Linux windows): the tiles a phone or TwinDesk Web device shows for
// this computer (shared/deck.js), laid out and set up here.
//   Spaces along the top (tile spaces, and the window space on Mac and Windows); a tile space's
//   pages under them; the page as the phone shows it, its tiles any size up to 4 × 4: drag one to
//   move it (or onto a page's name), drag its corner to resize it, click an empty cell to add one.
//   Beside it, the selected tile: its look, its action (chosen in the action picker) and the
//   action's options. The window space: its layouts, each a set of zones drawn on a 12 × 12 grid.
// Shown only while a device with a Deck is connected (state.deck.surface). Loaded only while the
// Deck module is on (shared/modules.js), its stylesheet with it.
'use strict';

(function () {
  const t = (...a) => (typeof I18n === 'undefined' ? a[0].replace(/\{(\w+)\}/g, (m, k) => (a[1] && a[1][k] !== undefined ? a[1][k] : m)) : I18n.t(...a));
  const M = window.DeckModel;
  const C = window.DeckCatalog;
  const Icons = window.DeckIcons;
  const { el } = UI;

  const css = document.createElement('link');
  css.rel = 'stylesheet';
  css.href = '../shared/ui-deck.css';
  document.head.append(css);

  // A recorded key, as KeyboardEvent.code names; the modifiers by name.
  const MOD_OF = { ControlLeft: 'Ctrl', ControlRight: 'Ctrl', AltLeft: 'Alt', AltRight: 'Alt', ShiftLeft: 'Shift', ShiftRight: 'Shift', MetaLeft: 'Meta', MetaRight: 'Meta' };
  const KEY_NAME = { ArrowLeft: '←', ArrowRight: '→', ArrowUp: '↑', ArrowDown: '↓', Escape: 'Esc', Enter: '↩', Backspace: '⌫', Delete: '⌦', Space: 'Space', Tab: '⇥' };
  const comboText = (c, mac) => M.combo(c).split('+').filter(Boolean).map((p) => ({
    Mod: mac ? '⌘' : 'Ctrl', Meta: mac ? '⌘' : 'Win', Ctrl: mac ? '⌃' : 'Ctrl', Alt: mac ? '⌥' : 'Alt', Shift: mac ? '⇧' : 'Shift',
  }[p] || KEY_NAME[p] || p.replace(/^Key|^Digit/, ''))).join(mac ? '' : '+');
  const SIZES = [[1, 1], [2, 1], [1, 2], [2, 2], [3, 1], [4, 1], [3, 2], [4, 2]];
  const SIDES = [2, 3, 4]; // the short side: the long one is about 16/9 of it (up to 8)
  const pct = (v) => `${Math.round((Number(v) || 0) * 100)}%`;

  UI.tab({
    id: 'deck',
    title: 'Deck',
    heading: 'Deck',
    icon: 'deck',
    color: 'linear-gradient(#bf5af2, #5e5ce6)',
    desc: 'Tiles on your phone that run shortcuts, media, sound, windows and more on this computer.',
    hidden: (s) => !(s.deck && s.deck.surface && s.deck.surface.length),
    badge: (s) => (s.deck && s.deck.surface && s.deck.surface.length ? 'on' : ''),
    build(body) {
      const api = UI.api;
      const mac = /Mac/.test(navigator.platform);
      let platform = mac ? 'mac' : /Win/.test(navigator.platform) ? 'win' : 'linux';
      let L = null; // the layout being edited
      let spaceId = '';
      let pageId = '';
      let selId = '';
      let layoutId = ''; // the window space's layout being edited
      let apps = null; // the app picker's list, asked for once
      let dev = null; // sound devices, Bluetooth devices, displays, levels (deckState)
      let devKey = ''; // a digest of dev as the page now shows it; '' makes the next refresh draw
      // A held gesture is never redrawn under the pointer: rebuilding the grid detaches the drag
      // source (the browser then cancels the drag) and the resize handle. Every draw route (the
      // 3 s refresh, a device layout push, a side's own async redraw) defers while one is held,
      // and whatever landed meanwhile is remembered and drawn once the gesture ends.
      let dragging = false;
      let resizing = false;
      let stale = false;
      let dragBlur = null; // the window blur that ends a held drag if the window loses focus
      let dragNode = null; // the tile being dragged, so a blur without a dragend can clear it
      let can = [];
      let caps = {};
      let saveTimer = null;
      // The merge (deck-model.js M.merge): base is the last layout both sides had, theirs a
      // layout pushed while a field, a gesture or the save holds mine. Controls keep working on
      // mine, the layout they were drawn for; theirs is merged when the field is left or the edit
      // is saved. saveWanted: a save due while the page was hidden, sent when it is shown again.
      let base = null;
      let theirs = null;
      let saveWanted = false;
      let tryNote = '';
      let sizeFocus = ''; // the size radio that takes the keyboard back after the next side draw

      const where = el('p', { class: 'deck-where' });
      // The Add space trigger is rebuilt by every draw, so a dialog finds it (and, when it is
      // gone, a control that is still here) by these stable keys, never by a node reference.
      const spacesBar = el('div', { class: 'deck-spaces', attrs: { role: 'tablist', 'aria-label': t('Spaces'), 'data-return-fallback': 'deck-add-space', tabindex: '-1' } });
      const pagesBar = el('div', { class: 'deck-pages', attrs: { role: 'tablist', 'aria-label': t('Pages') } });
      const stage = el('div', { class: 'deck-stage' });
      const side = el('div', { class: 'deck-side' });
      const gestures = el('div');
      body.append(where, spacesBar, el('div', { class: 'deck-work' }, [el('div', { class: 'deck-left' }, [pagesBar, stage]), side]), gestures);

      const space = () => L.spaces.find((s) => s.id === spaceId) || L.spaces[0];
      const page = () => { const s = space(); return s.kind === 'tiles' ? (s.pages.find((p) => p.id === pageId) || s.pages[0]) : null; };
      const sel = () => (page() && page().tiles.find((x) => x.id === selId)) || null;
      // A control drawn earlier may act after a layout push changed or removed its tile. It never
      // acts on the node it closed over: the tile is looked up by its id in the current layout.
      const tileHere = (id) => { const p = page(); return !!(p && p.tiles.some((x) => x.id === id)); };
      // A tile the latest push deleted, while that push waits for its merge: controls drawn for it
      // do nothing. A tile added here since the base is not in the push and is not gone.
      const gone = (id) => !!(theirs && base && M.find(base, id) && !M.find(theirs, id));

      // An edit: applied, normalized, drawn and saved (a moment later, once per burst of typing).
      // The save is queued only when the layout really changed: a control acting on a page, tile
      // or cell the layout no longer has must not save an unchanged layout over a newer push.
      function change(fn, { side: redrawSide = true } = {}) {
        const before = JSON.stringify(L);
        fn();
        L = M.normalize(L);
        if (!L.spaces.some((s) => s.id === spaceId)) spaceId = L.spaces[0].id;
        const s = space();
        if (s.kind === 'tiles' && !s.pages.some((p) => p.id === pageId)) pageId = s.pages[0].id;
        draw(redrawSide, true);
        if (JSON.stringify(L) === before) return;
        clearTimeout(saveTimer);
        saveTimer = setTimeout(() => {
          saveTimer = null;
          // The tab may be hidden (another page shown): the push that arrived meanwhile was
          // never rendered, so saving here would overwrite it. Save when the page shows again.
          if (offscreen()) { saveWanted = true; return; }
          if (applyTheirs()) {
            if (heldGesture() || typing()) stale = true;
            else draw();
          }

          api.deckSave(L);
          // What was saved is what both sides have now: the next push is read from it, so a
          // change the phone makes next is not taken for one already here.
          base = M.normalize(L);
        }, 300);
      }

      const typing = () => !!(body.contains(document.activeElement) && document.activeElement.matches
        && document.activeElement.matches('input, textarea, select'));
      // The page is not shown (another tab, or the window hidden): its layout pushes are not
      // rendered, so a save now would overwrite them unseen.
      const offscreen = () => {
        if (document.hidden) return true;
        for (let n = body; n; n = n.parentElement) if (n.hidden) return true;
        return false;
      };
      // Merge the pushed layout kept aside into mine (mine wins a real conflict: it is the later
      // edit here), and make it the new base. Returns whether there was one.
      function applyTheirs() {
        if (!theirs) return false;
        L = M.merge(base, L, theirs, 'mine');
        base = theirs;
        theirs = null;
        return true;
      }
      // A save still waiting when the Deck window is hidden or closed is sent now: the page may
      // never be shown again to send it (a hidden tab waits for the tab; a hidden or closed
      // window waits for nothing). What arrived meanwhile is merged first, as on showing.
      function flushSave() {
        if (!L || (!saveTimer && !saveWanted)) return;
        clearTimeout(saveTimer);
        saveTimer = null;
        saveWanted = false;
        if (applyTheirs()) stale = true;
        api.deckSave(L);
        base = M.normalize(L);
      }
      document.addEventListener('visibilitychange', () => { if (document.hidden) flushSave(); });
      window.addEventListener('pagehide', flushSave);

      function draw(withSide = true, own = false) {
        // A held gesture keeps its nodes (see above): a draw from any route but the gesture
        // itself is remembered and painted once by flushStale(). `own` is set only by the
        // gesture's own edit (a resize move), which must show at once.
        if (!own && heldGesture()) { stale = true; return; }
        drawSpaces();
        if (space().kind === 'windows') drawWindowSpace(withSide);
        else { drawPages(); drawGrid(); if (withSide) drawSide(); }
        drawGestures();
        // What this draw shows, for refresh's compare. Only a draw that painted the side too may
        // claim the whole state (it reads dev's levels and states); a partial one leaves it
        // unknown, so the next refresh draws instead of trusting a mix of two states.
        devKey = withSide ? stateDigest(dev) : '';
        if (withSide) stale = false;
        // A draw that rebuilt the grid out from under a held drag anyway (a route that bypassed
        // the guard) leaves a source the browser will never send dragend from: end it here. The
        // draw has just painted, so nothing is flushed.
        if (dragging && dragNode && !body.contains(dragNode)) clearDrag();
      }

      // ---- spaces and pages ----
      function chip(content, on, onClick, extra = '') {
        const b = el('button', { class: `deck-chip${on ? ' on' : ''} ${extra}`.trim(), attrs: { role: 'tab', 'aria-selected': String(on) } });
        b.append(content);
        b.onclick = onClick;
        return b;
      }
      function drawSpaces() {
        spacesBar.replaceChildren(...L.spaces.map((s) => chip(el('span', { class: 'deck-chip-in' }, [Icons.svg(s.kind === 'windows' ? 'display' : 'grid', 15), el('span', { text: s.name })]),
          s.id === space().id, () => { spaceId = s.id; selId = ''; draw(); })), addMenu());
      }
      let closeMenus = null;
      function addMenu() {
        const wrap = el('div', { class: 'deck-add' });
        const b = el('button', { class: 'deck-chip deck-chip-add', attrs: { 'aria-haspopup': 'menu', 'aria-expanded': 'false', 'data-return-key': 'deck-add-space' } }, [el('span', { class: 'deck-chip-in' }, [el('span', { text: '+' }), el('span', { text: t('Add space') })])]);
        const menu = el('div', { class: 'deck-menu', attrs: { role: 'menu' } });
        // A newer modal collapses every open menu through these hooks. A menu registers only
        // while it is open: closing it leaves nothing behind for the modal to walk.
        const dismissers = window.__menuDismissers || (window.__menuDismissers = new Set());
        // Idempotent: a hook can run after the menu was already closed directly.
        const dismissForModal = () => { setOpen(false); };
        // Every open and close goes through here, so the trigger's answer never disagrees with
        // the menu's class.
        const setOpen = (on) => {
          menu.classList.toggle('open', on);
          b.setAttribute('aria-expanded', String(on));
          if (on) dismissers.add(dismissForModal); else dismissers.delete(dismissForModal);
        };
        const item = (label, hint, fn, disabled) => {
          const i = el('button', { class: 'deck-menu-item', disabled: !!disabled, attrs: { role: 'menuitem' } }, [el('strong', { text: label }), el('span', { text: hint })]);
          i.onclick = () => { setOpen(false); fn(); };
          return i;
        };
        const hasWin = L.spaces.some((s) => s.kind === 'windows');
        menu.append(
          item(t('Tile space'), t('Pages of tiles of your own'), () => change(() => {
            const id = M.newId('s');
            L.spaces.push({ id, name: t('Space {n}', { n: L.spaces.length + 1 }), kind: 'tiles', pages: [{ id: M.newId('p'), name: t('Page 1'), ...M.fit(4, L.orient), fit: L.orient, tiles: [] }] });
            spaceId = id;
          })),
          item(t('Window space'), caps.windows === false ? t('Not on Wayland') : hasWin ? t('There is one already') : t('Running apps, your window layouts, your displays'), () => change(() => {
            const id = M.newId('s');
            L.spaces.push({ id, name: t('Windows'), kind: 'windows', layouts: M.starterLayouts() });
            spaceId = id;
          }), caps.windows === false || hasWin),
        );
        // The menu lives on <body> with fixed placement, so nothing on the page (the layout chips,
        // the zone canvas, glass cards) can paint over it.
        const place = () => {
          const r = b.getBoundingClientRect();
          menu.style.top = `${Math.round(r.bottom + 6)}px`;
          menu.style.left = `${Math.round(Math.min(r.left, window.innerWidth - 296))}px`;
        };
        b.onclick = (e) => {
          e.stopPropagation();
          if (menu.classList.contains('open')) { setOpen(false); return; }
          place();
          setOpen(true);
          menu.querySelector('.deck-menu-item:not(:disabled)')?.focus();
        };
        menu.onclick = (e) => e.stopPropagation();
        // Escape closes and gives the keyboard back to the trigger; the arrows, Home and End
        // walk the enabled items (a disabled one is not a stop), wrapping at either end.
        menu.onkeydown = (e) => {
          if (e.key === 'Escape') { setOpen(false); b.focus(); return; }
          if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp' && e.key !== 'Home' && e.key !== 'End') return;
          const list = [...menu.querySelectorAll('.deck-menu-item')].filter((i) => !i.disabled);
          if (!list.length) return;
          e.preventDefault();
          const at = list.indexOf(document.activeElement);
          let next;
          if (e.key === 'Home') next = 0;
          else if (e.key === 'End') next = list.length - 1;
          else if (e.key === 'ArrowDown') next = at < 0 ? 0 : (at + 1) % list.length;
          else next = at < 0 ? list.length - 1 : (at - 1 + list.length) % list.length;
          list[next].focus();
        };
        // A newer modal (the update prompt) takes the keyboard over the menu. It calls this
        // before it captures its opener, so the menu gives the keyboard back to its trigger:
        // the modal then returns there, never to a menu item it detached or to the page body.
        // A menu that is already closed keeps its state and the keyboard where it is.
        menu.dismissForModal = () => {
          if (!menu.classList.contains('open')) return;
          setOpen(false);
          b.focus();
        };
        if (closeMenus) closeMenus();
        const shut = () => setOpen(false);
        const onScroll = () => { if (menu.classList.contains('open')) place(); };
        document.addEventListener('click', shut);
        window.addEventListener('resize', shut);
        document.addEventListener('scroll', onScroll, true);
        closeMenus = () => {
          dismissers.delete(dismissForModal);
          document.removeEventListener('click', shut);
          window.removeEventListener('resize', shut);
          document.removeEventListener('scroll', onScroll, true);
          menu.remove();
        };
        document.body.append(menu);
        wrap.append(b);
        return wrap;
      }
      function drawPages() {
        const s = space();
        const plus = chip('+', false, () => change(() => {
          const id = M.newId('p');
          const cur = page();
          s.pages.push({ id, name: t('Page {n}', { n: s.pages.length + 1 }), cols: cur.cols, rows: cur.rows, fit: L.orient, tiles: [] });
          pageId = id;
          selId = '';
        }), 'deck-chip-plus');
        plus.setAttribute('aria-label', t('Add a page'));
        pagesBar.replaceChildren(...s.pages.map((p) => {
          const b = chip(p.name, p.id === page().id, () => { pageId = p.id; selId = ''; draw(); });
          dropTarget(b, (id) => {
            // The tab can outlive its page (a push deleted it during the drag): a drop there
            // would save an unchanged layout and drop that push's next one.
            if (!tileHere(id) || !space().pages.some((x) => x.id === p.id)) return;
            change(() => { L = M.move(L, id, p.id); });
          });
          return b;
        }), plus);
      }

      // ---- the page as the phone shows it ----
      function drawGrid() {
        const p = page();
        const grid = el('div', { class: 'deck-grid' });
        grid.style.setProperty('--cols', p.cols);
        grid.style.setProperty('--rows', p.rows);
        grid.style.aspectRatio = L.orient === 'portrait' ? '9 / 16' : '16 / 9'; // the phone's screen, held as the Deck is
        if (L.orient === 'portrait') { grid.style.width = 'min(100%, calc(70vh * 9 / 16))'; grid.style.margin = '0 auto'; }
        // A cell under a tile is empty on screen but still a button: out of the tab order and the
        // accessibility tree, so the tile is the only control there. It keeps its drop target.
        const covered = new Set();
        for (const tl of p.tiles) for (let dy = 0; dy < tl.h; dy++) for (let dx = 0; dx < tl.w; dx++) covered.add(`${tl.x + dx},${tl.y + dy}`);
        for (let y = 0; y < p.rows; y++) {
          for (let x = 0; x < p.cols; x++) {
            const under = covered.has(`${x},${y}`);
            const cell = el('button', { class: 'deck-cell', attrs: under ? { tabindex: '-1', 'aria-hidden': 'true' } : { 'aria-label': t('Add a tile here'), 'data-cell': `${p.id}:${x},${y}` } });
            cell.style.gridArea = `${y + 1} / ${x + 1}`;
            cell.onclick = () => picker(null, (a, entry) => {
              change(() => {
                const id = M.newId();
                const w = entry && entry.wide && M.fits(page(), x, y, 2, 1) ? 2 : 1;
                page().tiles.push({ id, x, y, w, h: 1, label: entry ? t(C.text(entry.name, platform)) : '', icon: '', color: M.COLORS[0], action: a });
                selId = id;
                tryNote = '';
              });
              // The redraw replaced the cell the sheet was opened from: the tile now in it
              // takes the keyboard, so choosing an action never leaves the focus on the body.
              focusSel();
            });
            dropTarget(cell, (id) => {
              // What the cell holds now can differ from what was drawn: a tile that arrived
              // meanwhile was never seen, so a drop here must not swap with it unseen. Only a
              // cell that was occupied when drawn may swap; an unchanged move saves nothing.
              const now = L.spaces.flatMap((s) => s.pages || []).find((q) => q.id === p.id);
              if (!now || !M.where(L, id)) return;
              const taken = now.tiles.some((v) => v.id !== id && v.x <= x && x < v.x + v.w && v.y <= y && y < v.y + v.h);
              if (taken && !under) return;
              change(() => { L = M.move(L, id, p.id, x, y); });
            });
            grid.append(cell);
          }
        }
        for (const tl of p.tiles) grid.append(tileEl(tl, grid));
        const frame = el('div', { class: 'deck-phone' }, [grid]);
        frame.style.setProperty('--ratio', L.orient === 'portrait' ? '9 / 16' : '16 / 9');
        paintLook(frame, L.look);
        stage.replaceChildren(frame, el('p', { class: 'deck-tip', text: t('Click an empty place to add a tile. Drag a tile to move it, or onto a page’s name; drag its corner to resize it.') }));
      }

      // A tile as the phone draws it: its symbol, name and what it shows now (a level, a state).
      // ago / left in ms → "2 h 13 min", "4 min", "now".
      const dur = (ms) => {
        const m = Math.round(Math.max(0, ms) / 60000);
        if (m < 1) return t('now');
        if (m < 60) return t('{n} min', { n: m });
        const h = Math.floor(m / 60);
        return m % 60 ? t('{h} h {m} min', { h, m: m % 60 }) : t('{h} h', { h });
      };
      const AGENT = { claude: 'Claude Code', codex: 'Codex' };
      const STATE = { working: 'Working', waiting: 'Your turn', idle: 'Idle' };
      // The Mixer, Agents, Usage and Build widgets as the device draws them, from deckState.
      function widgetFace(tl, n) {
        const a = tl.action;
        const head = (title) => el('span', { class: 'deck-w-head' }, [Icons.svg(M.iconOf(tl), 16), el('span', { text: title })]);
        const max = tl.h * 2 + (tl.h > 1 ? 1 : 0);
        // Limit the filtered list before building DOM for rows that won't fit.
        const rows = (list, row) => el('span', { class: 'deck-w-rows' }, list.slice(0, max).map(row));
        if (a.what === 'mixer') {
          const list = (dev && dev.mix) || [];
          n.replaceChildren(head(t('Volume mixer')), list.length ? rows(list, (x) => {
            const bar = el('span', { class: 'deck-tile-bar' }, [el('span')]);
            bar.firstChild.style.width = `${Math.round((x.muted ? 0 : x.level) * 100)}%`;
            return el('span', { class: `deck-w-row${x.muted ? ' off' : ''}` }, [el('span', { class: 'deck-w-name', text: x.name }), bar]);
          }) : el('span', { class: 'deck-tile-sub', text: t('No app is playing sound') }));
          return true;
        }
        if (a.what === 'agents') {
          const list = ((dev && dev.agents && dev.agents.sessions) || []).filter((x) => !a.tool || x.tool === a.tool);
          n.replaceChildren(head(a.tool ? AGENT[a.tool] : t('Coding agents')), list.length ? rows(list, (x) => el('span', { class: 'deck-w-row' }, [
            el('span', { class: `deck-w-dot ${x.state}` }),
            el('span', { class: 'deck-w-name', text: x.title || x.project || AGENT[x.tool] }),
            el('span', { class: 'deck-w-meta', text: `${x.project && x.title ? `${x.project}, ` : ''}${t(STATE[x.state])}` }),
          ])) : el('span', { class: 'deck-tile-sub', text: t('No sessions in the last 6 hours') }));
          return true;
        }
        if (a.what === 'quota') {
          const list = ((dev && dev.agents && dev.agents.usage) || []).filter((x) => !a.tool || x.tool === a.tool);
          n.replaceChildren(head(t('Agent usage')), list.length ? rows(list, (x) => {
            const kids = [el('span', { class: 'deck-w-name', text: `${AGENT[x.tool]}, ${t(x.label)}` }),
              el('span', { class: 'deck-w-meta', text: x.limited ? t('Limit reached, resets in {time}', { time: dur(x.left) }) : x.left != null ? t('Resets in {time}', { time: dur(x.left) }) : '' })];
            if (x.used != null) { const bar = el('span', { class: 'deck-tile-bar' }, [el('span')]); bar.firstChild.style.width = `${Math.round(x.used * 100)}%`; kids.push(bar); }
            return el('span', { class: `deck-w-row${x.limited ? ' bad' : ''}` }, kids);
          }) : el('span', { class: 'deck-tile-sub', text: t('No usage window open') }));
          return true;
        }
        if (a.what === 'build') {
          const b = ((dev && dev.builds) || []).find((x) => x.repo === a.repo && (!a.branch || x.branch === a.branch));
          const st = !b || b.error ? '' : b.status !== 'completed' ? 'working' : b.conclusion === 'success' ? 'ok' : b.conclusion === 'failure' ? 'bad' : 'idle';
          const word = { working: t('Running'), ok: t('Passed'), bad: t('Failed'), idle: b ? t(b.conclusion === 'cancelled' ? 'Cancelled' : 'Skipped') : '' }[st];
          const kids = [head(a.repo ? a.repo.split('/')[1] : t('Build status'))];
          if (!a.repo) kids.push(el('span', { class: 'deck-tile-sub', text: t('Choose a repository') }));
          else if (!b) kids.push(el('span', { class: 'deck-tile-sub', text: t('Loading…') }));
          else if (b.error) kids.push(el('span', { class: 'deck-tile-sub', text: t(b.error) }));
          else {
            kids.push(el('span', { class: 'deck-w-row' }, [el('span', { class: `deck-w-dot ${st}` }), el('span', { class: 'deck-w-name', text: `${word}, ${b.name}` })]));
            if (tl.h > 1) kids.push(el('span', { class: 'deck-w-meta', text: b.title }));
            kids.push(el('span', { class: 'deck-w-meta', text: `${b.branch || ''}${b.ago != null ? `, ${dur(b.ago)}` : ''}` }));
            if (tl.w > 1) kids.push(el('span', { class: 'deck-w-runs' }, (b.runs || []).slice().reverse().map((r) => el('span', { class: `deck-w-dot ${r === 'success' ? 'ok' : r === 'failure' ? 'bad' : /queued|in_progress|waiting|pending/.test(r) ? 'working' : 'idle'}` }))));
          }
          n.replaceChildren(...kids);
          return true;
        }
        return false;
      }
      function tileFace(tl, n) {
        const a = tl.action;
        if (a.k === 'widget' && ['mixer', 'agents', 'quota', 'build'].includes(a.what)) { n.classList.add('widget-list'); if (widgetFace(tl, n)) return; }
        const sym = tl.icon && !M.SYMBOLS.includes(tl.icon) ? null : Icons.svg(M.iconOf(tl), tl.w > 1 || tl.h > 1 ? 26 : 22);
        const parts = [
          el('span', { class: 'deck-tile-icon' }, [sym || el('span', { class: 'deck-emoji', text: tl.icon })]),
          el('span', { class: 'deck-tile-label', text: tl.label || t(C.name(a, platform)) || t('Tile') }),
        ];
        const sub = stateText(a);
        if (sub && (tl.w > 1 || tl.h > 1)) parts.push(el('span', { class: 'deck-tile-sub', text: sub }));
        if (a.k === 'slider') {
          const lvl = level(a);
          const bar = el('span', { class: 'deck-tile-bar' }, [el('span')]);
          bar.firstChild.style.width = `${Math.round((lvl == null ? 0.5 : lvl) * 100)}%`;
          parts.push(bar);
        }
        n.replaceChildren(...parts);
      }
      function tileEl(tl, grid) {
        // The selected class and aria-pressed come from the one answer. Every selection change
        // redraws the grid, so a tile is never drawn with a stale pressed state.
        const selected = tl.id === selId;
        const n = el('div', {
          class: `deck-tile${selected ? ' selected' : ''}${tl.w > 1 || tl.h > 1 ? ' big' : ''}${tl.w >= tl.h * 2 ? ' wide' : ''}`,
          attrs: { tabindex: '0', role: 'button', 'aria-label': tl.label || t(C.name(tl.action, platform)), 'aria-pressed': String(selected), 'data-tile': tl.id },
        });
        n.style.gridArea = `${tl.y + 1} / ${tl.x + 1} / span ${tl.h} / span ${tl.w}`;
        n.style.setProperty('--tile', tl.color);
        n.classList.toggle('widget', tl.action.k === 'widget');
        n.classList.toggle('light', luminance(tl.color) > 0.6);
        if (!runs(tl.action)) n.classList.add('cant');
        tileFace(tl, n);
        n.draggable = true;
        n.ondragstart = (e) => {
          e.dataTransfer.setData('text/x-deck', tl.id);
          e.dataTransfer.effectAllowed = 'move';
          n.classList.add('dragging');
          dragging = true;
          dragNode = n;
          if (dragBlur) window.removeEventListener('blur', dragBlur);
          dragBlur = () => endDrag();
          window.addEventListener('blur', dragBlur);
        };
        n.ondragend = () => { n.classList.remove('dragging'); endDrag(); };
        n.onclick = () => { if (selId !== tl.id) tryNote = ''; selId = tl.id; draw(); focusSel(); };
        n.onkeydown = (e) => {
          if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); n.onclick(); }
          if ((e.key === 'Delete' || e.key === 'Backspace') && tl.id === selId) { e.preventDefault(); remove(tl.id); }
          const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
          if (d && tl.id === selId) {
            e.preventDefault();
            // A held gesture owns the page, and a tile a push deleted is gone: either one
            // would save an unchanged layout and drop that push's next one.
            if (heldGesture() || !tileHere(tl.id)) return;
            change(() => {
              const at = M.where(L, tl.id);
              const cur = at && at.page.tiles.find((v) => v.id === tl.id);
              if (cur) L = M.move(L, tl.id, at.page.id, cur.x + d[0], cur.y + d[1]);
            });
            focusSel();
          }
        };
        if (tl.id === selId) {
          const handle = el('span', { class: 'deck-resize', attrs: { 'aria-hidden': 'true', title: t('Drag to resize') } });
          handle.onpointerdown = (e) => resizeDrag(e, tl, grid);
          handle.ondragstart = (e) => e.preventDefault();
          n.append(handle);
        }
        return n;
      }
      // A dialog that is on screen owns the keyboard, whether or not it holds the focus yet.
      const modalUp = () => [...document.body.querySelectorAll('[aria-modal="true"]')]
        .filter((n) => n.getAttribute && n.getAttribute('aria-modal') === 'true')
        .some((n) => !n.hidden && (!n.getClientRects || n.getClientRects().length > 0));
      const focusSel = () => {
        const from = document.activeElement;
        setTimeout(() => {
          // The focus is put back a moment after the redraw, but only if nothing else happened
          // meanwhile: a dialog shown in that moment keeps the keyboard, and so does a control
          // the person moved to.
          if (document.activeElement !== from) return;
          if (modalUp()) return;
          const s = stage.querySelector('.deck-tile.selected');
          if (s) s.focus();
        }, 0);
      };
      // Drag the corner: the tile covers the cells up to the one under the pointer (where they're free).
      function resizeDrag(e, tl, grid) {
        e.preventDefault();
        e.stopPropagation();
        // One gesture owns the pointer at a time. A second pointerdown (another finger, or a
        // second press on the same handle) must not install a second set of handlers: its move
        // would resize and save while the first pointer is still held, and its release would end
        // the first pointer's session.
        if (dragging || resizing) return;
        const p = page();
        const r = grid.getBoundingClientRect();
        const cw = r.width / p.cols, ch = r.height / p.rows;
        let last = `${tl.w}x${tl.h}`;
        let moved = false;
        // Only the pointer that started this session moves or ends it: another finger's
        // pointermove, pointerup or pointercancel is ignored.
        const pid = e.pointerId;
        const mine = (ev) => pid == null || !ev || ev.pointerId == null || ev.pointerId === pid;
        const move = (ev) => {
          if (!mine(ev)) return;
          // A layout push may have deleted the tile this session started on. M.resize would
          // refuse it, but change() would still save the whole layout, and that save would drop
          // the phone's next push. End the gesture instead: it changes and saves nothing.
          if (!tileHere(tl.id) || gone(tl.id)) { finish(); return; }
          const w = Math.max(1, Math.min(M.SPAN, Math.floor((ev.clientX - r.left) / cw) - tl.x + 1));
          const h = Math.max(1, Math.min(M.SPAN, Math.floor((ev.clientY - r.top) / ch) - tl.y + 1));
          if (`${w}x${h}` === last) return;
          last = `${w}x${h}`;
          moved = true;
          change(() => { L = M.resize(L, tl.id, w, h); }, { side: false });
        };
        function release() {
          window.removeEventListener('pointermove', move);
          window.removeEventListener('pointerup', up);
          window.removeEventListener('pointercancel', up);
          window.removeEventListener('blur', blur);
          resizing = false;
        }
        // A release, a cancel and the window losing focus end the session the same way: the
        // deferred fetch goes through the normal guarded paint, and the side's Size controls are
        // updated in place when it does not. Rebuilding the side would take the keyboard from a
        // field focused while the pointer was held (the Label), so it is never done here.
        function finish() {
          release();
          if (!flushStale() && moved) updateSizes();
        }
        function up(ev) {
          if (!mine(ev)) return;
          finish();
        }
        // The window losing focus can swallow the pointer's end: release the handlers so the
        // refresh is not held forever, and show what was saved.
        function blur() { finish(); }
        resizing = true;
        window.addEventListener('pointermove', move);
        window.addEventListener('pointerup', up);
        window.addEventListener('pointercancel', up);
        window.addEventListener('blur', blur);
      }
      // End a held drag (dragend, a drop, or the window losing focus) and draw its deferred fetch.
      function endDrag() {
        clearDrag();
        flushStale();
      }
      // End the drag state without drawing: a dragend, a drop, a blur, or a draw that detached the
      // source (the browser fires no dragend on a source no longer in the page).
      function clearDrag() {
        dragging = false;
        if (dragNode) { dragNode.classList.remove('dragging'); dragNode = null; }
        if (dragBlur) { window.removeEventListener('blur', dragBlur); dragBlur = null; }
      }
      // Is a gesture holding the page? A drag whose source left the page is not: nothing will end
      // it, so it is cleared here rather than holding every redraw forever.
      function heldGesture() {
        if (dragging && dragNode && !body.contains(dragNode)) clearDrag();
        return dragging || resizing;
      }
      // Draw a fetch that landed mid-gesture, once nothing is held any more. A pushed layout kept
      // aside while the gesture was held is merged first. Returns whether it drew.
      function flushStale() {
        if (heldGesture()) return false;
        if (applyTheirs()) stale = true;
        if (!stale) return false;
        // The same guarded paint as the 3 s refresh: a field being typed in keeps the page, and
        // the tile or size radio that had the keyboard gets it back. A refused draw keeps stale
        // for the next tick.
        return paint();
      }
      // paint() refuses while a field is being typed in. Nothing else retries on a page with no
      // polling widget, so the deferred layout is drawn once the field is left.
      document.addEventListener('focusout', () => {
        setTimeout(() => {
          if (typing()) return;
          if (applyTheirs()) stale = true;
          if (!stale) return;
          flushStale();
        }, 0);
      });
      function dropTarget(node, onDrop) {
        node.ondragover = (e) => { if ([...e.dataTransfer.types].includes('text/x-deck')) { e.preventDefault(); node.classList.add('over'); } };
        node.ondragleave = () => node.classList.remove('over');
        node.ondrop = (e) => {
          e.preventDefault();
          node.classList.remove('over');
          const id = e.dataTransfer.getData('text/x-deck');
          dragging = false;
          if (applyTheirs()) stale = true; // the drop acts on the layout the phone has
          if (id) onDrop(id);
          endDrag();
        };
      }
      function luminance(hex) {
        const n = parseInt(hex.slice(1), 16);
        return (0.2126 * ((n >> 16) & 255) + 0.7152 * ((n >> 8) & 255) + 0.0722 * (n & 255)) / 255;
      }
      const runs = (a) => {
        const x = C.entry(a);
        return M.DEVICE.includes(a.k) || (can.includes(a.k) && (!x || C.available(x, caps, platform).ok));
      };
      function level(a) {
        if (!dev) return null;
        if (a.what === 'volume') return dev.volume;
        if (a.what === 'mic') return dev.micVolume;
        const ds = (dev.displays || []).filter((d) => !a.display || d.id === a.display);
        return ds.length ? ds[0].level : null;
      }
      function stateText(a) {
        if (a.k === 'keys') return comboText(a.combo, mac);
        if (!dev) return '';
        if (a.k === 'slider') { const l = level(a); return l == null ? '' : pct(l); }
        if (a.k === 'volume' && /toggle|mute|unmute/.test(a.what)) return dev.muted ? t('Muted') : pct(dev.volume);
        if (a.k === 'mic') return dev.micMuted ? t('Muted') : t('Live');
        if (a.k === 'output' || a.k === 'input') { const d = (dev[a.k === 'output' ? 'outputs' : 'inputs'] || []).find((x) => (a.id ? x.id === a.id : x.on)); return d ? d.name : ''; }
        if (a.k === 'bt' && a.id) { const d = ((dev.bt && dev.bt.devices) || []).find((x) => x.id === a.id); return d ? (d.connected ? t('Connected') : t('Not connected')) : ''; }
        if (a.k === 'bt') return dev.bt ? (dev.bt.radio ? t('On') : t('Off')) : '';
        if (a.k === 'sys' && a.what === 'darkmode') return dev.dark ? t('Dark') : t('Light');
        if (a.k === 'obs' && dev.obs) {
          const o = dev.obs;
          if (!o.on) return t('OBS is off');
          if (a.what === 'record') return o.record ? (o.paused ? t('Paused') : t('Recording')) : t('Not recording');
          if (a.what === 'stream') return o.stream ? t('Live') : t('Not live');
          if (a.what === 'vcam') return o.vcam ? t('On') : t('Off');
          if (a.what === 'scene' && a.name) return o.scene === a.name ? t('Showing') : '';
        }
        return '';
      }

      // ---- the selected tile ----
      const input = (value, onInput, attrs = {}) => {
        const i = el('input', { type: 'text', value: value || '', attrs });
        i.oninput = () => onInput(i.value);
        return i;
      };
      // A field's control that is itself a form control takes the visible label as its name, unless
      // it already has one. A compound control (a slider row, colours, buttons beside a path) has
      // several parts, so naming it would name only the wrapper: it is left as its parts are.
      const namedControl = (control, label) => {
        if (!control || typeof control.matches !== 'function' || !control.matches('input, select, textarea')) return control;
        if (control.getAttribute('aria-label') || control.getAttribute('aria-labelledby') || control.getAttribute('title') || (control.labels && control.labels.length)) return control;
        control.setAttribute('aria-label', label);
        return control;
      };
      const field = (label, control, hint) => el('div', { class: 'deck-field' }, [el('span', { class: 'deck-field-label', text: label }), namedControl(control, label), hint ? el('span', { class: 'deck-field-hint', text: hint }) : null]);
      const pick = (opts, value, onPick) => {
        const s = UI.select(opts, onPick);
        s.set(value);
        return s.el;
      };
      const panel = (title, kids) => el('section', { class: 'deck-panel' }, [el('h3', { text: title }), ...kids]);
      function remove(id) {
        // The tile may be gone already (a layout push while its control was on screen): nothing
        // to remove, and no save of a layout that did not change.
        if (!tileHere(id) || gone(id)) return;
        change(() => { const p = page(); p.tiles = p.tiles.filter((x) => x.id !== id); selId = ''; });
      }

      // The Size radios as the side last drew them, and the tile they describe. A resize changes
      // only the selected tile's size, so its controls are updated in place rather than by
      // rebuilding the side, which would take the keyboard from a field focused during the drag.
      // Each entry keeps its live checked state: a stale `on` captured at draw time would make
      // the size just set look unpicked (a second pick resizes and queues a save) and the size it
      // left look picked (its pick returns as a no-op).
      let sizeButtons = null;
      let sizeFor = '';
      function updateSizes() {
        const tl = sel();
        if (!sizeButtons || !tl || tl.id !== sizeFor) return false;
        for (const x of sizeButtons) {
          const on = tl.w === x.w && tl.h === x.h;
          x.on = on;
          const fits = M.fits(page(), tl.x, tl.y, x.w, x.h, tl.id);
          x.b.classList.toggle('on', on);
          x.b.setAttribute('aria-checked', String(on));
          x.b.disabled = !fits && !on;
          x.b.setAttribute('title', fits || on ? '' : t('No room for this size here'));
        }
        // The one tab stop follows: the checked size, else the first size that can be picked.
        const stop = sizeButtons.find((x) => x.on) || sizeButtons.find((x) => !x.b.disabled);
        for (const x of sizeButtons) x.b.setAttribute('tabindex', x === stop ? '0' : '-1');
        return true;
      }
      function drawSide() {
        // This paints only the side. draw() records what the whole page shows once it is done;
        // called alone, it leaves the record unknown so the next refresh draws fully.
        devKey = '';
        sizeButtons = null;
        sizeFor = '';
        const focusSize = sizeFocus; // consumed by this draw, even when there is no tile left
        sizeFocus = '';
        const tl = sel();
        const p = page();
        if (!p) return;
        if (!tl) {
          side.replaceChildren(
            panel(t('Page'), [
              field(t('Name'), input(p.name, (v) => change(() => { page().name = v; }, { side: false }), { maxlength: 30 })),
              // One side is chosen, the other follows the screen (16:9), so tiles stay about square.
              L.orient === 'portrait'
                ? field(t('Columns'), pick(SIDES.map((n) => ({ value: n, label: String(n) })), p.cols, (v) => { if (theirs && !M.pageOf(theirs, spaceId, p.id)) return; change(() => { const q = (space().pages || []).find((x) => x.id === p.id); if (q) Object.assign(q, M.fit(Number(v), 'portrait')); }); }))
                : field(t('Rows'), pick(SIDES.map((n) => ({ value: n, label: String(n) })), p.rows, (v) => { if (theirs && !M.pageOf(theirs, spaceId, p.id)) return; change(() => { const q = (space().pages || []).find((x) => x.id === p.id); if (q) Object.assign(q, M.fit(Number(v), 'landscape')); }); })),
              el('p', { class: 'deck-field-hint', text: t('A smaller grid cuts tiles past its edge, and removes those that start past it.') }),
              el('div', { class: 'deck-actions' }, [
                UI.button(t('Move left'), () => { if (theirs && !M.pageOf(theirs, spaceId, p.id)) return; change(() => { const ps = space().pages; const i = ps.findIndex((x) => x.id === p.id); if (i > 0) ps.splice(i - 1, 0, ps.splice(i, 1)[0]); }); }, 'small'),
                UI.button(t('Move right'), () => { if (theirs && !M.pageOf(theirs, spaceId, p.id)) return; change(() => { const ps = space().pages; const i = ps.findIndex((x) => x.id === p.id); if (i >= 0 && i < ps.length - 1) ps.splice(i + 1, 0, ps.splice(i, 1)[0]); }); }, 'small'),
                space().pages.length > 1 ? UI.button(t('Delete page'), () => change(() => { const s2 = space(); s2.pages = s2.pages.filter((x) => x.id !== p.id); pageId = s2.pages.length ? s2.pages[0].id : ''; }), 'small destructive') : null,
              ]),
            ]),
            spacePanel(space()),
          );
          return;
        }
        const set = (fn, o) => {
          // The side may outlive its tile (a deferred layout push): act on the tile as it is now,
          // and do nothing at all when it is gone.
          const x = sel();
          if (!x || gone(x.id)) return false;
          const live = theirs && M.find(theirs, x.id);
          if (live && live.action.k !== x.action.k) return false; // the panel's action is not the tile's any more
          change(() => fn(x), o);
          return true;
        };
        const a = tl.action;
        const entry = C.entry(a);
        const actionRow = el('button', { class: 'deck-action-row', attrs: { 'data-focus-key': `action:${p.id}:${tl.id}` } }, [
          el('span', { class: 'deck-action-icon' }, [Icons.svg(M.symbolOf(a) || 'none', 20)]),
          el('span', { class: 'deck-action-text' }, [
            el('strong', { text: entry ? t(C.text(entry.name, platform)) : t('Choose an action') }),
            el('span', { text: entry ? t(C.text(entry.desc, platform)) : '' }),
          ]),
          el('span', { class: 'deck-action-change', text: t('Change') }),
        ]);
        actionRow.onclick = () => picker(a, (na, ne) => set((x) => {
          const was = C.entry(x.action);
          if (!x.label || (was && x.label === t(C.text(was.name, platform)))) x.label = ne ? t(C.text(ne.name, platform)) : '';
          x.action = na;
          if (ne && ne.wide && x.w === 1 && M.fits(page(), x.x, x.y, 2, 1, x.id)) x.w = 2;
          tryNote = '';
        }));
        // The sizes as one radio group: one tab stop (the checked size, else the first one that
        // can be picked), arrows stepping through the pickable ones only, and the focus put back
        // on the checked radio after the redraw a pick causes.
        const sizes = el('div', { class: 'deck-sizes', attrs: { role: 'radiogroup', 'aria-label': t('Size') } });
        const sizeBtns = SIZES.map(([w, h]) => {
          const on = tl.w === w && tl.h === h;
          const fits = M.fits(page(), tl.x, tl.y, w, h, tl.id);
          const b = el('button', { class: `deck-size${on ? ' on' : ''}`, disabled: !fits && !on, attrs: { role: 'radio', 'aria-checked': String(on), 'data-size': `${w}x${h}`, title: fits || on ? '' : t('No room for this size here') } });
          const shape = el('span', { class: 'deck-size-shape' });
          shape.style.width = `${w * 7 + (w - 1) * 2}px`;
          shape.style.height = `${h * 7 + (h - 1) * 2}px`;
          b.append(shape, el('span', { text: `${w}×${h}` }));
          const x = { w, h, b, on };
          b.onclick = () => {
            // A pick of the size already checked is a no-op: it must not redraw or queue a save,
            // or the pending save would drop and then overwrite an incoming layout (e.g. an
            // arrow key on a tile whose only pickable size is the one it has). The checked size
            // is read live: a resize updates the radios in place.
            if (x.on) return;
            const cur = sel();
            if (!cur || cur.id !== tl.id || gone(cur.id)) return; // the tile this panel was drawn for is gone
            const pg = theirs && theirs.spaces.flatMap((q) => q.pages || []).find((q) => q.id === p.id);
            if (theirs && (!pg || !M.fits(pg, cur.x, cur.y, w, h, cur.id))) {
              // The pushed layout has no room: refuse it as the panel would after its draw.
              sizeFocus = '';
              applyTheirs();
              draw(true, true);
              return;
            }
            sizeFocus = `${w}x${h}`;
            change(() => { L = M.resize(L, cur.id, w, h); });
          };
          return x;
        });
        const stop = sizeBtns.find((x) => x.on) || sizeBtns.find((x) => !x.b.disabled);
        for (const x of sizeBtns) {
          x.b.setAttribute('tabindex', x === stop ? '0' : '-1');
          x.b.onkeydown = (e) => {
            const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -1, ArrowDown: 1 }[e.key];
            if (!step || e.altKey || e.ctrlKey || e.metaKey) return;
            e.preventDefault();
            // A left or right arrow follows the reading direction, as the segmented control does.
            const across = e.key === 'ArrowLeft' || e.key === 'ArrowRight';
            const rtl = across && typeof getComputedStyle === 'function' && getComputedStyle(sizes).direction === 'rtl';
            const list = sizeBtns.filter((z) => !z.b.disabled);
            const i = list.indexOf(x);
            if (i < 0) return;
            list[(i + (rtl ? -step : step) + list.length) % list.length].b.onclick();
          };
          sizes.append(x.b);
        }
        // What updateSizes() works on when a resize ends without a redraw.
        sizeButtons = sizeBtns;
        sizeFor = tl.id;
        const rows = [
          actionRow,
          ...options(tl, set),
          field(t('Label'), input(tl.label, (v) => set((x) => { x.label = v; }, { side: false }), { maxlength: 40 })),
          field(t('Symbol'), iconPicker(tl, set)),
          field(t('Colour'), el('div', { class: 'deck-colors' }, M.COLORS.map((c) => {
            const sw = el('button', { class: `deck-color${c === tl.color ? ' on' : ''}`, attrs: { 'aria-label': c } });
            sw.style.background = c;
            sw.onclick = () => set((x) => { x.color = c; });
            return sw;
          }))),
          field(t('Size'), sizes),
        ];
        const note = el('span', { class: `deck-try-note${tryNote.startsWith('!') ? ' bad' : ''}`, text: tryNote.replace(/^!/, ''), attrs: { 'aria-live': 'polite' } });
        rows.push(el('div', { class: 'deck-actions' }, [
          UI.button(t('Try on this computer'), async () => {
            const cur = sel();
            if (!cur || gone(cur.id)) return;
            const live = theirs && M.find(theirs, cur.id);
            if (live && live.action.k !== cur.action.k) return; // run only the action the panel showed
            const k = cur.action.k;
            if (M.DEVICE.includes(k)) tryNote = t('This one works on the phone');
            else if (k === 'slider') tryNote = t('Drag it on the phone');
            else {
              const r = await api.deckRun(cur.action);
              tryNote = r && r.ok ? t('Done') : `!${(r && r.why) || t('It didn’t work')}`;
              if (r && r.ok) refresh();
            }
            // A held gesture keeps its nodes: the note is drawn when it ends.
            if (heldGesture()) stale = true; else drawSide();
          }, 'small'),
          note, el('span', { class: 'deck-spacer' }),
          UI.button(t('Duplicate'), () => {
            // The panel is not redrawn by a resize, so the tile it closed over can be a size
            // behind: copy the tile as the layout has it now, and nothing when it is gone.
            const src = sel();
            if (!src || gone(src.id)) return;
            change(() => {
              const p2 = page();
              const f = M.free(p2, src.w, src.h);
              const g = f || M.free(p2, 1, 1);
              if (!g) return;
              const id = M.newId();
              p2.tiles.push({ ...JSON.parse(JSON.stringify(src)), id, x: g.x, y: g.y, ...(f ? {} : { w: 1, h: 1 }) });
              selId = id;
            });
          }, 'small'),
          UI.button(t('Delete'), () => remove(tl.id), 'small destructive'),
        ]));
        side.replaceChildren(panel(t('Tile'), rows));
        // The radios were rebuilt with the side: the size just picked takes the keyboard back.
        if (focusSize) {
          const x = sizeBtns.find((z) => `${z.w}x${z.h}` === focusSize);
          if (x && !x.b.disabled) x.b.focus();
        }
      }
      function spacePanel(s) {
        return panel(t('Space'), [
          field(t('Name'), input(s.name, (v) => change(() => { const q = L.spaces.find((x) => x.id === s.id); if (q) q.name = v; }, { side: false }), { maxlength: 30 })),
          L.spaces.length > 1 ? el('div', { class: 'deck-actions' }, [
            UI.button(t('Delete space'), () => change(() => { L.spaces = L.spaces.filter((x) => x.id !== s.id); spaceId = L.spaces[0].id; }), 'small destructive'),
          ]) : null,
        ]);
      }

      // Symbols as the phone draws them, or an emoji typed in.
      function iconPicker(tl, set) {
        const wrap = el('div', { class: 'deck-symbols' });
        const auto = el('button', { class: `deck-symbol auto${!tl.icon ? ' on' : ''}`, title: t('The action’s own'), attrs: { 'aria-label': t('The action’s own') } }, [Icons.svg(M.symbolOf(tl.action) || 'none', 18)]);
        auto.onclick = () => set((x) => { x.icon = ''; });
        wrap.append(auto);
        for (const s of M.SYMBOLS) {
          if (s === 'none') continue;
          const b = el('button', { class: `deck-symbol${tl.icon === s ? ' on' : ''}`, title: s, attrs: { 'aria-label': s } }, [Icons.svg(s, 18)]);
          b.onclick = () => set((x) => { x.icon = s; });
          wrap.append(b);
        }
        const emoji = input(tl.icon && !M.SYMBOLS.includes(tl.icon) ? tl.icon : '', (v) => set((x) => { x.icon = v.trim(); }, { side: false }), { maxlength: 16, placeholder: t('Or an emoji'), class: 'deck-emoji-input' });
        return el('div', {}, [wrap, emoji]);
      }

      // The options of the tile's action.
      function options(tl, set) {
        const a = tl.action;
        const act = (patch) => set((x) => { x.action = { ...x.action, ...patch }; });
        const out = [];
        // One app, by its name (each app's volume): typed, or picked from those playing sound now.
        const mixField = () => {
          const n = input(a.name || '', () => {}, { placeholder: t('App name, such as Spotify'), spellcheck: false });
          n.onchange = () => set((x) => { x.action = { ...x.action, name: n.value.trim() }; if (!x.label) x.label = n.value.trim(); });
          const now = (dev && dev.mix) || [];
          out.push(field(t('App'), n, now.length ? t('Playing sound now: {apps}', { apps: now.map((x) => x.name).join(', ') }) : t('Start the app’s sound once to see its name here.')));
        };
        switch (a.k) {
          case 'keys': out.push(recorder(tl, act)); break;
          case 'text': {
            const ta = el('textarea', { value: a.text || '', attrs: { rows: 4, maxlength: 4000, placeholder: t('Text to type') } });
            ta.oninput = () => set((x) => { x.action = { ...x.action, text: ta.value }; }, { side: false });
            const sw = UI.switch((v) => act({ enter: v }), { label: t('Press Return after it') });
            sw.set(a.enter);
            out.push(field(t('Text'), ta), el('label', { class: 'deck-check' }, [sw.el, el('span', { text: t('Press Return after it') })]));
            break;
          }
          case 'macro': out.push(macroEditor(tl, set)); break;
          case 'volume':
            if (a.what === 'up' || a.what === 'down') out.push(field(t('Step'), rangeInput(a.step, 1, 25, (v) => act({ step: v }), (v) => `${v}%`)));
            if (a.what === 'set') out.push(field(t('Level'), rangeInput(a.level, 0, 100, (v) => act({ level: v }), (v) => `${v}%`)));
            break;
          case 'output': case 'input': {
            const list = (dev && dev[a.k === 'output' ? 'outputs' : 'inputs']) || [];
            out.push(field(a.k === 'output' ? t('Output') : t('Input'), pick([
              ...(a.k === 'output' ? [{ value: '', label: t('The next one, in turn') }] : [{ value: '', label: t('Choose a microphone') }]),
              ...list.map((d) => ({ value: d.id, label: d.name })),
              ...(a.id && !list.some((d) => d.id === a.id) ? [{ value: a.id, label: `${a.name} (${t('not connected')})` }] : []),
            ], a.id, (id) => { const d = list.find((x) => x.id === id); act({ id, name: d ? d.name : '' }); })));
            break;
          }
          case 'bt':
            if (!['on', 'off', 'toggle'].includes(a.what)) {
              const list = (dev && dev.bt && dev.bt.devices) || [];
              out.push(field(t('Device'), pick([
                { value: '', label: dev ? t('Choose a paired device') : t('Loading…') },
                ...list.map((d) => ({ value: d.id, label: d.name + (d.connected ? ` (${t('connected')})` : '') })),
                ...(a.id && !list.some((d) => d.id === a.id) ? [{ value: a.id, label: a.name }] : []),
              ], a.id, (id) => {
                const d = list.find((x) => x.id === id);
                set((x) => { const was = C.entry(x.action); if (d && (!x.label || (was && x.label === t(C.text(was.name, platform))))) x.label = d.name; x.action = { ...x.action, id, name: d ? d.name : '' }; });
              }), t('Pair it in the system’s Bluetooth settings first.')));
            }
            break;
          case 'bright': case 'slider':
            if (a.k === 'bright' || a.what === 'bright') {
              const ds = (dev && dev.displays) || [];
              out.push(field(t('Display'), pick([{ value: '', label: t('All displays') }, ...ds.map((d) => ({ value: d.id, label: d.name }))], a.display, (v) => act({ display: v })),
                dev && !ds.length ? t('No display here lets its brightness be changed: built-in screens do, and on Windows external monitors with DDC/CI on.') : ''));
            }
            if (a.k === 'bright' && a.what === 'set') out.push(field(t('Level'), rangeInput(a.level, 0, 100, (v) => act({ level: v }), (v) => `${v}%`)));
            if (a.k === 'slider' && a.what === 'app') mixField();
            break;
          case 'app': out.push(appField(a, set)); break;
          case 'mix': mixField(); break;
          case 'spotify':
            if (a.what === 'play') {
              const u = input(a.uri || '', () => {}, { placeholder: 'https://open.spotify.com/playlist/…', spellcheck: false });
              u.onchange = () => act({ uri: u.value });
              out.push(field(t('Playlist, album or song'), u, a.uri ? t('Opens {uri} in Spotify', { uri: a.uri }) : t('In Spotify: Share › Copy link, then paste it here.')));
            }
            break;
          case 'url': {
            const u = input(a.url || '', () => {}, { placeholder: 'https://', spellcheck: false });
            u.onchange = () => act({ url: u.value });
            out.push(field(t('Address'), u, t('Only http and https addresses.')));
            break;
          }
          case 'open': case 'script': {
            const shown = el('code', { class: 'deck-path', text: a.path || t('None chosen') });
            const choose = UI.button(t('Choose…'), async () => {
              const p = await api.deckPick({ kind: a.k === 'script' ? 'script' : 'any' });
              if (p) set((x) => { const was = C.entry(x.action); if (!x.label || (was && x.label === t(C.text(was.name, platform)))) x.label = p.split(/[\\/]/).pop().replace(/\.(command|bat|cmd|sh)$/i, ''); x.action = { ...x.action, path: p }; });
            }, 'small');
            const hint = a.k === 'script' ? `${t(C.text(C.entry(a).desc, platform))} ${t('The phone never sees the path.')}` : t('The phone never sees the path.');
            out.push(field(a.k === 'script' ? t('Script') : t('File or folder'), el('div', { class: 'deck-path-row' }, [shown, choose]), hint));
            break;
          }
          case 'obs': {
            const o = dev && dev.obs;
            if (dev && !o) setTimeout(refresh, 0); // asked once with OBS's (its scenes and sources)
            if (a.what === 'scene' || a.what === 'mute') {
              const list = (o && (a.what === 'scene' ? o.scenes : o.inputs)) || [];
              out.push(field(a.what === 'scene' ? t('Scene') : t('Source'), pick([
                { value: '', label: !dev ? t('Loading…') : o && o.on ? (a.what === 'scene' ? t('Choose a scene') : t('Choose a source')) : t('Open OBS Studio to choose') },
                ...list.map((n) => ({ value: n, label: n })),
                ...(a.name && !list.includes(a.name) ? [{ value: a.name, label: a.name }] : []),
              ], a.name || '', (name) => set((x) => { const was = C.entry(x.action); if (name && (!x.label || (was && x.label === t(C.text(was.name, platform))))) x.label = name; x.action = { ...x.action, name }; }))));
            }
            out.push(obsSetup(o));
            break;
          }
          case 'widget':
            if (a.what === 'agents' || a.what === 'quota') {
              out.push(field(t('Agent'), pick([{ value: '', label: t('All of them') }, { value: 'claude', label: 'Claude Code' }, { value: 'codex', label: 'Codex' }], a.tool || '', (v) => act({ tool: v })),
                a.what === 'agents' ? t('Read from the agents’ own session files on this computer.') : t('Claude Code: its five-hour window. Codex: the share used and resets it reports.')));
            }
            if (a.what === 'build') {
              const r = input(a.repo || '', () => {}, { placeholder: t('owner/repository or its GitHub link'), spellcheck: false });
              r.onchange = () => set((x) => { x.action = M.action({ ...x.action, repo: r.value }); });
              const br = input(a.branch || '', () => {}, { placeholder: t('Every branch'), spellcheck: false });
              br.onchange = () => act({ branch: br.value.trim() });
              out.push(field(t('Repository'), r, a.repo ? '' : t('GitHub Actions runs of a public repository; a private one needs a token.')), field(t('Branch'), br));
              out.push(gitHubField());
            }
            break;
          case 'nav': {
            const isPage = a.what === 'page';
            if (!isPage && a.what !== 'space') break;
            const options = (isPage ? space().pages : L.spaces).map((x) => ({ value: x.id, label: x.name }));
            if (!a.to) options.unshift({ value: '', label: isPage ? t('Choose a page') : t('Choose a space') });
            out.push(field(isPage ? t('Page') : t('Space'), pick(options, a.to, (to) => act({ to }))));
            break;
          }
          default:
        }
        return out;
      }
      // A GitHub token for private repositories: kept sealed on this computer, never shown back.
      let ghHas = null;
      function gitHubField() {
        const box = el('div', { class: 'deck-path-row' });
        const draw = () => {
          // A held gesture keeps its nodes: defer to the paint its end does.
          if (heldGesture()) { stale = true; return; }
          if (!api.deckGitHub) return box.replaceChildren();
          if (ghHas === null) { api.deckGitHub().then((r) => { ghHas = !!(r && r.hasToken); draw(); }).catch(() => {}); return undefined; }
          const tok = el('input', { type: 'password', attrs: { placeholder: ghHas ? t('Saved') : t('Optional'), autocomplete: 'off', spellcheck: 'false' } });
          const status = el('span', { attrs: { role: 'status' } });
          const saveBtn = UI.button(t('Save'), async () => {
            if (!tok.value.trim()) return;
            saveBtn.disabled = true;
            try {
              const result = await api.deckGitHub(tok.value);
              if (!result || result.refused) {
                status.textContent = t('Secure storage is unavailable');
                return;
              }
              ghHas = result.hasToken;
              draw();
              refresh();
            } catch {
              status.textContent = t('Couldn’t save');
            } finally {
              saveBtn.disabled = false;
            }
          }, 'small');
          const clear = UI.button(t('Remove'), async () => {
            try {
              const result = await api.deckGitHub(null);
              if (!result || result.refused) return;
              ghHas = result.hasToken;
              dev = null;
              draw();
              refresh();
            } catch {
              status.textContent = t('Couldn’t save');
            }
          }, 'small');
          return box.replaceChildren(tok, saveBtn, ...(ghHas ? [clear] : []), status);
        };
        draw();
        return field(t('Token'), box, t('A fine-grained token with read access to Actions. Stays on this computer.'));
      }
      // OBS Studio's connection (shared/obs.js): whether it answers, its port and password. The
      // password stays on this computer (sealed); the field never shows it back.
      let obsCfg = null;
      function obsSetup(o) {
        const status = el('span', { class: 'deck-field-hint', text: !o ? t('Checking OBS Studio…') : o.on ? t('Connected to OBS Studio') : t(o.why || 'OBS isn’t running') });
        const port = input(String((obsCfg && obsCfg.port) || 4455), () => {}, { inputmode: 'numeric', maxlength: 5, class: 'deck-obs-port' });
        const pass = el('input', { type: 'password', value: '', attrs: { maxlength: 200, placeholder: obsCfg && obsCfg.hasPass ? t('Saved: type to change') : t('Password'), autocomplete: 'off' } });
        const save = UI.button(t('Connect'), async () => {
          if (!api.deckSetObs) return;
          save.disabled = true;
          const r = await api.deckSetObs({ port: Number(port.value), pass: pass.value });
          pass.value = '';
          obsCfg = api.deckObs ? await api.deckObs() : obsCfg;
          dev = { ...(dev || {}), obs: r };
          save.disabled = false;
          draw();
        }, 'small');
        if (!obsCfg && api.deckObs) Promise.resolve(api.deckObs()).then((c) => { obsCfg = c; if (c) port.value = String(c.port); pass.placeholder = c && c.hasPass ? t('Saved: type to change') : t('Password'); }).catch(() => {});
        return el('div', { class: 'deck-field' }, [
          el('span', { class: 'deck-field-label', text: t('OBS Studio') }),
          el('div', { class: 'deck-path-row' }, [port, pass, save]),
          status,
          el('span', { class: 'deck-field-hint', text: t('In OBS: Tools › WebSocket Server Settings › Enable WebSocket server. Show Connect Info has the port and password.') }),
        ]);
      }

      function rangeInput(value, min, max, onSet, fmt) {
        const s = UI.slider({ min, max, step: 1, format: fmt }, (v) => onSet(v));
        s.set(value);
        return s.el;
      }

      // A shortcut: press it while recording (any keys, with or without modifiers), or type it.
      function recorder(tl, act) {
        const show = el('kbd', { class: 'deck-combo', text: comboText(tl.action.combo, mac) || t('None') });
        let rec = false;
        const btn = UI.button(t('Record'), () => {
          rec = !rec;
          btn.textContent = rec ? t('Press the keys…') : t('Record');
          btn.classList.toggle('primary', rec);
          if (rec) btn.focus();
        }, 'small');
        btn.onkeydown = (e) => {
          if (!rec) return;
          e.preventDefault();
          e.stopPropagation();
          if (MOD_OF[e.code]) return; // wait for the key itself
          const mods = [e.ctrlKey && 'Ctrl', e.altKey && 'Alt', e.shiftKey && 'Shift', e.metaKey && 'Meta'].filter(Boolean);
          rec = false;
          act({ combo: M.combo([...mods, e.code].join('+')) });
        };
        btn.onblur = () => { if (rec) { rec = false; btn.textContent = t('Record'); btn.classList.remove('primary'); } };
        const typed = input(tl.action.combo || '', () => {}, { placeholder: 'Mod+Shift+KeyS', class: 'deck-combo-input', spellcheck: false });
        typed.onchange = () => act({ combo: typed.value });
        return field(t('Shortcut'), el('div', { class: 'deck-path-row' }, [show, btn, typed]), t('Record it, or type it with key codes: Mod is ⌘ on a Mac and Ctrl elsewhere.'));
      }

      // Multi-action: its steps, each an action and a pause before it.
      function macroEditor(tl, set) {
        const steps = tl.action.steps || [];
        const list = el('ol', { class: 'deck-steps' }, steps.map((s, i) => {
          const name = t(C.name(s.action, platform)) || t('Nothing');
          const detail = s.action.k === 'keys' ? comboText(s.action.combo, mac) : s.action.k === 'text' ? `“${String(s.action.text).slice(0, 24)}”` : s.action.k === 'url' ? s.action.url : s.action.name || '';
          const wait = el('input', { type: 'number', min: 0, max: 10000, step: 50, value: s.wait, class: 'deck-wait', attrs: { 'aria-label': t('Pause before it, in milliseconds') } });
          wait.onchange = () => set((x) => { x.action.steps[i].wait = Number(wait.value) || 0; });
          const up = UI.button('↑', () => set((x) => { if (i > 0) x.action.steps.splice(i - 1, 0, x.action.steps.splice(i, 1)[0]); }), 'small');
          const rm = UI.button('✕', () => set((x) => { x.action.steps.splice(i, 1); }), 'small');
          up.disabled = i === 0;
          up.setAttribute('aria-label', t('Earlier'));
          rm.setAttribute('aria-label', t('Remove'));
          return el('li', {}, [el('span', { class: 'deck-step-name' }, [el('strong', { text: name }), detail ? el('span', { text: detail }) : null]),
            el('label', { class: 'deck-wait-label' }, [t('Wait'), wait, 'ms']), up, rm]);
        }));
        const add = UI.button(t('Add a step…'), () => picker(null, (a) => set((x) => { x.action.steps.push({ action: a, wait: 0 }); }), { forMacro: true }), 'small');
        add.setAttribute('data-focus-key', `step-add:${page().id}:${tl.id}`);
        add.disabled = steps.length >= 20;
        // Record steps: what's pressed while this button has the focus (in this window only, nothing
        // system-wide), each shortcut a step, typed letters one Type text step, the pauses kept.
        let rec = null; // {steps, text, last} while recording
        const recBtn = UI.button(t('Record steps'), () => (rec ? stop() : start()), 'small');
        const left = () => 20 - steps.length - (rec ? rec.steps.length + (rec.text ? 1 : 0) : 0);
        const gap = () => { const n = Date.now(), w = rec.last ? Math.min(10000, Math.round((n - rec.last) / 50) * 50) : 0; rec.last = n; return w; };
        const flush = () => { if (rec.text) { rec.steps.push({ action: { k: 'text', text: rec.text.s, enter: false }, wait: rec.text.wait }); rec.text = null; } };
        const show = () => { recBtn.textContent = rec ? t('Stop · {count} steps', { count: rec.steps.length + (rec.text ? 1 : 0) }) : t('Record steps'); };
        function start() {
          rec = { steps: [], text: null, last: 0 };
          recBtn.classList.add('primary');
          show();
          recBtn.focus();
        }
        function stop() {
          if (!rec) return;
          flush();
          const got = rec.steps;
          rec = null;
          recBtn.classList.remove('primary');
          show();
          if (got.length) set((x) => { x.action.steps.push(...got.slice(0, 20 - x.action.steps.length)); });
        }
        recBtn.onkeydown = (e) => {
          if (!rec) return;
          e.preventDefault();
          e.stopPropagation();
          if (MOD_OF[e.code] || e.repeat) return;
          const w = gap();
          const plain = !e.ctrlKey && !e.altKey && !e.metaKey;
          if (plain && e.key.length === 1) { // a letter, digit or symbol: part of the text being typed
            if (!rec.text) { if (left() <= 0) return stop(); rec.text = { s: '', wait: w }; }
            rec.text.s += e.key;
          } else if (plain && e.code === 'Enter' && rec.text) {
            if (rec.text.s) rec.steps.push({ action: { k: 'text', text: rec.text.s, enter: true }, wait: rec.text.wait });
            rec.text = null;
          } else {
            flush();
            if (left() <= 0) return stop();
            const mods = [e.ctrlKey && 'Ctrl', e.altKey && 'Alt', e.shiftKey && 'Shift', e.metaKey && 'Meta'].filter(Boolean);
            rec.steps.push({ action: { k: 'keys', combo: M.combo([...mods, e.code].join('+')) }, wait: w });
          }
          show();
          if (left() <= 0) stop();
        };
        recBtn.onblur = () => stop();
        recBtn.disabled = steps.length >= 20;
        return field(t('Steps'), el('div', {}, [steps.length ? list : el('p', { class: 'deck-field-hint', text: t('No steps yet.') }), el('div', { class: 'deck-path-row' }, [add, recBtn])]),
          t('Record steps: press the shortcuts and type the text here, with the pauses you want between them; click Stop when done. Only keys pressed in this window are recorded.'));
      }

      function appField(a, set) {
        const s = UI.select([{ value: a.id || '', label: a.name || t('Loading apps…') }], (id) => {
          const x = (apps || []).find((v) => v.id === id);
          if (x) set((tl) => { const was = C.entry(tl.action); if (!tl.label || (was && tl.label === t(C.text(was.name, platform)))) tl.label = x.name; tl.action = { k: 'app', id: x.id, name: x.name }; });
        });
        s.set(a.id || '');
        const fill = () => { s.options([{ value: '', label: t('Choose an app') }, ...apps.map((x) => ({ value: x.id, label: x.name }))]); s.set(a.id || ''); };
        if (apps) fill();
        else Promise.resolve(api.deckApps()).then((list) => { apps = Array.isArray(list) ? list : []; fill(); });
        return field(t('App'), s.el);
      }

      // ---- the action picker ----
      // A sheet over the page: a search field, the groups, each action with what it does; what this
      // computer can't do is shown with the reason, not offered.
      function picker(current, onPick, { forMacro = false } = {}) {
        const prev = document.activeElement;
        // The page can redraw while the sheet is open (the 3 s refresh, a device state), which
        // replaces the control it was opened from. At close time its exact equivalent is looked
        // up again: the same tile, the same cell, or the same control of the side panel, and only
        // on the page the sheet was opened on. A control that did not survive is not focused.
        const pageAt = page() && page().id;
        const from = prev && prev.getAttribute ? {
          tile: prev.getAttribute('data-tile'),
          cell: prev.getAttribute('data-cell'),
          key: prev.getAttribute('data-focus-key'),
        } : {};
        // What a person can still reach: drawn, not hidden or inert itself, not inside
        // something hidden or inert, not disabled, shown (a visibility:hidden control is not
        // focusable), and with a box. A found opener that fails this is not focused. Self and
        // ancestors are checked apart so each rule is its own.
        const shown = (n) => {
          if (n.style && (n.style.visibility === 'hidden' || n.style.display === 'none')) return false;
          if (typeof getComputedStyle !== 'function') return true;
          try { const cs = getComputedStyle(n); return !cs || (cs.visibility !== 'hidden' && cs.display !== 'none'); } catch (_) { return true; }
        };
        const reachable = (n) => !!n && n.isConnected !== false && !n.disabled && !n.hidden && !n.inert && shown(n)
          && !(n.parentElement && n.parentElement.closest && n.parentElement.closest('[hidden], [inert]'))
          && (!n.getClientRects || n.getClientRects().length > 0);
        // The opener's section is recorded while it is still attached. A browser clears a
        // removed node's parent, so on close closest() on a redrawn-away opener finds nothing
        // and the focus would fall to the page body; the live section is looked up by name.
        const sectionAt = prev && prev.closest ? (prev.closest('.deck-side') ? 'side' : prev.closest('.deck-stage') ? 'stage' : null) : null;
        // Give the keyboard back, in order: the opener's live equivalent, the first control of
        // its section, then the opener itself. A candidate is used only when the focus actually
        // moved to it: a hidden or disabled control refuses it, and the next one is tried.
        const backTo = () => {
          const p = page();
          if (!p || p.id !== pageAt) return null;
          let again = null;
          if (from.tile) again = [...stage.querySelectorAll('.deck-tile')].find((n) => n.getAttribute('data-tile') === from.tile);
          if (!again && from.cell) again = [...stage.querySelectorAll('.deck-cell')].find((n) => n.getAttribute('data-cell') === from.cell);
          if (!again && from.key) again = [...side.querySelectorAll('[data-focus-key]')].find((n) => n.getAttribute('data-focus-key') === from.key);
          const area = sectionAt === 'side' ? side : sectionAt === 'stage' ? stage : null;
          const list = [
            again,
            ...(area ? [...area.querySelectorAll('button, input, select, textarea, a[href], [tabindex]')].filter((n) => n.getAttribute('tabindex') !== '-1') : []),
            prev,
          ];
          for (const n of list) {
            if (!n || n === document.body || !reachable(n) || typeof n.focus !== 'function') continue;
            n.focus();
            if (document.activeElement === n) return n;
          }
          return null;
        };
        let group = '';
        let q = '';
        const shade = el('div', { class: 'deck-sheet-shade' });
        const search = el('input', { type: 'search', class: 'deck-sheet-search', attrs: { placeholder: t('Search actions'), 'aria-label': t('Search actions') } });
        const groups = el('nav', { class: 'deck-sheet-groups', attrs: { 'aria-label': t('Groups') } });
        const list = el('div', { class: 'deck-sheet-list', attrs: { role: 'listbox', 'aria-label': t('Actions') } });
        // While the sheet is open it is the only thing the keyboard and the accessibility tree
        // reach: every other child of body is inert, and Tab and Shift+Tab cycle its own controls.
        // Each one's own inert value is put back when it closes. A modal root is not something
        // behind the sheet: a newer modal can open above it, and it must keep its own focus.
        const behind = [...document.body.children].filter((n) => n !== shade && n.getAttribute('aria-modal') !== 'true');
        const wasInert = behind.map((n) => n.inert);
        const inertOn = (on) => behind.forEach((n, i) => { n.inert = on ? true : wasInert[i]; });
        inertOn(true);
        const close = () => {
          shade.remove();
          document.removeEventListener('keydown', key, true);
          inertOn(false);
          // A newer modal above the sheet owns the keyboard: while it is open the focus stays
          // where it is (inside it, or on the body) instead of being pulled back behind it.
          if (modalUp()) return;
          backTo();
        };
        const sheet = el('div', { class: 'deck-sheet', attrs: { role: 'dialog', 'aria-modal': 'true', 'aria-label': t('Choose an action') } }, [
          el('header', {}, [el('h2', { text: forMacro ? t('Add a step') : current ? t('Change action') : t('New tile') }), search, UI.button(t('Cancel'), close, 'small')]),
          el('div', { class: 'deck-sheet-body' }, [groups, list]),
        ]);
        shade.append(sheet);
        shade.onclick = (e) => { if (e.target === shade) close(); };
        const entries = C.ENTRIES.filter((x) => !(forMacro && (x.device || x.action.k === 'slider' || x.action.k === 'macro')));
        const curId = current ? (C.entry(current) || {}).id : '';
        function drawList() {
          const words = q.toLowerCase().split(/\s+/).filter(Boolean);
          const shown = entries.filter((x) => (!group || x.group === group || words.length)
            && words.every((w) => `${t(C.text(x.name, platform))} ${t(C.text(x.desc, platform))} ${t(C.GROUPS.find((g) => g.id === x.group).name)}`.toLowerCase().includes(w)));
          const out = [];
          for (const g of C.GROUPS) {
            const items = shown.filter((x) => x.group === g.id);
            if (!items.length) continue;
            out.push(el('h4', { text: t(g.name) }));
            for (const x of items) {
              const av = C.available(x, caps, platform);
              const ok = av.ok && (x.device || can.includes(x.action.k));
              const b = el('button', { class: `deck-sheet-item${x.id === curId ? ' current' : ''}`, disabled: !ok, attrs: { role: 'option', 'aria-selected': String(x.id === curId) } }, [
                el('span', { class: 'deck-action-icon' }, [Icons.svg(M.symbolOf(x.action) || 'none', 20)]),
                el('span', { class: 'deck-action-text' }, [el('strong', { text: t(C.text(x.name, platform)) }), el('span', { text: ok ? t(C.text(x.desc, platform)) : t(av.why || 'Not on this computer') })]),
                x.local ? el('span', { class: 'deck-badge', text: t('Stays on this computer') }) : null,
              ]);
              b.onclick = () => {
                close();
                onPick(M.action(JSON.parse(JSON.stringify(x.action))), x);
                // The pick redraws the page and replaces the control it was opened from. Only a
                // side control is found again by its stable key; a grid cell's tile is focused
                // by focusSel, a moment later.
                if (from.key && !modalUp()) backTo();
              };
              out.push(b);
            }
          }
          list.replaceChildren(...(out.length ? out : [el('p', { class: 'deck-empty', text: t('No action matches “{q}”.', { q }) })]));
        }
        function drawGroups() {
          groups.replaceChildren(...[{ id: '', name: 'All' }, ...C.GROUPS].filter((g) => !g.id || entries.some((x) => x.group === g.id)).map((g) => {
            const b = el('button', { class: `deck-sheet-group${group === g.id ? ' on' : ''}`, text: t(g.name), attrs: { 'data-group': g.id } });
            b.onclick = () => {
              group = g.id;
              q = '';
              search.value = '';
              drawGroups();
              drawList();
              list.scrollTop = 0;
              // The whole group row was just replaced: the chosen group itself keeps the
              // keyboard instead of dropping it on the page body.
              const again = groups.querySelector(`[data-group="${g.id}"]`);
              if (again) again.focus();
            };
            return b;
          }));
        }
        function key(e) {
          // A newer modal opened above the sheet owns the keyboard while it is up: its own
          // Escape and Tab run, and this sheet's wait until it closes. It is found whether or
          // not it holds the focus (the updater can be up with nothing focused), and a key it
          // already handled is left alone even when handling it hid the modal.
          if (e.defaultPrevented) return;
          const newer = [...document.body.querySelectorAll('[aria-modal="true"]')]
            .some((n) => n !== sheet && !n.hidden && n.getClientRects().length);
          if (newer) return;
          if (e.key === 'Escape') { e.preventDefault(); close(); return; }
          if (e.key === 'Tab') {
            // Tab and Shift+Tab wrap at the sheet's ends, so a stop behind the shade is never
            // reached. What a person can reach is read on each press: a disabled action is not
            // a stop, and neither is a hidden one.
            const items = [...sheet.querySelectorAll('button, input, select, textarea, a[href], [tabindex]')]
              .filter((n) => !n.disabled && n.getAttribute('tabindex') !== '-1' && n.getClientRects().length);
            e.preventDefault();
            if (!items.length) return;
            const at = items.indexOf(document.activeElement);
            const step = e.shiftKey ? -1 : 1;
            (at < 0 ? (e.shiftKey ? items[items.length - 1] : items[0]) : items[(at + step + items.length) % items.length]).focus();
            return;
          }
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            const items = [...list.querySelectorAll('.deck-sheet-item:not(:disabled)')];
            if (!items.length) return;
            e.preventDefault();
            const i = items.indexOf(document.activeElement);
            items[Math.max(0, Math.min(items.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)))].focus();
          }
        }
        search.oninput = () => { q = search.value; drawList(); };
        document.addEventListener('keydown', key, true);
        drawGroups();
        drawList();
        document.body.append(shade);
        search.focus();
        const cur = list.querySelector('.current');
        if (cur) cur.scrollIntoView({ block: 'center' });
      }

      // ---- the window space ----
      function drawWindowSpace(withSide) {
        const s = space();
        const plus = chip('+', false, () => change(() => { const id = M.newId('l'); space().layouts.push({ id, name: t('Layout {n}', { n: space().layouts.length + 1 }), zones: [{ x: 0, y: 0, w: 12, h: 12 }] }); layoutId = id; }), 'deck-chip-plus');
        plus.setAttribute('aria-label', t('Add a layout'));
        pagesBar.replaceChildren(...s.layouts.map((x) => chip(el('span', { class: 'deck-chip-in' }, [miniZones(x.zones), el('span', { text: x.name })]), x.id === layoutOf(s).id, () => { layoutId = x.id; draw(); })), plus);
        const lay = layoutOf(s);
        stage.replaceChildren(zoneCanvas(lay), el('p', { class: 'deck-tip', text: t('Drag across the display to draw a zone; click a zone to remove it. On the phone, drag an app onto a corner, a side or the middle of a display; pick a few apps and your layouts with as many zones show next to the ready-made ones.') }));
        if (!withSide) return;
        side.replaceChildren(
          panel(t('Layout'), [
            field(t('Name'), input(lay.name, (v) => change(() => { layoutOf(space()).name = v; }, { side: false }), { maxlength: 30 })),
            field(t('Start from'), el('div', { class: 'deck-presets' }, M.starterLayouts().map((pz) => {
              const b = el('button', { class: 'deck-preset', title: t(pz.name) }, [miniZones(pz.zones), el('span', { text: t(pz.name) })]);
              b.onclick = () => change(() => { layoutOf(space()).zones = JSON.parse(JSON.stringify(pz.zones)); });
              return b;
            }))),
            s.layouts.length > 1 ? el('div', { class: 'deck-actions' }, [
              UI.button(t('Delete layout'), () => change(() => { const sp = space(); sp.layouts = sp.layouts.filter((x) => x.id !== lay.id); }), 'small destructive'),
            ]) : null,
          ]),
          setsPanel(s),
          spacePanel(s),
        );
      }
      // The apps saved together on the phone (Save after arranging them): renamed or removed here.
      function setsPanel(s) {
        const sets = s.sets || [];
        return panel(t('Saved sets'), sets.length ? sets.map((x) => el('div', { class: 'deck-set' }, [
          miniZones(x.items.map((it) => it.zone)),
          input(x.name, (v) => change(() => { const y = (space().sets || []).find((q) => q.id === x.id); if (y) y.name = v; }, { side: false }), { maxlength: 60 }),
          UI.button(t('Remove'), () => change(() => { const sp = space(); sp.sets = (sp.sets || []).filter((q) => q.id !== x.id); }), 'small destructive'),
        ])) : [el('p', { class: 'deck-tip', text: t('On the phone, pick a few apps, tap how they should sit and Save: the set waits on the shelf at the display’s edge, and one tap arranges the apps again, opening the ones not running.') })]);
      }
      const layoutOf = (s) => s.layouts.find((x) => x.id === layoutId) || s.layouts[0];
      const place = (n, z) => Object.assign(n.style, { left: `${(z.x / 12) * 100}%`, top: `${(z.y / 12) * 100}%`, width: `${(z.w / 12) * 100}%`, height: `${(z.h / 12) * 100}%` });
      function miniZones(zones) {
        const m = el('span', { class: 'deck-mini', attrs: { 'aria-hidden': 'true' } });
        for (const z of zones) { const b = el('span'); place(b, z); m.append(b); }
        return m;
      }
      function zoneCanvas(lay) {
        const c = el('div', { class: 'deck-zones', attrs: { 'aria-label': t('Zones of {name}', { name: lay.name }) } });
        lay.zones.forEach((z, i) => {
          const b = el('button', { class: 'deck-zone', attrs: { 'aria-label': t('Remove zone {n}', { n: i + 1 }) } }, [el('span', { text: String(i + 1) })]);
          place(b, z);
          b.onclick = (e) => { e.stopPropagation(); if (lay.zones.length > 1) change(() => { layoutOf(space()).zones.splice(i, 1); }); };
          b.onpointerdown = (e) => e.stopPropagation();
          c.append(b);
        });
        const ghost = el('span', { class: 'deck-zone-ghost' });
        c.append(ghost);
        c.onpointerdown = (e) => {
          const r = c.getBoundingClientRect();
          const cell = (ev) => ({ x: Math.max(0, Math.min(11, Math.floor(((ev.clientX - r.left) / r.width) * 12))), y: Math.max(0, Math.min(11, Math.floor(((ev.clientY - r.top) / r.height) * 12))) });
          const a = cell(e);
          let z = { x: a.x, y: a.y, w: 1, h: 1 };
          const show = () => { ghost.style.display = 'block'; place(ghost, z); };
          show();
          const move = (ev) => { const b = cell(ev); z = { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x) + 1, h: Math.abs(a.y - b.y) + 1 }; show(); };
          const up = () => {
            window.removeEventListener('pointermove', move);
            window.removeEventListener('pointerup', up);
            ghost.style.display = 'none';
            if (z.w * z.h >= 2) change(() => { const l2 = layoutOf(space()); if (l2.zones.length < 12) l2.zones.push(z); });
          };
          window.addEventListener('pointermove', move);
          window.addEventListener('pointerup', up);
        };
        return el('div', { class: 'deck-display' }, [c]);
      }

      // ---- the look (#362): the editor's phone shows it as the device will ----
      function paintLook(frame, lk) {
        const k = lk || M.LOOK;
        frame.classList.toggle('look-glass', k.style === 'glass');
        frame.classList.toggle('look-outline', k.style === 'outline');
        frame.style.setProperty('--deck-gap', `${k.gap}px`);
        frame.style.setProperty('--deck-radius', `${Math.round(k.radius * 0.9)}px`);
        frame.style.setProperty('--deck-text', String(k.text));
        if (k.bg) frame.style.setProperty('--deck-bg', k.bg); else frame.style.removeProperty('--deck-bg');
        frame.style.setProperty('--deck-dim', String((k.dim == null ? 28 : k.dim) / 100));
        frame.style.setProperty('--deck-blur', `${k.blur || 0}px`);
        frame.classList.toggle('has-alpha', !!k.alpha);
        frame.style.setProperty('--deck-alpha', `${k.alpha || 100}%`);
        frame.classList.toggle('look-wall', wallPreview);
      }
      // The preview over a sample wallpaper, as the phone shows its own (remembered here only).
      let wallPreview = true;
      try { wallPreview = localStorage.getItem('deck.wallPreview') !== '0'; } catch (_) {}
      // A change while dragging a slider: the preview follows, the save comes on release.
      const preview = (patch) => { const f = stage.querySelector('.deck-phone'); if (f) paintLook(f, { ...L.look, ...patch }); };
      function drawLook() {
        const lk = L.look || M.LOOK;
        const same = (a) => ['style', 'text', 'gap', 'radius', 'bg', 'dim', 'alpha', 'blur'].every((k) => a[k] === lk[k]);
        const names = { classic: t('Classic'), glass: t('Glass'), minimal: t('Minimal'), big: t('Big text'), dashboard: t('Dashboard') };
        const presets = el('div', { class: 'deck-looks' }, Object.entries(M.LOOKS).map(([id, v]) => {
          const sw = el('span', { class: 'deck-look-sw' }, ['#0a84ff', '#30b94d', '#ff9f0a', '#bf5af2', '#2c2c2e', '#ff3b30'].map((c) => {
            const x = el('span');
            x.style.borderRadius = `${Math.round(v.radius / 4)}px`;
            x.style.background = v.style === 'outline' ? 'transparent' : v.style === 'glass' ? `color-mix(in srgb, ${c} 45%, transparent)` : c;
            if (v.style === 'outline') x.style.boxShadow = `inset 0 0 0 1.5px ${c}`;
            return x;
          }));
          sw.style.background = v.bg || '#0c0c0e';
          sw.style.gap = `${Math.max(1, Math.round(v.gap / 3))}px`;
          const b = el('button', { class: `deck-look${same(v) ? ' on' : ''}` }, [sw, el('span', { text: names[id] })]);
          b.onclick = () => change(() => { L.look = { ...v }; });
          return b;
        }));
        const style = UI.segmented(M.STYLES.map((v) => ({ value: v, label: { solid: t('Solid'), glass: t('Glass'), outline: t('Outline') }[v] })), (v) => change(() => { L.look.style = v; }));
        style.set(lk.style);
        const slider = (key, min, max, step, fmt) => {
          const sl = UI.slider({ min, max, step, format: fmt }, (v) => change(() => { L.look[key] = v; }));
          sl.set(lk[key]);
          const input = sl.el.querySelector('input');
          if (input) input.addEventListener('input', () => preview({ [key]: Number(input.value) }));
          return sl;
        };
        const text = slider('text', 0.8, 1.5, 0.05, (v) => `${Math.round(v * 100)}%`);
        const gap = slider('gap', 0, 24, 1, (v) => `${v}`);
        const radius = slider('radius', 0, 28, 1, (v) => `${v}`);
        const dim = slider('dim', 0, 90, 1, (v) => `${v}%`);
        const alpha = slider('alpha', 0, 100, 5, (v) => (v < 10 ? t('Automatic') : `${v}%`));
        const blur = slider('blur', 0, 30, 1, (v) => (v ? `${v}` : t('Off')));
        const wall = UI.switch((v) => { wallPreview = v; try { localStorage.setItem('deck.wallPreview', v ? '1' : '0'); } catch (_) {} preview({}); }, { label: t('Preview over a wallpaper') });
        wall.set(wallPreview);
        const bg = el('input', { type: 'color', value: lk.bg || '#0c0c0e', attrs: { 'aria-label': t('Background') } });
        bg.oninput = () => preview({ bg: bg.value });
        bg.onchange = () => change(() => { L.look.bg = bg.value; });
        const bgReset = UI.button(t('Default'), () => change(() => { L.look.bg = ''; }), 'small');
        bgReset.disabled = !lk.bg;
        return UI.card(t('Look'), [
          UI.row(t('Start from'), t('Then adjust it below. The phone shows changes at once.'), [presets]),
          UI.row(t('Tiles'), t('Solid colours, see-through glass, or outlines'), [style.el]),
          UI.row(t('Text size'), '', [text.el]),
          UI.row(t('Spacing'), t('Between tiles'), [gap.el]),
          UI.row(t('Corners'), '', [radius.el]),
          UI.row(t('Background'), t('Behind the tiles, unless the Deck shows your wallpaper'), [bg, bgReset]),
          UI.row(t('Tile opacity'), t('Automatic: see-through over the wallpaper, solid otherwise'), [alpha.el]),
          UI.row(t('Wallpaper dimming'), t('How much the phone’s wallpaper is darkened behind the tiles'), [dim.el]),
          UI.row(t('Wallpaper blur'), t('Android 12 and later'), [blur.el]),
          UI.row(t('Preview over a wallpaper'), t('Shows the preview above with a sample wallpaper'), [wall.el]),
        ]);
      }

      // Ready-made pages, and a page or the whole Deck as a file to share (#362).
      function drawShare() {
        const tpl = { media: t('Media'), dev: t('Development'), gaming: t('Gaming'), stream: t('Streaming') };
        const s = space();
        const tiles = s.kind === 'tiles';
        const templates = el('div', { class: 'deck-templates' }, M.TEMPLATES.map((id) => {
          const b = UI.button(tpl[id], () => change(() => {
            const sp = space().kind === 'tiles' ? space() : L.spaces.find((x) => x.kind === 'tiles');
            if (!sp || sp.pages.length >= 20) return;
            const p = M.template(id, L.orient, { mixer: caps.mixer !== false });
            p.name = tpl[id];
            sp.pages.push(p);
            spaceId = sp.id;
            pageId = p.id;
            selId = '';
          }), 'small');
          return b;
        }));
        const save = (obj, name) => {
          const blob = new Blob([JSON.stringify(obj, null, 2)], { type: 'application/json' });
          const a = el('a', { attrs: { href: URL.createObjectURL(blob), download: name } });
          document.body.append(a);
          a.click();
          setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
        };
        const fileName = (n) => `${String(n || 'Deck').replace(/[^\p{L}\p{N} _-]+/gu, '').trim() || 'Deck'}.twindesk-deck.json`;
        const note = el('span', { class: 'deck-share-note' });
        const pick = el('input', { type: 'file', attrs: { accept: '.json,application/json', hidden: '' } });
        pick.onchange = () => {
          const f = pick.files && pick.files[0];
          pick.value = '';
          if (!f) return;
          if (f.size > 2e6) { note.textContent = t('That file is too big for a Deck'); return; }
          f.text().then((txt) => {
            const obj = JSON.parse(txt);
            if (obj && obj.twindesk === 'deck' && !window.confirm(t('Replace the whole Deck with the one in this file?'))) return;
            const r = M.fromFile(obj, L, spaceId);
            change(() => { L = r.layout; if (r.spaceId) spaceId = r.spaceId; if (r.pageId) pageId = r.pageId; selId = ''; });
          }).catch((e) => { note.textContent = t(e && e.message && /Deck|page|space/.test(e.message) ? e.message : 'That isn’t a TwinDesk Deck file'); });
        };
        const exportPage = UI.button(t('Export this page'), () => { const o = M.pageFile(L, space().id, page().id); if (o) save(o, fileName(page().name)); }, 'small');
        exportPage.disabled = !tiles;
        return UI.card(t('Pages to share'), [
          UI.row(t('Add a ready-made page'), t('Laid out for the phone held sideways; edit it like any other page'), [templates]),
          UI.row(t('Share'), t('A page or the whole Deck as a file, for another computer or a friend. Files, folders and scripts of this computer aren’t included.'), [exportPage, UI.button(t('Export the Deck'), () => save(M.deckFile(L), fileName('Deck')), 'small')]),
          UI.row(t('Import'), t('A page joins this space; a whole Deck replaces this one'), [UI.button(t('Import…'), () => pick.click(), 'small'), note, pick]),
        ]);
      }

      // ---- gestures ----
      function drawGestures() {
        const pg = UI.switch((v) => change(() => { L.swipe.pages = v; }), { label: t('Swipe between pages') });
        const sp = UI.switch((v) => change(() => { L.swipe.spaces = v; }), { label: t('Three-finger swipe between spaces') });
        pg.set(L.swipe.pages);
        sp.set(L.swipe.spaces);
        const or = UI.segmented([{ value: 'landscape', label: t('Landscape') }, { value: 'portrait', label: t('Portrait') }], (v) => change(() => { L.orient = v; }));
        or.set(L.orient || 'landscape');
        gestures.replaceChildren(drawLook(), drawShare(), UI.card(t('On the phone'), [
          UI.row(t('Hold the phone'), t('The Deck opens full screen this way up'), [or.el]),
          UI.row(t('Swipe between pages'), t('Off: switch pages with the page bar, or a Go to page tile'), [pg.el]),
          UI.row(t('Three-finger swipe between spaces'), t('Off: switch spaces with the space bar, or a Go to space tile'), [sp.el]),
          UI.row(t('Start over'), t('Replaces every space, page and tile with the first layout'), [UI.button(t('Reset'), () => {
            if (window.confirm(t('Replace the whole Deck with the first layout?'))) change(() => { L = M.starter(); spaceId = ''; pageId = ''; selId = ''; });
          }, 'small destructive')]),
        ]));
      }

      // Refresh dashboard widgets only while the Deck editor is visible.
      setInterval(() => {
        if (L && !document.hidden && body.getClientRects().length &&
            M.widgets(L).some((w) => ['agents', 'quota', 'build', 'mixer'].includes(w.what))) refresh();
      }, 3000);
      let asking = false;
      // A short digest of the widget state, so an unchanged 3 s fetch draws nothing. It is a
      // digest, never the state: deckState can carry app, session, build and device names.
      // The Mac recounts a session's ago, a quota's left and a build's ago on every poll
      // (shared/deck-agents.js), so only what this page draws is digested: a session's age is
      // not drawn at all, and a quota/build time is drawn by dur(), its minute bucket. perf
      // (cpu, ram, temp) is left out too: it moves on every fetch and nothing on this page
      // draws it (the CPU, Memory and Temperature tiles show it on the phone), so counting
      // it would rebuild the page every 3 s while nothing visible changed.
      function shown(v) {
        const { perf, agents, builds, ...rest } = v || {};
        if (agents) rest.agents = {
          ...agents,
          sessions: (agents.sessions || []).map(({ ago, ...x }) => x),
          usage: (agents.usage || []).map((x) => ({ ...x, left: x.left == null ? x.left : dur(x.left) })),
        };
        if (builds) rest.builds = builds.map((x) => ({ ...x, ago: x.ago == null ? x.ago : dur(x.ago) }));
        return rest;
      }
      function stateDigest(v) {
        let s = '';
        try { s = JSON.stringify(shown(v)); } catch { return ''; }
        let a = 0x811c9dc5;
        let b = 5381;
        for (let i = 0; i < s.length; i++) {
          const c = s.charCodeAt(i);
          a = Math.imul(a ^ c, 0x01000193);
          b = Math.imul(b, 33) ^ c;
        }
        return `${s.length}:${(a >>> 0).toString(36)}:${(b >>> 0).toString(36)}`;
      }
      // Draw a fetch the page has not shown yet. Shared by the 3 s refresh and the draw a held
      // gesture deferred: a field being typed in is never replaced, and the tile, or the exact
      // size radio, that had the keyboard is focused again by its id on the new nodes (and
      // nothing else is followed).
      function paint() {
        const typing = body.contains(document.activeElement) && document.activeElement.matches('input, textarea, select');
        if (!L || typing) return false;
        const had = document.activeElement;
        const tileId = had && had.getAttribute ? had.getAttribute('data-tile') : null;
        const sizeKey = had && had.getAttribute ? had.getAttribute('data-size') : null;
        draw();
        if (tileId) {
          const again = [...stage.querySelectorAll('.deck-tile')].find((n) => n.getAttribute('data-tile') === tileId);
          if (again) again.focus({ preventScroll: true });
          return true;
        }
        if (!sizeKey) return true;
        // The exact size, only while it is still offered: a size that no longer fits gets no
        // focus, and the checked one is not chosen in its place.
        const radio = [...side.querySelectorAll('.deck-size')].find((n) => n.getAttribute('data-size') === sizeKey && !n.disabled);
        if (radio) radio.focus({ preventScroll: true });
        return true;
      }
      function refresh() {
        if (asking || !api.deckState) return;
        asking = true;
        const tl = sel();
        Promise.resolve(api.deckState(tl && tl.action.k === 'obs' ? true : tl && (tl.action.k === 'mix' || (tl.action.k === 'slider' && tl.action.what === 'app')) ? 'mix' : false)).then((s) => { dev = s || {}; }).catch(() => {}).finally(() => {
          asking = false;
          const key = stateDigest(dev);
          if (!L || (key && key === devKey)) return;
          // A drag or resize in progress keeps its nodes; the fetch is drawn when it ends.
          if (heldGesture()) { stale = true; return; }
          paint();
        });
      }

      return (s) => {
        const d = s.deck;
        if (!d) return;
        can = d.can || [];
        caps = d.caps || {};
        if (d.platform) platform = d.platform;
        where.textContent = d.surface && d.surface.length ? t('On {names}. Changes show there at once.', { names: d.surface.join(', ') }) : '';
        const incoming = JSON.stringify(d.layout);
        const norm = M.normalize(d.layout);
        if (!L) {
          L = norm;
          base = M.normalize(norm); // its own copy: an edit mutates L before it is normalized
          draw();
          refresh();
          return;
        }
        if (incoming !== JSON.stringify(L)) {
          // A push while a field is typed in, a gesture is held or a save waits is kept aside:
          // every control keeps working on the layout it was drawn for. Otherwise it is merged
          // now; the latest push is always the newest, so one kept aside is replaced by it.
          if (typing() || heldGesture() || saveTimer) theirs = norm;
          else { L = M.merge(base, L, norm, 'mine'); base = norm; draw(); }
        } else {
          // The push is what this page already shows (the echo of a save, or the phone's own
          // value): nothing waits to be merged any more, and it is the layout both sides have.
          // Without this a push kept aside stays, and the next save merges a stale one: a tile
          // deleted on the phone comes back, an undone rename returns.
          theirs = null;
          base = M.normalize(norm);
        }
        // A save due while the page was hidden: the push it never rendered is merged first.
        if (saveWanted && !offscreen()) {
          saveWanted = false;
          applyTheirs();
          api.deckSave(L);
          base = M.normalize(L);
        }
      };
    },
  });
})();
