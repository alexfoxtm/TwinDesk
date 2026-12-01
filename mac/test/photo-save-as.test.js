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
const { DropSet } = require('../mesh/dropset.js');
test.after(() => { Module._load = load; });
// This fixture exercises the production routes with in-memory sockets and no file or input engines.
process.env.TWINDESK_NO_FX2 = '1';
process.env.TWINDESK_NO_IL = '1';

const bytes = Buffer.from('original photo bytes');
const end = { t: T.FILE_END, id: 'file', sha256: crypto.createHash('sha256').update(bytes).digest('hex') };
const chunk = { t: T.FILE_CHUNK, id: 'file', seq: 0, data: bytes.toString('base64') };
const socket = () => ({ readyState: 1, id: crypto.randomUUID() });

function setup(t, mesh, transport = 'ip') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-photo-save-as-'));
  t.after(() => fs.rmSync(dir, { force: true, recursive: true }));
  const sent = [];
  const policies = [];
  const ctx = { authed: true, deviceId: 'phone', name: 'Phone', os: OS.ANDROID, transport, ws: socket(), alt: socket() };
  const host = Object.assign(new EventEmitter(), {
    clients: new Map(),
    https: new EventEmitter(),
    socketFor: (c) => c.ws,
    setPrimary() {},
    send(c, m) {
      if (m.t === T.HUB_POLICY) policies.push(this.socketFor(c));
      sent.push(m);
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
  return { dir, ctx, host, settings, drop, receiver, hub, phone, receive, move, close, enable, click, requests, target, offer, flush, sent, policies };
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

test('partial batches publish only verified files to Recent, Finder and the clipboard', async (t) => {
  const s = setup(t, false);
  const reveal = t.mock.method(electron.shell, 'showItemInFolder', () => {});
  const clipboard = t.mock.method(require('../../shared/pastefiles.js'), 'toClipboard', async () => {});
  Object.assign(s.settings.files, { acceptDrops: true, reveal: true, clipReceived: true });
  const completed = new Promise(resolve => s.drop.once('batch', resolve));
  s.offer('partial', { id: 'file', drop: 'send', count: 2, rel: 'claimed.jpg' });
  s.offer('partial', { id: 'sibling', drop: 'send', count: 2, rel: 'folder/sibling.jpg' });
  const claimed = path.join(s.dir, 'claimed.jpg');
  const placed = path.join(s.dir, 'folder', 'sibling.jpg');
  fs.writeFileSync(claimed, 'a local file');
  for (const id of ['file', 'sibling']) {
    s.receive({ ...chunk, id });
    s.receive({ ...end, id });
  }
  const batch = await completed;
  assert.equal(batch.ok, false);
  assert.deepEqual(batch.placed, [placed]);
  assert.equal(s.drop.recent[0].path, placed);
  assert.deepEqual(reveal.mock.calls.map(c => c.arguments), [[placed]]);
  assert.deepEqual(clipboard.mock.calls.map(c => c.arguments), [[[placed]]]);
  assert.equal(fs.readFileSync(claimed, 'utf8'), 'a local file');
  assert.deepEqual(fs.readFileSync(placed), bytes);
});

test('pending equivalent names through different folder aliases reserve independent paths', async (t) => {
  const a = setup(t, false);
  const b = setup(t, false);
  const alias = path.join(b.dir, 'alias');
  fs.symlinkSync(a.dir, alias, 'dir');
  Object.assign(a.settings.files, { acceptDrops: true });
  Object.assign(b.settings.files, { acceptDrops: true, folder: alias });
  const names = ['caf\u00e9.jpg', 'cafe\u0301.jpg'];
  const completed = [a, b].map(s => new Promise(resolve => s.drop.once('batch', resolve)));
  a.offer('a', { drop: 'send', rel: names[0] });
  const other = Buffer.from('second fixture image');
  b.offer('b', { drop: 'send', rel: names[1], size: other.length });
  a.receive(chunk);
  b.receive({ ...chunk, data: other.toString('base64') });
  a.receive(end);
  b.receive({ ...end, sha256: crypto.createHash('sha256').update(other).digest('hex') });
  const [first, second] = await Promise.all(completed);
  assert.ok(first.ok && second.ok);
  assert.deepEqual(first.placed, [path.join(a.dir, names[0])]);
  assert.deepEqual(second.placed, [path.join(alias, 'cafe\u0301 2.jpg')]);
  assert.deepEqual(fs.readFileSync(first.placed[0]), bytes);
  assert.deepEqual(fs.readFileSync(second.placed[0]), other);
});
