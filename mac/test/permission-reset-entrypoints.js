// TwinDesk — Copyright (C) 2026 pengusto. GPL-3.0, see LICENSE.
// Exercise the real permission routes with fakes. Never query or change macOS privacy grants.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const os = require('node:os');
const P = require('../../shared/protocol.js');
const { NotificationPermission } = require('../notification-permission');

async function entrypoints(file, allowed) {
  const source = fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
  assert.doesNotMatch(source, /clearStalePermissions|resetMissing|tccutil/, file + ' must not reset privacy grants on launch');
  const start = source.indexOf('function refreshPermissions() {');
  const end = source.indexOf('// macOS owns privacy grants.', start);
  assert.ok(start >= 0 && end > start);
  const state = { permissions: {} };
  const context = {
    state,
    svc: { notifs: { nativePermission: { refresh() {} } }, helper: {
      running: true, request: async () => ({ screen: !allowed, inputMonitoring: true, location: 'granted' }),
    } },
    systemPreferences: {
      getMediaAccessStatus: (kind) => kind === 'screen' ? allowed ? 'granted' : 'denied' : kind === 'camera' ? 'not-determined' : 'restricted',
      isTrustedAccessibilityClient: () => true,
    },
    setupSeen() {}, pushState() {},
    permArm() {}, armPermissions() {}, // refreshPermissions arms the 3 s poll; this slice has no timer
    require(name) { throw new Error('unexpected dependency ' + name); },
  };
  vm.runInNewContext(source.slice(start, end) + '\nrefreshPermissions();', context, { filename: file });
  await Promise.resolve();
  assert.equal(state.permissions.screen, allowed ? 'granted' : 'denied', 'only the capturing app decides Screen Recording access');
  assert.equal(state.permissions.inputMonitoring, true);
  assert.equal(state.permissions.location, 'granted');
  assert.equal(state.permissions.camera, 'not-determined');
  assert.equal(state.permissions.microphone, 'restricted');
}

async function requestRoute(file, granted, unavailable = false) {
  const source = fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
  const start = source.indexOf('    async allowPermission(kind) {');
  const end = source.indexOf('    skipSetup(', start);
  assert.ok(start >= 0 && end > start);
  let nativeRequests = 0, accessibilityRequests = 0, helperRequests = 0, mediaRequests = 0, refreshes = 0, warnings = 0;
  const opened = [];
  const nativePermission = new NotificationPermission({ requestScreenAccess() {
    nativeRequests++;
    if (unavailable) throw new Error('native request unavailable');
    return granted;
  } });
  const actions = vm.runInNewContext('({' + source.slice(start, end) + '})', {
    SETTINGS_URLS: { screen: 'screen-settings', accessibility: 'accessibility-settings', inputMonitoring: 'input-settings', localNetwork: 'network-settings', camera: 'camera-settings', microphone: 'microphone-settings' },
    systemPreferences: { isTrustedAccessibilityClient(prompt) {
      assert.equal(prompt, true, 'Allow asks macOS to register the main app');
      accessibilityRequests++;
      if (unavailable) throw new Error('Accessibility request unavailable');
      return granted;
    },
    getMediaAccessStatus: (kind) => kind === 'camera' ? 'not-determined' : 'denied',
    askForMediaAccess: async (kind) => { assert.equal(kind, 'camera'); mediaRequests++; return granted; },
    },
    ctx: { notifs: { nativePermission }, helper: { running: true, request: async () => { helperRequests++; return { granted: true }; } },
      refreshPermissions() { refreshes++; } },
    shell: { openExternal(url) { opened.push(url); } },
    console: { warn() { warnings++; } },
  }, { filename: file });
  await actions.allowPermission('screen');
  assert.equal(nativeRequests, 1);
  assert.equal(helperRequests, 0, 'screen request belongs to Electron main, never the helper');
  assert.deepEqual(opened, granted ? [] : ['screen-settings']);
  assert.equal(warnings, unavailable ? 1 : 0);
  assert.equal(refreshes, 1);
  await actions.allowPermission('accessibility');
  assert.equal(accessibilityRequests, 1);
  assert.equal(helperRequests, 0, 'Accessibility request belongs to Electron main, never the helper');
  assert.deepEqual(opened, granted ? [] : ['screen-settings', 'accessibility-settings']);
  assert.equal(warnings, unavailable ? 2 : 0);
  assert.equal(refreshes, 2);
  await actions.allowPermission('inputMonitoring');
  assert.equal(helperRequests, 1, 'Input Monitoring still asks the capturing helper');
  assert.equal(refreshes, 3);
  await actions.allowPermission('camera');
  assert.equal(mediaRequests, 1);
  assert.deepEqual(opened, granted ? [] : ['screen-settings', 'accessibility-settings', 'camera-settings']);
  await actions.allowPermission('microphone');
  assert.equal(mediaRequests, 1, 'a past denial goes to Settings');
  assert.equal(opened.at(-1), 'microphone-settings');
  assert.equal(refreshes, 5);
}

async function locationRoute(file, result) {
  const source = fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
  const start = source.indexOf('    async allowPermission(kind) {');
  const end = source.indexOf('    skipSetup(', start);
  const opened = [], requests = [], rendered = [];
  let decision, refreshes = 0;
  let location = result.openSettings ? 'denied' : 'notDetermined';
  const state = { permissions: { location } };
  const ctx = {
    state,
    helper: { running: true, request(cmd) {
      requests.push(cmd);
      if (cmd === 'wifiLocation') return Promise.resolve({});
      return new Promise((resolve, reject) => { decision = { resolve, reject }; });
    } },
    refreshPermissions() {
      refreshes++;
      state.permissions.location = location;
      pushState();
    },
  };
  const shell = { openExternal(url) { opened.push(url); } };
  const pushState = () => rendered.push({ ...state.permissions });
  const settingsUrl = 'location-settings';
  const wiring = source.match(/^  const requestLocation = .*$/m)?.[0] ?? '';
  const actions = vm.runInNewContext(wiring + '\n({' + source.slice(start, end) + '})', {
    SETTINGS_URLS: { location: settingsUrl }, ctx, shell, pushState,
    createLocationRequest: wiring && require('../location-permission').createLocationRequest,
  }, { filename: file });
  const first = actions.allowPermission('location');
  const repeated = actions.allowPermission('location');
  // An old helper acknowledgement returns immediately, exposing the premature Settings launch.
  if (!decision) await Promise.all([first, repeated]);
  assert.deepEqual(opened, [], 'Settings stays closed while the system prompt is pending');
  assert.equal(refreshes, 0, 'the action waits for a decision');
  assert.deepEqual(requests, ['requestLocation'], 'repeated Allow waits on one request');
  assert.equal(rendered.at(-1)?.locationPending, true);
  location = result.location ?? 'notDetermined';
  if (result instanceof Error) decision.reject(result);
  else decision.resolve({ openSettings: result.openSettings === true });
  await Promise.all([first, repeated]);
  assert.equal(refreshes, 1, 'completion refreshes the row without a focus event');
  assert.equal(rendered.at(-1).locationPending, false, 'Allow becomes available again');
  assert.equal(rendered.at(-1).location, location);
  assert.deepEqual(opened, result.openSettings ? [settingsUrl] : []);

  if (result.openSettings || location === 'notDetermined') {
    const serviceFile = file.replace('ipc.js', 'services.js');
    const service = fs.readFileSync(path.join(__dirname, '..', serviceFile), 'utf8');
    const listener = service.match(/^  helper\.on\('event', \(event\) => \{[\s\S]*?^  \}\);/m);
    assert.ok(listener, 'service listens for helper authorization changes');
    let emit;
    vm.runInNewContext(listener[0], {
      helper: { on(_name, callback) { emit = callback; } },
      onHelperReady: ctx.refreshPermissions,
    }, { filename: serviceFile });
    location = 'granted';
    emit('locationChanged');
    assert.equal(rendered.at(-1).location, 'granted', 'Settings or a late grant refreshes without focus');
  }
}

function localNetworkEvidence() {
  const { Discovery } = require('../discovery');
  const networkInterfaces = os.networkInterfaces;
  os.networkInterfaces = () => ({
    en0: [{ family: 'IPv4', address: '192.0.2.1', netmask: '255.255.255.0' }],
    en1: [{ family: 'IPv4', address: '169.254.10.20', netmask: '255.255.0.0' }],
    utun0: [{ family: 'IPv4', address: '100.64.0.1', netmask: '255.255.255.255' }],
  });
  try {
    const discovery = new Discovery({ macId: 'fixture' });
    const sent = new Set();
    let reply = null;
    discovery.sock = { send(_payload, _port, address, cb) { sent.add(address); cb(reply); } };
    discovery.probe();
    assert.deepEqual(sent, new Set(['192.0.2.255', '169.254.255.255', '100.64.0.1', '255.255.255.255']));
    reply = { code: 'ENETUNREACH' };
    discovery.probe('192.0.2.255');
    assert.equal(discovery.status.localNetwork, true, 'an unavailable route does not establish a privacy block');
    reply = { code: 'EHOSTUNREACH' };
    discovery.probe('169.254.255.255');
    assert.deepEqual([discovery.status.localNetwork, !!discovery.status.localNetworkWasBlocked],
      [true, false], 'link-local failure cannot mark the LAN blocked now or previously');
    discovery.probe('192.0.2.255');
    assert.equal(discovery.status.localNetwork, false);
    assert.equal(discovery.status.localNetworkWasBlocked, true);
    reply = null;
    discovery.probe('169.254.255.255');
    assert.equal(discovery.status.localNetwork, false, 'link-local success cannot clear a LAN block');
    discovery.probe('255.255.255.255');
    assert.equal(discovery.status.localNetwork, false, 'a wildcard broadcast does not establish LAN recovery');
    discovery.probe('100.64.0.1');
    assert.equal(discovery.status.localNetwork, false, 'a point-to-point adapter does not establish LAN recovery');
    discovery.probe('192.0.2.255');
    assert.equal(discovery.status.localNetwork, true);
    assert.equal(discovery.status.localNetworkWasBlocked, true);
  } finally {
    os.networkInterfaces = networkInterfaces;
  }
}

// A startup send to a self-assigned link can fail. That must not take the other interfaces' sends,
// the next round's retry, or discovery on any interface with it.
function discoveryInterfaceIndependence() {
  const { Discovery } = require('../discovery');
  const networkInterfaces = os.networkInterfaces;
  os.networkInterfaces = () => ({
    en0: [{ family: 'IPv4', address: '192.0.2.1', netmask: '255.255.255.0' }],
    en1: [{ family: 'IPv4', address: '169.254.10.20', netmask: '255.255.0.0' }],
    utun0: [{ family: 'IPv4', address: '100.64.0.1', netmask: '255.255.255.255' }],
  });
  try {
    const targets = ['192.0.2.255', '169.254.255.255', '100.64.0.1', '255.255.255.255'];
    const discovery = new Discovery({ macId: 'fixture' });
    const sent = [];
    const replies = new Map();
    discovery.sock = { send(_payload, _port, address, cb) { sent.push(address); cb(replies.get(address) || null); } };

    replies.set('169.254.255.255', { code: 'EHOSTUNREACH' });
    discovery.probe();
    assert.deepEqual(sent, targets, 'a failing link does not stop the other sends');
    assert.equal(discovery.status.localNetwork, true, 'a link-local failure is not a LAN block');

    sent.length = 0;
    replies.set('169.254.255.255', { code: 'EHOSTDOWN' });
    discovery.probe();
    assert.deepEqual(sent, targets, 'the next round retries the failed link with the others');
    assert.deepEqual([discovery.status.localNetwork, !!discovery.status.localNetworkWasBlocked],
      [true, false], 'EHOSTDOWN on link-local is as inert as EHOSTUNREACH');

    const beacon = (id, address) => discovery._onMessage(Buffer.from(JSON.stringify({
      t: P.T.BEACON, v: P.PROTOCOL_VERSION, id, name: id, port: P.PORT, os: P.OS.MAC,
    })), { address, port: P.DISCOVERY_PORT });
    beacon('lan-peer', '192.0.2.50');
    beacon('ll-peer', '169.254.10.30');
    assert.deepEqual(discovery.list().map((d) => d.id).sort(), ['lan-peer', 'll-peer'],
      'beacons are still found on the LAN and link-local interfaces while a send fails');

    sent.length = 0;
    replies.set('192.0.2.255', { code: 'EHOSTUNREACH' });
    discovery.probe();
    assert.deepEqual(sent, targets, 'a LAN error does not stop the other sends either');
    assert.deepEqual([discovery.status.localNetwork, discovery.status.localNetworkWasBlocked],
      [false, true], 'a LAN error marks the block');
    sent.length = 0;
    replies.delete('192.0.2.255');
    discovery.probe();
    assert.deepEqual(sent, targets, 'a LAN success still sends every target while link-local fails');
    assert.deepEqual([discovery.status.localNetwork, discovery.status.localNetworkWasBlocked],
      [true, true], 'another interface\'s success restores access while the link-local link still fails');
    assert.deepEqual(discovery.list().map((d) => d.id).sort(), ['lan-peer', 'll-peer'],
      'the found peers survive the failing round');
  } finally {
    os.networkInterfaces = networkInterfaces;
  }
}

// A self-assigned link-local broadcast has no route, so its failed send is expected and stays
// quiet. A real LAN broadcast failure is still printed once and still marks the LAN blocked.
function discoverySendLog() {
  const { Discovery } = require('../discovery');
  const networkInterfaces = os.networkInterfaces;
  os.networkInterfaces = () => ({
    en0: [{ family: 'IPv4', address: '192.0.2.1', netmask: '255.255.255.0' }],
    en1: [{ family: 'IPv4', address: '169.254.10.20', netmask: '255.255.0.0' }],
  });
  const logged = [];
  const error = console.error;
  console.error = (...args) => logged.push(args.join(' '));
  try {
    let reply = null;
    const discovery = new Discovery({ macId: 'fixture' });
    discovery.sock = { send(_payload, _port, address, cb) { cb(typeof reply === 'function' ? reply(address) : reply); } };

    reply = { code: 'EHOSTUNREACH' };
    discovery.probe('169.254.255.255');
    assert.deepEqual(logged, [], 'a link-local EHOSTUNREACH is expected and not printed');
    assert.equal(discovery.status.localNetwork, true, 'and it does not mark the LAN blocked');

    reply = { code: 'EHOSTDOWN' };
    discovery.probe('169.254.255.255');
    assert.deepEqual(logged, [], 'a link-local EHOSTDOWN is expected and not printed');
    assert.equal(discovery.status.localNetwork, true);

    reply = { code: 'EHOSTUNREACH' };
    discovery.probe('192.0.2.255');
    assert.deepEqual(logged, ['[discovery] send to 192.0.2.255 failed: EHOSTUNREACH'], 'a LAN failure is printed once');
    assert.equal(discovery.status.localNetwork, false, 'a LAN EHOSTUNREACH still marks access blocked');

    discovery.probe('192.0.2.255');
    assert.equal(logged.length, 1, 'the same LAN failure is not printed again');
  } finally {
    console.error = error;
    os.networkInterfaces = networkInterfaces;
  }
}

async function main() {
  for (const file of ['main.js', 'mesh/main.js']) await entrypoints(file, true);
  for (const file of ['ipc.js', 'mesh/ipc.js']) {
    await locationRoute(file, { location: 'granted' });
    await requestRoute(file, true);
  }
}

async function failure() {
  for (const file of ['main.js', 'mesh/main.js']) await entrypoints(file, false);
  for (const file of ['ipc.js', 'mesh/ipc.js']) {
    await locationRoute(file, { location: 'denied' });
    await locationRoute(file, { location: 'denied', openSettings: true });
    await locationRoute(file, { location: 'notDetermined' });
    await locationRoute(file, new Error('helper exited'));
    await locationRoute(file, new Error('helper: requestLocation timed out'));
    await requestRoute(file, false);
    await requestRoute(file, false, true);
  }
  assert.throws(() => new NotificationPermission(null).requestScreen(), /unavailable/);
}

(async () => {
  await main();
  await failure();
  localNetworkEvidence();
  discoveryInterfaceIndependence();
  discoverySendLog();
  console.log('permission entrypoints: app-owned grants, Location completion and Settings recovery, no automatic resets');
})().catch((err) => { console.error(err); process.exitCode = 1; });
