// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/iosnet.js, the device side of a cable, with usbmuxd stubbed by a loopback TCP server:
// once the app connection is handed to the test, "OPEN <port>" joins only 127.0.0.1 on that port,
// and a non-numeric port, a host-looking line, or a number that is not a port is refused with no
// dial at all. The stub listens on 127.0.0.1, never a public address.
// Run with: node shared/test/iosnet.js
'use strict';

const assert = require('assert');
const net = require('net');
const { IosNet } = require('../iosnet.js');

// The usbmuxd address shared/iosnet.js uses on this platform.
const MUX = process.platform === 'win32' ? { host: '127.0.0.1', port: 27015 } : '/var/run/usbmuxd';
const isMux = (t) => (typeof t === 'string' ? t === MUX : !!t && typeof t === 'object' && t.host === MUX.host && t.port === MUX.port);

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const timeout = (p, ms, what) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error(`timed out: ${what}`)), ms))]);

async function until(what, fn, ms = 5000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (fn()) return;
    await wait(10);
  }
  throw new Error(`timed out: ${what}`);
}

const listen = (srv) => new Promise((resolve, reject) => {
  srv.once('error', reject);
  srv.listen(0, '127.0.0.1', () => { srv.removeListener('error', reject); resolve(); });
});
const close = (srv) => new Promise((r) => srv.close(() => r()));

// usbmuxd's framing: a 16-byte little-endian header and a plist body.
function frame(body, tag) {
  const b = Buffer.from(body, 'utf8');
  const h = Buffer.alloc(16);
  h.writeUInt32LE(16 + b.length, 0);
  h.writeUInt32LE(1, 4);
  h.writeUInt32LE(8, 8);
  h.writeUInt32LE(tag, 12);
  return Buffer.concat([h, b]);
}
const resultPlist = (n) => `<?xml version="1.0" encoding="UTF-8"?>\n<plist version="1.0"><dict><key>MessageType</key><string>Result</string><key>Number</key><integer>${n}</integer></dict></plist>`;
const attachedPlist = '<?xml version="1.0" encoding="UTF-8"?>\n<plist version="1.0"><dict><key>MessageType</key><string>Attached</string><key>DeviceID</key><integer>1</integer><key>Properties</key><dict><key>ConnectionType</key><string>USB</string><key>SerialNumber</key><string>00008110-0002285C02BA801E</string></dict></dict></plist>';

(async () => {
  const joins = []; // every dial that is not usbmuxd: {host, port}
  const accepted = []; // the local server's own sockets, to close at the end
  const stubSocks = new Set(); // usbmuxd's side of every connection, to close at the end
  const idle = []; // app connections that greeted us and wait for a line
  const idleWaiters = [];
  const offerIdle = (sock) => { const w = idleWaiters.shift(); if (w) w(sock); else idle.push(sock); };
  const idleSocket = () => {
    if (idle.length) return Promise.resolve(idle.shift());
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('no app connection became idle')), 5000);
      idleWaiters.push((s) => { clearTimeout(t); resolve(s); });
    });
  };
  const sendLine = async (line) => { const sock = await idleSocket(); sock.write(line); return sock; };

  // Stand-in for usbmuxd: answer Listen by staying open, answer Connect with Result 0, then be the
  // app connection: read the greeting and hand the socket to the test.
  const serveStub = (sock) => {
    stubSocks.add(sock);
    sock.on('close', () => stubSocks.delete(sock));
    let buf = Buffer.alloc(0);
    let line = Buffer.alloc(0);
    let app = false;
    let greeted = false;
    sock.got = '';
    sock.on('error', () => {});
    const appData = (d) => {
      if (greeted) { sock.got += d.toString('utf8'); return; }
      line = Buffer.concat([line, d]);
      const nl = line.indexOf(10);
      if (nl < 0) return;
      greeted = true;
      sock.got += line.subarray(nl + 1).toString('utf8');
      offerIdle(sock);
    };
    sock.on('data', (d) => {
      if (app) return appData(d);
      buf = Buffer.concat([buf, d]);
      while (buf.length >= 16) {
        const len = buf.readUInt32LE(0);
        if (len < 16 || len > 1 << 20) return sock.destroy();
        if (buf.length < len) return;
        const tag = buf.readUInt32LE(12);
        const body = buf.subarray(16, len).toString('utf8');
        buf = buf.subarray(len);
        if (/<string>Listen<\/string>/.test(body)) { sock.write(frame(attachedPlist, tag)); continue; }
        if (/<string>Connect<\/string>/.test(body)) {
          sock.write(frame(resultPlist(0), tag));
          app = true;
          if (buf.length) { const rest = buf; buf = Buffer.alloc(0); appData(rest); }
          return;
        }
      }
    });
  };

  const muxServer = net.createServer(serveStub);
  await listen(muxServer);
  assert.strictEqual(muxServer.address().address, '127.0.0.1', 'usbmuxd stub is loopback only');

  const local = net.createServer((s) => {
    accepted.push(s);
    s.on('error', () => {});
    s.on('data', (d) => { s.received = (s.received || '') + d.toString('utf8'); });
    s.write('SERVER-HELLO');
  });
  await listen(local);
  assert.strictEqual(local.address().address, '127.0.0.1', 'the joined server is loopback only');
  const port = local.address().port;
  assert.ok(!(MUX.port === port && typeof MUX === 'object'), 'the server is not mistaken for usbmuxd');

  const realConnect = net.connect;
  net.connect = function (...args) {
    const t = args[0];
    if (isMux(t)) return realConnect.call(net, { host: '127.0.0.1', port: muxServer.address().port });
    joins.push(typeof t === 'object' ? { host: t.host, port: t.port } : { path: String(t) });
    return realConnect.apply(net, args);
  };

  const ios = new IosNet({ getId: () => 'me', getName: () => 'A Mac', allowed: () => true });
  try {
    // A valid device line joins this computer's 127.0.0.1 on exactly that port, both ways.
    const dev = await sendLine(`OPEN ${port}\nDEVICE-AFTER\n`);
    await until('the join', () => joins.length === 1);
    assert.deepStrictEqual(joins[0], { host: '127.0.0.1', port }, 'joined 127.0.0.1 on the port asked');
    await until('device bytes reach the server', () => accepted.some((s) => (s.received || '').includes('DEVICE-AFTER')));
    await until('server bytes reach the device', () => (dev.got || '').includes('SERVER-HELLO'));

    // Everything that is not a plain port is refused, with no dial at all.
    for (const line of ['OPEN abc', `OPEN localhost:${port}`, `OPEN 127.0.0.1 ${port}`, `OPEN ${port}x`, 'OPEN 0', 'OPEN 65536']) {
      const before = joins.length;
      const s = await idleSocket();
      const closed = new Promise((r) => s.once('close', r));
      s.write(`${line}\n`);
      await timeout(closed, 5000, `refused line closes: ${line}`);
      assert.strictEqual(joins.length, before, `no dial for: ${line}`);
    }
    for (const j of joins) assert.strictEqual(j.host, '127.0.0.1', 'every join is loopback');
    assert.strictEqual(joins.length, 1, 'only the valid line dialed');
  } finally {
    ios.stop();
    net.connect = realConnect;
    for (const s of accepted) s.destroy();
    for (const s of stubSocks) s.destroy();
    await close(local);
    await close(muxServer);
  }

  console.log('iosnet: OPEN joins 127.0.0.1 on a real port and refuses anything else');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
