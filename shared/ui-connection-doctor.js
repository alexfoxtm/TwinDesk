// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Connection troubleshooter (PR #289's Connection Doctor) reads the selected link's existing state and never
// changes settings. The only traffic it causes is the session check below, and only when the person clicks it.
'use strict';

// The session check. probe({ id, kind, timeoutMs, maxBytes?, signal? }) belongs to the platform
// and answers for that one session id:
//   kind 'rtt':    { id, rttMs, route }    route is one of DOCTOR_ROUTES' keys
//   kind 'sample': { id, bytes, ms }       a throughput sample of at most maxBytes
// Every call is raced against its own time limit, and an answer for another session, a late answer, or an answer
// outside the limits is shown as a problem, never as a measurement.
const DOCTOR_CHECK_MS = 5000;
const DOCTOR_SAMPLE_MS = 8000;
const DOCTOR_SAMPLE_MAX_BYTES = 8 * 1024 * 1024;
const DOCTOR_ROUTES = {
  lan: 'Local network', 'wifi-direct': 'Wi-Fi Direct', ble: 'Bluetooth', usb: 'USB cable',
  embedded: 'TwinDesk Network', tailscale: 'Tailscale', relay: 'Your own relay',
};

let doctorRequestToken = 0;

function desktopDoctorProbe(api) {
  if (typeof api?.sessionCheck !== 'function') return null;
  return async ({ signal, ...request }) => {
    const token = ++doctorRequestToken;
    // AbortSignal cannot cross Electron's context bridge. Cancel by token on the same control window.
    const cancel = () => api.cancelSessionCheck(token);
    signal?.addEventListener('abort', cancel, { once: true });
    try {
      return await api.sessionCheck({ ...request, token });
    } finally {
      signal?.removeEventListener('abort', cancel);
    }
  };
}

UI.connectionDoctor = (platform, options = {}) => {
  const { el } = UI;
  const t = window.I18n.t;
  const mac = platform === 'mac', linux = platform === 'linux';
  const probe = typeof options.probe === 'function' ? options.probe
    : desktopDoctorProbe(window.macshare) ||
      (typeof window.api?.sessionCheck === 'function' ? (request) => window.api.sessionCheck(request) : null);
  const row = (label, page) => UI.row(label, '', page ? [UI.button(t('Open'), () => UI.go(page), 'small')] : []);
  const linkRow = row(t('Transport'));
  // Peer-supplied reasons are shown here, so the row is literal: braces in them stay text.
  const reconnectRow = UI.row(t('Reconnect'), '', [], { literal: true });
  const checkBtn = UI.button(t('Check'), () => run('rtt'), 'small');
  const sampleBtn = UI.button(t('Measure'), () => run('sample'), 'small');
  const checkRow = UI.row(t('Session check'), '', [checkBtn], { literal: true });
  const routeRow = UI.row(t('Route'), '', [], { literal: true });
  const sampleRow = UI.row(t('Speed sample, at most {size} MiB', { size: DOCTOR_SAMPLE_MAX_BYTES / 1048576 }), '', [sampleBtn], { literal: true });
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
    [linkRow, reconnectRow, checkRow, routeRow, sampleRow, discoveryRow, networkRow, platformRow, accessRow, adbRow,
      streamRow, mirrorRow, filesRow, messagesRow]);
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

  function selected(s) {
    const link = mac ? s.guest?.status : s.link;
    const peer = mac ? s.client : linux ? s.peerSession : s.session;
    const connected = !!peer && (mac || link?.state === 'connected');
    // doctorEpoch is the selected connection's generation (the session's outbound epoch): the same device
    // reconnecting on another socket keeps its id but moves it. An older state without it stays one session.
    return { link, peer, connected, id: connected && typeof peer.id === 'string' && peer.id ? peer.id : null,
      epoch: s.doctorEpoch ?? null };
  }

  // One check at a time, for one session. Selecting another session, losing this one, or the same device
  // arriving on another socket drops the results and any answer still on its way: seq moves on, and a late
  // answer no longer matches it.
  let check = { id: null, epoch: null, rtt: null, sample: null };
  let seq = 0, busy = null, activeAbort = null;
  function follow(s) {
    const { id, epoch } = selected(s);
    const changed = id !== check.id || epoch !== check.epoch;
    if (!changed && (busy !== 'sample' || !sampleRefusal(s))) return;
    seq++;
    busy = null;
    activeAbort?.abort();
    activeAbort = null;
    if (changed) check = { id, epoch, rtt: null, sample: null };
    else check.sample = null;
  }

  function sampleRefusal(s) {
    // The current transport wins: a link can fall back to Bluetooth (windows/link.js) with the same peer selected,
    // and the last round trip's route is then stale. That route still refuses on its own when it was one of these.
    const peer = selected(s).peer;
    const now = s.doctorRoute === 'ble' || UI.onBle(s) || peer?.transport === 'ble' ? 'ble'
      : s.doctorRoute === 'relay' || peer?.transport === 'relay' ? 'relay' : null;
    const route = now || (['ble', 'relay'].includes(check.rtt?.route) ? check.rtt.route : null);
    // Excluded on purpose: a Bluetooth link carries input at a few hundred kB/s, and a sample would stall it;
    // a user-run relay can ride the phone's mobile data, and a sample would spend it. The round trip still runs there.
    return route === 'ble' ? t('Not offered over Bluetooth') : route === 'relay' ? t('Not offered through a relay') : '';
  }

  function settle(kind, answer, id) {
    if (answer?.id != null && answer.id !== id) return { status: 'problem' };
    if (answer?.timeout) return { status: 'timeout' };
    if (!answer || answer.error || answer.id !== id) return { status: 'problem' };
    if (kind === 'rtt') {
      return Number.isFinite(answer.rttMs) && answer.rttMs >= 0 && answer.rttMs <= DOCTOR_CHECK_MS
        ? { status: 'ok', ms: Math.round(answer.rttMs), route: Object.hasOwn(DOCTOR_ROUTES, answer.route) ? answer.route : null }
        : { status: 'problem' };
    }
    const { bytes, ms } = answer;
    return Number.isFinite(bytes) && bytes > 0 && bytes <= DOCTOR_SAMPLE_MAX_BYTES && Number.isFinite(ms) && ms > 0 && ms <= DOCTOR_SAMPLE_MS
      ? { status: 'ok', bytes, mbps: Math.round(bytes * 8 / ms / 100) / 10 }
      : { status: 'problem' };
  }

  function run(kind) {
    const s = last;
    if (!probe || busy || !s || rows.hidden) return;
    follow(s);
    const id = check.id;
    if (!id || (kind === 'sample' && (check.rtt?.status !== 'ok' || sampleRefusal(s)))) return;
    const limit = kind === 'rtt' ? DOCTOR_CHECK_MS : DOCTOR_SAMPLE_MS;
    const request = { id, kind, timeoutMs: limit };
    if (kind === 'sample') request.maxBytes = DOCTOR_SAMPLE_MAX_BYTES;
    const abort = typeof AbortController === 'function' ? new AbortController() : null;
    if (abort) request.signal = abort.signal;
    activeAbort = abort;
    const mine = ++seq;
    busy = kind;
    check[kind] = { status: 'running' };
    if (kind === 'rtt') check.sample = null; // a sample belongs to the route the last round trip saw
    let timer = null;
    const expired = new Promise((resolve) => { timer = setTimeout(() => resolve({ timeout: true }), limit); });
    let answer;
    try { answer = Promise.resolve(probe(request)); } catch { answer = Promise.resolve({ error: true }); }
    Promise.race([answer.catch(() => ({ error: true })), expired]).then((result) => {
      clearTimeout(timer);
      if (result?.timeout) abort?.abort();
      if (mine !== seq || check.id !== id) return;
      activeAbort = null;
      busy = null;
      check[kind] = settle(kind, result, id);
      if (last && !rows.hidden) render(last);
    });
    render(s);
  }

  function renderCheck(s, connected) {
    for (const r of [checkRow, routeRow, sampleRow]) r.hidden = !probe;
    if (!probe) return;
    const rtt = check.rtt, sample = check.sample;
    checkBtn.disabled = !check.id || !!busy;
    checkRow.setHint(!connected ? t('Not connected') : !check.id ? t('Unknown')
      : !rtt ? t('Not checked yet') : rtt.status === 'running' ? t('Checking…')
        : rtt.status === 'ok' ? `${t('Round-trip time')} ${rtt.ms} ms`
          : rtt.status === 'timeout' ? t('No answer within {value} s', { value: DOCTOR_CHECK_MS / 1000 }) : t('Problem'));
    routeRow.hidden = !connected;
    routeRow.setHint(rtt?.status === 'ok' ? rtt.route ? t(DOCTOR_ROUTES[rtt.route]) : t('Unknown') : t('Not checked yet'));
    sampleRow.hidden = !connected;
    const refusal = connected && check.id ? sampleRefusal(s) : '';
    sampleBtn.disabled = !check.id || !!busy || rtt?.status !== 'ok' || !!refusal;
    sampleRow.setHint(refusal || (rtt?.status !== 'ok' ? t('Check the round trip first')
      : !sample ? t('Not measured yet') : sample.status === 'running' ? t('Measuring…')
        : sample.status === 'ok' ? t('{value} Mb/s', { value: sample.mbps })
          : sample.status === 'timeout' ? t('No answer within {value} s', { value: DOCTOR_SAMPLE_MS / 1000 }) : t('Problem')));
  }

  // Why the link is not coming back by itself. Only a stopped, unverified, or busy link is paused or slowed;
  // an ordinary reconnect is already shown in Transport.
  function renderReconnect(link, connected) {
    const state = link?.state;
    const reason = (text) => t(String(text).slice(0, 120));
    const why = connected ? ''
      : state === 'stopped' ? link.message
        ? t('Paused: the other side ended the session ({reason}). Connect resumes it.', { reason: reason(link.message) })
        : t('Paused: you disconnected on this computer. Connect resumes it.')
        : state === 'identity_changed' ? t('Paused: the other computer’s identity could not be verified. Pair again to resume.')
          : link?.busy ? t('Slowed: {reason}. TwinDesk tries again every 10 seconds; Take over connects now.', { reason: reason(link.busy) })
            : state === 'reconnecting' ? t('Trying again automatically.') : '';
    reconnectRow.hidden = !why;
    reconnectRow.setHint(why);
  }

  function render(s) {
    const { link, peer, connected } = selected(s);
    follow(s);
    renderReconnect(link, connected);
    renderCheck(s, connected);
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
      follow(s);
      if (!rows.hidden) render(s);
    },
  };
};
