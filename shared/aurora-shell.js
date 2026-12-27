// DuoDesk — Aurora shell. Based on TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Adapted from DuoDesk (Copyright (C) 2026 0xCodez), 50125ca0. See THIRD_PARTY_NOTICES.
// The Mac window's shell: one toolbar row (page title, connection status, search), a source-list
// sidebar with unique group headings, and a sidebar width the person can drag and keep (#236).
'use strict';

(() => {
  const { el, icon } = UI;
  const t = (key) => I18n.t(key);
  const $ = (id) => document.getElementById(id);
  const sidebar = $('sidebar');
  const nav = $('nav');
  const content = $('content');
  const pages = $('pages');
  const devices = [$('phones'), $('pcs'), $('webdevs')].filter(Boolean);
  const mac = !!content.querySelector('.drag-strip');
  const Groups = window.SidebarGroups; // shared/sidebar-groups.js: the group headings, unique
  const root = document.documentElement;
  root.classList.add('au-shell');

  // --- Sidebar width: drag the divider, arrow keys on it, double-click back to 220. Kept per
  // person in this window's storage, like the rest of its layout preferences. ---
  const WIDTH = { min: 200, max: 320, def: 220 };
  const widthOf = (n) => Math.min(WIDTH.max, Math.max(WIDTH.min, Math.round(n) || WIDTH.def));
  let sideWidth = WIDTH.def;
  try { sideWidth = widthOf(Number(localStorage.getItem('td.side.width'))); } catch (_) { /* the default */ }
  const grip = el('div', {
    class: 'au-grip',
    attrs: {
      role: 'separator', 'aria-orientation': 'vertical', 'aria-label': t('Resize sidebar'),
      'aria-valuemin': String(WIDTH.min), 'aria-valuemax': String(WIDTH.max), tabindex: '0',
    },
  });
  sidebar.append(grip);
  const setWidth = (w) => {
    sideWidth = widthOf(w);
    root.style.setProperty('--au-side-w', `${sideWidth}px`);
    grip.setAttribute('aria-valuenow', String(sideWidth));
  };
  const keepWidth = () => { try { localStorage.setItem('td.side.width', String(sideWidth)); } catch (_) { /* this session */ } };
  setWidth(sideWidth);
  grip.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    const startX = e.clientX;
    const startW = sideWidth;
    grip.setPointerCapture(e.pointerId);
    const move = (ev) => setWidth(startW + ev.clientX - startX);
    const up = () => {
      grip.removeEventListener('pointermove', move);
      grip.removeEventListener('pointerup', up);
      keepWidth();
    };
    grip.addEventListener('pointermove', move);
    grip.addEventListener('pointerup', up);
    e.preventDefault();
  });
  grip.addEventListener('dblclick', () => { setWidth(WIDTH.def); keepWidth(); });
  grip.addEventListener('keydown', (e) => {
    const step = e.shiftKey ? 32 : 8;
    if (e.key === 'ArrowLeft') setWidth(sideWidth - step);
    else if (e.key === 'ArrowRight') setWidth(sideWidth + step);
    else if (e.key === 'Home') setWidth(WIDTH.min);
    else if (e.key === 'End') setWidth(WIDTH.max);
    else return;
    e.preventDefault();
    keepWidth();
  });

  // Keep the real sidebar nodes and handlers, including Arrange and the Multi-device fold.
  let sideScroll = $('side-scroll');
  if (!sideScroll) {
    sideScroll = el('div', { id: 'side-scroll' });
    nav.before(sideScroll);
    sideScroll.append(...devices, nav);
  }

  // The device tiles' section heading (#236 1.10), shown only while a tile is listed. No id: the
  // page's own Devices section owns #au-devices-title.
  const sideHeading = el('span', {
    class: 'au-group-label au-devices-heading', text: t('Devices'), attrs: { role: 'heading', 'aria-level': '2' },
  });
  sideHeading.hidden = true;
  sideScroll.insertBefore(sideHeading, devices[0] || null);

  const setText = (node, value) => { if (node.textContent !== value) node.textContent = value; };
  const visible = (node) => node.isConnected && !node.closest('[hidden], [inert]');
  const actionable = (tile) => visible(tile) && !tile.disabled && tile.getAttribute('aria-disabled') !== 'true';

  // This Mac as a normal row in the Devices section, not a card at the bottom of the sidebar (#236
  // 1.13): the name is shown once, under "This Mac", and only when it says something new.
  const thisName = el('small');
  const thisMac = el('div', { class: 'au-dev au-this', attrs: { 'data-literal': '' } }, [
    icon('display'), el('span', {}, [el('strong', { text: t('This Mac') }), thisName]),
  ]);
  const renderLocal = (state) => {
    const name = state?.device?.name || state?.macName || '';
    setText(thisName, name && name !== t('This Mac') && name !== t('This computer') ? name : '');
  };
  UI.api.onState(renderLocal);

  // The live status node itself, so pairing, identity changes and route labels stay authoritative.
  const peer = $('peer-text')?.parentElement || null;
  const title = el('span', { class: 'au-title', attrs: { 'data-literal': '' } });
  // Search belongs in the toolbar, not floating over the page (#236 1.12). ⌘F opens it; ⌘K stays
  // as the alias shared/ui-search.js already handles.
  const command = el('button', {
    class: 'au-command',
    attrs: { type: 'button', 'aria-haspopup': 'dialog', 'aria-keyshortcuts': mac ? 'Meta+F' : 'Control+F', title: t('Search settings and features') },
  }, [icon('search'), el('span', { class: 'au-command-text', text: t('Search settings and features') }), el('kbd', { text: mac ? '⌘F' : 'Ctrl F' })]);
  command.onclick = () => UI.search();
  const topbar = el('div', { class: 'au-topbar' }, [title, ...(peer ? [peer] : []), command]);
  content.prepend(topbar);
  window.addEventListener('keydown', (e) => {
    if ((!e.metaKey && !e.ctrlKey) || e.altKey || e.shiftKey || e.repeat) return;
    if (e.key.toLowerCase() !== 'f') return;
    if (e.target?.closest?.('[data-recording]')) return;
    e.preventDefault();
    UI.search();
  });

  const grid = el('div', { class: 'au-devs' });
  const home = el('section', { class: 'au-home', attrs: { 'aria-labelledby': 'au-devices-title' } }, [
    el('h2', { id: 'au-devices-title', text: t('Devices') }), grid,
  ]);
  const add = el('button', { class: 'au-dev au-add', attrs: { type: 'button' } }, [
    icon('link'), icon('plus', 'au-plus'), el('span', { text: t('Pair a device') }),
  ]);
  add.onclick = () => UI.go('connection');

  // Mirror the already-rendered tiles by node identity. A replaced or disabled tile cannot act,
  // even if its replacement uses the same display name. Only the existing handler selects or connects.
  const cards = new Map();
  function cardFor(tile, enabled) {
    const kind = tile.matches('.pc-tile, .computer') ? 'display' : tile.matches('.web-tile') ? 'globe' : 'phone';
    const name = el('strong');
    const status = el('span', { class: 'au-status' });
    const sub = el('small');
    const node = el(enabled ? 'button' : 'div', {
      class: 'au-dev',
      attrs: { 'data-literal': '', ...(enabled ? { type: 'button' } : {}) },
    }, [icon(kind), el('span', {}, [name, status, sub]), el('span', { class: 'au-dot', attrs: { 'aria-hidden': 'true' } })]);
    if (enabled) node.onclick = () => {
      if (visible(home) && actionable(tile)) tile.click();
    };
    return { node, name, status, sub, enabled };
  }

  // One heading per group, drawn from the group's own name, never twice (shared/sidebar-groups.js).
  function labelGroups() {
    if (UI.navCustom()) return;
    const gaps = [...nav.querySelectorAll(':scope > .gap:not(.rule)')];
    const groups = gaps.map((gap) => {
      const bases = [];
      for (let li = gap.nextElementSibling; li && !li.matches('.gap, .sep'); li = li.nextElementSibling) {
        if (li.hidden) continue;
        const base = li.querySelector('.nav-item')?.dataset.base;
        if (base) bases.push(base);
      }
      return bases;
    });
    const labels = Groups ? Groups.labelsFor(groups) : [];
    gaps.forEach((gap, i) => {
      const name = labels[i] ? t(labels[i]) : '';
      if ((gap.dataset.auLabel || '') !== name) gap.dataset.auLabel = name;
      let label = gap.querySelector('.au-group-label');
      if (!name) {
        if (label) label.remove();
        return;
      }
      if (!label) {
        label = el('span', { class: 'au-group-label', attrs: { role: 'heading', 'aria-level': '2' } });
        gap.append(label);
      }
      if (label.textContent !== name) label.textContent = name;
    });
  }

  // A cut label keeps its full text as a tooltip, so a narrow sidebar never hides what a row is.
  function labelNav() {
    for (const button of nav.querySelectorAll('.nav-item')) {
      const label = button.querySelector('.label');
      if (label && button.title !== label.textContent) button.title = label.textContent;
    }
  }

  // Home/End and type-select join the ↑/↓ the window already handles (mac/ui-start.js).
  nav.setAttribute('aria-orientation', 'vertical');
  nav.addEventListener('keydown', (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const items = [...nav.querySelectorAll('.nav-item')].filter(visible);
    const at = items.indexOf(document.activeElement);
    if (at < 0) return;
    let next = null;
    if (e.key === 'Home') next = items[0];
    else if (e.key === 'End') next = items[items.length - 1];
    else if (e.key.length === 1 && /\S/.test(e.key)) {
      const k = e.key.toLowerCase();
      next = items.find((b, i) => i > at && (b.textContent || '').trim().toLowerCase().startsWith(k))
        || items.find((b) => (b.textContent || '').trim().toLowerCase().startsWith(k));
    } else return;
    e.preventDefault();
    if (next) next.focus();
  });

  function render() {
    renderLocal(UI.state);
    labelGroups();
    labelNav();
    // Not "visible": the whole sidebar can be hidden, and showing it again renders nothing here.
    // Written only on a change, or the sidebar observer would call this forever.
    const listed = devices.some((box) => !box.hidden && box.querySelector('button.phone-tile'));
    if (sideHeading.hidden === listed) sideHeading.hidden = !listed;
    const page = pages.querySelector(':scope > .page:not([hidden])');
    topbar.hidden = pages.hidden || !page;
    if (!page || pages.hidden) return;

    const id = page.id.slice('page-'.length);
    const def = UI.tabs.find((tab) => tab.id === id);
    const label = nav.querySelector('.nav-item.active .label');
    setText(title, label?.textContent || t(def?.title || 'TwinDesk'));
    title.title = title.textContent;
    // An introduction whose heading is the toolbar's title (ReZume) shows the name once (#236 1.2).
    const hero = page.querySelector('.fa-hero > h2');
    if (hero) hero.classList.toggle('au-dup-title', hero.textContent.trim() === title.textContent.trim());
    if (peer) peer.title = $('peer-text').textContent;

    const base = def && UI.baseOf(def);
    if (!['connection', 'overview', 'wd-overview'].includes(base)) {
      home.remove();
      return;
    }

    const tiles = devices.flatMap((box) => [...box.querySelectorAll('button.phone-tile')]).filter(visible);
    for (const tile of cards.keys()) if (!tiles.includes(tile)) cards.delete(tile);
    const nodes = tiles.map((tile) => {
      const enabled = actionable(tile);
      let card = cards.get(tile);
      if (!card || card.enabled !== enabled) {
        card = cardFor(tile, enabled);
        cards.set(tile, card);
      }
      const live = tile.classList.contains('connected');
      setText(card.name, tile.querySelector('.phone-name').textContent);
      setText(card.sub, tile.querySelector('.phone-sub').textContent);
      // Live tiles can replace “Connected” with ping and battery. Keep the state in words
      // beside those readings, without repeating it when the last measurement disappears.
      const connected = t('Connected');
      setText(card.status, live && !card.sub.textContent.startsWith(connected) ? connected : '');
      card.node.title = tile.title === card.name.textContent && card.sub.textContent
        ? card.name.textContent + ' · ' + card.sub.textContent : tile.title;
      card.node.classList.toggle('live', live);
      card.node.classList.toggle('waiting', !!tile.querySelector('.spin'));
      card.node.classList.toggle('selected', tile.matches('.active, .selected'));
      return card.node;
    });
    nodes.unshift(thisMac);
    if (base !== 'connection') nodes.push(add);
    if (nodes.length !== grid.children.length || nodes.some((node, index) => node !== grid.children[index])) {
      grid.replaceChildren(...nodes);
    }
    home.hidden = !nodes.length;
    if (home.parentElement !== page) {
      const head = page.querySelector(':scope > .page-head');
      if (head) head.after(home); else page.prepend(home);
    }
  }

  // Render after the host has applied a state update or switched tabs. Only observe its sidebar,
  // status and page roots, since features can update their panels independently.
  const observer = new MutationObserver(render);
  const sideChanges = { childList: true, subtree: true, characterData: true, attributes: true,
    attributeFilter: ['class', 'hidden', 'inert', 'disabled', 'aria-disabled', 'title'] };
  observer.observe(sideScroll, sideChanges);
  if (peer) observer.observe(peer, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['class'] });
  observer.observe(pages, { attributes: true, attributeFilter: ['hidden'] });
  const observePages = () => {
    for (const page of pages.children) observer.observe(page, { attributes: true, attributeFilter: ['hidden'] });
    render();
  };
  new MutationObserver(observePages).observe(pages, { childList: true });
  observePages();
})();
