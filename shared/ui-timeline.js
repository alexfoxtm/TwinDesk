// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Activity (Mac, Windows and Linux, one-to-one and Multi-device): clipboard, notifications, files
// and calls already in this window's state, newest first. Nothing is fetched. Kept history is opened
// only when this page is actually on screen (the same rule as shared/ui-history.js).
'use strict';

// The page's own switch (at the top): off, the page reads nothing and lists nothing, and Keep history
// isn't opened for it. Activity keeps nothing of its own, so its switch is this window's (localStorage).
const activityStoreKey = 'td.activity.on';
let activityOn = true;
try { activityOn = localStorage.getItem(activityStoreKey) !== '0'; } catch (_) { /* storage is optional */ }
let repaintActivity = () => {};

UI.tab({
  id: 'activity',
  group: 'Share',
  order: 39,
  icon: 'activity',
  title: I18n.t('Activity'),
  desc: I18n.t('Clipboard, notifications, files and calls, newest first.'),
  color: 'linear-gradient(#bf5af2, #5e5ce6)',
  master: {
    label: I18n.t('Keep history'),
    get: () => activityOn,
    set: (v) => {
      activityOn = v;
      try { localStorage.setItem(activityStoreKey, v ? '1' : '0'); } catch (_) { /* keep the in-window state */ }
      repaintActivity();
    },
  },
  build(body, page) {
    const TL = window.TDTimeline;
    const { el, api } = UI;
    const t = (s, v) => I18n.t(s, v);
    const asked = { clip: false, notifs: false };
    let category = 'all';
    let query = '';
    let lastKey = '';
    let lastBucket = -1;
    let rows = []; // the shown rows' descriptions, for ageing their times in place

    const search = el('input', {
      type: 'search', class: 'tl-search',
      attrs: { placeholder: t('Search activity'), 'aria-label': t('Search activity'), autocomplete: 'off', spellcheck: 'false' },
    });
    const chips = {};
    const CATS = [['all', 'All'], ['clip', 'Clipboard'], ['notif', 'Notifications'], ['file', 'Files'], ['call', 'Calls']];
    const chipRow = el('div', { class: 'tl-chips', attrs: { role: 'radiogroup', 'aria-label': t('Activity') } });
    for (const [id, label] of CATS) {
      const count = el('span', { class: 'tl-count', attrs: { 'data-literal': '' }, text: '0' });
      const b = el('button', { type: 'button', attrs: { role: 'radio', 'aria-checked': id === 'all' ? 'true' : 'false' } }, [
        el('span', { text: t(label) }), ' ', count,
      ]);
      b.onclick = () => { category = id; paint(); };
      chips[id] = { b, count };
      chipRow.append(b);
    }
    // Roving focus over the filter chips: one tab stop. Arrows and Home/End move focus and
    // the tab stop only; a chip filters on its own click, so Enter and Space keep their
    // native activation. Direction is read from the rendered group, so an RTL page swaps
    // Left and Right. The checked chip is the stop while focus is outside the group.
    const chipButtons = CATS.map(([id]) => chips[id].b);
    const usableChip = (i) => i >= 0 && i < chipButtons.length && !chipButtons[i].disabled && !chipButtons[i].hidden;
    const checkedChip = () => chipButtons.findIndex((b) => b.getAttribute('aria-checked') === 'true');
    const focusedChip = () => chipButtons.findIndex((b) => b === chipRow.ownerDocument.activeElement);
    const firstChip = () => chipButtons.findIndex((_, i) => usableChip(i));
    const lastChip = () => { for (let i = chipButtons.length - 1; i >= 0; i--) if (usableChip(i)) return i; return -1; };
    function setChipStop(i) {
      for (let j = 0; j < chipButtons.length; j++) chipButtons[j].tabIndex = j === i ? 0 : -1;
    }
    function stopOutsideChips() {
      let i = checkedChip();
      if (!usableChip(i)) i = firstChip();
      setChipStop(i);
    }
    function refreshChipStop() {
      const i = focusedChip();
      if (usableChip(i)) setChipStop(i); else stopOutsideChips();
    }
    function goToChip(i) { if (usableChip(i)) chipButtons[i].focus(); }
    function moveChip(from, step) {
      for (let n = 0; n < chipButtons.length; n++) {
        const i = (from + step * (n + 1) + chipButtons.length * (n + 1)) % chipButtons.length;
        if (usableChip(i)) return goToChip(i);
      }
    }
    chipButtons.forEach((b, i) => {
      b.onkeydown = (e) => {
        if (e.altKey || e.ctrlKey || e.metaKey) return;
        const rtl = typeof getComputedStyle === 'function' && getComputedStyle(chipRow).direction === 'rtl';
        if (e.key === 'ArrowRight') moveChip(i, rtl ? -1 : 1);
        else if (e.key === 'ArrowLeft') moveChip(i, rtl ? 1 : -1);
        else if (e.key === 'ArrowDown') moveChip(i, 1);
        else if (e.key === 'ArrowUp') moveChip(i, -1);
        else if (e.key === 'Home') goToChip(firstChip());
        else if (e.key === 'End') goToChip(lastChip());
        else return; // Enter, Space and Tab keep their native behaviour
        e.preventDefault();
      };
      b.onfocus = refreshChipStop;
      // On blur, relatedTarget says where focus went; activeElement may still be this chip.
      b.onblur = (e) => {
        const to = e && e.relatedTarget;
        const i = to ? chipButtons.indexOf(to) : -1;
        if (usableChip(i)) setChipStop(i); else stopOutsideChips();
      };
    });
    stopOutsideChips();
    const bar = el('div', { class: 'tl-bar' }, [search, chipRow]);
    const list = el('div', { class: 'history tl-list' });
    const empty = el('div', { class: 'tl-empty', text: t('No activity yet') });
    const card = UI.card('', [bar, list, empty]);
    body.append(card);

    // oninput, not a listener added later: a state push never rebuilds this input, so the caret stays.
    search.oninput = () => {
      query = search.value;
      paint();
    };

    const KIND = { clip: 'Clipboard', notif: 'Notifications', file: 'Files', call: 'Calls' };
    const CALL = { in: 'Incoming', out: 'Outgoing', missed: 'Missed', rejected: 'Declined', blocked: 'Blocked', voicemail: 'Voicemail', ringing: 'Incoming', offhook: 'On a call' };
    // Finder, Windows Explorer, otherwise the file manager. Never a path in the label.
    const revealLabel = () => {
      const p = (typeof navigator !== 'undefined' && navigator.platform) || '';
      return /Mac/.test(p) ? 'Show in Finder' : /Win/.test(p) ? 'Show in Explorer' : 'Show in folder';
    };

    function shown() {
      return !!(page && page.isConnected && page.hidden === false && page.offsetParent !== null);
    }

    // Keep history: the keychain is read only while this page is open, once a session.
    function maybeUnlock(s) {
      const h = s && s.history;
      if (!h || h.save !== true) { asked.clip = false; asked.notifs = false; return; }
      if (!h.open || !shown()) return;
      for (const what of ['clip', 'notifs']) {
        if (h.open[what] || asked[what]) continue;
        asked[what] = true;
        if (api && typeof api.history === 'function') api.history({ do: 'unlock', what });
      }
    }

    function titleOf(it) {
      const m = it.meta || {};
      if (it.kind === 'clip' && m.image) {
        const label = t(m.shot ? 'Screenshot' : 'Picture');
        return m.w && m.h ? `${label} · ${m.w} × ${m.h}` : label;
      }
      if (it.kind === 'clip' && m.blank) return t('(whitespace)');
      if (it.kind === 'file' && !it.title && m.files) return t(m.files === 1 ? '{count} file' : '{count} files', { count: m.files });
      if (it.kind === 'call' && !it.title) return t('Unknown number');
      if (it.kind === 'notif') return [it.title, it.subtitle, it.body].filter(Boolean).join(' — ');
      return it.title || it.body || it.subtitle || '';
    }

    function literalTitle(it) {
      const m = it.meta || {};
      if (it.kind === 'clip') return !(m.image || m.blank);
      if (it.kind === 'file') return !!(it.title || (!m.files && (it.body || it.subtitle)));
      if (it.kind === 'call') return !!it.title;
      return true;
    }

    function extraLabel(it) {
      const m = it.meta || {};
      if (it.kind === 'call') {
        if (m.live && m.dir === 'out') return t('Calling');
        if (m.live) return t(m.type === 'ringing' ? 'Incoming' : 'On a call');
        if (m.missed || m.type === 'missed') return t('Missed');
        if (CALL[m.type]) return t(CALL[m.type]);
        if (m.dir === 'out') return t('Outgoing');
        if (m.dir === 'in') return t('Incoming');
        return '';
      }
      if (it.kind === 'file') {
        if (m.waiting) return t(m.state === 'paused' ? 'Paused' : 'Waiting to send');
        if (m.ok === false) return t('Failed');
        if (m.dir === 'out') return t('Sent');
        return '';
      }
      if (m.dir === 'out') return t('Sent');
      return '';
    }

    function literalDetail(it) {
      const m = it.meta || {};
      if (it.kind === 'file') return it.path || it.subtitle || it.peer || (m.ok === false ? it.body : '');
      if (it.kind === 'call') return it.body && it.body !== it.title ? it.body : '';
      if (it.peer && it.peer !== it.title) return it.peer;
      return '';
    }

    function copyItem(it) {
      if (!api) return;
      const m = it.meta || {};
      // File labels can be copied literally. Clipboard text is only a preview,
      // so it must resolve to a complete history row even after the list changes.
      if (it.kind === 'clip' && !m.file) {
        const hist = UI.state?.clipboard?.history;
        if (m.copy === false || typeof api.copyHistory !== 'function' || !Array.isArray(hist)) return;
        if (!Number.isSafeInteger(m.historyId)) return;
        const h = hist.find((row) => row?.historyId === m.historyId);
        if (h && (m.image ? h.image?.copy : !h.image && !h.truncated)) api.copyHistory({ id: m.historyId });
        return;
      }
      const text = it.copyText;
      if (typeof text !== 'string' || !text) return;
      if (typeof api.copyLiteral === 'function') api.copyLiteral(text);
      else if (typeof api.copyText === 'function' && text.length < 200) api.copyText(text);
    }

    // A row's content apart from its relative time: what must be equal for the 15 s repaint to
    // age the time in place instead of rebuilding the row. A change to any of it rebuilds.
    const whenOf = (at) => (typeof UI.ago === 'function' ? UI.ago(at) : '');
    function describe(it) {
      const m = it.meta || {};
      return {
        it,
        kind: it.kind,
        // The device it came from: two peers can post one id at one time with equal visible fields.
        origin: m.origin || '',
        title: titleOf(it),
        literal: literalTitle(it),
        extra: extraLabel(it),
        detail: literalDetail(it),
        canCopy: it.kind !== 'file' && m.copy !== false && ((it.kind === 'clip' && m.image) || (typeof it.copyText === 'string' && it.copyText.length > 0)),
        canReveal: it.kind === 'file' && !!it.path && m.dir === 'in' && m.ok !== false,
        timeEl: null,
      };
    }
    // Compare the fields a row shows without building two key arrays per row: equal means the
    // node, its buttons and their state stay, and only the item behind them is refreshed.
    const sameKey = (a, b) => a.it.id === b.it.id && a.origin === b.origin && a.kind === b.kind && a.title === b.title
      && a.literal === b.literal && a.extra === b.extra && a.detail === b.detail
      && a.canCopy === b.canCopy && a.canReveal === b.canReveal;
    // Bring the shown rows to `next` without rebuilding a row whose description is unchanged:
    // its node, its buttons, their state and focus stay. On an equal key every described field
    // is already equal, so only `it` is refreshed: the Copy button closes over the descriptor
    // and reads `it`, so a suffix past the preview stays current. The time is aged when the clock
    // moved. A row whose visible fields or actions changed is replaced.
    function sync(next, age) {
      for (let i = 0; i < next.length; i++) {
        const d = rows[i], n = next[i];
        if (sameKey(d, n)) {
          d.it = n.it;
          if (age) setTime(d);
        } else {
          const action = focusedAction(list.children[i]);
          list.replaceChild(rowOf(n), list.children[i]);
          rows[i] = n;
          // Only the same item and the same action get focus back: never another row, never another
          // control of this one, and never another peer's item that shares the id. The origin must
          // be unchanged, and the id must be unique within that origin: a second phone posting the
          // same id keeps its own row and must not block this one's focus.
          if (action && d && d.it.id === n.it.id && d.origin === n.origin && uniqueId(next, n.it.id, n.origin)) {
            focusAction(list.children[i], action);
          }
        }
      }
    }
    // Counted rather than filtered so a replacement allocates no array. A row counts only when
    // both its id and its origin match: two phones' rows for one id are told apart by origin.
    function uniqueId(next, id, origin) {
      let seen = 0;
      for (const row of next) {
        if (row.it.id !== id || row.origin !== origin) continue;
        if (++seen > 1) return false;
      }
      return seen === 1;
    }
    // The action of the focused control when it belongs to `row`, else ''. Buttons carry their
    // action so a rebuilt row can find that same action again.
    function focusedAction(row) {
      const active = list.ownerDocument && list.ownerDocument.activeElement;
      if (!active || !row || typeof row.contains !== 'function' || !row.contains(active)) return '';
      return (active.getAttribute && active.getAttribute('data-action')) || '';
    }
    function focusAction(row, action) {
      if (!action) return;
      for (const child of row.children) {
        if (child.getAttribute && child.getAttribute('data-action') === action) {
          if (typeof child.focus === 'function') child.focus({ preventScroll: true });
          return;
        }
      }
    }
    function setTime(d) {
      if (!d.timeEl) return;
      const when = whenOf(d.it.at);
      const text = when ? ' · ' + when : '';
      if (d.timeEl.textContent !== text) d.timeEl.textContent = text;
    }
    function actionButton(action, label, onClick) {
      const b = UI.button(label, onClick, 'small');
      b.setAttribute('data-action', action);
      return b;
    }
    function rowOf(d) {
      const titleEl = el('div', { class: 'hist-preview selectable', text: d.title });
      if (d.literal) titleEl.setAttribute('data-literal', '');
      const bits = [el('span', { text: t(KIND[d.kind] || 'Activity') })];
      if (d.extra) bits.push(el('span', { text: ' · ' + d.extra }));
      if (d.detail) bits.push(el('span', { attrs: { 'data-literal': '' }, text: ' · ' + d.detail }));
      const when = whenOf(d.it.at);
      if (when) {
        d.timeEl = el('span', { text: ' · ' + when });
        bits.push(d.timeEl);
      }
      return el('div', { class: 'hist-item' }, [
        el('span', { class: `tl-kind ${d.kind}`, attrs: { 'aria-hidden': 'true' } }, [UI.icon(d.kind === 'notif' ? 'bell' : d.kind === 'call' ? 'call' : d.kind === 'file' ? 'files' : 'clipboard')]),
        el('div', { class: 'hist-text' }, [titleEl, el('div', { class: 'hint' }, bits)]),
        d.canCopy ? actionButton('copy', t('Copy'), () => copyItem(d.it)) : null,
        d.canReveal ? actionButton('reveal', t(revealLabel()), () => TL.revealItem(d.it, UI.state, api)) : null,
      ]);
    }

    const offNote = el('div', { class: 'tl-empty', text: t('Activity is off: nothing is read or listed. Turn it on with the switch at the top.') });
    body.append(offNote);
    function paint() {
      const on = activityOn;
      if (offNote.hidden !== on) offNote.hidden = on;
      if (card.hidden !== !on) card.hidden = !on;
      page?.classList?.toggle('off', !on);
      if (!on) { list.replaceChildren(); lastKey = ''; lastBucket = -1; rows = []; return; }
      if (!TL) return;
      const items = TL.build(UI.state || {});
      const c = TL.counts(items, query.trim());
      for (const [id] of CATS) {
        const count = String(c[id] || 0);
        if (chips[id].count.textContent !== count) chips[id].count.textContent = count;
        if (chips[id].b.classList.contains('on') !== (id === category)) chips[id].b.classList.toggle('on', id === category);
        const checked = id === category ? 'true' : 'false';
        if (chips[id].b.getAttribute('aria-checked') !== checked) chips[id].b.setAttribute('aria-checked', checked);
      }
      refreshChipStop();
      const q = query.trim();
      const shownItems = TL.filter(items, { category, query: q }).slice(0, 400);
      const key = JSON.stringify([category, q,
        shownItems.map((it) => [it.id, it.at, it.meta.state, it.meta.copy, it.meta.historyId])]);
      const none = !shownItems.length;
      if (empty.hidden !== !none) empty.hidden = !none;
      if (list.hidden !== none) list.hidden = none;
      if (none) empty.textContent = !q && category === 'all' && !items.length ? t('No activity yet') : t('No matching items');
      const bucket = Math.floor(Date.now() / 15000);
      if (key === lastKey && rows.length === shownItems.length) {
        // The paint key covers id, time and a few meta fields, not everything a row shows or
        // does: a title, a detail, a path, or whether Copy exists can change under it. Describe
        // the rows and keep each unchanged one; a suffix past the preview only refreshes Copy,
        // a visible edit rebuilds that row.
        const moved = bucket !== lastBucket;
        lastBucket = bucket;
        sync(shownItems.map(describe), moved);
        return;
      }
      lastKey = key;
      lastBucket = bucket;
      rows = shownItems.map(describe);
      list.replaceChildren(...rows.map(rowOf));
    }

    repaintActivity = () => { if (activityOn) maybeUnlock(UI.state); paint(); };
    paint();
    return (s) => {
      UI.state = s;
      if (activityOn) maybeUnlock(s);
      paint();
    };
  },
});
