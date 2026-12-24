// TwinDesk — Copyright (C) 2026 inukaasith, Erdoğan Yeşil. GPL-3.0, see LICENSE.
// Two computers that hold each other as hosts (each dials the other): exactly one link, the
// smaller device id dials, the larger one waits INBOUND_WAIT_MS before dialling itself.
'use strict';

const assert = require('assert');
const { EventEmitter } = require('events');
const Module = require('module');
const P = require('../../../shared/protocol.js');
const overlappingDials = require('../../../shared/test/lib/mesh-overlapping-dials.js');
const { runTests } = require('./lib/run.js');
const { Peer } = require('../peer.js');
const { node, close, waitFor, pair, linked, socketCount } = require('./lib/mesh.js');

const LO = 'aaaaaaaa-0000-4000-8000-000000000001'; // smaller id
const HI = 'bbbbbbbb-0000-4000-8000-000000000002'; // larger id

async function mutual(opts = {}) {
  const lo = await node('lo', { deviceId: LO, ...opts });
  const hi = await node('hi', { deviceId: HI, ...opts });
  await pair(lo, hi);
  await pair(hi, lo);
  return { lo, hi };
}

const tests = [];
const test = (name, fn) => tests.push([name, fn]);

test('two computers holding each other end with exactly one link', async () => {
  const { lo, hi } = await mutual();
  try {
    await waitFor(() => linked(lo, hi), 'the mutual pair to link');
    await new Promise((r) => setTimeout(r, 6000));
    assert.strictEqual(socketCount(lo, hi), 1, 'exactly one socket between them');
    assert.ok(linked(lo, hi), 'and it is up');
  } finally {
    close(lo, hi);
  }
});

test('session traffic and liveness use the same surviving link after a simultaneous dial', async () => {
  const { lo, hi } = await mutual({ inboundWaitMs: P.INBOUND_WAIT_MS });
  try {
    await waitFor(() => linked(lo, hi) && socketCount(lo, hi) === 1, 'one link up');
    const sa = lo.hub.sessions.get(HI);
    const sb = hi.hub.sessions.get(LO);
    assert.ok(sa && sb && sa.connected && sb.connected);
    assert.ok(lo.links.get(HI).authed !== hi.links.get(LO).authed, 'only one side keeps the guest socket');
    lo.hub.setBusy(HI, true);
    hi.hub.setBusy(LO, true);
    const rxA = sa.lastRx;
    const rxB = sb.lastRx;
    await new Promise((r) => setTimeout(r, 1200));
    assert.ok(sa.lastRx > rxA, 'the selected session lastRx advances on lo');
    assert.ok(sb.lastRx > rxB, 'the selected session lastRx advances on hi');
    assert.strictEqual(socketCount(lo, hi), 1, 'still one socket while keep-alive runs');
  } finally {
    close(lo, hi);
  }
});

test('when the one link drops, the smaller id dials and the larger one does not add a second socket', async () => {
  const { lo, hi } = await mutual();
  try {
    await waitFor(() => linked(lo, hi) && socketCount(lo, hi) === 1, 'one link');
    const holder = hi.links.get(LO).authed ? hi : lo;
    holder.links.get(holder === hi ? LO : HI).ws.terminate();
    await waitFor(() => !linked(lo, hi), 'the link to go down');
    await waitFor(() => linked(lo, hi), 'the link to come back', 9000);
    await new Promise((r) => setTimeout(r, 5000));
    assert.strictEqual(socketCount(lo, hi), 1, 'one socket after the reconnect, too');
    assert.ok(lo.links.get(HI).authed, 'the smaller id dialled (its link is the one up)');
    assert.strictEqual(hi.links.get(LO).authed, false, 'the larger id did not dial a second socket');
  } finally {
    close(lo, hi);
  }
});

test('an inbound welcome retires the overlapping dial in either direction', async () => {
  const { lo, hi } = await mutual();
  try {
    await overlappingDials(lo, hi, { linked, socketCount, waitFor });
  } finally {
    close(lo, hi);
  }
});

test('Disconnect on the side that was dialled holds until Connect', async () => {
  const { lo, hi } = await mutual({ inboundWaitMs: 500 });
  try {
    await waitFor(() => linked(lo, hi) && socketCount(lo, hi) === 1, 'one link');
    const [host, guest] = hi.links.get(LO).authed ? [lo, hi] : [hi, lo];
    new Peer(host.hub.route(() => guest.id), host.server).disconnect();
    await waitFor(() => !linked(lo, hi), 'the link to go down');
    for (let i = 0; i < 30; i++) { // past the 300 ms poke and the inbound wait
      await new Promise((r) => setTimeout(r, 100));
      assert.ok(!linked(lo, hi) && socketCount(lo, hi) === 0, 'it does not come back by itself');
    }
    host.links.get(guest.id).connect(true);
    await waitFor(() => linked(lo, hi), 'Connect to bring it back');
  } finally {
    close(lo, hi);
  }
});

// The control window's actions (ipc.js) on node `on`, which discovery sees `peer` from. An invite
// reaches the peer as in main.js: it wakes a link paused on our sleep, nothing else.
function actionsOf(on, peer, invites) {
  const ipcMain = new EventEmitter();
  ipcMain.handle = () => {};
  const load = Module._load;
  Module._load = function (id, ...args) { return id === 'electron' ? { ipcMain } : load.call(this, id, ...args); };
  try {
    return require('../ipc.js').setupIpc({
      state: { connect: {}, addresses: [] }, settings: {}, pushState() {},
      server: Object.assign(new EventEmitter(), { server: on.server }),
      hub: on.hub, link: on.links, pairing: on.pairing,
      discovery: {
        get: () => ({ id: peer.id, name: peer.name, os: P.OS.MAC, address: '127.0.0.1', port: peer.port }),
        invite: (address) => { invites.push(address); peer.links.wake(on.id); },
      },
    });
  } finally {
    Module._load = load;
  }
}

const disconnect = (on, peer) => new Peer(on.hub.route(() => peer.id), on.server).disconnect();

test('Connect in the paired list brings a two-way pair back after Disconnect', async () => {
  for (const presses of ['the side that was dialled', 'the other side']) {
    const { lo, hi } = await mutual({ inboundWaitMs: 500 });
    try {
      await waitFor(() => linked(lo, hi) && socketCount(lo, hi) === 1, 'one link');
      const [host, guest] = hi.links.get(LO).authed ? [lo, hi] : [hi, lo];
      disconnect(host, guest);
      await waitFor(() => !linked(lo, hi) && host.server.clients.size === 0, 'the link to go down');
      const [on, peer] = presses === 'the other side' ? [guest, host] : [host, guest];
      const invites = [];
      actionsOf(on, peer, invites).pairWith(peer.id);
      assert.deepStrictEqual(invites, ['127.0.0.1'], 'the invite still goes out');
      await waitFor(() => linked(lo, hi), `Connect on ${presses} to bring it back`, 5000);
      await new Promise((r) => setTimeout(r, 1000));
      assert.ok(linked(lo, hi) && socketCount(lo, hi) === 1, 'with one socket');
    } finally {
      close(lo, hi);
    }
  }
});

test('Connect to a one-way guest only invites it: its own Disconnect holds', async () => {
  const host = await node('lo', { deviceId: LO });
  const guest = await node('hi', { deviceId: HI });
  try {
    await pair(guest, host);
    await waitFor(() => linked(host, guest), 'the link');
    disconnect(guest, host);
    await waitFor(() => !linked(host, guest) && host.server.clients.size === 0, 'the link to go down');
    const invites = [];
    actionsOf(host, guest, invites).pairWith(guest.id);
    assert.deepStrictEqual(invites, ['127.0.0.1']);
    await new Promise((r) => setTimeout(r, 2000));
    assert.ok(!linked(host, guest) && socketCount(host, guest) === 0, 'nobody dials');
    assert.strictEqual(host.links.get(guest.id), null, 'and no host entry appears');
    assert.strictEqual(guest.links.get(host.id).status.state, 'stopped');
  } finally {
    close(host, guest);
  }
});

test('Connect to a two-way pair that forgot this Mac is refused', async () => {
  const { lo, hi } = await mutual({ inboundWaitMs: 500 });
  try {
    await waitFor(() => linked(lo, hi) && socketCount(lo, hi) === 1, 'one link');
    const [host, guest] = hi.links.get(LO).authed ? [lo, hi] : [hi, lo];
    disconnect(host, guest);
    await waitFor(() => !linked(lo, hi) && host.server.clients.size === 0, 'the link to go down');
    guest.pairing.forget(host.id); // our token there no longer matches
    actionsOf(host, guest, []).pairWith(guest.id);
    await waitFor(() => !host.links.get(guest.id), 'the refused host entry to go');
    assert.ok(!linked(lo, hi) && socketCount(lo, hi) === 0, 'no session without the token');
  } finally {
    close(lo, hi);
  }
});

runTests(tests);
