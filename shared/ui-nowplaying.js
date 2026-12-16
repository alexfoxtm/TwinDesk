// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The phone's media controls (Mac, PC and Linux), on the right of the Phone page's card:
// what plays there (its art, title, artist and app), Previous, Play/Pause, Next and where it is,
// only while something plays (and a few minutes after a pause). Audio › Media controls on the Phone page
// turns it off. UI.nowPlaying() → {el, update(state)}; state.phoneMedia from shared/nowplaying.js.
// Play one at a time (audio.playOne, off unless on) sits under that switch, shown while it is on.
// UI.phoneAudioCard() → {el, update(state)}: the Audio tab's phone rows, that switch and Play phone
// sound here (Bluetooth) (state.btAudio from shared/btaudio.js; null where it can't be: the Mac).
'use strict';

// General › Media controls on the Phone page: the same setting as the Audio tab's, there with or without a
// phone connected. UI.mediaControlsRow() → {el, update(state)}.
UI.mediaControlsRow = () => {
  const t = (...args) => typeof I18n === 'undefined' ? args[0] : I18n.t(...args);
  const sw = UI.switch((v) => UI.api.setAudio({ phoneMedia: v }), { label: t('Media controls on the Phone page') });
  const row = UI.row(t('Media controls on the Phone page'), '', [sw]);
  const one = UI.playOneRow();
  // The card's tint from the artwork: this window's own (localStorage), on unless turned off.
  const tintSw = UI.switch((v) => {
    try { localStorage.setItem('td.np.tint', v ? 'on' : 'off'); } catch (_) { /* this time only */ }
    window.dispatchEvent(new Event('td-np-tint'));
  }, { label: t('Colour from the artwork') });
  const tintRow = UI.row(t('Colour from the artwork'), t('The media card takes a soft tint of what plays'), [tintSw]);
  const wrap = UI.el('div', { class: 'np-rows' }, [row, one.el, tintRow]);
  return {
    el: wrap,
    update(s) {
      const on = (s.audio || {}).phoneMedia !== false;
      sw.set(on);
      tintSw.set(UI.npTint());
      if (tintRow.hidden !== !on) tintRow.hidden = !on;
      one.update(s);
      const m = s.phoneMedia;
      row.setHint(on && m && m.why === 'listener'
        ? t('Needs the full TwinDesk app on the phone, with its notification access on')
        : t('What plays on a connected phone, with Play, Pause, Next and Previous, on the Phone page while it plays'));
    },
  };
};

// Audio › Play one at a time: Play from the Phone page pauses the phone's other players (shared/nowplaying.js
// sends solo). Hidden while that page's media controls are off. UI.playOneRow() → {el, update(state)}.
UI.playOneRow = () => {
  const t = (...args) => typeof I18n === 'undefined' ? args[0] : I18n.t(...args);
  const sw = UI.switch((v) => UI.api.setAudio({ playOne: v }), { label: t('Play one at a time') });
  const row = UI.row(t('Play one at a time'), t('Pressing Play on the Phone page pauses whatever else is playing on the phone.'), [sw]);
  return {
    el: row,
    update(s) {
      const a = s.audio || {};
      if (row.hidden !== (a.phoneMedia === false)) row.hidden = a.phoneMedia === false;
      sw.set(a.playOne === true);
    },
  };
};

UI.phoneAudioCard = () => {
  const t = (...args) => typeof I18n === 'undefined' ? args[0] : I18n.t(...args);
  const { el, api } = UI;
  const bt = UI.switch((v) => api.setAudio({ phoneBt: v }), { label: t('Play phone sound here (Bluetooth)') });
  const btRow = UI.row(t('Play phone sound here (Bluetooth)'), '', [bt]);
  const pick = UI.select([], (id) => api.phoneBtPick(id));
  const pickRow = UI.row(t('The phone'), t('Paired with this computer over Bluetooth'), [pick]);
  const media = UI.switch((v) => api.setAudio({ phoneMedia: v }), { label: t('Media controls on the Phone page') });
  const mediaRow = UI.row(t('Media controls on the Phone page'), '', [media]);
  const one = UI.playOneRow();
  // Play phone sound here (Audio's switch): Auto, Full (ADB) or Limited (Native, shared/phonemodes.js).
  const soundVia = UI.segmented([{ value: 'auto', label: t('Auto') }, { value: 'adb', label: t('Full (ADB)') }, { value: 'native', label: t('Limited') }], (v) => api.setPhone({ soundVia: v }));
  const viaRow = UI.row(t('Phone sound goes through'), '', [soundVia.el]);
  soundVia.el.setAttribute('aria-label', viaRow.label.textContent); // the row's label, as the group's name
  const card = UI.card('{name}', [viaRow, btRow, pickRow, mediaRow, one.el]);
  return {
    el: card,
    update(s) {
      const cardHide = !UI.isPhone(s) || s.btAudio === undefined; // Multi-device has neither yet
      if (card.hidden !== cardHide) card.hidden = cardHide;
      if (card.hidden) return;
      const a = s.audio || {};
      const b = s.btAudio;
      const br = (s.phone && s.phone.bridge) || {};
      const phone = (s.phone && s.phone.connected && s.phone.connected.name) || t('the phone');
      viaRow.hidden = !br.soundMode; // a computer from before the choice
      if (!viaRow.hidden) {
        soundVia.set(br.soundMode || br.soundVia || 'native');
        const ready = br.state === 'ready';
        viaRow.setHint(br.soundMode === 'auto' ? (ready ? t('Auto: Full (ADB), wireless debugging is ready') : t('Auto: Limited until wireless debugging is set up'))
          : br.soundVia === 'native' ? t('Limited: {phone} captures its own sound (Android 10 or later). It keeps playing there too, and some apps don’t allow it', { phone })
            : t('Full (ADB): through wireless debugging, which moves the sound off {phone}', { phone }) + (ready ? '' : t(' (not set up yet)')));
      }
      bt.set(!!(b ? b.on : false));
      bt.disable(!b);
      btRow.setHint(!b ? t('This computer can’t take a phone’s sound over Bluetooth (macOS has no Bluetooth speaker mode)')
        : b.on && b.text ? t(b.text)
          : t('This computer as {name}’s Bluetooth speaker: its music, videos and every other sound play here. Pair them in Bluetooth settings first'));
      const choose = !!(b && b.on && b.devices && b.devices.length && (b.state === 'choose' || b.state === 'playing'));
      pickRow.hidden = !choose;
      if (choose) {
        pick.options([{ value: '', label: t('Choose…') }, ...b.devices.map((d) => ({ value: d.id, label: d.name }))]);
        pick.set(b.state === 'choose' ? '' : b.device);
      }
      media.set(a.phoneMedia !== false);
      one.update(s);
      const m = s.phoneMedia;
      mediaRow.setHint(m && m.why === 'listener' && a.phoneMedia !== false
        ? t('Needs the full TwinDesk app on {name}, with its notification access on')
        : t('What plays on {name}, with Play, Pause, Next and Previous, on the Phone page while it plays'));
    },
  };
};

// The card itself, in the window's own look (Glass or Simple), compact as before: the art, title and
// artist, a seek bar you can drag (where the app can seek) with the time gone and left, Previous,
// Play/Pause and Next. Its chevron slides open a drawer under it (open or not kept in this window):
// back and forward 10 seconds, the phone's media volume (phone.qs.volume, deviceDo volume) and where
// its sound plays (the phone, or here: Audio › Play sound here). Behind it a soft tint of the art's colour
// (General › Media controls on the Phone page › Colour from the artwork, kept in this window).
UI.npTint = () => { try { return localStorage.getItem('td.np.tint') !== 'off'; } catch (_) { return true; } };
UI.nowPlaying = () => {
  const t = (...args) => typeof I18n === 'undefined' ? args[0] : I18n.t(...args);
  const { el, api } = UI;
  const svg = (d) => {
    const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    s.setAttribute('viewBox', '0 0 20 20');
    s.innerHTML = d;
    return s;
  };
  const PLAY = '<path d="M6.5 4.5v11l9-5.5z"/>';
  const PAUSE = '<path d="M6 4.5h2.5v11H6z M11.5 4.5H14v11h-2.5z"/>';
  const BACK = '<path fill="none" d="M4.5 10a5.5 5.5 0 1 0 1.6-3.9 M4.5 3.5v3h3"/><text x="10.4" y="12.4" text-anchor="middle" font-size="5.6" stroke="none">10</text>';
  const FWD = '<path fill="none" d="M15.5 10a5.5 5.5 0 1 1-1.6-3.9 M15.5 3.5v3h-3"/><text x="9.6" y="12.4" text-anchor="middle" font-size="5.6" stroke="none">10</text>';
  const VOL = '<path d="M3.5 8h3l4-3.5v11l-4-3.5h-3z"/><path fill="none" d="M13.5 7.5a3.5 3.5 0 0 1 0 5"/>';
  const ON_PHONE = '<path fill="none" d="M6.5 2.5h7a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1h-7a1 1 0 0 1-1-1v-13a1 1 0 0 1 1-1z M9 15h2"/>';
  const ON_HERE = '<path fill="none" d="M3 4h14v9H3z M7 17h6 M10 13v4"/>';
  const btn = (d, label, fn, cls = '') => {
    const b = el('button', { class: 'np-btn' + (cls ? ' ' + cls : ''), title: label, attrs: { 'aria-label': label } }, [svg(d)]);
    b.onclick = fn;
    return b;
  };
  let now = null;
  let lastArt = null;
  let dragging = false;
  let seekGen = null; // the seek gesture in flight, by the generation it began in
  let seekPtr = false; // the pointer still holds the seek bar: a key does not take the drag over
  let seekPtrGen = null; // the generation the held pointer began on
  let seekUpTimer = null; // a pointerup waiting one task to see whether its change follows
  let seekDropped = null; // a pointerup check ended the gesture with no change: a later change is its own
  let volGen = null; // the volume gesture in flight, by the generation it began in
  let volPtr = false; // the pointer still holds the volume bar
  let volPtrGen = null; // the generation the held pointer began on
  let volShown = 0; // the level the current track shows, put back after a stale input
  let trackGen = 0; // bumped when the phone or track changes: a gesture from an older one is not it
  let trackKey = null; // the phone and track the sliders belong to: a change resets them
  let paintedPlaying = null; // the Play/Pause icon on screen
  let paintedHere = null; // where the sound plays, as the icon on screen says
  // The keys that move a range input. Only they begin a keyboard gesture: Shift alone, held
  // during a stale pointer drag, must not hand that drag to the new track.
  const MOVES = new Set(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown']);
  const pos = () => (now.playing ? now.position + (Date.now() - now.at) * (now.speed || 1) : now.position);
  const jump = (ms) => {
    if (!now || !now.seek || !(now.duration > 0)) return;
    const p = Math.max(0, Math.min(now.duration, pos() + ms));
    api.phoneMedia({ a: 'seek', pos: Math.round(p) });
    now = { ...now, position: p, at: Date.now() };
    tick();
  };
  const art = el('div', { class: 'np-art' });
  const title = el('div', { class: 'np-title' });
  const sub = el('div', { class: 'np-sub' });
  const back = btn(BACK, t('Back 10 seconds'), () => jump(-10000), 'np-skip');
  const prev = btn('<path d="M5 4.5v11 M15.5 4.5v11L7 10z"/>', t('Previous'), () => api.phoneMedia({ a: 'prev' }));
  const play = btn(PLAY, t('Play'), () => api.phoneMedia({ a: 'toggle' }));
  const next = btn('<path d="M15 4.5v11 M4.5 4.5v11L13 10z"/>', t('Next'), () => api.phoneMedia({ a: 'next' }));
  const fwd = btn(FWD, t('Forward 10 seconds'), () => jump(10000), 'np-skip');
  // The seek bar: a range input, so it drags, takes the arrow keys and reads out its place as the time gone.
  const seek = el('input', { type: 'range', class: 'np-range', attrs: { min: '0', max: '1000', step: '1', value: '0', 'aria-label': t('Position') } });
  const gone = el('span', { class: 'np-time' });
  const left = el('span', { class: 'np-time' });
  const paint = (r, k) => r.style.setProperty('--np-k', (k * 100).toFixed(1) + '%');
  // A gesture belongs to the track it began on until it ends (change, pointercancel, or a keydown
  // starting keyboard input). A phone or track change in between does not move it to the new one:
  // its continued input and its release are ignored, so it never seeks the replacement. A fresh
  // gesture (a new pointerdown or keydown, then input) belongs to whatever is current then.
  seek.addEventListener('pointerdown', () => {
    clearTimeout(seekUpTimer);
    seekUpTimer = null;
    seekDropped = null;
    seekGen = trackGen;
    seekPtrGen = trackGen;
    seekPtr = true;
  });
  // The pointer gesture is over even when the browser sends no change (the value did not move):
  // the next key must still be able to start a keyboard gesture. The generation stays until the
  // change, so a release from the replaced track is still recognized as stale. Wait one task for
  // that change: ending the drag now would put the bar back under a seek about to be sent, and
  // never ending it when no change comes would freeze the bar.
  seek.addEventListener('pointerup', () => {
    seekPtr = false;
    const gen = seekGen;
    const genPtr = seekPtrGen;
    clearTimeout(seekUpTimer);
    seekUpTimer = setTimeout(() => {
      seekUpTimer = null;
      if (seekPtr || seekGen !== gen || seekPtrGen !== genPtr) return; // a change or a fresh gesture came
      // Remember that this gesture ended without a change: a change that still arrives after
      // this task is the old gesture's, not a fresh one's, and must not seek the current track.
      seekDropped = genPtr != null ? genPtr : gen;
      seekGen = null;
      seekPtrGen = null;
      dragging = false;
      tick();
    }, 0);
  });
  // A cancelled pointer ends its gesture: no change follows it, so it must stop holding the bar
  // (dragging) against the track's own position.
  seek.addEventListener('pointercancel', () => {
    clearTimeout(seekUpTimer);
    seekUpTimer = null;
    seekGen = null;
    seekPtrGen = null;
    seekPtr = false;
    dragging = false;
    tick();
  });
  // A key begins a keyboard gesture only when no pointer drag is in flight, and only a key that
  // moves a range input does. While the pointer holds the bar, such a key must not move the
  // native thumb: its input and change would otherwise land in the middle of the drag.
  seek.addEventListener('keydown', (e) => {
    if (!MOVES.has(e.key)) return;
    if (seekPtr) {
      if (typeof e.preventDefault === 'function') e.preventDefault();
      return;
    }
    seekGen = null;
    seekPtrGen = null;
    seekDropped = null;
  });
  seek.addEventListener('input', () => {
    if (seekGen == null) {
      // A held pointer from an older track keeps its owner across a key's change: its continued
      // movement must not seek the replacement.
      if (seekPtr && seekPtrGen != null && seekPtrGen !== trackGen) return tick();
      // A fresh input is a new gesture: the ended one's late change is no longer this one's.
      seekDropped = null;
      seekGen = trackGen;
    }
    // The phone or track changed under this gesture: the browser has already moved the native
    // thumb, so put the bar back to where the current track is (tick() leaves a real drag alone).
    if (seekGen !== trackGen) return tick();
    dragging = true;
    paint(seek, seek.value / 1000);
    if (now && now.duration > 0) {
      const at = clock(now.duration * seek.value / 1000);
      gone.textContent = at;
      // The time gone and the whole track, in a neutral pair (no translated word between them).
      seek.setAttribute('aria-valuetext', `${at} / ${clock(now.duration)}`);
    }
  });
  seek.addEventListener('change', () => {
    clearTimeout(seekUpTimer);
    seekUpTimer = null;
    dragging = false;
    const stale = (seekGen != null && seekGen !== trackGen) || (seekPtrGen != null && seekPtrGen !== trackGen);
    // A change after the deferred check ended the gesture: it is that gesture's own, so it sends nothing.
    const late = seekDropped != null;
    seekDropped = null;
    // A change while the pointer is still held can only come from a key: the drag keeps the bar,
    // and the generation it began on, even when this change is not stale yet, so a track replaced
    // afterwards is still not handed the continued drag, its pointerup or its change.
    if (!seekPtr) {
      seekGen = null;
      seekPtrGen = null;
    }
    if (late || stale || !now || !now.seek || !(now.duration > 0)) return tick();
    const p = Math.round(now.duration * seek.value / 1000);
    api.phoneMedia({ a: 'seek', pos: p });
    now = { ...now, position: p, at: Date.now() };
    tick();
  });
  const posRow = el('div', { class: 'np-pos' }, [gone, seek, left]);
  // Under the buttons: the volume (read out as a percentage), and where the sound plays (one button: the phone or this computer).
  const vol = el('input', { type: 'range', class: 'np-range np-vol', attrs: { min: '0', max: '100', step: '1', value: '0', 'aria-label': t('Media volume'), 'aria-valuetext': '0%' } });
  let volAt = 0;
  // The same ownership for the volume: a drag begun on one phone keeps that owner, and an input
  // with no current owner (no phone or track) sends nothing. A stale gesture's native value is
  // put back to what the current track shows, so the next key cannot send the old track's level.
  const volBack = () => {
    vol.value = String(volShown);
    paint(vol, volShown / 100);
    vol.setAttribute('aria-valuetext', volShown + '%');
  };
  vol.addEventListener('pointerdown', () => { volGen = trackGen; volPtrGen = trackGen; volPtr = true; });
  vol.addEventListener('pointerup', () => { volPtr = false; });
  vol.addEventListener('pointercancel', () => {
    volGen = null;
    volPtrGen = null;
    volPtr = false;
  });
  // As on the seek bar: a moving key during a pointer drag is kept from moving the native thumb.
  vol.addEventListener('keydown', (e) => {
    if (!MOVES.has(e.key)) return;
    if (volPtr) {
      if (typeof e.preventDefault === 'function') e.preventDefault();
      return;
    }
    volGen = null;
    volPtrGen = null;
  });
  vol.addEventListener('change', () => {
    // A release from a gesture begun on another phone or track: its value belongs to that one,
    // so put the slider back where this track is.
    const stale = (volGen != null && volGen !== trackGen) || (volPtrGen != null && volPtrGen !== trackGen);
    if (stale) volBack();
    // A change while the pointer is still held can only come from a key: the drag keeps the bar,
    // and the generation it began on, even when this change is not stale yet, so a phone or track
    // replaced afterwards is still not handed the continued drag, its pointerup or its change.
    if (!volPtr) {
      volGen = null;
      volPtrGen = null;
    }
    vol.setAttribute('aria-valuetext', vol.value + '%');
  });
  vol.addEventListener('input', () => {
    if (volGen == null) {
      // A held pointer from an older track keeps its owner across a key's change.
      if (volPtr && volPtrGen != null && volPtrGen !== trackGen) return volBack();
      volGen = trackGen;
    }
    if (volGen !== trackGen || trackKey == null || !now) { // a stale gesture, or no owner
      volBack();
      return;
    }
    volAt = Date.now();
    volShown = Number(vol.value);
    paint(vol, vol.value / 100);
    vol.setAttribute('aria-valuetext', vol.value + '%'); // the level, not 0–100
    clearTimeout(vol.timer);
    // The level and the phone it was dragged on: a callback that fires after a replacement does
    // nothing, instead of setting the old level on the new phone.
    const key = trackKey;
    const level = vol.value / 100;
    vol.timer = setTimeout(() => {
      vol.timer = null;
      if (key == null || key !== trackKey) return;
      if (api.deviceDo) api.deviceDo({ do: 'volume', stream: 'media', level });
    }, 80);
  });
  const volBox = el('div', { class: 'np-volbox', title: t('Media volume') }, [el('span', { class: 'np-ico', attrs: { 'aria-hidden': 'true' } }, [svg(VOL)]), vol]);
  let here = false;
  const out = btn(ON_PHONE, '', () => api.setAudio({ receive: !here }), 'np-out');
  const tools = el('div', { class: 'np-tools' }, [back, fwd, volBox, out]);
  const drawer = el('div', { class: 'np-drawer' }, [el('div', { class: 'np-drawer-in' }, [tools])]);
  const more = btn('<path fill="none" d="M6 8l4 4 4-4"/>', t('More controls'), () => setOpen(!open), 'np-more');
  const box = el('div', { class: 'np', hidden: true }, [
    el('div', { class: 'np-top' }, [
      art,
      el('div', { class: 'np-main' }, [title, sub, posRow]),
      el('div', { class: 'np-ctl' }, [prev, play, next, more]),
    ]),
    drawer,
  ]);
  let open = (() => { try { return localStorage.getItem('td.np.open') === '1'; } catch (_) { return false; } })();
  const setOpen = (v) => {
    open = !!v;
    try { localStorage.setItem('td.np.open', open ? '1' : '0'); } catch (_) { /* this time only */ }
    box.classList.toggle('open', open);
    more.setAttribute('aria-expanded', String(open));
    more.title = open ? t('Fewer controls') : t('More controls');
    more.setAttribute('aria-label', more.title);
    drawer.inert = !open;
  };
  setOpen(open);

  // The art's colour: its average (colourful pixels count more than grey ones), from a tiny copy.
  let tint = '';
  const applyTint = () => {
    const on = UI.npTint() && !!tint;
    box.classList.toggle('tinted', on);
    box.style.setProperty('--np-tint', on ? tint : 'transparent');
  };
  const readTint = (url) => {
    tint = '';
    applyTint();
    if (!url) return;
    const img = new Image();
    img.onload = () => {
      try {
        const c = document.createElement('canvas');
        c.width = c.height = 12;
        const g = c.getContext('2d', { willReadFrequently: true });
        g.drawImage(img, 0, 0, 12, 12);
        const d = g.getImageData(0, 0, 12, 12).data;
        let r = 0, gg = 0, b = 0, n = 0;
        for (let i = 0; i < d.length; i += 4) {
          const w = 1 + (Math.max(d[i], d[i + 1], d[i + 2]) - Math.min(d[i], d[i + 1], d[i + 2])) / 32;
          r += d[i] * w; gg += d[i + 1] * w; b += d[i + 2] * w; n += w;
        }
        if (url !== lastArt) return;
        tint = `rgb(${Math.round(r / n)}, ${Math.round(gg / n)}, ${Math.round(b / n)})`;
        applyTint();
      } catch (_) { /* no tint */ }
    };
    img.src = url;
  };
  window.addEventListener('td-np-tint', applyTint);

  // Write only what changed: a state push repeats most of this card, and a screen reader can take
  // an identical write for a change and announce it again (the same rule as UI.row's hint).
  const setText = (n, v) => { v = String(v); if (n.textContent !== v) n.textContent = v; };
  const setAttr = (n, k, v) => { v = String(v); if (n.getAttribute(k) !== v) n.setAttribute(k, v); };
  const setHidden = (n, v) => { v = !!v; if (n.hidden !== v) n.hidden = v; };
  const setDisabled = (n, v) => { v = !!v; if (n.disabled !== v) n.disabled = v; };
  const clock = (ms) => {
    const s = Math.max(0, Math.round(ms / 1000));
    return s >= 3600 ? Math.floor(s / 3600) + ':' + String(Math.floor(s / 60) % 60).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0') : Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
  };
  // Where it is, moved on between messages while it plays.
  const tick = () => {
    if (!now || box.hidden || dragging) return;
    const d = now.duration;
    const p = Math.min(d || Infinity, Math.max(0, pos()));
    setHidden(posRow, !(d > 0 && now.position >= 0));
    const k = d > 0 ? p / d : 0;
    const sv = String(Math.round(k * 1000));
    if (seek.value !== sv) { seek.value = sv; paint(seek, k); }
    setText(gone, clock(p));
    setText(left, '−' + clock(Math.max(0, d - p)));
    setAttr(seek, 'aria-valuetext', d > 0 ? `${clock(p)} / ${clock(d)}` : clock(p));
  };
  setInterval(tick, 1000);

  return {
    el: box,
    update(s) {
      const m = s.phoneMedia;
      now = UI.isPhone(s) && m && m.now ? m.now : null;
      setHidden(box, !now);
      // The phone and the track these sliders belong to. A new one (or none) repaints them at once,
      // drops a pending volume command, and leaves a gesture in flight bound to its old owner (it
      // ends on its own change or cancel) instead of handing it to the new phone or track.
      const phoneId = (s.phone && s.phone.connected && s.phone.connected.id) || '';
      // A tuple, not fields joined by a newline: a newline inside a title or an artist would let
      // two different tracks share a key.
      const key = now ? JSON.stringify([phoneId, now.app, now.title, now.artist, now.album, now.duration]) : null;
      if (key !== trackKey) {
        trackKey = key;
        trackGen++;
        dragging = false;
        clearTimeout(vol.timer);
        vol.timer = null;
        volAt = 0;
      }
      if (!now) return;
      if (now.art !== lastArt) {
        lastArt = now.art;
        art.style.backgroundImage = now.art ? `url("${now.art}")` : '';
        art.classList.toggle('none', !now.art);
        readTint(now.art);
      }
      setText(title, now.title);
      setText(sub, [now.artist, now.appName].filter(Boolean).join(', '));
      if (paintedPlaying !== !!now.playing) { // keep the icon node: only a real change replaces it
        paintedPlaying = !!now.playing;
        play.replaceChildren(svg(now.playing ? PAUSE : PLAY));
      }
      const playLabel = now.playing ? t('Pause') : t('Play');
      if (play.title !== playLabel) play.title = playLabel;
      setAttr(play, 'aria-label', playLabel);
      setDisabled(prev, !now.prev);
      setDisabled(next, !now.next);
      setDisabled(seek, !now.seek);
      setHidden(back, !now.seek);
      setHidden(fwd, !now.seek);
      const qs = (s.phone && s.phone.qs) || null;
      setHidden(volBox, !qs || qs.volume == null || !api.deviceDo);
      if (!volBox.hidden && Date.now() - volAt > 1500) {
        const vv = String(Math.round(qs.volume * 100));
        if (vol.value !== vv) { vol.value = vv; paint(vol, qs.volume); }
        volShown = Number(vol.value);
        setAttr(vol, 'aria-valuetext', vol.value + '%');
      }
      setHidden(out, !api.setAudio || !s.audio);
      if (!out.hidden) {
        here = !!s.audio.receive;
        if (paintedHere !== here) { paintedHere = here; out.replaceChildren(svg(here ? ON_HERE : ON_PHONE)); }
        const outLabel = here ? t('Playing on this computer: click to play on the phone') : t('Playing on the phone: click to play on this computer');
        if (out.title !== outLabel) out.title = outLabel;
        setAttr(out, 'aria-label', outLabel);
        out.classList.toggle('on', here);
      }
      setHidden(more, !now.seek && volBox.hidden && out.hidden); // nothing to open
      tick();
    },
  };
};
