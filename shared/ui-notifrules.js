// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Notifications › Showing here (Mac, PC and Linux, one-to-one and Multi-device): how the other
// device's notifications show on this computer (shared/notifrules.js, settings.notifs):
//   Pop-ups        TwinDesk's own (Reply, its buttons, pictures, progress), the system's, or none (Recent only)
//   Copy codes by themselves
//   Pause pop-ups on a schedule, from … to …
//   Pause pop-ups now: this session only, never saved (restart resumes)
//   each phone app: Show, No pop-ups (Recent only) or Hide
// UI.notifShowCard() → {el, update(state)}; state.notifs is settings.notifs with notifs.js's view.
'use strict';

UI.notifShowCard = () => {
  const t = (...a) => (typeof I18n === 'undefined' ? a[0] : I18n.t(...a));
  const { el, api } = UI;
  const set = (p) => api.setNotifs(p);
  const mac = /Mac/.test(navigator.platform || navigator.userAgent);

  const style = UI.segmented([{ value: 'twindesk', label: t('TwinDesk') }, { value: 'system', label: t('System') }, { value: 'none', label: t('None') }], (v) => set({ style: v }));
  style.el.setAttribute('aria-label', t('Pop-ups')); // the row's label, as the group's name
  const styleRow = UI.row(t('Pop-ups'), '', [style.el]);
  // TwinDesk's pop-ups as a card in the corner, or a capsule at the top centre (#355).
  const look = UI.segmented([{ value: 'card', label: t('Card') }, { value: 'capsule', label: t('Capsule') }], (v) => set({ look: v }));
  look.el.setAttribute('aria-label', t('Look')); // the row's label, as the group's name
  const lookRow = UI.row(t('Look'), '', [look.el]);

  const otp = UI.switch((v) => set({ otpCopy: v }), { label: t('Copy codes by themselves') });
  const otpRow = UI.row(t('Copy codes by themselves'), t('A one-time code goes straight on the clipboard: never to other devices or the clipboard history, and off it after 2 minutes'), [otp]);

  // The schedule: a switch, then from and to (time inputs, saved when changed).
  const time = (key) => {
    const i = el('input', { type: 'time', class: 'notif-time', attrs: { 'aria-label': key === 'from' ? t('From') : t('To') } });
    i.addEventListener('change', () => { if (/^\d\d:\d\d$/.test(i.value)) set({ quiet: { [key]: i.value } }); });
    return i;
  };
  const from = time('from');
  const to = time('to');
  const quiet = UI.switch((v) => set({ quiet: { on: v } }), { label: t('Pause pop-ups on a schedule') });
  const quietRow = UI.row(t('Pause pop-ups on a schedule'), '', [quiet]);
  const hours = el('span', { class: 'notif-hours' }, [from, el('span', { class: 'hint', text: '–' }), to]);
  const hoursRow = UI.row(t('Paused'), t('Overnight works too: 22:00 to 07:00'), [hours]);

  // A pause for this session only: a button, not a switch, because nothing here is saved. It
  // leaves the list, Messages, the schedule and each app's choice as they are; open pop-ups and
  // a Reply being typed are not touched.
  let paused = false;
  const pauseBtn = UI.button('', () => { paused = !paused; api.setNotifPause(paused); paintPause(); }, 'small');
  const pauseRow = UI.row(t('Pause pop-ups'), '', [pauseBtn]);
  function paintPause() {
    const label = paused ? t('Resume pop-ups') : t('Pause pop-ups');
    if (pauseBtn.textContent !== label) pauseBtn.textContent = label;
    pauseRow.setHint(paused
      ? t('Paused until you resume or TwinDesk restarts: Recent and Messages still get everything')
      : t('For this session only: nothing is saved, and Recent and Messages keep getting everything'));
  }
  paintPause();

  // Each phone app: Show, No pop-ups or Hide.
  const appsBox = el('div');
  const appsHead = el('div', { class: 'notif-apps-head hint', text: t('Each app') });
  const MODES = [{ value: 'show', label: t('Show') }, { value: 'quiet', label: t('No pop-ups') }, { value: 'hide', label: t('Hide') }];

  const card = UI.card(t('Showing here'), [styleRow, lookRow, otpRow, quietRow, hoursRow, pauseRow, appsHead, appsBox]);
  let key = '';
  let inputs = '';

  return {
    el: card,
    update(s) {
      const n = s.notifs || {};
      if (card.hidden !== !n.receive) card.hidden = !n.receive;
      if (card.hidden) return;
      const st = n.style === 'twindesk' || n.style === 'none' ? n.style : 'system';
      style.set(st);
      styleRow.setHint(st === 'none' ? t('No pop-ups, and nothing in the system’s notification center: they go in Recent only') : st === 'twindesk' ? t('TwinDesk’s own: Reply, the app’s buttons, pictures and progress right in it') : mac ? t('macOS notifications, with Reply and the app’s buttons') : t('The system’s notifications'));
      if (lookRow.hidden !== (st !== 'twindesk')) lookRow.hidden = st !== 'twindesk';
      look.set(n.look === 'capsule' ? 'capsule' : 'card');
      lookRow.setHint(n.look === 'capsule' ? t('A capsule at the top of the screen; point at it to see all of it') : t('A card in the corner the system’s notifications use'));
      otp.set(!!n.otpCopy);
      const q = n.quiet || { on: false, from: '22:00', to: '07:00' };
      quiet.set(!!q.on);
      quietRow.setHint(q.on ? t('Notifications still go in Recent and Messages') : t('No pop-ups at night or in meetings; they still go in Recent'));
      if (hoursRow.hidden !== !q.on) hoursRow.hidden = !q.on;
      if (document.activeElement !== from && from.value !== (q.from || '22:00')) from.value = q.from || '22:00';
      if (document.activeElement !== to && to.value !== (q.to || '07:00')) to.value = q.to || '07:00';
      paused = n.paused === true;
      paintPause();

      // The apps: those that sent something lately, and those set to No pop-ups or Hide.
      const own = n.phoneApps || {};
      const seen = new Map();
      for (const h of n.history || []) if (h.app && !seen.has(h.app)) seen.set(h.app, h.appName || h.app);
      for (const [app, v] of Object.entries(own)) if (!seen.has(app)) seen.set(app, v.name || app);
      const icons = n.historyIcons || {};
      // Skip sorting on repeated state pushes. A new history order can still produce
      // the same rows, so compare the sorted result too before replacing any controls.
      const list = [...seen];
      const iconKeys = Object.keys(icons);
      const next = JSON.stringify([list, own, iconKeys]);
      if (next === inputs) return;
      inputs = next;
      list.sort((a, b) => a[1].localeCompare(b[1]));
      const k = JSON.stringify([list, own, iconKeys]);
      if (appsHead.hidden !== !list.length) appsHead.hidden = !list.length;
      if (k === key) return;
      key = k;
      appsBox.replaceChildren(...list.map(([app, name]) => {
        const seg = UI.segmented(MODES, (v) => set({ phoneApp: { app, name, mode: v } }));
        seg.set((own[app] && own[app].mode) || 'show');
        // The row's app label, as the group's name: an app name is shown as it is, never translated.
        seg.el.setAttribute('aria-label', name);
        const r = UI.row(name, '', [seg.el], { literal: true });
        const ico = icons[app] ? el('img', { class: 'notif-app-ico', src: icons[app], alt: '' }) : UI.avatar ? UI.avatar(name) : null;
        if (ico) { ico.classList.add('notif-app-ico'); r.prepend(ico); }
        return r;
      }));
    },
  };
};
