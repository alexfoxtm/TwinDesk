// TwinDesk — GPL-3.0, see LICENSE.
// Direct: two Macs paired both ways that dial each other at the same moment settle on exactly one
// session, the smaller device id's dial (the rule of Multi-device, mac/mesh/links.js). Each used to
// give its own dial back, and both dialled again 300 ms later, for ever.
// Two in-process Macs on loopback, each with the real Server, Pairing, Link and Peer, wired as in
// mac/main.js. A lag on every message stands for the network between them.
// Run with: node --test mac/test/link-mutual-dial.test.js
'use strict';

const assert = require('node:assert/strict');
const { once } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { describe, test } = require('node:test');

// The files engine and the input lane are not this test's subject.
process.env.TWINDESK_NO_FX2 = '1';
process.env.TWINDESK_NO_IL = '1';

const P = require('../../shared/protocol.js');
const store = require('../store.js');
const { Server } = require('../server.js');
const { Pairing } = require('../pairing.js');
const { Link } = require('../link.js');
const { Peer } = require('../peer.js');
const { startClock } = require('../mesh/test/lib/run.js');
const { loadTestCert, waitFor } = require('../mesh/test/lib/mesh.js');

const LO = 'a'.repeat(32); // smaller id
const HI = 'b'.repeat(32); // larger id
const OTHER = 'c'.repeat(32);
const PHONE = 'd'.repeat(32);
const token = (guest, host) => P.sha256Hex(`${guest}>${host}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'twindesk-mutual-dial-'));
store.init(profile);
// Advance the path lags, reconnect timers and both observation windows together.
test.after(startClock());
test.after(() => fs.rmSync(profile, { recursive: true, force: true }));

async function mac(id, others, lag) {
  const tls = loadTestCert();
  const server = new Server(tls, { hold: true });
  server.https.listen(0, '127.0.0.1');
  await once(server.https, 'listening');
  store.write('paired.json', others.map((o) => ({ id: o, name: o[0], os: o === PHONE ? P.OS.ANDROID : P.OS.MAC, tokenHash: P.sha256Hex(token(o, id)) })));
  store.write('hosts.json', []);
  let pairing = null;
  const link = new Link({ macId: id, macName: id[0] }, {
    canConnect: () => !server.current && !(pairing && pairing.pending) && !server.phoneHolds(),
    inbound: () => server.current,
    endInbound: (ctx) => server.endDuplicate(ctx),
  });
  pairing = new Pairing(server, { macId: id, macName: id[0], fp: tls.fp }, { busy: () => !!link.ctx, yieldTo: () => link.stop() });
  const peer = new Peer(server, link);
  server.on('phoneFree', () => link.poke());
  if (lag) {
    const guest = link._onMessage.bind(link);
    link._onMessage = (text) => { const ws = link.ws; setTimeout(() => ws === link.ws && guest(text), lag); };
    const host = server._onMessage.bind(server);
    server._onMessage = (...args) => setTimeout(() => host(...args), lag);
  }
  const n = { id, server, link, pairing, peer, events: [], standbys: 0 };
  peer.on('client', (ctx) => n.events.push(`+${ctx.role}`));
  peer.on('closed', (ctx) => n.events.push(`-${ctx.role}`));
  let last = '';
  link.on('change', () => {
    if (link.status.state === 'standby' && last !== 'standby') n.standbys++;
    last = link.status.state;
  });
  return n;
}

const hostEntry = (n, me) => ({
  id: n.id, name: n.id[0], os: P.OS.MAC, address: '127.0.0.1', port: n.server.https.address().port,
  fp: loadTestCert().fp, token: token(me, n.id), lastSeen: Date.now(),
});

async function desk(t, { lag = 0, extra = [] } = {}) {
  const lo = await mac(LO, [HI, ...extra], lag);
  const hi = await mac(HI, [LO, ...extra], lag);
  lo.link.hosts = [hostEntry(hi, LO)];
  hi.link.hosts = [hostEntry(lo, HI)];
  const end = () => { for (const n of [lo, hi]) { n.link.disconnect(); n.server.close(); } }; // disconnect: the closing server's poke must not redial
  t.after(end);
  return { lo, hi, end };
}

// The sessions each Mac holds, whichever side opened them, as "guest side" and "host side".
const sessions = (n) => [n.link.ctx && 'guest', n.server.current && 'host'].filter(Boolean).join('+') || 'none';
const one = (lo, hi) => ['guest/host', 'host/guest'].includes(`${sessions(lo)}/${sessions(hi)}`);

// One session, and it is still that one after the 300 ms redial and another handshake.
async function settled(lo, hi, what) {
  await waitFor(() => one(lo, hi), `${what}: exactly one session (lo ${sessions(lo)}, hi ${sessions(hi)})`, 4000);
  await sleep(500);
  const at = `${sessions(lo)}/${sessions(hi)}`;
  const seen = [lo.events.length, hi.events.length];
  assert.ok(one(lo, hi), `${what}: ${at}`);
  await sleep(400);
  assert.equal(`${sessions(lo)}/${sessions(hi)}`, at, `${what}: it stays that one`);
  assert.deepEqual([lo.events.length, hi.events.length], seen, `${what}: no session came or went`);
}

// Overlap the observation windows, keeping the real delays and all eight runs
// per offset. At most 32 desks, below the 39 already used by the takeover case.
describe('mutual dial offsets', { concurrency: 4 }, () => {
  for (const lag of [0, 5, 20, 60]) {
    for (const offset of [0, 1, lag, -lag, 2 * lag + 3, -2 * lag - 3]) {
      test(`dials ${offset} ms apart over a ${lag} ms path end with one session`, async (t) => {
        await Promise.all(Array.from({ length: 8 }, async (_, i) => {
          const { lo, hi, end } = await desk(t, { lag });
          lo.link._scheduleReconnect(Math.max(0, -offset));
          hi.link._scheduleReconnect(Math.max(0, offset));
          await settled(lo, hi, `run ${i}`);
          assert.ok(lo.standbys <= 1 && hi.standbys <= 1, 'nobody goes round again');
          for (const n of [lo, hi]) {
            const last = n.events[n.events.length - 1];
            assert.equal(last, n.link.ctx ? '+host' : '+guest', 'features last heard of the session that is up');
          }
          end();
        }));
      });
    }
  }
});

test('the smaller id keeps its dial, and ends the other one without an error', async (t) => {
  const { lo, hi } = await desk(t, { lag: 20 });
  const errors = [];
  hi.link._onError = (m) => errors.push(m.code);
  lo.link._scheduleReconnect(0);
  hi.link._scheduleReconnect(0);
  await settled(lo, hi, 'together');
  assert.equal(sessions(lo), 'guest');
  assert.equal(sessions(hi), 'host');
  assert.deepEqual(errors, [], 'an error could make the larger id stop dialling for good');
  assert.equal(hi.link.stopped, null);
  assert.deepEqual(lo.events, ['+guest', '-guest', '+host'], 'one after the other, never both');

  lo.link.disconnect(); // that session over: the larger id may dial again
  await waitFor(() => hi.link.ctx && lo.server.current, 'the larger id to dial', 4000);
});

test('a Take over that meets a dial from the other side still ends with one session', async (t) => {
  const runs = [];
  for (const takeovers of [[true, false], [false, true], [true, true]]) {
    for (const offset of [0, 10, 25, 45, 50, 55, 60, 65, 70, -25, -45, -55, -65]) runs.push([...takeovers, offset]);
  }
  await Promise.all(runs.map(async ([lt, ht, offset]) => {
    const { lo, hi, end } = await desk(t, { lag: 20 });
    lo.link.connect(lt); // pressed; the dials themselves are timed below
    hi.link.connect(ht);
    lo.link._scheduleReconnect(Math.max(0, -offset));
    hi.link._scheduleReconnect(Math.max(0, offset));
    await settled(lo, hi, `takeover ${lt}/${ht}, ${offset} ms`);
    end();
  }));
});

test('a session with another device is never dropped for our dial, whichever id is smaller', async (t) => {
  for (const other of [OTHER, PHONE]) {
    const { lo, hi, end } = await desk(t, { extra: [other], lag: 0 });
    const real = lo.link._onWelcome.bind(lo.link);
    lo.link._onWelcome = (msg) => { // the other device's hello was accepted while we waited
      lo.link._onWelcome = real;
      const ws = { OPEN: 1, readyState: 1, sent: [], send(raw) { this.sent.push(JSON.parse(raw)); }, close() {}, terminate() {} };
      const ctx = { ws, authed: false, address: '127.0.0.1', transport: 'ip', connectedAt: Date.now(), lastRx: Date.now(), alt: null };
      Object.assign(ws, { ctx, lastRx: Date.now(), transport: 'ip' });
      lo.server.sockets.add(ctx);
      lo.pairing._onMessage(ctx, { t: P.T.HELLO, v: P.PROTOCOL_VERSION, id: other, token: token(other, LO), os: other === PHONE ? P.OS.ANDROID : P.OS.MAC });
      assert.equal(lo.server.current, ctx);
      real(msg);
    };
    lo.link._scheduleReconnect(0);
    await waitFor(() => lo.link.status.state === 'standby', 'standby', 4000);
    assert.equal(lo.link.ctx, null);
    assert.equal(lo.server.current.deviceId, other, 'its session goes on');
    await waitFor(() => !hi.server.current, 'our dial to be given back');
    end();
  }
});

// The host let its own dial go for our Take over: that socket is closing, but still `current` here
// when the welcome comes. Giving ours back then would leave the two with no session.
test('the larger id keeps its dial when the other session is already closing', async (t) => {
  const { hi } = await desk(t);
  for (const [deviceId, readyState, kept] of [[LO, 1, false], [LO, 2, true], [OTHER, 2, false]]) {
    const ended = [];
    const sent = [];
    const ctx = { deviceId, ws: { readyState } };
    hi.link.canConnect = () => ended.length > 0;
    hi.link.inbound = () => ctx;
    hi.link.endInbound = (c) => ended.push(c);
    hi.link.stop();
    const ws = { readyState: 1, send: (raw) => sent.push(JSON.parse(raw).t), close() {}, terminate() {} };
    Object.assign(hi.link, { ws, mode: 'session', host: hi.link.hosts[0] });
    hi.link._onMessage(JSON.stringify({ t: P.T.WELCOME, v: P.PROTOCOL_VERSION, macId: LO }));
    assert.equal(!!hi.link.ctx, kept, `${deviceId[0]} socket state ${readyState}`);
    assert.deepEqual(ended, kept ? [ctx] : []);
    assert.equal(sent.includes(P.T.BYE), !kept);
  }
});

// The wiring this test repeats is the app's own.
test('main.js gives the link its inbound session', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
  const opts = src.slice(src.indexOf('link = new Link(id, {'), src.indexOf("link.on('change', pushState)"));
  assert.match(opts, /inbound: \(\) => server\.current,/);
  assert.match(opts, /endInbound: \(ctx\) => server\.endDuplicate\(ctx\),/);
});
