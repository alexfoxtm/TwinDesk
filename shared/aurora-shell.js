// DuoDesk — Aurora shell. Based on TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Adapted from DuoDesk (Copyright (C) 2026 0xCodez), 50125ca0. See THIRD_PARTY_NOTICES.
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
  document.documentElement.classList.add('au-shell');

  // Keep the real sidebar nodes and handlers, including Arrange and the Multi-device fold.
  let sideScroll = $('side-scroll');
  if (!sideScroll) {
    sideScroll = el('div', { id: 'side-scroll' });
    nav.before(sideScroll);
    sideScroll.append(...devices, nav);
  }
  const localName = el('strong', { attrs: { 'data-literal': '' } });
  sidebar.append(el('div', { class: 'au-me' }, [
    icon('display'), el('span', {}, [localName, el('small', { text: t('This computer') })]),
  ]));

  // Use the live status node itself so pairing, identity changes and route labels stay authoritative.
  const peer = $('peer-text').parentElement;
  const title = el('span', { class: 'au-title', attrs: { 'data-literal': '' } });
  const topbar = el('div', { class: 'au-topbar' }, [title, peer]);
  content.prepend(topbar);

  const command = el('button', {
    class: 'au-command',
    attrs: { type: 'button', 'aria-haspopup': 'dialog', 'aria-keyshortcuts': mac ? 'Meta+K' : 'Control+K' },
  }, [icon('search'), el('span', { text: t('Search settings and features') }), el('kbd', { text: mac ? '⌘ K' : 'Ctrl K' })]);
  command.onclick = () => UI.search();
  const dock = el('div', { class: 'au-dock' }, [command]);
  content.append(dock);

  const grid = el('div', { class: 'au-devs' });
  const home = el('section', { class: 'au-home', attrs: { 'aria-labelledby': 'au-devices-title' } }, [
    el('h2', { id: 'au-devices-title', text: t('Devices') }), grid,
  ]);
  const add = el('button', { class: 'au-dev au-add', attrs: { type: 'button' } }, [
    icon('link'), el('span', { text: t('Pair a device') }),
  ]);
  add.onclick = () => UI.go('connection');

  const groups = {
    messages: 'Phone', calls: 'Phone', media: 'Phone', papps: 'Phone',
    mirror: 'Display', 'mac-pc': 'Display', 'pc-mac': 'Display', receive: 'Display', share: 'Display', apps: 'Display',
    cursor: 'Input', keyboard: 'Input', remote: 'Input', deck: 'Input',
    activity: 'Sharing', clipboard: 'Sharing', notifications: 'Sharing', files: 'Sharing', pfiles: 'Sharing', mount: 'Sharing',
    audio: 'Media', camera: 'Media', rezume: 'Media', terminal: 'Media',
  };
  const setText = (node, value) => { if (node.textContent !== value) node.textContent = value; };
  const visible = (node) => node.isConnected && !node.closest('[hidden], [inert]');
  const actionable = (tile) => visible(tile) && !tile.disabled && tile.getAttribute('aria-disabled') !== 'true';

  function labelGroups() {
    if (UI.navCustom()) return;
    for (const gap of nav.querySelectorAll(':scope > .gap:not(.rule)')) {
      let name = '';
      for (let li = gap.nextElementSibling; li && !li.matches('.gap, .sep'); li = li.nextElementSibling) {
        if (li.hidden) continue;
        name = groups[li.querySelector('.nav-item')?.dataset.base];
        if (name) break;
      }
      name = name ? t(name) : '';
      if ((gap.dataset.auLabel || '') !== name) gap.dataset.auLabel = name;
    }
  }

  // Mirror the already-rendered tiles by node identity. A replaced or disabled tile cannot act,
  // even if its replacement uses the same display name. Only the existing handler selects or connects.
  const cards = new Map();
  function cardFor(tile, enabled) {
    const kind = tile.matches('.pc-tile, .computer') ? 'display' : tile.matches('.web-tile') ? 'globe' : 'phone';
    const name = el('strong');
    const sub = el('small');
    const node = el(enabled ? 'button' : 'div', {
      class: 'au-dev',
      attrs: { 'data-literal': '', ...(enabled ? { type: 'button' } : {}) },
    }, [icon(kind), el('span', {}, [name, sub]), el('span', { class: 'au-dot', attrs: { 'aria-hidden': 'true' } })]);
    if (enabled) node.onclick = () => {
      if (visible(home) && actionable(tile)) tile.click();
    };
    return { node, name, sub, enabled };
  }

  const renderLocal = (state) => setText(localName, state?.device?.name || state?.macName || t('This computer'));
  UI.api.onState(renderLocal);

  function render() {
    renderLocal(UI.state);
    labelGroups();
    const page = pages.querySelector(':scope > .page:not([hidden])');
    dock.hidden = topbar.hidden = pages.hidden || !page;
    if (!page || pages.hidden) return;

    const id = page.id.slice('page-'.length);
    const def = UI.tabs.find((tab) => tab.id === id);
    const label = nav.querySelector('.nav-item.active .label');
    setText(title, label?.textContent || t(def?.title || 'TwinDesk'));
    title.title = title.textContent;
    peer.title = $('peer-text').textContent;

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
      card.node.title = tile.title === card.name.textContent && card.sub.textContent
        ? card.name.textContent + ' · ' + card.sub.textContent : tile.title;
      card.node.classList.toggle('live', live);
      card.node.classList.toggle('waiting', !!tile.querySelector('.spin'));
      card.node.classList.toggle('selected', tile.matches('.active, .selected'));
      return card.node;
    });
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
  observer.observe(peer, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['class'] });
  observer.observe(pages, { attributes: true, attributeFilter: ['hidden'] });
  const observePages = () => {
    for (const page of pages.children) observer.observe(page, { attributes: true, attributeFilter: ['hidden'] });
    render();
  };
  new MutationObserver(observePages).observe(pages, { childList: true });
  observePages();
})();
