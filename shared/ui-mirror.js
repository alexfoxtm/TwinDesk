// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Mirroring and Apps (Mac, PC and Linux), the phone's two pages that were on the Phone page:
//   Mirroring: the phone's screen in a window, what's open here, and how phone windows look and
//   behave (sound, picture, controls, keys).
//   Apps: the phone's apps, each opened in a window of its own, and Install Apps (.apk files over ADB).
// Only while an Android phone is connected (an iPhone's or iPad's screen: shared/ui-ios-screen.js).
// Mirroring goes through ADB (wireless debugging) or Native (the phone shares its screen itself:
// shared/nativescreen.js); phone apps in windows need ADB.
'use strict';

(function () {
  const tr = (text, vars) => window.I18n ? window.I18n.t(text, vars)
    : text.replace(/\{(\w+)\}/g, (m, k) => vars && Object.prototype.hasOwnProperty.call(vars, k) ? String(vars[k]) : m);
  // Profile apps have no icon of their own: a compact initial stands in, and the group's label
  // says which profile it is.
  const initialOf = (name) => (Array.from(name.trim())[0] || '•').toUpperCase();

  const mac = /Mac/.test(navigator.platform);
  const linux = /Linux/.test(navigator.platform);
  const here = mac ? tr('this Mac') : linux ? tr('this computer') : tr('this PC');
  const isPhone = (s) => !!(s && s.phone && s.phone.connected);

  // A phone's profile catalog (Mac Direct, docs/profile-windows.md): labelled work and cloned
  // profiles beside the personal apps. Only the Android device this asset set was listed for may
  // show it, and only a settled read: while an inventory refresh is pending or failed the previous
  // catalog is stale and hidden. A missing or malformed catalog means personal apps only; nothing
  // here guesses a profile, a package or a user.
  const PROFILE_KINDS = new Set(['managed', 'clone']);
  const PROFILE_STATES = new Set(['ready', 'paused', 'locked']);
  const profileCatalog = (assets, deviceId) => {
    if (!assets || !deviceId) return null;
    const listed = Object.prototype.hasOwnProperty.call(assets, 'appsDeviceId') ? assets.appsDeviceId : assets.deviceId;
    if (listed !== deviceId) return null;
    const catalog = assets.profileCatalog;
    if (!catalog || typeof catalog !== 'object' || !Array.isArray(catalog.groups)) return null;
    const snapshot = catalog.snapshot;
    if (!((typeof snapshot === 'string' && snapshot) || (typeof snapshot === 'number' && Number.isFinite(snapshot)))) return null;
    const groups = [];
    for (const group of catalog.groups) {
      if (!group || typeof group !== 'object' || !PROFILE_KINDS.has(group.kind) || !PROFILE_STATES.has(group.state)) continue;
      const apps = [];
      if (group.state === 'ready' && Array.isArray(group.apps)) {
        for (const app of group.apps) {
          if (!app || typeof app.name !== 'string' || !app.name || typeof app.handle !== 'string' || !app.handle) continue;
          apps.push({ name: app.name, handle: app.handle });
        }
      }
      groups.push({ kind: group.kind, state: group.state, apps });
    }
    return groups.length ? { snapshot, groups } : null;
  };

  // Wireless debugging isn't ready: one line, with the way to Connection. used(s): it's needed here.
  const needAdb = (hint, used = () => true) => {
    const row = UI.row(tr('Wireless debugging isn’t set up'), hint, [UI.button(tr('Set Up'), () => UI.go('connection'), 'small primary')]);
    const card = UI.card('', [row]);
    return { el: card, update(s) { const br = (s.phone || {}).bridge || {}; const hide = br.state === 'ready' || !used(s); if (card.hidden !== hide) card.hidden = hide; row.setHint(br.state === 'connecting' ? tr('Connecting to the phone’s wireless debugging…') : hint); } };
  };

  UI.tab({
    id: 'mirror',
    order: 9,
    title: tr('Mirroring'),
    icon: 'phone',
    color: 'linear-gradient(#64d2ff, #0a84ff)',
    desc: tr('The phone’s screen in a window, with touch, mouse and keyboard.'),
    for: ['android'], // an iPhone's or iPad's: shared/ui-ios-screen.js
    hidden: (s) => !isPhone(s),
    build(body) {
      const { el, api } = UI;
      // Auto, Full (ADB) or Limited (Native: settings.phone.mirror 'auto' | 'adb' | 'native'): the bridge says which it is now.
      const adb = needAdb(tr('Mirroring in Full (ADB) needs it. Set it up once on the Connection page, or choose Limited.'), (s) => ((s.phone || {}).bridge || {}).mirror !== 'native');
      const mode = UI.segmented([{ value: 'auto', label: tr('Auto') }, { value: 'adb', label: tr('Full (ADB)') }, { value: 'native', label: tr('Limited') }], (v) => api.setPhone({ mirror: v }));
      mode.el.setAttribute('aria-label', tr('Show the screen through')); // the row's label, as the group's name
      const modeRow = UI.row(tr('Show the screen through'), '', [mode.el]);
      const showBtn = UI.button(tr('Show Phone Screen'), () => api.phoneScreen(true), 'primary');
      const showRow = UI.row(tr('Phone screen'), tr('Opens in its own window. Close it any time; the phone keeps running.'), [showBtn]);
      // Two phones or more (Multi-device on the Mac): which one this page is for (#263).
      const pick = api.phonePick ? UI.select([], (v) => api.phonePick(v)) : null;
      const pickRow = pick && typeof pick.options === 'function' ? UI.row(tr('Phone'), tr('Which phone Show Phone Screen opens, and this page shows'), [pick.el]) : null;
      if (pickRow) pickRow.hidden = true;
      const winList = el('div');
      const winCard = UI.card(tr('Open on {computer}', { computer: here }), [winList]);

      const sound = UI.switch((v) => api.setPhone({ sound: v }), { label: tr('Phone sound') });
      const quality = UI.select([
        { value: '4', label: tr('Data saver · 4 Mb/s') }, { value: '8', label: tr('Balanced · 8 Mb/s') },
        { value: '16', label: tr('Sharp · 16 Mb/s') }, { value: '24', label: tr('Sharpest · 24 Mb/s') },
      ], (v) => api.setPhone({ bitrateMbps: Number(v) }));
      // Full (ADB) over Wi-Fi: past adbd straight to this computer (scrcpy.js; settings.phone.direct, off
      // by default: adb's forward as before), and the encoder's low-latency profile (settings.phone.lowLatency).
      const direct = UI.switch((v) => api.setPhone({ direct: v }), { label: tr('Skip adbd') });
      const lowLatency = UI.switch((v) => api.setPhone({ lowLatency: v }), { label: tr('Low latency') });
      const rows = [
        UI.row(tr('Play phone sound here'), tr('Android 11 or later'), [sound]),
        UI.row(tr('Picture quality'), tr('For the phone screen and app windows'), [quality]),
        UI.row(tr('Skip adbd'), tr('Over Wi-Fi, the picture, sound and input go straight to this computer, encrypted, instead of through wireless debugging. Falls back on its own if the phone can’t be reached'), [direct]),
        UI.row(tr('Low latency'), tr('The phone’s encoder sends each frame as soon as it’s ready. Some phones ignore it'), [lowLatency]),
      ];
      let controls = null;
      if (mac || linux) {
        controls = UI.select([
          { value: 'top', label: tr('Window toolbar') },
          { value: 'bottom', label: tr('Bottom bar') },
        ], (v) => api.setPhone({ controls: v }));
        rows.push(UI.row(tr('Window controls'), '', [controls]));
      } else {
        // Windows: the title bar, the side panel, or the bottom bar.
        controls = UI.select([
          { value: 'top', label: tr('Window toolbar') },
          { value: 'side', label: tr('Side panel') },
          { value: 'bottom', label: tr('Bottom bar') },
        ], (v) => api.setPhone({ controls: v }));
        rows.push(UI.row(tr('Window controls'), tr('Title bar: Back, Home, Recents and the main ones up top. Side panel: those, volume, rotate, screenshot and more down the right of each phone window. Bottom bar: Back, Home and Recents under the picture.'), [controls]));
      }
      let enterSends = null, enterAll = null, enterAllRow = null, arrowSwipe = null, hover = null;
      {
        enterSends = UI.switch((v) => api.setPhone({ enterSends: v }), { label: tr('{key} sends messages', { key: mac ? 'Return' : 'Enter' }) });
        rows.push(UI.row(tr('{key} sends messages', { key: mac ? 'Return' : 'Enter' }), tr('In WhatsApp, Instagram, Telegram and Messenger. {shortcut} adds a new line.', { shortcut: mac ? '⇧Return' : 'Shift+Enter' }), [enterSends]));
        // Every other app too (#359): the phone's Accessibility finds the field's Send or its Enter action.
        enterAll = UI.switch((v) => api.setPhone({ enterAll: v }), { label: tr('In every app') });
        enterAllRow = UI.row(tr('In every app'), tr('{key} sends or searches in any app: comments, chats, search boxes. Needs TwinDesk’s Accessibility service on the phone.', { key: mac ? 'Return' : 'Enter' }), [enterAll]);
        rows.push(enterAllRow);
        arrowSwipe = UI.switch((v) => api.setPhone({ arrowSwipe: v }), { label: tr('Arrow keys swipe') });
        rows.push(UI.row(tr('Arrow keys swipe'), tr('Up and down through feeds and Shorts, left and right through pages. Off: arrows move the text cursor.'), [arrowSwipe]));
        hover = UI.switch((v) => api.setPhone({ hover: v }), { label: tr('Mouse hover') });
        rows.push(UI.row(tr('Mouse hover'), tr('Apps on the phone see the pointer pass over them, as with a mouse plugged in. Off: only clicks and drags reach the phone.'), [hover]));
      }
      // The phone's own screen stays dark while an app window is open (settings.phone.keepPanelOff, #247).
      let keepOff = null;
      if (mac) {
        keepOff = UI.switch((v) => api.setPhone({ keepPanelOff: v }), { label: tr('Keep phone screen off while using apps') });
        rows.push(UI.row(tr('Keep phone screen off while using apps'), tr('Opening from sleep can briefly light the phone, and the phone may require an unlock.'), [keepOff]));
      }
      // The phone screen window's Rotate and screen off, here rather than in its title bar (Windows'
      // side panel has them too).
      let rotateBtn = null, screenOff = null, rotateRow = null, offRow = null;
      if (api.phoneScreenAct) {
        rotateBtn = UI.button(tr('Rotate'), () => api.phoneScreenAct('rotate'), 'small');
        rotateRow = UI.row(tr('Rotate the phone screen'), '', [rotateBtn]);
        screenOff = UI.switch(() => api.phoneScreenAct('screenPower'), { label: tr('Phone screen off') });
        offRow = UI.row(tr('Phone screen off'), '', [screenOff]);
        rows.push(rotateRow, offRow);
      }
      const optsCard = UI.card(tr('Phone windows'), rows);
      const kbRow = UI.row(tr('Mouse and keyboard'), tr('Push the pointer past the screen edge to use the phone.'), [UI.button(tr('Mouse Settings'), () => UI.go('cursor'), 'small')]);

      body.append(UI.card('', [modeRow]), adb.el, UI.card('', pickRow ? [pickRow, showRow] : [showRow]), winCard, UI.card('', [kbRow]), optsCard); // the settings last

      let winKey = '';
      return (s) => {
        adb.update(s);
        const ph = s.phone || {};
        const br = ph.bridge || {};
        if (pickRow) {
          const list = Array.isArray(ph.phones) ? ph.phones : [];
          if (pickRow.hidden !== (list.length < 2)) pickRow.hidden = list.length < 2;
          pick.options(list.map((p) => ({ value: p.id, label: p.name || p.id })));
          if (ph.activeId) pick.set(ph.activeId);
        }
        const native = br.mirror === 'native';
        mode.set(br.mirrorMode || (native ? 'native' : 'adb'));
        const ready = br.state === 'ready';
        const name = (ph.connected && ph.connected.name) || tr('the phone');
        modeRow.setHint(br.mirrorMode === 'native' && !br.nativeMirror ? tr('Update TwinDesk on {phone} to share its screen without wireless debugging', { phone: name })
          : br.mirrorMode === 'auto' ? (native ? tr('Auto: Limited until wireless debugging is set up') : tr('Auto: Full (ADB), wireless debugging is ready'))
            : native ? tr('Limited: {phone} shares its screen itself. Tap Start there each time. Touch and typing need the full app’s Accessibility; no dragging in steps, hover or pinch', { phone: name })
              : tr('Full (ADB): through wireless debugging, with full touch, keys and sound') + (ready ? '' : tr(' (not set up yet)')));
        const showOff = native ? !br.nativeMirror || UI.onBle(s) : !ready;
        if (showBtn.disabled !== showOff) showBtn.disabled = showOff;
        showRow.setHint(native && UI.onBle(s) ? tr('Screens need Wi-Fi: {phone} is connected through Bluetooth', { phone: name })
          : tr('Opens in its own window. Close it any time; the phone keeps running.'));
        const st = ph.settings || {};
        sound.set(!!st.sound);
        quality.set(String(st.bitrateMbps || 8));
        direct.set(!!st.direct);
        lowLatency.set(!!st.lowLatency);
        if (mac || linux) controls.set(st.controls === 'bottom' ? 'bottom' : 'top');
        else controls.set(st.controls === 'side' || st.controls === 'bottom' ? st.controls : 'top');
        if (enterSends) enterSends.set(st.enterSends !== false);
        if (enterAll) { enterAll.set(st.enterAll === true); if (enterAllRow.hidden !== (st.enterSends === false)) enterAllRow.hidden = st.enterSends === false; }
        if (arrowSwipe) arrowSwipe.set(st.arrowSwipe === true);
        if (hover) hover.set(st.hover !== false);
        if (keepOff) keepOff.set(st.keepPanelOff === true);
        const wins = br.windows || [];
        if (rotateBtn) {
          const scr = wins.find((w) => w.kind === 'screen');
          if (rotateBtn.disabled !== !scr) rotateBtn.disabled = !scr;
          rotateRow.setHint(scr ? tr('Turns the open phone screen window') : tr('Show the phone screen first'));
          screenOff.set(!!(scr && scr.screenOff));
          screenOff.disable(!scr || !!scr.native);
          offRow.setHint(!scr ? tr('Show the phone screen first')
            : scr.native ? tr('Needs Full (ADB)')
              : tr('The phone’s own screen goes dark; it keeps showing here, and saves the battery'));
        }
        if (winCard.hidden !== !wins.length) winCard.hidden = !wins.length;
        const wk = JSON.stringify(wins);
        if (wk !== winKey) {
          winKey = wk;
          winList.replaceChildren(...wins.map((w) => UI.row(w.kind === 'screen' ? tr('Phone screen') : w.title, w.kind === 'screen' ? tr('Mirror') : w.app, [UI.button(tr('Close'), () => api.phoneCloseView(w.id), 'small')], { literal: true })));
        }
      };
    },
  });

  UI.tab({
    id: 'papps',
    order: 7.5,
    title: tr('Apps'),
    heading: tr('Phone apps'),
    icon: 'apps',
    color: 'linear-gradient(#5ac8fa, #007aff)',
    desc: tr('Open any phone app in its own window.'),
    for: ['android'], // an iPhone's apps can't open here (iOS gives no app them)
    hidden: (s) => !isPhone(s),
    build(body) {
      const { el, api } = UI;
      const adb = needAdb(tr('Phone apps in windows need it. Set it up once on the Connection page.'));
      const search = el('input', { type: 'search', placeholder: tr('Search apps'), autocomplete: 'off', spellcheck: false, attrs: { 'aria-label': tr('Search apps') } });
      const count = el('span', { class: 'hint' });
      const grid = el('div', { class: 'app-grid' });
      const notice = UI.deviceParts.phoneAppsNotice();
      search.oninput = () => { if (UI.state) render(UI.state); };
      const menuWord = mac ? 'add it to the Dock' : linux ? '' : 'pin it to Start';
      // Install Apps (shared/apkinstall.js): .apk files from here, over ADB; only while it's ready.
      const installBtn = api.phoneInstallApps ? UI.button(tr('+ Install Apps'), () => api.phoneInstallApps(), 'small') : null;
      if (installBtn) installBtn.title = tr('Install Android apps (.apk) from {computer} on the phone', { computer: here });
      body.append(adb.el, el('div', { class: 'papps-bar' }, installBtn ? [search, count, installBtn] : [search, count]), notice.el, el('div', { class: 'card' }, [grid]));

      let key = '';
      let renderedApps;
      // Personal tiles stay for their package. Typing a search used to build every tile again,
      // including the ones still on screen. Profile rows are not kept: a replaced tile must not
      // send the handle it was built with.
      let gridKey = '';
      let tileStruct = '';
      let tilePool = new Map();
      let profileKey = '';
      let profileNodes = [];
      // Bumped only when the profile plan changes. A personal-tile repaint keeps this number,
      // so a button from the current plan still sends. A button from an older plan sees the
      // new number and sends nothing.
      let generation = 0;
      // A covered window can miss a withdrawal or a lock, and a read that settles while covered is
      // not proof of the current profile set. Drop the rendered groups and the cached key; the
      // shells fence that read and the next visible render reads again. Personal apps stay.
      if (UI.deviceParts.onPageHidden) UI.deviceParts.onPageHidden(() => {
        key = '';
        if (UI.state) render(UI.state);
      });
      function render(s) {
        adb.update(s);
        const ph = s.phone || {};
        const ready = (ph.bridge || {}).state === 'ready';
        const deviceId = ph.connected?.id;
        const apps = (UI.phoneAssets && UI.phoneAssets.apps) || [];
        const term = search.value.trim().toLowerCase();
        const shown = term ? apps.filter((a) => a.name.toLowerCase().includes(term)) : apps;
        const load = UI.phoneAssetsLoad;
        const profiles = deviceId && ph.connected?.os === 'android' && (!load || load.status === 'ready')
          ? profileCatalog(UI.phoneAssets, deviceId) : null;
        const matches = (name) => !term || name.toLowerCase().includes(term);
        const profileTotal = profiles ? profiles.groups.reduce((n, g) => n + g.apps.length, 0) : 0;
        const profileShown = profiles ? profiles.groups.reduce((n, g) => n + (g.state === 'ready' ? g.apps.filter((a) => matches(a.name)).length : 0), 0) : 0;
        const total = apps.length + profileTotal;
        const countText = total ? tr(term ? '{shown} of {total}' : total === 1 ? '1 app' : '{total} apps', { shown: shown.length + profileShown, total }) : '';
        if (count.textContent !== countText) count.textContent = countText;
        const inst = (ph.bridge || {}).appInstall;
        const busy = !!(inst && inst.state === 'installing');
        if (installBtn) {
          if (installBtn.hidden !== !ready) installBtn.hidden = !ready;
          if (installBtn.disabled !== !!busy) installBtn.disabled = !!busy;
          const installText = busy ? (inst.total > 1 ? tr('Installing {done} of {total}…', { done: inst.done + 1, total: inst.total }) : tr('Installing…')) : tr('+ Install Apps');
          if (installBtn.textContent !== installText) installBtn.textContent = installText;
        }
        notice.update(ph, apps, ready, '', profileTotal);
        const k = JSON.stringify([deviceId, term, ph.assets, ready, profiles]);
        const appsNow = UI.phoneAssets?.apps;
        if (k === key && renderedApps === appsNow) return;
        const personal = shown.slice(0, 400);
        const listed = UI.phoneAssets && Object.prototype.hasOwnProperty.call(UI.phoneAssets, 'appsDeviceId')
          ? UI.phoneAssets.appsDeviceId : UI.phoneAssets?.deviceId;
        const infoOn = !!(api.phoneAppInfo && deviceId && listed === deviceId);
        const menuOn = !!(api.phoneAppMenu && menuWord);
        const struct = `${infoOn ? 1 : 0}\0${menuOn ? 1 : 0}\0${deviceId || ''}`;
        if (struct !== tileStruct) { tileStruct = struct; tilePool = new Map(); }
        else {
          const keep = new Set(apps.map((a) => a.id));
          for (const id of tilePool.keys()) if (!keep.has(id)) tilePool.delete(id);
        }
        const openTitle = (name) => tr(mac ? 'Open {app} · Right-click to add it to the Dock' : menuWord ? 'Open {app} · Right-click to pin it to Start' : 'Open {app}', { app: name });
        const used = new Set();
        let freshTiles = false;
        const tiles = personal.map((a) => {
          const title = openTitle(a.name);
          const icon = a.icon || '';
          const hit = tilePool.get(a.id);
          if (hit && !used.has(hit.node) && hit.name === a.name && hit.icon === icon && hit.ready === ready && hit.title === title) {
            used.add(hit.node);
            return hit.node;
          }
          freshTiles = true;
          const b = el('button', { class: 'app-tile', attrs: { 'data-literal': '' }, title, disabled: !ready }, [UI.appIcon(a.icon), el('span', { text: a.name })]);
          b.onclick = () => api.phoneOpenApp({ id: a.id, name: a.name });
          if (menuOn) b.oncontextmenu = (e) => { e.preventDefault(); api.phoneAppMenu({ id: a.id, name: a.name }); };
          let node = b;
          if (infoOn) {
            const label = tr('Open {app}’s App info on the phone', { app: a.name });
            const info = el('button', { class: 'btn small', type: 'button', text: tr('App info'),
              title: label, attrs: { 'aria-label': label, 'data-literal': '' } });
            info.onclick = () => api.phoneAppInfo({ deviceId, package: a.id });
            node = el('div', { class: 'phone-app-entry' }, [b, info]);
          }
          tilePool.set(a.id, { name: a.name, icon, ready, title, node });
          used.add(node);
          return node;
        });
        // Profiles are separate labelled groups after the personal grid: each has its own cap, so a
        // long personal list never starves them, and two profiles of one kind are numbered.
        const kindCount = {};
        if (profiles) for (const g of profiles.groups) kindCount[g.kind] = (kindCount[g.kind] || 0) + 1;
        const kindIndex = {};
        const plan = [];
        if (profiles) for (const g of profiles.groups) {
          kindIndex[g.kind] = (kindIndex[g.kind] || 0) + 1;
          const label = kindCount[g.kind] > 1
            ? tr(g.kind === 'managed' ? 'Work profile {count}' : 'Cloned app {count}', { count: kindIndex[g.kind] })
            : tr(g.kind === 'managed' ? 'Work profile' : 'Cloned app');
          const hint = g.state === 'paused' ? tr(g.kind === 'clone' ? 'Cloned apps are paused on the phone.' : 'Work apps are paused on the phone.')
            : g.state === 'locked' ? tr('Unlock this profile on the phone to see its apps.') : '';
          const list = g.state === 'ready' ? (term ? g.apps.filter((a) => matches(a.name)) : g.apps).slice(0, 400) : [];
          if (g.state === 'ready' && term && !list.length) continue;
          plan.push({ kind: g.kind, state: g.state, label, hint, apps: list });
        }
        const planKey = JSON.stringify([ready, profiles ? profiles.snapshot : '', plan.map((g) => [g.kind, g.state, g.label, g.hint, g.apps.map((a) => [a.name, a.handle])])]);
        const profileDirty = planKey !== profileKey;
        if (profileDirty) {
          generation += 1;
          const gen = generation;
          profileNodes = plan.map((g) => el('section', { class: `profile-group ${g.kind} ${g.state}`, attrs: { 'aria-label': g.label } }, [
            el('div', { class: 'profile-group-head' }, [
              el('span', { class: 'profile-group-name', attrs: { role: 'heading', 'aria-level': '3' }, text: g.label }),
              g.hint ? el('span', { class: 'hint', text: g.hint }) : null,
            ]),
            ...g.apps.map((a) => {
              const openLabel = tr('Open {app} in {profile}', { app: a.name, profile: g.label });
              const b = el('button', { class: 'app-tile', attrs: { 'data-literal': '', 'aria-label': openLabel }, title: openLabel, disabled: !ready }, [el('span', { class: `app-initial ${g.kind}`, text: initialOf(a.name), attrs: { 'aria-hidden': 'true' } }), el('span', { text: a.name })]);
              // A tile can outlive the catalog it was built from: the grid is replaced on the next
              // read, but a retained node's handler would still send its old handle and snapshot.
              // Act only while this build is the current one, the phone is the same, and the row
              // is still a ready app of the current catalog.
              const act = (send) => {
                if (gen !== generation) return;
                const live = deviceId && UI.state?.phone?.connected?.id === deviceId ? profileCatalog(UI.phoneAssets, deviceId) : null;
                if (!live || live.snapshot !== profiles.snapshot) return;
                if (!live.groups.some((x) => x.state === 'ready' && x.apps.some((y) => y.handle === a.handle))) return;
                send(live.snapshot);
              };
              b.onclick = () => act((snapshot) => api.phoneOpenApp({ profile: a.handle, profileSnapshot: snapshot }));
              if (api.phoneAppMenu) b.oncontextmenu = (e) => { e.preventDefault(); act((snapshot) => api.phoneAppMenu({ profile: a.handle, profileSnapshot: snapshot })); };
              return b;
            }),
          ]));
          profileKey = planKey;
        }
        const idsKey = personal.map((a) => a.id).join('\n');
        if (!freshTiles && !profileDirty && idsKey === gridKey) {
          key = k;
          renderedApps = appsNow;
          return;
        }
        gridKey = idsKey;
        grid.replaceChildren(...tiles, ...profileNodes);
        key = k;
        renderedApps = appsNow;
      }
      return render;
    },
  });
})();
