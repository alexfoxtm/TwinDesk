// TwinDesk — Copyright (C) 2026 inukaasith, Erdoğan Yeşil. GPL-3.0, see LICENSE.
// Boots the control window: sidebar + one page per registered tab, pairing banner, rendering.
'use strict';

(() => {
  const { el, api } = UI;
  const tr = window.I18n.t;
  const M = window.SidebarModel; // shared/sidebar-model.js: device tiles and the sections per kind
  const $ = (id) => document.getElementById(id);
  const nav = $('nav');
  const pages = $('pages');
  const views = new Map(); // id -> { def, page, navBtn, stateEl, master, render }
  let current = null;
  // Keep sidebar and page shells in order. Build their contents on first use or one idle turn each.
  const pageQueue = window.PageIdle?.createQueue((id) => finishPage(views.get(id)));
  UI.ensureAllBuilt = () => pageQueue?.ensureAll();
  function later(step) {
    const run = () => {
      if (document.visibilityState === 'hidden') document.addEventListener('visibilitychange', () => later(step), { once: true });
      else step();
    };
    if (window.requestIdleCallback) window.requestIdleCallback(run, { timeout: 800 });
    else setTimeout(run, 1);
  }

  // The sidebar's order and groups (as ../ui-start.js): the device and Connection, the phone's own
  // things, screens, input, sharing, media; General below a line.
  const GROUP = { overview: 0, connection: 0, messages: 1, calls: 1, media: 1, papps: 1, mirror: 2, receive: 2, share: 2, apps: 2, cursor: 3, keyboard: 3, remote: 3, activity: 4, clipboard: 4, notifications: 4, files: 4, pfiles: 4, mount: 4, audio: 5, camera: 5, rezume: 5, terminal: 5 };
  const ORDER = { overview: 0, connection: 1, messages: 5, calls: 6, media: 7, papps: 8, mirror: 10, receive: 11, share: 12, apps: 13, cursor: 20, keyboard: 21, remote: 22, activity: 39, clipboard: 40, notifications: 41, files: 42, pfiles: 43, mount: 44, audio: 60, camera: 61, rezume: 62, terminal: 63, multi: 95, debug: 96, general: 100, about: 110 };
  const orderOf = (d) => ORDER[UI.baseOf(d)] ?? d.order ?? 50; // a kind's own version of a page (variantOf): the page's place
  let lastGroup = null;
  let gap = null; // the gap before the current group (hidden with the group: renderSidebar)
  const custom = UI.navCustom(); // Arrange (shared/ui-arrange.js)
  for (const def of UI.arrangeSort(UI.tabs.slice().sort((a, b) => orderOf(a) - orderOf(b)))) {
    if (custom) def.group = 0;
    else if (UI.baseOf(def) in GROUP) def.group = GROUP[UI.baseOf(def)];
    if (def.navHidden) { // reached another way (the phone tile)
      views.set(def.id, UI.lazyView(def, (d) => finishPage({ def: d, ...buildPage(d) }), { navBtn: el('button'), stateEl: el('span') }));
      continue;
    }
    if (def.bottom && !nav.querySelector('.sep')) nav.append(el('li', { class: 'sep', attrs: { role: 'presentation' } })); // one line above General and About
    // Groups (System Settings style): a small gap before each, no heading, icons in one column.
    // Custom order (Arrange): its own spaces and separators; else a space between the default groups.
    const split = custom ? UI.arrangeGapBefore(UI.baseOf(def)) : def.group !== lastGroup;
    if (split && !def.bottom && nav.children.length) nav.append(gap = el('li', { class: split === 'rule' ? 'gap rule' : 'gap', attrs: { role: 'presentation' } })); // a space; a line only where Arrange put one
    lastGroup = def.group;
    const stateEl = el('span', { class: 'state' });
    const tile = el('span', { class: 'tile' }, [UI.icon(def.icon || def.id)]);
    tile.style.background = def.color; // CSSOM, allowed by the CSP (inline style attributes aren't)
    const label = el('span', { class: 'label', text: tr(def.title) });
    if (def.title.includes('{')) label.dataset.peer = tr(def.title); // peer-dependent (UI.names)
    const navBtn = el('button', { class: 'nav-item', attrs: { role: 'tab', 'aria-controls': `page-${def.id}` } }, [
      tile,
      label,
      stateEl,
    ]);
    navBtn.dataset.base = UI.baseOf(def);
    if (def.bottom) navBtn.dataset.bottom = '1';
    navBtn.onclick = () => show(def.id, true);
    nav.append(el('li', {}, [navBtn]));
    const view = { def, ...buildPage(def), navBtn, stateEl, gap, label };
    views.set(def.id, view);
    if (pageQueue) pageQueue.add(def.id);
    else finishPage(view);
  }
  UI.arrangeHold(nav);

  // Group membership is fixed at startup. Visibility still follows the current device.
  const gapTabs = new Map();
  for (const v of views.values()) if (v.gap) {
    if (!gapTabs.has(v.gap)) gapTabs.set(v.gap, []);
    gapTabs.get(v.gap).push(v.navBtn);
  }

  function buildPage(def) {
    const page = el('section', { class: 'page', id: `page-${def.id}`, hidden: true, attrs: { role: 'tabpanel' } });
    const h1Text = el('span', { text: tr(def.heading || def.title) });
    const descEl = el('p', { text: tr(def.desc || '', { me: tr('this computer') }) });
    const devTag = el('span', { class: 'pill muted dev-tag', hidden: true, attrs: { 'data-literal': '' } }); // names the selected device on its own sections
    if ((def.heading || def.title).includes('{')) h1Text.dataset.peer = tr(def.heading || def.title);
    if ((def.desc || '').includes('{')) descEl.dataset.peer = tr(def.desc);
    const titles = el('div', { class: 'titles' }, [
      el('h1', {}, [h1Text, def.phase ? el('span', { class: 'pill muted', text: tr('Phase {phase}', { phase: def.phase }) }) : null,
        def.tag ? el('span', { class: 'pill beta', text: tr(def.tag) }) : null, devTag]),
      descEl,
    ]);
    let master = null;
    if (def.master) {
      master = UI.switch((v) => def.master.set(v), { label: tr(def.master.label || def.title), disabled: def.master.disabled === true }); // a function is looked at with the state (below)
    }
    page.append(el('header', { class: 'page-head' }, [titles]));
    // Over Bluetooth, a page that needs Wi-Fi (and doesn't move the session onto it) says so, with
    // the button that moves it there.
    const wifiNote = def.wifiOnly ? UI.wifiGate() : null;
    if (wifiNote) page.append(wifiNote.el);
    page.classList.toggle('free', FeatureArt.FREE.includes(def.id)); // works with nothing connected: its switches stay blue
    // Until it's turned on, an introduction below the settings (shared/feature-art.js).
    const art = def.featureArt !== false && FeatureArt.has(def.id) ? FeatureArt.create(def.id, {
      color: def.color,
      keep: !def.master, // without a switch at the top, an introduction once
      onDismiss: () => UI.state && renderPage(views.get(def.id), UI.state),
    }) : null;
    const body = el('div', { class: 'page-body' });
    // HIG 5.2: the master switch is a labelled row at the top of the page, not an unlabelled
    // control in the header. Clipboard builds its own row (#240), so keep the same shape here.
    if (master) body.append(UI.card('', [UI.row(tr(def.master.label || def.title), '', [master.el])], { cls: 'keep-on' }));
    page.append(body);
    if (art) page.append(art.el); // HIG 5.1: below the controls, never above them
    pages.append(page);
    return { page, body, master, h1Text, descEl, wifiNote, devTag, art };
  }

  function finishPage(v) {
    try {
      v.render = v.def.build(v.body, v.page);
    } catch (e) { // one tab that fails to build doesn't take the rest of the sidebar with it
      console.error('build ' + v.def.id + ':', e);
    }
    v.render ||= () => {};
    if (UI.state) UI.names(UI.state, v.page);
    return v;
  }

  // The session is through Bluetooth (pages that need Wi-Fi say so).
  const onBle = (s) => !!(s && s.client && s.client.transport === 'ble');

  // Something to work with: the other computer, or a phone.
  const linked = (s) => !!(s && (s.client || (s.phone && s.phone.connected)));

  // A web device's pages (shared/ui-web.js) while its tile is picked (UI.webDev); any other page
  // goes back to the sidebar's own.
  function show(id, user, state = UI.state) {
    if (user) supersedeSelection();
    // General and Multi-device are the Settings window's now (#238): open it instead of showing
    // them here. Search, the tour and a saved tab still name them, so they keep working.
    if ((id === 'general' || id === 'multi') && UI.api.openSettingsWindow) return void UI.api.openSettingsWindow(id);
    const want = views.get(id);
    if (want && want.def.web && !UI.webDev) id = 'web';
    else if (want && !want.def.web && !UI.WEB_KEEP.includes(want.def.id)) UI.webDev = null;
    const v = views.get(UI.pick(id === 'phone' ? 'overview' : id, state)) || views.get('connection'); // 'phone': the old Phone page; UI.pick: the version for the device in session (shared/ui-kinds.js)
    pageQueue?.ensure(v.def.id);
    const paint = UI.state && document.visibilityState !== 'hidden';
    if (current === v) {
      if (paint) { renderSidebar(UI.state); renderPage(v, UI.state); }
      return;
    }
    if (current) {
      current.def.onHide?.();
      current.page.hidden = true;
      current.navBtn.classList.remove('active');
      current.navBtn.setAttribute('aria-selected', 'false');
    }
    current = v;
    selectionOrigin = null;
    if (paint) renderSidebar(UI.state); // in or out of a web device's pages
    if (current !== v) return; // it sent us elsewhere (this page is hidden for the device now): that page is shown
    v.page.hidden = false;
    v.def.onShow?.();
    v.navBtn.classList.add('active');
    v.navBtn.setAttribute('aria-selected', 'true');
    $('content').scrollTop = 0;
    markTiles();
    if (user) api.setTab(v.def.id);
    if (paint) renderPage(v, UI.state);
  }

  function renderPage(v, s) {
    if (v.wifiNote) {
      const off = onBle(s);
      v.wifiNote.render(s, off);
      v.body.inert = off; // shown as it is; it works again on Wi-Fi
    }
    let masterBlocked = false;
    if (v.master) {
      const on = !!v.def.master.get(s);
      v.master.set(on);
      const d = v.def.master.disabled; // a boolean, or (s) => boolean: a function itself isn't "disabled"
      masterBlocked = !!(typeof d === 'function' ? d(s) : d);
      v.master.disable(masterBlocked);
      if (v.def.master.tintBody !== false) v.page.classList.toggle('off', !on);
    }
    if (v.art) { // while the page's switch is off; on a page without one, until dismissed
      let off = !v.def.master;
      try {
        if (v.def.master) off = !v.def.master.get(s);
      } catch (e) { /* its state isn't there yet */ }
      if (!off && v.art.seen) v.art.seen(); // turned on once: Share screen's introduction is done
      // Below the settings it explains. A switch that can't be turned on hides it (as in Direct).
      v.art.set(off && !masterBlocked);
    }
    if (v.devTag) { // the selected device's name on the sections that show its settings and data
      const n = v.def.deviceContext !== false && M.isScoped(v.def.id) && s.client ? s.client.name : '';
      v.devTag.hidden = !n;
      v.devTag.textContent = n || '';
    }
    try {
      v.render(s);
    } catch (e) {
      console.error(`render ${v.def.id}:`, e);
    }
  }

  function sidebarPart(render) {
    try { render(); }
    catch (e) { console.error('render sidebar failed:', e); }
  }

  function peerLine(s) {
    const c = s.client;
    const gs = s.guest && s.guest.status && s.guest.status.state;
    return c ? `${c.name}${UI.via(s) !== 'Wi-Fi' ? `, ${UI.via(s)}` : ''}${c.rttMs != null ? `, ${c.rttMs} ms` : ''}`
      : s.pairing || (s.guest && s.guest.pairing) ? tr('Pairing…') : gs === 'connecting' || gs === 'reconnecting' ? tr('Connecting…') : tr('Not connected');
  }

  function renderSidebar(s) {
    sidebarPart(() => {
      const c = s.client;
      $('peer-dot').className = `dot ${c ? 'good' : s.pairing ? 'warn' : ''}`;
      $('peer-text').textContent = peerLine(s);
      if (UI.webDev && !UI.webDevOf(s)) UI.webDev = null; // forgotten meanwhile
      UI.rttView?.('peer', (st) => { if (!UI.webDev) $('peer-text').textContent = peerLine(st); });
    });
    sidebarPart(() => renderPhones(s));
    sidebarPart(() => UI.webTiles($('webdevs'), s, (devId) => {
      UI.webDev = devId;
      show(devId ? (current && current.def.web ? current.def.id : 'wd-overview') : 'web', true);
    }));
    // Tabs that don't apply to the peer (a phone has no terminal or screen to share to it…). A web
    // device picked: its own pages, then Connection, TwinDesk Web, AirPlay & SMB, General and About.
    sidebarPart(() => {
      const origin = selectionOrigin?.matches(s) ? selectionOrigin : null;
      if (origin || (selectionOrigin && !directPeer(s, selectionOrigin.id))) selectionOrigin = null;
      for (const v of views.values()) {
        if (v.def.titleFor && v.label) {
          const title = v.def.titleFor(s);
          if (v.label.textContent !== title) v.label.textContent = v.h1Text.textContent = title;
        }
        const description = v.def.descFor?.(s);
        if (description && v.descEl.textContent !== description) v.descEl.textContent = description;
        const hide = UI.tourPeek === v.def.id ? false : UI.webDev ? !v.def.web && !UI.WEB_KEEP.includes(v.def.id)
          : !!v.def.web || !!(v.def.hidden && v.def.hidden(s));
        const row = v.navBtn.parentElement;
        if (row && row.hidden !== hide) row.hidden = hide;
        // Hidden for the device now in session: its version of this page (shared/ui-kinds.js), else the start.
        if (hide && current === v && UI.tourPeek !== v.def.id) {
          if (v === origin?.source) show('connection', false); // a late selection cannot choose a different device page
          else {
            const twin = UI.webDev ? v.def.id : UI.pick(v.def.id, s);
            show(twin !== v.def.id ? twin : M.firstSection(kindOfState(s), availableFor(kindOfState(s))), false);
          }
        }
      }
    });
    sidebarPart(() => {
      // A group with every tab hidden takes its gap with it.
      const webGap = UI.webDev && views.get('wd-overview')?.gap; // no gap above the first web page
      for (const [gap, tabs] of gapTabs) {
        const hide = gap === webGap || tabs.every((btn) => !btn.parentElement || btn.parentElement.hidden);
        if (gap.hidden !== hide) gap.hidden = hide;
      }
      UI.meshRest(nav, views, s, computerPageVisible, openComputerPage);
    });
    sidebarPart(() => {
      // Update badges.
      for (const v of views.values()) {
        let b = v.def.badge ? v.def.badge(s) : v.def.phase ? `P${v.def.phase}` : '';
        if (b === 'on' && !linked(s) && !FeatureArt.FREE.includes(v.def.id)) b = 'warn'; // on, but nothing connected: it waits (yellow), it isn't working
        const cls = `state${b === 'on' ? ' on' : b === 'warn' ? ' warn' : ''}`;
        const text = b === 'on' || b === 'warn' ? '' : tr(b || '');
        if (v.stateEl.className !== cls) v.stateEl.className = cls;
        if (v.stateEl.textContent !== text) v.stateEl.textContent = text;
      }
    });
  }

  // The kind of the selected device: its sections follow it (shared/sidebar-model.js).
  const kindOfState = (s) => (UI.isPhone(s) ? 'phone' : M.selectedKind(s.peers) === 'none' ? 'none' : 'computer');
  // Sections that exist for a kind of device. A web device's pages (shared/ui-web.js) are its own, not a
  // device kind's: picking a TV or phone while one is open must not keep it.
  const availableFor = (kind) => [...views.keys()].filter((id) => !views.get(id).def.web && M.sectionVisible(id, kind));

  // Tiles of the selected device's sections: lit while one of its own sections is open.
  function markTiles() {
    const scoped = !!(current && M.isScoped(current.def.id));
    for (const item of $('phones').children) { // the wrapper holds the device; the tile keeps the classes readers know
      const tile = item.querySelector && item.querySelector('.phone-tile');
      if (tile) tile.classList.toggle('active', scoped && !UI.webDev && item.dataset.selected === '1');
    }
  }

  // A tile was clicked: a connected device becomes the selected one (hub.select) and its sections
  // open (a computer's Overview; a phone: the open one when it exists for it, else its first); a phone nearby connects.
  const SELECT_OPEN_MS = 1500;
  let goAfter = null;
  let selectionOrigin = null; // a matching selection can outlive the timer that opens its page

  function cancelOpen(armed = goAfter) {
    if (!armed || goAfter !== armed) return;
    clearTimeout(armed.timer);
    goAfter = null;
  }

  function supersedeSelection() {
    cancelOpen();
    selectionOrigin = null;
  }

  function directPeer(s, id) {
    const peer = s?.peers?.find((p) => p?.id === id);
    return peer?.connected && peer.state !== 'via' && !peer.via?.length ? peer : null;
  }

  function refuseOpen(armed) {
    cancelOpen(armed);
    if (selectionOrigin === armed) selectionOrigin = null;
  }

  async function selectPeer(id, open) {
    supersedeSelection();
    if (!open) return api.selectPeer(id);

    const before = UI.state;
    const deadline = performance.now() + SELECT_OPEN_MS;
    let accepted = false;
    const armed = {
      id,
      source: current,
      timer: setTimeout(() => cancelOpen(armed), SELECT_OPEN_MS),
      matches(s) {
        return s !== before && s.client?.id === id && !!directPeer(s, id)?.selected;
      },
      confirm(s) {
        if (goAfter !== armed) return;
        if (performance.now() >= deadline) return cancelOpen(armed);
        if (!directPeer(s, id)) return refuseOpen(armed);
        if (!accepted || !armed.matches(s)) return;
        cancelOpen(armed);
        open(s);
      },
    };
    goAfter = selectionOrigin = armed;
    try {
      accepted = await api.selectPeer(id) === true;
    } catch { /* an IPC failure is a refusal */ }
    if (!accepted) return refuseOpen(armed);
    armed.confirm(UI.state);
  }
  UI.selectMeshPeer = selectPeer;

  function computerPageVisible(v, s) {
    return UI.deviceKind(s) === 'computer' && !v.def.hidden?.(s);
  }

  function openComputerPage(id, computerId) {
    const s = UI.state;
    const computer = directPeer(s, computerId);
    const view = views.get(id);
    if (!computer || !computerPageVisible(view, { ...s, client: computer })) return;
    return selectPeer(computerId, (state) => {
      if (!computerPageVisible(view, state)) return;
      UI.webDev = null;
      show(id, true);
      view.navBtn.focus();
    });
  }

  function pick(t) {
    if (t.cable) {
      supersedeSelection();
      return api.iosScreen(t.cable); // its screen through a USB cable of the mesh
    }
    if (t.action === 'connect') {
      supersedeSelection();
      const open = () => show(M.targetSection(current && current.def.id, t.kind, availableFor(t.kind)), true);
      goAfter = M.armConnectOpen(null, t.id, {
        open,
        schedule: (fn, ms) => setTimeout(fn, ms),
        cancel: (timer) => clearTimeout(timer),
        drop: (armed) => { if (goAfter === armed) goAfter = null; },
      });
      return api.connectPhone(t.id);
    }
    if (t.action !== 'select') return;
    return selectPeer(t.id, () => {
      show(t.kind === 'computer' && availableFor(t.kind).includes('overview') ? 'overview' : M.targetSection(current && current.def.id, t.kind, availableFor(t.kind)), true); // a computer opens on its Overview
    });
  }

  // Every known device above the sections: paired phones (wallpaper, name, link) and computers (OS icon,
  // name, ping/transport), devices only another one reaches with a "via" line (not clickable).
  let phonesKey = '';
  // Offline devices fold away behind Show more (shared/sidebar-model.js fold), remembered in this window.
  let foldOpen = false;
  let lastPhones = null;
  let lastTiles = []; // the tiles of the last render: what an open Forget question re-checks its group against
  let forgetOpen = false; // a Forget question is on screen
  let forgetPending = null; // { id, index, ids, returnTo }: the group whose answer is being forgotten
  try { foldOpen = localStorage.getItem('td.sidebar.more') === '1'; } catch (_) { /* no storage */ }
  // When each device was last connected (this window's memory): with nothing connected, the three most recent show.
  let seen = {};
  try { seen = JSON.parse(localStorage.getItem('td.sidebar.seen') || '{}') || {}; } catch (_) { seen = {}; }
  function markSeen(tiles) {
    const now = Date.now();
    let changed = false;
    for (const x of tiles) if (x.connected && now - (seen[x.id] || 0) > 60000) { seen[x.id] = now; changed = true; }
    if (changed) try { localStorage.setItem('td.sidebar.seen', JSON.stringify(seen)); } catch (_) { /* no storage */ }
  }
  function foldButton(hidden) {
    const b = el('button', { class: 'phones-more', text: foldOpen ? tr('Show fewer') : tr('Show {count} more', { count: hidden }) });
    b.dataset.focusKey = 'more';
    b.setAttribute('aria-expanded', foldOpen ? 'true' : 'false');
    b.onclick = () => {
      foldOpen = !foldOpen;
      try { localStorage.setItem('td.sidebar.more', foldOpen ? '1' : '0'); } catch (_) { /* no storage */ }
      if (lastPhones) renderPhones(lastPhones);
    };
    return b;
  }

  // A rebuild replaces every tile: the keyboard goes back to the same device's same control, and
  // nowhere else when that device (or that control) is gone. Each restorable control carries a
  // data-focus-key; nothing here matches another device's key. Only a control inside this list
  // counts: a key on an element outside it is never read and restored into it.
  function focusKeyIn(root, active) {
    let key = null;
    for (let n = active; n; n = n.parentElement) {
      if (n === root) return key;
      if (!key && n.dataset && n.dataset.focusKey) key = n.dataset.focusKey;
    }
    return null;
  }
  function findByFocusKey(root, key) {
    if (root.dataset && root.dataset.focusKey === key) return root;
    for (const child of root.children || []) {
      const found = findByFocusKey(child, key);
      if (found) return found;
    }
    return null;
  }

  // Forget: one native control beside the tile (never inside it), and one question for the whole
  // group of saved pairings behind it. The answer is checked against the list as it is now, so a
  // device that reconnected (or whose group changed) while the question was open is not forgotten.
  const forgetItems = () => [...$('phones').children].filter((n) => n.classList && n.classList.contains('phone-item'));
  const forgetIds = (ids) => [...new Set(ids || [])].sort();
  const sameIds = (a, b) => a.length === b.length && a.every((id, i) => id === b[i]);
  function focusBack(node) {
    if (!node || node.isConnected === false || typeof node.focus !== 'function') return false;
    try { node.focus({ preventScroll: true }); } catch (_) { node.focus(); }
    return true;
  }
  // A render replaces every tile, so the opener captured when the question opened may be detached.
  // Its focus key finds the control for the same device in the list as it is now; the old node is
  // used only while it is still in the document.
  function focusOpener(opener) {
    const key = opener && opener.dataset && opener.dataset.focusKey;
    return focusBack((key && findByFocusKey($('phones'), key)) || opener);
  }
  // Nothing of that group is left to return to: the next device, else the one before it, else
  // Show more, else a visible section. The list itself is skipped when it is empty (CSS hides it).
  function focusNear(index) {
    const all = forgetItems();
    const next = all[index] || all[index - 1] || null;
    const more = [...$('phones').children].find((n) => n.classList && n.classList.contains('phones-more'));
    if (focusBack(next && (next.querySelector('.phone-tile') || next))) return;
    if (focusBack(more)) return;
    const sections = [...$('nav').querySelectorAll('.nav-item')];
    if (focusBack(sections.find((n) => n.classList.contains('active')) || sections[0])) return;
    focusBack($('phones').children.length ? $('phones') : null);
  }
  // After a render: the group is gone, so the keyboard moves to the next device (else the one before
  // it, else Show more, else a visible section). A group that changed under the answer is dropped.
  function settleForget() {
    if (!forgetPending) return;
    const p = forgetPending;
    const item = forgetItems().find((n) => n.dataset.id === p.id) || null;
    if (item) {
      const now = lastTiles.find((t) => t.id === p.id);
      if (now && now.state === 'offline' && sameIds(forgetIds(now.forget), p.ids)) return;
      forgetPending = null;
      if (!focusOpener(p.returnTo)) focusNear(p.index);
      return;
    }
    forgetPending = null;
    focusNear(p.index);
  }
  function askForget(t, opener) {
    const ids = forgetIds(t.forget);
    if (forgetOpen || forgetPending || !ids.length || t.state !== 'offline') return false;
    if (!(window.MeshIntro && window.MeshIntro.ask)) return false; // no question, no Forget: never forget directly
    forgetOpen = true;
    window.MeshIntro.ask({
      title: tr('Forget {name}?', { name: t.name }),
      lines: [
        ...(ids.length > 1 ? [tr('{count} saved pairings for this device are removed.', { count: ids.length })] : []),
        tr('This removes the pairing on this device.'),
      ],
      ok: tr('Forget'),
      danger: true,
    }, () => {
      forgetOpen = false;
      const now = lastTiles.find((x) => x.id === t.id);
      if (!now || now.state !== 'offline' || !sameIds(forgetIds(now.forget), ids)) { // changed meanwhile: forget nothing
        if (!focusOpener(opener)) focusNear(0); // its control may be gone: the first device, else a section
        return;
      }
      forgetPending = { id: t.id, index: forgetItems().findIndex((n) => n.dataset.id === t.id), ids, returnTo: opener };
      const results = ids.map((id) => Promise.resolve(api.forgetPeer(id)).then(() => true, () => false));
      Promise.all(results).then((ok) => {
        if (ok.some(Boolean) || !forgetPending || forgetPending.id !== t.id) return; // some went: the next render settles it
        forgetPending = null;
        const item = forgetItems().find((n) => n.dataset.id === t.id) || null; // every id failed: stay on the control
        if (!focusBack(item && item.querySelector('.tile-forget')) && !focusOpener(opener)) focusNear(0);
      });
    }, () => {
      forgetOpen = false;
      if (!focusOpener(opener)) focusNear(forgetItems().findIndex((n) => n.dataset.id === t.id)); // Cancel and Escape put the keyboard back where it was, on the control as it is now
    });
    return true;
  }

  function renderPhones(s) {
    lastPhones = s;
    const ph = s.phone || { nearby: [] };
    UI.deviceParts.syncPhoneAssets(ph, () => {
      phonesKey = '';
      if (UI.state) render(UI.state);
    });
    const info = ph.info || {};
    const colors = info.colors && info.colors.length ? info.colors : null;
    // The connected phone's line (ping, battery) changes often: written in place, the tiles (and
    // their wallpaper) built again only when something else changed, else they flicker.
    const subOf = (p, d) => {
      const mine = (p.phones || []).find((x) => x.id === d.id) || null; // this phone's own numbers, not the active one's
      if (!d.connected) return p.connecting && p.connecting.id === d.id ? tr('Connecting…') : tr('Nearby · Click to connect');
      const rtt = mine ? mine.rttMs : p.connected && p.connected.rttMs;
      const bat = mine ? mine.battery : info.battery;
      const chg = mine ? mine.charging : info.charging;
      return (rtt != null ? rtt + ' ms' : tr('Connected')) + (bat != null ? ', ' + bat + '%' + (chg ? ' ⚡' : '') : '');
    };
    // The ping numbers alone can change: write the tile subtitles in place, no rebuild.
    const paintSubs = (st) => {
      const p = st.phone || { nearby: [] };
      for (const item of $('phones').children) {
        const b = item.querySelector && item.querySelector('.phone-tile');
        const id = b && b.dataset.id;
        const sub = b && b.querySelector('.phone-sub');
        if (!sub) continue;
        const d = (p.nearby || []).find((x) => x.id === id);
        let text = null;
        if (d) text = subOf(p, d);
        else if (b.dataset.connected === '1') {
          const other = (st.peers || []).find((x) => x.id === id) || {};
          text = (other.rtt != null ? other.rtt + ' ms' : tr('Connected')) + (b.dataset.selected === '1' && UI.via(st) !== 'Wi-Fi' ? ', ' + UI.via(st) : '');
        }
        if (text != null && sub.textContent !== text) sub.textContent = text;
      }
    };
    UI.rttView?.('phones', paintSubs);
    const phones = ph.nearby.map((d) => ({ id: d.id, name: d.name, os: d.os, connected: !!d.connected, connecting: !!(ph.connecting && ph.connecting.id === d.id), sub: subOf(ph, d) }));
    const tiles = M.buildTiles({ peers: s.peers || [], phones, transport: UI.via(s), cables: s.iosScreens || [] }).map((tile) => {
      if (phones.some((d) => d.id === tile.id)) return tile; // the phone's own ping and battery line is already localized
      const peer = (s.peers || []).find((d) => d.id === tile.id) || {};
      const sub = tile.state === 'via' ? tr('via {name}', { name: tile.via.join(', ') || tr('another device') })
        : tile.connected ? (peer.rtt != null ? peer.rtt + ' ms' : tr('Connected')) + (tile.selected && UI.via(s) !== 'Wi-Fi' ? ', ' + UI.via(s) : '')
          : tile.state === 'connecting' ? tr('Connecting…') : peer.state === 'waiting' ? tr('Waiting for it to connect')
            : peer.state === 'identity_changed' ? tr('Identity changed') : tr('Not connected');
      return { ...tile, sub };
    });
    lastTiles = tiles; // the question's re-check reads the list as it is now
    const key = JSON.stringify([tiles.map((t) => [t.id, t.kind, t.name, t.os, t.state, t.selected, t.action, t.via, t.forget]), ph.held, ph.activeId, (ph.phones || []).map((x) => [x.id, x.colors, x.platform, x.display]), colors, info.platform, info.display, ph.iosPreviews, UI.phoneWall ? UI.phoneWall.length : 0, current && current.def.id, foldOpen]);
    if (key === phonesKey) {
      paintSubs(s);
      settleForget();
      return;
    }
    markSeen(tiles);
    const folded = M.fold(tiles, foldOpen, seen);
    // Waiting and a changed identity stay on the list: they are a status, not a device that isn't here.
    const stated = (t) => {
      const peer = (s.peers || []).find((d) => d.id === t.id);
      return peer && (peer.state === 'waiting' || peer.state === 'identity_changed');
    };
    const extra = tiles.filter((t) => stated(t) && !folded.shown.includes(t));
    const shown = extra.length ? folded.shown.concat(extra) : folded.shown;
    const hidden = Math.max(0, folded.hidden - extra.length);
    const nodes = shown.map((t) => {
      let wall;
      if (t.kind === 'phone') {
        const mine = (ph.phones || []).find((x) => x.id === t.id) || null;
        const dcolors = mine && mine.colors ? mine.colors : colors;
        wall = el('span', { class: 'phone-wall' }, [UI.icon('phone')]);
        if (t.os === 'ios') UI.deviceParts.iosPic(wall, t.id === ph.connected?.id ? info : mine || {}, UI.deviceParts.iosPreview(ph, t.id), 46);
        else if (t.connected && UI.phoneWall && (!ph.activeId || ph.activeId === t.id)) wall.style.backgroundImage = UI.phoneWall;
        else if (t.connected && dcolors) wall.style.backgroundImage = 'linear-gradient(160deg, ' + dcolors.join(', ') + (dcolors.length === 1 ? ', ' + dcolors[0] : '') + ')';
      } else {
        wall = el('span', { class: 'phone-wall computer-wall' }, [UI.osIcon(UI.osOf ? UI.osOf(t) : t.os)]);
      }
      const b = el('button', {
        class: 'phone-tile' + (t.kind === 'computer' ? ' computer' : '') + (t.connected ? ' connected' : '') + (t.selected ? ' selected' : '') + (t.state === 'via' ? ' via' : ''),
        title: t.state === 'via' ? tr('{name} is reached through {via}', { name: t.name, via: t.via.join(', ') }) : t.action === 'connect' ? tr('Connect to {name}', { name: t.name }) : t.name,
      }, [
        wall,
        el('span', { class: 'phone-text' }, [el('span', { class: 'phone-name', text: t.name, attrs: { 'data-literal': '' } }), el('span', { class: 'phone-sub', text: t.sub, attrs: { 'data-literal': '' } })]),
        t.connected ? el('span', { class: 'dot good' }) : t.state === 'connecting' ? el('span', { class: 'spin', attrs: { 'aria-hidden': 'true' } }) : t.state === 'via' ? el('span', { class: 'pill muted', text: tr('via {name}', { name: t.via[0] || '…' }) }) : null,
      ]);
      b.dataset.id = t.id;
      b.dataset.focusKey = `tile:${t.id}`;
      b.dataset.connected = t.connected ? '1' : '';
      b.dataset.selected = t.selected ? '1' : '';
      if (t.action === 'none' && !t.cable) b.setAttribute('aria-disabled', 'true');
      b.onclick = () => pick(t);
      const item = el('div', { class: 'phone-item' }); // owns the device's place; the tile stays the button Aurora and the pages read
      item.dataset.id = t.id;
      item.dataset.selected = t.selected ? '1' : '';
      item.append(b);
      if (t.forget && t.forget.length) { // paired but offline (waiting and a changed identity too): one Forget for the group
        const label = tr('Forget {name}', { name: t.name });
        const forget = el('button', { class: 'tile-forget', type: 'button', text: '×', attrs: { 'aria-label': label, 'aria-haspopup': 'dialog', title: label } });
        forget.dataset.focusKey = `forget:${t.id}`;
        forget.onclick = (e) => { e.stopPropagation(); askForget(t, forget); };
        item.append(forget);
        b.oncontextmenu = (e) => { e.preventDefault(); askForget(t, b); }; // the existing Menu key / right-click path, now asking
      }
      return item;
    });
    const list = $('phones');
    const keep = focusKeyIn(list, document.activeElement);
    list.replaceChildren(...nodes, ...(hidden ? [foldButton(hidden)] : []));
    if (keep) {
      const target = findByFocusKey(list, keep);
      if (target) {
        try { target.focus({ preventScroll: true }); } catch (_) { target.focus(); }
      }
    }
    settleForget();
    phonesKey = key;
    markTiles();
  }

  // Two kinds of pairing request: someone pairs with this Mac (Allow / Deny), or this Mac pairs
  // with another Mac as its guest (Codes match / Cancel, like the PC app).
  let bannerMode = null;
  function renderBanner(s) {
    const title = (key, name) => {
      const parts = tr(key).split('{name}');
      $('pair-title').replaceChildren(parts[0], el('strong', { text: name, attrs: { 'data-literal': '' } }), parts[1] || '');
    };
    const p = s.pairing;
    const g = s.guest && s.guest.pairing;
    // This Mac asked a phone to pair: it goes on there (Cancel only hides this).
    const inv = !p && !g && s.connect && s.connect.inviting && !(s.client && s.client.id === s.connect.inviting.id) ? s.connect.inviting : null;
    bannerMode = p ? 'host' : g ? 'guest' : inv ? 'guest' : null;
    $('banner').hidden = !bannerMode;
    if (!bannerMode) return;
    if (inv) {
      title('Press Pair on {name}', inv.name);
      $('pair-code').hidden = $('pair-code-label').hidden = true;
      $('pair-allow').hidden = true;
      $('pair-deny').textContent = tr('Cancel');
      $('pair-hint').textContent = tr('TwinDesk on {name} asks to pair with this Mac. Press Pair there, then compare the codes.', { name: inv.name });
      return;
    }
    const code = (p || g).code;
    $('pair-code').textContent = code ? `${code.slice(0, 3)} ${code.slice(3)}` : '…';
    $('pair-code').hidden = $('pair-code-label').hidden = !!(p && p.wired); // on the USB cable: nothing to compare
    if (p) {
      title('{name} wants to pair', p.name);
      $('pair-allow').textContent = tr('Allow');
      $('pair-deny').textContent = tr('Deny');
      $('pair-allow').hidden = false;
      $('pair-allow').disabled = !p.code || p.allowed;
      const other = p.name;
      let hint = tr('Check that {name} shows the same code.', { name: other });
      if (p.wired) hint = p.allowed ? tr('Pairing…') : tr('{name} is on the USB cable. Click Allow to pair.', { name: other });
      else if (!p.code) hint = tr('Waiting for the code…');
      else if (p.allowed && !p.confirmed) hint = tr('Allowed. Waiting for “Codes match” on {name}…', { name: other });
      else if (p.confirmed && !p.allowed) hint = tr('{name} confirmed the code. Click Allow if it matches.', { name: other });
      $('pair-hint').textContent = hint;
      return;
    }
    title('Pairing with {name}', g.name);
    $('pair-allow').textContent = tr('Codes match');
    $('pair-deny').textContent = g.phase === 'failed' ? tr('OK') : tr('Cancel');
    $('pair-allow').hidden = g.phase === 'failed';
    $('pair-allow').disabled = g.phase !== 'code';
    $('pair-hint').textContent = g.phase === 'failed' ? g.error
      : g.phase === 'code' ? tr('Check that {name} shows the same code.', { name: g.name })
        : g.phase === 'waiting' ? tr('Waiting for Allow on {name}…', { name: g.name }) : tr('Connecting…');
  }

  // Wi-Fi for a session through Bluetooth (netlink.js): what's happening, and for a phone's screen
  // its hotspot's name and password (kept for that phone; the password field empty = the saved one).
  let netShown = '';
  function renderNet(s) {
    const n = s.net;
    const c = s.client;
    const name = (c && c.name) || tr('the other device');
    const show = n && ['asking', 'hosting', 'joining', 'hotspot', 'failed'].includes(n.state) && (n.state !== 'failed' || n.error);
    $('net-banner').hidden = !show;
    if (!show) return void (netShown = '');
    const form = n.state === 'hotspot';
    $('net-form').hidden = !form;
    $('net-join').hidden = !form;
    $('net-cancel').textContent = n.state === 'failed' ? tr('OK') : tr('Cancel');
    if (form && netShown !== 'hotspot') { // fill in once, not while typing
      $('net-ssid').value = n.hotspotSsid || '';
      $('net-pass').value = '';
      $('net-pass').placeholder = n.hotspotSaved ? tr('Password (saved)') : tr('Password');
      setTimeout(() => (n.hotspotSsid ? $('net-pass') : $('net-ssid')).focus(), 0);
    }
    netShown = n.state;
    const TITLES = {
      asking: tr('Moving to Wi-Fi with {name}…', { name }),
      hosting: tr('Starting Wi-Fi for {name}…', { name }),
      joining: tr('Joining {ssid}…', { ssid: n.ssid || 'Wi-Fi' }),
      hotspot: tr('Switch on {name}’s hotspot', { name }),
      failed: tr('Couldn’t move to Wi-Fi'),
    };
    $('net-title').textContent = TITLES[n.state];
    $('net-hint').textContent = n.state === 'hotspot'
      ? tr('{name} isn’t on this Mac’s network. Its screen needs Wi-Fi: switch its hotspot on, then type its name and password here.', { name })
      : n.state === 'failed' ? tr('{error}. Still connected over Bluetooth.', { error: n.error })
        : n.kind === 'direct' ? tr((n.why || []).includes('user') || (n.peerWhy || []).includes('user') ? '{name} isn’t on this network: a direct Wi-Fi link. This Mac is off its own Wi-Fi meanwhile.' : (n.why || []).includes('files') || (n.peerWhy || []).includes('files') ? '{name} isn’t on this network: a direct Wi-Fi link for the files. This Mac is off its own Wi-Fi meanwhile.' : '{name} isn’t on this network: a direct Wi-Fi link for the screen. This Mac is off its own Wi-Fi meanwhile.', { name }) : '';
  }
  $('net-join').onclick = () => api.netJoinHotspot({ ssid: $('net-ssid').value, pass: $('net-pass').value });
  $('net-pass').onkeydown = $('net-ssid').onkeydown = (e) => { if (e.key === 'Enter') $('net-join').click(); };
  $('net-cancel').onclick = () => api.netCancel();

  // The selected device changed: the sections show the new device (no data of the previous one stays), and
  // the section a clicked tile asked for opens.
  let selKey = null;
  function selectionChanged(s) {
    const sel = M.selectedOf(s.peers);
    const k = sel ? sel.id : '';
    if (selKey === null) { selKey = k; return; }
    if (k !== selKey) {
      selKey = k;
      window.dispatchEvent(new CustomEvent('twindesk-device', { detail: k }));
    }
    if (goAfter?.confirm) goAfter.confirm(s);
    else if (goAfter && k === goAfter.id) goAfter.go();
  }

  function render(s) {
    UI.state = s;
    if (document.visibilityState === 'hidden') return;
    UI.look(s.look); // the accent colour (shared/ui-look.js)
    document.body.classList.toggle('no-peer', !linked(s)); // switches of what needs a device can't be changed (shared/feature-art.js)
    selectionChanged(s);
    UI.names(s);
    if (UI.setup.render(s)) {
      renderBanner(s);
      return;
    }
    renderSidebar(s);
    renderBanner(s);
    renderNet(s);
    if (current) renderPage(current, s);
  }

  $('pair-allow').onclick = () => (bannerMode === 'guest' ? api.confirmGuestCode() : api.pairRespond(true));
  $('pair-deny').onclick = () => (bannerMode === 'guest' ? api.cancelGuestPair() : api.pairRespond(false));
  PairPop.attach($('banner'), $('pair-allow')); // the popup over the window, Allow there presses this one
  window.addEventListener('macshare-go', (e) => show(e.detail, true));
  api.onTour?.((what) => { if (window.Tour) (what === 'news' ? Tour.news() : Tour.start()); }); // from the Settings window
  if (api.onGo) api.onGo((tab) => typeof tab === 'string' && views.has(tab) && show(tab, true));
  // The menu bar's shortcuts (⌘1…⌘9, ⌘F, ⌃⌘S): mac/app-menu.js sends them here.
  if (api.onMenu) api.onMenu((cmd) => {
    if (!cmd || typeof cmd !== 'object') return;
    if (cmd.cmd === 'search') return void UI.search?.();
    if (cmd.cmd === 'sidebar') { const side = $('sidebar'); side.hidden = !side.hidden; return; }
    if (cmd.cmd !== 'index') return;
    const n = Number(cmd.n);
    if (!Number.isInteger(n) || n < 1 || n > 9) return;
    const ids = [...views.values()].filter(({ navBtn }) => navBtn.parentElement && !navBtn.parentElement.hidden)
      .map(({ def }) => def.id);
    if (ids[n - 1]) show(ids[n - 1], true);
  });

  // ↑/↓ move between tabs while the sidebar has focus.
  nav.addEventListener('keydown', (e) => {
    if (!current) return;
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const ids = [...views.values()].filter(({ navBtn }) => navBtn.parentElement && !navBtn.parentElement.hidden)
      .map(({ def }) => def.id);
    if (!ids.length) return;
    const i = ids.indexOf(current.def.id) + (e.key === 'ArrowDown' ? 1 : -1);
    const next = ids[(i + ids.length) % ids.length];
    show(next, true);
    views.get(next).navBtn.focus();
  });

  // Relative times ("2 min ago") age without a state push. A hidden window keeps the latest
  // state and paints it when shown, as Direct does: a closed window is not redrawn every 15 s.
  setInterval(() => UI.state && current && document.visibilityState !== 'hidden' && renderPage(current, UI.state), 15000);
  function reportVisibility() {
    const hidden = document.visibilityState === 'hidden';
    UI.deviceParts?.setDirectVisibility?.(hidden);
    api.pageVisible?.(!hidden);
    if (hidden) return void UI.deviceParts?.invalidatePhoneAssets?.();
    if (UI.state) render(UI.state);
  }
  document.addEventListener('visibilitychange', reportVisibility);
  reportVisibility();

  api.onState(render);
  // The ping numbers alone (mac/rtt-send.js): no state build, no page render, just the texts.
  api.onRtt?.((m) => {
    const s = UI.state;
    if (!s || document.visibilityState === 'hidden') return;
    if (s.client && s.client.id === m.id) s.client.rttMs = m.client;
    const dev = (s.peers || []).find((x) => x.id === m.id);
    if (dev) dev.rtt = m.client;
    if (s.phone && s.phone.connected && (!m.id || s.phone.connected.id === m.id)) s.phone.connected.rttMs = m.phone;
    if (m.lane != null && s.engines && s.engines.input) s.engines.input.rttMs = m.lane;
    UI.paintRtt?.(s);
  });
  api.getState().then((s) => {
    const saved = s.ui && s.ui.tab;
    show(saved === 'display' ? 'share' : saved || 'connection', false, s); // 'display' = before the split
    if (window.Tour) Tour.maybe(s); // new here: the tour, once; after an update: What's new (shared/ui-tour.js)
    render(s);
    pageQueue?.schedule(later);
  });
})();
