// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A carrier borrows 100.64.0.0/10 with a short prefix. mine() must not treat that as Tailscale
// membership: odd reconnects would dial the peer's tail address, and the handshake waits out
// handshakeTimeout (5 s) on a network that cannot route it.
// macOS reports the Tailscale IPv6 address with cidr prefix 48. mine() must still return it.
// A check that accepts only /128 for every IPv6 address drops that address.
// This run stubs that interface, dials through a poor link (tools/netem poor: 150 ms RTT,
// 3% extra-RTT stall, ±30 ms jitter, 5 Mbps, seed 20261125), and records reconnect time,
// one-way frame latency, and throughput. A tail address is a black hole for the handshake.
// Run with: node --test shared/test/tailnet-5g.js
'use strict';

const os = require('os');

if (process.env.TW_5G_MINE) {
  const v4 = (address, cidr, netmask) => ({
    address, family: 'IPv4', internal: false,
    ...(cidr ? { cidr, netmask } : {}),
    ...(netmask && !cidr ? { netmask } : {}),
  });
  const v6 = (address, cidr) => ({ address, family: 'IPv6', internal: false, cidr });
  const mode = process.env.TW_5G_MINE;
  os.networkInterfaces = () => (mode === 'host'
    ? {
      rmnet0: [v4('100.115.93.32', '100.115.93.32/24', '255.255.255.0')],
      utun4: [v4('100.80.0.2', '100.80.0.2/32', '255.255.255.255')],
      utun6: [v6('fd7a:115c:a1e0::2', 'fd7a:115c:a1e0::2/128')],
    }
    : mode === 'v6'
    ? {
      rmnet0: [v4('100.115.93.32', '100.115.93.32/24', '255.255.255.0')],
      utun11: [v6('fd7a:115c:a1e0::2', 'fd7a:115c:a1e0::2/48')],
    }
    : {
      rmnet0: [v4('100.115.93.32', '', '255.255.255.0')],
      utun4: [v4('100.80.0.2', '', '255.255.255.255')],
      bare: [v4('100.90.0.3')],
    });
  const assert = require('assert');
  const mine = require('../tailnet.js').mine();
  if (mode === 'host') assert.deepStrictEqual(mine, ['100.80.0.2', 'fd7a:115c:a1e0::2']);
  else if (mode === 'v6') assert.deepStrictEqual(mine, ['fd7a:115c:a1e0::2']);
  else assert.deepStrictEqual(mine, ['100.80.0.2', '100.90.0.3']);
  process.exit(0);
}

// Optional recovery benchmark: the host advertises both families at welcome. Only
// the IPv6 tunnel is up after the cut. Map it to the same impaired loopback WSS.
const v6Only = process.env.TW_5G_IPV6 === '1';
const peerV6 = 'fd7a:115c:a1e0::9';
os.networkInterfaces = () => ({
  ...(v6Only ? { utun11: [{ address: 'fd7a:115c:a1e0::2', cidr: 'fd7a:115c:a1e0::2/48' }] } : {}),
  rmnet0: [{ address: '100.115.93.32', netmask: '255.255.255.0', family: 'IPv4', internal: false, cidr: '100.115.93.32/24' }],
});

const assert = require('assert');
const fs = require('fs');
const https = require('https');
const net = require('net');
const path = require('path');
const { spawnSync } = require('child_process');
const { test } = require('node:test');
const Module = require('module');

// The Mac app keeps ws in mac/node_modules. The hosted gate installs it at the repo root instead.
const realWs = require(fs.existsSync(path.join(__dirname, '../../mac/node_modules/ws/package.json'))
  ? path.join(__dirname, '../../mac/node_modules/ws')
  : 'ws');
const { loadTestCert } = require('../../mac/mesh/test/lib/mesh.js');
const store = require('../../mac/store.js');

const dials = [];
function Blackhole(opts) {
  this.readyState = 0;
  this.handlers = {};
  this.done = false;
  this.timer = setTimeout(() => this.fail(), opts && opts.handshakeTimeout ? opts.handshakeTimeout : 5000);
}
Blackhole.prototype.on = function (ev, fn) { (this.handlers[ev] || (this.handlers[ev] = [])).push(fn); return this; };
Blackhole.prototype.emit = function (ev, a) { for (const fn of this.handlers[ev] || []) fn(a); };
Blackhole.prototype.fail = function () {
  if (this.done) return;
  this.done = true;
  clearTimeout(this.timer);
  this.readyState = 3;
  const err = new Error('opening handshake has timed out');
  err.code = 'ETIMEDOUT';
  this.emit('error', err);
  this.emit('close', 1006);
};
Blackhole.prototype.terminate = function () { this.fail(); };
Blackhole.prototype.close = function () { this.fail(); };
Blackhole.prototype.send = function () {};
function MockWebSocket(url, opts) {
  const host = new URL(url).hostname;
  dials.push(host);
  if (host === '100.80.0.9') return new Blackhole(opts);
  if (host === '[' + peerV6 + ']') url = url.replace(host, '127.0.0.1');
  return new realWs(url, opts);
}
MockWebSocket.OPEN = realWs.OPEN;
MockWebSocket.CONNECTING = realWs.CONNECTING;
MockWebSocket.CLOSING = realWs.CLOSING;
MockWebSocket.CLOSED = realWs.CLOSED;
const origRequire = Module.prototype.require;
Module.prototype.require = function (id) {
  if (id === 'ws') return MockWebSocket;
  return origRequire.apply(this, arguments);
};
const { Link } = require('../../mac/link.js');
const Tailnet = require('../tailnet.js');
Module.prototype.require = origRequire;

const cfg = { rtt: 150, loss: 0.03, mbps: 5, jitter: 30, seed: 20261125, burst: 64 * 1024 };

function mulberry(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6D2B79F5) >>> 0;
    let word = Math.imul(state ^ (state >>> 15), state | 1);
    word ^= word + Math.imul(word ^ (word >>> 7), word | 61);
    return ((word ^ (word >>> 14)) >>> 0) / 2 ** 32;
  };
}

function pacer() {
  let tokens = cfg.burst;
  let at = Date.now();
  const bytesPerMs = cfg.mbps * 125;
  return (dst, buf, cb) => {
    const now = Date.now();
    tokens = Math.min(cfg.burst, tokens + (now - at) * bytesPerMs);
    at = now;
    const wait = Math.max(0, (buf.length - tokens) / bytesPerMs);
    const send = () => {
      tokens -= buf.length;
      if (dst.destroyed) return cb();
      if (!dst.write(buf)) dst.once('drain', cb);
      else cb();
    };
    if (wait > 0) setTimeout(send, Math.ceil(wait));
    else send();
  };
}

function pipe(src, dst, dir, opened) {
  const rand = mulberry(cfg.seed + (dir === 'c2s' ? 1 : 2));
  const pace = pacer();
  src.on('data', (chunk) => {
    src.pause();
    const jitter = Math.floor(rand() * (2 * cfg.jitter + 1)) - cfg.jitter;
    const extra = rand() < cfg.loss ? cfg.rtt : 0;
    const delay = Math.max(0, cfg.rtt / 2 + jitter + extra);
    setTimeout(() => {
      if (dst.destroyed) { if (!src.destroyed) src.resume(); return; }
      pace(dst, chunk, () => { if (!src.destroyed) src.resume(); });
    }, delay);
  });
  src.on('end', () => dst.end());
  src.on('error', () => dst.destroy());
  dst.on('error', () => src.destroy());
  src.on('close', () => { const i = opened.indexOf(src); if (i !== -1) opened.splice(i, 1); });
}

function onceWelcome(link) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('welcome timeout')), 12000);
    link.once('welcome', () => { clearTimeout(timer); resolve(Date.now()); });
  });
}

test('a host route is Tailscale; a macOS /48 is; a carrier prefix is not', () => {
  const env = { ...process.env };
  for (const k of Object.keys(env)) {
    if (k.startsWith('NODE_CHANNEL') || k.startsWith('NODE_TEST')) delete env[k];
  }
  for (const mode of ['host', 'v6', 'mask']) {
    const r = spawnSync(process.execPath, [__filename], { env: { ...env, TW_5G_MINE: mode }, encoding: 'utf8', timeout: 10000 });
    assert.strictEqual(r.status, 0, `${mode}\n${r.stdout}\n${r.stderr}`);
  }
});

test(v6Only ? 'poor link: IPv6-only tunnel' : 'poor link: carrier NAT does not take the reconnect', { timeout: 25000 }, async (t) => {
  assert.deepStrictEqual(Tailnet.mine(), v6Only ? ['fd7a:115c:a1e0::2'] : [], 'a /24 in 100.64.0.0/10 is the carrier, not this device on Tailscale');
  if (!v6Only) assert.strictEqual(Tailnet.pick({ address: '127.0.0.1', tail: ['100.80.0.9'], attempt: 1 }), '127.0.0.1');

  const cert = loadTestCert();
  const server = https.createServer({ key: cert.keyPem, cert: cert.certPem });
  const wss = new realWs.WebSocketServer({ server });
  const sockets = [];
  const opened = [];
  const frames = [];
  let bulk = null;
  wss.on('connection', (ws) => {
    sockets.push(ws);
    ws.on('message', (data) => {
      let m;
      try { m = JSON.parse(data); } catch { return; }
      if (!m || typeof m.t !== 'string') return;
      if (m.t === 'hello') ws.send(JSON.stringify({ t: 'welcome', v: 1, macName: 'Mac', os: 'mac',
        ...(v6Only ? { tail: ['100.80.0.9', peerV6] } : {}) }));
      else if (m.t === 'ping') ws.send(JSON.stringify({ t: 'pong', ts: m.ts }));
      else if (m.t === 'frame') frames.push(Date.now() - m.sent);
      else if (m.t === 'bulk') bulk = { bytes: m.pad.length, at: Date.now(), sent: m.sent };
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const upstream = server.address().port;
  const proxy = net.createServer((client) => {
    opened.push(client);
    const up = net.connect(upstream, '127.0.0.1');
    opened.push(up);
    up.on('connect', () => { pipe(client, up, 'c2s', opened); pipe(up, client, 's2c', opened); });
    up.on('error', () => client.destroy());
    client.on('error', () => up.destroy());
  });
  await new Promise((resolve) => proxy.listen(0, '127.0.0.1', resolve));

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tw-5g-'));
  store.init(dir);
  store.write('hosts.json', [{
    id: 'peer', name: 'Mac', os: 'mac', address: '127.0.0.1', port: proxy.address().port,
    fp: cert.fp, token: 'test-token', tail: v6Only ? [] : ['100.80.0.9'],
  }]);
  const link = new Link({ macId: 'self', macName: 'PC' }, { resolve: () => null });
  const shutdown = () => {
    link.stopped = { why: 'local', message: 'test' };
    if (typeof link.unquiet === 'function') link.unquiet();
    clearTimeout(link.timers.reconnect);
    clearInterval(link.timers.ping);
    clearTimeout(link.timers.hello);
    try { link._closeSocket(); } catch { /* already closing */ }
    for (const ws of sockets) { try { ws.terminate(); } catch { /* closed */ } }
    for (const s of opened.splice(0)) { try { s.destroy(); } catch { /* closed */ } }
    wss.close();
    server.close();
    proxy.close();
    if (typeof server.closeAllConnections === 'function') server.closeAllConnections();
    if (typeof proxy.closeAllConnections === 'function') proxy.closeAllConnections();
    fs.rmSync(dir, { recursive: true, force: true });
  };
  t.after(shutdown);

  const t0 = Date.now();
  const coldWait = onceWelcome(link);
  link.connect();
  const coldMs = (await coldWait) - t0;

  for (let n = 0; n < 12; n++) {
    assert.strictEqual(link.send({ t: 'frame', n, sent: Date.now(), pad: 'x'.repeat(1200) }), true);
    await new Promise((r) => setTimeout(r, 40));
  }
  const frameDeadline = Date.now() + 8000;
  while (frames.length < 12 && Date.now() < frameDeadline) await new Promise((r) => setTimeout(r, 20));

  const bulkSent = Date.now();
  assert.strictEqual(link.send({ t: 'bulk', sent: bulkSent, pad: 'y'.repeat(400000) }), true);
  const bulkDeadline = Date.now() + 8000;
  while (!bulk && Date.now() < bulkDeadline) await new Promise((r) => setTimeout(r, 20));

  const dialsAtCut = dials.length;
  const cutAt = Date.now();
  const again = onceWelcome(link);
  for (const ws of sockets) if (ws.readyState === realWs.OPEN) ws.terminate();
  const reconnectMs = (await again) - cutAt;

  const ones = frames.slice().sort((a, b) => a - b);
  const p50 = ones.length ? ones[Math.floor((ones.length - 1) / 2)] : -1;
  const secs = bulk ? (bulk.at - bulk.sent) / 1000 : 0;
  const throughputMbps = bulk && secs > 0 ? (bulk.bytes * 8) / secs / 1e6 : 0;
  const measured = {
    mine: Tailnet.mine(),
    dials: dials.slice(),
    reconnectDials: dials.slice(dialsAtCut),
    coldMs, reconnectMs,
    frameOneWayMs: { n: ones.length, p50, min: ones[0], max: ones[ones.length - 1] },
    throughputMbps: Number(throughputMbps.toFixed(2)),
  };
  console.log(`5g-measure ${JSON.stringify(measured)}`);

  assert.deepStrictEqual(measured.reconnectDials, [v6Only ? '[' + peerV6 + ']' : '127.0.0.1'], `reconnected via ${measured.reconnectDials.join(',')}`);
  assert.ok(!dials.includes('100.80.0.9'), `dialed an unroutable tail address: ${dials.join(',')}`);
  assert.ok(coldMs < 2000, `cold connect ${coldMs} ms`);
  assert.ok(reconnectMs < 3500, `reconnect ${reconnectMs} ms`);
  assert.strictEqual(ones.length, 12, `frames ${ones.length}`);
  assert.ok(p50 >= 40 && p50 <= 900, `frame one-way p50 ${p50} ms`);
  assert.ok(throughputMbps > 2.5 && throughputMbps < 8, `throughput ${throughputMbps.toFixed(2)} Mbps`);
});
