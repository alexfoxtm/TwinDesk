// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A notification window (notifpop.js): the phone's notification with its picture, progress, Copy
// for a one-time code, its own buttons and Reply. Clicking the text opens it (as clicking a system
// notification does); × only closes this window, "Clear" also clears it on the phone.
'use strict';

(() => {
  const $ = (id) => document.getElementById(id);
  const api = window.notifpop;
  const i18n = window.PlayerI18n;
  const t = (k, v) => (i18n ? i18n.t(k, v) : k);
  let st = null;
  let replying = false;
  // Capsule (#355): a pill that opens into the whole card while the pointer is on it or Reply is open.
  const capsule = new URLSearchParams(location.search).get('look') === 'capsule';
  if (capsule) document.body.classList.add('capsule');
  const setOpen = (on) => {
    if (!capsule || document.body.classList.contains('open') === on) return;
    document.body.classList.toggle('open', on);
    size();
  };

  const initial = (s) => { const c = String(s || '').trim(); return /^[+\d]/.test(c) || !c ? '#' : c.charAt(0).toUpperCase(); };
  const clock = (at) => {
    const s = Math.round((Date.now() - at) / 1000);
    if (s < 60) return t('now');
    return new Date(at).toLocaleTimeString(i18n ? i18n.locale : [], { hour: 'numeric', minute: '2-digit' });
  };
  const button = (label, fn, cls) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'npop-btn' + (cls ? ' ' + cls : '');
    b.textContent = label;
    b.onclick = (e) => { e.stopPropagation(); fn(); };
    return b;
  };

  function render() {
    if (!st) return;
    $('icon').style.backgroundImage = st.icon ? `url("${st.icon}")` : '';
    $('icon').classList.toggle('none', !st.icon);
    const appLine = [st.app, st.from].filter(Boolean).join(' · ');
    $('app').textContent = appLine;
    $('time').textContent = clock(st.at);
    const av = $('avatar');
    av.hidden = !st.avatar;
    if (st.avatar) av.style.backgroundImage = `url("${st.avatar}")`;
    $('title').textContent = st.title;
    $('body').textContent = [st.subtitle, st.body].filter(Boolean).join('\n');
    $('body').hidden = !$('body').textContent;
    const pic = $('pic');
    pic.hidden = !st.pic;
    if (st.pic && pic.getAttribute('src') !== st.pic) pic.src = st.pic;
    // The progress bar: filled to v of max, or moving with no known end; full once done.
    const l = st.live;
    $('live').hidden = !l;
    if (l) {
      const k = l.done ? 1 : l.max > 0 ? l.v / l.max : 0;
      $('live').classList.toggle('ind', !!l.ind && !l.done);
      $('fill').style.width = l.ind && !l.done ? '' : (k * 100).toFixed(1) + '%';
      $('pct').textContent = l.done ? t('Done') : l.ind ? '' : Math.round(k * 100) + '%';
      // A progress bar carries its value, not just its width: announced while it fills.
      $('live').setAttribute('role', 'progressbar');
      $('live').setAttribute('aria-label', t('Progress'));
      if (l.max > 0 && !l.ind) {
        $('live').setAttribute('aria-valuemin', '0');
        $('live').setAttribute('aria-valuemax', String(l.max));
        $('live').setAttribute('aria-valuenow', String(l.done ? l.max : l.v));
        $('live').setAttribute('aria-valuetext', l.done ? t('Done') : Math.round(k * 100) + '%');
      } else {
        $('live').removeAttribute('aria-valuemin');
        $('live').removeAttribute('aria-valuemax');
        $('live').removeAttribute('aria-valuenow');
        $('live').removeAttribute('aria-valuetext');
      }
    }
    // The text opens the notification (as a system one does): say so, and keep it a real button.
    const openName = [st.title, st.app || st.from].filter(Boolean).join(' · ');
    $('main').setAttribute('aria-label', openName ? `${t('Open')} ${openName}` : t('Open'));
    const row = $('buttons');
    const btns = [];
    if (st.code) {
      if (st.canUseCode && typeof api.useCode === 'function') {
        const use = button(t('Use code'), async () => {
          if (use.disabled) return;
          use.disabled = true;
          const res = await api.useCode().catch(() => ({ ok: false, mode: 'refused' }));
          if (res && res.ok && res.mode === 'filled') {
            use.textContent = t('Filled');
            use.classList.add('done');
          } else if (res && res.ok && res.mode === 'copied') {
            use.textContent = t('Copied');
            use.classList.add('done');
            use.disabled = false;
          } else {
            use.disabled = true;
          }
        }, 'primary');
        btns.push(use);
      }
      const copy = button(t('Copy {code}', { code: st.code }), () => {
        api.copy();
        copy.textContent = t('Copied');
        copy.classList.add('done');
      }, st.canUseCode ? '' : 'primary');
      btns.push(copy);
    }
    st.actions.forEach((a, i) => btns.push(button(a, () => api.act(i))));
    if (st.reply) btns.push(button(t('Reply'), () => openReply(), st.code ? '' : 'primary'));
    row.replaceChildren(...btns);
    row.hidden = !btns.length || replying;
    // Refused or expired: the typed words stay in the box. An expired offer cannot send, and in
    // Direct and Mesh the next notification is a new Reply session, so the notice points there.
    // Once expired, a draft Escape hid comes back by itself, so its words stay reachable to read
    // or copy. It is not focused, and Send stays refused until the phone shows that offer again.
    const draft = $('replyBox').value.trim();
    const expired = st.notice === 'expired';
    $('replyRow').hidden = !replying && !(draft && expired);
    $('notice').textContent = expired ? t('This notification expired. Reply from the next notification.')
      : st.notice === 'refused' ? t('Not sent') : '';
    $('notice').hidden = !$('notice').textContent;
    $('send').disabled = expired;
    // The field is named for what it answers: the translated Reply and the app alone, never the
    // device, the notification's title or text. An app name is literal, never translated. With no
    // app there is nothing to add, so the plain translated Reply stays even when a device is shown.
    $('replyBox').setAttribute('aria-label', st.app ? `${t('Reply')} · ${st.app}` : t('Reply'));
    size();
  }

  function openReply() {
    replying = true;
    setOpen(true);
    render();
    api.typing();
    setTimeout(() => $('replyBox').focus(), 30);
  }

  const size = () => requestAnimationFrame(() => api.size(Math.ceil($('card').getBoundingClientRect().height) + (capsule ? 8 : 2)));

  $('replyRow').onsubmit = (e) => {
    e.preventDefault();
    const text = $('replyBox').value.trim();
    // Enter submits even when the Send button is disabled; an expired offer is refused here too.
    if (!text || !st || st.notice === 'expired') return;
    api.reply(text);
  };
  $('replyBox').addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    replying = false;
    render();
    // An empty Reply is cancelled: the manager stops protecting the window and re-arms its timer,
    // or it would stay open forever and, three of them, pin every slot against new pop-ups. Words
    // still in the box are a draft, kept and still protected.
    if (!$('replyBox').value.trim()) api.typing(false);
  });
  $('main').onclick = () => api.open();
  $('main').onkeydown = (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    e.preventDefault();
    api.open();
  };
  $('x').onclick = (e) => { e.stopPropagation(); api.close(); };
  $('x').oncontextmenu = (e) => { e.preventDefault(); api.dismiss(); }; // right click: clear it on the phone too
  document.addEventListener('mouseenter', () => { api.hover(true); setOpen(true); });
  document.addEventListener('mouseleave', () => { api.hover(false); if (!replying) setOpen(false); });
  $('pic').onload = size;
  if (i18n) { i18n.translate(document.body); i18n.onChange(() => { i18n.translate(document.body); render(); }); }
  api.onState((s) => { st = s; render(); });
  api.get().then((s) => { if (s) { st = s; render(); } });
  setInterval(() => st && ($('time').textContent = clock(st.at)), 30000);
})();
