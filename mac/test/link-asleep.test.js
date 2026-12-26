// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A Mac guest whose host reports `asleep` stops retrying (the protocol's contract: don't come back
// on your own, the host invites you when it wakes). The wake invite resumes it with a fresh
// backoff. Direct and Mesh links share the rule; the host state here is faked by feeding the
// production error and close handlers, so no socket or real sleep is involved.
// Run with: node --test mac/test/link-asleep.test.js
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const P = require('../../shared/protocol.js');
const store = require('../store.js');
const { Link: DirectLink } = require('../link.js');
const { Link: MeshLink } = require('../mesh/link.js');

const HOST = {
  id: 'host-1', macId: 'host-1', macName: 'Host Mac', name: 'Host Mac', os: P.OS.MAC,
  address: '127.0.0.1', port: 9, fp: 'a'.repeat(64), token: 'b'.repeat(64), lastSeen: Date.now(),
};

test('Direct guest: asleep stops retries, the wake invite resumes from the first delay', (t) => {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'twindesk-link-asleep-'));
  store.init(profile);
  store.write('hosts.json', [HOST]);
  const link = new DirectLink({ macId: 'guest-1', macName: 'Guest Mac' });
  t.after(() => {
    clearTimeout(link.timers.reconnect);
    fs.rmSync(profile, { recursive: true, force: true });
  });

  link.attempt = 2; // already backed off
  link._onError({ t: P.T.ERROR, code: P.E.ASLEEP, message: 'Asleep' });
  link._onClose(); // the host closes the socket after the error
  assert.equal(link.asleep, true, 'the link remembers the host is asleep');
  assert.equal(link.timers.reconnect, undefined, 'no retry is scheduled while the host is asleep');
  assert.equal(link.attempt, 2, 'the backoff does not advance while paused');
  assert.equal(link.status.state, 'stopped', 'the UI offers Connect instead of retrying forever');
  assert.equal(link.status.message, 'Computer asleep');

  let scheduled = null;
  const schedule = link._scheduleReconnect.bind(link);
  link._scheduleReconnect = (delay) => { scheduled = delay; return schedule(delay); };
  link.wake(); // the host's invite after waking
  assert.equal(link.asleep, false, 'the invite clears the pause');
  assert.equal(scheduled, 0, 'waking retries at once');
  assert.equal(link.attempt, 1, 'the backoff restarts at the first delay');
  assert.ok(link.timers.reconnect, 'a retry is scheduled again');
  clearTimeout(link.timers.reconnect);
});

test('Mesh guest: asleep stops retries, the wake invite resumes from the first delay', (t) => {
  const storage = {
    load: () => ({ ...HOST }),
    save() {},
    clear() {},
  };
  const link = new MeshLink({ device: { id: 'guest-1', name: 'Guest Mac' }, store: storage });
  t.after(() => clearTimeout(link.timers.reconnect));

  link.attempt = 2;
  link._onError({ code: P.E.ASLEEP, message: 'Asleep' });
  link._onClose();
  assert.equal(link.asleep, true, 'the link remembers the host is asleep');
  assert.equal(link.timers.reconnect, undefined, 'no retry is scheduled while the host is asleep');
  assert.equal(link.attempt, 2, 'the backoff does not advance while paused');
  assert.equal(link.status.state, 'stopped', 'the UI offers Connect instead of retrying forever');

  let scheduled = null;
  const schedule = link._scheduleReconnect.bind(link);
  link._scheduleReconnect = (delay) => { scheduled = delay; return schedule(delay); };
  link.wake();
  assert.equal(link.asleep, false, 'the invite clears the pause');
  assert.equal(scheduled, 0, 'waking retries at once');
  assert.equal(link.attempt, 1, 'the backoff restarts at the first delay');
  assert.ok(link.timers.reconnect, 'a retry is scheduled again');
  clearTimeout(link.timers.reconnect);
});

test('A user Disconnect is not resumed by the wake invite', (t) => {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'twindesk-link-asleep-'));
  store.init(profile);
  store.write('hosts.json', [HOST]);
  const link = new DirectLink({ macId: 'guest-1', macName: 'Guest Mac' });
  t.after(() => {
    clearTimeout(link.timers.reconnect);
    fs.rmSync(profile, { recursive: true, force: true });
  });

  link._onError({ t: P.T.ERROR, code: P.E.ASLEEP, message: 'Asleep' });
  link._onClose();
  link.disconnect(); // the person chose to stay away
  link.wake(); // an invite arrives anyway
  assert.equal(link.asleep, false);
  assert.equal(link.timers.reconnect, undefined, 'a deliberate Disconnect still wins');
  assert.equal(link.status.state, 'stopped');
});

// ---- Forget, and a session that starts here while we dial ----

function direct(t, hosts, opts) {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'twindesk-link-asleep-'));
  store.init(profile);
  store.write('hosts.json', hosts);
  const link = new DirectLink({ macId: 'guest-1', macName: 'Guest Mac' }, opts);
  t.after(() => {
    link.stop();
    fs.rmSync(profile, { recursive: true, force: true });
  });
  return link;
}

test('Forgetting the only host ends its retries', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const link = direct(t, [HOST]);
  const dialled = [];
  link._connect = (mode, host) => dialled.push(host.id);
  link._setStatus('connecting', '');
  link._scheduleReconnect(20);
  link.forget(HOST.id);
  assert.equal(link.status.state, 'idle');
  t.mock.timers.tick(80); // the old timer dialled `undefined` and threw here
  assert.deepEqual(dialled, []);
  assert.deepEqual(link.hosts, []);
  assert.equal(link.status.state, 'idle');
});

test('Forgetting the connected host tries the others, and a refused token keeps its message', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const other = { ...HOST, id: 'host-2', name: 'Other Mac' };
  const link = direct(t, [HOST, other]);
  const dialled = [];
  link._connect = (mode, host) => dialled.push(host.id);
  link.host = link.hosts[0];
  link._onError({ t: P.T.ERROR, code: P.E.BAD_TOKEN });
  assert.equal(link.status.message, 'Host Mac forgot this Mac. Pair again.');
  assert.deepEqual(link.hosts.map((h) => h.id), ['host-2']);
  assert.ok(link.timers.reconnect, 'the other host is tried');
  link._scheduleReconnect(0);
  t.mock.timers.tick(30);
  assert.deepEqual(dialled, ['host-2']);

  link.stopped = { why: 'local', message: '' };
  link.hosts.push(HOST);
  link.forget(HOST.id);
  assert.equal(link.status.state, 'stopped', 'Forget does not undo a Disconnect');
});

test('A welcome that arrives after another session started here is given back', (t) => {
  let free = true;
  const link = direct(t, [HOST], { canConnect: () => free });
  const welcomes = [];
  link.on('welcome', (ctx) => welcomes.push(ctx));
  const dial = () => {
    const sent = [];
    const ws = { readyState: 1, send: (raw) => sent.push(JSON.parse(raw)), close() { this.readyState = 3; }, terminate() { this.readyState = 3; } };
    Object.assign(link, { ws, mode: 'session', host: link.hosts[0] });
    return { ws, sent };
  };
  const welcome = JSON.stringify({ t: P.T.WELCOME, v: P.PROTOCOL_VERSION, macId: HOST.id, macName: HOST.name });

  const late = dial();
  free = false; // a phone's hello was accepted while we waited
  link._onMessage(welcome);
  assert.equal(welcomes.length, 0, 'no second session');
  assert.equal(link.ctx, null);
  assert.equal(link.authed, false);
  assert.equal(link.status.state, 'standby');
  assert.deepEqual(late.sent, [{ t: P.T.BYE }], 'the host is told, so it does not wait for us');
  assert.equal(late.ws.readyState, 3);

  free = true;
  link.poke(); // that session ended (mac/peer.js)
  assert.ok(link.timers.reconnect, 'and the host is dialled again');
  dial();
  link._onMessage(welcome);
  assert.equal(welcomes.length, 1);
  assert.equal(link.status.state, 'connected');
});

// ---- what the forgotten host said goes with it ----

const OTHER = { ...HOST, id: 'host-2', name: 'Other Mac' };

// Two saved hosts; `said` is what the first one answered before its socket closed.
function answered(t, said) {
  const link = direct(t, [HOST, OTHER]);
  const dialled = [];
  link._connect = (mode, host) => dialled.push(host && host.id);
  link.host = link.hosts[0];
  link.takeover = true; // Connect was pressed for this host
  link._onError({ t: P.T.ERROR, ...said });
  link._onClose();
  return { link, dialled };
}

for (const said of [
  { code: P.E.ASLEEP, message: 'Asleep' },
  { code: P.E.RELEASED, message: 'The Mac disconnected' },
  { code: P.E.REPLACED, message: 'Another device took over' },
  { code: P.E.BUSY, message: 'In use by Phone' },
]) {
  test(`Forgetting a host that said ${said.code} tries the others`, (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const { link, dialled } = answered(t, said);
    link.forget(HOST.id);
    assert.equal(link.asleep, false);
    assert.equal(link.stopped, null);
    assert.equal(link.view().status.busy, '', 'the other host is not the busy one');
    assert.equal(link.lastError, '');
    assert.equal(link.takeover, false, 'Take over was meant for the forgotten host');
    assert.notEqual(link.status.state, 'stopped', 'its status goes too');
    link._scheduleReconnect(0);
    t.mock.timers.tick(30);
    assert.deepEqual(dialled, ['host-2']);
  });
}

test('Forgetting another host leaves the sleeping one alone', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { link, dialled } = answered(t, { code: P.E.ASLEEP, message: 'Asleep' });
  link.forget(OTHER.id);
  assert.equal(link.asleep, true);
  assert.equal(link.status.message, 'Computer asleep');
  link._scheduleReconnect(0);
  t.mock.timers.tick(30);
  assert.deepEqual(dialled, [], 'it still wakes us itself');
});

test('Forgetting the current host after a Disconnect dials nobody', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { link, dialled } = answered(t, { code: P.E.ASLEEP, message: 'Asleep' });
  link.disconnect();
  link.forget(HOST.id);
  link._scheduleReconnect(0);
  t.mock.timers.tick(30);
  assert.deepEqual(dialled, []);
  assert.deepEqual(link.stopped, { why: 'local', message: '' });
  assert.equal(link.status.state, 'stopped');
});

test('Standing by drops Take over: the automatic dial after it evicts nobody', (t) => {
  let free = true;
  const link = direct(t, [HOST], { canConnect: () => free });
  const dial = () => {
    const sent = [];
    const ws = { readyState: 1, send: (raw) => sent.push(JSON.parse(raw)), close() { this.readyState = 3; }, terminate() { this.readyState = 3; } };
    Object.assign(link, { ws, mode: 'session', host: link.hosts[0] });
    link._hello();
    return sent;
  };
  link.connect(true);
  assert.equal(dial()[0].takeover, true, 'the pressed Connect takes over');
  free = false; // a phone's hello was accepted while we waited
  link._onMessage(JSON.stringify({ t: P.T.WELCOME, v: P.PROTOCOL_VERSION, macId: HOST.id, macName: HOST.name }));
  assert.equal(link.status.state, 'standby');
  free = true;
  link.poke();
  assert.ok(link.timers.reconnect);
  assert.ok(!('takeover' in dial()[0]), 'the next hello asks for a free host only');
});

// Connect pressed while this Mac cannot dial (canConnect), then the dial after it is free again.
function pressedWhileHeld(t, held) {
  const state = { held };
  const link = direct(t, [HOST], { canConnect: () => !state.held, inbound: () => state.held });
  const takeovers = [];
  link._connect = () => takeovers.push(link.takeover);
  link.connect(true);
  t.mock.timers.tick(30);
  assert.equal(link.status.state, 'standby');
  assert.deepEqual(takeovers, []);
  state.held = null;
  link.poke(); // that session ended (mac/peer.js)
  t.mock.timers.tick(350);
  return { link, takeovers };
}

test('Connect that finds this Mac in use drops Take over: the dial hours later evicts nobody', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { link, takeovers } = pressedWhileHeld(t, { deviceId: 'phone', released: false });
  assert.deepEqual(takeovers, [false]);
  link.connect(true); // pressed again: this one does take over
  t.mock.timers.tick(30);
  assert.deepEqual(takeovers, [false, true]);
});

test('Connect that let a slow phone go still takes over once its socket closed', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { takeovers } = pressedWhileHeld(t, { deviceId: 'phone', released: true });
  assert.deepEqual(takeovers, [true]);
});

test('Forgetting the sleeping host after a pairing attempt tries the others', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  for (const said of [{ code: P.E.ASLEEP }, { code: P.E.BUSY }, { code: P.E.RELEASED }]) {
    const { link, dialled } = answered(t, said);
    dialled.length = 0;
    link.startPairing({ address: '127.0.0.1', port: 9, name: 'Third Mac' });
    link.host = null; // the pairing dial has no stored host (_connect)
    link.cancelPair();
    link.forget(OTHER.id);
    assert.ok(link.asleep || link.busyBy || link.stopped, `${said.code}: the other host did not say it`);
    link.hosts.push(OTHER);
    link.forget(HOST.id);
    assert.equal(link.asleep, false);
    assert.equal(link.view().status.busy, '');
    assert.equal(link.stopped, null);
    link._scheduleReconnect(0);
    t.mock.timers.tick(30);
    assert.equal(dialled.at(-1), 'host-2', said.code);
  }
});

test('Forgetting the sleeping host after a pairing attempt keeps a Disconnect', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { link, dialled } = answered(t, { code: P.E.ASLEEP });
  link.disconnect();
  link.startPairing({ address: '127.0.0.1', port: 9, name: 'Third Mac' });
  link.host = null;
  link.cancelPair();
  dialled.length = 0;
  link.forget(HOST.id);
  link._scheduleReconnect(0);
  t.mock.timers.tick(30);
  assert.deepEqual(dialled, []);
  assert.deepEqual(link.stopped, { why: 'local', message: '' });
});
