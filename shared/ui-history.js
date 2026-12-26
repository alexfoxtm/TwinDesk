// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// History on the Clipboard and Notifications pages (Mac, Windows, Linux): Keep history (off at
// first) and for how long, the kept items encrypted on this computer (shared/histkeeper.js).
// UI.historyCard(what, {list}) → {el, update(state)}; what: 'clip' | 'notifs'. The kept history is
// opened (the system's safe storage read, the one time a session) when this page is first shown
// with Keep history on — never when TwinDesk starts. list: the notifications themselves too (a
// page that has no list of its own).
'use strict';

(function () {
  const t = (s, v) => I18n.t(s, v);
  UI.historyCard = function (what, { list = false } = {}) {
    const { el } = UI;
    const keep = UI.switch((v) => UI.api.history({ do: 'set', save: v }), { label: t('Keep history') });
    const daysLabel = t('Keep for');
    const days = UI.select([
      { value: '1', label: t('A day') }, { value: '7', label: t('A week') },
      { value: '30', label: t('30 days') }, { value: '365', label: t('A year') },
    ], (v) => UI.api.history({ do: 'set', days: Number(v) }));
    // UI.row's label is a plain span, not a <label> tied to this select, so nothing reached it
    // as a name. Give it the same translated label the row shows.
    (days.el || days).setAttribute('aria-label', daysLabel);
    const keepRow = UI.row(t('Keep history'), '', [keep.el]);
    const daysRow = UI.row(daysLabel, t('Older items are deleted'), [days.el]);
    const err = UI.note('warn', '', { literal: true });
    err.hidden = true;
    UI.describe(keep.el, err); // an unlock error is read with the switch it is about
    const items = list ? el('div', { class: 'history' }) : null;
    const card = UI.card(what === 'clip' ? t('History') : t('Notification history'), [keepRow, daysRow, err, items].filter(Boolean));
    let asked = false;
    let lastKey = '';
    let lastBucket = -1;
    const hints = [];
    const age = (at) => UI.ago ? UI.ago(at) : new Date(at).toLocaleString();
    const hint = ({ appName, app, at }) => {
      const prefix = (appName || app || '') + ', ';
      const hintEl = el('div', { class: 'hint', attrs: { 'data-literal': '' }, text: prefix + age(at) });
      hints.push({ hintEl, prefix, at });
      return hintEl;
    };
    return {
      el: card,
      update(s) {
        const h = s.history;
        if (card.hidden !== !h) card.hidden = !h;
        if (!h) return;
        keep.set(h.save);
        days.set(String(h.days));
        if (daysRow.hidden !== !h.save) daysRow.hidden = !h.save;
        keepRow.setHint(h.save ? t('Encrypted on this computer, and opened only when you look at it') : t('Off: forgotten when TwinDesk quits'));
        err.set(h.error || '');
        // Looked at with Keep history on: the kept ones come back (once a session).
        if (h.save && h.open && !h.open[what] && !asked && card.isConnected && card.offsetParent !== null) {
          asked = true;
          UI.api.history({ do: 'unlock', what });
        }
        if (!h.save) asked = false;
        if (!items) return;
        const hist = ((s.notifs && s.notifs.history) || []).slice(0, 200);
        const dataKey = JSON.stringify(hist.map((x) => [x.id, x.from, x.at, x.copySession]));
        const bucket = Math.floor(Date.now() / 15000);
        if (dataKey === lastKey) {
          if (bucket === lastBucket) return;
          lastBucket = bucket;
          for (const { hintEl, prefix, at } of hints) {
            const text = prefix + age(at);
            if (hintEl.textContent !== text) hintEl.textContent = text;
          }
          return;
        }
        lastKey = dataKey;
        lastBucket = bucket;
        hints.length = 0;
        items.replaceChildren(...(hist.length ? hist.map((x) => el('div', { class: 'hist-item' }, [
          el('div', { class: 'hist-text' }, [
            el('div', { class: 'hist-preview selectable', attrs: { 'data-literal': '' }, text: [x.title, x.body].filter(Boolean).join(' — ') }),
            hint(x),
          ]),
          ...(UI.api.copyNotif && x.copySession ? [false, true].map((includeTitle) => {
            const button = UI.button(t(includeTitle ? 'Copy title and text' : 'Copy text'), async () => {
              if (await UI.api.copyNotif({ id: x.id, from: x.from, copySession: x.copySession, includeTitle })) button.textContent = t('Copied');
            }, 'small');
            return button;
          }) : []),
        ])) : [UI.row(t('Nothing yet'), '')]));
      },
    };
  };
})();
