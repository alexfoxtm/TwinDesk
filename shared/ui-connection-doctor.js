// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Connection troubleshooter (PR #289's Connection Doctor) reads the selected link's existing state. When the page supplies a transport, its Connection test sends one small payload through that transport and reports bytes sent, bytes received and elapsed time. It opens no connection of its own and changes no settings.
'use strict';

UI.connectionDoctor = (platform, options = {}) => {
  const { el } = UI;
  const t = window.I18n.t;
  const mac = platform === 'mac', linux = platform === 'linux';
  const transport = typeof options?.transport === 'function' ? options.transport : null;
  const clock = typeof options?.now === 'function' ? options.now : () => Date.now();
  const payload = 'ping';
  const size = (value) => value == null ? 0
    : typeof value === 'string' ? value.length
      : typeof value.byteLength === 'number' ? value.byteLength
        : typeof value.length === 'number' ? value.length : 0;
  let testing = false;
  let testButton = null;
  let shownPeer = null;
  let lastConnected = false;
  async function runTest() {
    if (!transport || testing || !lastConnected) return;
    const forPeer = shownPeer;
    testing = true;
    testButton.disabled = true;
    testRow.setHint(t('Testing…'));
    const started = clock();
    try {
      const answer = await transport(payload);
      if (forPeer !== shownPeer) return;
      const elapsed = Math.max(0, Math.round(clock() - started));
      testRow.setHint(t('Sent {out} B, received {in} B in {ms} ms', { out: size(payload), in: size(answer), ms: elapsed }));
    } catch (error) {
      if (forPeer !== shownPeer) return;
      testRow.setHint(`${t('Problem')}: ${error?.message || String(error)}`);
    } finally {
      testing = false;
      testButton.disabled = !lastConnected;
    }
  }
  const row = (label, page) => UI.row(label, '', page ? [UI.button(t('Open'), () => UI.go(page), 'small')] : []);
  const linkRow = row(t('Transport'));
  const testRow = UI.row(t('Connection test'), '', transport ? [testButton = UI.button(t('Run test'), runTest, 'small')] : []);
  if (testButton) testButton.disabled = true;
  const discoveryRow = row(t('Discovery'));
  const networkRow = mac ? row(t('Local Network')) : row(t('Firewall'));
  const platformRow = mac ? row(t('Screen Recording'), 'general') : linux ? row(t('Desktop session')) : null;
  const accessRow = mac ? row(t('mac.accessibility'), 'general') : linux ? row(t('Input')) : null;
  const adbRow = row(t('Wireless debugging'), 'mirror');
  const streamRow = row(t('Screen sharing'), mac ? 'share' : 'screen');
  const mirrorRow = row(t('Mirroring'), 'mirror');
  const filesRow = row(t('File Sharing'), 'files');
  const messagesRow = row(t('Messages'), 'messages');
  const rows = el('div', { attrs: { id: 'connection-doctor-rows' }, hidden: true },
    [linkRow, ...(transport ? [testRow] : []), discoveryRow, networkRow, platformRow, accessRow, adbRow, streamRow, mirrorRow, filesRow, messagesRow]);
  const toggle = UI.button(t('Show'), () => {
    rows.hidden = !rows.hidden;
    toggle.textContent = rows.hidden ? t('Show') : t('Hide');
    toggle.setAttribute('aria-expanded', String(!rows.hidden));
    if (!rows.hidden && last) render(last);
  }, 'small');
  toggle.setAttribute('aria-expanded', 'false');
  toggle.setAttribute('aria-controls', 'connection-doctor-rows');
  const card = UI.card(t('Connection Doctor'), [rows], { actions: [toggle] });
  let last = null;
  const permission = (allowed) => allowed === true ? t('Allowed') : allowed === false ? t('Not allowed') : t('Unknown');

  function render(s) {
    const link = mac ? s.guest?.status : s.link;
    const peer = mac ? s.client : linux ? s.peerSession : s.session;
    const connected = !!peer && (mac || link?.state === 'connected');
    const peerId = connected && peer.id ? peer.id : null;
    lastConnected = connected;
    if (peerId !== shownPeer) {
      shownPeer = peerId;
      testRow.setHint('');
    }
    if (testButton && !testing) testButton.disabled = !connected;
    const phone = s.phone?.connected;
    const phoneSelected = connected && !!peer.id && peer.id === phone?.id;
    if (connected) {
      const transport = peer.embedded === true || peer.transport === 'embedded-tailnet' ? t('TwinDesk Network') : phoneSelected && phone.usb ? t('USB cable')
        : UI.onBle(s) || s.net?.onGroup || s.net?.lan ? UI.via(s) : 'IP';
      const rtt = mac ? peer.rttMs : link.rtt;
      linkRow.setHint(Number.isFinite(rtt) && rtt >= 0 ? `${transport}, ${t('Round-trip time')} ${rtt} ms` : transport);
    } else {
      const status = link?.state;
      linkRow.setHint(s.phone?.returning || status === 'reconnecting' ? t('Reconnecting…')
        : s.pairing || (mac && s.guest?.pairing) ? t('Pairing…')
          : status === 'connecting' ? t('Connecting…')
            : status === 'identity_changed' ? t('Identity could not be verified') : t('Not connected'));
    }

    discoveryRow.setHint(s.discovery?.on === true ? t('On') : s.discovery?.on === false ? t('Off') : t('Unknown'));
    if (mac) {
      networkRow.setHint(permission(s.discovery?.localNetwork));
      const screen = s.permissions?.screen;
      platformRow.setHint(permission(screen === 'granted' ? true : ['denied', 'restricted', 'not-determined'].includes(screen) ? false : null));
      accessRow.setHint(permission(s.permissions?.accessibility));
    } else {
      const firewall = s.firewall;
      networkRow.setHint(firewall?.checking ? t('Checking…')
        : firewall?.error || firewall?.unread || firewall?.ok == null || (linux && !firewall.tool) ? t('Unknown') : firewall.ok ? t('Ready') : t('Problem'));
      if (linux) {
        platformRow.setHint(s.session?.type === 'wayland' ? 'Wayland' : s.session?.type === 'x11' ? 'X11' : t('Unknown'));
        accessRow.hidden = s.session?.access?.uinput == null && !s.session?.helperError;
        if (!accessRow.hidden) accessRow.setHint(s.session.helperError ? t('Problem') : permission(s.session.access.uinput));
      }
    }

    adbRow.hidden = !phoneSelected || (mac ? peer?.os : phone.os) !== 'android';
    if (!adbRow.hidden) {
      const adb = s.phone.bridge;
      adbRow.setHint(adb?.state === 'ready' ? adb.inputBlocked ? t('Touch blocked') : t('Ready')
        : adb?.state === 'needsPair' ? t('Not paired') : adb?.state === 'waitingWifi' ? t('Waiting for Wi-Fi')
          : adb?.state === 'error' || adb?.state === 'missing' ? t('Problem') : t('Not in use'));
    }

    mirrorRow.hidden = !phoneSelected || peer.os !== 'android';
    if (!mirrorRow.hidden) {
      const adb = s.phone.bridge;
      mirrorRow.setHint(adb?.state === 'ready' ? t('Ready')
        : adb?.mirror === 'native' ? t('Not in use')
          : UI.onBle(s) ? t('Waiting for Wi-Fi') : adb?.message ? UI.adbMessage?.(adb.message) || adb.message : t('Unknown'));
    }
    // This is the selected session's file sender, not a permission to browse the phone.
    filesRow.setHint(!connected ? t('Not connected') : !s.files ? t('Not supported')
      : UI.onBle(s) ? t('Waiting for Wi-Fi') : t('Ready'));
    const hub = s.hub;
    const hubSelected = connected && hub?.connected && hub.deviceId === peer.id;
    messagesRow.hidden = !peer || !['android', 'ios'].includes(peer.os);
    messagesRow.setHint(!connected ? t('Not connected') : !hubSelected ? t('Unknown')
      : hub.messages !== true ? t('Off') : hub.perm?.messages?.perm === 'ok' ? t('Ready')
        : hub.perm?.messages?.perm === 'partial' ? t('Limited')
          : hub.perm?.messages?.perm === 'none' ? t('Not supported')
            : hub.perm?.messages?.perm === 'ask' ? t('Not allowed') : t('Unknown'));

    const candidate = mac ? s.stream : s.pcScreen;
    // Explicit identities are supplied by Mac and Windows Multi-device senders.
    const scoped = candidate && (mac
      ? (candidate.deviceId ? candidate.deviceId === peer?.id : !s.mesh)
      : (!s.mesh || linux || (candidate.deviceId && candidate.deviceId === peer?.id)));
    const stream = scoped ? candidate : null;
    const on = mac ? !!s.sharing?.on : !!stream && stream.mode !== 'off';
    const stats = mac ? stream : stream?.stats;
    const status = typeof stream?.status === 'string' ? stream.status : '';
    // A ready transport does not imply frames. Dimensions here need measured sender output.
    if (connected && on && status === 'live' && (mac || stream.sending) && stats &&
        stats.fps > 0 && stats.width > 0 && stats.height > 0) {
      const video = [`${stats.width} × ${stats.height}`, t('{value} fps', { value: stats.fps })];
      if (stats.mbps > 0) video.push(t('{value} Mb/s', { value: stats.mbps }));
      streamRow.setHint(video.join(', '));
    } else {
      streamRow.setHint(mac && s.sharing?.on === false ? t('Off') : !connected ? t('Not connected')
        : !mac && !scoped ? t('Unknown') : !on ? t('Off')
        : status.startsWith('error') || status === 'failed' ? t('Problem')
          : status === 'live' ? t('Ready') : status === 'waiting for Wi-Fi' ? t('Waiting for Wi-Fi')
            : t('Waiting for the picture…'));
    }
  }
  return {
    el: card,
    update(s) {
      last = s;
      if (!rows.hidden) render(s);
    },
  };
};
