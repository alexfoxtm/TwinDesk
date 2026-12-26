// TwinDesk — Copyright (C) 2026 inukaasith, Erdoğan Yeşil. GPL-3.0, see LICENSE.
// Display › Mac → PC: this Mac's screen on the PC (Monitor 2). Extend/Mirror, which display, the TwinDesk virtual display, stream quality,
// input from Monitor 2, live stats.
'use strict';

// Screen Recording refused (denied or restricted): no picture can be captured. An absent state,
// 'unknown' or 'not-determined' is not a refusal: sharing may still ask macOS.
const screenDenied = (s) => ['denied', 'restricted'].includes(s && s.permissions && s.permissions.screen);

UI.tab({
  id: 'share',
  group: 'Display',
  order: 10,
  title: I18n.t('Share screen'),
  heading: I18n.t('Share screen'),
  icon: 'display',
  desc: I18n.t('Choose a Mac display and the device that should receive it.'),
  color: 'linear-gradient(#5ac8fa, #0a84ff)',
  deviceContext: false,
  featureArt: false,
  // Without Screen Recording the switch starts nothing and is disabled; while sharing is on it
  // stays usable, as it is the way to stop.
  master: { label: I18n.t('Share with connected devices'), tintBody: false, get: (s) => s.sharing?.on, set: (v) => UI.api.setSharing(v), disabled: (s) => screenDenied(s) && !(s.sharing && s.sharing.on) },
  badge: (s) => (s.stream?.targets?.some((target) => target.sharing) || s.sharing?.on ? 'on' : ''),
  build(body) {
    const { el, api } = UI;
    const PRESETS = [
      { label: '1280 × 720', width: 1280, height: 720, hiDPI: false },
      { label: '1920 × 1080', width: 1920, height: 1080, hiDPI: false },
      { label: '2560 × 1440', width: 2560, height: 1440, hiDPI: false },
      { label: '1920 × 1080 HiDPI (3840 × 2160 px)', width: 1920, height: 1080, hiDPI: true },
      { label: '2560 × 1440 HiDPI (5120 × 2880 px)', width: 2560, height: 1440, hiDPI: true },
    ];
    const presetOptions = PRESETS.map((p, i) => ({ value: i, label: p.label }));
    const presetIndex = (v) => PRESETS.findIndex((p) => p.width === v.width && p.height === v.height && p.hiDPI === !!v.hiDPI);
    const sizeLabel = (v) => `${v.width} × ${v.height}${v.hiDPI ? ' HiDPI' : ''}`;
    const STATUS = {
      off: I18n.t('Off'), starting: I18n.t('Starting…'), 'waiting for answer': I18n.t('Waiting for {name}…'), new: I18n.t('Connecting…'),
      connecting: I18n.t('Connecting…'), live: I18n.t('Live'), 'no viewer': I18n.t('Ready — starts when {name} opens it'), 'waiting for Wi-Fi': I18n.t('Waiting for Wi-Fi'), 'nothing connected': I18n.t('Waiting for {name}'), 'no display to share': I18n.t('No display to share'), disconnected: I18n.t('Reconnecting…'), failed: I18n.t('Retrying…'), closed: I18n.t('Closed'),
    };

    const helperNote = UI.note('bad', I18n.t('Something went wrong in the background. Restart TwinDesk.'));
    // Screen Recording refused: what is wrong in plain words, the System Settings pane that fixes
    // it, and every other control on the page inert until it is allowed.
    const permText = el('div', { class: 'hub-top-text' });
    const permOpen = UI.button(I18n.t('Open System Settings'), () => api.openSettings('screen'), 'primary');
    const permGate = el('div', { class: 'note bad hub-top' }, [
      el('div', { class: 'hub-top-body' }, [permText]),
      el('div', { class: 'hub-top-actions' }, [permOpen]),
    ]);
    permGate.hidden = true;
    const gate = (s) => {
      const denied = screenDenied(s);
      permGate.hidden = !denied;
      permOpen.disabled = !denied;
      if (denied) permText.textContent = I18n.t('Screen Recording isn’t allowed, so this Mac’s screen can’t be shared. Allow TwinDesk in System Settings › Privacy & Security › Screen Recording.');
      for (const child of body.children) if (child !== permGate) child.inert = denied;
      return denied;
    };

    const mode = UI.segmented([
      { value: 'extend', label: I18n.t('Extend') },
      { value: 'mirror', label: I18n.t('Mirror') },
    ], (v) => api.setDisplayMode(v));
    mode.el.setAttribute('aria-label', I18n.t('Mode')); // the row's label, as the group's name
    const modeRow = UI.row(I18n.t('Mode'), '', [mode]);
    const display = UI.select([], (v) => api.selectDisplay(v === 'virtual' ? null : Number(v)));
    const displayRow = UI.row(I18n.t('Display'), '', [display]);

    const virtOn = UI.switch((v) => api.setVirtual({ enabled: v }), { label: I18n.t('Virtual display') });
    const preset = UI.select(presetOptions, () => { presetDirty = true; applyBtn.disabled = false; });
    preset.el.setAttribute('aria-label', I18n.t('Size')); // its row also holds Apply, so the row does not name it
    let presetDirty = false;
    const applyBtn = UI.button(I18n.t('Apply'), () => {
      const p = PRESETS[Number(preset.el.value)];
      presetDirty = false;
      api.setVirtual({ enabled: true, width: p.width, height: p.height, hiDPI: p.hiDPI });
    }, 'small');
    const virtRow = UI.row(I18n.t('TwinDesk Extend'), '', [virtOn], { literalHint: true });
    const sizeRow = UI.row(I18n.t('Size'), '', [preset, applyBtn]);

    const streamSize = UI.select([
      { value: 1080, label: I18n.t('1080p, fastest') },
      { value: 1440, label: I18n.t('1440p, sharper') },
      { value: 2160, label: I18n.t('4K (2160p), sharpest') },
      { value: 0, label: I18n.t('Full size') },
    ], (v) => api.setStreamMaxHeight(Number(v)));
    const quality = UI.select([
      { value: 10, label: I18n.t('Low, 10 Mbps') },
      { value: 20, label: I18n.t('Medium, 20 Mbps') },
      { value: 30, label: I18n.t('High, 30 Mbps') },
      { value: 50, label: I18n.t('Best, 50 Mbps (wired)') },
      { value: 80, label: I18n.t('Max, 80 Mbps (wired)') },
    ], (v) => api.setBitrate(Number(v)));

    const paceRow = UI.paceRow();
    // Frame rate: the display's refresh rate unless capped (stream.js; a change starts a new session).
    const frameRate = UI.select([
      { value: 0, label: I18n.t('Match the display') },
      { value: 60, label: I18n.t('60 fps') },
      { value: 30, label: I18n.t('30 fps, lighter') },
    ], (v) => api.setSharingOpts({ fps: Number(v) }));
    const remoteSw = UI.switch((v) => api.setSharingOpts({ remote: v }), { label: I18n.t('Remote start') });
    const remoteRow = UI.row(I18n.t('Let connected devices start and switch sharing'), '', [remoteSw]);

    const soundSw = UI.switch((v) => api.setScreenSound(v), { label: I18n.t('Share sound with the screen') });
    const soundRow = UI.row(I18n.t('Include sound'), '', [soundSw]);
    const inputSw = UI.switch((v) => api.setStreamInput(v), { label: I18n.t('Receive input') });
    const inputRow = UI.row(I18n.t('Let viewers control this Mac'), I18n.t('Applies to all screen shares'), [inputSw]);

    const stats = {
      status: UI.row(I18n.t('Status'), ''),
      display: UI.row(I18n.t('Display'), ''),
      picture: UI.row(I18n.t('screen.picture'), ''),
      rate: UI.row(I18n.t('Speed'), ''),
      rtt: UI.row(I18n.t('Round trip'), ''),
      codec: UI.row(I18n.t('Codec'), ''),
      encoder: UI.row(I18n.t('Encoder'), ''),
      encode: UI.row(I18n.t('Encode time'), ''),
    };
    const statVals = Object.fromEntries(Object.entries(stats).map(([k, r]) => {
      const v = el('span', { class: 'value' });
      r.querySelector('.controls').append(v);
      return [k, v];
    }));
    const setStat = (key, text) => {
      if (statVals[key].textContent !== text) statVals[key].textContent = text;
    };
    const updateRtt = (s) => {
      setStat('rtt', s.client && s.client.rttMs != null ? `${s.client.rttMs} ms` : '');
      stats.rtt.hidden = !statVals.rtt.textContent;
    };

    // This Mac's displays as the OS arranges them, and what each connected device gets.
    const map = el('div', { class: 'screen-map' });
    map.style.cssText = 'position:relative;height:120px;margin:8px 0';
    const targetsBox = el('div', { class: 'screen-targets' });
    let mapKey = '', targetsKey = '';
    const drawMap = (displays, targets) => {
      const width = map.clientWidth || 480;
      const mirrors = targets.filter((t) => t.mode === 'mirror');
      const key = JSON.stringify([I18n.locale, width, displays, mirrors.map((t) => [t.displayId, t.name])]);
      if (key === mapKey) return;
      mapKey = key;
      map.textContent = '';
      if (!displays.length) return;
      const x0 = Math.min(...displays.map((d) => d.x)), y0 = Math.min(...displays.map((d) => d.y));
      const w = Math.max(...displays.map((d) => d.x + d.w)) - x0, h = Math.max(...displays.map((d) => d.y + d.h)) - y0;
      const k = Math.min(100 / h, width / w, 1);
      for (const d of displays) {
        const who = mirrors.filter((t) => t.displayId === d.id).map((t) => t.name);
        const box = el('div', { text: [UI.monitorLabel(d.name) + (d.primary ? I18n.t(' (main)') : ''), d.w + ' × ' + d.h].concat(who.length ? ['→ ' + who.join(', ')] : []).join(String.fromCharCode(10)) });
        box.style.cssText = `position:absolute;box-sizing:border-box;border:1px solid var(--accent,#0a84ff);border-radius:4px;font-size:11px;white-space:pre;overflow:hidden;padding:2px 4px;opacity:${who.length ? 1 : 0.6};`
          + `left:${(d.x - x0) * k}px;top:${(d.y - y0) * k}px;width:${d.w * k}px;height:${d.h * k}px`;
        map.append(box);
      }
      map.style.height = h * k + 'px';
    };
    const slotChoice = (v) => v ? { displaySlot: v.slot, displayInstance: v.instance } : {};
    const drawTargets = (st, extras) => {
      const key = JSON.stringify([I18n.locale, st.targets, st.displays, extras]);
      if (key === targetsKey) return;
      targetsKey = key;
      targetsBox.textContent = '';
      const choices = [{ value: 'default', label: I18n.t('As set above') }, { value: 'none', label: I18n.t('Off') }, { value: 'virtual', label: I18n.t('Virtual display') },
        ...st.displays.map((d) => ({ value: 'mirror:' + d.id, label: I18n.t('Mirror {display}', { display: UI.monitorLabel(d.name) }) }))];
      for (const t of st.targets) {
        const sel = UI.select(choices, (v) => {
          const displayId = v.slice(7);
          const extra = extras.find((x) => String(x.displayId) === displayId);
          api.setStreamTarget(t.id, v.startsWith('mirror:') ? { mode: 'mirror', displayId, ...slotChoice(extra) } : { mode: v });
        });
        sel.set(t.mode === 'mirror' ? 'mirror:' + t.displayId : t.mode);
        targetsBox.append(UI.row(t.name, '', [sel], { literal: true }));
      }
    };
    // Multi-device: the sharing map (shared/ui-sharemap.js), drag a screen onto a device.
    let startChoice = null;
    const shareMap = window.ShareMap ? ShareMap.create({
      assign: (id, c) => {
        if (c.mode === 'default') return api.setStreamTarget(id, { mode: 'default' });
        return api.setStreamTarget(id, c.mode === 'off' ? { mode: 'none' }
          : c.mode === 'extend' ? { mode: 'virtual', start: true } : { ...c, mode: 'mirror', start: true });
      },
      share: (id) => { if (startChoice) api.setStreamTarget(id, { ...startChoice, start: true }); },
      stopAll: () => api.setSharing(false),
      wake: (id) => api.wakePeer(id),
      add: (size) => api.addVirtual(size),
      remove: (slot) => api.removeVirtual(slot),
      main: { size: (i) => { const p = PRESETS[Number(i)]; if (p) api.setVirtual({ width: p.width, height: p.height, hiDPI: p.hiDPI }); } },
    }) : null;
    const screens = UI.card(I18n.t('Displays'), [map, targetsBox]);
    const virtualList = el('div');
    const virtualCard = UI.card(I18n.t('Virtual displays'), [virtRow, sizeRow, virtualList]);
    const addedPresets = [...PRESETS, { label: '3840 × 2160', width: 3840, height: 2160, hiDPI: false }];
    let virtualKey = '';
    function drawVirtuals(added) {
      const key = JSON.stringify(added.map((v) => [v.slot, v.configId, v.width, v.height, v.hiDPI, v.name]));
      if (key === virtualKey) return;
      virtualKey = key;
      virtualList.textContent = '';
      for (const v of added) {
        const name = v.name || I18n.t('Virtual display') + ' ' + v.slot;
        const values = addedPresets.map((p, i) => ({ value: i, label: p.label }));
        const at = addedPresets.findIndex((p) => p.width === v.width && p.height === v.height && p.hiDPI === !!v.hiDPI);
        if (at < 0) values.unshift({ value: -1, label: sizeLabel(v) });
        const sel = UI.select(values, (i) => {
          const p = addedPresets[Number(i)];
          if (p) api.resizeVirtual({ slot: v.slot, configId: v.configId, width: p.width, height: p.height, hiDPI: p.hiDPI });
        });
        sel.set(at);
        (sel.el || sel).setAttribute('aria-label', `${name}, ${I18n.t('Size')}`);
        virtualList.append(UI.row(name, '', [sel], { literal: true }));
      }
    }

    body.append(
      permGate,
      helperNote,
      ...(shareMap ? [shareMap.el] : []),
      screens,
      UI.card(I18n.t('Default screen'), [modeRow, displayRow]),
      virtualCard,
      UI.card(I18n.t('screen.picture'), [
        UI.row(I18n.t('Resolution'), '', [streamSize]),
        UI.row(I18n.t('Quality'), '', [quality]),
        UI.row(I18n.t('Frame rate'), '', [frameRate]),
        paceRow,
      ]),
      UI.card(I18n.t('Sound and control'), [remoteRow, soundRow, inputRow], { cls: 'keep-on' }),
      UI.card(I18n.t('Details for {name}'), Object.values(stats), { cls: 'keep-on' }),
    );

    return (s) => {
      gate(s);
      helperNote.hidden = !!(s.helper && s.helper.running);
      const sh = s.sharing;
      if (!sh) return;
      const sd = s.stream && s.stream.displays;
      const added = Array.isArray(sh.virtuals) ? sh.virtuals : [];
      const addedIds = new Set(added.filter((v) => v.displayId != null).map((v) => String(v.displayId)));
      const virtualIds = new Set(sh.displays.filter((d) => d.virtual || d.extra).map((d) => String(d.id)));
      const size = presetIndex(sh.virtual);
      drawVirtuals(added);
      screens.hidden = !(sd && sd.length);
      if (sd && sd.length) {
        drawMap(sd, s.stream.targets || []);
        targetsBox.hidden = !s.stream.targets || s.stream.targets.length < 2; // one device: the cards below do it all
        if (!targetsBox.hidden) drawTargets(s.stream, added);
      }
      if (shareMap) {
        const st = s.stream || {};
        // A target on 'default' follows Screen › Extend or Mirror: Extend is the virtual display, Mirror the
        // main screen, a screen picked under Display that one.
        const displays = (sd || []).filter((d) => !addedIds.has(String(d.id)) && !virtualIds.has(String(d.id)));
        const main = displays.find((d) => d.primary) || displays[0];
        const picked = sh.displayId == null ? '' : String(sh.displayId);
        const extend = { mode: 'extend' };
        const dflt = s.displayMode === 'extend' ? extend
          : s.displayMode === 'mirror' ? { mode: 'mirror', displayId: main ? main.id : picked }
          : picked ? { mode: 'mirror', displayId: picked } : extend;
        startChoice = dflt.mode === 'extend' ? { mode: 'virtual' }
          : dflt.displayId ? { mode: 'mirror', displayId: dflt.displayId } : null;
        const as = (x) => !x.sharing ? { mode: 'off' } : x.mode === 'default' ? dflt
          : x.mode === 'virtual' ? extend : { mode: 'mirror', displayId: x.displayId };
        const targets = (st.targets || []).map((x) => ({
          id: x.id, name: x.name, os: ((s.peers || []).find((y) => y.id === x.id) || {}).os || '',
          ...as(x), status: x.status, canUseDefault: x.mode !== 'default', control: x.control,
        }));
        const extendTo = targets.find((x) => x.mode === 'extend');
        const max = sh.virtualsMax || 4;
        shareMap.render(sd && st.targets ? {
          selected: ((s.peers || []).find((x) => x.selected) || {}).id || '', sharing: sh.on, canShare: !!startChoice,
          displays, virtual: { can: !extendTo, why: extendTo ? I18n.t('In use on {name}', { name: extendTo.name }) : '' }, targets,
          main: { mirror: picked, size, sizes: size < 0 ? [{ value: -1, label: sizeLabel(sh.virtual) }, ...presetOptions] : presetOptions },
          extras: added.map((v) => ({ slot: v.slot, instance: v.instance, name: v.name || I18n.t('Virtual display'), w: v.width, h: v.height, displayId: v.displayId != null ? String(v.displayId) : '' })),
          add: { can: added.length < max, why: I18n.t('Up to {count} added virtual displays', { count: max }) },
          offline: (s.peers || []).filter((x) => !x.connected && x.state !== 'connected' && !targets.some((y) => y.id === x.id)).map((x) => ({ id: x.id, name: x.name, os: x.os })),
        } : null);
        if (st.targets) screens.hidden = true; // the map has it all
      }
      mode.set(s.displayMode);
      modeRow.setHint({ extend: I18n.t('Shows the TwinDesk virtual display'), mirror: I18n.t('Shows {me}’s main screen'), custom: '' }[s.displayMode]);

      display.options([
        { value: 'virtual', label: I18n.t('TwinDesk virtual display') },
        ...sh.displays.filter((d) => !d.virtual && !d.extra).map((d) => ({ value: d.id, label: UI.monitorLabel(d.label) + (d.primary ? I18n.t(' (main)') : '') })),
      ]);
      const picked = sh.displays.find((d) => d.id === sh.displayId && !d.virtual && !d.extra);
      display.set(picked ? picked.id : 'virtual');

      const v = sh.virtual;
      virtOn.set(v.enabled);
      if (!presetDirty) {
        preset.set(size < 0 ? 1 : size);
        applyBtn.disabled = true;
      }
      const vd = sh.displays.find((d) => d.virtual);
      virtRow.setHint(v.error ? I18n.t('Couldn’t create it: {error}', { error: v.error }) : vd ? I18n.t('On, {width} × {height}{pixels}', { width: vd.width, height: vd.height, pixels: vd.pixelWidth !== vd.width ? ` (${vd.pixelWidth} × ${vd.pixelHeight} px)` : '' }) : v.enabled ? I18n.t('On while sharing') : '');

      streamSize.set(sh.streamMaxHeight || 0);
      quality.set(sh.bitrateMbps);
      frameRate.set(sh.fps || 0);

      soundSw.set(sh.audio);
      remoteSw.set(sh.remote !== false);
      paceRow.render(s);
      inputSw.set(s.streamInput);

      const st = s.stream || { status: 'off' };
      const live = st.status === 'live';
      const sharingHere = st.targets?.some((target) => target.active && target.sharing);
      setStat('status', !sharingHere ? I18n.t('Off') : UI.fill(STATUS[st.status] || st.status));
      const shown = sh.displays.find((d) => d.id === sh.targetId);
      setStat('display', shown ? `${shown.virtual ? I18n.t('TwinDesk virtual display') : UI.monitorLabel(shown.label)}, ${shown.pixelWidth} × ${shown.pixelHeight}` : '');
      setStat('picture', live ? `${st.width} × ${st.height}, ${st.fps} fps` : '');
      setStat('rate', live ? (st.targetMbps ? I18n.t('{mbps} Mbps of {targetMbps}', { mbps: st.mbps, targetMbps: st.targetMbps }) : `${st.mbps} Mbps`) : '');
      // The ping changes every second: the row alone is repainted, not the page.
      updateRtt(s);
      UI.rttView?.('mesh-display-rtt', updateRtt);
      setStat('codec', live && st.codec ? st.codec : '');
      setStat('encoder', live && st.encoder ? st.encoder : '');
      setStat('encode', live && st.encodeMs != null ? `${st.encodeMs} ms` + (st.limit && st.limit !== 'none' ? I18n.t(' · limited by {limit}', { limit: I18n.t(st.limit) }) : '') : '');
      for (const k of ['codec', 'encoder', 'encode', 'display']) stats[k].hidden = !statVals[k].textContent;
    };
  },
});
