// TwinDesk — GPL-3.0, see LICENSE.
// Run with: node --test mac/test/photo-save-as.test.js
'use strict';

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');
const { EventEmitter } = require('node:events');
const { test } = require('node:test');
const { T, OS } = require('../../shared/protocol.js');
const { PhoneHub } = require('../../shared/phonehub.js');
const { Hub } = require('../mesh/hub.js');
const { Peer: MeshPeer } = require('../mesh/peer.js');
const { Peer: DirectPeer } = require('../peer.js');
const { action } = require('../photo-save-as.js');

const electron = {
  app: { getPath() { throw new Error('expected the test folder'); } },
  dialog: {},
  shell: { showItemInFolder() { throw new Error('test has reveal off'); } },
};
const load = Module._load;
Module._load = function (id, ...args) {
  return id === 'electron' ? electron : load.call(this, id, ...args);
};
const { Drop } = require('../drop.js');
const { FileSend } = require('../filesend.js');
const { DropSet } = require('../mesh/dropset.js');
test.after(() => { Module._load = load; });
// This fixture exercises the production routes with in-memory sockets and no file or input engines.
process.env.TWINDESK_NO_FX2 = '1';
process.env.TWINDESK_NO_IL = '1';

const bytes = Buffer.from('original photo bytes');
const end = { t: T.FILE_END, id: 'file', sha256: crypto.createHash('sha256').update(bytes).digest('hex') };
const chunk = { t: T.FILE_CHUNK, id: 'file', seq: 0, data: bytes.toString('base64') };
const socket = () => ({ readyState: 1, id: crypto.randomUUID() });

function setup(t, mesh, transport = 'ip', phoneOS = OS.ANDROID) {
  const dir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'td-photo-save-as-'));
  t.after(() => fs.rmSync(dir, { force: true, recursive: true }));
  const sent = [];
  const policies = [];
  const routes = new Map();
  const ctx = { authed: true, deviceId: 'phone', pairId: 'pair-old', name: 'Phone', os: phoneOS, transport, ws: socket(), alt: socket() };
  const host = Object.assign(new EventEmitter(), {
    clients: new Map(),
    https: new EventEmitter(),
    socketFor: (c) => c.ws,
    setPrimary() {},
    send(c, m) {
      if (m.t === T.HUB_POLICY) policies.push(this.socketFor(c));
      sent.push(m);
      routes.set(m, this.socketFor(c));
      this.emit('sent', m);
    },
  });
  const links = Object.assign(new EventEmitter(), { list: () => [], bindServer() {} });
  const hub = mesh ? new Hub({ device: { id: 'mac' }, links, mesh: null, server: host }) : null;
  const server = hub ? new MeshPeer(hub.facade, host)
    : new DirectPeer(host, Object.assign(new EventEmitter(), { poke() {} }));
  const settings = { hub: { media: true }, files: { folder: dir, acceptDrops: false, reveal: false } };
  const receiver = mesh
    ? new DropSet({ hub, server: host, make: peer => new Drop({ server: peer, helper: new EventEmitter(), getSettings: () => settings }) })
    : new Drop({ server, helper: new EventEmitter(), getSettings: () => settings });
  const phone = new PhoneHub({ server, getSettings: () => settings, save() {},
    savePhotoAs: action(receiver, () => ({ isDestroyed: () => false }), (s) => s) });
  host.current = ctx;
  host.emit('client', ctx);
  const drop = mesh ? receiver.byId.get(ctx.deviceId) : receiver;
  phone.on('change', () => receiver.checkPhotoSave());
  const data = [];
  phone.on('data', (m) => data.push(m));
  const receive = (m, ws = ctx.ws) => host.emit('message', m, ctx, ws);
  const move = (transport) => {
    ctx.alt = ctx.ws;
    ctx.ws = socket();
    ctx.transport = transport;
    host.emit('transport', ctx);
  };
  const close = () => {
    ctx.released = true;
    host.current = null;
    host.emit('closed', ctx);
  };
  const listing = { t: T.MEDIA_LIST, items: [{ id: 'i123', name: '../bad\n:name.jpg' }] };
  const enable = () => {
    receive({ t: T.HUB_STATE, media: { perm: 'ok', saveAs: true } });
    receive(listing);
  };
  const click = (key = data.at(-1)?.saveKey) => phone.act({ do: 'savePhotoAs', ...listing.items[0], key });
  const requests = () => sent.filter((m) => m.t === T.MEDIA_SAVE_AS);
  const target = path.join(dir, 'picked.jpg');
  const offer = (batch, extra = {}, ws = ctx.ws) => receive({
    t: T.FILE_OFFER, id: 'file', count: 1, index: 0, drop: 'photo-save-as', batch, size: bytes.length,
    name: 'sender.jpg', rel: 'sender.jpg', ...extra,
  }, ws);
  const flush = async () => {
    const f = drop.active.get('file');
    if (f) await f.q;
    await new Promise((resolve) => setImmediate(resolve));
  };
  return { dir, ctx, host, settings, drop, receiver, hub, phone, receive, move, close, enable, click, requests, target, offer, flush, sent, policies, routes };
}

test('Save As publishes only the verified single photo on its direct or selected mesh route', async (t) => {
  for (const mesh of [false, true]) {
    const s = setup(t, mesh, 'ble');
    const { ctx, sent, target } = s;
    const ble = ctx.ws;
    assert.equal(s.phone.photoSavePeer, null);
    s.move('ip');
    assert.deepEqual(s.policies, [ble, ctx.ws], 'IP receives policy even before a BLE capability reply');
    s.receive({ t: T.HUB_STATE, media: { perm: 'ok', saveAs: true } }, ble);
    assert.equal(s.phone.view.photoSaveKey, '', 'a fallback cannot advertise capability');
    fs.writeFileSync(target, 'previous');
    electron.dialog.showSaveDialog = (_, options) => {
      assert.equal(options.defaultPath, path.join(s.dir, 'bad__name.jpg'));
      return { filePath: target };
    };
    electron.dialog.showMessageBox = () => ({ response: 1 });
    s.receive({ t: T.HUB_STATE, media: { perm: 'ok' } });
    assert.equal(await s.click(), false, 'old Android keeps ordinary Save');
    s.enable();
    assert.equal(await s.click(), true);
    const [request] = s.requests();
    assert.equal(request.id, 'i123');
    assert.match(request.batch, /^[0-9a-f-]{36}$/);
    s.offer(request.batch, { drop: 'send', id: 'other' });
    s.offer(request.batch, {}, ctx.alt);
    s.offer('wrong-batch', { id: 'wrong' });
    s.offer(request.batch, { id: '' });
    assert(sent.some((m) => m.t === T.FILE_REFUSE && m.id === ''));
    assert.equal(s.drop.active.size, 0);
    assert.deepEqual(fs.readdirSync(s.dir), ['picked.jpg'], 'invalid offers create no staging file');
    assert.equal(s.drop.asked.open, null);
    s.offer(request.batch);
    assert(sent.some((m) => m.t === T.FILE_ACCEPT && m.id === 'file'));
    s.receive(chunk, ctx.alt);
    s.receive(chunk);
    s.receive(end, ctx.alt);
    await s.flush();
    assert.equal(fs.readFileSync(target, 'utf8'), 'previous');
    s.receive(end);
    await s.flush();
    assert.deepEqual(fs.readFileSync(target), bytes);
    assert.deepEqual(fs.readdirSync(s.dir), ['picked.jpg']);
    assert(sent.some((m) => m.t === T.FILES_DONE && m.batch === request.batch && m.ok));
    assert.equal(s.settings.files.folder, s.dir);
  }
});

test('an iPhone peer publishes Save As to the chosen destination in direct and mesh modes', async (t) => {
  for (const mesh of [false, true]) {
    const s = setup(t, mesh, 'ip', OS.IOS);
    s.enable();
    assert.ok(s.phone.view.photoSaveKey, 'an iPhone with Photos on and saveAs gets a Save As key');
    assert.equal(s.phone.state.media.trash, false, 'iOS never exposes Trash');
    electron.dialog.showSaveDialog = () => ({ filePath: s.target });
    assert.equal(await s.click(), true);
    const [request] = s.requests();
    assert.equal(request.id, 'i123');
    s.offer(request.batch);
    s.receive(chunk);
    s.receive(end);
    await s.flush();
    assert.deepEqual(fs.readFileSync(s.target), bytes);
    assert(s.sent.some((m) => m.t === T.FILES_DONE && m.batch === request.batch && m.ok));
  }
});

test('cancel, socket replacement, and a newly occupied destination leave the file untouched', async (t) => {
  const s = setup(t, true);
  const { ctx, target } = s;
  s.enable();
  assert.equal(await s.receiver.savePhotoAs({ id: 'i123', route: { deviceId: 'unknown', conn: s.ctx.ws },
    live: () => true, choose: () => { throw new Error('an unknown owner must not open a save dialog'); } }), false);
  assert.equal(await s.receiver.savePhotoAs({ id: 'i123', route: { deviceId: 'phone', conn: socket() },
    live: () => true, choose: () => { throw new Error('a replaced socket must not open a save dialog'); } }), false);
  electron.dialog.showSaveDialog = () => ({ canceled: true });
  assert.equal(await s.click(), false);
  assert.equal(s.requests().length, 0);
  let closeDialog;
  electron.dialog.showSaveDialog = () => new Promise((resolve) => { closeDialog = resolve; });
  const oldKey = s.phone.view.photoSaveKey;
  const waiting = s.click();
  const old = ctx.ws;
  s.move('ip'); // The host event runs Session -> Hub._stateOf -> route.onState with transport still IP.
  s.host.emit('transport', ctx); // e.g. the fallback closed, but the outbound route stayed the same
  assert.deepEqual(s.policies, [old, ctx.ws], 'each outbound socket receives one policy');
  assert.equal(s.phone.view.photoSaveKey, '', 'moving sockets clears the old key immediately');
  s.enable();
  const newKey = s.phone.view.photoSaveKey;
  assert.ok(newKey && newKey !== oldKey);
  s.receive({ t: T.HUB_STATE, media: { perm: 'ask' } }, old);
  assert.equal(s.phone.view.photoSaveKey, newKey, 'late fallback state cannot revoke the outbound capability');
  s.enable();
  assert.equal(s.phone.view.photoSaveKey, newKey, 'a repeated state keeps the outbound key');
  closeDialog({ filePath: target });
  assert.equal(await waiting, false);
  assert.equal(await s.click(oldKey), false);
  assert.equal(s.requests().length, 0);

  electron.dialog.showSaveDialog = () => ({ filePath: target });
  assert.equal(await s.click(), true);
  s.offer(s.requests().at(-1).batch);
  s.receive(chunk);
  fs.writeFileSync(target, 'appeared meanwhile');
  s.receive(end);
  await s.flush();
  assert.equal(fs.readFileSync(target, 'utf8'), 'appeared meanwhile');
  assert.equal(s.drop.recent[0].ok, false);

  electron.dialog.showMessageBox = () => ({ response: 0 });
  assert.equal(await s.click(), false);
  assert.equal(s.requests().length, 1, 'declining replacement sends no request');
  electron.dialog.showMessageBox = () => ({ response: 1 });
  assert.equal(await s.click(), true);
  s.offer(s.requests().at(-1).batch);
  s.receive(chunk);
  s.receive(end);
  const writing = s.drop.active.get('file').q;
  s.close();
  await writing;
  await s.flush();
  assert.equal(fs.readFileSync(target, 'utf8'), 'appeared meanwhile');
  assert.deepEqual(fs.readdirSync(s.dir), ['picked.jpg']);
  assert.equal(s.drop.recent[0].ok, false);
});

function batchDone(s) {
  return new Promise(resolve => s.drop.once('batch', resolve));
}

function receiveFile(s, id, { data = bytes, valid = true } = {}) {
  const done = new Promise(resolve => {
    const sent = (m) => {
      if (m.t !== T.FILE_DONE || m.id !== id) return;
      s.host.off('sent', sent);
      resolve(m);
    };
    s.host.on('sent', sent);
  });
  s.receive({ ...chunk, id, data: data.toString('base64') });
  s.receive({ ...end, id, sha256: valid ? crypto.createHash('sha256').update(data).digest('hex') : '' });
  return done;
}

function senderFor(t, s) {
  const sent = [];
  const server = Object.assign(new EventEmitter(), {
    current: { name: 'Receiver', ws: { readyState: 1, OPEN: 1, bufferedAmount: 0 } },
    sendToClient(m) {
      sent.push(m);
      s.receive(m);
      return true;
    },
  });
  s.host.on('sent', m => server.emit(`t:${m.t}`, m, server.current)); // the reply comes from the authenticated session
  const source = fs.mkdtempSync(path.join(os.tmpdir(), 'td-send-source-'));
  t.after(() => fs.rmSync(source, { recursive: true, force: true }));
  return { sender: new FileSend(server, () => s.settings), sent, source };
}

test('an unreadable planned source fails only that file and delivers its sibling', { timeout: 5000 }, async (t) => {
  const s = setup(t, false);
  s.settings.files.acceptDrops = true;
  const { sender, sent, source } = senderFor(t, s);
  const unreadable = path.join(source, 'gone.txt');
  const healthy = path.join(source, 'healthy.txt');
  fs.writeFileSync(unreadable, 'planned bytes');
  fs.writeFileSync(healthy, bytes);
  s.host.on('sent', m => {
    const offer = sent.find(offer => offer.t === T.FILE_OFFER && offer.id === m.id);
    if (m.t === T.FILE_ACCEPT && offer?.name === 'gone.txt') fs.unlinkSync(unreadable);
  });

  const complete = batchDone(s);
  const { batch } = sender.sendBatch([unreadable, healthy], 'send');
  const result = await complete;
  const missing = sent.find(m => m.t === T.FILE_OFFER && m.name === 'gone.txt');
  assert.deepEqual(sent.filter(m => m.t === T.FILE_CANCEL), [{ t: T.FILE_CANCEL, id: missing.id }]);
  assert.equal(result.ok, false);
  assert.equal(result.files, 1);
  assert.deepEqual(result.placed, [path.join(s.dir, 'healthy.txt')]);
  assert.deepEqual(fs.readFileSync(result.placed[0]), bytes);
  assert.equal(fs.existsSync(path.join(s.dir, 'gone.txt')), false);
  assert.deepEqual(s.sent.filter(m => m.t === T.FILES_DONE).map(m => [m.batch, m.ok, m.files, m.cancelled]), [[batch, false, 1, undefined]]);
});

test('sender Cancel at 100% retires the batch during final receipt checks', { timeout: 5000 }, async (t) => {
  const s = setup(t, false);
  const { sender, sent, source } = senderFor(t, s);
  const reveal = t.mock.method(electron.shell, 'showItemInFolder', () => {});
  const clipboard = t.mock.method(require('../../shared/pastefiles.js'), 'toClipboard', async () => {});
  Object.assign(s.settings.files, { acceptDrops: true, reveal: true, clipReceived: true });
  const sourceFile = path.join(source, 'delivered.txt');
  const final = path.join(s.dir, 'delivered.txt');
  fs.writeFileSync(sourceFile, bytes);

  const entered = Promise.withResolvers();
  const blocked = Promise.withResolvers();
  t.after(blocked.resolve);
  const lstat = fs.promises.lstat;
  let reads = 0;
  t.mock.method(fs.promises, 'lstat', async (file, ...args) => {
    const stat = await lstat(file, ...args);
    if (file === final && ++reads === 2) {
      entered.resolve();
      await blocked.promise;
    }
    return stat;
  });
  const completeBatch = s.drop._completeBatch.bind(s.drop);
  let finishing;
  t.mock.method(s.drop, '_completeBatch', (...args) => (finishing = completeBatch(...args)));
  const published = t.mock.fn();
  s.drop.on('batch', published);
  const { batch } = sender.sendBatch([sourceFile], 'send');
  await entered.promise;
  assert.equal(sender.outgoing.size, 0);
  assert.equal(sender.view.outBatches[0].canPause, false);
  assert.equal(sender.pause(batch), false);
  assert.deepEqual(sender.view.outBatches.map(b => [b.id, b.sent, b.bytes]), [[batch, bytes.length, bytes.length]]);

  sender.cancelSending();
  await finishing;
  const offer = sent.find(m => m.t === T.FILE_OFFER);
  assert.deepEqual(sent.filter(m => m.t === T.FILE_CANCEL), [{ t: T.FILE_CANCEL, id: offer.id, batch }]);
  assert.deepEqual(s.sent.filter(m => m.t === T.FILES_DONE), [{ t: T.FILES_DONE, batch, ok: false, files: 1, cancelled: true }]);
  assert.equal(sender.batches.size, 0);
  assert.equal(sender.recent[0].error, 'cancelled');
  assert.deepEqual(fs.readFileSync(final), bytes);
  assert.deepEqual(s.drop.recent, []);
  assert.equal(published.mock.callCount(), 0);
  assert.equal(reveal.mock.callCount(), 0);
  assert.equal(clipboard.mock.callCount(), 0);
  blocked.resolve();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(published.mock.callCount(), 0);
});

test('partial batches keep a complete folder and publish only verified leaves of an incomplete folder', async (t) => {
  const s = setup(t, false);
  const reveal = t.mock.method(electron.shell, 'showItemInFolder', () => {});
  const clipboard = t.mock.method(require('../../shared/pastefiles.js'), 'toClipboard', async () => {});
  Object.assign(s.settings.files, { acceptDrops: true, reveal: true, clipReceived: true });
  const completed = batchDone(s);
  const files = {
    note: 'Project/notes.txt',
    design: 'Project/Specs/design.txt',
    claimed: 'claimed.jpg',
    sibling: 'Incomplete/sibling.jpg',
    missing: 'Incomplete/missing.jpg',
  };
  for (const [id, rel] of Object.entries(files)) s.offer('partial', { id, drop: 'send', count: 5, rel });
  const claimed = path.join(s.dir, files.claimed);
  fs.writeFileSync(claimed, 'a local file');
  for (const id of Object.keys(files)) {
    const ack = await receiveFile(s, id, { valid: id !== 'missing' });
    assert.equal(ack.ok, id !== 'claimed' && id !== 'missing');
  }
  const batch = await completed;
  const project = path.join(s.dir, 'Project');
  const sibling = path.join(s.dir, files.sibling);
  assert.equal(batch.ok, false);
  assert.deepEqual(batch.placed, [project, sibling]);
  assert.equal(s.drop.recent[0].path, project);
  assert.deepEqual(reveal.mock.calls.map(c => c.arguments), [[project]]);
  assert.deepEqual(clipboard.mock.calls.map(c => c.arguments), [[[project, sibling]]]);
  assert.equal(fs.readFileSync(claimed, 'utf8'), 'a local file');
  for (const id of ['note', 'design', 'sibling']) assert.deepEqual(fs.readFileSync(path.join(s.dir, files[id])), bytes);
  assert.deepEqual(fs.readdirSync(path.join(s.dir, 'Incomplete')), ['sibling.jpg']);
  await s.drop.reveal(0);
  fs.appendFileSync(path.join(s.dir, files.design), 'edited after publication');
  await s.drop.reveal(0);
  assert.deepEqual(reveal.mock.calls.map(c => c.arguments), [[project], [project]]);
});

test('pending equivalent names through directory aliases reserve independent paths', async (t) => {
  const cases = [
    { names: ['caf\u00e9.jpg', 'cafe\u0301.jpg'], expected: 'cafe\u0301 2.jpg', normalized: true },
    { names: ['save.jpg', '\u017fave.jpg'], expected: '\u017fave 2.jpg' },
    { names: ['save', '\u017fave'], expected: '\u017fave 2', folder: true },
  ];
  for (const { names, expected, folder, normalized } of cases) {
    const a = setup(t, false);
    const b = setup(t, false);
    const alias = path.join(b.dir, 'alias');
    fs.symlinkSync(a.dir, alias, 'dir');
    Object.assign(a.settings.files, { acceptDrops: true });
    Object.assign(b.settings.files, { acceptDrops: true, folder: alias });
    const probe = path.join(b.dir, names[0]);
    fs.writeFileSync(probe, 'fixture');
    const equivalent = fs.existsSync(path.join(b.dir, names[1]));
    fs.unlinkSync(probe);
    const completed = [a, b].map(batchDone);
    a.offer('a', { drop: 'send', rel: names[0] });
    if (!folder && (equivalent || normalized)) {
      a.enable();
      electron.dialog.showSaveDialog = () => ({ filePath: path.join(alias, names[1]) });
      assert.equal(await a.click(), true);
      const [save] = a.requests();
      a.offer(save.batch, { id: 'selected' });
      assert.equal(a.sent.some(m => m.t === T.FILE_ACCEPT && m.id === 'selected'), false);
      assert.equal(a.sent.find(m => m.t === T.FILES_DONE && m.batch === save.batch)?.ok, false);
    }
    const other = Buffer.from('second fixture image');
    b.offer('b', { drop: 'send', rel: folder ? path.join(names[1], 'design.txt') : names[1], size: other.length });
    await Promise.all([receiveFile(a, 'file'), receiveFile(b, 'file', { data: other })]);
    const [first, second] = await Promise.all(completed);
    const secondPath = path.join(alias, equivalent || normalized ? expected : names[1]);
    assert.ok(first.ok && second.ok);
    assert.deepEqual(first.placed, [path.join(a.dir, names[0])]);
    assert.deepEqual(second.placed, [secondPath]);
    assert.deepEqual(fs.readFileSync(first.placed[0]), bytes);
    assert.deepEqual(fs.readFileSync(folder ? path.join(secondPath, 'design.txt') : secondPath), other);
    assert.equal(fs.readdirSync(a.dir).length, 2, 'reservations leave no staging folders');
  }

  const s = setup(t, true);
  s.enable();
  s.settings.files.acceptDrops = true;
  electron.dialog.showSaveDialog = () => ({ filePath: s.target });
  assert.equal(await s.click(), true);
  const [save] = s.requests();
  s.offer(save.batch);
  const received = batchDone(s);
  s.offer('ordinary', { id: 'ordinary', drop: 'send', rel: path.basename(s.target) });
  assert.equal((await receiveFile(s, 'ordinary')).ok, true);
  assert.deepEqual((await received).placed, [path.join(s.dir, 'picked 2.jpg')]);
  assert.equal((await receiveFile(s, 'file')).ok, true);
  assert.deepEqual(fs.readFileSync(s.target), bytes);

  const stem = '界'.repeat(81);
  const name = `${stem}.txt`;
  for (let i = 1; i <= 10000; i++) {
    fs.writeFileSync(path.join(s.dir, i === 1 ? name : `${stem} ${i}.txt`), 'existing');
  }
  const crowded = batchDone(s);
  s.offer('crowded', { id: 'crowded', drop: 'send', rel: name });
  assert.equal((await receiveFile(s, 'crowded')).ok, true);
  const [final] = (await crowded).placed;
  assert.match(path.basename(final), /^界+ [0-9a-f]{16}\.txt$/);
  assert.ok(Buffer.byteLength(path.basename(final)) <= 255);
  assert.deepEqual(fs.readFileSync(final), bytes);
  assert.equal(fs.readFileSync(path.join(s.dir, name), 'utf8'), 'existing');
});

test('Send files continuation publishes earlier receipts only with a verified current success', async (t) => {
  const s = setup(t, false);
  const reveal = t.mock.method(electron.shell, 'showItemInFolder', () => {});
  const clipboard = t.mock.method(require('../../shared/pastefiles.js'), 'toClipboard', async () => {});
  Object.assign(s.settings.files, { acceptDrops: true, reveal: true, clipReceived: true });

  s.settings.files.acceptDrops = false;
  assert.equal(s.drop.allowAsked(s.drop.server.current), true);
  s.offer('original', { id: 'first', drop: 'send', count: 3, rel: 'Project/first.jpg' });
  s.offer('original', { id: 'next', drop: 'send', count: 3, rel: 'Project/next.jpg' });
  s.offer('original', { id: 'more', drop: 'send', count: 3, rel: 'Project/more.jpg' });
  assert.equal((await receiveFile(s, 'first')).ok, true);
  const pause = t.mock.method(s.drop, '_completeBatch');
  s.receive({ t: T.FILE_CANCEL, id: 'next', pause: true });
  s.receive({ t: T.FILE_CANCEL, id: 'more', pause: true });
  assert.equal(pause.mock.callCount(), 1);
  await pause.mock.calls[0].result;
  assert.equal(s.drop.recent[0].path, path.join(s.dir, 'Project', 'first.jpg'));
  assert.equal(s.sent.some(m => m.t === T.FILES_DONE && m.batch === 'original'), false);

  const failed = batchDone(s);
  s.offer('failed-retry', { id: 'bad', drop: 'send', rel: 'Project/next.jpg', cont: 'original' });
  assert.equal((await receiveFile(s, 'bad', { valid: false })).ok, false);
  assert.deepEqual((await failed).placed, []);
  assert.equal(s.drop.recent[0].ok, false);
  assert.equal(s.drop.recent[0].path, null);
  assert.equal(reveal.mock.callCount(), 0);
  assert.equal(clipboard.mock.callCount(), 0);

  const invalidated = batchDone(s);
  s.offer('invalidated-retry', { id: 'vanished', drop: 'send', rel: 'Project/next.jpg', cont: 'original', count: 2 });
  s.offer('invalidated-retry', { id: 'rejected', drop: 'send', rel: 'rejected.jpg', cont: 'original', count: 2 });
  s.host.on('sent', (m) => {
    if (m.t === T.FILE_DONE && m.id === 'vanished' && m.ok) fs.unlinkSync(path.join(s.dir, 'Project', 'next.jpg'));
  });
  assert.equal((await receiveFile(s, 'vanished')).ok, true);
  assert.equal((await receiveFile(s, 'rejected', { valid: false })).ok, false);
  assert.deepEqual((await invalidated).placed, []);
  assert.equal(s.drop.recent[0].ok, false);
  assert.equal(reveal.mock.callCount(), 0);
  assert.equal(clipboard.mock.callCount(), 0);

  const succeeded = batchDone(s);
  const newBytes = Buffer.from('new photo bytes in retry');
  s.offer('good-retry', { id: 'good', drop: 'send', rel: 'Project/next.jpg', cont: 'original', size: newBytes.length });
  assert.equal((await receiveFile(s, 'good', { data: newBytes })).ok, true);
  const project = path.join(s.dir, 'Project');
  assert.deepEqual((await succeeded).placed, [project]);
  assert.deepEqual(fs.readFileSync(path.join(project, 'first.jpg')), bytes);
  assert.deepEqual(fs.readFileSync(path.join(project, 'next.jpg')), newBytes);
  assert.deepEqual(reveal.mock.calls.map(c => c.arguments), [[project]]);
  assert.deepEqual(clipboard.mock.calls.map(c => c.arguments), [[[project]]]);

  assert.equal(s.drop.allowAsked(s.drop.server.current), true);
  s.offer('end-pause', { id: 'done', drop: 'send', count: 2, rel: 'already-done.txt' });
  s.offer('end-pause', { id: 'stopped', drop: 'send', count: 2, rel: 'stopped.txt' });
  assert.equal((await receiveFile(s, 'done')).ok, true);
  const recent = [...s.drop.recent];
  s.receive({ t: T.FILE_CANCEL, id: 'stopped', pause: true });
  s.receive({ t: T.FILE_CANCEL, id: 'done', batch: 'end-pause' });
  await pause.mock.calls.at(-1).result;
  assert.deepEqual(s.sent.filter(m => m.t === T.FILES_DONE && m.batch === 'end-pause'),
    [{ t: T.FILES_DONE, batch: 'end-pause', ok: false, files: 1, cancelled: true }]);
  assert.deepEqual(s.drop.recent, recent);
  assert.equal(s.drop.asked.open, null);
  assert.equal(s.drop.kept.has('end-pause'), false);
});

test('an interrupted attempt stays retired through folder verification', { timeout: 5000 }, async (t) => {
  const reveal = t.mock.method(electron.shell, 'showItemInFolder', () => {});
  const clipboard = t.mock.method(require('../../shared/pastefiles.js'), 'toClipboard', async () => {});
  for (const interruption of ['disconnect', 'handoff', 'round trip', 'cancel', 'superseding Save', 'superseding expired Save', 'phone selection']) {
    const s = setup(t, interruption !== 'disconnect');
    Object.assign(s.settings.files, { acceptDrops: true, reveal: true, clipReceived: true });
    const project = path.join(s.dir, 'Project');
    const { promise: entered, resolve: start } = Promise.withResolvers();
    const { promise: blocked, resolve: release } = Promise.withResolvers();
    const readdir = fs.promises.readdir;
    const walk = t.mock.method(fs.promises, 'readdir', async (dir, ...args) => {
      if (dir === project) {
        start();
        await blocked;
      }
      return readdir(dir, ...args);
    });
    const completeBatch = s.drop._completeBatch.bind(s.drop);
    let finishing;
    t.mock.method(s.drop, '_completeBatch', (...args) => (finishing = completeBatch(...args)));
    let published = false;
    s.drop.on('batch', () => { published = true; });
    let selection;
    if (interruption.startsWith('superseding') || interruption === 'phone selection') {
      let phone = s.phone;
      if (interruption === 'phone selection') {
        const { PhoneDir } = require('../mesh/phones.js');
        const phones = new PhoneDir(s.hub, s.host);
        Object.defineProperty(phones, 'current', { get: () => phones.ctxOf(s.hub.selectedId) });
        selection = require('../../shared/phonehub-link.js').hubLink({
          phones, ctxOf: id => phones.ctxOf(id), sendTo: (id, msg) => s.hub.bus.send(id, msg), log() {},
        });
        selection.refresh();
        phone = new PhoneHub({ server: selection, getSettings: () => s.settings });
      }
      require('../../shared/asked-send.js').wireAsked(phone, s.receiver);
      s.settings.files.acceptDrops = false;
      assert.equal(phone.act({ do: 'send', msg: { t: T.MEDIA_SAVE, ids: ['first'] } }), true);
    }
    s.offer('verifying', { drop: 'send', rel: 'Project/design.txt' });
    assert.equal((await receiveFile(s, 'file')).ok, true);
    await entered;
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(s.drop.batches.get('verifying').finishing, true);
    assert.ok(s.drop.active.has('file'), 'the completed file remains cancellable');
    const original = s.ctx.ws;
    if (interruption === 'disconnect') s.close();
    else if (interruption === 'cancel') {
      s.receive({ t: T.FILE_CANCEL, id: 'file', batch: 'verifying' });
    } else if (interruption.startsWith('superseding')) {
      if (interruption === 'superseding expired Save') {
        const { until } = s.drop.asked.open;
        s.drop.asked.now = () => until;
        s.drop.asked.clear(); // the grant timer already fired, but the original socket is current
      }
      assert.equal(s.phone.act({ do: 'send', msg: { t: T.MEDIA_SAVE, ids: ['second'] } }), true);
    }
    else if (selection) {
      const other = { ...s.ctx, deviceId: 'other', name: 'Other', ws: socket(), alt: socket() };
      s.host.emit('client', other);
      s.hub.select(other.deviceId);
      selection.refresh();
      assert.equal(selection.id, other.deviceId);
      assert.equal(s.hub.sessions.get(s.ctx.deviceId).connected, true);
    } else s.move('ip');
    const continuation = s.ctx.ws;
    if (interruption === 'round trip') {
      [s.ctx.ws, s.ctx.alt] = [s.ctx.alt, s.ctx.ws];
      s.host.emit('transport', s.ctx);
      assert.equal(s.ctx.ws, original);
    }
    release();
    await finishing;
    walk.mock.restore();
    assert.equal(s.drop.batches.has('verifying'), false);
    assert.equal(s.drop.active.has('file'), false);
    const terminal = s.sent.filter(m => m.t === T.FILES_DONE);
    if (interruption === 'disconnect') assert.deepEqual(terminal, []);
    else {
      assert.equal(terminal.length, 1);
      assert.equal(terminal[0].batch, 'verifying');
      assert.equal(terminal[0].ok, false);
      assert.equal(s.routes.get(terminal[0]), continuation);
    }
    assert.equal(published, false);
    assert.deepEqual(s.drop.recent, []);
    assert.deepEqual(fs.readFileSync(path.join(project, 'design.txt')), bytes);
  }
  assert.equal(reveal.mock.callCount(), 0);
  assert.equal(clipboard.mock.callCount(), 0);
});

test('changes after enumeration publish only verified leaves and intact folders', { timeout: 5000 }, async (t) => {
  const s = setup(t, false);
  const reveal = t.mock.method(electron.shell, 'showItemInFolder', () => {});
  const clipboard = t.mock.method(require('../../shared/pastefiles.js'), 'toClipboard', async () => {});
  Object.assign(s.settings.files, { acceptDrops: true, reveal: true, clipReceived: true });
  const a = path.join(s.dir, 'First', 'Specs');
  const b = path.join(s.dir, 'Second');
  const entered = Promise.withResolvers();
  const blocked = Promise.withResolvers();
  const readdir = fs.promises.readdir;
  t.mock.method(fs.promises, 'readdir', async (dir, ...args) => {
    if (dir === b) {
      entered.resolve();
      await blocked.promise;
    }
    return readdir(dir, ...args);
  });
  const complete = batchDone(s);
  const files = { first: 'First/Specs/design.txt', edited: 'First/Specs/edited.txt', loose: 'loose.txt',
    inside: 'Changed/inside.txt', second: 'Second/notes.txt' };
  for (const [id, rel] of Object.entries(files)) {
    s.offer('folder-batch', { id, drop: 'send', count: Object.keys(files).length, rel });
    assert.equal((await receiveFile(s, id)).ok, true);
  }
  await entered.promise;
  fs.writeFileSync(path.join(a, 'personal.txt'), 'another app added this file');
  for (const id of ['edited', 'loose', 'inside']) fs.appendFileSync(path.join(s.dir, files[id]), 'edited in place');
  const lstatSync = t.mock.method(fs, 'lstatSync');
  const statSync = t.mock.method(fs, 'statSync');
  await new Promise(resolve => setImmediate(resolve));
  for (const stat of [lstatSync, statSync]) {
    assert.ok(!stat.mock.calls.some(c => String(c.arguments[0]).startsWith(s.dir)));
  }
  blocked.resolve();
  const expected = [path.join(a, 'design.txt'), b];
  assert.deepEqual((await complete).placed, expected);
  assert.equal(s.drop.recent[0].path, expected[0]);
  assert.deepEqual(reveal.mock.calls.map(c => c.arguments), [[expected[0]]]);
  assert.deepEqual(clipboard.mock.calls.map(c => c.arguments), [[expected]]);
});

test('publication rechecks late mutations without synchronous batch reads', { timeout: 5000 }, async (t) => {
  const s = setup(t, false);
  Object.assign(s.settings.files, { acceptDrops: true, reveal: true, clipReceived: true });
  const reveal = t.mock.method(electron.shell, 'showItemInFolder', () => {});
  const clipboard = t.mock.method(require('../../shared/pastefiles.js'), 'toClipboard', async () => {});
  const folder = path.join(s.dir, 'Project');
  const inside = path.join(folder, 'inside.txt');
  const loose = path.join(s.dir, 'loose.txt');
  const last = path.join(s.dir, 'last.txt');
  const entered = Promise.withResolvers();
  const held = Promise.withResolvers();
  t.after(held.resolve);
  const lstat = fs.promises.lstat;
  const checked = [];
  t.mock.method(fs.promises, 'lstat', async (file, ...args) => {
    if (file === last) {
      entered.resolve();
      await held.promise;
    }
    const stat = await lstat(file, ...args);
    checked.push(file);
    return stat;
  });
  const complete = batchDone(s);
  for (const [id, rel] of [['loose', 'loose.txt'], ['inside', 'Project/inside.txt'], ['last', 'last.txt']]) {
    s.offer('late-change', { id, drop: 'send', count: 3, rel });
    assert.equal((await receiveFile(s, id)).ok, true);
  }
  await entered.promise;
  assert.ok(checked.includes(loose));
  assert.equal(checked.filter(file => file === folder).length, 2, 'both folder stamps already returned');
  fs.appendFileSync(loose, 'locally edited');
  fs.writeFileSync(path.join(folder, 'personal.txt'), 'locally added');
  const syncReads = [t.mock.method(fs, 'lstatSync'), t.mock.method(fs, 'statSync'), t.mock.method(fs, 'readdirSync')];
  held.resolve();

  assert.deepEqual((await complete).placed, [inside, last]);
  assert.deepEqual(clipboard.mock.calls.map(c => c.arguments), [[[inside, last]]]);
  assert.equal(s.drop.recent[0].path, inside);
  fs.appendFileSync(inside, 'another local edit');
  await s.drop.reveal(0);
  assert.deepEqual(reveal.mock.calls.map(c => c.arguments), [[inside]]);
  for (const read of syncReads) {
    assert.deepEqual(read.mock.calls.filter(c => String(c.arguments[0]).startsWith(s.dir)).map(c => c.arguments[0]), []);
  }
});

test('verification times out with only one stat in flight and leaves no queued work', { timeout: 5000 }, async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const s = setup(t, false);
  s.settings.files.acceptDrops = true;
  const entered = Promise.withResolvers();
  const held = Promise.withResolvers();
  t.after(held.resolve);
  const lstat = fs.promises.lstat;
  let reads = 0;
  const stats = t.mock.method(fs.promises, 'lstat', async (...args) => {
    const stat = await lstat(...args);
    if (++reads === 4) { // first resample, after the initial stats of all three files
      entered.resolve();
      await held.promise;
    }
    return stat;
  });
  const finish = t.mock.method(s.drop, '_completeBatch');
  const publish = t.mock.fn();
  s.drop.on('batch', publish);
  for (const id of ['first', 'second', 'third']) {
    s.offer('timed', { id, drop: 'send', count: 3, rel: id + '.txt' });
    assert.equal((await receiveFile(s, id)).ok, true);
  }
  await entered.promise;
  assert.equal(stats.mock.callCount(), 4);
  t.mock.timers.tick(120000);
  await finish.mock.calls[0].result;
  assert.equal(s.drop.batches.size, 0);
  assert.deepEqual(s.sent.filter(m => m.t === T.FILES_DONE), [{ t: T.FILES_DONE, batch: 'timed', ok: false, files: 3 }]);
  held.resolve();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(stats.mock.callCount(), 4);
  assert.equal(publish.mock.callCount(), 0);
});

test('a quiet partly offered legacy batch expires while later healthy offers can finish', { timeout: 5000 }, async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const s = setup(t, false);
  s.settings.files.acceptDrops = true;
  s.offer('abandoned', { id: 'old', drop: 'send', count: 3, rel: 'abandoned.txt' });
  const abandoned = s.drop.batches.get('abandoned');
  assert.equal(abandoned.reserved.size, 1);
  s.receive({ t: T.FILE_CANCEL, id: 'old' });
  s.offer('healthy', { id: 'first', drop: 'send', count: 2, rel: 'first.txt' });
  assert.equal((await receiveFile(s, 'first')).ok, true);
  t.mock.timers.tick(119999);
  assert.equal(s.drop.batches.size, 2);
  s.offer('healthy', { id: 'second', drop: 'send', count: 2, rel: 'second.txt' });
  t.mock.timers.tick(1);
  assert.deepEqual([...s.drop.batches.keys()], ['healthy']);
  assert.equal(s.drop.active.has('old'), false);
  assert.equal(abandoned.reserved.size, 0);
  const complete = batchDone(s);
  assert.equal((await receiveFile(s, 'second')).ok, true);
  assert.equal((await complete).ok, true);
  assert.deepEqual(s.sent.filter(m => m.t === T.FILES_DONE).map(m => [m.batch, m.ok, m.cancelled]),
    [['abandoned', false, undefined], ['healthy', true, undefined]]);
});

test('real sender Pause during mixed verification saves the continuation before Resume', { timeout: 5000 }, async (t) => {
  const s = setup(t, false);
  const { sender, sent, source } = senderFor(t, s);
  s.settings.files.acceptDrops = true;
  const project = path.join(source, 'Project');
  fs.mkdirSync(project);
  const missing = path.join(project, 'missing.txt');
  const good = path.join(project, 'good.txt');
  const received = path.join(s.dir, 'Project', 'good.txt');
  fs.writeFileSync(missing, bytes);
  fs.writeFileSync(good, bytes);
  s.host.on('sent', m => {
    const offer = sent.find(offer => offer.t === T.FILE_OFFER && offer.id === m.id);
    if (m.t === T.FILE_ACCEPT && offer?.name === 'missing.txt' && !offer.cont) fs.unlinkSync(missing);
  });

  const entered = Promise.withResolvers();
  const held = Promise.withResolvers();
  t.after(held.resolve);
  const lstat = fs.promises.lstat;
  let blocked = false;
  t.mock.method(fs.promises, 'lstat', async (file, ...args) => {
    if (file === received && !blocked) {
      blocked = true;
      entered.resolve();
      await held.promise;
    }
    return lstat(file, ...args);
  });

  const { batch } = sender.sendBatch([project], 'send');
  await entered.promise;
  assert.equal(sender.outgoing.size, 0);
  assert.equal(sender.view.outBatches[0].canPause, true);
  assert.equal(sender.pause(batch), true);
  assert.equal(sent.at(-1).pause, true);
  assert.equal(sent.at(-1).batch, batch);
  assert.ok(s.drop.kept.has(batch));
  assert.equal(sender.outbox.view.length, 1);
  fs.writeFileSync(missing, bytes);
  const complete = batchDone(s);
  assert.equal(sender.resume(sender.outbox.view[0].id), true);
  held.resolve();
  const result = await complete;
  assert.deepEqual(result.placed, [path.join(s.dir, 'Project')]);
  assert.equal(result.ok, true);
  assert.equal(s.sent.some(m => m.t === T.FILES_DONE && m.batch === batch), false);
});

test('an explicit Save cannot adopt a new route during final placement', { timeout: 5000 }, async (t) => {
  const s = setup(t, true);
  assert.equal(s.drop.allowAsked(s.drop.server.current), true);
  const original = s.ctx.ws;
  const entered = Promise.withResolvers();
  const blocked = Promise.withResolvers();
  const final = path.join(s.dir, 'picked.jpg');
  const link = fs.promises.link;
  t.mock.method(fs.promises, 'link', async (tmp, dest) => {
    if (dest === final) {
      entered.resolve();
      await blocked.promise;
    }
    return link(tmp, dest);
  });
  const ended = s.drop._ended.bind(s.drop);
  let finishing;
  t.mock.method(s.drop, '_ended', (...args) => (finishing = ended(...args)));
  s.offer('asked', { drop: 'send', rel: 'picked.jpg' });
  assert.ok(s.sent.some(m => m.t === T.FILE_ACCEPT && m.id === 'file'));
  s.receive(chunk);
  s.receive(end);
  await entered.promise;
  s.move('ip');
  [s.ctx.ws, s.ctx.alt] = [s.ctx.alt, s.ctx.ws];
  s.host.emit('transport', s.ctx);
  assert.equal(s.ctx.ws, original);
  blocked.resolve();
  await finishing;
  assert.equal(s.drop.asked.open, null);
  assert.deepEqual(s.drop.recent, []);
  assert.deepEqual(fs.readdirSync(s.dir), []);
  assert.equal(s.sent.some(m => m.t === T.FILE_DONE || m.t === T.FILES_DONE), false);
});

test('a superseded Mac paste leaves the newer source and app target intact', { timeout: 5000 }, async (t) => {
  const s = setup(t, true);
  const other = { ...s.ctx, deviceId: 'other', name: 'Other', ws: socket(), alt: socket() };
  s.host.emit('client', other);
  const { FileClip } = require('../fclip.js');
  const { meshFileClip } = require('../../shared/fclip-mesh.js');
  const Clip = meshFileClip(FileClip, { mac: true });
  const appA = { front: 'test.app.a', pid: 101 };
  const appB = { front: 'test.app.b', pid: 202 };
  let front = appA;
  const inject = Promise.withResolvers();
  const injectionDone = Promise.withResolvers();
  t.after(injectionDone.resolve);
  const helper = { request: async (cmd, args) => {
    if (cmd === 'fileSource') return front;
    assert.equal(cmd, 'pasteFilesHere');
    inject.resolve(args);
    await injectionDone.promise;
    return { pasted: true };
  } };
  const clip = new Clip({ hub: s.hub, files: s.receiver, helper, getSettings: () => s.settings });
  const dirs = ['for-a', 'for-b', 'retry-b'].map(name => path.join(s.dir, name));
  for (const dir of dirs) fs.mkdirSync(dir);
  let targetIndex = 0;
  t.mock.method(require('../../shared/pastefiles.js'), 'pasteDir', () => dirs[targetIndex++]);
  electron.clipboard = { writeBuffer: t.mock.fn() };
  t.after(() => { delete electron.clipboard; });
  const checked = Promise.withResolvers();
  const release = Promise.withResolvers();
  t.after(release.resolve);
  const lstat = fs.promises.lstat;
  t.mock.method(fs.promises, 'lstat', async (file, ...args) => {
    if (file === path.join(dirs[0], 'old.txt')) {
      checked.resolve();
      await release.promise;
    }
    return lstat(file, ...args);
  });
  const announce = (ctx, ws = ctx.ws) => s.host.emit('message',
    { t: T.FCLIP_OFFER, id: 'same-offer', items: [{ name: 'a.txt' }], files: 1 }, ctx, ws);
  announce(s.ctx);
  await clip.paste();
  assert.deepEqual(clip.pasting?.into, { app: appA.front, pid: appA.pid });
  s.offer('same-offer', { id: 'old-file', drop: 'paste', rel: 'old.txt' });
  assert.equal((await receiveFile(s, 'old-file')).ok, true);
  await checked.promise;

  front = appB;
  announce(other, other.alt);
  assert.equal(clip.incoming.from, s.ctx.deviceId, 'a non-current socket cannot replace the offer');
  announce(other);
  await clip.paste();
  const newer = clip.pasting;
  assert.equal(newer.route.conn, other.ws);
  const older = batchDone(s);
  release.resolve();
  assert.deepEqual((await older).placed, [path.join(dirs[0], 'old.txt')]);
  assert.equal(clip.pasting, newer);
  assert.equal(electron.clipboard.writeBuffer.mock.callCount(), 0);

  const receive = (msg) => s.host.emit('message', msg, other, other.ws);
  const offer = (id) => receive({ t: T.FILE_OFFER, drop: 'paste', id, batch: 'same-offer', count: 1, size: bytes.length, name: 'new.txt' });
  offer('cancelled');
  const cancel = { t: T.FILE_CANCEL, batch: 'same-offer', id: 'cancelled' };
  receive(cancel);
  assert.equal(clip.pasting, null);
  await clip.paste();
  assert.deepEqual(clip.pasting?.into, { app: appB.front, pid: appB.pid });
  offer('cancelled');
  assert.equal(s.sent.at(-1).t, T.FILE_REFUSE);
  offer('new-file');
  receive(cancel);
  assert.equal(clip.pasting?.route.conn, other.ws);
  receive({ ...chunk, id: 'new-file' });
  receive({ ...end, id: 'new-file' });
  assert.deepEqual(await inject.promise, { app: appB.front, pid: appB.pid });
  assert.equal(electron.clipboard.writeBuffer.mock.callCount(), 1);
  assert.match(electron.clipboard.writeBuffer.mock.calls[0].arguments[1].toString(), /new\.txt/);
  const delivered = path.join(dirs[2], 'new.txt');
  assert.equal(await s.drop.savePhotoAs({
    id: 'during-paste', route: { conn: s.ctx.ws, deviceId: s.ctx.deviceId }, live: () => true,
    choose: async () => ({ final: delivered, dir: dirs[2], previous: fs.lstatSync(delivered, { bigint: true }),
      directory: fs.lstatSync(dirs[2], { bigint: true }) }),
  }), true);
  s.offer(s.requests().at(-1).batch, { id: 'overlap' });
  assert.ok(s.sent.some(m => m.t === T.FILE_DONE && m.id === 'overlap' && !m.ok));
  injectionDone.resolve();
  await clip.pasting.publication;
  assert.equal(clip.pasting, null);
});

test('a kept incoming batch resumes only for the pairing that sent it', { timeout: 5000 }, async (t) => {
  const s = setup(t, false); // Multi-device takes the lifetime once, when the session comes up
  s.settings.files.acceptDrops = true;
  // A kept batch as an interruption leaves it: one range received, its hashes, its destination.
  const size = 12 * 1024 * 1024; // several fx2 ranges: one range can be complete
  const off = 3 * 1024 * 1024;
  const tmp = path.join(s.dir, '.child.part');
  fs.writeFileSync(tmp, Buffer.alloc(off));
  const oldFinal = path.join(s.dir, 'child.txt');
  const kept = () => ({
    from: 'phone', pair: 'pair-old', dir: s.dir, tops: new Map(), placed: new Map(), failed: new Map(), at: Date.now(),
    files: new Map([['child.txt', {
      rel: 'child.txt', from: 'phone', size, k: 1, hashes: ['a'.repeat(64)], off,
      tmp, final: oldFinal, top: oldFinal, topKey: oldFinal, folder: '', key: 'kept-key',
      hash: crypto.createHash('sha256'), at: Date.now(),
    }]]),
  });
  const again = (pair, id) => {
    s.ctx.pairId = pair;
    s.drop.kept.set('first', kept());
    s.offer('continuation', { batch: `cont-${id}`, id, drop: 'send', cont: 'first', rel: 'child.txt', size });
    return s.sent.find((m) => m.t === T.FILE_ACCEPT && m.id === id);
  };
  // The same pairing reconnects: the kept ranges and destination are still its own.
  const same = again('pair-old', 'last-old');
  assert.ok(Array.isArray(same.resume), 'the same pairing is offered its ranges');
  assert.equal(s.drop.active.get('last-old').top, oldFinal, 'and its destination');
  // A new pairing with the same device id: neither the hashes nor the destination.
  const fresh = path.join(s.dir, 'fresh');
  fs.mkdirSync(fresh);
  s.settings.files.folder = fresh;
  const other = again('pair-new', 'last-new');
  assert.ok(other, 'the new pairing is accepted as a new batch');
  assert.equal('resume' in other, false, 'with none of the old range hashes');
  assert.equal(s.drop.active.get('last-new').top, path.join(fresh, 'child.txt'), 'and the new destination');
});

test('a continuation fences sampled loose files and folders until publish', { timeout: 5000 }, async (t) => {
  const s = setup(t, true);
  s.settings.files.acceptDrops = true;
  const other = { ...s.ctx, deviceId: 'other', name: 'Other', ws: socket(), alt: socket() };
  s.host.emit('client', other);
  const d = s.receiver.byId.get(other.deviceId);
  const project = path.join(s.dir, 'Project');
  const old = path.join(s.dir, 'previous.txt');
  const last = path.join(s.dir, 'last.txt');
  s.offer('first', { id: 'previous', drop: 'send', count: 3, rel: 'previous.txt' });
  s.offer('first', { id: 'child', drop: 'send', count: 3, rel: 'Project/child.txt' });
  assert.equal((await receiveFile(s, 'previous')).ok, true);
  assert.equal((await receiveFile(s, 'child')).ok, true);
  // Disconnect the attempt from its route, keeping both acknowledged receipts for Resume.
  s.move('ip');
  const held = Promise.withResolvers();
  const checked = Promise.withResolvers();
  t.after(held.resolve);
  let lastReads = 0;
  const lstat = fs.promises.lstat;
  t.mock.method(fs.promises, 'lstat', async (file, ...args) => {
    if (file === last && ++lastReads === 2) {
      checked.resolve();
      await held.promise;
    }
    return lstat(file, ...args);
  });
  const done = batchDone(s);
  s.offer('continuation', { id: 'last', drop: 'send', cont: 'first', rel: 'last.txt' });
  assert.equal((await receiveFile(s, 'last')).ok, true);
  await checked.promise;

  const drag = d.dragIn;
  drag.isDriven = () => true;
  drag.helper.request = async () => ({});
  const written = [];
  drag.helper.send = (op, result) => written.push({ op, ...result });
  for (const [index, dest] of [path.join(project, 'extra'), s.dir].entries()) {
    const tree = index === 1;
    const item = tree ? 'Tree' : 'extra';
    const rel = tree ? 'Tree/extra' : item;
    const id = 'drag-' + index;
    drag._start({ drag: id, items: [{ name: item, dir: tree }], dirs: tree ? [item] : [], list: [{ rel, size: 1 }] });
    const file = { drag: id, id, rel, size: 1 };
    const tmp = drag.tmpFor(file);
    fs.mkdirSync(path.dirname(tmp), { recursive: true });
    fs.writeFileSync(tmp, 'x');
    drag.arrived(file, true);
    drag.helper.emit('event', 'dragWrite', { drag: id, index: 0, path: dest });
    assert.match(written.at(-1).error, /Another transfer/);
    assert.equal(fs.existsSync(path.join(tree ? s.dir : project, 'extra')), false);
  }

  assert.equal(d.expectBatch('overlap', project, true), true);
  const receive = (msg) => s.host.emit('message', msg, other, other.ws);
  receive({ t: T.FILE_OFFER, drop: 'paste', id: 'overlap-file', batch: 'overlap', count: 1, size: bytes.length, name: 'different.txt' });
  assert.ok(s.sent.some(m => m.t === T.FILE_REFUSE && m.id === 'overlap-file'));

  const chosen = fs.lstatSync(old, { bigint: true });
  assert.equal(await d.savePhotoAs({
    id: 'picture', route: { conn: other.ws, deviceId: other.deviceId }, live: () => true,
    choose: async () => ({ final: old, dir: s.dir, previous: chosen, directory: fs.lstatSync(s.dir, { bigint: true }) }),
  }), true);
  const save = s.sent.find(m => m.t === T.MEDIA_SAVE_AS);
  receive({ t: T.FILE_OFFER, drop: 'photo-save-as', id: 'replace', batch: save.batch, count: 1, index: 0, size: bytes.length, name: 'replace.jpg' });
  assert.ok(s.sent.some(m => m.t === T.FILE_DONE && m.id === 'replace' && !m.ok));
  assert.deepEqual(fs.readFileSync(old), bytes);
  assert.deepEqual(fs.readdirSync(project), ['child.txt']);

  held.resolve();
  assert.deepEqual((await done).placed, [old, project, last]);

  const newer = batchDone(s);
  s.offer('later', { id: 'later', drop: 'send', rel: 'later.txt' });
  assert.equal((await receiveFile(s, 'later')).ok, true);
  await newer;
  const reading = Promise.withResolvers();
  const finishRecent = Promise.withResolvers();
  t.after(finishRecent.resolve);
  t.mock.method(fs.promises, 'lstat', async (file, ...args) => {
    if (file === old) {
      reading.resolve();
      await finishRecent.promise;
    }
    return lstat(file, ...args);
  });
  const reveal = t.mock.method(electron.shell, 'showItemInFolder', () => {});
  const olderShow = s.drop.reveal(1);
  await reading.promise;
  await s.drop.reveal(0);
  finishRecent.resolve();
  await olderShow;
  assert.deepEqual(reveal.mock.calls.map(call => call.arguments), [[path.join(s.dir, 'later.txt')]]);
});

test('a requested Mac paste follows the same authenticated session onto IP before the first offer', async (t) => {
  electron.globalShortcut = { unregister() {}, register: () => true };
  t.after(() => { delete electron.globalShortcut; });
  const { FileClip } = require('../fclip.js');
  const { meshFileClip } = require('../../shared/fclip-mesh.js');
  const pastefiles = require('../../shared/pastefiles.js');
  const target = { app: 'test.paste.target', pid: 521 };
  const published = [];
  t.mock.method(pastefiles, 'pasteInto', async (_helper, files, opts) => {
    assert.equal(opts.live(), true);
    assert.deepEqual(opts.target, target);
    published.push(files);
  });
  for (const mesh of [false, true]) {
    const s = setup(t, mesh, 'ble');
    const helper = { request: async () => ({ front: target.app, pid: target.pid }) };
    const Clip = mesh ? meshFileClip(FileClip, { mac: true }) : FileClip;
    const clip = new Clip({ hub: s.hub, files: s.receiver, server: s.drop.server, drop: s.drop, helper, getSettings: () => s.settings });
    const dir = path.join(s.dir, 'for-paste');
    fs.mkdirSync(dir);
    t.mock.method(pastefiles, 'pasteDir', () => dir);
    s.receive({ t: T.FCLIP_OFFER, id: 'copy', items: [{ name: 'file.txt' }], files: 1 });
    await clip.paste();
    const intent = clip.pasting;
    const old = s.ctx.ws;
    assert.equal(s.routes.get(s.sent.find(m => m.t === T.FCLIP_PASTE)), old);
    s.move('ip');
    assert.equal(clip.pasting, intent);
    assert.equal(clip.incoming.route.conn, s.ctx.ws);
    assert.equal(s.drop.expected.get('copy').paste.route.conn, s.ctx.ws);
    s.offer('copy', { id: 'file', drop: 'paste', rel: 'file.txt' });
    const done = batchDone(s);
    assert.equal((await receiveFile(s, 'file')).ok, true);
    assert.deepEqual((await done).placed, [path.join(dir, 'file.txt')]);
    await intent.publication;
    assert.deepEqual(published.at(-1), [path.join(dir, 'file.txt')]);
    assert.equal(clip.pasting, null);
  }
  assert.equal(published.length, 2);
});

test('the phone’s Save As lifetime outlasts the Mac’s request deadline', () => {
  const source = fs.readFileSync(path.join(__dirname, '../../ios/TwinDesk/Core/PhotoSaveAs.swift'), 'utf8');
  const match = /static let lifetime: TimeInterval = (\d+)/.exec(source);
  assert.ok(match, 'PhotoSaveAs.lifetime is declared');
  assert.ok(require('../../shared/asked-send.js').DEFAULT_MS / 1000 < Number(match[1]),
    'the phone waits past the Mac’s deadline');
});

test('the Mac ends a Save As at its deadline, stays silent to a late offer, and only an id-only cancel ends an accepted one', async (t) => {
  for (const mesh of [false, true]) {
    const s = setup(t, mesh, 'ip', OS.IOS);
    s.enable();
    electron.dialog.showSaveDialog = () => ({ filePath: s.target });

    // The Mac's own timer: the request ends and a files.done {ok:false} goes out on the asked route.
    assert.equal(await s.click(), true);
    const [timedOut] = s.requests();
    assert.ok(s.drop.photoRequest);
    s.drop._finishPhoto(s.drop.photoRequest, 'timed out');
    const done = s.sent.find((m) => m.t === T.FILES_DONE && m.batch === timedOut.batch);
    assert.deepEqual([done.ok, done.files], [false, 0]);
    assert.equal(s.routes.get(done), s.ctx.ws, 'the receipt goes to the phone that asked');

    // An offer that arrives after the phone ended the request gets no reply at all.
    const before = s.sent.length;
    s.offer(timedOut.batch);
    assert.equal(s.sent.length, before);
    assert.equal(s.drop.active.size, 0);

    // An accepted photo: the batch form is not this transfer's key, so it changes nothing.
    assert.equal(await s.click(), true);
    const accepted = s.requests().at(-1);
    s.offer(accepted.batch);
    assert.ok(s.sent.some((m) => m.t === T.FILE_ACCEPT && m.id === 'file'));
    s.receive({ t: T.FILE_CANCEL, id: 'file', batch: accepted.batch });
    assert.ok(s.drop.photoRequest, 'a batch-tagged cancel does not end a photo transfer');
    // The id-only form ends it at once, with a files.done and no staged copy left.
    s.receive({ t: T.FILE_CANCEL, id: 'file' });
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(s.drop.photoRequest, null);
    assert.ok(s.sent.some((m) => m.t === T.FILES_DONE && m.batch === accepted.batch && m.ok === false));
    assert.deepEqual(fs.readdirSync(s.dir), [], 'the staged copy is removed');
  }
});

test('a superseded Web shortcut cannot publish while a newer targeted paste can', async (t) => {
  electron.globalShortcut = { unregister() {}, register: () => true };
  t.after(() => { delete electron.globalShortcut; });
  const { FileClip } = require('../fclip.js');
  const pastefiles = require('../../shared/pastefiles.js');
  const s = setup(t, false);
  let front = { front: 'test.web.app', pid: 610 };
  const helper = { request: async () => front };
  const clip = new FileClip({ server: s.drop.server, drop: s.drop, helper, getSettings: () => s.settings });
  const web = path.join(s.dir, 'web.txt');
  fs.writeFileSync(web, bytes);
  clip.offerLocal([web], 'Web');
  clip.local.at = 0; // deterministic ordering relative to the next peer copy
  const held = Promise.withResolvers();
  const reading = Promise.withResolvers();
  t.after(held.resolve);
  const access = fs.promises.access;
  t.mock.method(fs.promises, 'access', async (file, ...args) => {
    if (file === web) {
      reading.resolve();
      await held.promise;
    }
    return access(file, ...args);
  });
  const published = [];
  t.mock.method(pastefiles, 'pasteInto', async (_helper, files, opts) => {
    assert.equal(opts.live(), true);
    published.push({ files, target: opts.target });
  });
  const older = clip.paste();
  await reading.promise;
  assert.deepEqual(clip.pasting.into, { app: front.front, pid: front.pid });
  front = { front: 'test.peer.app', pid: 620 };
  const dir = path.join(s.dir, 'for-peer');
  fs.mkdirSync(dir);
  t.mock.method(pastefiles, 'pasteDir', () => dir);
  s.receive({ t: T.FCLIP_OFFER, id: 'new-copy', items: [{ name: 'peer.txt' }], files: 1 });
  await clip.paste();
  const intent = clip.pasting;
  held.resolve();
  await older;
  assert.equal(clip.pasting, intent);
  s.offer('new-copy', { id: 'file', drop: 'paste', rel: 'peer.txt' });
  const done = batchDone(s);
  assert.equal((await receiveFile(s, 'file')).ok, true);
  await done;
  await intent.publication;
  assert.deepEqual(published, [{ files: [path.join(dir, 'peer.txt')], target: { app: front.front, pid: front.pid } }]);
});

test('cancelling a Mac receive during FX2 target resolution prevents engine submission', async t => {
  for (const asked of [false, true]) {
    const s = setup(t, false);
    s.settings.files.acceptDrops = !asked;
    const fx = s.drop.server.fx;
    const engine = { client: true, cancel() {}, pull: t.mock.fn(() => Promise.resolve([])) };
    fx.fx2 = engine;
    fx.o.session = () => ({ host: false, token: 'fixture', fx2Port: 42 });
    if (asked) s.drop.allowAsked(s.ctx);
    s.offer('batch', { drop: 'send' });
    const target = fx.hooks[0].target;
    const held = Promise.withResolvers();
    const entered = Promise.withResolvers();
    fx.hooks[0].target = async (...args) => {
      const file = await target(...args);
      assert.ok(file);
      entered.resolve();
      await held.promise;
      return file;
    };
    const pending = fx._pull2('file', bytes.length);
    await entered.promise;
    if (asked) s.drop.clearAsked();
    else s.receive({ t: T.FILE_CANCEL, batch: 'batch', id: 'file' });
    held.resolve();
    await pending;
    await s.flush();
    assert.equal(engine.pull.mock.callCount(), 0);
    assert.equal(fx.in2.size, 0);
    assert.equal(s.drop.active.size, 0);
    assert.equal(s.sent.filter(m => m.t === T.FILES_DONE && !m.ok).length, 1);
  }
});

test('Direct Paste coalesces requests until a new authenticated session owns the copy', t => {
  const { FileClip } = require('../fclip.js');
  const s = setup(t, false, 'ble');
  const server = s.drop.server;
  const sender = new FileSend(server, () => s.settings);
  const clip = new FileClip({ server, drop: s.drop, helper: {}, fileSend: sender, getSettings: () => s.settings });
  const file = path.join(s.dir, 'copy.txt');
  fs.writeFileSync(file, bytes);
  clip.offer = { id: 'copy', paths: [file] };
  const paste = { t: T.FCLIP_PASTE, id: 'copy' };
  const offers = () => s.sent.filter(m => m.t === T.FILE_OFFER);
  s.receive(paste);
  s.move('ip');
  s.receive(paste);
  assert.equal(offers().length, 1);

  const next = { ...s.ctx, ws: socket(), alt: null };
  s.host.current = next;
  s.ctx.released = true;
  s.host.emit('client', next);
  s.host.emit('closed', s.ctx);
  s.receive(paste);
  assert.equal(sender.batches.size, 0);
  s.host.emit('message', paste, next, next.ws);
  assert.equal(offers().length, 2);
  assert.notEqual(offers()[0].id, offers()[1].id);
  s.receive({ t: T.FILES_DONE, batch: 'copy', ok: false });
  assert.ok(sender.batches.has('copy'));
  s.host.emit('message', { t: T.FILE_REFUSE, id: offers()[1].id }, next, next.ws);
  assert.equal(sender.batches.size, 0);
});

test('Mac retry history follows the requested copy and its authenticated owner', t => {
  for (const mesh of [false, true]) {
    const s = setup(t, mesh);
    for (const kind of ['rezume', 'paste']) {
      const batch = kind === 'rezume' ? 'rz-doc' : 'copy';
      const offer = id => s.offer(batch, { id, drop: kind, count: 2 });
      const cancel = id => s.receive({ t: T.FILE_CANCEL, id, batch });
      const gone = { t: T.FCLIP_GONE, id: batch };
      s.drop.expectBatch(batch, s.dir);
      offer('old');
      cancel('old');
      s.receive(gone, s.ctx.alt);
      if (kind === 'rezume') s.receive(gone);
      s.drop.expectBatch(batch, s.dir);
      offer('old');
      assert.equal(s.sent.at(-1).t, T.FILE_REFUSE);
      offer('fresh');
      assert.equal(s.sent.at(-1).t, T.FILE_ACCEPT);
      assert.equal(s.drop.expected.has(batch), false);
      if (kind === 'paste') s.receive(gone);
      offer('old');
      assert.equal(s.sent.at(-1).t, T.FILE_REFUSE);
      cancel('old');
      assert.ok(s.drop.active.has('fresh'));
      cancel('fresh');
      if (kind === 'paste') {
        assert.equal(s.drop.retired.get(s.drop.pasteRoute().owner).get(batch), true);
        s.drop.expectBatch(batch, s.dir);
        offer('after-withdrawal');
        assert.equal(s.sent.at(-1).t, T.FILE_REFUSE);
      }
    }
  }
});
