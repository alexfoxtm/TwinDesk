// A pairing request from another device, as a macOS-style alert over the window: who asks, the
// code to compare, and Deny / Allow (Allow is the default button). It mirrors the pairing banner
// and only presses the banner's own buttons, so the request keeps its one owner. Escape (Later)
// closes the alert for that request; a new request brings it back.
// PairPop.attach(banner, primary): it follows the banner by itself (MutationObserver).
(function () {
  let seq = 0;

  function attach(banner, primary) {
    const t = (text) => window.I18n ? window.I18n.t(text) : text;
    const $ = (id) => document.getElementById(id);
    const id = `pair-alert-${++seq}`;
    const native = typeof document.createElement('dialog').showModal === 'function';
    const pop = document.createElement(native ? 'dialog' : 'div');
    pop.className = 'pair-pop';
    pop.setAttribute('role', 'alertdialog');
    pop.setAttribute('aria-modal', 'true');

    const body = document.createElement('div');
    body.className = 'pop-body';
    const title = document.createElement('strong');
    title.id = `${id}-title`;
    const code = document.createElement('div');
    code.className = 'code-line';
    code.id = `${id}-code`;
    const codeLabel = document.createElement('span');
    codeLabel.className = 'code-label';
    codeLabel.textContent = t('Code');
    const codeValue = document.createElement('span');
    codeValue.className = 'code';
    code.append(codeLabel, ' ', codeValue);
    const hint = document.createElement('div');
    hint.className = 'hint';
    hint.id = `${id}-hint`;
    body.append(title, code, hint);

    const actions = document.createElement('div');
    actions.className = 'banner-actions';
    const deny = document.createElement('button');
    deny.className = 'btn';
    deny.type = 'button';
    const ok = document.createElement('button');
    ok.className = 'btn primary';
    ok.type = 'button';
    actions.append(deny, ok);
    pop.append(body, actions);
    pop.setAttribute('aria-labelledby', title.id);
    pop.setAttribute('aria-describedby', `${code.id} ${hint.id}`);

    let shown = false;
    let closed = ''; // the request the alert was closed for: back only for another one
    let opener = null;
    const bannerDeny = () => banner.querySelector('#pair-deny');
    const key = () => ['pair-title', 'pair-code'].map((i) => ($(i) || {}).textContent).join('|'); // who, and the code
    const wanted = () => !banner.hidden && !primary.hidden && !primary.disabled;

    function fill() {
      title.textContent = ($('pair-title') || {}).textContent || '';
      const codeText = ($('pair-code') || {}).textContent || '';
      const codeShown = !!codeText && !($('pair-code') || {}).hidden;
      code.hidden = !codeShown;
      codeValue.textContent = codeText;
      const hintText = ($('pair-hint') || {}).textContent || '';
      hint.textContent = hintText;
      hint.hidden = !hintText;
      ok.textContent = primary.textContent;
      const d = bannerDeny();
      deny.textContent = d ? d.textContent : t('Deny');
      deny.hidden = !d || d.hidden;
    }

    function present() {
      if (shown) return;
      if (!opener && document.activeElement && document.activeElement !== document.body) opener = document.activeElement;
      document.body.append(pop);
      if (native) {
        try { pop.showModal(); } catch (_) { pop.setAttribute('open', ''); } // another modal already open
      } else pop.hidden = false;
      shown = true;
      ok.focus(); // the default button
    }

    function withdraw() {
      if (!shown) return;
      shown = false;
      if (native && pop.open) { try { pop.close(); } catch (_) { /* already gone */ } }
      pop.remove(); // the next request builds it again
      const back = opener && opener.isConnected ? opener : primary;
      opener = null;
      if (back && back.focus) back.focus();
    }

    function close() {
      closed = key();
      withdraw();
    }

    function sync() {
      if (!wanted()) {
        if (banner.hidden) closed = '';
        withdraw();
        return;
      }
      if (closed && closed === key()) return withdraw();
      closed = '';
      fill();
      present();
    }

    ok.onclick = () => {
      close();
      primary.click();
    };
    deny.onclick = () => {
      const d = bannerDeny();
      close();
      if (d) d.click();
    };
    pop.addEventListener('cancel', (e) => { e.preventDefault(); close(); }); // Escape on a native dialog
    pop.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { e.preventDefault(); close(); return; }
      if (e.key !== 'Tab') return;
      // aria-modal promises the rest is blocked: keep Tab between this alert's answers.
      const stops = [deny, ok].filter((b) => !b.hidden);
      if (!stops.length) return;
      const i = stops.indexOf(document.activeElement);
      if (e.shiftKey && i <= 0) { e.preventDefault(); stops[stops.length - 1].focus(); }
      else if (!e.shiftKey && (i === -1 || i === stops.length - 1)) { e.preventDefault(); stops[0].focus(); }
    });

    new MutationObserver(sync).observe(banner, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['hidden', 'disabled'] });
    sync();
  }

  window.PairPop = { attach };
})();
