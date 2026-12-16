// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const script = fs.readFileSync(path.join(__dirname, '../ui-connection-doctor.js'), 'utf8');

function mount(platform, options, macshare) {
  const byLabel = new Map();
  const buttons = new Map();
  const timers = new Map();
  let nextTimer = 0;
  let show;
  let opened;
  const UI = {
    el: (_tag, props, children) => ({ ...props, children }),
    row(label, hint, controls) {
      const row = { hint: '', controls, hidden: false, setHint(hint) { this.hint = hint; } };
      byLabel.set(label, row);
      return row;
    },
    button(textContent, onClick) {
      const button = { textContent, disabled: false, click: onClick, setAttribute() {} };
      buttons.set(textContent, button);
      if (textContent === 'Show') show = button;
      return button;
    },
    card: (title, children) => ({ title, children }),
    onBle: s => s.net?.transport === 'ble',
    via: s => s.net.transport === 'ble' ? 'Bluetooth' : s.net.lan || 'Wi-Fi Direct',
    go: page => { opened = page; },
  };
  const context = {
    UI, AbortController,
    window: { macshare, I18n: { t: (key, vars) => key.replace(/\{(\w+)\}/g, (m, k) => vars?.[k] ?? m) } },
    setTimeout: (fn, ms) => { timers.set(++nextTimer, { fn, ms }); return nextTimer; },
    clearTimeout: id => { timers.delete(id); },
  };
  vm.runInNewContext(script, context);
  return {
    card: UI.connectionDoctor(platform, options),
    timers,
    expire: () => { for (const [id, { fn }] of [...timers]) { timers.delete(id); fn(); } },
    buttons: () => buttons.values(),
    press: label => { const b = buttons.get(label); const enabled = !b.disabled; if (enabled) b.click(); return enabled; },
    hint: label => byLabel.get(label).hint,
    visible: label => !byLabel.get(label).hidden,
    toggle: () => show.click(),
    open: label => { byLabel.get(label).controls[0].click(); return opened; },
  };
}

const peer = { id: 'phone', os: 'android', rttMs: 21 };
const stats = { width: 2560, height: 1440, fps: 30, mbps: 8 };
const phone = { connected: { ...peer, usb: true }, bridge: { state: 'ready' } };
const permissions = { screen: 'granted', accessibility: true };
const discovery = { on: true, localNetwork: true };
const link = { state: 'connected', rtt: 21 };
const pcScreen = { mode: 'mirror', status: 'live', sending: true, stats, deviceId: peer.id };

function showsObservedPlatformState() {
  const mac = mount('mac');
  mac.card.update({ client: peer, sharing: { on: true }, stream: { status: 'live', ...stats }, phone, permissions, discovery });
  assert.equal(mac.card.el.children[0].hidden, true, 'Doctor starts collapsed');
  mac.toggle();
  assert.match(mac.hint('Transport'), /USB cable.+21 ms/);
  assert.equal(mac.hint('Local Network'), 'Allowed');
  assert.equal(mac.hint('Screen Recording'), 'Allowed');
  assert.equal(mac.hint('Wireless debugging'), 'Ready');
  assert.equal(mac.hint('Screen sharing'), '2560 × 1440, 30 fps, 8 Mb/s');
  mac.card.update({ client: { ...peer, transport: 'ip', embedded: true }, phone, files: {},
    hub: { connected: true, deviceId: peer.id, messages: true, perm: { messages: { perm: 'ok' } } } });
  assert.match(mac.hint('Transport'), /^TwinDesk Network/, 'the witnessed embedded route is identified');
  assert.equal(mac.hint('Mirroring'), 'Ready', 'the selected phone has an observed ready ADB bridge');
  assert.equal(mac.hint('File Sharing'), 'Ready');
  assert.equal(mac.hint('Messages'), 'Ready');
  assert.equal(mac.open('Mirroring'), 'mirror', 'the action opens the real mirrored-phone page');
  assert.equal(mac.open('File Sharing'), 'files');
  assert.equal(mac.open('Messages'), 'messages');
  mac.card.update({ client: peer, phone, files: {},
    hub: { connected: true, deviceId: peer.id, messages: true, perm: { messages: { perm: 'partial' } } } });
  assert.equal(mac.hint('Messages'), 'Limited', 'partial permission remains visible');
  mac.toggle();
  mac.card.update({ link: { state: 'reconnecting' } });
  assert.equal(mac.card.el.children[0].hidden, true, 'connection updates leave Doctor collapsed');
  mac.toggle();
  assert.equal(mac.hint('Screen sharing'), 'Not connected', 'reopening uses the latest state');


  const windows = mount('windows');
  windows.toggle();
  windows.card.update({ link, session: peer, mesh: {}, pcScreen, firewall: { ok: true }, net: { lan: 'Ethernet' } });
  assert.match(windows.hint('Transport'), /Ethernet.+21 ms/);
  assert.equal(windows.hint('Firewall'), 'Ready');
  assert.match(windows.hint('Screen sharing'), /2560 × 1440/);
  assert.equal(windows.visible('Wireless debugging'), false, 'unobserved ADB state stays hidden');

  const linux = mount('linux');
  linux.toggle();
  linux.card.update({ link, peerSession: peer, mesh: {}, pcScreen, firewall: { ok: false, tool: 'ufw' },
    session: { type: 'wayland', access: { uinput: false } }, net: { transport: 'ble' } });
  assert.match(linux.hint('Transport'), /Bluetooth.+21 ms/);
  assert.equal(linux.hint('Desktop session'), 'Wayland');
  assert.equal(linux.hint('Input'), 'Not allowed');
  assert.equal(linux.hint('Firewall'), 'Problem');
}

function refusesUnobservedAndUnselectedFacts() {
  const windows = mount('windows');
  windows.toggle();
  windows.card.update({ link, session: { id: 'other', os: 'win' }, mesh: {}, phone, pcScreen,
    firewall: { ok: true, unread: true } });
  assert.match(windows.hint('Transport'), /^IP/);
  assert.equal(windows.visible('Wireless debugging'), false);
  assert.equal(windows.hint('Screen sharing'), 'Unknown');
  assert.equal(windows.hint('Firewall'), 'Unknown');

  const mac = mount('mac');
  mac.toggle();
  mac.card.update({ client: peer, sharing: { on: true }, stream: { status: 'live', width: 1920, height: 1080 },
    permissions: { screen: 'denied', accessibility: false }, discovery: { on: false, localNetwork: false } });
  assert.equal(mac.hint('Screen Recording'), 'Not allowed');
  assert.equal(mac.hint('Discovery'), 'Off');
  assert.equal(mac.hint('Screen sharing'), 'Ready', 'requested size is not a measurement');
  mac.card.update({ client: peer, sharing: { on: true }, stream: { deviceId: 'other', status: 'live', ...stats } });
  assert.equal(mac.hint('Screen sharing'), 'Waiting for the picture…', 'another peer’s frames are excluded on direct links');
  mac.card.update({ client: peer, sharing: { on: false } });
  assert.equal(mac.hint('Screen sharing'), 'Off');
  mac.card.update({ sharing: { on: true }, stream: { status: 'live', ...stats } });
  assert.equal(mac.hint('Screen sharing'), 'Not connected');
  mac.card.update({ client: { id: 'other', os: 'android' }, phone, files: {},
    hub: { connected: true, deviceId: peer.id, messages: true, perm: { messages: { perm: 'ok' } } } });
  assert.equal(mac.visible('Mirroring'), false, 'another phone’s ready bridge is excluded');
  assert.equal(mac.hint('Messages'), 'Unknown', 'another phone’s permissions cannot imply availability');
  mac.card.update({ client: peer, phone, files: {}, net: { transport: 'ble' },
    hub: { connected: true, deviceId: peer.id, messages: false } });
  assert.equal(mac.hint('File Sharing'), 'Waiting for Wi-Fi');
  assert.equal(mac.hint('Messages'), 'Off', 'the current application sharing policy wins over connection state');
}

const flush = () => new Promise(resolve => setImmediate(resolve));

// A fake selected session: the probe answers only what the test hands back, and nothing leaves this process.
function fakeSession() {
  const calls = [];
  const probe = request => new Promise((resolve, reject) => calls.push({ request, resolve, reject }));
  return { calls, probe };
}

async function checksTheSelectedSessionOnDemand() {
  const session = fakeSession();
  const win = mount('windows', { probe: session.probe });
  const pc = { id: 'pc-1', os: 'win' };
  win.card.update({ link, session: pc, net: { lan: 'Wi-Fi' } });
  win.toggle();
  assert.equal(session.calls.length, 0, 'opening the Doctor sends nothing');
  assert.equal(win.hint('Session check'), 'Not checked yet');
  assert.equal(win.hint('Route'), 'Not checked yet');
  assert.equal(win.press('Measure'), false, 'the speed sample waits for a round trip');
  assert.equal(win.hint('Speed sample, at most 8 MiB'), 'Check the round trip first');

  // The round trip: bounded by its own timer, addressed to the selected session only.
  assert.equal(win.press('Check'), true);
  assert.equal(session.calls.length, 1);
  assert.deepEqual({ ...session.calls[0].request, signal: undefined }, { id: 'pc-1', kind: 'rtt', timeoutMs: 5000, signal: undefined });
  assert.deepEqual([...win.timers.values()].map(x => x.ms), [5000]);
  assert.equal(win.hint('Session check'), 'Checking…');
  assert.equal(win.press('Check'), false, 'one check at a time');
  session.calls[0].resolve({ id: 'pc-1', rttMs: 12.4, route: 'tailscale' });
  await flush();
  assert.equal(win.timers.size, 0, 'the time limit is cleared once the answer arrives');
  assert.equal(win.hint('Session check'), 'Round-trip time 12 ms');
  assert.equal(win.hint('Route'), 'Tailscale', 'the route the round trip used');

  // The throughput sample is a second, explicit action with its own byte cap and time limit.
  assert.equal(session.calls.length, 1, 'a round trip never starts a sample by itself');
  assert.equal(win.press('Measure'), true);
  assert.deepEqual({ ...session.calls[1].request, signal: undefined },
    { id: 'pc-1', kind: 'sample', timeoutMs: 8000, maxBytes: 8 * 1024 * 1024, signal: undefined });
  assert.equal(win.hint('Speed sample, at most 8 MiB'), 'Measuring…');
  session.calls[1].resolve({ id: 'pc-1', bytes: 4 * 1024 * 1024, ms: 400 });
  await flush();
  assert.equal(win.hint('Speed sample, at most 8 MiB'), '83.9 Mb/s');

  // A sample larger than the cap is not a measurement.
  win.press('Measure');
  session.calls[2].resolve({ id: 'pc-1', bytes: 64 * 1024 * 1024, ms: 400 });
  await flush();
  assert.equal(win.hint('Speed sample, at most 8 MiB'), 'Problem');

  // No answer in time: reported as such, and the probe is told to stop.
  win.press('Check');
  const signal = session.calls[3].request.signal;
  win.expire();
  await flush();
  assert.equal(win.hint('Session check'), 'No answer within 5 s');
  assert.equal(signal.aborted, true, 'a late check is aborted');
  session.calls[3].resolve({ id: 'pc-1', rttMs: 3, route: 'lan' });
  await flush();
  assert.equal(win.hint('Session check'), 'No answer within 5 s', 'a late answer changes nothing');

  // An answer about another session is refused.
  win.press('Check');
  session.calls[4].resolve({ id: 'pc-2', rttMs: 3, route: 'lan' });
  await flush();
  assert.equal(win.hint('Session check'), 'Problem');
  assert.equal(win.hint('Route'), 'Not checked yet');

  // Selecting another session drops the pending check and its results.
  win.press('Check');
  win.card.update({ link, session: { id: 'pc-2', os: 'win' }, net: { lan: 'Wi-Fi' } });
  session.calls[5].resolve({ id: 'pc-1', rttMs: 4, route: 'lan' });
  await flush();
  assert.equal(win.hint('Session check'), 'Not checked yet', 'pc-1’s answer is not shown for pc-2');
  assert.equal(win.press('Check'), true, 'the dropped check no longer blocks a new one');
  assert.equal(session.calls[6].request.id, 'pc-2');

  // A relay or Bluetooth route gets the round trip only.
  session.calls[6].resolve({ id: 'pc-2', rttMs: 40, route: 'relay' });
  await flush();
  assert.equal(win.hint('Route'), 'Your own relay');
  assert.equal(win.press('Measure'), false);
  assert.equal(win.hint('Speed sample, at most 8 MiB'), 'Not offered through a relay');
  const ble = mount('linux', { probe: fakeSession().probe });
  ble.toggle();
  ble.card.update({ link, peerSession: pc, net: { transport: 'ble' } });
  assert.equal(ble.hint('Speed sample, at most 8 MiB'), 'Not offered over Bluetooth');
  assert.equal(ble.press('Measure'), false);

  // The current transport wins over the last round trip: a LAN check, then a Bluetooth fallback on the same peer.
  const fallback = fakeSession();
  const lan = mount('windows', { probe: fallback.probe });
  lan.toggle();
  lan.card.update({ link, session: pc, net: { lan: 'Wi-Fi' } });
  lan.press('Check');
  fallback.calls[0].resolve({ id: 'pc-1', rttMs: 5, route: 'lan' });
  await flush();
  assert.equal(lan.hint('Route'), 'Local network');
  lan.card.update({ link, session: pc, net: { transport: 'ble' } });
  assert.match(lan.hint('Transport'), /^Bluetooth/);
  assert.equal(lan.hint('Speed sample, at most 8 MiB'), 'Not offered over Bluetooth');
  assert.equal(lan.press('Measure'), false, 'Measure is not offered after a Bluetooth fallback');
  const measure = [...lan.buttons()].find(b => b.textContent === 'Measure');
  measure.click();
  assert.equal(fallback.calls.length, 1, 'a stale enabled button still dispatches no sample over Bluetooth');
  lan.card.update({ link, session: { ...pc, transport: 'relay' }, net: { lan: 'Wi-Fi' } });
  assert.equal(lan.hint('Speed sample, at most 8 MiB'), 'Not offered through a relay');
  measure.click();
  assert.equal(fallback.calls.length, 1, 'no sample through a relay either');
  lan.card.update({ link, session: pc, net: { lan: 'Wi-Fi' } });
  assert.equal(lan.press('Measure'), true, 'back on the LAN the sample is offered again');
  assert.equal(fallback.calls[1].request.kind, 'sample');

  // Not connected: nothing to check.
  win.card.update({ link: { state: 'reconnecting' } });
  assert.equal(win.hint('Session check'), 'Not connected');
  assert.equal(win.press('Check'), false);
  assert.equal(win.visible('Route'), false);
  assert.equal(session.calls.length, 7);

  // A platform without a probe shows none of it.
  const bare = mount('mac');
  bare.toggle();
  bare.card.update({ client: peer });
  assert.equal(bare.visible('Session check'), false);
  assert.equal(bare.visible('Route'), false);
}

async function clearsResultsWhenTheSocketChanges() {
  const session = fakeSession();
  const win = mount('windows', { probe: session.probe });
  const pc = { id: 'pc-1', os: 'win' };
  const state = (doctorEpoch) => ({ link, session: pc, net: { lan: 'Wi-Fi' }, doctorEpoch });
  win.card.update(state(1));
  win.toggle();
  assert.equal(win.press('Check'), true);
  session.calls[0].resolve({ id: 'pc-1', rttMs: 9, route: 'lan' });
  await flush();
  assert.equal(win.hint('Session check'), 'Round-trip time 9 ms');
  assert.equal(win.press('Measure'), true);
  session.calls[1].resolve({ id: 'pc-1', bytes: 1024 * 1024, ms: 100 });
  await flush();
  assert.equal(win.hint('Speed sample, at most 8 MiB'), '83.9 Mb/s');

  // The same phone, connected again on another socket: the Check and the sample belonged to the old one.
  win.card.update(state(2));
  assert.equal(win.hint('Session check'), 'Not checked yet');
  assert.equal(win.hint('Route'), 'Not checked yet');
  assert.equal(win.hint('Speed sample, at most 8 MiB'), 'Check the round trip first');
  assert.equal(win.press('Measure'), false, 'Measure stays disabled until a new Check succeeds');

  // The same socket keeps them.
  assert.equal(win.press('Check'), true);
  session.calls[2].resolve({ id: 'pc-1', rttMs: 7, route: 'lan' });
  await flush();
  win.card.update(state(2));
  assert.equal(win.hint('Session check'), 'Round-trip time 7 ms');
  assert.equal(win.press('Measure'), true);
}

function explainsPausedReconnect() {
  const win = mount('windows');
  win.toggle();
  win.card.update({ link, session: peer });
  assert.equal(win.visible('Reconnect'), false, 'nothing to explain while connected');
  win.card.update({ link: { state: 'stopped', message: '' } });
  assert.equal(win.hint('Reconnect'), 'Paused: you disconnected on this computer. Connect resumes it.');
  win.card.update({ link: { state: 'stopped', message: 'Another device took over' } });
  assert.equal(win.hint('Reconnect'), 'Paused: the other side ended the session (Another device took over). Connect resumes it.');
  win.card.update({ link: { state: 'identity_changed', message: '' } });
  assert.match(win.hint('Reconnect'), /^Paused: .+identity.+Pair again/);
  win.card.update({ link: { state: 'reconnecting', busy: 'In use by {name}' } });
  assert.equal(win.hint('Reconnect'), 'Slowed: In use by {name}. TwinDesk tries again every 10 seconds; Take over connects now.',
    'a peer-supplied reason stays literal');
  win.card.update({ link: { state: 'reconnecting' } });
  assert.equal(win.hint('Reconnect'), 'Trying again automatically.');

  const mac = mount('mac');
  mac.toggle();
  mac.card.update({ guest: { status: { state: 'stopped', message: 'Disconnected' } } });
  assert.equal(mac.hint('Reconnect'), 'Paused: the other side ended the session (Disconnected). Connect resumes it.');
  mac.card.update({ client: peer, guest: { status: { state: 'stopped', message: 'Disconnected' } } });
  assert.equal(mac.visible('Reconnect'), false, 'a Mac hosting a session is not paused');
}

module.exports = { mount };

if (require.main === module) (async () => {
  showsObservedPlatformState();
  refusesUnobservedAndUnselectedFacts();
  explainsPausedReconnect();
  await checksTheSelectedSessionOnDemand();
  await clearsResultsWhenTheSocketChanges();
  console.log('connection doctor: observed desktop state, selected-peer scoping, paused reconnect, the bounded session check and a replaced socket passed');
})().catch((error) => { console.error(error); process.exitCode = 1; });
