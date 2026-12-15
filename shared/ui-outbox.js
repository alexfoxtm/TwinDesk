// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Files waiting to go (shared/outbox.js) on the File Sharing page (Mac, Windows, Linux): what was
// sent while nothing was connected, paused or cut off, with Resume and Remove, and how long it's kept.
//   const box = UI.outboxCard(api); body.append(box.card); box.update(s.files);
// api: setFiles({outboxHours}), resumeSend(id), forgetSend(id). files.outbox: [{id, state, name, files,
// peerName, at}]; files.outboxHours.
'use strict';

(function () {
  // Two entries that read the same (one file name twice, two "2 items") would give their
  // Resume the same accessible name. A duplicate gets its place among the paused entries, in
  // list order. A real name can already end like an ordinal (a file named "same (1 of 2)"), so
  // if two final labels still match, every paused entry is numbered by its place among all of
  // them instead. A screen reader collapses runs of whitespace, so "a  b" and "a b" read the
  // same: matching uses a trimmed, run-collapsed key, while each label is still emitted as it
  // came. Either way it is stable across redraws, and only a number, never a path or an id.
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
    const keep = UI.select([
      { value: 0, label: t('Off') }, { value: 1, label: t('1 hour') }, { value: 24, label: t('1 day') }, { value: 168, label: t('1 week') },
    ], (v) => api.setFiles({ outboxHours: Number(v) }));
    const keepRow = UI.row(t('Keep files to send'), t('Sent while the other device isn’t connected, or cut off: they go when it’s back'), [keep.el || keep], { literalHint: true });
    const list = el('div', { class: 'history' });
    const card = UI.card(t('Waiting to send'), [list, keepRow], { cls: 'keep-on' });
    let key = '';

    const update = (f) => {
      if (!f) return;
      keep.set(f.outboxHours === undefined ? 24 : f.outboxHours);
      const box = Array.isArray(f.outbox) ? f.outbox : [];
      const k = JSON.stringify(box) + Math.floor(Date.now() / 60000);
      if (k === key) return;
      key = k;
      list.hidden = !box.length;
      // A redraw rebuilds the rows: keep the keyboard focus on the Resume button of the same
      // entry, and never move it to another transfer when that entry is gone.
      const wasOn = document.activeElement && document.activeElement.dataset ? document.activeElement.dataset.resumeSend : '';
      const resumes = new Map();
      const fileOf = (e) => e.name || t(e.files === 1 ? '{count} file' : '{count} files', { count: e.files });
      // Two rows can read the same, so each Resume's accessible name adds its place when it does.
      const paused = box.filter((e) => e.state === 'paused');
      const pausedLabels = ordinalLabels(paused.map(fileOf), t);
      const labelOf = new Map(paused.map((e, i) => [e.id, pausedLabels[i]]));
      list.replaceChildren(...box.map((e) => {
        const resume = e.state === 'paused' ? UI.button(t('Resume'), () => api.resumeSend(e.id), 'small') : null;
        if (resume) {
          // Every Resume reads the same; the entry's file (or its place among equal ones) names it.
          resume.setAttribute('aria-label', `${t('Resume')}: ${labelOf.get(e.id) || fileOf(e)}`);
          resume.dataset.resumeSend = e.id;
          resumes.set(e.id, resume);
        }
        return el('div', { class: 'hist-item' }, [
          el('span', { class: 'hist-dir out' }, [UI.icon('up')]),
          el('div', { class: 'hist-text' }, [
            el('div', { class: 'hist-preview', text: fileOf(e) }),
            el('div', { class: 'hint', text: `${e.state === 'paused' ? t('Paused') : t('Waiting for {device}', { device: e.peerName || t('the other device') })}, ${UI.ago(e.at)}` }),
          ]),
          resume,
          UI.button(t('Remove'), () => api.forgetSend(e.id), 'small'),
        ]);
      }));
      if (wasOn && resumes.has(wasOn)) resumes.get(wasOn).focus({ preventScroll: true });
    };
    return { card, update };
  };
})();
