// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const script = fs.readFileSync(path.join(__dirname, '../ui-connection-doctor.js'), 'utf8');

function mount(platform, options) {
  const byLabel = new Map();
  const buttons = new Map();
  let opened;
  const UI = {
    el: (_tag, props, children) => ({ ...props, children }),
    row(label, hint, controls = []) {
      const row = { hint: '', controls, hidden: false, setHint(hint) { this.hint = hint; } };
      byLabel.set(label, row);
      return row;
    },
    button(textContent, onClick) {
      const button = { textContent, click: onClick, disabled: false, setAttribute() {} };
      buttons.set(textContent, button);
      return button;
    },
    card: (title, children) => ({ title, children }),
    onBle: s => s.net?.transport === 'ble',
    via: s => s.net.transport === 'ble' ? 'Bluetooth' : s.net.lan || 'Wi-Fi Direct',
    go: page => { opened = page; },
  };
  vm.runInNewContext(script, { UI, window: { I18n: { t: (key, vars) => key.replace(/\{(\w+)\}/g, (m, k) => vars?.[k] ?? m) } } });
  return {
    card: UI.connectionDoctor(platform, options),
    hint: label => byLabel.get(label).hint,
    visible: label => !byLabel.get(label).hidden,
    toggle: () => buttons.get('Show').click(),
    run: () => buttons.get('Run test').click(),
    runDisabled: () => buttons.get('Run test').disabled,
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

async function testsTheSuppliedTransportOnly() {
  const sent = [];
  let clock = 100;
  const stub = mount('windows', {
    transport: async (payload) => { sent.push(payload); clock += 12; return 'pong'; },
    now: () => clock,
  });
  stub.toggle();
  assert.equal(stub.runDisabled(), true, 'Run test stays off while nothing is connected');
  await stub.run();
  assert.deepEqual(sent, [], 'a disconnected doctor does not send');
  stub.card.update({ link, session: peer, mesh: {}, firewall: { ok: true } });
  assert.equal(stub.runDisabled(), false);
  assert.equal(stub.hint('Connection test'), '', 'no result is claimed before the test runs');
  await stub.run();
  assert.deepEqual(sent, ['ping'], 'the test sends exactly one small payload');
  assert.equal(stub.hint('Connection test'), 'Sent 4 B, received 4 B in 12 ms');
  stub.card.update({ link, session: { ...peer, id: 'other' }, mesh: {}, firewall: { ok: true } });
  assert.equal(stub.hint('Connection test'), '', 'a different peer does not keep the previous result');
  stub.card.update({ link: { state: 'closed' }, mesh: {}, firewall: { ok: true } });
  assert.equal(stub.runDisabled(), true, 'Run test turns off when the peer disconnects');
  assert.equal(stub.hint('Connection test'), '');

  const failing = mount('windows', {
    transport: async () => { throw new Error('stub refused'); },
    now: () => 0,
  });
  failing.toggle();
  failing.card.update({ link, session: peer, mesh: {}, firewall: { ok: true } });
  await failing.run();
  assert.equal(failing.hint('Connection test'), 'Problem: stub refused');
}

(async () => {
  showsObservedPlatformState();
  refusesUnobservedAndUnselectedFacts();
  await testsTheSuppliedTransportOnly();
  console.log('connection doctor: observed desktop state, selected-peer scoping and the stub connection test passed');
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
