// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Audio › the mixer: which computers play this computer's sound, on which of their speakers and how
// loud on each (From), and the same for each computer's sound here (To). Several at once, a volume per
// speaker. Multi-device lists every connected computer (state.audio.edges, shared/sound-mesh.js and
// mac/mesh/audioset.js); one-to-one the other computer. The routes live with the receiver
// (shared/sound-route.js). Every computer's speakers are listed (wired, Bluetooth, HDMI…) as soon as it's
// connected, each with a volume and, behind its gear, a delay so speakers of different speeds play in step.
// This device: the system's own output, and (Windows) more of its speakers at once (windows/own-sound.js).
//
// UI.soundMixer() → {el, update(state)}. Rows are kept while the devices and speakers stay the same,
// so a slider being dragged isn't rebuilt under the pointer. When a speaker is added or removed, or
// the device behind a row changes, they are rebuilt, and the focused control is found again by its
// device, speaker and action, so the keyboard stays where it was while that control still exists
// (never moved to another one). A refresh that changes nothing writes no text or name again, so
// nothing is re-announced. A delay row closes on Escape, and the gear takes the keyboard back. A link
// drop empties the client and, because the receiver's routes reset, the speaker list too: the rows
// are rebuilt, a focused control that still exists (the device tick) is found again by identity, a
// slider mid-drag is replaced and its value comes back from the route on reconnect, and a different
// peer still rebuilds with no focus carried over. A slider's delayed commit is bound to the row that
// made it: if that row is rebuilt, or its device or direction changes, the edit is dropped, never
// written elsewhere. A drop rebuilds the row, so its pending edit is dropped too; the receiver's
// owner check (shared/sound-route.js) still refuses an edit named for another device.
'use strict';

(function () {
  const t = (k, v) => I18n.t(k, v);
  const OSNAME = { mac: 'macOS', win: 'Windows', windows: 'Windows', linux: 'Linux', android: 'Android', ios: 'iPhone', tv: 'TV' };
  const live = (x) => x === true || !!(x && x.status === 'live');
  const pct = (v) => Math.round((Number(v) || 0) * 100) + '%';
  // Write only what changed: a refresh that writes the same text or name again can be taken by a
  // screen reader for a change and announced again (the same rule as UI.row's hint).
  const setText = (n, v) => { v = String(v); if (n.textContent !== v) n.textContent = v; };
  const setAttr = (n, k, v) => { v = String(v); if (n.getAttribute(k) !== v) n.setAttribute(k, v); };
  const setHidden = (n, v) => { if (n.hidden !== v) n.hidden = v; };
  const setChecked = (n, v) => { if (n.checked !== !!v) n.checked = !!v; };
  const setDisabled = (n, v) => { if (n.disabled !== v) n.disabled = v; };
  const setFill = (input, fill) => {
    if (input.style.getPropertyValue?.('--fill') !== fill) input.style.setProperty('--fill', fill);
  };
  // A speaker control's name: the translated action, then the speaker it acts on
  // ("Volume: Desk speakers"), so a screen reader tells the tick, sliders and gear apart.
  const spoken = (action, name) => (name ? action + ': ' + name : action);
  const playOn = (name) => t('Play on {me}', { me: name });

  function checkbox(onChange, label) {
    const el = UI.el('input', { class: 'smx-check', attrs: { type: 'checkbox', 'aria-label': label || '' } });
    el.onchange = () => onChange(el.checked);
    return el;
  }

  // A range with its percentage; onInput(v) at once, onCommit(v, at) shortly after the last move, `at`
  // being what bind() returned at that move (where the edit was made, so a commit that outlives its
  // row is dropped instead of written to whatever is there now).
  function volume(onInput, onCommit, label, bind) {
    const input = UI.el('input', { class: 'smx-range', attrs: { type: 'range', min: '0', max: '1', step: '0.01', 'aria-label': label || t('Volume') } });
    const out = UI.el('span', { class: 'smx-pct' });
    let timer = null;
    let dragging = false;
    const paint = () => {
      setText(out, pct(input.value));
      setAttr(input, 'aria-valuetext', out.textContent);
      setFill(input, (Number(input.value) * 100) + '%');
    };
    input.oninput = () => {
      dragging = true;
      paint();
      if (onInput) onInput(Number(input.value));
      clearTimeout(timer);
      const at = bind && bind();
      timer = setTimeout(() => { dragging = false; onCommit(Number(input.value), at); }, 150);
    };
    return {
      els: [input, out],
      setName(name) { setAttr(input, 'aria-label', spoken(t('Volume'), name)); },
      set(v) {
        if (dragging || v == null) return;
        if (input.value !== String(v)) input.value = String(v);
        paint();
      },
    };
  }

  // A speaker's sync: a gear that opens a delay slider under the row (0–500 ms).
  let syncSeq = 0; // each gear's row gets its own id, so aria-controls names exactly one
  // fallback() is the tick of the row this speaker belongs to, blocked() says a dialog in front
  // owns the keyboard. Hiding the row under the keyboard must never leave it on the page body.
  function syncer(onCommit, name, bind, fallback, blocked) {
    let who = name || '';
    const rowId = 'smx-sync-' + (++syncSeq);
    const gear = UI.el('button', { class: 'smx-gear', attrs: { type: 'button', 'aria-label': spoken(t('Sync'), who), title: t('Sync'), 'aria-expanded': 'false', 'aria-controls': rowId } });
    gear.innerHTML = '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3 6h9 M15 6h2 M3 14h2 M8 14h9"/><circle cx="13.5" cy="6" r="1.8"/><circle cx="6.5" cy="14" r="1.8"/></svg>';
    const input = UI.el('input', { class: 'smx-range', attrs: { type: 'range', min: '0', max: '500', step: '5', 'aria-label': spoken(t('Delay'), who) } });
    const out = UI.el('span', { class: 'smx-pct' });
    const row = UI.el('div', { class: 'smx-sync', attrs: { id: rowId } }, [UI.el('span', { class: 'smx-sync-label', text: t('Delay') }), input, out]);
    let timer = null;
    let dragging = false;
    // The row's visibility and the gear's aria-expanded change together, from a click, a render or
    // Escape. Whenever the row closes with the keyboard in it, the keyboard goes to the gear if
    // that is still shown and enabled, else to the row's tick, and never to a hidden slider. A
    // dialog in front owns the keyboard, so nothing is handed back behind it.
    const shown = (n) => { for (let x = n; x; x = x.parentNode) if (x.hidden) return false; return true; };
    const handBack = () => {
      const tick = fallback && fallback();
      const to = shown(gear) && !gear.disabled ? gear : tick && shown(tick) && !tick.disabled ? tick : null;
      if (to) to.focus();
    };
    const show = (on) => {
      const had = !on && !row.hidden && typeof document !== 'undefined' && document.activeElement === input;
      setHidden(row, !on);
      gear.classList.toggle('on', on);
      setAttr(gear, 'aria-expanded', on ? 'true' : 'false');
      if (had && !(blocked && blocked())) handBack();
    };
    show(false);
    const paint = () => { setText(out, t('{ms} ms', { ms: input.value })); setAttr(input, 'aria-valuetext', out.textContent); setFill(input, (Number(input.value) / 5) + '%'); };
    const onKey = (e) => {
      if (e.key !== 'Escape' || row.hidden) return;
      e.preventDefault();
      const onInput = typeof document !== 'undefined' && document.activeElement === input;
      show(false);
      if (!onInput && shown(gear) && !gear.disabled) gear.focus();
    };
    gear.onclick = () => show(row.hidden);
    gear.onkeydown = onKey;
    input.oninput = () => {
      dragging = true;
      paint();
      clearTimeout(timer);
      const at = bind && bind();
      timer = setTimeout(() => { dragging = false; onCommit(Number(input.value), at); }, 200);
    };
    input.onkeydown = onKey;
    return {
      gear,
      row,
      input,
      hide: () => show(false),
      setName(n) { who = n || ''; setAttr(gear, 'aria-label', spoken(t('Sync'), who)); setAttr(input, 'aria-label', spoken(t('Delay'), who)); },
      set(v) {
        if (dragging) return;
        const value = String(Math.max(0, Math.min(500, Number(v) || 0)));
        if (input.value !== value) input.value = value;
        paint();
      },
    };
  }

  // This computer's speakers (the windows' device ids), as the settings window sees them; also told to the
  // sound classes, so every connected device's mixer lists them before any sound plays.
  const HIDE = /TwinDesk-(Capture|Sound)|twindesk_(cap|sound)/i;
  let mine = [];
  let mineKey = '';
  const listeners = new Set();
  async function relistMine() {
    try {
      const all = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'audiooutput' && d.deviceId !== 'communications' && !HIDE.test(d.label));
      const def = all.find((d) => d.deviceId === 'default');
      const defName = def ? def.label.replace(/^Default\s*[-–]\s*/i, '') : '';
      const real = all.filter((d) => d.deviceId !== 'default');
      const defId = (real.find((d) => d.label === defName) || {}).deviceId || '';
      mine = real.map((d) => ({ id: d.deviceId, name: d.label || t('Speaker'), ...(d.deviceId === defId ? { def: true } : {}) }));
    } catch (_) { return; }
    const k = JSON.stringify(mine);
    if (k === mineKey) return;
    mineKey = k;
    if (UI.api && UI.api.soundSpeakers) UI.api.soundSpeakers(mine);
    for (const fn of listeners) fn();
  }
  if (navigator.mediaDevices) {
    navigator.mediaDevices.addEventListener('devicechange', relistMine);
    setTimeout(relistMine, 0);
  }

  // The devices the mixer shows, the same shape in Multi-device and one-to-one.
  // From (out): phones too (they play this computer's sound on their System default); To (in): computers.
  function devicesOf(s, dir) {
    const a = s.audio || {};
    if (Array.isArray(a.edges)) return a.edges.filter((e) => dir === 'out' || !/^(android|ios)$/.test(e.os || ''));
    // One-to-one: the other device, a phone or TV too, connected or not (its switches work either way).
    // 'peer' stays the IPC sentinel this row routes with; its focus identity is the real client id, so
    // a rebuild after the peer changes never hands one peer's control to another with the same speaker id.
    const p = UI.peer(s);
    const connected = s.client !== undefined ? !!s.client : !!(s.link && s.link.state === 'connected');
    if (!p || !p.name) return [];
    return [{ connected, phone: !!p.phone,
      id: 'peer', focusId: (s.client && s.client.id) || '', name: p.name, os: p.os, sendOn: !!a.send, recvOn: !!a.receive, sending: live(a.sending), receiving: live(a.receiving),
      accepts: a.macAccepts !== undefined ? !!a.macAccepts : !!a.peerAccepts, remote: a.remote || null, local: a.local || null,
    }];
  }

  // The Audio page's switch at the top. One-to-one: both ways with the other computer, as before. Multi-device:
  // on only opens the page, with no device ticked (each is ticked in the mixer); off turns sound off with
  // every device, both ways. On while any device plays or hears sound.
  let meshOpen = false;
  UI.soundMaster = {
    get(s, plain) {
      const a = (s && s.audio) || {};
      if (!Array.isArray(a.edges)) return plain(s);
      return meshOpen || a.edges.some((e) => e.sendOn || e.recvOn);
    },
    set(v, s, plain) {
      const a = (s && s.audio) || {};
      if (!Array.isArray(a.edges)) return plain(v);
      meshOpen = !!v;
      if (v) return;
      for (const e of a.edges) {
        if (e.sendOn) UI.api.setConsent(e.id, 'audio', 'out', false);
        if (e.recvOn) UI.api.setConsent(e.id, 'audio', 'in', false);
      }
      UI.api.setAudio({ send: false, receive: false });
    },
  };

  UI.soundMixer = function () {
    const api = UI.api;
    let tab = 'out';
    let s = null;
    let shape = '';
    const rows = new Map(); // key → {update(d)}
    const secs = new Map(); // device id → its section, kept across a rename
    let selfSec = null;
    const title = UI.el('span');
    const seg = UI.segmented([
      { value: 'out', label: UI.fill(t('From {me}')) },
      { value: 'in', label: UI.fill(t('To {me}')) },
    ], (v) => { tab = v; seg.set(v); if (v === 'out') readVolume(); render(); });
    seg.set(tab);
    const list = UI.el('div', { class: 'smx smx-sections' });
    const empty = UI.el('div', { class: 'smx-empty hint' });
    const syncSw = UI.switch((v) => api.setAudio({ sync: v }), { label: t('Keep speakers in sync') });
    const syncRow = UI.row(t('Keep speakers in sync'), t('Every computer plays 0.2 s late, so speakers in one room play together.'), [syncSw]);
    const head = UI.el('div', { class: 'card-title smx-head' }, [title, UI.el('span', { class: 'actions' }, [seg.el])]);
    // A section per device: this one first (From), then each connected computer with its speakers.
    const syncCard = UI.el('div', { class: 'card smx-card' }, [syncRow]);
    const el = UI.el('div', { class: 'card-wrap' }, [head, list, empty, syncCard]);
    // A section's header is kept and renamed in place: a device rename keeps its id, so the same
    // section stays and only its text changes (its rows are never rebuilt).
    const section = (name, sub, child) => {
      const b = UI.el('b', { text: name });
      const subEl = sub ? UI.el('span', { class: 'smx-sub', text: sub }) : null;
      return {
        el: UI.el('div', { class: 'card smx-card smx-section' }, [UI.el('div', { class: 'smx-sec-head' }, [b, subEl]), child]),
        setName(next, nextSub) {
          setText(b, next);
          if (subEl) setText(subEl, nextSub || '');
        },
      };
    };

    // Keyboard focus across a rebuild: a row's controls are recreated when the device or speaker list
    // changes, so the focused control is found again by what it is (device, speaker, action), never by
    // its old node. A control whose speaker went away matches nothing, and nothing takes its place;
    // focus outside the mixer is left alone. Focusing sends no route.
    // Direct lists its one computer as 'peer', but the row's identity is the real client id behind it.
    // A link drop empties the client for a moment: the last known owner is kept, so a control that
    // still exists (the device tick) keeps the keyboard by identity, while a different peer still
    // changes the key and rebuilds. 'peer' only before any client was ever seen. This is a read:
    // only render() records a new owner, so a timer or a stale control's check can never move it.
    let peerOwner = '';
    const ownerOf = (d) => d.focusId || (d.id === 'peer' && peerOwner ? peerOwner : d.id);
    const noteOwner = (d) => { if (d.id === 'peer' && d.focusId) peerOwner = d.focusId; };
    const focusable = (el, id) => { el.__smxFocus = id; return el; };
    const activeFocus = () => (typeof document !== 'undefined' && document.activeElement && document.activeElement.__smxFocus) || '';
    // A control is focusable only while it and its ancestors are shown, as a browser refuses hidden ones.
    const visible = (n) => { for (let x = n; x; x = x.parentNode) if (x.hidden) return false; return true; };
    // A dialog in front (the update prompt, a sheet) owns the keyboard: never hand it back behind
    // one. A dialog this mixer lives inside is not in front of it.
    const modalInFront = () => {
      if (typeof document === 'undefined' || typeof document.querySelectorAll !== 'function') return false;
      try {
        return [...document.querySelectorAll('[aria-modal="true"], dialog[open]')].some((m) => m && !m.hidden
          && (!m.getClientRects || m.getClientRects().length)
          && !(m.contains && m.contains(list)) && !(m.contains && list.contains && list.contains(m)));
      } catch (_) { return false; }
    };
    function focusBack(id) {
      if (!id) return;
      // A state push usually leaves the very same control focused. Only search the
      // tree for a replacement if focus moved or the control became unavailable.
      const active = document.activeElement;
      if (active?.__smxFocus === id && !active.disabled && list.contains?.(active) && visible(active)) return;
      if (modalInFront()) return;
      const find = (n, want) => {
        if (!n) return null;
        if (n.__smxFocus === want) return n;
        for (const c of n.children || []) {
          const hit = find(c, want);
          if (hit) return hit;
        }
        return null;
      };
      const usable = (n) => !!n && !!n.focus && visible(n) && !n.disabled;
      let el = find(list, id);
      // A delay whose disclosure collapsed is hidden: its gear takes the keyboard if it is still
      // shown and enabled, else the tick of the row it belongs to (the speaker was switched off).
      if (!usable(el) && /\|delay$/.test(id)) {
        el = find(list, id.replace(/\|delay$/, '|gear'));
        if (!usable(el)) el = find(list, /^dev\|/.test(id) ? id.replace(/\|spk:[^|]+\|delay$/, '|tick') : id.replace(/\|delay$/, '|check'));
      }
      if (!usable(el)) return;
      // Focus it again without scrolling the page to it (the same pattern as the mesh sidebar).
      try { el.focus({ preventScroll: true }); } catch (_) { el.focus(); }
    }
    // A speaker's tick, volume, gear and delay, each told apart by its device and action.
    const markSpeaker = (prefix, o, c, vol, sync) => {
      focusable(c, prefix + '|spk:' + o.id + '|check');
      focusable(vol.els[0], prefix + '|spk:' + o.id + '|vol');
      focusable(sync.gear, prefix + '|spk:' + o.id + '|gear');
      focusable(sync.input, prefix + '|spk:' + o.id + '|delay');
    };

    // This computer's own speakers (From): the system's output (it plays the sound itself: ticked, it isn't muted
    // while sending) at the system volume, then every other speaker of this computer, each a copy of its sound
    // with its own volume and delay (windows/own-sound.js; never from a capture that hears TwinDesk: no echo).
    let sysVol = null;
    const selfCheck = checkbox((on) => api.setAudio({ muteLocal: !on }), UI.fill(t('Play on {me} too')));
    const selfVol = volume(null, (v) => api.soundVolume && api.soundVolume(v).then((r) => { sysVol = r && r.volume; }), t('Volume'));
    // This row is moved into a new section on every rebuild, which blurs a focused child in a real
    // browser: both controls carry an identity so they are found again after that reparent.
    focusable(selfCheck, 'self|sys|check');
    focusable(selfVol.els[0], 'self|sys|vol');
    const selfName = UI.el('span', { class: 'smx-name' });
    const selfSub = UI.el('span', { class: 'smx-sub', text: t('System default') });
    const ownBox = UI.el('div', { class: 'smx-outs' });
    const ownNote = UI.el('div', { class: 'hint smx-note' });
    // System default: Windows' default output plays it, as always (and as older TwinDesks expect). Choose
    // devices: also the speakers ticked here, each a copy with its own volume and delay. Where this app
    // can't (Linux, the Mac for now) there is no choice: the system's output.
    const modeSeg = UI.segmented([
      { value: 'system', label: t('System default') },
      { value: 'custom', label: t('Choose devices') },
    ], (v) => { modeSeg.set(v); if (api.soundOwn) api.soundOwn({ mode: v }); });
    const modeRow = UI.el('div', { class: 'smx-mode' }, [modeSeg.el]);
    const selfRow = UI.el('div', { class: 'smx-dev smx-self' }, [
      modeRow,
      UI.el('div', { class: 'smx-out smx-sysrow' }, [UI.el('label', { class: 'smx-line' }, [selfCheck, selfName, selfSub]), UI.el('span', { class: 'smx-vol' }, selfVol.els)]),
      ownBox, ownNote,
    ]);
    let saidDef = '';
    let ownKey = '';
    const ownRows = new Map();
    function paintOwn() {
      const a = (s && s.audio) || {};
      const own = a.own || null; // null: this app can't (yet) play on more of its speakers
      const custom = !!own && !!api.soundOwn && own.mode === 'custom';
      const route = custom ? own.outs || [] : [];
      const extra = custom ? mine.filter((o) => !o.def) : [];
      const def = mine.find((o) => o.def);
      setText(selfName, def ? def.name : UI.fill('{me}'));
      selfVol.setName(def ? def.name : ''); // this computer's own volume names the speaker it plays on
      setHidden(modeRow, !own || !api.soundOwn);
      modeSeg.set(custom ? 'custom' : 'system');
      if (own && api.soundOwn && def && def.id !== saidDef) { saidDef = def.id; api.soundOwn({ def: def.id }); } // never a copy on the default one
      // The key is the speakers' ids, never their names: a rename refreshes the kept row in place,
      // while a speaker added or removed (or the own-sound support appearing) still rebuilds it.
      const k = extra.map((o) => o.id).join('|') + '|' + !!own;
      if (k !== ownKey) {
        ownKey = k;
        for (const x of ownRows.values()) x.retire();
        ownRows.clear();
        ownBox.textContent = '';
        for (const o of extra) {
          const life = { on: true }; // until this row is rebuilt
          const set = (patch, at) => {
            if (at && !at.on) return; // the row that made this edit is gone: never write it elsewhere
            const cur = ((s && s.audio && s.audio.own) || {}).outs || [];
            const next = cur.filter((x) => x.id !== o.id);
            if (patch) next.push({ id: o.id, vol: 1, delay: 0, ...(cur.find((x) => x.id === o.id) || {}), ...patch });
            api.soundOwn && api.soundOwn(next);
          };
          const bind = () => life;
          const c = checkbox((on) => set(on ? {} : null), playOn(o.name));
          const vol = volume(null, (v, at) => set({ vol: v }, at), spoken(t('Volume'), o.name), bind);
          const sync = syncer((ms, at) => set({ delay: ms }, at), o.name, bind, () => c, modalInFront);
          markSpeaker('self', o, c, vol, sync);
          const volEl = UI.el('span', { class: 'smx-vol' }, [...vol.els, sync.gear]);
          const oname = UI.el('span', { class: 'smx-oname', text: o.name });
          const r = UI.el('div', { class: 'smx-out' }, [UI.el('label', { class: 'smx-line' }, [c, oname]), volEl]);
          ownBox.append(r, sync.row);
          ownRows.set(o.id, { c, vol, sync, volEl, r, oname, retire() { life.on = false; } });
        }
      }
      for (const o of extra) {
        const x = ownRows.get(o.id);
        // The row is kept while the speaker's id stays, so every name follows a rename here.
        setAttr(x.c, 'aria-label', playOn(o.name));
        setText(x.oname, o.name);
        x.vol.setName(o.name);
        x.sync.setName(o.name);
        const on = route.find((y) => y.id === o.id);
        setChecked(x.c, on);
        setDisabled(x.c, !own || !api.soundOwn);
        setHidden(x.volEl, !on);
        if (!on) x.sync.hide();
        x.r.classList.toggle('off', !on);
        if (on) { x.vol.set(on.vol); x.sync.set(on.delay); }
      }
      setHidden(ownBox, !extra.length);
      setText(ownNote, !custom ? '' : !extra.length ? t('No other speaker on this computer') : own.unsupported ? t(own.unsupported) : '');
      setHidden(ownNote, !ownNote.textContent);
    }
    listeners.add(() => { if (s) render(); });
    let volAt = 0;
    function readVolume() {
      if (!api.soundVolume) return;
      volAt = Date.now();
      api.soundVolume().then((r) => {
        sysVol = r && r.volume;
        // volume.set skips only a slider being moved. One that merely has the keyboard must follow the
        // volume keys: a slider keeps the focus after a click, and the next arrow key steps from its value.
        selfVol.set(sysVol);
        selfRow.classList.toggle('novol', sysVol == null);
      }).catch(() => {});
    }
    readVolume();

    // outs null: the device's System default (no route: its default speaker, as before the mixer).
    // The write names the device it was made on: Direct routes with the 'peer' sentinel, so a peer
    // change that the shown state hasn't caught up with yet must not take this edit (sound-route.js).
    function setRoute(d, outs) {
      if (api.soundRoute) api.soundRoute({ id: d.id, dir: tab, outs, owner: ownerOf(d) });
    }

    function onOf(d) { return tab === 'out' ? d.sendOn : d.recvOn; }
    function sideOf(d) { return tab === 'out' ? d.remote : d.local; }
    function setOn(d, on) {
      const dir = tab === 'out' ? 'out' : 'in';
      if (d.id !== 'peer' && api.setConsent) api.setConsent(d.id, 'audio', dir, on);
      else api.setAudio(dir === 'out' ? { send: on } : { receive: on });
    }

    function status(d) {
      if (d.connected === false) return { text: t('Not connected'), cls: '' };
      if (!onOf(d)) return { text: '', cls: '' };
      const side = sideOf(d);
      const ms = side && side.lat ? ', ' + t('{ms} ms', { ms: side.lat }) : '';
      if (tab === 'out') {
        if (d.sending) return { text: t('Playing') + ms, cls: 'good' };
        if (!d.accepts) return { text: t('Turned off on {device}', { device: d.name }), cls: '' };
        return { text: t('Connecting…'), cls: '' };
      }
      if (d.receiving) return { text: t('Playing') + ms, cls: 'good' };
      return { text: t('Waiting for {device}', { device: d.name }), cls: '' };
    }

    function deviceRow(d0) {
      let d = d0;
      // A delayed slider commit is bound to this row: its device, the direction shown then, and the
      // row's lifetime. A rebuild retires the row, and a commit from a retired row (or from another
      // device or direction) is dropped instead of writing its value to whatever is there now.
      const life = { on: true };
      const bind = () => ({ owner: ownerOf(d), dir: tab, life });
      const still = (at) => !!at && at.life.on && at.owner === ownerOf(d) && at.dir === tab;
      const check = checkbox((on) => setOn(d, on), d.name);
      const name = UI.el('span', { class: 'smx-name', text: d.name });
      const sub = UI.el('span', { class: 'smx-sub' });
      const st = UI.el('span', { class: 'smx-status' });
      const outsEl = UI.el('div', { class: 'smx-outs' });
      // System default (its default speaker plays it, as always) or Choose devices (the speakers ticked below).
      const modeSeg = UI.segmented([
        { value: 'system', label: t('System default') },
        { value: 'custom', label: t('Choose devices') },
      ], (v) => {
        modeSeg.set(v);
        if (v === 'system') return setRoute(d, null);
        const side = sideOf(d);
        const def = side && (side.outs || []).find((o) => o.def);
        if (!onOf(d)) setOn(d, true);
        setRoute(d, route.length ? route : def ? [{ id: def.id, vol: 1 }] : []);
      });
      const modeRow = UI.el('div', { class: 'smx-mode' }, [modeSeg.el]);
      // Re-marked on every update: the row can outlive a change of the owner behind it.
      const markRow = () => {
        focusable(check, 'dev|' + ownerOf(d) + '|tick');
        [...modeSeg.el.children].forEach((b, i) => focusable(b, 'dev|' + ownerOf(d) + '|mode:' + (i ? 'custom' : 'system')));
      };
      markRow();
      const row = UI.el('div', { class: 'smx-dev' }, [
        UI.el('div', { class: 'smx-top' }, [UI.el('label', { class: 'smx-line' }, [check, name, sub]), st]), modeRow, outsEl,
      ]);
      const outRows = new Map();
      let route = [];
      function outRow(o) {
        const c = checkbox((on) => {
          const next = route.filter((r) => r.id !== o.id);
          if (on) next.push({ id: o.id, vol: 1 });
          if (!next.length) { c.checked = true; return; } // the last one stays: untick the device to stop its sound there
          route = next;
          if (on && !onOf(d)) setOn(d, true); // a speaker ticked: this device plays (or sends) it
          setRoute(d, next);
        }, playOn(o.name));
        const vol = volume(null, (v, at) => {
          if (!still(at)) return;
          route = route.map((r) => (r.id === o.id ? { ...r, vol: v } : r));
          setRoute(d, route);
        }, spoken(t('Volume'), o.name), bind);
        const sync = syncer((ms, at) => {
          if (!still(at)) return;
          route = route.map((r) => (r.id === o.id ? { ...r, delay: ms } : r));
          setRoute(d, route);
        }, o.name, bind, () => check, modalInFront);
        const volEl = UI.el('span', { class: 'smx-vol' }, [...vol.els, sync.gear]);
        const oname = UI.el('span', { class: 'smx-oname', text: o.name });
        const r = UI.el('div', { class: 'smx-out' }, [UI.el('label', { class: 'smx-line' }, [c, oname]), volEl]);
        outsEl.append(r, sync.row);
        markSpeaker('dev|' + ownerOf(d), o, c, vol, sync);
        return {
          update(rt, devOn, name, owner) {
            // The row is kept while the speaker's id stays, so every name follows a rename here.
            setAttr(c, 'aria-label', playOn(name));
            setText(oname, name);
            vol.setName(name);
            sync.setName(name);
            markSpeaker('dev|' + owner, o, c, vol, sync);
            const hit = devOn ? rt.find((x) => x.id === o.id) : null;
            setChecked(c, hit);
            setHidden(volEl, !hit);
            if (!hit) sync.hide();
            r.classList.toggle('off', !hit);
            if (hit) { vol.set(hit.vol); sync.set(hit.delay); }
          },
          lock(on) {
            setDisabled(c, on);
            setAttr(c, 'title', on ? t('At least one speaker plays it. Untick the device to stop its sound there') : '');
          },
        };
      }
      return {
        el: row,
        retire() { life.on = false; },
        update(next) {
          d = next;
          const on = onOf(d);
          setChecked(check, on);
          setText(name, d.name);
          setAttr(check, 'aria-label', name.textContent); // follows a rename
          setAttr(modeSeg.el, 'aria-label', name.textContent); // the group's name is the device it belongs to
          setText(sub, OSNAME[d.os] || '');
          row.classList.toggle('off', !on);
          const stt = status(d);
          setText(st, stt.text);
          if (st.className !== 'smx-status ' + stt.cls) st.className = 'smx-status ' + stt.cls;
          const side = sideOf(d);
          const outs = side ? side.outs || [] : []; // every speaker it has, ticked or not
          route = (side && Array.isArray(side.route)) ? side.route.slice() : [];
          const choose = !!(side && side.choose); // a phone (or an older TwinDesk): its System default only
          const custom = choose && !!side.custom;
          setHidden(modeRow, !outs.length || !choose);
          modeSeg.set(custom ? 'custom' : 'system');
          setHidden(outsEl, !outs.length || !custom);
          const def = outs.find((o) => o.def);
          if (!choose && def && !st.textContent) setText(st, t('Plays on {speaker}', { speaker: def.name }));
          if (!outs.length && d.connected !== false && !st.textContent) setText(st, t('Its speakers show once it says them (an older TwinDesk there: once the sound plays)'));
          markRow();
          for (const o of outs) {
            if (!outRows.has(o.id)) outRows.set(o.id, outRow(o));
            outRows.get(o.id).update(route, on, o.name, ownerOf(d));
          }
          const ticked = on && custom ? route.filter((r) => outs.some((o) => o.id === r.id)) : [];
          for (const [id, x] of outRows) x.lock(ticked.length === 1 && ticked[0].id === id); // the last one can't go
        },
      };
    }

    function render() {
      if (!s) return;
      const keepFocus = activeFocus();
      const a = s.audio || {};
      const devs = devicesOf(s, tab);
      const me = UI.fill('{me}');
      const [fromBtn, toBtn] = seg.el.children;
      setText(fromBtn, t('From this device'));
      setText(toBtn, t('To this device'));
      setText(title, tab === 'out' ? t('Play this device’s sound on') : t('Play on this device'));
      setAttr(seg.el, 'aria-label', title.textContent); // the heading, as the From/To group's name
      // Rebuilt only when what's listed changes (the device behind a row, its switch, its speakers).
      // The owner, not the routing id: Direct lists every peer as 'peer', so keying by that would keep
      // one peer's row (and a focused control in it) when another peer with the same speakers arrives.
      // The only place a Direct owner is recorded: every read below (and in a timer) is pure.
      for (const d of devs) noteOwner(d);
      const key = tab + '|' + devs.map((d) => {
        const side = sideOf(d);
        return ownerOf(d) + ':' + ((side && side.outs) || []).map((o) => o.id).join(',');
      }).join('|');
      if (key !== shape) {
        shape = key;
        for (const r of rows.values()) r.retire();
        rows.clear();
        secs.clear();
        list.textContent = '';
        selfSec = tab === 'out' ? section(t('This device'), me, selfRow) : null;
        if (selfSec) list.append(selfSec.el);
        for (const d of devs) {
          const r = deviceRow(d);
          rows.set(ownerOf(d), r);
          const sec = section(d.name, OSNAME[d.os] || '', r.el);
          secs.set(ownerOf(d), sec);
          list.append(sec.el);
        }
      }
      // A device can be renamed without changing id, so its header follows it in place.
      if (selfSec) selfSec.setName(t('This device'), me);
      for (const d of devs) secs.get(ownerOf(d)).setName(d.name, OSNAME[d.os] || '');
      // The system output can be unticked (muted while sending) only while something else plays this sound:
      // another device, or a speaker picked here. Else it's ticked and stays so (unticking would do nothing).
      const elsewhere = devs.some((d) => d.sendOn) || !!(a.own && a.own.mode === 'custom' && (a.own.outs || []).length);
      setAttr(selfCheck, 'aria-label', UI.fill(t('Play on {me} too'))); // follows a rename
      setChecked(selfCheck, !a.muteLocal || !elsewhere);
      setDisabled(selfCheck, !elsewhere);
      setAttr(selfCheck, 'title', elsewhere ? '' : t('Plays here while nothing else plays this sound'));
      if (tab === 'out') paintOwn();
      if (tab === 'out' && Date.now() - volAt > 1500 && el.offsetParent) readVolume(); // the slider follows Windows' volume
      for (const d of devs) rows.get(ownerOf(d)).update(d);
      setHidden(empty, devs.length > 0);
      setText(empty, tab === 'out' ? t('No other computer is connected: its speakers show here once it is.') : t('No computer is connected.'));
      setHidden(syncCard, tab !== 'out' || !devs.length);
      syncSw.set(!!a.sync);
      syncRow.setHint(a.sync && !a.muteLocal ? t('Every computer plays 0.2 s late, so speakers in one room play together. {me}’s own speakers play without the delay.') : t('Every computer plays 0.2 s late, so speakers in one room play together.'));
      focusBack(keepFocus);
    }

    return {
      el,
      update(state) {
        s = state;
        render();
      },
    };
  };
})();
