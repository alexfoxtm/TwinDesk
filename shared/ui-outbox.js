// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Files waiting to go (shared/outbox.js) on the File Sharing page (Mac, Windows, Linux): what was
// sent while nothing was connected, paused or cut off, with Resume and Remove, and how long it's kept.
//   const box = UI.outboxCard(api); body.append(box.card); box.update(s.files);
// api: setFiles({outboxHours}), resumeSend(id), forgetSend(id). files.outbox: [{id, state, name, files,
// peerName, at}]; files.outboxHours.
'use strict';

(function () {
  // Two rows that read the same (one file name twice, two "2 items") would give their Resume
  // or Remove the same accessible name. A duplicate gets its place among the rows it is counted
  // over, in list order: the paused entries for Resume, every row for Remove. A real name can
  // already end like an ordinal (a file named "same (1 of 2)"), so if two final labels still
  // match, every row in that set is numbered by its place among all of them instead. A screen
  // reader collapses runs of whitespace, so "a  b" and "a b" read the same: matching uses a
  // trimmed, run-collapsed key, while each label is still emitted as it came. Either way it is
  // stable across redraws, and only a number, never a path or an id.
  const spokenKey = (label) => String(label).replace(/\s+/g, ' ').trim();
  const ordinalLabels = (labels, t) => {
    const keys = labels.map(spokenKey);
    const total = new Map();
    for (const k of keys) total.set(k, (total.get(k) || 0) + 1);
    const seen = new Map();
    const named = labels.map((l, i) => {
      const k = keys[i];
      if (total.get(k) < 2) return l;
      const n = (seen.get(k) || 0) + 1;
      seen.set(k, n);
      return l + t(' ({index} of {count})', { index: n, count: total.get(k) });
    });
    if (new Set(named.map(spokenKey)).size === named.length) return named;
    return labels.map((l, i) => l + t(' ({index} of {count})', { index: i + 1, count: labels.length }));
  };
  UI.outboxCard = (api) => {
    const t = (k, v) => I18n.t(k, v);
    const { el } = UI;
    const keepLabel = t('Keep files to send');
    const keep = UI.select([
      { value: 0, label: t('Off') }, { value: 1, label: t('1 hour') }, { value: 24, label: t('1 day') }, { value: 168, label: t('1 week') },
    ], (v) => api.setFiles({ outboxHours: Number(v) }));
    // UI.row's label is a plain span, not a <label> tied to this select, so nothing reached it
    // as a name. Give it the same translated label the row shows.
    (keep.el || keep).setAttribute('aria-label', keepLabel);
    const keepRow = UI.row(keepLabel, t('Sent while the other device isn’t connected, or cut off: they go when it’s back'), [keep.el || keep], { literalHint: true });
    // Waiting transfers is a table (HIG › Lists and tables): a header row, one row per entry,
    // and the keyboard on its rows (↑/↓/Home/End, Return for the row's action, ⌫ to remove,
    // ⌘C for the entry's name).
    const list = el('div', { class: 'history', attrs: { role: 'table', 'aria-label': t('Waiting to send') } });
    const head = el('div', { class: 'hist-head', attrs: { role: 'row' } }, [
      el('span', { class: 'hist-col-dir', attrs: { role: 'presentation' } }),
      el('span', { class: 'hist-col-name', attrs: { role: 'columnheader' }, text: t('Name') }),
      el('span', { class: 'hist-col-act', attrs: { role: 'columnheader' }, text: t('Actions') }),
    ]);
    const card = UI.card(t('Waiting to send'), [list, keepRow], { cls: 'keep-on' }); // the header is the table's first row
    const hintOf = (e) => `${e.state === 'paused' ? t('Paused') : t('Waiting for {device}', { device: e.peerName || t('the other device') })}, ${UI.ago(e.at)}`;
    const rowsOf = () => [...list.querySelectorAll('.hist-item')];
    const copyRow = (row) => {
      const text = row.dataset.name || '';
      if (!text) return;
      if (UI.api && typeof UI.api.copyText === 'function') UI.api.copyText(text);
      else if (typeof navigator !== 'undefined' && navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).catch(() => {});
    };
    const rowKey = (e, row) => {
      // Only the row itself: a key pressed on Resume or Remove is that button's own (Enter on
      // Remove must not click the first button, Resume).
      if (e.target && e.target !== row) return;
      if (e.altKey) return;
      if ((e.metaKey || e.ctrlKey) && String(e.key).toLowerCase() === 'c') { e.preventDefault(); copyRow(row); return; }
      const all = rowsOf();
      const i = all.indexOf(row);
      if (i < 0) return;
      if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) {
        e.preventDefault();
        const to = e.key === 'Home' ? 0 : e.key === 'End' ? all.length - 1
          : Math.min(all.length - 1, Math.max(0, i + (e.key === 'ArrowDown' ? 1 : -1)));
        const next = all[to];
        if (next) { for (const r of all) r.tabIndex = r === next ? 0 : -1; next.focus(); }
      } else if (e.key === 'Enter') {
        const b = row.querySelector('button');
        if (b) { e.preventDefault(); b.click(); }
      } else if (e.key === 'Backspace' || e.key === 'Delete') {
        const b = [...row.querySelectorAll('button')].find((x) => x.dataset && x.dataset.forgetSend);
        if (b) { e.preventDefault(); b.click(); }
      }
    };
    let key = '';
    let hints = new Map(); // entry id -> its age hint, so the header row does not shift the places

    const update = (f) => {
      if (!f) return;
      keep.set(f.outboxHours === undefined ? 24 : f.outboxHours);
      const box = Array.isArray(f.outbox) ? f.outbox : [];
      const k = JSON.stringify(box);
      if (k === key) {
        // Same entries: only an age can have changed. Refresh those hints in place, so the rows,
        // their buttons and the focus stay; a hint whose text is unchanged is not written at all.
        for (let i = 0; i < box.length; i++) {
          const text = hintOf(box[i]);
          const h = hints.get(box[i].id);
          if (h && h.textContent !== text) h.textContent = text;
        }
        return;
      }
      key = k;
      hints = new Map();
      list.hidden = !box.length;
      head.hidden = !box.length;
      // A redraw rebuilds the rows: keep the keyboard focus on the same action of the same entry,
      // and never move it to another transfer when that entry is gone.
      const focusedRow = document.activeElement && document.activeElement.closest ? document.activeElement.closest('.hist-item') : null;
      const activeRowId = focusedRow && focusedRow.dataset ? focusedRow.dataset.outboxId : '';
      const rowHadFocus = !!focusedRow && document.activeElement === focusedRow;
      const active = document.activeElement && document.activeElement.dataset;
      const wasOn = active && active.resumeSend ? ['resume', active.resumeSend] : active && active.forgetSend ? ['remove', active.forgetSend] : null;
      const resumes = new Map();
      const removes = new Map();
      const fileOf = (e) => e.name || t(e.files === 1 ? '{count} file' : '{count} files', { count: e.files });
      // Two rows can read the same, so each Resume's accessible name adds its place when it does.
      const paused = box.filter((e) => e.state === 'paused');
      const pausedLabels = ordinalLabels(paused.map(fileOf), t);
      const labelOf = new Map(paused.map((e, i) => [e.id, pausedLabels[i]]));
      // Remove is on every row, waiting or paused, so its ordinals count every row.
      const rowLabels = ordinalLabels(box.map(fileOf), t);
      const rowLabelOf = new Map(box.map((e, i) => [e.id, rowLabels[i]]));
      list.replaceChildren(head, ...box.map((e, at) => {
        const resume = e.state === 'paused' ? UI.button(t('Resume'), () => api.resumeSend(e.id), 'small') : null;
        if (resume) {
          // Every Resume reads the same; the entry's file (or its place among equal ones) names it.
          resume.setAttribute('aria-label', `${t('Resume')}: ${labelOf.get(e.id) || fileOf(e)}`);
          resume.dataset.resumeSend = e.id;
          resumes.set(e.id, resume);
        }
        const remove = UI.button(t('Remove'), () => api.forgetSend(e.id), 'small');
        // Every Remove reads the same; the row's file (or its place among equal ones) names it.
        remove.setAttribute('aria-label', t('Remove {name}', { name: rowLabelOf.get(e.id) || fileOf(e) }));
        remove.dataset.forgetSend = e.id;
        removes.set(e.id, remove);
        const hint = el('div', { class: 'hint', text: hintOf(e) });
        hints.set(e.id, hint);
        const row = el('div', { class: 'hist-item', attrs: { role: 'row' } }, [
          el('span', { class: 'hist-dir out', attrs: { role: 'cell', 'aria-hidden': 'true' } }, [UI.icon('up')]),
          el('div', { class: 'hist-text', attrs: { role: 'cell' } }, [
            el('div', { class: 'hist-preview', text: fileOf(e) }),
            hint,
          ]),
          el('span', { attrs: { role: 'cell' } }, [resume, remove].filter(Boolean)),
        ]);
        row.dataset.outboxId = e.id;
        row.dataset.name = fileOf(e);
        row.tabIndex = e.id === activeRowId || (!activeRowId && at === 0) ? 0 : -1;
        row.addEventListener('keydown', (ev) => rowKey(ev, row));
        return row;
      }));
      if (rowHadFocus) {
        const again = rowsOf().find((r) => r.dataset.outboxId === activeRowId);
        if (again) again.focus({ preventScroll: true });
      }
      if (wasOn) {
        const target = (wasOn[0] === 'resume' ? resumes : removes).get(wasOn[1]);
        if (target) target.focus({ preventScroll: true });
      }
    };
    return { card, update };
  };
})();
