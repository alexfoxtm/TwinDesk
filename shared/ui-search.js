// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Search (Mac, Windows, Linux): ⌘K (Ctrl+K), or the command bar. Finds the
// settings, shortcuts and features by what they do (shared/search-index.js) and the pages by
// name; Enter or a click opens that page. ↑ ↓ move, Esc closes.
'use strict';

(function () {
  const S = window.TDSearch;
  const t = (s, v) => I18n.t(s, v);
  if (!S) return;
  const mac = /^Mac/.test(navigator.platform);

  // The pages in the sidebar now (their names as shown), and the entries for this app.
  function entries() {
    const ids = new Set(UI.tabs.map((d) => d.id).concat(UI.tabs.map((d) => UI.baseOf(d))));
    const app = mac ? 'mac' : 'windows';
    const names = {};
    const suggested = new Set();
    const web = new Set(UI.tabs.filter((d) => d.web).map((d) => UI.baseOf(d))); // a web device's own pages
    for (const b of document.querySelectorAll('#nav .nav-item[data-base]')) {
      const l = b.querySelector('.label');
      const { base } = b.dataset;
      if (!l || web.has(base)) continue;
      if (!names[base]) names[base] = l.textContent;
      if (!b.closest('[hidden]')) suggested.add(base);
    }
    for (const d of UI.tabs) {
      if (d.searchableWhenHidden && !names[d.id]) names[d.id] = d.title;
    }
    const pages = Object.entries(names).map(([id, name]) => ({ t: name, k: id, id, isPage: true, suggested: suggested.has(id) }));
    const feats = S.forApp(app).filter((e) => ids.has(e.id)).map((e) => ({ ...e, pageTitle: names[e.id] || '' }));
    return pages.concat(feats, settings(names));
  }

  // Every setting on the pages in this window: each row's name (as shown, in this language), its
  // hint as the words to find it by. Read from the pages only when search opens, nothing kept.
  // Rows that are data (a file, a device: data-literal) or hidden under a switch that's off aren't.
  function settings(names) {
    const out = [];
    const seen = new Set();
    for (const [id, pageTitle] of Object.entries(names)) {
      const page = UI.pageEl ? UI.pageEl(id) : document.getElementById('page-' + id); // a page not built yet is built now (UI.lazyView)
      if (!page) continue;
      for (const row of page.querySelectorAll('.row')) {
        if (row.dataset.literal !== undefined) continue;
        let hidden = false;
        for (let n = row; n && n !== page; n = n.parentElement) if (n.hidden) { hidden = true; break; }
        if (hidden) continue;
        const l = row.querySelector(':scope > .text > .label');
        const label = l && l.textContent.trim();
        if (!label || label.length > 80 || seen.has(id + '\n' + label)) continue;
        seen.add(id + '\n' + label);
        const h = row.querySelector(':scope > .text > .hint');
        out.push({ t: label, k: h && !h.hidden ? h.textContent : '', id, row, pageTitle, isSetting: true });
      }
    }
    return out;
  }

  const blocked = () => document.getElementById('pages').hidden ||
    [...document.querySelectorAll('[aria-modal="true"]:not(.search-pop), .pair-pop')].some((dialog) => dialog.getClientRects().length);

  let open = null;
  function show() {
    if (blocked()) return;
    if (open) { open.input.focus(); open.input.select(); return; }
    // Mac builds the other pages while idle. Search reads every row, so it finishes them first.
    // Windows, Linux and Multi-device never set this, so the call stays a no-op there.
    if (UI.ensureAllBuilt) UI.ensureAllBuilt();
    const { el } = UI;
    const all = entries();
    const trigger = document.activeElement;
    const input = el('input', { class: 'search-input', attrs: { type: 'search', placeholder: t('Search settings and features'), 'aria-label': t('Search'), role: 'combobox', 'aria-autocomplete': 'list', 'aria-controls': 'td-search-results', 'aria-expanded': 'false', spellcheck: 'false', autocomplete: 'off' } });
    const list = el('ul', { id: 'td-search-results', class: 'search-list', attrs: { role: 'listbox', 'aria-label': t('Search') } });
    const empty = el('p', { class: 'hint search-empty', attrs: { role: 'status' } });
    let found = [];
    let at = 0;
    // Result rows are kept and rewritten. A keystroke used to build a fresh list, so a search
    // that stays on the same twelve rows still created hundreds of elements.
    const pool = [];
    let expandedNow = '';
    let emptyMsg = '';
    let activeId = '';
    const pick = (e) => {
      close();
      if (blocked()) return;
      UI.go(e.id);
      // A setting: scrolled to and lit up for a moment.
      if (e.row) setTimeout(() => {
        // In a page's settings (the gear, shared/ui-feed.js or shared/ui-share-lists.js): opened first,
        // else there's nothing to see.
        const settings = e.row.closest && e.row.closest('.feed-settings, .gear-settings');
        if (settings && settings.hidden && settings.open) settings.open();
        e.row.scrollIntoView({ block: 'center', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
        e.row.classList.add('search-hit');
        setTimeout(() => e.row.classList.remove('search-hit'), 1600);
      }, 60);
    };
    const own = (e) => e.isPage || e.isSetting; // already as shown, not a key to translate
    // The row marked last. A move rewrites only the row it leaves and the one it enters, not
    // every result: the list is read once per move, not once per result.
    let marked = -1;
    const mark = () => {
      const rows = list.children;
      if (marked !== at) {
        const before = rows[marked];
        if (before) { before.classList.remove('on'); before.setAttribute('aria-selected', 'false'); }
      }
      const active = rows[at];
      if (active) {
        if (marked !== at) { active.classList.add('on'); active.setAttribute('aria-selected', 'true'); }
        if (activeId !== active.id) { activeId = active.id; input.setAttribute('aria-activedescendant', active.id); }
        if (marked !== at) active.scrollIntoView({ block: 'nearest' });
      } else if (activeId) { activeId = ''; input.removeAttribute('aria-activedescendant'); }
      marked = active ? at : -1;
    };
    const draw = () => {
      const q = input.value.trim();
      found = q ? S.match(q, all, (e) => (own(e) ? e.t : t(e.t))).slice(0, 12) : all.filter((e) => e.suggested).slice(0, 6);
      at = 0;
      const before = list.children[marked];
      if (before) { before.classList.remove('on'); before.setAttribute('aria-selected', 'false'); }
      const rows = [];
      for (let i = 0; i < found.length; i++) {
        const e = found[i];
        let li = pool[i];
        if (!li) {
          // Every option starts unselected, so a row that is never entered still reads as one
          // to a screen reader; mark() then turns only the active row true.
          li = el('li', { id: `td-search-result-${i}`, class: 'search-item', attrs: { role: 'option', 'aria-selected': 'false' } }, [
            el('span', { class: 'search-title', attrs: { 'data-literal': '' } }),
            el('span', { class: 'search-where', attrs: { 'data-literal': '' } }),
          ]);
          pool[i] = li;
        }
        const title = own(e) ? e.t : t(e.t);
        const where = e.isPage ? t('Page') : e.pageTitle;
        const titleEl = li.children[0];
        const whereEl = li.children[1];
        if (titleEl.textContent !== title) titleEl.textContent = title;
        if (whereEl.textContent !== where) whereEl.textContent = where;
        li.onmousemove = () => { if (at !== i) { at = i; mark(); } };
        li.onclick = () => pick(e);
        rows.push(li);
      }
      // Spare rows stay in the pool. Dropping them when a keystroke matches less would build
      // the same twelve options again on the next keystroke that matches more.
      list.replaceChildren(...rows);
      const expanded = found.length ? 'true' : 'false';
      if (expandedNow !== expanded) { expandedNow = expanded; input.setAttribute('aria-expanded', expanded); }
      const hideEmpty = !!found.length;
      if (empty.hidden !== hideEmpty) empty.hidden = hideEmpty;
      const msg = q ? t('Nothing found') : t('Try “share pc audio to phone”, “dark mode” or “send a file”');
      if (emptyMsg !== msg) { emptyMsg = msg; empty.textContent = msg; }
      marked = -1; // the selection starts again on the first row
      mark();
    };
    input.addEventListener('input', draw);
    input.addEventListener('keydown', (e) => {
      if (e.isComposing) return;
      if (e.key === 'ArrowDown') { e.preventDefault(); if (found.length) { at = (at + 1) % found.length; mark(); } }
      else if (e.key === 'ArrowUp') { e.preventDefault(); if (found.length) { at = (at - 1 + found.length) % found.length; mark(); } }
      else if (e.key === 'Enter') { e.preventDefault(); if (found[at]) pick(found[at]); }
      else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
      else if (e.key === 'Tab') e.preventDefault(); // the results are operated from the input
    });
    const pop = el('div', { class: 'search-pop', attrs: { role: 'dialog', 'aria-modal': 'true', 'aria-label': t('Search') } }, [
      list, empty,
      el('div', { class: 'search-bar' }, [UI.icon('search'), input]),
    ]);
    const overlay = el('div', { class: 'arrange-overlay search-overlay' }, [pop]);
    overlay.addEventListener('mousedown', (e) => { if (e.target === overlay) close(); });
    document.body.append(overlay);
    open = { overlay, input, trigger };
    input.focus();
    draw();
  }
  function close() {
    if (!open) return;
    const { overlay, trigger } = open;
    open = null;
    overlay.remove();
    // The control that opened search can be replaced or hidden while it is open (a state render).
    // A closest() check misses a control, or an ancestor, hidden only by CSS (display: none with
    // no hidden attribute), and focus() on it silently does nothing, dropping a keyboard user on
    // the page body. So try focus() and keep it only when it actually took, else use the Search
    // button, which the shell keeps.
    const focusable = (n) => n && n.isConnected && !n.disabled && !(n.closest && n.closest('[hidden], [inert]'));
    const took = (n) => {
      if (!focusable(n)) return false;
      n.focus({ preventScroll: true });
      return document.activeElement === n;
    };
    if (!took(trigger)) took(document.querySelector('.au-command'));
  }
  UI.search = show;

  // ⌘K / Ctrl+K anywhere in the window.
  window.addEventListener('keydown', (e) => {
    if (!e.repeat && (e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && (e.key === 'k' || e.key === 'K')) {
      if (e.target?.closest?.('[data-recording]')) return;
      e.preventDefault();
      if (open) close(); else show();
    }
  }, true);

})();
