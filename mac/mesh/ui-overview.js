// TwinDesk — Copyright (C) 2026 inukaasith, Erdoğan Yeşil. GPL-3.0, see LICENSE.
// Overview tab: this Mac's address and Connect by address on top, the
// computers nearby (always visible), the two computers, one switch per feature and direction,
// and everything paired.
'use strict';

UI.tab({
  id: 'connection', // was Overview: the device's own Overview is shared/ui-device-*.js
  order: 1,
  title: window.I18n.t('Connection'),
  heading: window.I18n.t('Connection'),
  icon: 'link',
  desc: '',
  color: 'linear-gradient(#5ac8fa, #007aff)',
  badge: (s) => (s.discovery && (!s.discovery.on || !s.discovery.localNetwork) ? '!' : ''),
  build(body) {
    const { el, api } = UI;
    const tr = window.I18n.t;

    // ---- this Mac + connect by address ----
    const addrVal = el('span', { class: 'value addr', attrs: { 'data-literal': '' } });
    const copyBtn = UI.button(tr('Copy'), () => UI.state && api.copyText(UI.state.addresses[0] || ''), 'small');
    const addrRow = UI.row('{me}', tr('Its address'), [addrVal, copyBtn]);
    const ipInput = el('input', { type: 'text', placeholder: '192.168.1.20', autocomplete: 'off', spellcheck: false, attrs: { 'aria-label': tr('Address') } });
    const ipBtn = UI.button(tr('Connect'), () => api.connectAddress(ipInput.value), 'small primary');
    ipInput.onkeydown = (e) => { if (e.key === 'Enter') ipBtn.click(); };
    const ipRow = UI.row(tr('Connect by address'), '', [ipInput, ipBtn], { literal: true });

    // ---- nearby ----
    const discRow = UI.row(tr('Can’t look for computers on this network.'), '', [], { literal: true });
    const discFix = UI.button(tr('Allow'), () => api.allowPermission('localNetwork'), 'small');
    discRow.querySelector('.controls').append(discFix);
    const foundList = el('div');
    // General's two Bluetooth switches, here too: who can turn up through Bluetooth.
    const bleSw = UI.switch((v) => api.setNet({ ble: v }), { label: tr('Bluetooth with phones') });
    const blePcSw = UI.switch((v) => api.setNet({ blePc: v }), { label: tr('Bluetooth with computers') });
    const bleRows = [UI.row(tr('Bluetooth with phones'), '', [bleSw]), UI.row(tr('Bluetooth with computers'), '', [blePcSw])];
    const refresh = UI.button(tr('Refresh'), () => { // the list empties and fills again with whoever answers
      api.refreshDiscovery();
      refresh.disabled = true;
      refresh.textContent = tr('Looking…');
      setTimeout(() => { refresh.disabled = false; refresh.textContent = tr('Refresh'); }, 1500);
    }, 'small');

    // ---- hero ----
    const WHERE = { driving: 'You’re using {name}', driven: '{name} is using {me}' };
    const linkText = el('div', { class: 'hero-link-text' });
    const peerName = el('div', { class: 'hero-name', attrs: { 'data-literal': '' } });
    const macName = el('div', { class: 'hero-name', attrs: { 'data-literal': '' } });
    const peerDev = el('div', { class: 'device pc' });
    const status = el('div', { class: 'hero-status', attrs: { 'data-literal': '' } });
    // The session: one action, the one that applies. Disconnect it (a phone or a computer);
    // Connect again to the Mac we're a guest of after one, or Take over while another device has it.
    const sessionBtn = UI.button(tr('Connect'), () => api.connectAgain(), 'small primary');
    const sessionBtns = el('div', { class: 'hero-actions' }, [sessionBtn]);
    // A session on Bluetooth: onto a direct Wi-Fi link on request, until Back to Bluetooth.
    const wifiBtn = UI.button(tr('Connect with Wi-Fi Direct'), () => api.netWifi(!wifiOn), 'small');
    let wifiOn = false;
    wifiBtn.hidden = true;
    const hotspotBtn = UI.button(tr('Connect with hotspot'), () => api.netWifi('hotspot'), 'small'); // a phone's, this Mac joins
    hotspotBtn.hidden = true;
    const hero = el('div', { class: 'card hero' }, [
      el('div', { class: 'hero-devices' }, [
        el('div', { class: 'hero-device' }, [el('div', { class: 'device mac' }), macName]),
        el('div', { class: 'hero-mid' }, [linkText]),
        el('div', { class: 'hero-device' }, [peerDev, peerName]),
      ]),
      status,
      sessionBtns,
      el('div', { class: 'hero-actions' }, [wifiBtn, hotspotBtn]),
    ]);

    // ---- feature switches ----
    // A switch row holds the switch alone: the page for it is in the sidebar, and a row is never
    // a switch and a disclosure (HIG, Lists and tables) at once.
    const sw = (label, get, set, { phone = true } = {}) => {
      const c = UI.switch(set, { label });
      const row = UI.row(label, '', [c]);
      return { c, row, get, phone }; // phone: false = hidden while a phone is the peer
    };
    const notPhone = { phone: false };
    const m2w = [
      sw(tr('Screen'), (s) => s.sharing && s.sharing.on, (v) => api.setSharing(v)),
      sw(tr('Sound'), (s) => s.audio && s.audio.send, (v) => api.setAudio({ send: v })),
      sw(tr('Mouse and keyboard'), (s) => s.kvm && s.kvm.driveOther, (v) => api.setKvm({ driveOther: v })),
      sw(tr('Clipboard'), (s) => s.clipboard && s.clipboard.send, (v) => api.setClipboard({ send: v })),
      sw(tr('Notifications'), (s) => s.notifs && s.notifs.send, (v) => api.setNotifs({ send: v })),
      sw(tr('Shared folder'), (s) => s.smb && s.smb.sharing, (v) => api.setShareMac(v)),
      sw(tr('Terminal'), (s) => s.terminal && s.terminal.connectPc, (v) => api.setTerminal({ connectPc: v }), notPhone),
      sw(tr('Apps'), (s) => s.apps && s.apps.offer, (v) => api.setApps({ offer: v }), notPhone),
    ];
    const w2m = [
      sw(tr('Screen'), (s) => s.receive && s.receive.open, (v) => (v ? api.showPcView() : api.closePcView()), notPhone),
      sw(tr('Sound'), (s) => s.audio && s.audio.receive, (v) => api.setAudio({ receive: v })),
      sw(tr('Mouse and keyboard'), (s) => s.kvm && s.kvm.beDriven, (v) => api.setKvm({ beDriven: v })),
      sw(tr('Clipboard'), (s) => s.clipboard && s.clipboard.receive, (v) => api.setClipboard({ receive: v })),
      sw(tr('Notifications'), (s) => s.notifs && s.notifs.receive, (v) => api.setNotifs({ receive: v })),
      sw(tr('Shared folder'), (s) => s.smb && s.smb.connectPc, (v) => api.setSmb({ connectPc: v })),
      sw(tr('Terminal'), (s) => s.terminal && s.terminal.allowPc, (v) => api.setTerminal({ allowPc: v }), notPhone),
      sw(tr('Apps'), (s) => s.papps && s.papps.on, (v) => api.setPcApps({ on: v }), notPhone),
    ];
    const quick = [...m2w, ...w2m];

    // ---- permissions missing after Setup (it shows only once): a row here, the switches in General ----
    const PERMS = [['screen', 'Screen Recording', (p) => p.screen !== 'granted'], ['accessibility', 'mac.accessibility', (p) => !p.accessibility], ['inputMonitoring', 'Input Monitoring', (p) => p.inputMonitoring === false]];
    const permRow = UI.row(tr('Permissions'), '', [UI.button(tr('Open General'), () => UI.go('general'), 'small primary')], { literal: true });
    const permCard = UI.card('', [permRow]);

    // The phone's wireless debugging: the one-to-one app's card (shared/ui-adb.js): state, steps, pairing by code or
    // QR code, and the full app over the standard one. It follows the selected phone.
    const adb = UI.adbCard();
    const tether = UI.tetherCard ? UI.tetherCard() : null; // Internet over USB (shared/ui-adb.js)
    const phoneNet = UI.phoneNetCard ? UI.phoneNetCard() : null; // the phone's internet here (shared/ui-adb.js)
    const qrPair = UI.qrPairCard ? UI.qrPairCard() : null; // pair a phone with a QR code (shared/ui-qrpair.js)
    const pairedList = el('div');
    const webCard = UI.webConnCard ? UI.webConnCard() : null; // TwinDesk Web's paired devices (shared/ui-web.js)
    // Devices: every computer and phone of the mesh. Use makes it the one the features talk to.
    const devicesList = el('div');

    const doctor = UI.connectionDoctor ? UI.connectionDoctor('mac') : null;
    // Three groups, as General's list: Nearby (this computer's addresses, who's around, pairing), Paired (and TwinDesk Web), Settings.
    body.append(UI.groupedSections([
      { id: 'nearby', title: tr('Nearby'), cards: [
          permCard,
          UI.card('', [addrRow, ipRow]),
          UI.card(tr('Nearby'), [discRow, foundList], { actions: [refresh] }),
          ...(qrPair ? [qrPair.el] : []),
          hero,
      ] },
      { id: 'paired', title: tr('Paired'), cards: [
          UI.pair(UI.dir('m2w', m2w.map((x) => x.row), { route: true }), UI.dir('w2m', w2m.map((x) => x.row), { route: true })),
          UI.card(tr('Devices'), [devicesList]),
          UI.card(tr('Paired'), [pairedList]),
          ...(webCard ? [webCard.el] : []),
      ] },
      // An Android phone's wireless debugging, a page of its own (shared/ui-adb.js; hidden, and its link with it,
      // without a connected phone).
      { id: 'adb', title: tr('Wireless debugging'), cards: [adb.el] },
      { id: 'settings', title: tr('Settings'), cards: [
          UI.card(tr('Bluetooth'), bleRows),
          ...(doctor ? [doctor.el] : []),
          ...(tether ? [tether.el] : []),
          ...(phoneNet ? [phoneNet.el] : []),
      ] },
    ]));

    // Key the controls and their owners in display order. Live hints can change on
    // every state push without replacing a focused button or its click handler.
    const iconOf = (d) => UI.osOf ? UI.osOf(d) : d.os;
    const foundHint = (d) => d.invited ? tr('{address} · wants to connect', { address: d.address }) : d.address;
    let foundKey = '';
    let foundAddresses = [];
    let pairedKey = '';
    let pairedAge = []; // writes each row's time and Wake text again
    const setText = (n, v) => { if (n.textContent !== v) n.textContent = v; };
    let devicesKey = '';
    let deviceHints = [];
    const deviceRows = new Map(); // id -> the row, for the ping-only repaint
    const directCount = (d) => Array.isArray(d.direct) ? d.direct.length : 0;
    const deviceHint = (dv) => {
      const direct = directCount(dv);
      const state = dv.state === 'via' ? tr('via {name}', { name: (dv.via || []).join(', ') || tr('another device') }) : dv.connected ? (dv.rtt != null ? `${dv.rtt} ms` : tr('Connected'))
        : dv.state === 'waiting' ? tr('Waiting for it to connect') : dv.state === 'connecting' || dv.state === 'reconnecting' ? tr('Connecting…') : tr('Not connected');
      return [state, dv.connected && direct ? tr(direct === 1 ? '{count} direct link' : '{count} direct links', { count: direct }) : ''].filter(Boolean).join(', ');
    };
    return (s) => {
      if (doctor) doctor.update(s);
      if (webCard) webCard.render(s);
      const p = UI.names(s);
      bleSw.set(!s.net || s.net.ble !== false);
      blePcSw.set(!!s.net && s.net.blePc === true);
      const c = s.client;
      const g = s.guest || { status: {}, hosts: [] };

      // devices of the mesh
      const devs = s.peers || [];
      const devKey = JSON.stringify(devs.map((d) => [d.id, d.name, iconOf(d), d.selected, d.connected,
        d.state === 'via' ? (d.via || [])[0] || '' : null]));
      const hints = devs.map((d) => [d.state, d.rtt, directCount(d), d.state === 'via' && (d.via || []).join(', ')]);
      if (devKey === devicesKey) {
        hints.forEach((values, i) => {
          const prev = deviceHints[i];
          if (!prev || values.some((v, j) => v !== prev[j])) devicesList.children[i].setHint(deviceHint(devs[i]));
        });
      } else {
        devicesKey = devKey;
        deviceRows.clear();
        devicesList.replaceChildren(...(devs.length
          ? devs.map((dv) => {
            const { id } = dv;
            const r = UI.row(dv.name || tr('Device'), deviceHint(dv), [
              dv.selected ? el('span', { class: 'pill good', text: tr('In use') }) : null,
              dv.connected && !dv.selected ? UI.button(tr('Use'), () => UI.selectMeshPeer(id), 'small') : null,
              dv.state === 'via' ? el('span', { class: 'pill muted', text: tr('via {name}', { name: (dv.via || [])[0] || tr('device') }) }) : UI.button(tr('Forget'), () => api.forgetPeer(id), 'small'),
            ], { literal: true });
            r.querySelector('.text').prepend(UI.osIcon(iconOf(dv)));
            r.classList.add('with-ico');
            deviceRows.set(id, r);
            return r;
          })
          : [UI.row(tr('No devices yet'), tr('Pair with a computer in Nearby.'))]));
      }
      deviceHints = hints;

      // this Mac
      addrVal.textContent = s.addresses.length ? s.addresses[0] : tr('No network');
      copyBtn.hidden = !s.addresses.length;
      const cn = s.connect || {};
      const gp = g.pairing;
      ipBtn.disabled = !!cn.busy || !!(gp && gp.phase !== 'failed');
      const staleHint = c && ((cn.pending && cn.pending.id === c.id) || (cn.inviting && cn.inviting.id === c.id));
      ipRow.setHint(gp && gp.phase === 'failed' ? gp.error : staleHint ? '' : cn.messageKey ? tr(cn.messageKey, cn.messageVars) : cn.error ? cn.message : tr(cn.message || ''));
      ipRow.hint.classList.toggle('bad', !!(cn.error || (gp && gp.phase === 'failed')));

      // permissions
      const lost = s.permissions && s.ui && s.ui.setupDone ? PERMS.filter(([, , miss]) => miss(s.permissions)).map(([, label]) => tr(label)) : [];
      permCard.hidden = !lost.length;
      permRow.label.textContent = tr(lost.length > 1 ? '{permissions} aren’t allowed' : '{permissions} isn’t allowed', { permissions: lost.join(', ') });
      permRow.setHint(tr('TwinDesk needs it to share this Mac with the other computer. After an update, allow it again.'));

      // nearby
      const d = s.discovery || { on: true, localNetwork: true };
      const blocked = !d.on || !d.localNetwork;
      discRow.hidden = !blocked;
      discRow.label.textContent = tr('Can’t look for computers on this network.');
      discRow.setHint(!d.localNetwork ? tr('Allow Local Network for TwinDesk, or connect by address.') : d.error);
      discFix.hidden = d.localNetwork;
      const pairedIds = new Set([...s.paired.map((x) => x.id), ...g.hosts.map((x) => x.id)]);
      const fk = JSON.stringify([blocked, s.found.map((d) => [d.id, d.name, iconOf(d), d.os, d.invited, pairedIds.has(d.id), c && c.id === d.id])]);
      if (fk === foundKey) {
        s.found.forEach((d, i) => {
          if (d.address === foundAddresses[i]) return;
          foundList.children[i].setHint(foundHint(d));
          foundAddresses[i] = d.address;
        });
      } else {
        foundKey = fk;
        foundAddresses = s.found.map((d) => d.address);
        const rows = s.found.map((dev) => {
          const { id } = dev;
          const online = c && c.id === id;
          const known = pairedIds.has(id);
          const label = online ? null : known ? tr('Take over') : dev.os === 'mac' ? tr('Pair') : tr('Connect');
          const btn = label && UI.button(tr(label), () => api.pairWith(id), `small${dev.invited ? ' primary' : ''}`);
          const r = UI.row(dev.name, foundHint(dev),
            [online ? el('span', { class: 'pill good', text: tr('Connected') }) : known ? el('span', { class: 'pill muted', text: tr('Paired') }) : null, btn], { literal: true });
          r.querySelector('.text').prepend(UI.osIcon(iconOf(dev)));
          r.classList.add('with-ico');
          return r;
        });
        if (!rows.length && !blocked) rows.push(UI.row(tr('Looking for computers…'), tr('Open TwinDesk on the other computer.')));
        foundList.replaceChildren(...rows);
      }

      // hero
      macName.textContent = s.macName;
      peerName.textContent = c ? c.name : p.Name;
      peerDev.className = `device ${UI.osClass(p.ico || p.os)}`;
      if (p.os === 'ios') {
        const ph = s.phone || {};
        UI.deviceParts.iosPic(peerDev, ph.info || {}, UI.deviceParts.iosPreview(ph, ph.connected?.id), 70);
      } else if (UI.phoneWall && p.phone) peerDev.style.setProperty('--phone-wall', UI.phoneWall);
      else peerDev.style.removeProperty('--phone-wall');
      const connecting = ['connecting', 'reconnecting'].includes(g.status.state);
      linkText.textContent = c ? `${c.rttMs != null ? `${c.rttMs} ms, ` : ''}${UI.via(s)}`
        : s.pairing || gp ? tr('Pairing…') : connecting ? tr('Connecting…') : tr('Not connected');
      // The ping numbers alone: these lines are repainted, not the page.
      UI.rttView?.('overview-link', (st) => {
        const cc = st.client;
        if (cc) linkText.textContent = `${cc.rttMs != null ? `${cc.rttMs} ms, ` : ''}${UI.via(st)}`;
      });
      UI.rttView?.('overview-devices', (st) => {
        deviceHints = []; // a full push can restore the values from before this ping
        for (const dv of st.peers || []) {
          const r = deviceRows.get(dv.id);
          if (r) r.setHint(deviceHint(dv));
        }
      });
      const inp = s.input || { where: 'home' };
      const bad = s.serverError || (g.status.state === 'identity_changed' && tr(g.status.message || ''));
      status.textContent = bad
        || (c ? tr(WHERE[inp.where] || 'Connected', inp.partnerName ? { ...p, name: inp.partnerName } : p)
          : pairedIds.size ? tr('Open TwinDesk on the other computer to connect.')
            : tr('Pick a computer above, or connect by address.'));
      // Disconnected (here or by the other side), taken over, or the Mac we connect to is in use.
      const gStopped = !c && g.hosts.length && g.status.state === 'stopped';
      const gBusy = !c && g.hosts.length && !gStopped && g.status.busy;
      if (!bad && (gStopped || gBusy)) status.textContent = tr('{status}.', { status: tr(gStopped ? g.status.message || 'Disconnected' : gBusy) });
      // One action at a time: Disconnect a live link, else Connect or Take over the Mac we're a guest of.
      const session = c ? { label: tr('Disconnect'), run: () => api.disconnect() }
        : gStopped || gBusy ? { label: gBusy || (gStopped && g.status.message) ? tr('Take over') : tr('Connect'), run: () => api.connectAgain() }
          : null;
      sessionBtn.hidden = !session;
      sessionBtns.hidden = !session;
      if (session) { sessionBtn.textContent = session.label; sessionBtn.classList.toggle('primary', !c); sessionBtn.onclick = session.run; }
      status.classList.toggle('bad', !!bad);
      const n = s.net || {};
      wifiOn = (n.why || []).includes('user') || !!n.linked; // made for the screen or files too
      wifiBtn.textContent = wifiOn ? tr('Back to Bluetooth') : tr('Connect with Wi-Fi Direct');
      wifiBtn.hidden = !c || !(wifiOn || c.transport === 'ble');
      hotspotBtn.hidden = !c || wifiOn || n.state === 'hotspot' || c.transport !== 'ble' || !UI.isPhone(s);

      adb.update(s);

      if (tether) tether.update(s); // the phone's wireless debugging (shared/ui-adb.js)

      if (phoneNet) phoneNet.update(s);
      if (qrPair) qrPair.update(s);

      for (const x of quick) {
        x.c.set(x.get(s));
        x.row.hidden = !!(x.phone === false && p.phone);
      }

      // paired: guests (they connect to us) and hosts (we connect to them)
      const wk = (s.wake && s.wake.peers) || {};
      const near = new Set(s.found.map((dev) => dev.id));
      const all = s.paired.concat(g.hosts);
      const pk = JSON.stringify([!!c, all.map((x) => [x.id, x.name, iconOf(x), c && c.id === x.id, !!wk[x.id], near.has(x.id)])]);
      const last = s.wake && s.wake.last;
      if (pk === pairedKey) {
        pairedAge.forEach((age, i) => age(all[i].lastSeen, last));
        return;
      }
      pairedKey = pk;
      pairedAge = [];
      pairedList.replaceChildren(...(all.length
        ? all.map((x) => {
          const { id } = x;
          const online = c && c.id === id;
          const seen = (at) => (online ? tr('Connected') : tr('Last seen {time}', { time: UI.ago(at) }));
          const wakeText = (wake) => (wake && wake.id === id && Date.now() - wake.at < 20000 ? tr('Waking…') : tr('Wake'));
          // Wake it over the network (it told us how while connected).
          const wakeBtn = !online && wk[id] ? UI.button(wakeText(last), () => api.wakePeer(id), 'small') : null;
          const r = UI.row(x.name, seen(x.lastSeen),
            [online ? el('span', { class: 'pill good', text: tr('Online') }) : null,
              wakeBtn,
              // Switch to it (nearby): whatever the session is now, it ends.
              !online && near.has(id) ? UI.button(c ? tr('Switch') : tr('Connect'), () => api.pairWith(id), 'small') : null,
              UI.button(tr('Forget'), () => api.forget(id), 'small')], { literal: true });
          pairedAge.push((at, wake) => { setText(r.hint, seen(at)); if (wakeBtn) setText(wakeBtn, wakeText(wake)); });
          r.querySelector('.text').prepend(UI.osIcon(iconOf(x)));
          r.classList.add('with-ico');
          return r;
        })
        : [UI.row(tr('Nothing paired yet'), tr('Pair with a computer in Nearby.'))]));
    };
  },
});
