// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Multi-device (Mesh mode) in the one-to-one app: the picture of a mesh on its tab, and the popup
// before it's turned on, which says to keep it off with only two devices (docs/multi-device.md).
//   MeshIntro.art()                 -> an element: devices, each one linked to every other
//   MeshIntro.confirm(onTurnOn)     -> the popup (styled as pairpop.js's .pair-pop); Turn on calls onTurnOn
(function () {
  const t = (text) => window.I18n ? window.I18n.t(text) : text;
  // Each device: [kind, x, y]. Lines join every pair, as the mesh does.
  const NODES = [['monitor', 110, 78], ['laptop', 320, 46], ['monitor', 530, 84], ['phone', 214, 196], ['laptop', 430, 200]];

  const device = (kind, x, y) => FeatureArt.device(kind, x, y); // shared/feature-art.js, loaded first

  function art() {
    const lines = [];
    const dots = [];
    for (let i = 0; i < NODES.length; i++) {
      for (let j = i + 1; j < NODES.length; j++) {
        const [, x1, y1] = NODES[i];
        const [, x2, y2] = NODES[j];
        lines.push(`<line class="mi-link" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}"/>`);
        // A copy or a pointer on its way: a dot running along some of the links.
        if ((i + j) % 2) {
          const dur = 2.4 + ((i * 3 + j) % 4) * 0.5;
          dots.push(`<circle class="mi-dot" r="3.5"><animateMotion dur="${dur}s" repeatCount="indefinite" path="M${x1} ${y1}L${x2} ${y2}"/></circle>`);
        }
      }
    }
    const wrap = document.createElement('div');
    wrap.className = 'mesh-art';
    wrap.setAttribute('aria-hidden', 'true');
    wrap.innerHTML = `<svg viewBox="0 0 640 250" role="img">${lines.join('')}${dots.join('')}${NODES.map((n) => device(...n)).join('')}</svg>`
;
    const caption = document.createElement('p');
    caption.textContent = t('Every device linked to every other: one clipboard and one set of notifications for all, and the mouse and keyboard across all of them.');
    wrap.append(caption);
    return wrap;
  }

  // Said before it's turned on: with two devices the one-to-one app is the one to use.
  function confirm(onTurnOn) {
    const el = (tag, cls, text) => {
      const e = document.createElement(tag);
      if (cls) e.className = cls;
      if (text) e.textContent = text;
      return e;
    };

    const pop = el('div', 'pair-pop mesh-pop');
    pop.setAttribute('role', 'dialog');
    pop.setAttribute('aria-modal', 'true');
    const body = el('div', 'pop-body');
    const title = el('strong', '', t("Turn on Multi-device? "));
    title.id = 'mesh-confirm-title';
    pop.setAttribute('aria-labelledby', title.id); // the dialog's name is its own heading
    body.append(
      title,
      el('p', '', t("If you connect only two devices, keep it off.")),
      el('div', 'hint', t("TwinDesk restarts when you turn it on or off.")),
    );
    const cancel = el('button', 'btn', t("Cancel"));
    const ok = el('button', 'btn primary', t("Turn on"));
    const actions = el('div', 'banner-actions');
    actions.append(cancel, ok);
    pop.append(body, actions);

    const opener = document.activeElement; // where the keyboard goes back to
    const close = () => {
      document.removeEventListener('keydown', onKey, true);
      pop.remove();
      if (opener && opener.isConnected && opener.focus) opener.focus();
      else {
        const page = document.querySelector('.page:not([hidden])');
        const first = page && page.querySelector('button, input, select, textarea, a[href]');
        if (first) first.focus();
      }
    };
    function onKey(e) {
      if (e.key === 'Escape') { close(); return; }
      if (e.key !== 'Tab') return;
      // aria-modal promises the rest is blocked: keep Tab between this dialog's two answers.
      if (!pop.contains(document.activeElement)) { e.preventDefault(); ok.focus(); }
      else if (e.shiftKey && document.activeElement === cancel) { e.preventDefault(); ok.focus(); }
      else if (!e.shiftKey && document.activeElement === ok) { e.preventDefault(); cancel.focus(); }
    }
    cancel.onclick = close;
    ok.onclick = () => {
      close();
      onTurnOn();
    };
    document.addEventListener('keydown', onKey, true);
    document.body.append(pop);
    ok.focus();
  }

  // A yes/no pop like confirm's, for any switch that needs one: {title, lines, hint, ok, danger}; onOk
  // on yes, onNo on Cancel or Escape (Cursor › Mouse and keyboard over Bluetooth; Mesh › Forget).
  // danger: the yes answer destroys something, so it is the red button and Cancel has the focus first.
  function ask({ title, lines = [], hint = '', ok, danger = false }, onOk, onNo = () => {}) {
    const el = (tag, cls, text) => {
      const e = document.createElement(tag);
      if (cls) e.className = cls;
      if (text) e.textContent = text;
      return e;
    };
    // A native <dialog> shown with showModal(): the page behind it is inert, so it takes no clicks
    // and no focus (a danger answer must not be reachable around). Without showModal, the old
    // div-like dialog with its two-stop Tab trap is kept.
    const pop = el('dialog', 'pair-pop mesh-pop');
    pop.setAttribute('role', 'dialog');
    pop.setAttribute('aria-modal', 'true');
    pop.setAttribute('aria-label', title);
    const body = el('div', 'pop-body');
    body.append(el('strong', '', title), ...lines.map((l) => el('p', '', l)));
    if (hint) body.append(el('div', 'hint', hint));
    const no = el('button', 'btn', t('Cancel'));
    const yes = el('button', danger ? 'btn danger primary' : 'btn primary', ok);
    const actions = el('div', 'banner-actions');
    actions.append(no, yes);
    pop.append(body, actions);
    let modal = false;
    let done = false;
    const close = () => {
      if (done) return;
      done = true;
      document.removeEventListener('keydown', onKey, true);
      pop.removeEventListener('cancel', onCancel);
      if (modal && pop.open) { try { pop.close(); } catch (_) { /* already gone */ } }
      pop.remove();
    };
    function onCancel(e) { e.preventDefault(); close(); onNo(); } // Escape: answered here, not by the browser
    function onKey(e) {
      if (e.key === 'Escape') { close(); onNo(); return; }
      if (modal || e.key !== 'Tab') return;
      // Two stops: keep Tab and Shift+Tab between them (aria-modal promises it).
      if (e.shiftKey && document.activeElement === no) { e.preventDefault(); yes.focus(); }
      else if (!e.shiftKey && document.activeElement === yes) { e.preventDefault(); no.focus(); }
    }
    no.onclick = () => { close(); onNo(); };
    yes.onclick = () => { close(); onOk(); };
    document.body.append(pop);
    if (typeof pop.showModal === 'function') {
      pop.addEventListener('cancel', onCancel);
      try { pop.showModal(); modal = true; } catch (_) { pop.removeEventListener('cancel', onCancel); }
    }
    if (!modal) {
      pop.setAttribute('open', '');
      document.addEventListener('keydown', onKey, true);
    }
    (danger ? no : yes).focus();
    return { pop, no, yes, close };
  }

  window.MeshIntro = { art, confirm, ask };
})();
