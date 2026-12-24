// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// mac/drop.js receives files without blocking the main thread: writes go in order on a chain,
// file.end waits for them, fast files get backpressure past 8 MB, and an abort closes the file only
// after its writes (its fd number can't go to another file under them). An interrupted batch that is
// cut again before its first new byte keeps what it had.
// Run with: node shared/test/drop-async.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const Module = require('module');
const { EventEmitter } = require('events');
const P = require('../protocol.js');
const { placedIdentity, sameFile } = require('../received.js');
const { plan } = require('../fx2-engine.js');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'drop-async-'));
const peer = (deviceId) => ({ deviceId, authed: true, ws: { readyState: 1 } });
const sendFrom = (server, m) => server.emit(`t:${m.t}`, m, server.current, server.current.ws);
const load = Module._load;
Module._load = function (id, ...args) {
  if (id === 'electron') return { shell: { showItemInFolder() {} }, screen: { getCursorScreenPoint: () => ({ x: 0, y: 0 }) } };
  return load.call(this, id, ...args);
};
const { Drop } = require('../../mac/drop.js');
Module._load = load;

// FILE_DONE shows a saved path with the home folder as "~", so it is not a filesystem path as is.
const shownPath = (p) => (p.startsWith('~/') ? path.join(os.homedir(), p.slice(2)) : p);

const until = async (fn, ms = 5000) => {
  const end = Date.now() + ms;
  while (!fn()) {
    if (Date.now() > end) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 2));
  }
};

(async () => {
  const sent = [];
  const pressures = [];
  const server = Object.assign(new EventEmitter(), {
    current: peer('sender-0'),
    sendToClient: (m) => sent.push(m),
    fx: { pressure: (fn) => pressures.push(fn) },
  });
  const settings = { files: { acceptDrops: true, folder: dir } };
  const drop = new Drop({ server, helper: Object.assign(new EventEmitter(), { request: async () => ({}), send() {} }), displays: { target: () => null }, getSettings: () => settings });
  assert.strictEqual(pressures.length, 1, 'registered with fast files');
  const emit = (m) => sendFrom(server, m);

  // Shortening a peer name must not leave half an emoji in the stem or extension.
  const stem = 'a'.repeat(195);
  const folder = 'b'.repeat(198) + '📄';
  const ext = '.' + 'x'.repeat(18);
  const leaf = 'c'.repeat(181) + ext;
  for (const offer of [
    { id: 'stem', drop: 'point', name: stem + '📄.pdf' },
    { id: 'ext', drop: 'send', name: 'ignored', batch: 'names', count: 1, rel: folder + 'x/' + leaf + '📄' },
  ]) {
    const { id } = offer;
    emit({ t: P.T.FILE_OFFER, size: 0, ...offer });
    await until(() => sent.some((m) => m.t === P.T.FILE_ACCEPT && m.id === id));
    emit({ t: P.T.FILE_END, id, sha256: crypto.createHash('sha256').digest('hex') });
    await until(() => sent.some((m) => m.t === P.T.FILE_DONE && m.id === id && m.ok));
  }
  assert.deepStrictEqual([fs.readdirSync(dir).sort(), fs.readdirSync(path.join(dir, folder))],
    [[stem + '.pdf', folder], [leaf]]);

  // Cutting after the sender numbers duplicates would leave just " " of " 2" or " 1" of " 10".
  const copies = (base, count) => Array.from({ length: count }, (_, i) => base + (i ? ' ' + (i + 1) : '') + '.pdf');
  const numbered = [...copies('d'.repeat(195), 3), ...copies('e'.repeat(194), 10)];
  for (const [index, rel] of numbered.entries()) {
    const id = 'copy-' + index;
    emit({ t: P.T.FILE_OFFER, id, name: rel, rel, size: 1, drop: 'send', batch: 'copies', count: numbered.length });
    assert.strictEqual(drop.active.get(id).rel, rel);
    const byte = Buffer.from([index]);
    emit({ t: P.T.FILE_CHUNK, id, seq: 0, data: byte });
    emit({ t: P.T.FILE_END, id, sha256: crypto.createHash('sha256').update(byte).digest('hex') });
  }
  await until(() => sent.some((m) => m.t === P.T.FILES_DONE && m.batch === 'copies' && m.ok));
  for (const [index, rel] of numbered.entries()) {
    const done = sent.find((m) => m.t === P.T.FILE_DONE && m.id === 'copy-' + index);
    assert.strictEqual(path.basename(done.path), rel);
    assert.deepStrictEqual(fs.readFileSync(path.join(dir, rel)), Buffer.from([index]));
  }

  // Names that clean up the same in one folder both arrive: "x:y.txt" and "x\y.txt" both become
  // "x_y.txt" here, and "X_y.txt" is that same name on this Mac's case-insensitive disk.
  const clashes = [['clash-0', 'x:y.txt', 'one'], ['clash-1', 'x\\y.txt', 'two'], ['clash-2', 'X_y.txt', 'three']];
  for (const [id, rel, body] of clashes) {
    const bytes = Buffer.from(body);
    emit({ t: P.T.FILE_OFFER, id, name: rel, rel, size: bytes.length, drop: 'send', batch: 'clashes', count: clashes.length });
    await until(() => sent.some((m) => m.t === P.T.FILE_ACCEPT && m.id === id));
    emit({ t: P.T.FILE_CHUNK, id, seq: 0, data: bytes });
    emit({ t: P.T.FILE_END, id, sha256: crypto.createHash('sha256').update(bytes).digest('hex') });
  }
  await until(() => sent.some((m) => m.t === P.T.FILES_DONE && m.batch === 'clashes' && m.ok));
  const clashPaths = clashes.map(([id, , body]) => {
    const done = sent.find((m) => m.t === P.T.FILE_DONE && m.id === id);
    assert.strictEqual(done.ok, true, done.error);
    assert.strictEqual(fs.readFileSync(shownPath(done.path), 'utf8'), body);
    return done.path;
  });
  assert.strictEqual(new Set(clashPaths.map((p) => p.toLowerCase())).size, clashes.length, 'a path of its own for each');

  // A batch file of 40 MB in 1 MB chunks: the handler never waits for the disk.
  const data = crypto.randomBytes(40 * 1024 * 1024);
  const sha256 = crypto.createHash('sha256').update(data).digest('hex');
  emit({ t: P.T.FILE_OFFER, id: 'f1', name: 'big.bin', size: data.length, drop: 'send', batch: 'b1', count: 1 });
  await until(() => sent.some((m) => m.t === P.T.FILE_ACCEPT && m.id === 'f1'));
  let slowest = 0;
  let pressed = 0;
  for (let i = 0, seq = 0; i < data.length; i += 1024 * 1024, seq++) {
    const t0 = process.hrtime.bigint();
    emit({ t: P.T.FILE_CHUNK, id: 'f1', seq, data: data.subarray(i, i + 1024 * 1024) });
    slowest = Math.max(slowest, Number(process.hrtime.bigint() - t0) / 1e6);
    const p = pressures[0]('f1');
    if (p) { pressed++; await p; }
  }
  emit({ t: P.T.FILE_END, id: 'f1', sha256 });
  await until(() => sent.some((m) => m.t === P.T.FILE_DONE && m.id === 'f1'));
  const done = sent.find((m) => m.t === P.T.FILE_DONE && m.id === 'f1');
  assert.strictEqual(done.ok, true, done.error);
  assert.ok(fs.readFileSync(path.join(dir, 'big.bin')).equals(data), 'every byte, in order');
  assert.ok(pressed > 0, 'backpressure past 8 MB');
  console.log(`  slowest chunk handler: ${slowest.toFixed(2)} ms, waited for the disk ${pressed} times`);

  // A wrong checksum still fails, after the writes.
  emit({ t: P.T.FILE_OFFER, id: 'f2', name: 'bad.bin', size: 10, drop: 'send', batch: 'b2', count: 1 });
  await until(() => sent.some((m) => m.t === P.T.FILE_ACCEPT && m.id === 'f2'));
  emit({ t: P.T.FILE_CHUNK, id: 'f2', seq: 0, data: Buffer.alloc(10, 1) });
  emit({ t: P.T.FILE_END, id: 'f2', sha256: '00'.repeat(32) });
  await until(() => sent.some((m) => m.t === P.T.FILE_DONE && m.id === 'f2'));
  assert.strictEqual(sent.find((m) => m.t === P.T.FILE_DONE && m.id === 'f2').ok, false);
  assert.ok(!fs.existsSync(path.join(dir, 'bad.bin')));

  // Cancelled mid-way: the part file goes once its writes are done.
  emit({ t: P.T.FILE_OFFER, id: 'f3', name: 'gone.bin', size: 8 * 1024 * 1024, drop: 'send', batch: 'b3', count: 1 });
  await until(() => sent.some((m) => m.t === P.T.FILE_ACCEPT && m.id === 'f3'));
  for (let seq = 0; seq < 4; seq++) emit({ t: P.T.FILE_CHUNK, id: 'f3', seq, data: Buffer.alloc(1024 * 1024, seq) });
  const staging = drop.active.get('f3').stage.dir;
  assert.ok(fs.existsSync(staging));
  assert.match(path.basename(staging), /^\.twindesk-incoming-/);
  emit({ t: P.T.FILE_CANCEL, id: 'f3', batch: 'b3' });
  assert.strictEqual(pressures[0]('f3'), null, 'nothing to wait for once it is gone');
  await until(() => !fs.existsSync(staging));

  // Two ordinary mesh transfers finish independently even when the file names match.
  const otherServer = Object.assign(new EventEmitter(), { current: peer('sender-1'), sendToClient() {} });
  const otherDrop = new Drop({ server: otherServer, helper: drop.helper, displays: drop.displays, getSettings: () => settings });
  const payloads = ['first file', 'second file'];
  const results = [];
  const transfers = [drop, otherDrop].map((receiver, i) => {
    receiver.once('batch', (result) => { results[i] = result; });
    const send = (m) => sendFrom(receiver.server, m);
    const data = Buffer.from(payloads[i]);
    send({ t: P.T.FILE_OFFER, id: 'photo', name: 'photo.png', size: data.length, drop: 'send', batch: 'photos', count: 1 });
    return { send, data };
  });
  for (const { send, data } of transfers) {
    send({ t: P.T.FILE_CHUNK, id: 'photo', seq: 0, data });
    send({ t: P.T.FILE_END, id: 'photo', sha256: crypto.createHash('sha256').update(data).digest('hex') });
  }
  await until(() => results[0] && results[1]);
  assert.notEqual(results[0].placed[0], results[1].placed[0]);
  for (const [i, result] of results.entries()) {
    assert.equal(result.ok, true);
    assert.equal(fs.readFileSync(result.placed[0], 'utf8'), payloads[i]);
    assert.ok(sameFile(result.receipt, placedIdentity(result.placed[0])));
  }

  // Cut, continued, and cut again before the first new byte: the ranges already here are kept.
  for (const answered of [false, true, 'restart']) {
    const cont = `again-${answered}`;
    const big = crypto.randomBytes(10 * 1024 * 1024 + 5); // four ranges
    const [r0, r1] = plan(big.length);
    const offer = (n) => {
      const id = `${cont}-${n}`;
      emit({ t: P.T.FILE_OFFER, id, name: 'big.bin', rel: `${cont}.bin`, size: big.length, drop: 'send', batch: n ? id : cont, count: 1, ...(n ? { cont } : {}) });
      const accept = sent.find((m) => m.t === P.T.FILE_ACCEPT && m.id === id);
      assert.ok(accept, `${id}: accepted`);
      return { id, resume: accept.resume, tmp: drop.active.get(id).tmp };
    };
    const cut = async () => { // the session drops, and the same device comes back
      const last = server.current;
      server.current = null;
      server.emit('closed', last);
      await new Promise((r) => setTimeout(r, 20));
      server.current = peer(last.deviceId);
      server.emit('client', server.current);
    };
    const first = offer(0);
    emit({ t: P.T.FILE_CHUNK, id: first.id, seq: 0, data: big.subarray(0, r1.off + 100) });
    await drop.active.get(first.id).q;
    await cut();
    const second = offer(1);
    assert.deepStrictEqual(second.resume, [crypto.createHash('sha256').update(big.subarray(0, r0.len)).digest('hex')], 'one range kept');
    if (answered) emit({ t: P.T.FILE_RESUME, id: second.id, off: answered === 'restart' ? 0 : r1.off });
    await cut();
    if (answered === 'restart') {
      assert.strictEqual(offer(2).resume, undefined, 'refused: the file was emptied, so there is nothing to keep');
      await cut();
      continue;
    }
    assert.ok(fs.existsSync(second.tmp), 'the partial is still on the disk');
    const third = offer(2);
    assert.deepStrictEqual(third.resume, second.resume, 'and is offered again');
    emit({ t: P.T.FILE_RESUME, id: third.id, off: r1.off });
    emit({ t: P.T.FILE_CHUNK, id: third.id, seq: 0, off: r1.off, data: big.subarray(r1.off) });
    emit({ t: P.T.FILE_END, id: third.id, sha256: crypto.createHash('sha256').update(big).digest('hex') });
    await until(() => sent.some((m) => m.t === P.T.FILE_DONE && m.id === third.id));
    const done = sent.find((m) => m.t === P.T.FILE_DONE && m.id === third.id);
    assert.ok(done.ok, done.error);
    assert.ok(fs.readFileSync(shownPath(done.path)).equals(big), 'the file is whole');
  }

  console.log('drop-async: ok');
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
}).finally(() => fs.rmSync(dir, { recursive: true, force: true }));
