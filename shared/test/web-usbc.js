// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// TwinDesk Web over USB-C: which links count as a cable, and that the screen's WebRTC stays on it.
// Run with: node shared/test/web-usbc.js
'use strict';

const assert = require('assert');
const { createHash } = require('crypto');
const { EventEmitter } = require('events');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { isUsbLink } = require('../lantype.js');

// A forced hub load error, so the skip below is itself checked: 'ws' means the package is missing,
// anything else a real failure (issue #200).
if (process.env.WEB_USBC_LOAD_ERROR) {
  const Module = require('module');
  const load = Module._load;
  Module._load = function (request, parent, isMain) {
    if (request !== '../web/webhub.js') return load.call(this, request, parent, isMain);
    const e = new Error(process.env.WEB_USBC_LOAD_ERROR === 'ws' ? "Cannot find module 'ws'" : 'webhub failed to load');
    if (process.env.WEB_USBC_LOAD_ERROR === 'ws') e.code = 'MODULE_NOT_FOUND';
    throw e;
  };
}

// A phone's hotspot over the cable, USB tethering, and what is not a cable to the device.
const cp = require('child_process');
const originalExecFile = cp.execFile;
try {
  cp.execFile = (cmd, args, opts, done) => done(null, [
    'Hardware Port: Android USB', 'Device: en1', 'Hardware Port: iPhone USB', 'Device: en2',
    'Hardware Port: Wi-Fi', 'Device: en0', 'Hardware Port: USB Ethernet', 'Device: en3',
  ].join('\n'));
  assert.strictEqual(isUsbLink('en1', '192.168.42.10'), true);
  assert.strictEqual(isUsbLink('en2'), true);
  assert.strictEqual(isUsbLink('en4', '172.20.10.2'), true); // iPhone hotspot subnet
  assert.strictEqual(isUsbLink('en0', '172.20.10.2'), false); // the same hotspot over Wi-Fi
  assert.strictEqual(isUsbLink('en3', '192.168.1.4'), false);
  assert.strictEqual(isUsbLink('', '172.20.10.2'), false);
} finally { cp.execFile = originalExecFile; }

let WebHub;
try {
  ({ WebHub } = require('../web/webhub.js'));
} catch (e) {
  // Only a missing ws (installed by the hosted job; a bare checkout may lack it) skips. Anything
  // else - the hub gone, a syntax error, a missing fork module - is a failure, never a skip.
  if (e.code !== 'MODULE_NOT_FOUND' || !/'ws'/.test(e.message)) throw e;
  console.log('web-usbc: lantype ok, hub skipped (' + e.message + ')');
  process.exit(0);
}

// The catch above is checked against this file: a missing ws still skips, any other load error fails.
const { spawnSync } = require('child_process');
for (const [mode, status] of [['ws', 0], ['other', 1]]) {
  const r = spawnSync(process.execPath, [__filename], { env: { ...process.env, WEB_USBC_LOAD_ERROR: mode }, encoding: 'utf8' });
  assert.strictEqual(r.status, status, `a ${mode} hub load error exits ${status}: ${r.stderr.trim()}`);
  assert.ok(new RegExp(mode === 'ws' ? 'hub skipped' : 'webhub failed to load').test(mode === 'ws' ? r.stdout : r.stderr), `the ${mode} load error is reported`);
}

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-usbc-'));
const hub = new WebHub({ dir, getCfg: () => ({}), self: () => ({ id: 'pc', name: 'PC', os: 'mac' }) });
const sent = [];
const sock = (link, local) => ({ readyState: 1, link, local, send: (j) => sent.push([local, JSON.parse(j)]) });
const wifi = sock('Wi-Fi', '192.168.1.4');
const usb = sock('USB-C', '172.20.10.2');
const cand = (ip) => ({ candidate: `candidate:1 1 udp 2122260223 ${ip} 50000 typ host`, sdpMid: '0' });

// On Wi-Fi, every candidate goes.
hub.socks.set('d', new Set([wifi]));
hub._sendRtc('d', { t: 'rtc.ice', candidate: cand('192.168.1.4') });
hub._sendRtc('d', { t: 'rtc.ice', candidate: cand('172.20.10.2') });
assert.strictEqual(sent.length, 2);

// Moved to the cable: the newest socket leads, and only this computer's cable address goes.
sent.length = 0;
hub.socks.get('d').add(usb);
assert.strictEqual(hub._primary('d'), usb);
hub._sendRtc('d', { t: 'rtc.ice', candidate: cand('192.168.1.4') });
hub._sendRtc('d', { t: 'cam.ice', candidate: cand('172.20.10.2') });
assert.deepStrictEqual(sent.map(([, m]) => candidateIp(m)), ['172.20.10.2', '172.20.10.2']); // to both sockets
const sdp = ['v=0', 'a=candidate:1 1 udp 1 192.168.1.4 5 typ host', 'a=candidate:2 1 udp 1 172.20.10.2 6 typ host', ''].join('\r\n');
sent.length = 0;
hub._sendRtc('d', { t: 'rtc.offer', sdp });
assert.ok(!sent[0][1].sdp.includes('192.168.1.4') && sent[0][1].sdp.includes('172.20.10.2'));
// From the phone: mDNS names are kept (nothing to judge them by), IPv6 would go around the cable.
assert.strictEqual(hub._onLink('d', cand('3f2a-11.local'), true), true);
assert.strictEqual(hub._onLink('d', cand('fe80::1'), true), false);
assert.strictEqual(hub._onLink('d', 'garbage', true), true);

function candidateIp(m) { return m.candidate.candidate.split(' ')[4]; }
async function screenSocketLifecycle() {
  const { SpaceLook } = require('../../mac/space-switch.js');
  const Spaces = require('../mac-spaces.js');
  const records = [], remotes = [], released = [], input = [];
  const physical = { id: 1, primary: true };
  const alt = { id: 2 };
  let starts = 0, stops = 0, reads = 0, blockPick, finishRead;
  let currentDesktop = '10', blockRead = false;
  const cap = Object.assign(new EventEmitter(), {
    start({ displayBinding }) {
      this.active = { session: ++starts, target: displayBinding.target(), displayBinding };
      this.emit('status', 'live');
    },
    viewTarget() { return this.active?.target; },
    stop() { stops++; this.active = null; },
    remote(m) { remotes.push(m); },
  });
  const sockets = [];
  const look = new SpaceLook({
    request() {
      reads++;
      const result = { ax: true, composed: true, displays: [{ uuid: 'A', cgId: 1, current: currentDesktop, spaces: ['10', '11'] }] };
      return blockRead ? new Promise((resolve) => { finishRead = () => resolve(result); }) : Promise.resolve(result);
    },
  }, () => mesh.refreshScreen());
  const mesh = new WebHub({
    dir: path.join(dir, 'mesh'), getCfg: () => ({}), self: () => ({ id: 'pc', name: 'PC', os: 'mac' }), capture: cap,
    screenPicker: {
      offer: () => Spaces.catalogOffer([physical, alt], { mesh: true, meshSlots: [{ slot: 1 }] }),
      look: () => look.current(),
      refresh: (view, still) => look.refresh({ view, still, force: true }),
      initialTarget: () => physical,
      target: (id) => id === 1 ? physical : id === 2 ? alt : null,
      desktopControl: () => true,
      resolve(choice) {
        if (choice.displaySlot) return new Promise((resolve) => { blockPick = () => resolve(alt); });
        return choice.displayId === '2' ? alt : physical;
      },
      release: (owner) => released.push(owner),
    },
  });
  const id = 'browser';
  const key = 'disposable-test-key';
  mesh.devices.push({ id, name: 'browser', keyHash: createHash('sha256').update(key).digest('hex') });
  mesh.inBus.on('t:in.md', (m) => input.push(m));
  const open = (name, route, local = '127.0.0.1') => {
    const ws = Object.assign(new EventEmitter(), {
      readyState: 1, send: (m) => records.push([name, JSON.parse(m)]),
      close() { if (this.readyState === 1) { this.readyState = 3; this.emit('close'); } },
    });
    sockets.push(ws);
    mesh._socket(ws, { socket: { remoteAddress: '127.0.0.1', localAddress: local } });
    ws.emit('message', JSON.stringify({ t: 'hello', id, key, screenRoute: route }));
    assert.strictEqual(ws.dev, id);
    return ws;
  };
  const ingress = (ws, t, fields = {}) => ws.emit('message', JSON.stringify({ t, ...fields }));
  const settled = () => new Promise((resolve) => setImmediate(resolve));
  try {
    const viewer = open('viewer', 'owner-page');
    ingress(viewer, 'screen.start');
    await settled();
    const tab = open('tab', 'other-page', '172.20.10.2');
    assert.strictEqual(mesh._primary(id), tab);
    assert.strictEqual(mesh.screenReq.ws, viewer);
    ingress(tab, 'screen.stop');
    ingress(tab, 'in.md');
    ingress(tab, 'rtc.answer', { session: 1 });
    assert.strictEqual(starts, 1);
    assert.strictEqual(stops, 0);
    assert.deepStrictEqual(input, []);
    assert.deepStrictEqual(remotes, []);
    records.length = 0;
    cap.emit('out', { t: 'rtc.offer', session: 1, sdp: 'fixture' });
    assert.deepStrictEqual(records.map(([name, m]) => [name, m.t]), [['viewer', 'rtc.offer']]);
    ingress(viewer, 'rtc.answer', { session: 1 });
    ingress(viewer, 'in.md');
    assert.strictEqual(remotes.length, 1);
    assert.strictEqual(input.length, 1);

    const before = reads;
    currentDesktop = '11';
    mesh._refreshScreenDesktops(1);
    await new Promise((resolve) => setTimeout(resolve, 10));
    assert.strictEqual(reads, before + 1, 'a Web-only invalidation forces a read');
    assert.ok(records.some(([name, m]) => name === 'viewer' && m.desktops?.displays[0]?.current === 1));

    ingress(viewer, 'screen.pick', { request: 1, displaySlot: 1 });
    const pending = mesh.pendingScreenPick;
    assert.ok(pending);
    const overview = open('another', 'another-page');
    assert.strictEqual(mesh.pendingScreenPick, pending);
    blockRead = true;
    currentDesktop = '10';
    mesh._refreshScreenDesktops();
    assert.ok(finishRead);
    currentDesktop = '11';
    blockRead = false;
    const replacement = open('replacement', 'owner-page', '172.20.10.2');
    assert.strictEqual(mesh.screenReq.ws, replacement);
    assert.strictEqual(starts, 2);
    assert.deepStrictEqual(released, [pending]);
    const afterReplacement = records.length;
    blockPick();
    finishRead();
    await settled();
    assert.strictEqual(starts, 2, 'the replaced request cannot commit its pick');
    assert.strictEqual(look.current().displays[0].current, '11');
    assert.ok(!records.slice(afterReplacement).some(([, m]) => m.desktops?.displays[0]?.current === 0),
      'the retired picture cannot publish its pending read');
    viewer.close();
    assert.strictEqual(stops, 0, 'closing the old route leaves the rebound capture running');
    ingress(tab, 'screen.stop');
    assert.strictEqual(stops, 0);
    ingress(replacement, 'screen.pick', { request: 2, displaySlot: 1 });
    const older = mesh.pendingScreenPick;
    const finishOlder = blockPick;
    ingress(replacement, 'screen.pick', { request: 3, displayId: '2' });
    await settled();
    finishOlder();
    await settled();
    assert.ok(released.includes(older));
    assert.strictEqual(starts, 3, 'a late slot cannot undo a newer pick from the owner');
    assert.ok(records.some(([name, m]) => name === 'replacement' && m.t === 'screen.pick.result' && m.request === 3 && m.ok));
    assert.ok(!records.some(([name, m]) => name !== 'replacement' && m.t === 'screen.pick.result'));

    ingress(replacement, 'screen.pick', { request: 4, displaySlot: 1 });
    const stoppedPick = mesh.pendingScreenPick;
    const finishStopped = blockPick;
    ingress(replacement, 'screen.stop');
    assert.strictEqual(stops, 1, 'the owning tab can Stop with another tab connected');
    finishStopped();
    await settled();
    assert.ok(released.includes(stoppedPick));
    assert.strictEqual(starts, 3, 'a canceled slot cannot start after Stop');
    ingress(replacement, 'screen.start');
    replacement.close();
    assert.strictEqual(stops, 2, 'closing the owner releases its capture while another tab stays connected');
    assert.ok(overview.readyState === 1 && tab.readyState === 1);
  } finally {
    for (const ws of sockets) ws.close();
  }
}

screenSocketLifecycle().then(() => {
  console.log('web-usbc: link filters, owner actions, actual route replacement, owner Stop and close, and fenced Web-only desktop refresh passed');
}).catch((error) => {
  console.error(error);
  process.exitCode = 1;
}).finally(() => fs.rmSync(dir, { recursive: true, force: true }));
