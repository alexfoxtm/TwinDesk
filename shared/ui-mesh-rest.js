// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Computer pages hidden by the selected TV or web device stay reachable in Multi-device.
'use strict';

(() => {
  const { el } = UI;
  const M = window.SidebarModel;
  const tr = (...args) => window.I18n.t(...args);
  const items = new Map();
  let heading;

  const directComputer = (p) => p && p.connected && p.state !== 'via' &&
    !p.via?.length && ['mac', 'win', 'linux'].includes(p.os);
  UI.meshRestComputer = (s, id) => s?.peers?.find((p) => p?.id === id && directComputer(p));

  function computerOf(s) {
    const computers = (s.peers || []).filter(directComputer);
    return (UI.webDev && computers.find((p) => p.selected)) || computers.find((p) => !p.selected);
  }

  function isComputerPage(v) {
    const d = v.def;
    return !d.web && !d.bottom && !d.navHidden && v.navBtn.parentElement?.hidden &&
      (!d.for || d.for.includes('computer')) && M.sectionVisible(d.id, 'computer');
  }

  UI.meshRest = (nav, views, s, pageVisible, open) => {
    const computer = UI.webDev || UI.isTv(s) ? computerOf(s) : null;
    const target = computer && { ...s, client: computer };
    const rest = target ? [...views.values()].filter((v) => isComputerPage(v) && pageVisible(v, target)) : [];
    if (!heading && !rest.length) return;
    if (!heading) {
      heading = el('li', { class: 'mesh-rest-heading', id: 'mesh-rest-heading', attrs: { 'data-literal': '' } });
      nav.insertBefore(heading, nav.querySelector('.sep'));
    }
    heading.hidden = !rest.length;
    const visible = new Set(rest.map((v) => v.def.id));
    for (const [id, li] of items) li.hidden = !visible.has(id);
    if (!rest.length) return;

    heading.title = heading.textContent = tr('With {name}', { name: computer.name || tr('another computer') });
    let after = heading;
    for (const { def, navBtn } of rest) {
      let li = items.get(def.id);
      if (!li) {
        const button = el('button', { class: 'nav-item', attrs: { 'aria-describedby': heading.id } }, [
          navBtn.querySelector('.tile').cloneNode(true),
          el('span', { class: 'label', text: tr(def.title) }),
        ]);
        li = el('li', {}, [button]);
        items.set(def.id, li);
      }
      li.firstChild.onclick = () => { if (!li.hidden) open(def.id, computer.id); };
      if (li.previousSibling !== after) after.after(li);
      li.hidden = false;
      after = li;
    }
  };
})();
