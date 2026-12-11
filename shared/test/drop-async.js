// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// mac/drop.js receives files without blocking the main thread: writes go in order on a chain,
// file.end waits for them, fast files get backpressure past 8 MB, and an abort closes the file only
// after its writes (its fd number can't go to another file under them). Photo backup's batch goes
// only into the album folder it asked for, answers 'backup', and is kept out of the view.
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

  // Photo backup: only the batch it asked for, into the album's folder, answered by 'backup', not shown.
  const album = path.join(dir, 'Pictures', 'TwinDesk', 'Pixel', 'Camera');
  const backedUp = [];
  const shown = [];
  drop.on('backup', (b) => backedUp.push(b));
  drop.on('batch', (b) => { if (b.batch === 'bk1') shown.push(b); });
  // Not asked for: refused, nothing accepted.
  emit({ t: P.T.FILE_OFFER, id: 'bk0', name: 'IMG_0.jpg', size: 4, drop: 'backup', batch: 'bk0', count: 1 });
  await until(() => sent.some((m) => m.t === P.T.FILE_REFUSE && m.id === 'bk0'));
  assert.ok(!sent.some((m) => m.t === P.T.FILE_ACCEPT && m.id === 'bk0'), 'an unasked backup is refused');
  drop.expectBackup('bk1', album);
  const photo = Buffer.from('photo backup bytes');
  emit({ t: P.T.FILE_OFFER, id: 'bk1', name: 'IMG_1.jpg', size: photo.length, drop: 'backup', batch: 'bk1', count: 1 });
  await until(() => sent.some((m) => m.t === P.T.FILE_ACCEPT && m.id === 'bk1'));
  assert.ok(!drop.view.inBatches.some((b) => b.batch === 'bk1'), 'photo backup is not shown as a batch');
  assert.deepEqual(drop.view.receiving, [], 'nor as a single file');
  emit({ t: P.T.FILE_CHUNK, id: 'bk1', seq: 0, data: photo });
  emit({ t: P.T.FILE_END, id: 'bk1', sha256: crypto.createHash('sha256').update(photo).digest('hex') });
  await until(() => backedUp.length);
  assert.deepEqual(backedUp.map((b) => [b.batch, b.ok]), [['bk1', true]]);
  assert.equal(backedUp[0].placed[0], path.join(album, 'IMG_1.jpg'), 'into the configured album folder');
  assert.ok(fs.readFileSync(backedUp[0].placed[0]).equals(photo));
  assert.deepEqual(shown, [], 'no ordinary batch event for a backup');

  // The request belongs to the owner that asked: an unrelated socket closing, or a path move on
  // the same session, keeps it; another current sender cannot answer it.
  const keeper = peer('keeper-0');
  server.current = keeper;
  drop.expectBackup('bk2', album);
  server.emit('closed', { authed: false, ws: { readyState: 1 } });
  emit({ t: P.T.FILE_OFFER, id: 'bk2', name: 'IMG_2.jpg', size: 4, drop: 'backup', batch: 'bk2', count: 1 });
  await until(() => sent.some((m) => m.t === P.T.FILE_ACCEPT && m.id === 'bk2'));
  emit({ t: P.T.FILE_CANCEL, id: 'bk2', batch: 'bk2' });

  drop.expectBackup('bk3', album);
  server.emit('transport', server.current);
  emit({ t: P.T.FILE_OFFER, id: 'bk3', name: 'IMG_3.jpg', size: 4, drop: 'backup', batch: 'bk3', count: 1 });
  await until(() => sent.some((m) => m.t === P.T.FILE_ACCEPT && m.id === 'bk3'));
  emit({ t: P.T.FILE_CANCEL, id: 'bk3', batch: 'bk3' });

  drop.expectBackup('bk4', album);
  server.current = peer('elsewhere-1');
  emit({ t: P.T.FILE_OFFER, id: 'bk4', name: 'IMG_4.jpg', size: 4, drop: 'backup', batch: 'bk4', count: 1 });
  await until(() => sent.some((m) => m.t === P.T.FILE_REFUSE && m.id === 'bk4'));
  assert.ok(!sent.some((m) => m.t === P.T.FILE_ACCEPT && m.id === 'bk4'), 'another sender cannot answer the request');
  server.current = keeper;

  // The caller's captured route is honored: a stale one is refused, the current one binds.
  assert.strictEqual(drop.expectBackup('bk7', album, { deviceId: keeper.deviceId, conn: { readyState: 1 } }), false, 'a stale route is refused');
  assert.strictEqual(drop.expectBackup('bk7', album, { deviceId: keeper.deviceId, conn: keeper.ws }), true, 'the captured route binds');
  emit({ t: P.T.FILE_OFFER, id: 'bk7', name: 'IMG_7.jpg', size: 4, drop: 'backup', batch: 'bk7', count: 1 });
  await until(() => sent.some((m) => m.t === P.T.FILE_ACCEPT && m.id === 'bk7'));
  emit({ t: P.T.FILE_CANCEL, id: 'bk7', batch: 'bk7' });

  // A withdrawn request takes nothing: a late offer is refused, and an active transfer is stopped.
  drop.expectBackup('bk8', album);
  drop.withdrawBackup('bk8');
  emit({ t: P.T.FILE_OFFER, id: 'bk8', name: 'IMG_8.jpg', size: 4, drop: 'backup', batch: 'bk8', count: 1 });
  await until(() => sent.some((m) => m.t === P.T.FILE_REFUSE && m.id === 'bk8'));
  assert.ok(!sent.some((m) => m.t === P.T.FILE_ACCEPT && m.id === 'bk8'), 'a withdrawn request takes nothing');

  drop.expectBackup('bk9', album);
  emit({ t: P.T.FILE_OFFER, id: 'bk9', name: 'IMG_9.jpg', size: 4, drop: 'backup', batch: 'bk9', count: 1 });
  await until(() => sent.some((m) => m.t === P.T.FILE_ACCEPT && m.id === 'bk9'));
  emit({ t: P.T.FILE_CHUNK, id: 'bk9', seq: 0, data: Buffer.from('with') });
  drop.withdrawBackup('bk9');
  emit({ t: P.T.FILE_END, id: 'bk9', sha256: crypto.createHash('sha256').update(Buffer.from('with')).digest('hex') });
  await new Promise((r) => setTimeout(r, 20));
  assert.ok(!backedUp.some((b) => b.batch === 'bk9'), 'a withdrawn active backup is not completed');
  assert.ok(!fs.existsSync(path.join(album, 'IMG_9.jpg')), 'and its file is not kept');

  // A batch waiting for backup takes only the backup, and only one leaf item.
  drop.expectBackup('bk5', album);
  emit({ t: P.T.FILE_OFFER, id: 'bk5s', name: 'notes.txt', size: 4, drop: 'send', batch: 'bk5', count: 1 });
  await until(() => sent.some((m) => m.t === P.T.FILE_REFUSE && m.id === 'bk5s'));
  emit({ t: P.T.FILE_OFFER, id: 'bk5', name: 'IMG_5.jpg', size: 4, drop: 'backup', batch: 'bk5', count: 1 });
  await until(() => sent.some((m) => m.t === P.T.FILE_ACCEPT && m.id === 'bk5'));
  emit({ t: P.T.FILE_CANCEL, id: 'bk5', batch: 'bk5' });

  drop.expectBackup('bk6', album);
  emit({ t: P.T.FILE_OFFER, id: 'bk6a', name: 'IMG_6.jpg', size: 4, drop: 'backup', batch: 'bk6', count: 2 });
  await until(() => sent.some((m) => m.t === P.T.FILE_REFUSE && m.id === 'bk6a'));
  emit({ t: P.T.FILE_OFFER, id: 'bk6b', name: 'IMG_6.jpg', size: 4, drop: 'backup', batch: 'bk6', count: 1, rel: 'Edited/IMG_6.jpg' });
  await until(() => sent.some((m) => m.t === P.T.FILE_REFUSE && m.id === 'bk6b'));
  emit({ t: P.T.FILE_OFFER, id: 'bk6', name: 'IMG_6.jpg', size: 4, drop: 'backup', batch: 'bk6', count: 1 });
  await until(() => sent.some((m) => m.t === P.T.FILE_ACCEPT && m.id === 'bk6'));
  emit({ t: P.T.FILE_CANCEL, id: 'bk6', batch: 'bk6' });

  // Photos off through PhoneHub while a backup waits: the late offer is refused and takes nothing.
  const { PhoneHub } = require('../phonehub.js');
  const { PhotoBackup } = require('../photo-backup.js');
  const phone = { deviceId: 'phone-9', os: P.OS.ANDROID, name: 'Pixel', authed: true, ws: { readyState: 1 }, transport: 'wifi' };
  server.current = phone;
  const hubSettings = { hub: { media: true, calls: false, messages: false, files: true } };
  const hub = new PhoneHub({ server, getSettings: () => hubSettings, save() {} });
  const albumPictures = path.join(dir, 'PhonePictures');
  const backup = new PhotoBackup(hub, { file: path.join(dir, 'photo-albums.json'), pictures: albumPictures, receiver: () => drop });
  hub.backup = backup;
  hub.state = { media: { backup: true, perm: 'ok' } };
  let late = '';
  const sendHub = server.sendToClient;
  server.sendToClient = (m) => {
    if (m.t === P.T.MEDIA_INDEX) {
      setImmediate(() => backup.onAnswer({ t: P.T.MEDIA_INDEX, album: m.album, before: m.before, items: [{ key: 'i1', id: 'i1', name: 'IMG_1.jpg', size: 4, video: false }], more: false, next: '' }));
      return;
    }
    if (m.t === P.T.MEDIA_BACKUP) { late = m.batch; return; }
    return sendHub(m);
  };
  const backupsLate = [];
  drop.on('backup', (b) => backupsLate.push(b));
  await backup.act({ a: 'set', albums: { 10: 'Camera' }, on: true });
  await until(() => late);
  assert.ok(drop.expected.has(late), 'the Drop holds the request');
  hub.act({ do: 'set', what: 'media', on: false });
  assert.ok(!drop.expected.has(late), 'Photos off withdrew it from the Drop');
  const refuses = sent.filter((m) => m.t === P.T.FILE_REFUSE).length;
  emit({ t: P.T.FILE_OFFER, id: 'bk-late', name: 'IMG_1.jpg', size: 4, drop: 'backup', batch: late, count: 1 });
  await until(() => sent.filter((m) => m.t === P.T.FILE_REFUSE).length > refuses);
  assert.strictEqual(sent.filter((m) => m.t === P.T.FILE_REFUSE).at(-1).why, 'not_allowed', 'the late offer is refused');
  assert.ok(!backupsLate.some((b) => b.batch === late), 'no backup event');
  assert.ok(!backup.data.phones['phone-9'].done.i1, 'no receipt');
  assert.ok(!fs.existsSync(path.join(albumPictures, 'TwinDesk', 'Pixel', 'Camera', 'IMG_1.jpg')), 'no file');
  server.sendToClient = sendHub;

  console.log('drop-async: ok');
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
}).finally(() => fs.rmSync(dir, { recursive: true, force: true }));
