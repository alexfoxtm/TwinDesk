'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const Module = require('node:module');
const P = require('../../shared/protocol.js');
const { plan } = require('../../shared/fx2-engine.js');

let activeDir;
const load = Module._load;
Module._load = function (id, ...args) {
  if (id === 'electron') return { app: { getPath: () => activeDir } };
  if (id === 'child_process') return { spawn: () => ({ unref() {} }) };
  return load.call(this, id, ...args);
};
const FileRecv = require('../filerecv.js');
const LinuxFileRecv = require('../../linux/filerecv.js');
const FileDrop = require('../filedrop.js');
const LinuxFileDrop = require('../../linux/filedrop.js');
Module._load = load;
const tick = () => new Promise((resolve) => setTimeout(resolve, 15));
// Real files: their close, link and rename can take longer than a tick on a busy machine.
const until = async (done, ms = 2000) => { for (const end = Date.now() + ms; !done() && Date.now() < end;) await tick(); };
const digest = (data) => crypto.createHash('sha256').update(data).digest('hex');

function fixture(t, Receiver = FileRecv) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'twindesk-recv-'));
  activeDir = dir;
  const sent = [], batches = [];
  const link = Object.assign(new EventEmitter(), { id: 'pc', send: (m) => sent.push(m) });
  let fx2;
  link.fx = { pressure() {}, receiver: (hook) => { fx2 = hook; } };
  const recv = new Receiver({ link, settings: { files: { acceptFromMac: true } }, helper: { request: async () => ({ path: dir }) }, onChange() {}, onBatch: (b) => batches.push(b) });
  t.after(async () => { link.emit('closed'); await tick(); fs.rmSync(dir, { recursive: true, force: true }); });
  const offer = (id, name, size, extra = {}) => link.emit(P.T.FILE_OFFER, { id, name, size, ...extra });
  const chunk = (id, data, seq = 0) => link.emit(P.T.FILE_CHUNK, { id, data, seq });
  const end = (id, data) => link.emit(P.T.FILE_END, { id, sha256: digest(data) });
  return { dir, sent, batches, recv, link, offer, chunk, end, fx2 };
}

test('a transfer id cannot choose a path outside incoming', async (t) => {
  const f = fixture(t);
  f.offer('../escaped', 'safe.txt', 1);
  await tick();
  assert.equal(fs.existsSync(path.join(f.dir, 'escaped.part')), false);
  const transfer = f.recv.files.get('../escaped');
  if (transfer) assert.equal(path.dirname(transfer.tmp), f.recv.dir);
});

test('a chunk beyond the declared size fails before writing', async (t) => {
  const f = fixture(t);
  f.offer('oversize', 'small.txt', 1);
  f.chunk('oversize', Buffer.alloc(100));
  await tick();
  assert.equal(f.recv.files.size, 0);
  assert.ok(f.sent.some((m) => m.t === P.T.FILE_DONE && m.ok === false));
});

test('write failures report failure and remove the active transfer', async (t) => {
  const f = fixture(t);
  const create = fs.createWriteStream;
  fs.createWriteStream = () => {
    const stream = Object.assign(new EventEmitter(), { write() {}, destroy() { this.emit('close'); } });
    setImmediate(() => stream.emit('error', new Error('disk full')));
    return stream;
  };
  try { f.offer('disk-error', 'file.txt', 1, { drop: 'send', batch: 'disk', count: 1 }); f.recv._chunk({ id: 'disk-error', seq: 0, data: Buffer.from('a') }); }
  finally { fs.createWriteStream = create; }
  await tick();
  assert.equal(f.recv.bfiles.size, 0);
  assert.ok(f.sent.some((m) => m.t === P.T.FILE_DONE && m.ok === false));
});

test('simultaneous batches with the same name keep both files', async (t) => {
  const f = fixture(t);
  f.offer('one', 'report.txt', 1, { drop: 'send', batch: 'one', count: 1 });
  f.offer('two', 'report.txt', 1, { drop: 'send', batch: 'two', count: 1 });
  f.chunk('one', Buffer.from('a'));
  f.chunk('two', Buffer.from('b'));
  f.end('one', Buffer.from('a'));
  f.end('two', Buffer.from('b'));
  await tick();
  const files = fs.readdirSync(f.dir).filter((n) => n.endsWith('.txt'));
  assert.equal(files.length, 2);
  assert.deepEqual(files.map((n) => fs.readFileSync(path.join(f.dir, n), 'utf8')).sort(), ['a', 'b']);
});

test('a file created by another app during transfer is never overwritten', async (t) => {
  const f = fixture(t);
  f.offer('race', 'report.txt', 1, { drop: 'send', batch: 'race', count: 1 });
  f.chunk('race', Buffer.from('a'));
  fs.writeFileSync(path.join(f.dir, 'report.txt'), 'original');
  f.end('race', Buffer.from('a'));
  await tick();
  assert.equal(fs.readFileSync(path.join(f.dir, 'report.txt'), 'utf8'), 'original');
  assert.ok(f.sent.some((m) => m.t === P.T.FILE_DONE && m.ok === false));
});

test('cancelling after file.end cannot publish a successful result', async (t) => {
  const f = fixture(t);
  f.offer('cancel', 'cancel.txt', 1, { drop: 'send', batch: 'cancel', count: 1 });
  f.chunk('cancel', Buffer.from('a'));
  f.end('cancel', Buffer.from('a'));
  f.link.emit(P.T.FILE_CANCEL, { id: 'cancel' });
  await tick();
  assert.equal(fs.existsSync(path.join(f.dir, 'cancel.txt')), false);
  assert.equal(f.sent.some((m) => m.t === P.T.FILE_DONE && m.ok === true), false);
  assert.equal(fs.readdirSync(f.dir).some((n) => n.includes('part')), false);
});

test('empty files and nested files finish with correct contents', async (t) => {
  const f = fixture(t);
  f.offer('empty', 'empty.txt', 0, { drop: 'send', batch: 'tree', count: 2, rel: 'folder/empty.txt' });
  f.offer('text', 'text.txt', 5, { drop: 'send', batch: 'tree', count: 2, rel: 'folder/text.txt' });
  f.end('empty', Buffer.alloc(0));
  f.chunk('text', 'aGVsbG8=');
  f.end('text', Buffer.from('hello'));
  await until(() => f.sent.some((m) => m.t === P.T.FILES_DONE));
  assert.equal(fs.readFileSync(path.join(f.dir, 'folder', 'text.txt'), 'utf8'), 'hello');
  assert.equal(fs.statSync(path.join(f.dir, 'folder', 'empty.txt')).size, 0);
  assert.ok(f.sent.some((m) => m.t === P.T.FILES_DONE && m.ok && m.files === 2));
  assert.equal(f.recv.bfiles.size, 0);
});

test('a checksum mismatch deletes partial data and reports failure', async (t) => {
  const f = fixture(t);
  f.offer('hash', 'bad.txt', 1, { drop: 'send', batch: 'hash', count: 1 });
  f.chunk('hash', Buffer.from('a'));
  f.end('hash', Buffer.from('b'));
  await tick();
  assert.equal(fs.existsSync(path.join(f.dir, 'bad.txt')), false);
  assert.ok(f.sent.some((m) => m.t === P.T.FILE_DONE && m.error === 'checksum mismatch'));
  assert.equal(fs.readdirSync(f.dir).some((n) => n.includes('part')), false);
});

test('a direct drag completes after its destination is chosen', async (t) => {
  const f = fixture(t);
  f.offer('drag', 'drop.txt', 4);
  await f.recv.onRelease();
  f.chunk('drag', Buffer.from('drop'));
  f.end('drag', Buffer.from('drop'));
  await until(() => f.recv.files.size === 0);
  assert.equal(fs.readFileSync(path.join(f.dir, 'drop.txt'), 'utf8'), 'drop');
  assert.equal(f.recv.files.size, 0);
});

test('a delayed folder lookup cannot set the next session destination', async (t) => {
  const f = fixture(t);
  let resolve;
  f.recv.helper.request = () => new Promise((yes) => { resolve = yes; });
  f.offer('old', 'old.txt', 1);
  const release = f.recv.onRelease();
  f.link.emit('closed');
  resolve({ path: f.dir });
  await release;
  assert.equal(f.recv.target, null);
});

test('case-insensitive duplicate paths fail without corrupting the first file', async (t) => {
  const f = fixture(t);
  f.offer('first', 'file.txt', 1, { drop: 'send', batch: 'alias', count: 2, rel: 'folder/file.txt' });
  f.offer('alias', 'FILE.txt', 1, { drop: 'send', batch: 'alias', count: 2, rel: 'folder/FILE.txt' });
  f.chunk('first', Buffer.from('a'));
  f.end('first', Buffer.from('a'));
  await tick();
  assert.equal(fs.readFileSync(path.join(f.dir, 'folder', 'file.txt'), 'utf8'), 'a');
  assert.ok(f.sent.some((m) => m.t === P.T.FILE_REFUSE && m.id === 'alias'));
  assert.ok(f.sent.some((m) => m.t === P.T.FILES_DONE && m.ok === false && m.files === 1));
});

test('a paused Send files batch ends quietly and its rest (cont) goes into the same folder', async (t) => {
  const f = fixture(t);
  fs.mkdirSync(path.join(f.dir, 'Photos')); // already there: the batch makes "Photos 2"
  f.offer('a', 'a.txt', 1, { drop: 'send', batch: 'b1', count: 2, rel: 'Photos/a.txt' });
  f.offer('b', 'b.txt', 1, { drop: 'send', batch: 'b1', count: 2, rel: 'Photos/b.txt' });
  f.chunk('a', Buffer.from('a'));
  f.end('a', Buffer.from('a'));
  await until(() => f.sent.some((m) => m.t === P.T.FILE_DONE && m.id === 'a'));
  f.link.emit(P.T.FILE_CANCEL, { id: 'b', pause: true });
  await tick();
  assert.equal(f.sent.some((m) => m.t === P.T.FILES_DONE), false); // no "not everything arrived"
  assert.equal(f.recv.last.text, 'Paused');
  f.offer('b2', 'b.txt', 1, { drop: 'send', batch: 'c1', count: 1, rel: 'Photos/b.txt', cont: 'b1' });
  f.chunk('b2', Buffer.from('b'));
  f.end('b2', Buffer.from('b'));
  await until(() => f.sent.some((m) => m.t === P.T.FILES_DONE && m.batch === 'c1'));
  assert.equal(fs.readFileSync(path.join(f.dir, 'Photos 2', 'a.txt'), 'utf8'), 'a');
  assert.equal(fs.readFileSync(path.join(f.dir, 'Photos 2', 'b.txt'), 'utf8'), 'b');
  assert.equal(fs.existsSync(path.join(f.dir, 'Photos 3')), false);
});

test('a batch cut off by a disconnect keeps its folder for the rest', async (t) => {
  const f = fixture(t);
  f.offer('a', 'a.txt', 1, { drop: 'send', batch: 'd1', count: 2, rel: 'Docs/a.txt' });
  f.offer('b', 'b.txt', 1, { drop: 'send', batch: 'd1', count: 2, rel: 'Docs/b.txt' });
  f.chunk('a', Buffer.from('a'));
  f.end('a', Buffer.from('a'));
  await until(() => f.sent.some((m) => m.t === P.T.FILE_DONE && m.id === 'a'));
  f.link.emit('closed');
  await tick();
  f.offer('b2', 'b.txt', 1, { drop: 'send', batch: 'd2', count: 1, rel: 'Docs/b.txt', cont: 'd1' });
  f.chunk('b2', Buffer.from('b'));
  f.end('b2', Buffer.from('b'));
  await until(() => f.sent.some((m) => m.t === P.T.FILES_DONE && m.batch === 'd2'));
  assert.deepEqual(fs.readdirSync(path.join(f.dir, 'Docs')).sort(), ['a.txt', 'b.txt']);
  assert.equal(fs.existsSync(path.join(f.dir, 'Docs 2')), false);
});

test('files the phone was asked for are taken with Take files from off (#239)', async (t) => {
  const f = fixture(t);
  f.recv.settings.files.acceptFromMac = false;
  f.offer('unasked', 'x.jpg', 1, { drop: 'send', batch: 'u', count: 1 });
  await tick();
  assert.ok(f.sent.some((m) => m.t === P.T.FILE_REFUSE && m.id === 'unasked'), 'a Send nobody asked for is refused');
  f.recv.askedSends();
  f.offer('photo', 'PXL_1.jpg', 1, { drop: 'send', batch: 'p', count: 1 });
  f.chunk('photo', Buffer.from('p'));
  f.end('photo', Buffer.from('p'));
  await until(() => f.sent.some((m) => m.t === P.T.FILES_DONE && m.batch === 'p'));
  assert.ok(f.sent.some((m) => m.t === P.T.FILE_ACCEPT && m.id === 'photo'), 'the asked-for photo is accepted');
  assert.ok(fs.existsSync(path.join(f.dir, 'PXL_1.jpg')));
});

test('authenticated explicit batch cancellation retires incomplete PC receives', async (t) => {
  for (const [name, Receiver] of [['Windows', FileRecv], ['Linux', LinuxFileRecv]]) {
    await t.test(name, async (t) => {
      const f = fixture(t, Receiver);
      const route = {};
      f.link.outbound = f.link.screenSocket = () => route;
      const stopped = [];
      f.recv.onBatchStopped = b => stopped.push(b.batch);
      const batch = { drop: 'send', batch: 'partial', count: 3 };
      f.offer('first', 'one.txt', 1, batch);
      f.offer('second', 'two.txt', 1, batch);
      f.link.emit(P.T.FILE_CANCEL, { id: 'first' }, route);
      assert.equal(f.recv.batches.has(batch.batch), true, 'a plain failure affects one file');
      assert.equal(f.recv.bfiles.has('second'), true);
      f.link.emit(P.T.FILE_CANCEL, { id: 'first', batch: batch.batch }, {});
      assert.equal(f.recv.batches.has(batch.batch), true, 'a stale ingress cannot cancel it');
      f.link.emit(P.T.FILE_CANCEL, { id: 'first', batch: batch.batch }, route);
      f.link.emit(P.T.FILE_CANCEL, { id: 'second', batch: batch.batch }, route);
      f.offer('late', 'three.txt', 1, batch);
      assert.equal(f.recv.batches.has(batch.batch), false);
      assert.equal(f.recv.bfiles.size, 0);
      assert.deepEqual(f.batches, []);
      assert.deepEqual(f.sent.filter(m => m.t === P.T.FILES_DONE),
        [{ t: P.T.FILES_DONE, batch: batch.batch, ok: false, cancelled: true, files: 0 }]);
      assert.equal(f.sent.at(-1).t, P.T.FILE_REFUSE);

      const paste = { drop: 'paste', batch: 'copy', count: 1 };
      f.recv.expectBatch(paste.batch, f.dir, 1, false);
      f.offer('paste-old', 'copy.txt', 1, paste);
      f.link.emit(P.T.FILE_CANCEL, { id: 'paste-old', batch: paste.batch }, route);
      assert.deepEqual(stopped, ['partial', 'copy']);
      assert.deepEqual(f.batches, [], 'a cancelled single-file paste is never published');
      f.offer('unasked', 'copy.txt', 1, paste);
      assert.equal(f.sent.at(-1).t, P.T.FILE_REFUSE);

      f.recv.expectBatch(paste.batch, f.dir, 1, false);
      f.offer('paste-old', 'copy.txt', 1, paste);
      assert.equal(f.sent.at(-1).t, P.T.FILE_REFUSE);
      f.offer('paste-new', 'copy.txt', 1, paste);
      assert.equal(f.sent.at(-1).t, P.T.FILE_ACCEPT);
      f.link.emit(P.T.FILE_CANCEL, { id: 'paste-old', batch: paste.batch }, route);
      assert.ok(f.recv.bfiles.has('paste-new'));
      f.link.emit(P.T.FCLIP_GONE, { id: paste.batch }, {});
      assert.ok(f.recv.cancelledBatches.get(paste.batch).ids.has('paste-old'));
      f.link.emit(P.T.FCLIP_GONE, { id: paste.batch }, route);
      assert.equal(f.recv.cancelledBatches.get(paste.batch), true);
      f.link.emit(P.T.FILE_CANCEL, { id: 'paste-old', batch: paste.batch }, route);
      assert.ok(f.recv.bfiles.has('paste-new'));
      f.chunk('paste-new', Buffer.from('a'));
      f.end('paste-new', Buffer.from('a'));
      await until(() => f.batches.length === 1);
      assert.equal(f.batches[0].batch, paste.batch);
      f.recv.expectBatch(paste.batch, f.dir);
      f.offer('withdrawn', 'copy.txt', 1, paste);
      assert.equal(f.sent.at(-1).t, P.T.FILE_REFUSE);

      const doc = { drop: 'rezume', batch: 'rz-document', count: 1 };
      f.recv.expectBatch(doc.batch, f.dir);
      f.offer('first-take', 'document', 1, doc);
      f.link.emit(P.T.FILE_CANCEL, { id: 'first-take', batch: doc.batch }, route);
      f.link.emit(P.T.FCLIP_GONE, { id: doc.batch }, route);
      f.recv.expectBatch(doc.batch, f.dir);
      f.offer('first-take', 'document', 1, doc);
      assert.equal(f.sent.at(-1).t, P.T.FILE_REFUSE);
      f.offer('second-take', 'document', 1, doc);
      assert.equal(f.sent.at(-1).t, P.T.FILE_ACCEPT);
      assert.equal(f.recv.expected.has(doc.batch), false);
      assert.deepEqual(stopped, ['partial', 'copy', 'rz-document']);
    });
  }
});

test('PC senders stop an early terminal failure and settle local cancellation once', async (t) => {
  for (const [name, Sender] of [['Windows', FileDrop], ['Linux', LinuxFileDrop]]) {
    await t.test(name, async (t) => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'twindesk-send-'));
      t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
      const files = ['first', 'second'].map(folder => path.join(dir, folder, 'notes.txt'));
      for (const file of files) {
        fs.mkdirSync(path.dirname(file));
        fs.writeFileSync(file, Buffer.alloc(6 * 1024 * 1024));
      }
      const pending = new Map();
      const cancelled = [];
      const fx = {
        parallelFor: () => 2, usable: () => true, endFields: () => ({}),
        send(id) {
          const transfer = Promise.withResolvers();
          pending.set(id, transfer);
          return transfer.promise;
        },
        cancel(id) {
          cancelled.push(id);
          pending.get(id)?.reject(new Error('stopped'));
          pending.delete(id);
        },
      };
      const sent = [], progress = [], views = [];
      const link = Object.assign(new EventEmitter(), { status: { state: 'connected' }, fx, bufferedAmount: 0 });
      link.send = m => {
        sent.push(m);
        if (m.t === P.T.FILE_OFFER) link.emit(P.T.FILE_ACCEPT, { t: P.T.FILE_ACCEPT, id: m.id });
        return true;
      };
      const sender = new Sender({ link, peer: () => ({ id: 'pc', name: 'PC' }), settings: { files: {} }, onProgress: view => views.push(view), onBatchProgress: b => progress.push(b) });
      t.after(() => sender.cancel());
      const { batch } = sender.sendBatch(files, 'send', 'early-failure');
      await until(() => pending.size === 2);
      const [fast, waiting] = [...pending.keys()];
      pending.get(waiting).resolve('checksum');
      await until(() => sender.waiters.has(waiting));
      assert.ok(sender.waiters.has(waiting), 'an active file awaits its own acknowledgement');
      link.emit(P.T.FILES_DONE, { batch, ok: false });
      await until(() => sender.sending === 0);
      assert.equal(sender.sending, 0);
      assert.equal(sender.active.size, 0);
      assert.equal(sender.waiters.size, 0);
      assert.deepEqual(new Set(cancelled), new Set([fast, waiting]));
      assert.equal(sent.some(m => m.t === P.T.FILE_END && m.id === fast), false);

      pending.clear();
      const mixed = sender.sendBatch(files, 'send', 'pause-mixed').batch;
      await until(() => pending.size === 2);
      const [good, failed] = [...pending.keys()];
      pending.get(good).resolve('checksum');
      pending.get(failed).resolve('checksum');
      await until(() => sender.waiters.has(good) && sender.waiters.has(failed));
      link.emit(P.T.FILE_DONE, { t: P.T.FILE_DONE, id: good, ok: true });
      link.emit(P.T.FILE_DONE, { t: P.T.FILE_DONE, id: failed, ok: false });
      await until(() => sender.active.size === 0);
      assert.equal(sender.view().batch.canPause, true);
      assert.equal(sender.pause(mixed), true);
      assert.deepEqual(sent.at(-1), { t: P.T.FILE_CANCEL, id: good, batch: mixed, pause: true });
      link.emit(P.T.FILES_DONE, { batch: mixed, ok: false }); // the Pause notice has already settled
      pending.clear();

      const [saved] = sender.outbox.entries;
      assert.deepEqual(saved.list.map(j => j.path), [files[1]]);
      assert.equal(sender.resume(saved.id), true);
      await until(() => pending.size === 1);
      const resumed = [...pending.keys()][0];
      assert.equal(sender.current.id, resumed);
      assert.equal(sent.at(-1).cont, mixed);
      sender.cancel();
      await until(() => sender.sending === 0);
      const resumedBatch = sent.find(m => m.t === P.T.FILE_OFFER && m.id === resumed).batch;
      pending.clear();

      const next = sender.sendBatch(files, 'send', 'local-cancel').batch;
      await until(() => pending.size === 2);
      const [id, sibling] = pending.keys();
      for (const key of [id, sibling]) {
        pending.get(key).resolve('checksum');
        await until(() => sender.waiters.has(key));
        link.emit(P.T.FILE_DONE, { t: P.T.FILE_DONE, id: key, ok: true });
      }
      await until(() => sender.active.size === 0);
      assert.equal(sender.active.size, 0);
      assert.equal(sender.view().batch.canPause, false);
      assert.equal(views.at(-1).batch.canPause, false, 'the renderer immediately loses Pause');
      sender.cancel();
      link.emit(P.T.FILES_DONE, { batch: next, ok: false });
      assert.ok(sent.some(m => m.t === P.T.FILE_CANCEL && m.id === id && m.batch === next));
      assert.deepEqual(progress.filter(b => b.done).map(b => [b.batch, b.ok, !!b.paused]), [
        [batch, false, false], [mixed, false, true], [resumedBatch, false, false], [next, false, false],
      ]);
      assert.equal(sender.sent.length, 3);
      assert.equal(sender.last.text, 'Cancelled');
    });
  }
});

// ---- a continued Send files batch (file.accept {resume} / file.resume) ----
const SIZE4 = 10 * 1024 * 1024 + 5; // four ranges of the fx2 plan
const H = (s) => digest(Buffer.from(s));

// A kept batch with one partial file at range k, as _keep stores it after an interruption.
function keepPartial(f, { from = 'pc', size = SIZE4, k = 1, hashes = [H('range 0')], rel = 'a.bin' } = {}) {
  const ranges = plan(size);
  const tmp = path.join(f.dir, `kept-${crypto.randomBytes(4).toString('hex')}.part`);
  fs.writeFileSync(tmp, Buffer.alloc(ranges[k].off, 7));
  const rec = { rel, from, size, k, hashes, off: ranges[k].off, tmp, final: path.join(f.dir, rel), hash: crypto.createHash('sha256'), at: Date.now() };
  f.recv.kept.set('old', { from, dir: f.dir, tops: new Map(), placed: [], receipts: new Map(), files: new Map([[rel, rec]]), at: Date.now() });
  return { rec, tmp, ranges };
}

const offerCont = (f, { id = 'next', rel = 'a.bin', size = SIZE4 } = {}) =>
  f.offer(id, path.basename(rel), size, { drop: 'send', batch: 'b2', count: 1, rel, cont: 'old' });

for (const [label, Receiver] of [['Windows', FileRecv], ['Linux', LinuxFileRecv]]) {
  test(`${label}: a first byte without file.resume starts the file over`, async (t) => {
    const f = fixture(t, Receiver);
    const { ranges, tmp } = keepPartial(f);
    offerCont(f);
    const accept = f.sent.find((m) => m.t === P.T.FILE_ACCEPT && m.id === 'next');
    assert.ok(accept && Array.isArray(accept.resume), 'the kept range is proposed');
    const kept = f.recv.bfiles.get('next');
    assert.ok(!kept.base, 'nothing is skipped before file.resume');
    // The sender skips file.resume and sends its first chunk at the boundary anyway.
    f.link.emit(P.T.FILE_CHUNK, { id: 'next', seq: 0, off: ranges[1].off, data: Buffer.from('hello') });
    await tick();
    assert.equal(kept.base, 0, 'the boundary is not kept');
    assert.equal(fs.statSync(tmp).size, 5, 'the partial is truncated and the new bytes start at 0');
  });

  test(`${label}: another peer cannot continue kept bytes`, async (t) => {
    const f = fixture(t, Receiver);
    keepPartial(f, { from: 'other' });
    offerCont(f);
    assert.equal(f.sent.find((m) => m.t === P.T.FILE_ACCEPT && m.id === 'next').resume, undefined, 'another device id');
    const g = fixture(t, Receiver);
    keepPartial(g, { from: 'pc' });
    g.link.id = undefined; // Direct mode: no device id on the connection either
    g.recv.kept.get('old').from = undefined;
    for (const rec of g.recv.kept.get('old').files.values()) rec.from = undefined;
    offerCont(g);
    assert.equal(g.sent.find((m) => m.t === P.T.FILE_ACCEPT && m.id === 'next').resume, undefined, 'no device id on either side');
  });

  test(`${label}: backup progress has its own slot and regular batches keep the popup`, async (t) => {
    const f = fixture(t, Receiver);
    const popup = [], backup = [];
    const route = {};
    f.link.outbound = () => route;
    f.recv.onBatchProgress = (b) => popup.push(b.got);
    f.recv.onBackupProgress = (b) => backup.push(b.got);
    f.recv.expectBackup('bk', path.join(f.dir, 'album'), { deviceId: 'pc', conn: route });
    f.offer('f1', 'one.jpg', 3, { drop: 'backup', batch: 'bk', count: 1, bytes: 3 });
    f.chunk('f1', Buffer.from('a'));
    f.chunk('f1', Buffer.from('bc'), 1);
    await tick();
    assert.deepEqual(popup, [], 'the receiving popup never sees a backup batch');
    assert.deepEqual(backup, [1, 3], 'the backup slot gets its bytes');
    f.offer('f2', 'two.txt', 2, { drop: 'send', batch: 'send1', count: 1 });
    f.chunk('f2', Buffer.from('de'));
    await tick();
    assert.deepEqual(popup, [2], 'a regular batch still reports to the popup');
    assert.deepEqual(backup, [1, 3], 'and never reaches the backup slot');
  });

  test(`${label}: a backup offer without an owner route is refused`, async (t) => {
    const f = fixture(t, Receiver);
    f.link.outbound = () => ({});
    f.recv.expectBackup('bk', path.join(f.dir, 'album'));
    f.offer('f1', 'one.jpg', 3, { drop: 'backup', batch: 'bk', count: 1, bytes: 3 });
    await tick();
    assert.ok(f.sent.some((m) => m.t === P.T.FILE_REFUSE && m.id === 'f1' && m.why === 'not_allowed'));
    assert.equal(f.recv.batches.size, 0);
  });

  test(`${label}: backup progress stops when its route is no longer the live one`, async (t) => {
    const f = fixture(t, Receiver);
    const backup = [];
    const route = {}, other = {};
    let live = route;
    f.link.outbound = () => live;
    f.recv.onBackupProgress = (b) => backup.push(b.got);
    f.recv.expectBackup('bk', path.join(f.dir, 'album'), { deviceId: 'pc', conn: route });
    f.offer('f1', 'one.jpg', 4, { drop: 'backup', batch: 'bk', count: 1, bytes: 4 });
    f.chunk('f1', Buffer.from('a'));
    live = other;
    f.chunk('f1', Buffer.from('b'), 1);
    live = route;
    f.chunk('f1', Buffer.from('c'), 2);
    await tick();
    assert.deepEqual(backup, [1], 'the byte over another route is neither written nor Photo backup\'s');
  });

  test(`${label}: a backup is admitted for the authenticated Direct device, not link.id`, async (t) => {
    const f = fixture(t, Receiver);
    const route = {};
    f.link.id = undefined; // Direct: the Peer adapter has no id
    Object.defineProperty(f.link, 'current', { get: () => ({ deviceId: 'phone' }), configurable: true });
    f.link.outbound = () => route;
    f.recv.expectBackup('bk', path.join(f.dir, 'album'), { deviceId: 'phone', conn: route });
    f.link.emit(P.T.FILE_OFFER, { id: 'f1', name: 'one.jpg', size: 1, drop: 'backup', batch: 'bk', count: 1, bytes: 1 }, route);
    assert.ok(!f.sent.some((m) => m.t === P.T.FILE_REFUSE), 'the authenticated phone is the owner');
    f.link.emit(P.T.FILE_CHUNK, { id: 'f1', seq: 0, data: Buffer.from('a') }, route);
    f.link.emit(P.T.FILE_END, { id: 'f1', sha256: digest(Buffer.from('a')) }, route);
    await until(() => f.sent.some((m) => m.t === P.T.FILE_DONE && m.id === 'f1'));
    assert.ok(fs.existsSync(path.join(f.dir, 'album', 'one.jpg')));
  });

  test(`${label}: a backup with no authenticated device is refused`, async (t) => {
    const f = fixture(t, Receiver);
    const route = {};
    f.link.id = undefined; // no id, no current session: the identity is empty
    f.link.outbound = () => route;
    f.recv.expectBackup('bk', path.join(f.dir, 'album'), { deviceId: 'phone', conn: route });
    f.link.emit(P.T.FILE_OFFER, { id: 'f1', name: 'one.jpg', size: 1, drop: 'backup', batch: 'bk', count: 1, bytes: 1 }, route);
    await tick();
    assert.ok(f.sent.some((m) => m.t === P.T.FILE_REFUSE && m.id === 'f1' && m.why === 'not_allowed'));
    assert.equal(f.recv.batches.size, 0);
  });

  test(`${label}: backup bytes from another ingress socket are not written`, async (t) => {
    const f = fixture(t, Receiver);
    const route = {}, other = {};
    const backup = [];
    // Linux Mesh's scoped link names the authenticated socket screenSocket(), not outbound().
    if (Receiver === LinuxFileRecv) f.link.screenSocket = () => route;
    else f.link.outbound = () => route;
    f.recv.onBackupProgress = (b) => backup.push(b.got);
    f.recv.expectBackup('bk', path.join(f.dir, 'album'), { deviceId: 'pc', conn: route });
    f.link.emit(P.T.FILE_OFFER, { id: 'f1', name: 'one.jpg', size: 3, drop: 'backup', batch: 'bk', count: 1, bytes: 3 }, route);
    f.link.emit(P.T.FILE_CHUNK, { id: 'f1', seq: 0, data: Buffer.from('a') }, other); // not the owner socket
    f.link.emit(P.T.FILE_CHUNK, { id: 'f1', seq: 0, data: Buffer.from('a') }, route);
    await tick();
    assert.deepEqual(backup, [1], 'only the owner socket reports');
    assert.equal(f.recv.bfiles.get('f1').got, 1, 'and only it wrote a byte');
  });

  test(`${label}: a backup request takes exactly one file`, async (t) => {
    const f = fixture(t, Receiver);
    const route = {};
    f.link.outbound = () => route;
    f.recv.expectBackup('bk', path.join(f.dir, 'album'), { deviceId: 'pc', conn: route });
    f.link.emit(P.T.FILE_OFFER, { id: 'f1', name: 'one.jpg', size: 1, drop: 'backup', batch: 'bk', count: 3, bytes: 3 }, route);
    await tick();
    assert.ok(f.sent.some((m) => m.t === P.T.FILE_REFUSE && m.id === 'f1' && m.why === 'bad_message'));
    assert.equal(f.recv.batches.size, 0);
  });

  test(`${label}: retireBackup withdraws exactly its pending or active request`, async (t) => {
    const f = fixture(t, Receiver);
    const route = {};
    const done = [];
    f.link.outbound = () => route;
    f.recv.onBackup = (b) => done.push(b.batch);
    f.recv.expectBackup('pending', path.join(f.dir, 'album'), { deviceId: 'pc', conn: route });
    assert.equal(f.recv.retireBackup('pending'), true);
    f.link.emit(P.T.FILE_OFFER, { id: 'f1', name: 'one.jpg', size: 1, drop: 'backup', batch: 'pending', count: 1, bytes: 1 }, route);
    assert.ok(f.sent.some((m) => m.t === P.T.FILE_REFUSE && m.id === 'f1'), 'the pending request is gone');
    f.recv.expectBackup('active', path.join(f.dir, 'album'), { deviceId: 'pc', conn: route });
    f.recv.expectBackup('other', path.join(f.dir, 'album'), { deviceId: 'pc', conn: route });
    f.link.emit(P.T.FILE_OFFER, { id: 'f2', name: 'two.jpg', size: 2, drop: 'backup', batch: 'active', count: 1, bytes: 2 }, route);
    f.link.emit(P.T.FILE_OFFER, { id: 'f3', name: 'three.jpg', size: 2, drop: 'backup', batch: 'other', count: 1, bytes: 2 }, route);
    f.link.emit(P.T.FILE_CHUNK, { id: 'f2', seq: 0, data: Buffer.from('a') }, route);
    assert.equal(f.recv.retireBackup('active'), true);
    assert.equal(f.recv.batches.has('active'), false);
    assert.equal(f.recv.bfiles.has('f2'), false);
    assert.equal(f.recv.batches.has('other'), true, 'another request is untouched');
    assert.deepEqual(done, [], 'a retired request does not complete');
    assert.equal(f.recv.retireBackup('active'), false);
  });

  test(`${label}: a Direct guest continues a paused batch in the same folder`, async (t) => {
    const f = fixture(t, Receiver);
    f.link.id = undefined;
    const batch = { drop: 'send', batch: 'old', count: 2 };
    f.offer('first', 'a.txt', 1, { ...batch, rel: 'Photos/a.txt' });
    f.offer('second', 'b.txt', 1, { ...batch, rel: 'Photos/b.txt' });
    f.chunk('first', Buffer.from('a'));
    f.end('first', Buffer.from('a'));
    await until(() => f.sent.some((m) => m.t === P.T.FILE_DONE && m.id === 'first'));
    f.link.emit(P.T.FILE_CANCEL, { id: 'second', pause: true });
    offerCont(f, { rel: 'Photos/b.txt', size: 1 });
    f.chunk('next', Buffer.from('b'));
    f.end('next', Buffer.from('b'));
    await until(() => f.sent.some((m) => m.t === P.T.FILES_DONE && m.batch === 'b2'));
    assert.deepEqual(fs.readdirSync(path.join(f.dir, 'Photos')).sort(), ['a.txt', 'b.txt']);
    assert.equal(fs.existsSync(path.join(f.dir, 'Photos 2')), false);
  });

  test(`${label}: chunk fallback after fx2 targets a resumed file writes at the agreed offset`, async (t) => {
    const f = fixture(t, Receiver);
    const off = plan(SIZE4)[1].off;
    const source = Buffer.alloc(SIZE4, 42);
    source.fill(7, 0, off);
    const prefix = source.subarray(0, off);
    const { rec, tmp } = keepPartial(f, { hashes: [digest(prefix)] });
    rec.hash.update(prefix);
    offerCont(f);
    const target = f.fx2.target('next', SIZE4);
    const kept = f.recv.bfiles.get('next');
    await until(() => kept.resumeWaiters?.length);
    assert.equal(kept.resumeWaiters?.length, 1);
    f.link.emit(P.T.FILE_RESUME, { id: 'next', off });
    assert.deepEqual(await target, { path: tmp, have: [digest(prefix)] });
    f.fx2.untarget('next'); // fx2 ended before the first range made progress
    f.link.emit(P.T.FILE_CHUNK, { id: 'next', seq: 0, off, data: source.subarray(off) });
    f.end('next', source);
    await until(() => f.sent.some((m) => m.t === P.T.FILE_DONE && m.id === 'next'));
    assert.equal(f.sent.find((m) => m.t === P.T.FILE_DONE && m.id === 'next')?.ok, true);
    assert.equal(Buffer.compare(fs.readFileSync(rec.final), source), 0, 'placed bytes match the source');
  });

  test(`${label}: a proposed file that finishes over fx2 is not failed`, async (t) => {
    const f = fixture(t, Receiver);
    keepPartial(f);
    offerCont(f);
    const kept = f.recv.bfiles.get('next');
    fs.truncateSync(kept.tmp, SIZE4); // the fx2 engine truncated it to its full size up front
    Object.assign(kept, { fx2: true, got: SIZE4, verified: true }); // the engine adopted every range
    f.link.emit(P.T.FILE_END, { id: 'next', sha256: '' });
    await until(() => f.sent.some((m) => m.t === P.T.FILE_DONE && m.id === 'next'));
    assert.equal(f.sent.find((m) => m.t === P.T.FILE_DONE && m.id === 'next').ok, true);
    assert.equal(fs.statSync(path.join(f.dir, 'a.bin')).size, SIZE4);
  });

  test(`${label}: a resumed batch file that finishes over fx2 counts its size once`, async (t) => {
    const f = fixture(t, Receiver);
    const { rec, tmp } = keepPartial(f);
    offerCont(f);
    f.link.emit(P.T.FILE_RESUME, { id: 'next', off: rec.off });
    assert.deepEqual(await f.fx2.target('next', SIZE4), { path: tmp, have: rec.hashes });
    fs.truncateSync(tmp, SIZE4); // stand in for the engine writing the remaining ranges
    f.fx2.adopt('next');
    await until(() => f.sent.some((m) => m.t === P.T.FILE_DONE && m.id === 'next'));
    assert.equal(f.sent.find((m) => m.t === P.T.FILE_DONE && m.id === 'next')?.ok, true);
    assert.equal(fs.statSync(rec.final).size, SIZE4);
  });

  test(`${label}: an fx2 partial records the ranges the engine wrote`, async (t) => {
    const f = fixture(t, Receiver);
    const ranges = plan(SIZE4);
    const tmp = path.join(f.dir, 'fx2.part');
    fs.writeFileSync(tmp, Buffer.alloc(SIZE4)); // the engine truncated it to its full size up front
    const h0 = H('range 0');
    const bfile = { id: 'p', batch: 'b', rel: 'p.bin', size: SIZE4, tmp, final: path.join(f.dir, 'p.bin'), got: 1, seq: 0, hash: crypto.createHash('sha256'), out: null, fx2: true, rangeHashes: [h0] };
    const rec = f.recv._partialRecord(bfile, { batch: 'b', from: 'pc' });
    assert.ok(rec, 'a record even though the tmp is full length');
    assert.equal(rec.k, 1);
    assert.deepEqual(rec.hashes, [h0]);
    assert.equal(rec.off, ranges[1].off);
  });

  test(`${label}: file.resume is taken only from the connection that holds the transfer`, async (t) => {
    const f = fixture(t, Receiver);
    const { ranges } = keepPartial(f);
    offerCont(f);
    const kept = f.recv.bfiles.get('next');
    const owner = {};
    f.recv.batches.get('b2').conn = owner;
    f.link.emit(P.T.FILE_RESUME, { id: 'next', off: ranges[1].off }, {});
    assert.notEqual(kept.resumeOk, true, 'another connection is ignored');
    f.link.emit(P.T.FILE_RESUME, { id: 'next', off: ranges[1].off }, owner);
    assert.equal(kept.resumeOk, true);
    assert.equal(kept.base, ranges[1].off);
  });
}
