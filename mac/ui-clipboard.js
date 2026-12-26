// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Clipboard tab: directions, when to sync, privacy and limits, Recent as a table.
'use strict';

UI.tab({
  id: 'clipboard',
  group: 'Share',
  order: 40,
  title: I18n.t('Clipboard'),
  desc: I18n.t('Copy on one computer, paste on the other.'),
  color: 'linear-gradient(#64d2ff, #30b0c7)',
  featureArt: false, // no introduction card over the controls (HIG 5.1)
  master: { label: I18n.t('Share clipboard'), get: (s) => s.clipboard && s.clipboard.enabled, set: (v) => UI.api.setClipboard({ enabled: v }) },
  badge: (s) => (s.clipboard && s.clipboard.enabled ? 'on' : ''),
  build(body, page) {
    const { el, api } = UI;
    const set = (partial) => api.setClipboard(partial);
    const t = (text, vars) => I18n.t(text, vars);

    const peerNote = UI.note('warn', '', { literal: true });
    const skipNote = UI.note('info', '', { literal: true });
    // Universal Clipboard (Handoff) reads the same clipboard and can hold up a read here (#364).
    const handoffNote = UI.note('info', '', { literal: true });
    const send = UI.switch((v) => set({ send: v }), { label: t('Send') });
    const receive = UI.switch((v) => set({ receive: v }), { label: t('Receive') });
    const mode = UI.segmented([
      { value: 'switch', label: t('When you switch') },
      { value: 'instant', label: t('Instantly') },
    ], (v) => set({ mode: v }));
    mode.el.setAttribute('aria-label', t('Sync')); // the row's label, as the group's name
    const modeRow = UI.row(t('Sync'), '', [mode]);
    const concealed = UI.switch((v) => set({ skipConcealed: v }), { label: t('Skip passwords') });
    // The apps whose copies stay here (mac/skip-apps.js): bundle ids, comma separated.
    const skipApps = UI.el('input', { type: 'text', class: 'skip-apps', placeholder: 'com.example.app, com.example.other', spellcheck: false });
    let skipDirty = false;
    skipApps.oninput = () => { skipDirty = true; };
    skipApps.onchange = () => {
      const list = skipApps.value.split(',').map((x) => x.trim()).filter(Boolean);
      skipDirty = false;
      set({ skipApps: list });
    };
    const maxKB = UI.select([
      { value: 16, label: '16 KB' }, { value: 64, label: '64 KB' }, { value: 256, label: '256 KB' },
    ], (v) => set({ maxKB: Number(v) }));
    // Pictures (clipimage.js): screenshots put on the clipboard among them. Not in Multi-device yet.
    const pictures = UI.switch((v) => set({ images: v }), { label: t('Pictures') });
    const picturesRow = UI.row(t('Pictures'), '', [pictures], { literalHint: true });
    // Text only: pictures have their own limit (10 MB).
    const maxKBRow = UI.row(t('Largest text'), '', [maxKB]);
    const historySize = UI.select([
      { value: 0, label: t('Off') }, { value: 10, label: t('10 items') }, { value: 20, label: t('20 items') },
      { value: 50, label: t('50 items') }, { value: 100, label: t('100 items') },
    ], (v) => set({ historySize: Number(v) }));

    // While away (shared/clipqueue.js): copies made with the other device gone go to its Recent
    // when it's back; only live copies change what it pastes, unless Put the latest is on there.
    const queue = UI.switch((v) => set({ queue: v }), { label: t('Queue copies while away') });
    const queueRow = UI.row(t('Queue copies while away'), '', [queue]);
    const latest = UI.switch((v) => set({ queueLatest: v }), { label: t('Put the latest on the clipboard') });
    const latestRow = UI.row(t('Put the latest on the clipboard'), t('When queued copies arrive here, the newest one is pasted next'), [latest]);
    const awayCard = UI.card(t('While away'), [queueRow, latestRow]);

    // Recent's rules (mac/clipboard-history.js): paused, nothing listed; the same copy again moves up or stays.
    const paused = UI.switch((v) => set({ historyPaused: v }), { label: t('Pause Recent') });
    const pausedRow = UI.row(t('Pause Recent'), t('Copies still go across, they aren’t listed meanwhile'), [paused]);
    const toTop = UI.switch((v) => set({ historyToTop: v }), { label: t('Move a copied item to the top') });
    const toTopRow = UI.row(t('Move a copied item to the top'), t('Off: the same copy again stays where it was. Pinned items always stay'), [toTop]);
    const recentRow = UI.row(t('Recent items'), t('Never saved to disk'), [historySize]);
    const hist = UI.historyCard('clip');
    const grid = window.MeshMatrix ? MeshMatrix.create({ feature: 'clipboard', toggle: (id, f, dir, on) => api.setConsent(id, f, dir, on) }) : null;

    const feed = UI.feedPage(body, {
      kind: 'clip', feature: 'clipboard',
      pinClip: api.pinHistory,
      flat: (s) => ({ out: !!(s.clipboard && s.clipboard.send), in: !!(s.clipboard && s.clipboard.receive) }),
      setFlat: (dir, on) => set(dir === 'out' ? { send: on } : { receive: on }),
      shareLabel: t('Share this device’s clipboard'), receiveLabel: t('Receive the other devices’ clipboard'),
      shareWith: t('Share the clipboard with'), receiveFrom: t('Receive the clipboard from'),
      grid: grid ? { el: grid.el, render: (s) => grid.render(s.matrix) } : null,
      settings: [peerNote,
        UI.card(t('Options'), [
          modeRow,
          picturesRow,
          UI.row(t('Skip passwords'), t('From password managers'), [concealed]),
          UI.row(t('Skip these apps'), '', [skipApps]),
          maxKBRow,
          recentRow,
          pausedRow,
          toTopRow,
        ]),
        awayCard,
        skipNote, handoffNote, hist.el],
    });

    // HIG 5.2: the page's master switch keeps its place in the shell but moves into a labelled row,
    // the first one on the page. `page` is the page section the shell passes to build(), so the
    // switch is found in its header. Its aria-label goes so the row's visible label names it.
    const headEl = page && page.querySelector ? page.querySelector('.page-head') : null;
    const masterSwitch = headEl && headEl.querySelector ? headEl.querySelector('.switch') : null;
    if (masterSwitch) {
      const holder = masterSwitch.parentNode;
      if (holder && holder.removeChild) holder.removeChild(masterSwitch);
      // The Mesh shell wraps a labelled master in .controls; an empty one is left over.
      if (holder && holder.classList && holder.classList.contains('controls') && !holder.children.length && holder.parentNode) holder.parentNode.removeChild(holder);
      if (masterSwitch.removeAttribute) masterSwitch.removeAttribute('aria-label');
      body.prepend(UI.card('', [UI.row(t('Share clipboard'), '', [masterSwitch])], { cls: 'keep-on' }));
    }

    // ---- Recent as a table (HIG 5.3) ----
    // Rows are newest first. ↑/↓ (Home/End) select, Return opens (or copies), ⌘C copies,
    // ⌫ removes, and a context menu (or the Actions buttons) holds the rest.
    const table = el('div', { class: 'clip-table', attrs: { role: 'grid', 'aria-label': t('Recent'), 'aria-multiselectable': 'false' } });
    const head = el('div', { class: 'clip-tr clip-thead', attrs: { role: 'row' } });
    const rowsEl = el('div', { class: 'clip-rows', attrs: { role: 'rowgroup' } });
    const heads = {};
    let sort = { key: 'at', dir: -1 };
    let selectedId = null;
    let orderIds = [];
    let rowsById = new Map();
    let menuEl = null;
    let paintedSort = null;

    const copyable = (h) => !!(h && (h.image ? h.image.copy : !h.truncated));
    const openKind = (h) => {
      if (!h || h.image || h.truncated || h.clipped || !api.openClip) return '';
      if (typeof window === 'undefined' || !window.ClipAct) return '';
      const a = window.ClipAct.of(h.text);
      return a ? a.kind || 'link' : '';
    };
    const openLabel = (kind) => t({ link: 'Open', mail: 'Email', call: 'Call' }[kind] || 'Open');
    const whoLabel = (h, peerName) => (UI.clipRecipientLabel ? UI.clipRecipientLabel(h, peerName) : (h.from || ''));
    const previewOf = (h) => (h.image
      ? `${t(h.image.shot ? 'Screenshot' : 'Picture')}, ${h.image.w} × ${h.image.h}`
      : ((h.text || '').trim() || t('(whitespace)')));
    const dateTitle = (at) => { try { return new Date(at).toLocaleString(); } catch (e) { return ''; } };

    function headerFor(key, label) {
      const button = el('button', { class: 'clip-sort', text: label });
      button.onclick = () => {
        sort = { key, dir: sort.key === key ? -sort.dir : key === 'at' ? -1 : 1 };
        if (UI.state) paintTable(UI.state);
      };
      const th = el('div', { class: `clip-th clip-${key}`, attrs: { role: 'columnheader', 'aria-sort': 'none' } }, [button]);
      heads[key] = th;
      return th;
    }
    head.append(
      headerFor('from', t('From')),
      headerFor('text', t('Text')),
      headerFor('size', t('Size')),
      el('div', { class: 'clip-th clip-acts-head', attrs: { role: 'columnheader', 'aria-label': t('Actions') } }),
    );
    table.append(head, rowsEl);

    // Hide the bubble list before the feed's first paint so it needn't build a second copy.
    const bubbles = typeof body.querySelector === 'function' ? body.querySelector('.hub-bubbles') : null;
    if (bubbles && bubbles.parentNode) {
      bubbles.hidden = true;
      bubbles.parentNode.append(table);
    }

    function sorted(items, peerName) {
      const list = items.slice();
      // Format each recipient once per sort, including translated multi-device lists.
      const labels = sort.key === 'from' ? new Map(items.map((h) => [h, whoLabel(h, peerName)])) : null;
      const text = (h) => (labels ? labels.get(h) : h.image ? previewOf(h) : (h.text || ''));
      list.sort((a, b) => {
        let x;
        let y;
        if (sort.key === 'size') { x = a.size || 0; y = b.size || 0; }
        else if (sort.key === 'at') { x = a.at || 0; y = b.at || 0; }
        else { x = text(a); y = text(b); }
        if (typeof x === 'string') return sort.dir * x.localeCompare(y, I18n.locale || undefined);
        return sort.dir * (x - y);
      });
      return list;
    }

    function actButton(action, label, fn) {
      const b = UI.button(label, () => {}, 'small');
      b.dataset.clipAction = action;
      b.onclick = (e) => {
        if (e && e.stopPropagation) e.stopPropagation();
        fn();
      };
      return b;
    }

    function rowFor(h, peerName, pinLimit) {
      const id = h.historyId;
      const row = el('div', {
        class: `clip-tr clip-row${h.pinned ? ' pinned' : ''}`,
        attrs: { role: 'row', 'aria-selected': String(id === selectedId), tabindex: id === selectedId ? '0' : '-1' },
      });
      row.dataset.clipRow = String(id);
      // A text clip can have no size: the cell still needs a name VoiceOver can read (#260).
      const sizeAttrs = h.size ? { role: 'gridcell' } : { role: 'gridcell', 'aria-label': t('No size') };
      row.append(
        el('div', { class: 'clip-td clip-from', attrs: { role: 'gridcell' } }, [
          el('span', { class: 'clip-who', text: whoLabel(h, peerName) }),
          el('span', { class: 'clip-when', text: (UI.ago && UI.ago(h.at)) || '', title: dateTitle(h.at) }),
        ]),
        el('div', { class: `clip-td clip-text${h.image ? ' hint' : ''}`, attrs: { role: 'gridcell' } }, [
          h.pinned ? el('span', { class: 'clip-pin pill muted', text: t('Pin') }) : null,
          el('span', { class: 'clip-preview', text: previewOf(h) }),
        ]),
        el('div', { class: 'clip-td clip-size', attrs: sizeAttrs, text: h.size ? UI.bytes(h.size) : '—' }),
      );
      const acts = el('div', { class: 'clip-td clip-acts', attrs: { role: 'gridcell' } });
      const kind = openKind(h);
      if (kind) acts.append(actButton('open', openLabel(kind), () => api.openClip({ id })));
      if (copyable(h)) acts.append(actButton('copy', t('Copy'), () => api.copyHistory({ id })));
      if (api.pinHistory) {
        const pin = actButton('pin', t(h.pinned ? 'Unpin' : 'Pin'), () => api.pinHistory({ id, pinned: !h.pinned }));
        pin.disabled = !h.pinned && pinLimit;
        acts.append(pin);
      }
      row.append(acts);
      row.onclick = (e) => { if (e && e.target && e.target.closest && e.target.closest('button')) return; select(id); };
      row.ondblclick = (e) => {
        if (e && e.target && e.target.closest && e.target.closest('button')) return;
        if (copyable(h)) api.copyHistory({ id });
      };
      row.oncontextmenu = (e) => {
        if (e && e.preventDefault) e.preventDefault();
        select(id, false);
        openMenu(h, pinLimit, e);
      };
      return row;
    }

    function markSelected(id, on) {
      const row = rowsById.get(id)?.row;
      if (!row) return;
      row.setAttribute('aria-selected', String(on));
      row.setAttribute('tabindex', on ? '0' : '-1');
    }

    function select(id, focus = true) {
      if (id !== selectedId) {
        markSelected(selectedId, false);
        selectedId = id;
        markSelected(id, true);
      }
      const row = rowsById.get(id)?.row;
      if (focus && row && row.focus) row.focus();
    }

    function updateHeads() {
      for (const [key, th] of Object.entries(heads)) {
        th.setAttribute('aria-sort', key !== sort.key ? 'none' : sort.dir === 1 ? 'ascending' : 'descending');
      }
    }

    function paintTable(s) {
      const items = (s.clipboard && s.clipboard.history) || [];
      const peerName = UI.clipRecipientLabel && UI.peer ? UI.peer(s).name : '';
      const pinLimit = !!s.clipboard?.pinLimitReached;
      const resort = paintedSort !== sort;
      let changed = resort || items.length !== rowsById.size;
      const next = new Map();
      for (const [index, h] of items.entries()) {
        const key = JSON.stringify([peerName, pinLimit, h.at, h.dir, h.from, h.to, h.text, h.size, h.pinned,
          h.image && [h.image.w, h.image.h, h.image.shot, h.image.copy], h.truncated, h.clipped]);
        const old = rowsById.get(h.historyId);
        if (old?.key === key) {
          if (old.index !== index) changed = true; // a stable sort keeps input order on ties
          old.index = index;
          const text = (UI.ago && UI.ago(h.at)) || '';
          if (old.when && old.when.textContent !== text) old.when.textContent = text;
          next.set(h.historyId, old);
        } else {
          changed = true;
          next.set(h.historyId, { key, index, item: h });
        }
      }
      if (!changed) return;
      paintedSort = sort;
      const list = sorted(items, peerName);
      orderIds = list.map((h) => h.historyId);
      const previous = selectedId;
      if (selectedId == null || !next.has(selectedId)) selectedId = orderIds.length ? orderIds[0] : null;
      const active = typeof document !== 'undefined' ? document.activeElement : null;
      const focused = active?.closest?.('.clip-row') || active;
      const keep = focused?.dataset?.clipRow;
      const nodes = list.map((h) => {
        const entry = next.get(h.historyId);
        if (!entry.row) {
          entry.row = rowFor(h, peerName, pinLimit);
          entry.when = entry.row.querySelector('.clip-when');
        }
        return entry.row;
      });
      // Remove stale rows first. Inserting at the head then leaves every surviving row attached,
      // including the focused button. A re-sort or edit can move or replace that button.
      if (resort || !rowsEl.insertBefore) rowsEl.replaceChildren(...nodes);
      else {
        for (const [id, entry] of rowsById) if (next.get(id) !== entry) entry.row.remove();
        for (const [i, row] of nodes.entries()) {
          const here = rowsEl.children[i];
          if (here !== row) rowsEl.insertBefore(row, here || null);
        }
      }
      rowsById = next;
      if (previous !== selectedId && previous != null) markSelected(selectedId, true);
      if (keep != null && document.activeElement !== active) {
        const row = rowsById.get(Number(keep))?.row;
        const action = active.dataset.clipAction;
        const button = action && row?.querySelector(`[data-clip-action="${action}"]`);
        (button && !button.disabled ? button : row)?.focus({ preventScroll: true });
      }
      table.hidden = !items.length;
      updateHeads();
    }

    function closeMenu() {
      if (!menuEl) return;
      if (menuEl.remove) menuEl.remove();
      menuEl = null;
      if (typeof document !== 'undefined' && document.removeEventListener) document.removeEventListener('pointerdown', onOutside, true);
    }
    function onOutside(e) {
      if (menuEl && e && e.target && menuEl.contains && !menuEl.contains(e.target)) closeMenu();
    }
    function menuItem(label, fn, disabled) {
      const b = el('button', { class: 'clip-menu-item', attrs: { role: 'menuitem', tabindex: '-1' }, text: label });
      b.disabled = !!disabled;
      b.onclick = () => { closeMenu(); fn(); };
      return b;
    }
    function openMenu(h, pinLimit, ev) {
      closeMenu();
      if (typeof document === 'undefined' || !document.body) return;
      const id = h.historyId;
      const items = [];
      const kind = openKind(h);
      if (kind) items.push(menuItem(openLabel(kind), () => api.openClip({ id })));
      if (copyable(h)) items.push(menuItem(t('Copy'), () => api.copyHistory({ id })));
      if (api.pinHistory) items.push(menuItem(t(h.pinned ? 'Unpin' : 'Pin'), () => api.pinHistory({ id, pinned: !h.pinned }), !h.pinned && pinLimit));
      if (api.removeHistory) items.push(menuItem(t('Remove'), () => api.removeHistory({ id })));
      if (!items.length) return;
      menuEl = el('div', { class: 'clip-menu', attrs: { role: 'menu' } }, items);
      document.body.append(menuEl);
      if (menuEl.style) {
        menuEl.style.left = `${(ev && ev.clientX) || 0}px`;
        menuEl.style.top = `${(ev && ev.clientY) || 0}px`;
      }
      if (items[0].focus) items[0].focus();
      if (document.addEventListener) document.addEventListener('pointerdown', onOutside, true);
    }

    table.onkeydown = (e) => {
      if (!e || !e.key) return;
      const h = rowsById.get(selectedId)?.item;
      const meta = e.metaKey || e.ctrlKey;
      if (meta && (e.key === 'c' || e.key === 'C')) {
        if (h && copyable(h)) { api.copyHistory({ id: selectedId }); if (e.preventDefault) e.preventDefault(); }
        return;
      }
      const at = orderIds.indexOf(selectedId);
      let next = null;
      if (e.key === 'ArrowDown') next = orderIds[Math.min(at + 1, orderIds.length - 1)];
      else if (e.key === 'ArrowUp') next = orderIds[Math.max(at - 1, 0)];
      else if (e.key === 'Home') next = orderIds[0];
      else if (e.key === 'End') next = orderIds[orderIds.length - 1];
      if (next != null) { select(next); if (e.preventDefault) e.preventDefault(); return; }
      // On a sort header or a row's own button these are that button's, not the selected clip's.
      if (['Enter', 'Backspace', 'Delete'].includes(e.key) && e.target && e.target.closest && e.target.closest('button')) return;
      if (e.key === 'Enter' && h) {
        const kind = openKind(h);
        if (kind) api.openClip({ id: selectedId });
        else if (copyable(h)) api.copyHistory({ id: selectedId });
        if (e.preventDefault) e.preventDefault();
        return;
      }
      if ((e.key === 'Backspace' || e.key === 'Delete') && h && api.removeHistory) {
        api.removeHistory({ id: selectedId });
        if (e.preventDefault) e.preventDefault();
        return;
      }
      if ((e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) && h) {
        openMenu(h, !!UI.state.clipboard?.pinLimitReached, null);
        if (e.preventDefault) e.preventDefault();
      }
    };

    return (s) => {
      const c = s.clipboard;
      hist.update(s);
      feed.render(s);
      paintTable(s);
      recentRow.setHint(s.history && s.history.save ? t('Kept encrypted, as History says') : t('Never saved to disk'));
      if (!c) return;
      send.set(c.send);
      receive.set(c.receive);
      mode.set(c.mode);
      modeRow.setHint(c.mode === 'instant' ? t('As soon as you copy') : t('When you move to the other computer'));
      if (picturesRow.hidden !== !c.imageSupport) picturesRow.hidden = !c.imageSupport;
      pictures.set(!!c.images);
      // ⇧⌘4 saves a screenshot to a file; with ⌃ it goes on the clipboard, and over.
      picturesRow.setHint(!c.images ? t('Pictures you copy and screenshots taken with ⌃⇧⌘4, up to 10 MB, both ways')
        // Multi-device: every connected device without Pictures, not only the selected one
        : c.noPictures && c.noPictures.length ? t('Turn on Pictures on {device} too (TwinDesk 2.3 or later there)', { device: c.noPictures.join(', ') })
        : !c.noPictures && s.client && !c.peerImages ? t('Turn on Pictures on {device} too (TwinDesk 2.3 or later there)', { device: s.client.name })
          : t('Pictures you copy and screenshots taken with ⌃⇧⌘4, up to 10 MB, both ways. Not over Bluetooth'));
      concealed.set(c.skipConcealed);
      if (!skipDirty) { const apps = (c.skipApps || []).join(', '); if (skipApps.value !== apps) skipApps.value = apps; }
      maxKB.set(c.maxKB);
      maxKBRow.setHint(c.imageSupport ? t('Longer text isn’t sent. Pictures: up to 10 MB') : t('Longer text isn’t sent'));
      historySize.set(c.historySize);
      paused.set(!!c.historyPaused);
      toTop.set(c.historyToTop !== false);
      const away = c.queued === undefined; // Multi-device: not yet
      if (awayCard.hidden !== away) awayCard.hidden = away;
      queue.set(c.queue !== false);
      latest.set(!!c.queueLatest);
      queueRow.setHint(c.queue === false ? t('Copies made while {name} is away aren’t kept')
        : c.queued ? t('{count} waiting for {name}: they go in its Recent, not on its clipboard', { count: c.queued })
          : t('Copies made while {name} is away go in its Recent when it’s back, not on its clipboard'));
      peerNote.set(s.client && !c.peerAccepts ? t('Turned off on {device}.', { device: s.client.name }) : '');
      const sizeSkip = /^skipped (\d+) KB \(over (\d+) KB\)$/.exec(c.lastSkip || '');
      const fileSkip = /^files aren’t sent by ⌘C: copy them with (.+), paste with (.+)$/.exec(c.lastSkip || '');
      const reason = sizeSkip ? t('skipped {size} KB (over {limit} KB)', { size: sizeSkip[1], limit: sizeSkip[2] })
        : fileSkip ? t('files aren’t sent by ⌘C: copy them with {copy}, paste with {paste}', { copy: fileSkip[1], paste: fileSkip[2] })
          : s.client && c.lastSkip === `${s.client.name} doesn’t take the clipboard` ? t('{device} doesn’t take the clipboard', { device: s.client.name }) : t(c.lastSkip || '');
      skipNote.set(c.enabled && c.lastSkip ? t('Last copy not sent: {reason}.', { reason }) : '');
      handoffNote.set(c.enabled ? t('Handoff also shares the clipboard between Apple devices. If switching or pasting stalls right after a copy, turn off Handoff on this Mac in System Settings › General › AirDrop & Handoff.') : '');
    };
  },
});
