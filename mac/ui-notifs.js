// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Notifications tab: this Mac's notifications on the other computer, and theirs here
// as native notifications. Sending needs Full Disk Access (there is no API for it on macOS).
'use strict';

UI.tab({
  id: 'notifications',
  group: 'Share',
  order: 45,
  title: I18n.t('Notifications'),
  icon: 'bell',
  desc: I18n.t('See one computer’s notifications on the other.'),
  color: 'linear-gradient(#ff6961, #ff3b30)',
  // One switch for the whole tab (both directions); each direction is shared with the
  // other computer per pair (pairsync.js), so flipping it there flips it here.
  master: { label: I18n.t('Notification sync'), get: (s) => !!(s.notifs && (s.notifs.send || s.notifs.receive)), set: (v) => UI.api.setNotifs({ send: v, receive: v }) },
  badge: (s) => (s.notifs && (s.notifs.send || s.notifs.receive) ? 'on' : ''),
  build(body, page) {
    const { el, api } = UI;
    const sendSw = UI.switch((v) => api.setNotifs({ send: v }), { label: I18n.t('Send notifications') });
    const sendRow = UI.row(I18n.t('Show {me}’s notifications on {name}'), '', [sendSw]);
    const hideSw = UI.switch((v) => api.setNotifs({ hideText: v }), { label: I18n.t('Hide message text') });
    const hideRow = UI.row(I18n.t('Hide message text'), I18n.t('Only the app and the title'), [hideSw]);
    const fdaBtn = UI.button(I18n.t('Allow'), () => api.allowFullDisk(), 'small primary');
    fdaBtn.setAttribute('aria-label', I18n.t('Allow Full Disk Access'));
    const fdaRow = UI.row(I18n.t('Allow Full Disk Access'), I18n.t('Click +, or drag TwinDesk into the list'), [fdaBtn]);
    const recvSw = UI.switch((v) => api.setNotifs({ receive: v }), { label: I18n.t('Show notifications here') });
    const recvRow = UI.row(I18n.t('Show {name}’s notifications on {me}'), '', [recvSw]);
    const nativeBtn = UI.button(I18n.t('Allow'), () => api.allowNativeNotifications(), 'small primary');
    // Both permission buttons read just “Allow”: name each for a screen reader by its action and its row.
    const nameNative = () => { const label = `${nativeBtn.textContent}: ${I18n.t('macOS notifications')}`; if (nativeBtn.getAttribute('aria-label') !== label) nativeBtn.setAttribute('aria-label', label); };
    nameNative();
    const nativeRow = UI.row(I18n.t('macOS notifications'), '', [nativeBtn]);
    const apps = el('div');

    const hist = UI.historyCard('notifs');

    // Silence together (shared/silence.js), with an Android phone: only "silenced or not" goes
    // either way, each way switched on here and on the phone. macOS lets no app read or set a
    // Focus, so this Mac's part is the person's own shortcuts (silence-mac.js): one that reads the
    // Focus, and two that turn on and off a Focus made for TwinDesk alone. None is run, and
    // neither way works, until the person checks them here: the page says what the check showed.
    const silSendSw = UI.switch((v) => api.setSilence({ send: v }), { label: I18n.t('Silence the phone with this Mac') });
    const silSendRow = UI.row(I18n.t('Silence {name} when {me} is in a Focus'), '', [silSendSw]);
    const silFollowSw = UI.switch((v) => api.setSilence({ follow: v }), { label: I18n.t('Silence this Mac with the phone') });
    const silFollowRow = UI.row(I18n.t('Silence {me} when {name} is on Do not disturb'), '', [silFollowSw]);
    const none = [{ value: '', label: I18n.t('None') }];
    const silProbeLabel = I18n.t('Shortcut that reads the Focus');
    const silOnLabel = I18n.t('Shortcut that turns TwinDesk’s Focus on');
    const silOffLabel = I18n.t('Shortcut that turns it off');
    const silProbeSel = UI.select(none, (v) => api.silenceDo({ do: 'pick', which: 'probe', id: v }));
    const silOnSel = UI.select(none, (v) => api.silenceDo({ do: 'pick', which: 'on', id: v }));
    const silOffSel = UI.select(none, (v) => api.silenceDo({ do: 'pick', which: 'off', id: v }));
    // UI.row's label is a plain span, not a <label> tied to these selects, so nothing reached
    // them as a name. Give each the same translated label its row shows.
    for (const [sel, label] of [[silProbeSel, silProbeLabel], [silOnSel, silOnLabel], [silOffSel, silOffLabel]]) {
      (sel.el || sel).setAttribute('aria-label', label);
    }
    const silListRow = UI.row(I18n.t('Your shortcuts'), I18n.t('macOS lets no app read or set a Focus. TwinDesk runs only the shortcuts you pick here'), [
      UI.button(I18n.t('Refresh'), () => api.silenceDo({ do: 'shortcuts' }), 'small'),
      UI.button(I18n.t('Open Shortcuts'), () => api.silenceDo({ do: 'openShortcuts' }), 'small'),
    ]);
    const silProbeRow = UI.row(silProbeLabel, '', [silProbeSel]);
    const silOnRow = UI.row(silOnLabel, '', [silOnSel]);
    const silOffRow = UI.row(silOffLabel, '', [silOffSel]);
    const silOwnSw = UI.switch((v) => api.silenceDo({ do: 'dedicated', on: v }), { label: I18n.t('These two set a Focus made only for TwinDesk') });
    const silOwnRow = UI.row(I18n.t('These two set a Focus made only for TwinDesk'), I18n.t('Never pick shortcuts for a Focus you use yourself: TwinDesk would turn it off'), [silOwnSw]);
    const silCheckBtn = UI.button(I18n.t('Check'), () => api.silenceDo({ do: 'check' }), 'small primary');
    const silCheckRow = UI.row(I18n.t('Check this setup'), '', [silCheckBtn]);
    const silCard = UI.card(I18n.t('Silence together'), [silSendRow, silFollowRow, silListRow, silProbeRow, silOnRow, silOffRow, silOwnRow, silCheckRow]);
    silCard.hidden = true;
    const silence = (s) => {
      const v = s.silence;
      const on = !!(v && v.peerId && v.mac && s.client && s.client.os === 'android');
      if (silCard.hidden !== !on) silCard.hidden = !on;
      if (!on) return;
      const m = v.mac;
      const peer = v.peer;
      silSendSw.set(v.send);
      silFollowSw.set(v.follow);
      const ack = v.ack && v.ack.on === true ? v.ack.r : '';
      silSendRow.setHint(!v.send ? I18n.t('Only whether it is silenced is shared, never which Focus')
        : !v.can.read ? I18n.t('Finish the setup below')
        : !peer ? I18n.t('{name} needs a newer TwinDesk')
        : !peer.follow ? I18n.t('Switch it on on {name} too')
        : !peer.set ? I18n.t('{name} hasn’t allowed Do not disturb access')
        : ack === 'applied' ? I18n.t('{name} is silenced too')
        : ack === 'kept' ? I18n.t('{name} was silenced already')
        : ack === 'overridden' ? I18n.t('Turned off on {name}: left off')
        : ack === 'failed' || ack === 'refused' ? I18n.t('{name} couldn’t be silenced')
        : I18n.t('While any Focus is on here'));
      const why = v.last && v.last.r === 'failed' ? v.last.why : '';
      silFollowRow.setHint(!v.follow ? I18n.t('A Focus you turned on yourself is never changed')
        : !v.can.set ? I18n.t('Finish the setup below')
        : !peer ? I18n.t('{name} needs a newer TwinDesk')
        : !peer.send || !peer.read ? I18n.t('Switch it on on {name} too')
        : v.stale ? I18n.t('The Focus turned on for {name} couldn’t be turned off')
        : v.leased ? I18n.t('{me} is silenced with {name}')
        : v.overridden ? I18n.t('You turned it off: left off until {name} is off and on again')
        : v.remote === true && why === 'flapping' ? I18n.t('Stopped: it kept being turned off')
        : v.remote === true && why ? I18n.t('The shortcut didn’t turn a Focus on')
        : v.remote === true && v.state === true ? I18n.t('A Focus was on already: left alone')
        : I18n.t('With your shortcuts, and only while {name} is connected'));
      const setup = v.send || v.follow;
      for (const r of [silListRow, silProbeRow, silCheckRow]) r.hidden = !setup;
      for (const r of [silOnRow, silOffRow, silOwnRow]) r.hidden = !v.follow;
      if (!setup) return;
      const list = m.shortcuts || [];
      for (const [sel, row, pick, hint] of [
        [silProbeSel, silProbeRow, m.probe, I18n.t('Its output must be “twindesk-focus off”, or “twindesk-focus on” and the Focus’s name')],
        [silOnSel, silOnRow, m.on, ''], [silOffSel, silOffRow, m.off, ''],
      ]) {
        const opts = [...none, ...list.map((x) => ({ value: x.id, label: x.name }))];
        if (pick && !list.some((x) => x.id === pick.id)) opts.push({ value: pick.id, label: pick.name });
        sel.options(opts);
        sel.set(pick ? pick.id : '');
        row.setHint(pick && pick.missing ? I18n.t('This shortcut is gone: pick another') : !m.shortcuts ? I18n.t('Refresh to see this Mac’s shortcuts') : hint);
      }
      silOwnSw.set(m.dedicated);
      silCheckBtn.disabled = m.checking;
      // What the check showed, and what it still needs: nothing here is assumed.
      const pair = v.follow && m.on && m.off && !m.on.missing && !m.off.missing;
      silCheckRow.setHint(m.checking ? I18n.t('Checking…')
        : m.fail === 'output' ? I18n.t('The shortcut that reads the Focus didn’t answer as asked')
        : m.fail === 'held' || m.held ? I18n.t('A Focus TwinDesk turned on is still on: turn it off yourself')
        : m.fail === 'on' || m.fail === 'shortcut' ? I18n.t('The shortcut didn’t turn a Focus on')
        : m.fail === 'off' ? I18n.t('The Focus wasn’t turned off again: turn it off yourself')
        : m.fail === 'unseen' ? I18n.t('The Focus couldn’t be read after the shortcut ran: turn it off yourself if it is on')
        : m.fail === 'other' ? I18n.t('Another Focus came on: turn it off and check again')
        : !m.probe || m.probe.missing ? I18n.t('Pick the shortcut that reads the Focus')
        : v.follow && !pair ? I18n.t('Pick both shortcuts')
        : v.follow && !m.dedicated ? I18n.t('Confirm the Focus is TwinDesk’s alone, then check')
        : !m.seen.none || (v.follow && !m.seen.pair) ? I18n.t('Turn every Focus off, then check. TwinDesk runs your shortcuts once')
        : !m.seen.other ? I18n.t('Now turn one of your own Focus modes on and check again')
        : I18n.t('Checked on this Mac'));
    };
    const showing = UI.notifShowCard ? UI.notifShowCard() : null; // how they show here (shared/ui-notifrules.js)

    // Multi-device: who shows whose notifications, per app (shared/ui-matrix.js; hidden one-to-one).
    const across = window.MeshMatrix && MeshMatrix.notifs ? MeshMatrix.notifs({
      toggle: (id, dir, on) => api.setConsent(id, 'notifs', dir, on),
      setCell: (from, to, on) => api.setCell && api.setCell(from, to, 'notifs', on),
      setApp: (from, app, name, show) => api.setNotifs({ fromApp: { from, app, name, hide: !show } }),
      showAll: (from) => api.setNotifs({ fromApp: { from, all: true } }),
      takeAll: (on) => api.setNotifs({ takeAll: on }),
    }) : null;
    if (across) across.el.hidden = true;
    // The phone's own battery and link, not the other devices' notifications: in the settings (the gear),
    // kept at full strength while notification sync is off.
    const batSw = UI.switch((v) => api.setNotifs({ batteryAlerts: v }), { label: I18n.t('Phone battery alerts') });
    const discSw = UI.switch((v) => api.setNotifs({ disconnectAlerts: v }), { label: I18n.t('Disconnect alerts') });
    const batCard = UI.card(I18n.t('Phone battery alerts'), [
      UI.row(I18n.t('Phone battery alerts'), I18n.t('When the phone’s battery falls to 15% or reaches 100% while charging'), [batSw]),
      UI.row(I18n.t('Disconnect alerts'), I18n.t('When a connected phone drops and stays away for 5 seconds'), [discSw]),
    ], { cls: 'keep-on' });

    const otpKey = UI.keyRecorder((v) => api.setNotifs({ otpShortcut: v }));
    const otpClear = UI.button(I18n.t('Clear'), () => api.setNotifs({ otpShortcut: '' }), 'small');
    const otpRow = UI.row(I18n.t('One-time code shortcut'), '', [otpKey.el, otpClear]);
    otpRow.label.id = 'otp-shortcut-label';
    otpKey.el.id = 'otp-shortcut-key';
    otpKey.el.setAttribute('aria-labelledby', 'otp-shortcut-label otp-shortcut-key');
    const otpCard = UI.card('', [otpRow], { cls: 'keep-on' });
    // Messages can provide codes even when notification sharing is off.
    if (page && body.parentNode && typeof body.parentNode.insertBefore === 'function') page.insertBefore(otpCard, body);
    else body.append(otpCard);

    // The page: both directions at the top (the gear at their end) and the rest below it; the phone's
    // own battery and link in its settings, kept at full strength while notification sync is off.
    UI.gearView(body, {
      top: [UI.dir('m2w', [sendRow, fdaRow, hideRow]), UI.dir('w2m', [recvRow, nativeRow])],
      main: [...(across ? [across.el] : []), ...(showing ? [showing.el] : []), silCard, UI.card(I18n.t('Apps'), [apps]), hist.el],
      settings: [batCard],
    });

    let appsLocale;
    let mutedKey = '';
    let switches;
    return (s) => {
      const n = s.notifs;
      batSw.set(!!(n && n.batteryAlerts));
      discSw.set(!!(n && n.disconnectAlerts));
      otpKey.set(n?.otpShortcut);
      const canClear = !n?.otpShortcut;
      if (otpClear.disabled !== canClear) otpClear.disabled = canClear;
      otpRow.setHint(n?.otpShortcut && !n.otpShortcutRegistered ? I18n.t('Shortcut unavailable. Choose different keys.') : '');
      if (showing && n) showing.update(s);
      if (across) across.render(s.matrix, s.notifs);
      hist.update(s);
      silence(s);
      if (!n) return;
      const p = UI.peer(s);
      sendSw.set(n.send);
      hideSw.set(n.hideText);
      recvSw.set(n.receive);
      const native = n.nativeAccess || {};
      const nativeHide = !n.receive || (native.authorization === 'authorized' && native.alerts === 'enabled' && !n.nativeFailure);
      if (nativeRow.hidden !== nativeHide) nativeRow.hidden = nativeHide;
      const nativeText = I18n.t(native.authorization === 'not-determined' ? 'Allow' : 'Open Settings');
      if (nativeBtn.textContent !== nativeText) nativeBtn.textContent = nativeText;
      nameNative();
      nativeRow.setHint(native.authorization === 'denied' ? I18n.t('Notifications are disabled for this app in macOS Settings.')
        : native.alerts === 'disabled' ? I18n.t('Enable alerts for this app in macOS Notifications settings.')
        : n.nativeFailure ? I18n.t('macOS could not show the notification. Check this app’s notification settings.')
        : native.authorization === 'not-determined' ? I18n.t('Allow macOS notifications to see alerts from your paired device.')
        : I18n.t('Notification authorization could not be checked. Open macOS Notifications settings.'));
      if (fdaRow.hidden !== (n.access !== 'noAccess')) fdaRow.hidden = n.access !== 'noAccess';
      sendRow.setHint(!n.send ? '' : n.access === 'noAccess' ? I18n.t('Needs Full Disk Access')
        : !s.client ? I18n.t('Also switches it on the other computer') : n.sent ? I18n.t('{count} sent', { count: n.sent }) : I18n.t('As native notifications there'));
      recvRow.setHint(n.receive && n.shown ? I18n.t('{count} shown', { count: n.shown }) : (n.style === 'none' ? I18n.t('In Recent only, no pop-ups') : n.style === 'twindesk' ? I18n.t('In TwinDesk’s own pop-ups') : I18n.t('As native notifications, from TwinDesk')));
      void p;

      // A mute update should leave the keyboard on the same switch.
      const sameApps = switches && appsLocale === I18n.locale && switches.length === n.apps.length
        && switches.every(({ app, appName }, i) => app === n.apps[i].app && appName === n.apps[i].appName);
      const mute = JSON.stringify(n.muted || []);
      if (sameApps && mute === mutedKey) return;
      if (!sameApps) {
        switches = n.apps.map(({ app, appName }) => {
          const sw = UI.switch((v) => api.muteNotifApp({ app, muted: !v }), { label: I18n.t('Send {app}', { app: appName }) });
          return { app, appName, sw };
        });
        apps.replaceChildren(...(switches.length
          ? switches.map(({ appName, sw }) => UI.row(appName, '', [sw], { literal: true }))
          : [UI.row(I18n.t('No notifications yet'), I18n.t('Apps show up here after their first notification'))]));
        appsLocale = I18n.locale;
      }
      const muted = new Set(n.muted || []);
      for (const { app, sw } of switches) sw.set(!muted.has(app));
      mutedKey = mute;
    };
  },
});
