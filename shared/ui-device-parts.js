// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The pieces every device's Overview is made of (Mac, PC and Linux). Each kind of device has its
// own Overview page that puts them together:
//   shared/ui-device-pc.js       another computer
//   shared/ui-device-android.js  an Android phone
//   shared/ui-device-ios.js      an iPhone or iPad
// (TwinDesk Web devices: shared/ui-web.js.)
// The pieces: the page's setup, the hero (picture, name, link, battery, the actions, the facts),
// what plays there, ReZume's offer, and below: the notifications on the left, on the right the
// clipboard's recent items, the most used apps (a phone that says them) and a drop zone that sends
// files. A column with nothing in it gives the other the whole width; with nothing on, none of it
// shows. What the other side doesn't report (an older TwinDesk) is left out, not shown as off.
'use strict';

(function () {
  // Write only what changed: a state push repeats most of this page.
  const setText = (n, v) => { v = String(v == null ? '' : v); if (n.textContent !== v) n.textContent = v; };
  const setHidden = (n, v) => { v = !!v; if (n.hidden !== v) n.hidden = v; };
  const setDisabled = (n, v) => { v = !!v; if (n.disabled !== v) n.disabled = v; };
  // The inline value can be a large data URL. Avoid reparsing it on unrelated state pushes.
  const setWall = (pic, wall) => {
    if (pic.style.getPropertyValue('--phone-wall') === wall) return;
    if (wall) pic.style.setProperty('--phone-wall', wall);
    else pic.style.removeProperty('--phone-wall');
  };
  const t = (text, vars) => window.I18n ? window.I18n.t(text, vars)
    : text.replace(/\{(\w+)\}/g, (m, k) => vars && Object.prototype.hasOwnProperty.call(vars, k) ? String(vars[k]) : m);
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const glyph = (d) => {
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('viewBox', '0 0 20 20');
    svg.setAttribute('aria-hidden', 'true');
    const p = document.createElementNS(SVG_NS, 'path');
    p.setAttribute('d', d);
    svg.append(p);
    return svg;
  };
  const otpOf = (text) => (window.Otp ? window.Otp.otpOf(text) : '');
  // The PC and Linux say the session in s.link, the Mac in s.client.
  const linked = (s) => !!(s && ((s.link && s.link.state === 'connected') || s.client || (s.phone && s.phone.connected)));
  const viaOf = (s) => (UI.via ? UI.via(s) : s.client && s.client.transport === 'ble' ? t('Bluetooth') : t('Wi-Fi'));
  // Each action button with its icon (20×20 strokes, the colour of its text).
  const ICO = {
    send: 'M3 5h5l1.5 2H17v9H3z M10 14.5v-5 M7.8 11.5 10 9.3l2.2 2.2',
    show: 'M6.5 2.5h7a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1h-7a1 1 0 0 1-1-1v-13a1 1 0 0 1 1-1z M9 15h2',
    ring: 'M5.5 13.5V9a4.5 4.5 0 0 1 9 0v4.5l1.5 1.5h-12z M8.5 16.5a1.5 1.5 0 0 0 3 0',
    lock: 'M5 9h10v8H5z M7 9V6.5a3 3 0 0 1 6 0V9 M10 12v2',
    sleep: 'M15.5 12.5A6.5 6.5 0 0 1 7.5 4.5a6.5 6.5 0 1 0 8 8z',
    wifi: 'M2.5 7.5a11 11 0 0 1 15 0 M5 10.3a7.3 7.3 0 0 1 10 0 M7.6 13a3.5 3.5 0 0 1 4.8 0 M10 15.8v.1',
    hotspot: 'M10 10.5v.1 M7.3 13a3.8 3.8 0 0 1 0-5.2 M12.7 7.8a3.8 3.8 0 0 1 0 5.2 M4.8 15.4a7.3 7.3 0 0 1 0-10.2 M15.2 5.2a7.3 7.3 0 0 1 0 10.2',
    disconnect: 'M8.5 11.5l-1 1a3 3 0 0 1-4.2-4.2l2.2-2.2 M11.5 8.5l1-1a3 3 0 0 1 4.2 4.2l-2.2 2.2 M3 3l14 14',
    send: 'M3 5h5l1.5 2H17v9H3z M10 14.5v-5 M7.8 11.5 10 9.3l2.2 2.2',
  };
  // A button's words, its icon kept.
  const label = (b, text) => { const n = [...b.childNodes].find((x) => x.nodeType === 3); if (n) n.nodeValue = text; else b.append(text); };
  // Grids that cache a phone projection register here: a covered window drops their rows.
  const hiddenHooks = [];
  // The sidebar page tiles last drawn: a push with the same pages keeps the same tile objects.
  let pageTilesKey = '';
  let pageTilesLast = [];

  const P = {
    t, glyph, linked, viaOf,

    // The page's own setup: { h1, desc, row, doIt }. Device data is shown as it is (data-literal).
    setup(body, page) {
      page.classList.add('device-page');
      const h1 = page.querySelector('h1 span');
      const desc = page.querySelector('.page-head p');
      for (const node of [body, h1, desc]) node.setAttribute('data-literal', '');
      const row = (lbl, hint, controls = []) => UI.row(lbl, hint, controls, { literal: true });
      const doIt = (c) => (UI.api.deviceDo ? UI.api.deviceDo(c) : Promise.resolve());
      return { h1, desc, row, doIt };
    },

    // An action button with its icon: key one of ICO's.
    button(text, key, onclick) {
      const b = UI.button(text, onclick);
      b.prepend(glyph(ICO[key]));
      b.classList.add('ico');
      return b;
    },

    // Ring / Stop ringing, with its note under the buttons: { btn, note, update(ctl) }.
    ring(doIt) {
      let ringing = false;
      const note = UI.el('div', { class: 'hint dv-ring-note', text: '' });
      const paint = () => {
        label(btn, ringing ? t('Stop ringing') : t('Ring'));
        btn.classList.toggle('danger', ringing);
        setText(note, ringing ? t('Rings at full volume, even on silent, until you stop it here or there.') : '');
        setHidden(note, !ringing);
      };
      const btn = P.button(t('Ring'), 'ring', () => { ringing = !ringing; doIt({ do: ringing ? 'ring' : 'ringStop' }); paint(); });
      return {
        btn, note,
        update(ctl) {
          setHidden(btn, !(ctl && ctl.can && ctl.can.ring));
          if (ctl && typeof ctl.ringing === 'boolean' && ctl.ringing !== ringing) ringing = ctl.ringing;
          paint();
        },
      };
    },

    // Use Wi-Fi Direct / Back to Bluetooth: { btn, update(s) }; shown on Bluetooth or while on it.
    wifi() {
      let on = false;
      const btn = P.button(t('Use Wi-Fi Direct'), 'wifi', () => UI.api.netWifi(!on));
      return {
        btn,
        update(s) {
          const n = s.net || {};
          on = (n.why || []).includes('user') || !!n.linked;
          label(btn, on ? t('Back to Bluetooth') : t('Use Wi-Fi Direct'));
          const ble = n.transport === 'ble' || !!(s.client && s.client.transport === 'ble'); // the Mac says it on s.client
          setHidden(btn, !(on || ble));
          return { on, ble, n };
        },
      };
    },

    // The hero card: the picture, name, link line, battery, the actions given, and the facts.
    // Returns { el, pic, name, sub, facts, battery(level, charging), setFacts([[label, value]…]) }.
    hero(actions, note) {
      const { el } = UI;
      const pic = el('div', { class: 'device phone big' });
      const name = el('div', { class: 'hero-name' });
      const sub = el('div', { class: 'hero-status' });
      const batt = el('div', { class: 'dv-batt' }, [el('div', { class: 'dv-batt-fill' })]);
      const battText = el('span', { class: 'dv-batt-text' });
      const battRow = el('div', { class: 'dv-batt-row' }, [batt, battText]);
      const facts = el('dl', { class: 'dv-facts' });
      let factsKey = '';
      const card = el('div', { class: 'card dv-hero' }, [
        pic,
        el('div', { class: 'dv-hero-main' }, [name, sub, battRow, el('div', { class: 'dv-actions' }, actions), note || null]),
        facts,
      ]);
      return {
        el: card, pic, name, sub,
        battery(level, charging) {
          setHidden(battRow, level == null);
          if (level == null) return;
          batt.firstChild.style.width = Math.max(2, Math.min(100, level)) + '%';
          batt.classList.toggle('low', level <= 20);
          setText(battText, t('{level}%{charging}', { level, charging: charging ? ', ' + t('Charging') : '' }));
        },
        // [[label, value]…]: the ones with a value; dd: an element in place of a value.
        setFacts(list) {
          const key = JSON.stringify(list.filter(([, v]) => v).map(([k, v]) => [k, v instanceof Node ? v.textContent : String(v)]));
          if (key !== factsKey) {
            factsKey = key;
            const out = [];
            for (const [k, v] of list) {
              if (!v) continue;
              out.push(el('dt', { text: k }), v instanceof Node ? v : el('dd', { text: v }));
            }
            facts.replaceChildren(...out);
          }
          const hide = !facts.childElementCount;
          if (facts.hidden !== hide) facts.hidden = hide;
        },
      };
    },

    // A phone's picture: its wallpaper, else its colours.
    phonePic(pic, info, iosPreview) {
      const frame = iosPreview === undefined ? '' : iosPreview?.data ? ' ios-frame has-preview' : ' ios-frame';
      if (pic.className !== 'device big phone' + frame) pic.className = 'device big phone';
      if (iosPreview !== undefined) return P.iosPic(pic, info, iosPreview);
      if (UI.phoneWall) setWall(pic, UI.phoneWall);
      else if (info.colors && info.colors.length) setWall(pic, `linear-gradient(160deg, ${info.colors.join(', ')}${info.colors.length === 1 ? `, ${info.colors[0]}` : ''})`);
      else setWall(pic, '');
    },

    iosPreview(phone, id) {
      const meta = phone.iosPreviews?.find((p) => p.id === id);
      if (!meta) return null;
      const image = UI.phoneAssets?.iosPreviews?.find((p) => p.id === id && p.revision === meta.revision);
      return { ...meta, data: image?.data };
    },

    iosPic(pic, info, preview, longSide = 140) {
      const display = preview?.display || info.display;
      const w = display?.w, h = display?.h;
      const reliable = Number.isInteger(w) && Number.isInteger(h) && w >= 2 && h >= 2
        && w < 16384 && h < 16384 && w <= 8 * h && h <= 8 * w;
      const platform = info.platform || preview?.platform;
      const iphone = platform !== 'ipados' && (platform === 'ios' || /^iPhone/i.test(info.model || ''));
      const ratio = reliable ? w / h : iphone ? 9 / 19.5 : 3 / 4;
      pic.classList.toggle('ios-frame', true);
      const iosW = Math.round(longSide * Math.min(1, ratio)) + 'px';
      if (pic.style.getPropertyValue('--ios-width') !== iosW) pic.style.setProperty('--ios-width', iosW);
      const iosH = Math.round(longSide * Math.min(1, 1 / ratio)) + 'px';
      if (pic.style.getPropertyValue('--ios-height') !== iosH) pic.style.setProperty('--ios-height', iosH);
      const jpeg = preview?.data;
      setWall(pic, jpeg ? `url("${jpeg}")` : '');
      pic.classList.toggle('has-preview', !!jpeg);
    },

    // Which TwinDesk it runs (dev.state's app: shared/appinfo.js), red when older than this one.
    version(ctl) {
      const ac = ctl && ctl.appCheck;
      if (!ac) return null;
      const dd = UI.el('dd', { text: ac.version || t('Older') });
      dd.classList.toggle('dv-old', ac.older);
      dd.title = ac.older ? t('Older than this one. Update it there: some features need the same version on both') : '';
      return dd;
    },

    // What plays there (shared/ui-nowplaying.js): { el, update(s, ov) }.
    // The tiles' icons (20×20 strokes, white on each tile's colour).
    GLYPH: {
      show: 'M6.5 2.5h7a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1h-7a1 1 0 0 1-1-1v-13a1 1 0 0 1 1-1z M9 15h2',
      screen: 'M3 4h14v9H3z M7 17h6 M10 13v4',
      ring: 'M5.5 13.5V9a4.5 4.5 0 0 1 9 0v4.5l1.5 1.5h-12z M8.5 16.5a1.5 1.5 0 0 0 3 0',
      lock: 'M5 9h10v8H5z M7 9V6.5a3 3 0 0 1 6 0V9 M10 12v2',
      sleep: 'M15.5 12.5A6.5 6.5 0 0 1 7.5 4.5a6.5 6.5 0 1 0 8 8z',
      send: ICO.send,
      play: 'M6.5 4.5v11l9-5.5z',
      pause: 'M7 4.5v11 M13 4.5v11',
      next: 'M15.5 4.5v11 M4 4.5l8 5.5-8 5.5z',
      bluetooth: 'M6 6.5l8 7-4 3.5V3l4 3.5-8 7',
      dnd: 'M10 2.5a7.5 7.5 0 1 0 0 15 7.5 7.5 0 0 0 0-15z M6.5 10h7',
      wifi: 'M2.5 7.5a11 11 0 0 1 15 0 M5 10.3a7.3 7.3 0 0 1 10 0 M7.6 13a3.5 3.5 0 0 1 4.8 0 M10 15.8v.1',
    },

    // A page as a tile, with its sidebar icon and colour (left out where there's no such page);
    // has: shown for this device now.
    // Every page in the sidebar for the device in session (Overview aside), as tiles: shortcuts to any of them.
    // TwinDesk Web's own pages (def.web) are a browser's, not this device's; one page per family
    // (variantOf), in the sidebar's order, each with the sidebar's icon.
    pageTiles(s) {
      const order = [...document.querySelectorAll('#nav .nav-item[data-base]')].map((b) => b.dataset.base);
      const rank = (d) => { const i = order.indexOf(UI.baseOf(d)); return i < 0 ? 999 : i; };
      const seen = new Set();
      const list = UI.tabs.filter((d) => UI.baseOf(d) !== 'overview' && !d.navHidden && !d.web && !(d.hidden && d.hidden(s)))
        .sort((a, b) => rank(a) - rank(b) || (a.order ?? 50) - (b.order ?? 50))
        .filter((d) => !seen.has(UI.baseOf(d)) && seen.add(UI.baseOf(d)));
      // The same pages: keep the tiles (and their icons), so a state push makes no new ones and
      // the tiles' own key sees no change. A page's icon is made only when this changes.
      const key = JSON.stringify(list.map((d) => [d.id, d.title, !(d.hidden && d.hidden(s))]));
      if (key !== pageTilesKey) { pageTilesKey = key; pageTilesLast = list.map((d) => P.pageTile(d.id, s)); }
      return pageTilesLast;
    },
    pageTile(id, s) {
      const def = UI.tabs.find((d) => d.id === id);
      return def ? { id: 'p.' + id, label: t(def.title), icon: UI.icon(def.icon || def.id), color: def.color, has: !(def.hidden && def.hidden(s)), run: () => UI.go(id) } : null;
    },

    // ---- tiles, the way Control Center has them (the phones' Overview has the same: Tiles.kt,
    // Tiles.swift) ----
    // One or two rows that scroll sideways; each tile small (one cell), wide (two across) or, with
    // two rows, large (two by two). Customize: add and remove them, size them, drag them (or ← →)
    // into place, one row or two. Kept in this window's storage under key, a view preference
    // of this computer's.
    //   key       where the layout is kept
    //   standard  {rows, items: [{id, s}]}: the layout until it's customized (and after Reset)
    // → {grid, editor, toggle(), editing(), render(defs)}; defs: [{id, label, icon: path | el,
    // color: a CSS gradient, has, on, state, title (its tooltip), run}], drawn again only when something in them changed.
    tiles({ key, standard, onDraw = () => {} }) {
      const { el } = UI;
      const store = 'twindesk.tiles.' + key;
      const load = () => {
        try {
          const o = JSON.parse(localStorage.getItem(store) || 'null');
          if (o && Array.isArray(o.items)) {
            const seen = new Set();
            return {
              rows: Math.max(1, Math.min(8, Number.isInteger(o.rows) ? o.rows : 1)), // as many rows as wanted, up to eight
              items: o.items.filter((x) => x && typeof x.id === 'string' && !seen.has(x.id) && seen.add(x.id))
                .map((x) => ({ id: x.id, s: ['s', 'w', 'b'].includes(x.s) ? x.s : 's' })),
            };
          }
        } catch (_) { /* none kept, or storage closed */ }
        return JSON.parse(JSON.stringify(standard));
      };
      let layout = load();
      const save = () => { try { localStorage.setItem(store, JSON.stringify(layout)); } catch (_) { /* kept for this session */ } };
      let editing = false;
      let sel = null;
      let defs = [];
      let drawn = '';
      let focusTile = null; // the tile to focus after the next redraw
      let focusEditor = false; // no tile left: focus the editor's rows control instead
      // The page's direction (mac/i18n.js and web/app.js set documentElement.dir). In Hebrew the
      // first tile is the rightmost, so a right arrow means earlier and the earlier control points right.
      const rtl = () => !!(document.documentElement && document.documentElement.dir === 'rtl');

      const grid = el('div', { class: 'dv-tiles' });
      const editor = el('div', { class: 'dv-tiles-edit' });
      setHidden(editor, true);
      const rowsSeg = UI.select([1, 2, 3, 4, 5, 6, 7, 8].map((n) => ({ value: String(n), label: String(n) })), (v) => { layout.rows = Number(v) || 1; save(); draw(); });
      const sizeSeg = UI.segmented([{ value: 's', label: t('Small') }, { value: 'w', label: t('Wide') }, { value: 'b', label: t('Large') }], (v) => {
        const it = layout.items.find((x) => x.id === sel);
        if (it) { it.s = v; save(); draw(); }
      });
      const selName = el('b', { class: 'dv-tiles-sel' });
      // A tile the page no longer offers (or, outside Customize, one that is unavailable) is kept in
      // the layout but not drawn: the keys step over it, and it keeps its saved place.
      const isShown = (x) => {
        const d = defs.find((y) => y.id === x.id);
        return !!d && (editing || d.has !== false);
      };
      const moveBy = (d) => {
        const shown = layout.items.filter(isShown);
        const i = shown.findIndex((x) => x.id === sel);
        if (i < 0) return;
        const j = i + d;
        if (j < 0 || j >= shown.length) { draw(); return; } // at an end: keep the selection shown
        // Swap the two drawn tiles' places, so a tile that is not drawn keeps its own.
        const a = layout.items.findIndex((x) => x.id === shown[i].id);
        const b = layout.items.findIndex((x) => x.id === shown[j].id);
        [layout.items[a], layout.items[b]] = [layout.items[b], layout.items[a]];
        save(); draw();
      };
      // Removed by the pointer's − or the keyboard's Delete; the next drawn tile (or the editor)
      // gets the focus after the redraw, since the focused tile is about to be replaced.
      const removeAt = (id) => {
        const i = layout.items.findIndex((x) => x.id === id);
        if (i < 0) return;
        layout.items.splice(i, 1);
        if (sel === id) sel = null;
        // The next tile still drawn, else the one before it, else the editor's rows control.
        const next = layout.items.slice(i).find(isShown)
          || layout.items.slice(0, i).reverse().find(isShown);
        focusTile = next ? next.id : null;
        focusEditor = !next;
        save(); draw();
      };
      const earlier = UI.button('←', () => moveBy(-1), 'small');
      const later = UI.button('→', () => moveBy(1), 'small');
      earlier.title = t('Earlier'); later.title = t('Later');
      const selRow = el('div', { class: 'dv-tiles-row' }, [selName, earlier, later, el('span', { class: 'dv-tiles-gap' }), el('span', { class: 'hint', text: t('Size') }), sizeSeg.el]);
      const selHint = el('div', { class: 'hint', text: t('Click a tile to size it, drag it into place, or − to remove it.') });
      const addList = el('div', { class: 'dv-tiles-add' });
      const addHead = el('div', { class: 'hint', text: t('Add') });
      const reset = UI.button(t('Reset'), () => { try { localStorage.removeItem(store); } catch (_) { /* */ } layout = JSON.parse(JSON.stringify(standard)); sel = null; draw(); }, 'small');
      editor.append(
        el('div', { class: 'dv-tiles-row' }, [el('span', { text: t('Rows') }), rowsSeg.el, el('span', { class: 'dv-tiles-gap' }), reset]),
        selRow, selHint, addHead, addList,
      );

      // Column by column, each tile in the first place it fits, in order; a large one with one row is wide.
      const pack = (items, rows) => {
        const taken = new Set();
        return items.map((it) => {
          const w = it.s === 's' ? 1 : 2;
          const h = it.s === 'b' && rows >= 2 ? 2 : 1;
          for (let col = 0; ; col++) {
            for (let r = 0; r + h <= rows; r++) {
              let free = true;
              for (let dx = 0; dx < w && free; dx++) for (let dy = 0; dy < h; dy++) if (taken.has(`${col + dx},${r + dy}`)) { free = false; break; }
              if (!free) continue;
              for (let dx = 0; dx < w; dx++) for (let dy = 0; dy < h; dy++) taken.add(`${col + dx},${r + dy}`);
              return { it, col, row: r, w, h };
            }
          }
        });
      };

      const badge = (d) => {
        const b = el('span', { class: 'dv-tile-ico' });
        b.style.background = d.color || 'linear-gradient(#8e8e93, #636366)';
        b.append(typeof d.icon === 'string' ? glyph(d.icon) : d.icon ? d.icon.cloneNode(true) : glyph(''));
        return b;
      };

      let dragId = null;
      let lastCols = 1;
      function draw() {
        try { drawTiles(); } finally { onDraw(); }
      }
      function drawTiles() {
        const byId = new Map(defs.map((d) => [d.id, d]));
        // The redraw replaces every tile, so remember the focused one (or where a removal said to
        // go) and give it back afterwards: the next key is for the same tile, at its new place.
        const active = document.activeElement;
        const focused = editing && active && active.dataset && active.dataset.tile
          && (!grid.contains || grid.contains(active)) ? active.dataset.tile : null;
        const wantTile = focusTile || (focusEditor ? null : focused);
        const wantEditor = focusEditor;
        focusTile = null;
        focusEditor = false;
        const shown = layout.items.filter((x) => byId.has(x.id) && (editing || byId.get(x.id).has !== false));
        const placed = pack(shown, layout.rows);
        const cols = placed.reduce((m, p) => Math.max(m, p.col + p.w), 0);
        grid.classList.toggle('editing', editing);
        grid.style.setProperty('--rows', String(layout.rows));
        grid.style.setProperty('--cols', String(Math.max(cols, 1)));
        lastCols = Math.max(cols, 1);
        grid.replaceChildren(...(placed.length ? placed.map(({ it, col, row, w, h }) => {
          const d = byId.get(it.id);
          const size = w === 1 ? 'small' : h === 1 ? 'wide' : 'large';
          const b = el('button', { class: `dv-tile ${size}${d.on ? ' on' : ''}${sel === d.id ? ' sel' : ''}${d.has === false ? ' missing' : ''}`, attrs: { 'aria-pressed': d.on ? 'true' : 'false', 'aria-label': d.label } },
            [badge(d), el('span', { class: 'dv-tile-text' }, [el('span', { class: 'dv-tile-label', text: d.label }), d.state ? el('span', { class: 'dv-tile-state', text: d.state }) : null])]);
          b.style.gridColumn = `${col + 1} / span ${w}`;
          b.style.gridRow = `${row + 1} / span ${h}`;
          b.dataset.tile = d.id;
          b.title = d.title || (d.state && size === 'small' ? d.state : '');
          b.onclick = () => {
            if (editing) { sel = sel === d.id ? null : d.id; draw(); } else if (d.has !== false) d.run();
          };
          if (editing) {
            // While customizing, the tile itself takes ← → to move and Delete (Backspace on a Mac
            // keyboard) to remove. Keys aimed at a control inside it are that control's.
            b.onkeydown = (e) => {
              if (!editing || e.target !== b || e.isComposing || e.defaultPrevented) return;
              if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
              if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
                e.preventDefault();
                sel = d.id;
                // Follow the arrow as drawn: right is later in LTR, earlier in RTL.
                moveBy((e.key === 'ArrowRight' ? 1 : -1) * (rtl() ? -1 : 1));
              } else if (e.key === 'Delete' || e.key === 'Backspace') {
                e.preventDefault();
                // Holding the key repeats the keydown, and the redraw has just moved the focus to
                // another tile: acting on a repeat would remove that one too. One press, one tile.
                if (e.repeat) return;
                removeAt(d.id);
              }
            };
            const x = el('span', { class: 'dv-tile-x', attrs: { role: 'button', 'aria-label': t('Remove {name}', { name: d.label }) }, text: '−' });
            // on press: the wiggle could move it out from under the pointer before the click
            x.onpointerdown = (e) => { e.preventDefault(); e.stopPropagation(); removeAt(d.id); };
            x.onclick = (e) => e.stopPropagation();
            x.draggable = false;
            b.append(x);
            // Dragged onto another: in its place.
            b.draggable = true;
            b.ondragstart = (e) => { dragId = d.id; e.dataTransfer.effectAllowed = 'move'; b.classList.add('dragging'); };
            b.ondragend = () => { dragId = null; b.classList.remove('dragging'); };
            b.ondragover = (e) => { if (dragId && dragId !== d.id) { e.preventDefault(); b.classList.add('drop'); } };
            b.ondragleave = () => b.classList.remove('drop');
            b.ondrop = (e) => {
              e.preventDefault();
              const from = layout.items.findIndex((y) => y.id === dragId);
              const to = layout.items.findIndex((y) => y.id === d.id);
              if (from < 0 || to < 0) return;
              layout.items.splice(to, 0, layout.items.splice(from, 1)[0]);
              save(); draw();
            };
          }
          return b;
        }) : [el('div', { class: 'hint dv-tiles-empty', text: editing ? t('Add tiles below.') : t('Nothing here. Customize to add some.') })]));

        // Give the focus back after the tiles were replaced (see the top of drawTiles).
        if (editing && (wantTile || wantEditor)) {
          const keep = wantTile && [...grid.querySelectorAll('.dv-tile')].find((x) => x.dataset.tile === wantTile);
          if (keep) keep.focus();
          else if (wantEditor) rowsSeg.el.focus();
        }

        // the editor
        setHidden(editor, !editing);
        if (!editing) return;
        rowsSeg.set(String(layout.rows));
        const it = layout.items.find((x) => x.id === sel);
        const d = it && byId.get(it.id);
        setHidden(selRow, !d);
        setHidden(selHint, !!d);
        if (d) {
          setText(selName, d.label);
          const near = layout.items.filter(isShown);
          const i = near.findIndex((x) => x.id === it.id);
          setDisabled(earlier, i <= 0);
          setDisabled(later, i >= near.length - 1);
          // Each control points where it takes the tile: right is earlier in RTL.
          setText(earlier, rtl() ? '→' : '←');
          setText(later, rtl() ? '←' : '→');
          // Large is two by two: with one row, small or wide.
          sizeSeg.el.querySelectorAll('button')[2].hidden = layout.rows === 1;
          sizeSeg.set(it.s === 'b' && layout.rows === 1 ? 'w' : it.s);
        }
        const rest = defs.filter((x) => x.has !== false && !layout.items.some((y) => y.id === x.id));
        setHidden(addHead, !rest.length);
        addList.replaceChildren(...rest.map((x) => {
          const c = el('button', { class: 'dv-tiles-chip' }, [badge(x), el('span', { text: x.label }), el('span', { class: 'dv-tiles-plus', text: '+' })]);
          c.onclick = () => { layout.items.push({ id: x.id, s: 's' }); sel = x.id; save(); draw(); };
          return c;
        }));
      }

      return {
        grid, editor,
        editing: () => editing,
        cols: () => lastCols, // the columns drawn, for the width they need
        toggle() { editing = !editing; sel = null; drawn = ''; draw(); return editing; },
        render(next) {
          defs = next;
          const k = JSON.stringify([next.map((d) => [d.id, d.label, d.has !== false, !!d.on, d.state || '', d.title || '']), editing]);
          if (k === drawn) return;
          drawn = k;
          draw();
        },
      };
    },

    // A card whose tiles are customized in place: Customize (Done while editing) in its header.
    // → {el, render(defs)}; more: what goes under the tiles (the Quick actions' volume row).
    // → {el, render(defs), need(): the width its tiles take at full size, editing(), onDraw}.
    tilesCard(title, { key, standard, more = [] }) {
      const out = { onDraw: () => {} };
      const tiles = P.tiles({ key, standard, onDraw: () => out.onDraw() });
      const btn = UI.button(t('Customize'), () => { btn.textContent = tiles.toggle() ? t('Done') : t('Customize'); }, 'small link');
      const card = UI.card(title, [tiles.grid, tiles.editor, ...more], { actions: [btn] });
      return Object.assign(out, {
        el: card,
        render: (defs) => tiles.render(defs),
        editing: () => tiles.editing(),
        // a row under them (volume) wraps, but wants ~400 across all the same
        need: () => Math.max(tiles.cols() * 100 + (tiles.cols() - 1) * 8 + 24, more.some((m) => !m.hidden) ? 400 : 0),
      });
    },

    // Two tile cards side by side when the page is wide enough for both at full size, else one
    // under the other (and while either is being customized: its editor gets the width).
    // → {el, update()}; update() after the cards are shown or hidden.
    tilePair(a, b) {
      const el = UI.el('div', { class: 'dv-pair' }, [a.el, b.el]);
      const update = () => {
        const both = !a.el.hidden && !b.el.hidden;
        const na = a.need(), nb = b.need();
        const two = both && el.clientWidth >= na + nb + 12 && !a.editing() && !b.editing();
        el.classList.toggle('two', two);
        // each as wide as its tiles want, the room left shared alike: a card of few tiles isn't stretched
        el.style.gridTemplateColumns = two ? `minmax(0, ${na}fr) minmax(0, ${nb}fr)` : '';
      };
      a.onDraw = update;
      b.onDraw = update;
      new ResizeObserver(update).observe(el);
      return { el, update };
    },

    media() {
      const media = UI.nowPlaying ? UI.nowPlaying() : null;
      const card = UI.el('div', { class: 'card dv-media' }, media ? [media.el] : []);
      return {
        el: card,
        update(s, ov) {
          if (media) media.update(s);
          setHidden(card, !media || media.el.hidden || (s.audio || {}).phoneMedia === false || ov.media === false);
        },
      };
    },

    // ReZume's offer from the device: { el, update(s, devName) } or null.
    rezume() {
      const rz = UI.rezumeCard ? UI.rezumeCard() : null;
      if (!rz) return null;
      const title = rz.el.querySelector('[data-peer]');
      return {
        el: rz.el,
        update(s, devName) {
          if (title) setText(title, t('Continue from {name}', { name: devName }));
          rz.update(s, true);
        },
      };
    },

    // Below the rest: notifications on the left; clipboard, most used apps (withApps) and send
    // files on the right. Returns { el, update(s, { phone, devName, top, ready }) }.
    lower(row, { withApps = false } = {}) {
      const { el, api } = UI;
      const notifList = el('div');
      const notifCard = UI.card(t('Latest notifications'), [notifList], { actions: [UI.button(t('See all'), () => UI.go('notifications'), 'small link')] });
      const clipList = el('div', { class: 'history' });
      const clipCard = UI.card(t('Clipboard'), [clipList], { actions: [UI.button(t('See all'), () => UI.go('clipboard'), 'small link')] });
      const appsGrid = el('div', { class: 'app-grid dv-apps' });
      const appsCard = withApps ? UI.card(t('Most used'), [appsGrid], { actions: [UI.button(t('All apps'), () => UI.go('papps'), 'small link')] }) : null;
      const dropHint = el('div', { class: 'hint' });
      const zone = el('div', { class: 'dropzone dv-drop' }, [el('div', {}, [el('div', { class: 'big', text: t('Drop files here') }), dropHint])]);
      const dropCard = UI.card(t('Send files'), [zone], { actions: [UI.button(t('Choose…'), () => api.chooseSendFiles(), 'small link')] });
      let canSend = false;
      zone.ondragover = (e) => { e.preventDefault(); if (canSend) zone.classList.add('over'); };
      zone.ondragleave = () => zone.classList.remove('over');
      zone.ondrop = (e) => {
        e.preventDefault();
        zone.classList.remove('over');
        // As an array: a FileList reaches the preload as a plain object, which can't be iterated.
        if (canSend) api.sendFiles(api.pathsOf([...e.dataTransfer.files]));
      };
      const cards = [notifCard, clipCard, ...(appsCard ? [appsCard] : []), dropCard];
      const left = el('div', { class: 'dv-col' }, [notifCard]);
      const right = el('div', { class: 'dv-col' }, cards.slice(1));
      const lower = el('div', { class: 'dv-two' }, [left, right]);
      // The cards that are on fill the two columns with no gaps: notifications first on the left, then each
      // card in whichever column is shorter (a tie: the left). One card, or a narrow window: one column.
      // Nodes move only when a card's column changes (moving one mid-drag would drop the drag).
      const narrow = window.matchMedia('(max-width: 900px)');
      const flow = () => {
        const shown = cards.filter((c) => !c.hidden);
        setHidden(lower, !shown.length);
        if (lower.hidden) return;
        setHidden(left, false); setHidden(right, false); // a card in a hidden column measures 0
        for (const c of cards) c.classList.remove('dv-fill'); // measured at their own height
        const one = shown.length < 2 || narrow.matches;
        let hl = 0;
        let hr = 0;
        const plan = shown.map((c) => {
          const col = one || hl <= hr ? left : right;
          if (col === left) hl += c.offsetHeight; else hr += c.offsetHeight; // the columns are the same width
          return [c, col];
        });
        for (const col of [left, right]) {
          const want = plan.filter(([, x]) => x === col).map(([c]) => c);
          const have = [...col.children].filter((c) => !c.hidden);
          if (want.length !== have.length || want.some((c, i) => c !== have[i])) col.append(...want);
        }
        setHidden(left, !plan.some(([, x]) => x === left));
        setHidden(right, !plan.some(([, x]) => x === right));
        lower.classList.toggle('one', left.hidden || right.hidden);
        // The last card of each column reaches down to the other's bottom: the two end level (#224).
        if (!lower.classList.contains('one')) {
          for (const col of [left, right]) { const last = plan.filter(([, x]) => x === col).pop(); if (last) last[0].classList.add('dv-fill'); }
        }
      };
      // A re-layout moves cards between columns, and inserting a node elsewhere detaches it
      // first, which a browser blurs. Keep the focused Copy/Open action across it: the last
      // rebuild's actions by "historyId:kind", restored after flow() only when the action is
      // still drawn (the same item, the same action, its card not hidden).
      let kept = new Map();
      const focusedKey = () => {
        const a = typeof document !== 'undefined' ? document.activeElement : null;
        return a && a.dataset && a.dataset.hist && a.dataset.act && clipList.contains(a)
          ? `${a.dataset.hist}:${a.dataset.act}` : '';
      };
      const layout = (key) => {
        flow();
        if (!key || clipCard.hidden || lower.hidden) return;
        const b = kept.get(key);
        if (b && clipList.contains(b) && !b.hidden) b.focus();
      };
      narrow.addEventListener('change', () => layout(focusedKey()));

      let notifKey = '';
      let clipKey = '';
      let clipBucket = -1;
      const clipHints = [];
      let appsKey = '';
      return {
        el: lower,
        update(s, { phone, devName, top = [], ready = false }) {
          const ov = (s.ui && s.ui.overview) || {}; // General › Overview: what's left out
          // Before anything rebuilds or moves: the focused action to restore after flow().
          const restore = focusedKey();

          // latest notifications: while Notifications is on (or a fresh phone OTP offer is active)
          const nf = s.notifs || {};
          const otpOffer = nf.otp && nf.otp.id && nf.otp.code ? nf.otp : null;
          const history = (nf.history || []).slice(0, 6);
          setHidden(notifCard, (!nf.receive && !otpOffer) || ov.notifs === false);
          const nk = JSON.stringify([otpOffer && [otpOffer.id, otpOffer.label], history.map((h) => [h.id, h.from, h.at, h.actions, h.copySession]), Object.keys(nf.historyIcons || {}).length, devName, phone]);
          if (nk !== notifKey) {
            notifKey = nk;
            const copyCode = (c) => (api.copyOtp ? api.copyOtp(c) : api.copyText(c));
            const rows = [];
            if (otpOffer && api.useOtp) {
              const useBtn = UI.button(t('Use code'), async () => {
                if (useBtn.disabled) return;
                setDisabled(useBtn, true);
                const res = await api.useOtp(otpOffer.id);
                if (res && res.ok && res.mode === 'filled') useBtn.textContent = t('Filled');
                else if (res && res.ok && res.mode === 'copied') { useBtn.textContent = t('Copied'); useBtn.disabled = false; }
              }, 'small primary');
              const copyBtn = UI.button(t('Copy {code}', { code: otpOffer.code }), () => {
                void copyCode(otpOffer.code);
                setText(copyBtn, t('Copied'));
              }, 'small');
              const r = row(otpOffer.label || t('Verification code'), t('Verification code'), [useBtn, copyBtn]);
              r.classList.add('dv-notif');
              rows.push(r);
            }
            for (const item of history) {
              const text = [item.subtitle, item.body].filter(Boolean).join(' · ');
              const code = otpOf([item.title, item.subtitle, item.body].join(' '));
              const copy = code ? UI.button(t('Copy {code}', { code }), () => { void copyCode(code); copy.textContent = t('Copied'); }, 'small') : null;
              // A phone's: its own buttons (Mark as read…), and × dismisses it there too (shared/notifacts.js).
              // Keyed by origin and ID: two devices' same-ID notifications each keep their own buttons.
              const key = { id: item.id, ...(item.from ? { from: item.from } : {}) };
              const acts = phone && api.notifReply ? (item.actions || []).map((a, i) => UI.button(a, () => api.notifReply({ ...key, act: i }), 'small')) : [];
              const x = phone && api.notifReply ? UI.button('×', () => api.notifReply({ ...key, dismiss: true }), 'small') : null;
              if (x) { x.title = t('Dismiss'); x.setAttribute('aria-label', t('Dismiss')); }
              const textCopies = api.copyNotif && item.copySession ? [false, true].map((includeTitle) => {
                const button = UI.button(t(includeTitle ? 'Copy title and text' : 'Copy text'), async () => {
                  if (await api.copyNotif({ ...key, copySession: item.copySession, includeTitle })) button.textContent = t('Copied');
                }, 'small');
                return button;
              }) : [];
              const r = row([item.appName || item.app, item.title].filter(Boolean).join(' · '), (text || t('Notification')) + ' · ' + UI.ago(item.at), [copy, ...textCopies, ...acts, x]);
              // Its buttons on a line of their own under the words, which keep the row's width.
              if (copy || textCopies.length || acts.length || x) r.classList.add('dv-notif');
              const icon = (nf.historyIcons || {})[item.app];
              if (icon) {
                r.querySelector('.text').prepend(el('img', { class: 'dv-nicon', src: icon, alt: '' }));
                r.classList.add('with-ico');
              }
              rows.push(r);
            }
            notifList.replaceChildren(...(rows.length ? rows : [row(t('Nothing yet'), t('New notifications from {name} show here', { name: devName }))]));
          }

          // the clipboard's recent items: while Clipboard is on
          const cb = s.clipboard || {};
          const recent = (cb.history || []).slice(0, 4);
          setHidden(clipCard, !cb.enabled || ov.clipboard === false);
          const ck = JSON.stringify([recent.map((h) => [h.historyId, h.at, h.dir, h.truncated, h.clipped, !!(h.image && h.image.copy)]), cb.historySize, devName]);
          const bucket = Math.floor(Date.now() / 15000);
          if (!clipCard.hidden && ck !== clipKey) {
            clipKey = ck;
            clipBucket = bucket;
            clipHints.length = 0;
            const hint = ({ dir, at }) => {
              const prefix = t(dir === 'out' ? 'To {name}' : 'From {name}', { name: devName }) + ', ';
              const hintEl = el('div', { class: 'hint', text: prefix + UI.ago(at) });
              clipHints.push({ hintEl, prefix, at });
              return hintEl;
            };
            kept = new Map();
            const action = (h, kind, label, run) => {
              const b = UI.button(label, run, 'small');
              b.dataset.hist = String(h.historyId);
              b.dataset.act = kind;
              kept.set(`${h.historyId}:${kind}`, b);
              return b;
            };
            clipList.replaceChildren(...(recent.length ? recent.map((h) => el('div', { class: 'hist-item' }, [
              el('span', { class: 'hist-dir ' + h.dir, title: t(h.dir === 'out' ? 'Sent to {name}' : 'From {name}', { name: devName }) }, [UI.icon(h.dir === 'out' ? 'up' : 'down')]),
              h.image && h.image.thumb ? el('img', { class: 'hist-thumb', src: h.image.thumb, alt: '' }) : null,
              el('div', { class: 'hist-text' }, [
                el('div', { class: 'hist-preview', text: h.image ? (h.image.shot ? t('Screenshot') : t('Picture')) + ', ' + h.image.w + ' × ' + h.image.h : String(h.text || '').replace(/\s+/g, ' ').trim() || t('(whitespace)') }),
                hint(h),
              ]),
              (() => { // Open / Email / Call for a link, an address, a number (shared/clipact.js)
                const a = !h.image && !h.truncated && !h.clipped && api.openClip && window.ClipAct && ClipAct.of(h.text);
                return a ? action(h, 'open', t({ link: 'Open', mail: 'Email', call: 'Call' }[a.kind]), () => api.openClip({ id: h.historyId })) : null;
              })(),
              (h.image ? h.image.copy : !h.truncated) ? action(h, 'copy', t('Copy'), () => api.copyHistory({ id: h.historyId })) : null,
            ])) : [row(cb.historySize === 0 ? t('Recent items are off') : t('Nothing yet'), cb.historySize === 0 ? t('Turn them on in Clipboard') : t('What’s copied on either side shows here'))]));
          } else if (!clipCard.hidden && clipBucket !== bucket) {
            clipBucket = bucket;
            for (const { hintEl, prefix, at } of clipHints) setText(hintEl, prefix + UI.ago(at));
          }

          // send files: while sending files is on (the Mac has no switch for it: always)
          const fl = s.files || {};
          canSend = fl.dropToMac !== false;
          setHidden(dropCard, !canSend || ov.files === false);
          setText(dropHint, t('They go to {name}’s Downloads', { name: devName }));

          // most used apps: the phone's own order (Usage access), else what was opened from here
          if (appsCard) {
            const apps = (UI.phoneAssets && UI.phoneAssets.apps) || [];
            const list = top.map((id) => apps.find((a) => a.id === id)).filter(Boolean).slice(0, 8);
            setHidden(appsCard, !list.length || ov.apps === false);
            const ak = JSON.stringify([list.map((a) => a.id), ready]);
            if (ak !== appsKey) {
              appsKey = ak;
              appsGrid.replaceChildren(...list.map((a) => {
                const b = el('button', { class: 'app-tile', title: t('Open {app}', { app: a.name }), disabled: !ready }, [UI.appIcon(a.icon), el('span', { text: a.name })]);
                b.onclick = () => api.phoneOpenApp({ id: a.id, name: a.name });
                return b;
              }));
            }
          }
          layout(restore);
        },
      };
    },
  };

  // Both Mac shells fetch the same assets out of band. Fence the result to this read, including
  // switching away from and back to a device before an earlier IPC resolves.
  // Only the Direct shell installs the visibility listener that fences a covered read and reads
  // again on return, so only its report suppresses reads. Mesh renders while covered and keeps
  // updating the active phone's assets; suppressing there would leave the previous phone's apps,
  // wallpaper and handlers under the new phone's header.
  let directHidden = null;
  P.setDirectVisibility = (hidden) => { directHidden = hidden === true; };
  P.syncPhoneAssets = (ph, changed, retry = false) => {
    // A covered Direct window paints nothing, and a read started there can settle with a profile
    // list the phone withdraws or locks before the window is shown: the stored revision would then
    // look current on return. Start none while covered and keep the pending refresh for the
    // first visible render, which reads again. invalidatePhoneAssets already fenced older reads.
    if (directHidden) return;
    const deviceId = ph.connected?.id || null;
    const key = JSON.stringify([deviceId, ph.assets, ph.iosPreviews]);
    const previous = UI.phoneAssetsLoad;
    // A covered window asks once more on return even when the stored key still matches: a
    // profile can be revoked or locked while nothing is painted.
    const refresh = UI.phoneAssetsRefresh === true;
    UI.phoneAssetsRefresh = false;
    if (!retry && !refresh && previous?.key === key) return;
    clearTimeout(previous?.timer);
    if (previous?.deviceId !== deviceId) {
      UI.phoneAssets = null;
      UI.phoneWall = '';
    }
    const remote = retry && (ph.appsStatus === 'timeout' || ph.appsStatus === 'error');
    const load = UI.phoneAssetsLoad = { key, deviceId, status: 'loading', retry,
      again: () => { if (UI.state?.phone) P.syncPhoneAssets(UI.state.phone, changed, true); } };
    function finish(assets) {
      if (UI.phoneAssetsLoad !== load || load.status !== 'loading') return;
      clearTimeout(load.timer);
      if (!assets || typeof assets !== 'object' || ('deviceId' in assets && assets.deviceId !== deviceId)) {
        load.status = 'error';
      } else {
        load.status = 'ready';
        UI.phoneAssets = assets;
        UI.phoneWall = assets.wallpaper ? `url("${assets.wallpaper}")` : '';
      }
      changed();
    }
    load.timer = setTimeout(() => finish(null), 8000);
    Promise.resolve().then(async () => {
      if (remote && !await UI.api.phoneRetryApps(deviceId)) return null;
      if (UI.phoneAssetsLoad !== load) return null;
      return UI.api.phoneAssets();
    }).then(finish, () => finish(null));
    if (retry) changed();
  };

  P.phoneAppsNotice = () => {
    const label = UI.el('span', { attrs: { role: 'status' } });
    const retry = UI.api.phoneRetryApps ? UI.button(t('Retry'), () => UI.phoneAssetsLoad?.again(), 'small') : null;
    if (retry) retry.hidden = true;
    const notice = UI.el('div', { class: 'note info', hidden: true }, retry ? [label, retry] : [label]);
    return {
      el: notice,
      update(ph, apps, ready, setup = '', extra = 0) {
        const load = UI.phoneAssetsLoad;
        let text = setup;
        let failed = false;
        if (UI.api.phoneRetryApps && ph.connected?.os === 'android') {
          if (load?.status === 'error') {
            text = t('Couldn’t read the phone’s apps on this Mac.');
            failed = true;
          } else if (load?.retry && load.status === 'loading') {
            text = t('Loading the phone’s apps…');
          } else if (ph.appsStatus === 'timeout' || ph.appsStatus === 'error') {
            text = t(ph.appsStatus === 'timeout' ? 'The phone took too long to send its app list.' : 'Couldn’t request the phone’s apps.');
            failed = true;
          } else if (!apps.length && !extra) {
            if (ph.appsStatus === 'loading' || load?.status === 'loading') text = t('Loading the phone’s apps…');
            else if (ph.appsStatus === 'ready') text = t('No launchable apps found on the phone.');
          }
        } else if (ready && !apps.length && !extra) text = t('Loading the phone’s apps…');
        if (label.textContent !== text) label.textContent = text;
        if (notice.hidden !== !text) notice.hidden = !text;
        if (retry && retry.hidden !== !failed) retry.hidden = !failed;
      },
    };
  };

  // A covered window paints nothing, yet a read started before it was covered can settle with a
  // profile list the phone has since withdrawn or locked, and the stored revision then looks
  // current. Fence that read, drop only the profile projection (personal apps and the wallpaper
  // stay), and make the next visible render read again.
  P.onPageHidden = (fn) => { hiddenHooks.push(fn); };
  P.invalidatePhoneAssets = () => {
    const load = UI.phoneAssetsLoad;
    const inFlight = !!(load && load.status === 'loading');
    const hadCatalog = !!(UI.phoneAssets && typeof UI.phoneAssets === 'object' && UI.phoneAssets.profileCatalog);
    if (inFlight) {
      clearTimeout(load.timer);
      load.status = 'stale';
      // Keep the device id so the next read does not clear personal apps and the wallpaper.
      UI.phoneAssetsLoad = { key: load.key, deviceId: load.deviceId, status: 'stale' };
    }
    if (inFlight || hadCatalog) UI.phoneAssetsRefresh = true;
    if (hadCatalog) {
      const assets = { ...UI.phoneAssets };
      delete assets.profileCatalog;
      UI.phoneAssets = assets;
      for (const fn of hiddenHooks) { try { fn(); } catch (_) {} }
    }
  };

  UI.deviceParts = P;
})();
