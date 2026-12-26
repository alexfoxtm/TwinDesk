// TwinDesk Drive over a session (shared/drive-link.js): two engines, a real HTTPS server on
// 127.0.0.1 with a throwaway certificate, the session's messages handed across by hand.
'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const https = require('https');
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const { Drive } = require('../drive.js');
const { DriveLink } = require('../drive-link.js');
const P = require('../protocol.js');

const base = fs.mkdtempSync(path.join(os.tmpdir(), 'td-drivelink-'));
try {
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=td', '-keyout', path.join(base, 'k.pem'), '-out', path.join(base, 'c.pem')], { stdio: 'ignore' });
} catch {
  console.log('drive-link: skipped (no openssl)');
  process.exit(0);
}
const key = fs.readFileSync(path.join(base, 'k.pem'));
const cert = fs.readFileSync(path.join(base, 'c.pem'));
const fp = P.normFingerprint(new crypto.X509Certificate(cert).fingerprint256);
const token = crypto.randomBytes(16).toString('hex');
const later = Date.now() + 60000;

function engine(id) {
  const dir = path.join(base, id, 'Drive');
  const d = new Drive({ me: id, meName: id, folder: () => dir, indexFile: path.join(base, id, 'i.json'), watch: false, now: () => later, trash: async (a) => fs.rmSync(a) });
  d.dir = dir;
  return d;
}
const write = (d, rel, text) => {
  const f = path.join(d.dir, rel);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, text);
  const t = new Date(later - 10000);
  fs.utimesSync(f, t, t);
};
const read = (d, rel) => { try { return fs.readFileSync(path.join(d.dir, rel), 'utf8'); } catch { return null; } };
const wait = async (fn, ms = 8000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (await fn()) return true; await new Promise((r) => setTimeout(r, 50)); }
  return false;
};

(async () => {
  const H = engine('host'), G = engine('guest');
  await H.start();
  await G.start();
  write(H, 'from-host.txt', 'host bytes');
  write(G, 'docs/from-guest.txt', 'guest bytes');
  write(G, 'big.bin', crypto.randomBytes(3 * 1024 * 1024).toString('base64'));

  let host, guest, port;
  let guestFp = fp;
  const server = https.createServer({ key, cert }, (req, res) => {
    if (!host.request(req, res)) { res.writeHead(404); res.end(); }
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  port = server.address().port;
  host = new DriveLink({ drive: H, send: (m) => setImmediate(() => guest.onMessage(JSON.parse(JSON.stringify(m)))), session: () => ({ host: true, token, address: '127.0.0.1', transport: 'ip' }), peerName: () => 'guest' });
  guest = new DriveLink({ drive: G, send: (m) => setImmediate(() => host.onMessage(JSON.parse(JSON.stringify(m)))), session: () => ({ host: false, token, address: '127.0.0.1', port, fp: guestFp, transport: 'ip' }), peerName: () => 'host' });

  host.start();
  guest.start();
  assert.ok(await wait(() => read(G, 'from-host.txt') === 'host bytes'), 'the guest GETs from the host');
  assert.ok(await wait(() => read(H, 'docs/from-guest.txt') === 'guest bytes'), 'the host gets the guest\'s by PUT');
  assert.strictEqual(fs.statSync(path.join(G.dir, 'from-host.txt')).mode & 0o777, 0o600);
  assert.strictEqual(fs.statSync(path.join(H.dir, 'docs/from-guest.txt')).mode & 0o777, 0o600);
  assert.ok(await wait(() => read(H, 'big.bin') === read(G, 'big.bin')), 'a big file');

  // A change while connected goes across as an update.
  write(H, 'from-host.txt', 'edited on host');
  fs.utimesSync(path.join(H.dir, 'from-host.txt'), new Date(later - 5000), new Date(later - 5000));
  await H.scan();
  assert.ok(await wait(() => read(G, 'from-host.txt') === 'edited on host'));

  // Not the session's token, or no token: refused.
  const status = (headers) => new Promise((resolve) => {
    const req = https.request({ host: '127.0.0.1', port, path: '/twindesk/drive/f?p=from-host.txt&h=' + 'a'.repeat(64), rejectUnauthorized: false, headers }, (res) => { res.resume(); resolve(res.statusCode); });
    req.on('error', () => resolve(0));
    req.end();
  });
  assert.strictEqual(await status({}), 403);
  assert.strictEqual(await status({ 'x-twindesk-drive': 'f'.repeat(32) }), 403);
  assert.strictEqual(await status({ 'x-twindesk-drive': token }), 404); // the right token, not a version it has

  // A host whose certificate isn't the paired one gets nothing (the guest never sends its token).
  guestFp = 'ab'.repeat(32);
  write(H, 'secret.txt', 'not for impostors');
  await H.scan();
  await new Promise((r) => setTimeout(r, 800));
  assert.strictEqual(read(G, 'secret.txt'), null);
  guestFp = fp;
  guest.kick();
  assert.ok(await wait(() => read(G, 'secret.txt') === 'not for impostors'));

  // By hand, against the host's side: a PUT longer than announced is cut, one of the announced size is
  // taken, and either way what is on its way when the session ends is cut and its temp file goes.
  {
    const EventEmitter = require('events');
    const big = path.join(base, 'served.bin');
    fs.closeSync(fs.openSync(big, 'w'));
    fs.truncateSync(big, 64 * 1024 * 1024);
    const temps = [], adopted = [], wants = [], results = [];
    const pulls = (n) => Array.from({ length: n }, (_, i) => ({ p: 'f' + i, h: 'h', s: 8 }));
    let up = true, asked = 1;
    const fake = Object.assign(new EventEmitter(), {
      cursor: () => ({ e: 'e', n: 0 }), entries: () => [], entriesSince: () => [], release: (p) => results.push(p.p),
      merge: async () => pulls(asked), open: async () => ({ size: 64 * 1024 * 1024, abs: big }),
      tempPath: () => { const f = path.join(base, 'part' + temps.length); temps.push(f); return f; },
      adopt: async (p, tmp) => { adopted.push(fs.readFileSync(tmp, 'utf8')); fs.rmSync(tmp); return true; },
    });
    const real = host;
    host = new DriveLink({ drive: fake, send: (m) => { if (m.t === P.T.DRIVE_WANT) wants.push(m.id); }, session: () => (up ? { host: true, token, address: '127.0.0.1', transport: 'ip' } : null) });
    const index = async (n) => { wants.length = 0; asked = n; host.onMessage({ t: P.T.DRIVE_INDEX, entries: [], last: true }); assert.ok(await wait(() => wants.length === n)); };
    const go = (method, url) => {
      const r = { got: 0, done: null };
      r.req = https.request({ host: '127.0.0.1', port, method, path: '/twindesk/drive/' + url, rejectUnauthorized: false, agent: false, headers: { 'x-twindesk-drive': token } }, (res) => {
        res.on('data', (b) => { r.got += b.length; });
        res.on('error', () => {});
        res.on('close', () => { r.done = res.complete ? res.statusCode : 'cut'; });
      });
      r.req.on('error', () => { r.done = r.done || 'cut'; });
      return r;
    };
    const left = () => temps.filter((f) => fs.existsSync(f));
    host.onMessage({ t: P.T.DRIVE_HELLO, v: 1 });

    await index(1);
    const exact = go('PUT', 'u?id=' + wants[0]);
    exact.req.write('half');
    exact.req.end('half');
    assert.ok(await wait(() => exact.done === 200), 'a PUT of the announced size is taken');
    assert.deepStrictEqual(adopted, ['halfhalf']);

    await index(1);
    const over = go('PUT', 'u?id=' + wants[0]);
    over.req.write('halfhalf+'); // and it never ends
    assert.ok(await wait(() => over.done === 'cut', 3000), 'a PUT longer than announced is cut');
    assert.ok(await wait(() => !left().length, 3000), 'its temp file goes');
    assert.strictEqual(results.length, 1, 'its pull is given back');

    await index(1);
    const put = go('PUT', 'u?id=' + wants[0]);
    put.req.write('half');
    const get = go('GET', 'f?p=x&h=h');
    get.req.on('response', (res) => res.pause());
    get.req.end();
    assert.ok(await wait(() => left().length === 1 && fs.statSync(left()[0]).size === 4 && host.live.size === 2), 'both on their way');
    up = false; // the session ended
    host.stop();
    get.req.res.resume();
    assert.ok(await wait(() => put.done && get.done, 3000), 'both cut');
    assert.deepStrictEqual([put.done, get.done], ['cut', 'cut']);
    assert.ok(get.got < 64 * 1024 * 1024);
    assert.ok(await wait(() => !left().length && host.live.size === 0, 3000), 'nothing left of them');
    assert.strictEqual(adopted.length, 1);

    // A guest that is gone before the file is open here: nothing is sent, and nothing stays behind.
    up = true;
    host.onMessage({ t: P.T.DRIVE_HELLO, v: 1 });
    host.start();
    const unhandled = [];
    const note = (e) => unhandled.push(e.code || e.message);
    process.on('unhandledRejection', note);
    let opened, sawClose = false;
    const open = fake.open;
    fake.open = () => new Promise((r) => { opened = () => r({ size: 64 * 1024 * 1024, abs: big }); });
    server.once('request', (_req, res) => res.once('close', () => { sawClose = true; }));
    const gone = go('GET', 'f?p=x&h=h');
    gone.req.end();
    assert.ok(await wait(() => opened), 'the file is being opened');
    gone.req.destroy();
    assert.ok(await wait(() => sawClose), 'the host saw it go');
    opened();
    await new Promise((r) => setTimeout(r, 100));
    process.removeListener('unhandledRejection', note);
    fake.open = open;
    assert.deepStrictEqual(unhandled, [], 'no unhandled rejection');
    assert.strictEqual(host.live.size, 0, 'no cut left behind');

    const occupied = path.join(base, 'occupied');
    fs.writeFileSync(occupied, 'keep');
    fake.tempPath = () => occupied;
    await index(1);
    const collision = go('PUT', 'u?id=' + wants[0]);
    collision.req.end('halfhalf');
    assert.ok(await wait(() => collision.done && host.wants.size === 0), 'a failed open ends the PUT');
    assert.strictEqual(fs.readFileSync(occupied, 'utf8'), 'keep');
    assert.strictEqual(adopted.length, 1);
    host.destroy();
    host = real;
  }

  // The guest's side: a GET longer than the host's index said is cut, one of that size is taken.
  {
    const EventEmitter = require('events');
    const temps = [], adopted = [], released = [];
    let send = null, sent = null;
    const srv = https.createServer({ key, cert }, (_req, res) => { sent = res; res.on('error', () => {}); send(res); });
    await new Promise((r) => srv.listen(0, '127.0.0.1', r));
    const fake = Object.assign(new EventEmitter(), {
      cursor: () => ({ e: 'e', n: 0 }), entries: () => [], entriesSince: () => [], release: (p) => released.push(p.p),
      merge: async () => [{ p: 'f', h: 'h', s: 8 }],
      tempPath: () => { const f = path.join(base, 'get' + temps.length); temps.push(f); return f; },
      adopt: async (p, tmp) => { adopted.push(fs.readFileSync(tmp, 'utf8')); fs.rmSync(tmp); return true; },
    });
    const g = new DriveLink({ drive: fake, send: () => {}, session: () => ({ host: false, token, address: '127.0.0.1', port: srv.address().port, fp, transport: 'ip' }) });
    g.start();
    g.onMessage({ t: P.T.DRIVE_HELLO, v: 1 });
    const fetch = (how) => { send = how; sent = null; g.onMessage({ t: P.T.DRIVE_INDEX, entries: [], last: true }); };

    fetch((res) => { res.write('half'); res.end('half'); });
    assert.ok(await wait(() => adopted.length === 1), 'a GET of the announced size is taken');
    assert.deepStrictEqual(adopted, ['halfhalf']);

    fetch((res) => res.write('halfhalf+')); // and it never ends
    assert.ok(await wait(() => released.length === 1, 3000), 'a GET longer than announced is cut, and its pull given back');
    assert.ok(await wait(() => sent.destroyed, 3000), 'the host is not listened to any longer');
    await new Promise((r) => setTimeout(r, 200)); // a temp file still being created when it was cut
    assert.deepStrictEqual(temps.filter((f) => fs.existsSync(f)), [], 'its temp file goes');

    fetch((res) => res.write('half'));
    assert.ok(await wait(() => sent && fs.statSync(temps.at(-1), { throwIfNoEntry: false })?.size === 4));
    sent.destroy();
    assert.ok(await wait(() => released.length === 2 && !fs.existsSync(temps.at(-1))), 'an interrupted GET leaves no part');

    const target = path.join(base, 'target'), link = path.join(base, 'link');
    fs.writeFileSync(target, 'keep');
    fs.symlinkSync(target, link);
    fake.tempPath = () => link;
    fetch((res) => res.end('halfhalf'));
    assert.ok(await wait(() => released.length === 3), 'a failed open releases the GET');
    assert.ok(fs.lstatSync(link).isSymbolicLink());
    assert.strictEqual(fs.readFileSync(target, 'utf8'), 'keep');
    assert.strictEqual(adopted.length, 1);
    g.destroy();
    srv.closeAllConnections();
    srv.close();
  }

  // An app without Drive never says hello: nothing runs.
  const lone = new DriveLink({ drive: engine('lone'), send: () => {}, session: () => ({ host: true, token, address: '127.0.0.1', transport: 'ip' }) });
  assert.strictEqual(lone.ready, false);
  lone.destroy();

  host.destroy();
  guest.destroy();
  await H.stop();
  await G.stop();
  server.close();
  fs.rmSync(base, { recursive: true, force: true });
  console.log('drive-link: ok');
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
