// TwinDesk — Copyright (C) 2026 inukaasith, Erdoğan Yeşil. GPL-3.0, see LICENSE.
// Two computers that hold each other as hosts (each dials the other): exactly one link, the
// smaller device id dials, the larger one waits INBOUND_WAIT_MS before dialling itself.
'use strict';

const assert = require('assert');
const { EventEmitter, once } = require('events');
const { makeCa } = require('../../../shared/web/x509.js');
const fs = require('fs');
const https = require('https');
const Module = require('module');
const os = require('os');
const path = require('path');
const { WebSocketServer } = require('ws');
const P = require('../../../shared/protocol.js');
const overlappingDials = require('../../../shared/test/lib/mesh-overlapping-dials.js');
const { Peer } = require('../peer.js');
const { node, close, waitFor, pair, linked, socketCount, loadTestCert, closeDirect, hello } = require('./lib/mesh.js');
const directStore = require('../../store.js');
const { Server: DirectServer } = require('../../server.js');
const { Pairing: DirectPairing } = require('../../pairing.js');
const { Link: DirectLink } = require('../../link.js');
const { Peer: DirectPeer } = require('../../peer.js');

const LO = 'aaaaaaaa-0000-4000-8000-000000000001'; // smaller id
const HI = 'bbbbbbbb-0000-4000-8000-000000000002'; // larger id

// Both ends must have retired the losing socket before a Disconnect can target the survivor.
const settled = (lo, hi) => linked(lo, hi) && socketCount(lo, hi) === 1
  && [[lo, HI], [hi, LO]].every(([n, id]) => {
    const s = n.hub.sessions.get(id);
    return !!s && s.linkUp !== s.hostUp;
  });

async function mutual(opts = {}) {
  const lo = await node('lo', { deviceId: LO, ...opts });
  const hi = await node('hi', { deviceId: HI, ...opts });
  await pair(lo, hi);
  await pair(hi, lo);
  return { lo, hi };
}

const { describe, test: run, after } = require('node:test');
const { startClock } = require('./lib/run.js');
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
    await waitFor(() => settled(lo, hi), 'one link');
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
    await waitFor(() => settled(lo, hi), 'one link');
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
// reaches a Multi-device peer as in main.js: it wakes a link paused on our sleep, nothing else.
function actionsOf(on, peer, invites, answer = () => peer.links.wake(on.id), at = {}) {
  const ipcMain = new EventEmitter();
  ipcMain.handle = () => {};
  ipcMain.setMaxListeners(0); // ipc.js keeps the first one: every call of this adds its listeners there
  const load = Module._load;
  Module._load = function (id, ...args) { return id === 'electron' ? { ipcMain } : load.call(this, id, ...args); };
  try {
    return require('../ipc.js').setupIpc({
      state: { connect: {}, addresses: [] }, settings: {}, pushState() {},
      server: Object.assign(new EventEmitter(), { server: on.server }),
      hub: on.hub, link: on.links, pairing: on.pairing,
      discovery: {
        get: () => ({ id: peer.id, name: peer.name, os: P.OS.MAC, address: '127.0.0.1', port: peer.port, ...at }),
        invite: (address) => { invites.push(address); answer(); },
      },
    });
  } finally {
    Module._load = load;
  }
}

const disconnect = (on, peer) => new Peer(on.hub.route(() => peer.id), on.server).disconnect();

// Both links stay stopped after the Disconnect, so only our own dial, once the invite brought nothing,
// links them. The inbound wait is short here: in the app, Connect on the larger id takes that wait
// (INBOUND_WAIT_MS, 5 s) longer. It is not skipped: nothing tells us that the other link is stopped, and
// a smaller id that is about to dial would meet our dial.
test('Connect in the paired list brings a two-way pair back after Disconnect', async () => {
  for (const presses of ['the side that was dialled', 'the other side']) {
    const { lo, hi } = await mutual({ inboundWaitMs: 500 });
    try {
      await waitFor(() => settled(lo, hi), 'one link');
      const [host, guest] = hi.links.get(LO).authed ? [lo, hi] : [hi, lo];
      disconnect(host, guest);
      // Either end can observe the close first. Both must be down before pressing
      // Connect, or the guest can still report an active session and ignore it.
      await waitFor(() => !linked(lo, hi) && host.server.clients.size === 0 && socketCount(lo, hi) === 0, 'the link to go down');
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
    await waitFor(() => settled(lo, hi), 'one link');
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

// A two-way pair with Disconnect pressed on `host`, the side that was dialled.
async function disconnected() {
  const { lo, hi } = await mutual({ inboundWaitMs: 500 });
  await waitFor(() => settled(lo, hi), 'one link');
  const [host, guest] = hi.links.get(LO).authed ? [lo, hi] : [hi, lo];
  disconnect(host, guest);
  await waitFor(() => !linked(lo, hi) && host.server.clients.size === 0, 'the link to go down');
  return { host, guest };
}

test('Connect dials the address discovery just gave, not the stored one', async () => {
  const { host, guest } = await disconnected();
  try {
    const own = host.links.get(guest.id);
    own.pairing.address = '127.0.0.2'; // its address before the router gave it another
    own.pairing.port = 9;
    actionsOf(host, guest, []).pairWith(guest.id);
    await waitFor(() => linked(host, guest), 'the new address to be dialled', 6000);
    const [stored] = host.storage.read('hosts.json', []);
    assert.strictEqual(stored.address, '127.0.0.1', 'and it is saved');
    assert.strictEqual(stored.port, guest.port);
  } finally {
    close(host, guest);
  }
});

// Anyone on the network can send a beacon with the host's id, and its old address may be another device's now.
test('A discovered address where something else answers is not believed', async () => {
  const { host, guest } = await disconnected();
  const { keyPem: key, certPem: cert } = makeCa({ cn: 'Other', days: 2, constrain: false });
  const other = https.createServer({ key, cert }).listen(0, '127.0.0.1');
  const wss = new WebSocketServer({ server: other });
  try {
    await once(other, 'listening');
    const own = host.links.get(guest.id);
    const states = [];
    own.onState(() => states.push(own.status.state));
    const at = { address: 'localhost', port: other.address().port };
    actionsOf(host, guest, [], undefined, at).pairWith(guest.id);
    await waitFor(() => own.badAt.size || states.includes('identity_changed'), 'the wrong certificate', 6000);
    assert.ok(!states.includes('identity_changed'), 'the pairing is not blamed');
    const [stored] = host.storage.read('hosts.json', []);
    assert.deepStrictEqual([stored.address, stored.port], ['127.0.0.1', guest.port], 'the known address stays saved');
    await waitFor(() => linked(host, guest), 'the known address to be dialled', 6000);
  } finally {
    close(host, guest);
    for (const c of wss.clients) c.terminate();
    other.close();
  }
});

test('The dial after an invite is dropped when something else happened meanwhile', async () => {
  const after = {
    'Disconnect again': ({ host, guest }) => host.links.get(guest.id).disconnect(),
    Forget: ({ host, guest }) => host.hub.forgetPeer(guest.id),
    Quit: ({ host }) => host.links.close(),
    'a session that came and was ended there': async ({ host, guest }) => {
      guest.links.get(host.id).connect(true);
      await waitFor(() => linked(host, guest), 'the invited side to dial');
      disconnect(guest, host);
    },
  };
  await Promise.all(Object.entries(after).map(async ([what, act]) => {
    const pairOf = await disconnected();
    const { host, guest } = pairOf;
    try {
      const own = host.links.get(guest.id);
      let dials = 0;
      const connect = own.connect;
      own.connect = function (...args) { dials++; return connect.apply(this, args); };
      actionsOf(host, guest, []).pairWith(guest.id);
      await act(pairOf);
      await new Promise((r) => setTimeout(r, 2500));
      assert.strictEqual(dials, 0, `${what}: no dial`);
      assert.ok(!linked(host, guest) && socketCount(host, guest) === 0, `${what}: no session`);
    } finally {
      close(host, guest);
    }
  }));
});

test('A hello that is never answered does not hold our dial off for ever', async () => {
  const { host, guest } = await disconnected();
  const stuck = { authed: false, pendingId: guest.id, address: '127.0.0.9', ws: { readyState: 1, OPEN: 1, close() {}, terminate() {}, send() {} } };
  try {
    host.server.sockets.add(stuck);
    const own = host.links.get(guest.id);
    actionsOf(host, guest, []).pairWith(guest.id);
    await new Promise((r) => setTimeout(r, 2500));
    assert.ok(own.stopped, 'no dial while that hello waits');
    await waitFor(() => !own.stopped, 'our own dial', 4000);
  } finally {
    host.server.sockets.delete(stuck);
    close(host, guest);
  }
});

test('Connect pressed twice dials once', async () => {
  for (const again of ['pairWith', 'connectAgain']) {
    const { host, guest } = await disconnected();
    try {
      const own = host.links.get(guest.id);
      let dials = 0;
      const connect = own.connect;
      own.connect = function (...args) { dials++; return connect.apply(this, args); };
      const actions = actionsOf(host, guest, []);
      actions.pairWith(guest.id);
      await new Promise((r) => setTimeout(r, 300));
      host.hub.select(guest.id);
      actions[again](guest.id);
      await waitFor(() => linked(host, guest), 'the link', 6000);
      await new Promise((r) => setTimeout(r, 1800));
      assert.strictEqual(dials, 1, again);
      assert.ok(linked(host, guest) && socketCount(host, guest) === 1);
    } finally {
      close(host, guest);
    }
  }
});

test('Take over ends with the inbound link that answered it', async () => {
  const { lo, hi } = await mutual({ inboundWaitMs: 500 });
  try {
    await waitFor(() => settled(lo, hi), 'one link');
    const [host, guest] = hi.links.get(LO).authed ? [lo, hi] : [hi, lo];
    disconnect(host, guest);
    await waitFor(() => !linked(lo, hi) && host.server.clients.size === 0, 'the link to go down');
    const own = hi.links.get(LO);
    const hellos = [];
    const raw = own._raw;
    own._raw = function (m) { if (m.t === P.T.HELLO) hellos.push(m); return raw.call(this, m); };
    own.connect(true); // it waits for the inbound link, which comes
    assert.strictEqual(own.takeover, true);
    lo.links.get(HI).connect(true);
    await waitFor(() => linked(lo, hi), 'the inbound link');
    assert.strictEqual(hellos.length, 0, 'before our own dial got a welcome');
    lo.links.get(HI).disconnect(); // that link ends later: ours dials by itself
    await waitFor(() => hellos.length === 1, 'the automatic dial');
    assert.ok(!('takeover' in hellos[0]), 'it must not end a session of someone else there');
  } finally {
    close(lo, hi);
  }
});

const PHONE = 'dddddddd-0000-4000-8000-000000000003';

// A Mac in Direct mode, wired as mac/main.js does it, paired both ways with node `m`.
async function directMac(id, m) {
  const tls = loadTestCert();
  const server = new DirectServer(tls, { hold: true });
  server.https.listen(0, '127.0.0.1');
  await once(server.https, 'listening');
  const port = server.https.address().port;
  directStore.write('paired.json', [
    { id: m.id, name: m.name, os: P.OS.MAC, tokenHash: P.sha256Hex('mesh-token') },
    { id: PHONE, name: 'Phone', os: P.OS.ANDROID, tokenHash: P.sha256Hex('phone-token') },
  ]);
  directStore.write('hosts.json', [{ id: m.id, name: m.name, os: P.OS.MAC, address: '127.0.0.1', port: m.port, fp: tls.fp, token: 'direct-token', lastSeen: Date.now() }]);
  let pairing = null;
  const link = new DirectLink({ macId: id, macName: 'direct' }, {
    canConnect: () => !server.current && !(pairing && pairing.pending) && !server.phoneHolds(),
    inbound: () => server.current,
    endInbound: (ctx) => server.endDuplicate(ctx),
  });
  pairing = new DirectPairing(server, { macId: id, macName: 'direct', fp: tls.fp }, { busy: () => !!link.ctx, yieldTo: () => link.stop() });
  const peer = new DirectPeer(server, link);
  server.on('phoneFree', () => link.poke());
  m.pairing.paired.push({ id, name: 'direct', os: P.OS.MAC, tokenHash: P.sha256Hex('direct-token') });
  m.links.addGrant({ macId: id, macName: 'direct', os: P.OS.MAC, address: '127.0.0.1', port, fp: tls.fp, token: 'mesh-token' });
  m.links.start();
  m.links.get(id).disconnect(); // Disconnect stopped both
  link.stopped = { why: P.E.RELEASED, message: '' }; // the host let us go (a local Disconnect is never undone by an invite)
  const events = [];
  for (const name of ['client', 'closed']) peer.on(name, (ctx) => ctx.deviceId === m.id && events.push(name));
  return {
    id, name: 'direct', server, link, port, events,
    invited() { // mac/main.js, the 'invite' handler
      if (server.current || !link.canConnect() || link.ws || (link.stopped && link.stopped.why === 'local') || (link.takeover && link._pressed())) return;
      link.connect(false, m.id);
    },
    close() {
      link.disconnect();
      closeDirect(server);
    },
  };
}

// This longer matrix owns the Direct store and runs serially alongside the Mesh-only cases.
tests.unshift(['Connect to a Mac in Direct mode, which dials on the invite, makes one session and drops none', async () => {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'twindesk-tiebreak-direct-'));
  directStore.init(profile);
  try {
    for (const [mid, did] of [[LO, HI], [HI, LO]]) for (const how of [0, 3, 40, 'phone', 'local-disconnect', 'slow welcome']) {
      const m = await node('mesh', { deviceId: mid });
      const d = await directMac(did, m);
      let phone = null;
      try {
        // When a phone holds that Mac or the owner locally disconnected it, an unauthenticated invite leaves it
        // alone and our authenticated follow-up dial takes over.
        if (how === 'phone') phone = (await hello(d.port, { id: PHONE, name: 'Phone', os: P.OS.ANDROID, token: 'phone-token' })).client;
        if (how === 'local-disconnect') d.link.disconnect();
        if (how === 'slow welcome') { // our files engine is still starting when its hello comes (server.js)
          d.link.fx2Hello = () => true;
          m.server.fx2Wait = (ms) => new Promise((r) => setTimeout(r, ms));
        }
        m.events.length = 0;
        const inviteDelay = typeof how === 'number' ? how : how === 'slow welcome' ? 800 : 0;
        actionsOf(m, d, [], () => setTimeout(d.invited, inviteDelay)).pairWith(did);
        if (how === 'phone' || how === 'local-disconnect') {
          await waitFor(() => d.server.current && d.server.current.deviceId === mid && m.links.get(did).authed, 'the follow-up dial to take over', 9000);
          await new Promise((r) => setTimeout(r, 500));
        } else {
          await new Promise((r) => setTimeout(r, how === 'slow welcome' ? 4000 : 2600));
        }
        const at = `${mid === LO ? 'smaller' : 'larger'} id, ${how}`;
        assert.deepStrictEqual(d.events, ['client'], `one session there, none dropped (${at})`);
        assert.deepStrictEqual(m.events.filter(([, id]) => id === did), [], `none dropped here (${at})`);
        if (how === 'phone' || how === 'local-disconnect') {
          assert.ok(d.server.current && d.server.current.deviceId === mid && !d.link.ctx && m.links.get(did).authed && !m.server.clients.has(did), `our authenticated follow-up dial took over (${at})`);
        } else {
          assert.ok(d.link.ctx && !d.server.current && m.server.clients.has(did) && !m.links.get(did).authed, `it dialled us (${at})`);
        }
      } finally {
        if (phone) phone.close();
        d.close();
        close(m);
      }
    }
  } finally {
    fs.rmSync(profile, { recursive: true, force: true });
  }
}]);

// Each case has its own loopback servers and fixture state. Share one clock
// so overlapping waits still run every application timer and assertion.
after(startClock());
describe('link arbitration', { concurrency: 4 }, () => {
  for (const [name, fn] of tests) run(name, fn);
});
