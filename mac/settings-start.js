// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Settings window's shell (#238): toolbar tabs over one pane at a time. The General page's
// cards are grouped into the panes by the pane ui-general.js gives each one; Devices adds the
// Multi-device switches. Not the main window: no sidebar, no pages of its own.
'use strict';

(() => {
  const { el, api } = UI;
  const t = (...a) => I18n.t(...a);
  const $ = (id) => document.getElementById(id);

  // ui-general.js builds cards straight into a box, with no section list beside them, and leaves
  // out the rows about the main window's sidebar.
  UI.settingsShell = true;

  const PANES = [
    { id: 'general', title: t('General') },
    { id: 'permissions', title: t('Permissions') },
    { id: 'devices', title: t('Devices') },
    { id: 'network', title: t('Network') },
    { id: 'advanced', title: t('Advanced') },
  ];
  const tabs = $('settings-tabs');
  const buttons = new Map();
  for (const pane of PANES) {
    const tab = el('button', {
      class: 'settings-tab', text: pane.title,
      attrs: { type: 'button', role: 'tab', id: `tab-${pane.id}`, 'aria-controls': `pane-${pane.id}` },
    });
    tab.onclick = () => select(pane.id, true);
    tabs.append(tab);
    buttons.set(pane.id, tab);
    $('pages').append(el('section', {
      class: 'settings-pane', id: `pane-${pane.id}`, hidden: true,
      attrs: { role: 'tabpanel', 'aria-labelledby': `tab-${pane.id}` },
    }, [el('div', { class: 'sec-body' })]));
  }

  function select(id, save) {
    if (id === 'multi') id = 'devices'; // the main window's Multi-device entry
    if (!buttons.has(id)) id = 'general';
    for (const [pane, tab] of buttons) {
      const on = pane === id;
      tab.classList.toggle('active', on);
      tab.setAttribute('aria-selected', String(on));
      tab.tabIndex = on ? 0 : -1;
      $(`pane-${pane}`).hidden = !on;
    }
    if (save) api.setSettingsPane(id);
    $('content').scrollTop = 0;
  }

  // ←/→ move between the tabs, as a toolbar's do (one tab stop).
  tabs.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    const ids = PANES.map((p) => p.id);
    const now = ids.findIndex((id) => !$(`pane-${id}`).hidden);
    const next = ids[(now + (e.key === 'ArrowRight' ? 1 : -1) + ids.length) % ids.length];
    e.preventDefault();
    select(next, true);
    buttons.get(next).focus();
  });

  // ---- Multi-device, in Devices: the switch asks before it restarts the app ----
  const multi = (() => {
    let on = false;
    const sw = UI.switch((v) => ask(v), { label: t('Use several devices at once') });
    const row = UI.row(t('Use several devices at once'),
      t('Computers and phones connected at the same time: one clipboard and one set of notifications for all, each screen edge leading to another device, a phone and a computer together'),
      [sw]);
    const joinSw = api.setMesh ? UI.switch((v) => api.setMesh({ autoJoin: v }), { label: t('Join every device automatically') }) : null;
    const joinRow = joinSw ? UI.row(t('Join every device automatically'), '', [joinSw]) : null;
    const rows = [row, ...(joinRow ? [joinRow] : [])];
    const card = UI.card(t('Multi-device'), rows);

    function ask(turnOn) {
      const dialog = el('dialog', { class: 'settings-confirm' });
      dialog.append(
        el('h2', { text: t('Multi-device') }),
        el('p', { text: t('TwinDesk restarts when you turn it on or off.') }),
      );
      const actions = el('div', { class: 'actions' });
      const cancel = UI.button(t('Cancel'), () => dialog.close(), 'small');
      const ok = UI.button(turnOn ? t('Turn on') : t('Turn off'), () => { dialog.close(); api.setMulti(turnOn); }, 'small primary');
      actions.append(cancel, ok);
      dialog.append(actions);
      dialog.addEventListener('close', () => { dialog.remove(); sw.set(on); }); // not confirmed: back as it was
      document.body.append(dialog);
      dialog.showModal();
    }

    return {
      el: card,
      render(s) {
        on = !!(s && s.mesh);
        sw.set(on);
        if (joinRow) {
          joinRow.hidden = !on;
          if (joinSw) joinSw.set(!!(s && s.mesh && s.mesh.autoJoin === true));
          joinRow.setHint(s.mesh.autoJoin === true
            ? t('Pair with one device and the rest connect to this Mac by themselves. Devices you pair with can introduce others, without a pairing code')
            : t('Off: this Mac neither introduces devices to each other nor accepts an introduction. Pair each device yourself'));
        }
      },
    };
  })();
  $('pane-devices').querySelector('.sec-body').prepend(multi.el);

  // ---- The General page's cards, into their panes ----
  const def = UI.tabs.find((x) => x.id === 'general');
  const page = el('section', { class: 'page', id: 'page-general', hidden: true, attrs: { role: 'tabpanel' } });
  const body = el('div', { class: 'page-body' });
  page.append(body);
  $('pages').append(page);
  const renderGeneral = (def && def.build(body, page)) || (() => {});
  const box = body.querySelector('.sec-body') || body;
  for (const card of [...box.children]) {
    const pane = card.dataset.pane || 'general';
    ($(`pane-${pane}`) || $('pane-general')).querySelector('.sec-body').append(card);
  }

  // The pages that aren't here (Debug, opened from its card) open in the main window.
  window.addEventListener('macshare-go', (e) => { if (api.showMainWindow) api.showMainWindow(String(e.detail || '')); });

  function render(s) {
    if (!s) return;
    UI.look(s.look); // accent, font and text size
    if (UI.names) UI.names(s);
    try { renderGeneral(s); } catch (e) { console.error('settings render:', e); }
    multi.render(s);
  }

  api.onState(render);
  if (api.onSettingsPane) api.onSettingsPane((pane) => select(pane, false));
  let initial = 'general';
  try { initial = new URLSearchParams(location.search).get('pane') || 'general'; } catch (_) { /* its default */ }
  select(initial, false);
  api.getState().then(render);
})();
