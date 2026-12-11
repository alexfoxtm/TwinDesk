// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Photo backup (shared/photo-backup.js): off loads and runs nothing; on, the picked albums' new items
// come one at a time into a folder per album; an item already there (same name and size) isn't asked
// for; never over Bluetooth; Remove here what's removed on the phone moves only this backup's
// unchanged copies to the Trash, and only when the phone says they're gone. node shared/test/photo-backup.js
'use strict';

const assert = require('assert');
const { EventEmitter } = require('events');
const fs = require('fs');
const os = require('os');
const path = require('path');
const P = require('../protocol.js');
const { PhotoBackup, folderName } = require('../photo-backup.js');

const T = P.T;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'td-backup-'));
const file = path.join(tmp, 'photo-backup.json');
const pictures = path.join(tmp, 'Pictures');

// A phone with two albums; media.backup writes the file into the folder the receiver was told.
function world({ transport = 'wifi', backupCap = true } = {}) {
  const library = {
    '10': [{ key: 'i1', id: 'i1', name: 'IMG_1.jpg', at: 1, size: 3, video: false }, { key: 'v2', id: 'v2', name: 'VID_2.mp4', at: 2, size: 4, video: true }],
    '20': [{ key: 'i3', id: 'i3', name: 'shot.png', at: 3, size: 5, video: false }],
  };
  const receiver = new EventEmitter();
  receiver.expected = new Map();
  receiver.routes = [];
  receiver.withdrawn = [];
  receiver.expectBackup = (batch, dir, route) => { receiver.routes.push(route); receiver.expected.set(batch, dir); };
  receiver.withdrawBackup = (batch) => { receiver.withdrawn.push(batch); receiver.expected.delete(batch); };
  receiver.busy = () => false;
  const sent = [];
  const trashed = [];
  const hub = {
    settings: { media: true },
    state: { media: { backup: backupCap, perm: 'ok' } },
    phone: { deviceId: 'phone1', name: 'Pixel', transport, authed: true, ws: { readyState: 1 } },
    policy() { sent.push({ t: 'hub.policy' }); },
    server: {
      sendToClient(m) {
        sent.push(m);
        setImmediate(() => {
          if (m.t === T.MEDIA_INDEX) {
            const items = (library[m.album] || []).filter((x) => m.videos || !x.video).slice().reverse();
            backup.onAnswer({ t: T.MEDIA_INDEX, album: m.album, before: m.before, items, more: false, next: '' });
          } else if (m.t === T.MEDIA_BACKUP) {
            const it = Object.values(library).flat().find((x) => x.id === m.id);
            const dir = receiver.expected.get(m.batch);
            if (!it || !dir) return backup.onAnswer({ t: T.MEDIA_BACKUP, batch: m.batch, ok: false, gone: !it });
            const to = path.join(dir, it.name);
            fs.writeFileSync(to, 'x'.repeat(it.size));
            receiver.emit('backup', { batch: m.batch, ok: true, placed: [to] });
          } else if (m.t === T.MEDIA_HAS) {
            const all = new Set(Object.values(library).flat().map((x) => x.key));
            backup.onAnswer({ t: T.MEDIA_HAS, keys: m.keys.filter((k) => all.has(k)) });
          }
        });
      },
    },
  };
  const backup = new PhotoBackup(hub, { file, pictures, receiver: () => receiver, trash: async (p) => { trashed.push(p); fs.rmSync(p); } });
  return { backup, hub, library, sent, trashed };
}
const settle = (b) => new Promise((resolve) => {
  const check = () => (b.running ? setTimeout(check, 5) : resolve());
  setTimeout(check, 5);
});

(async () => {
  // Off: nothing saved, nothing on, the hub wouldn't even load the code.
  assert.strictEqual(PhotoBackup.anyOn(file), false, 'no file: off');
  const a = world();
  a.backup.kick(true);
  await settle(a.backup);
  assert.deepStrictEqual(a.sent.filter((m) => m.t && m.t.startsWith('media.')), [], 'off: the phone is asked nothing');
  assert.strictEqual(a.backup.view.on, false);
  assert.deepStrictEqual(a.backup.view.albums, {}, 'no album picked at first');
  assert.strictEqual(a.backup.view.videos, false);
  assert.strictEqual(a.backup.view.deletes, false);

  // On with one album, photos only: IMG_1 copied into Pictures/TwinDesk/Pixel/Camera, the video not.
  await a.backup.act({ a: 'set', albums: { 10: 'Camera' } });
  await a.backup.act({ a: 'set', on: true });
  await settle(a.backup);
  const cam = path.join(pictures, 'TwinDesk', 'Pixel', 'Camera');
  assert.ok(fs.existsSync(path.join(cam, 'IMG_1.jpg')), 'copied into the album folder');
  assert.ok(!fs.existsSync(path.join(cam, 'VID_2.mp4')), 'videos off: not copied');
  assert.deepStrictEqual(a.backup.opts.receiver().routes[0], { deviceId: 'phone1', conn: a.hub.phone.ws }, 'the pass route goes to the receiver');
  assert.ok(!a.sent.some((m) => m.t === T.MEDIA_INDEX && m.album === '20'), 'an album not picked is never listed');
  assert.strictEqual(a.backup.view.done, 1);
  assert.strictEqual(PhotoBackup.anyOn(file), true, 'saved on');
  assert.ok(a.backup.wanted, 'the phone is told to watch its library');

  // Again: nothing new is asked for.
  const before = a.sent.filter((m) => m.t === T.MEDIA_BACKUP).length;
  a.backup.kick(true);
  await settle(a.backup);
  assert.strictEqual(a.sent.filter((m) => m.t === T.MEDIA_BACKUP).length, before, 'backed up once only');

  // A fresh start (the list lost) with the file there: counted, not downloaded again.
  fs.rmSync(file);
  const b = world();
  await b.backup.act({ a: 'set', on: true, albums: { 10: 'Camera' } });
  await settle(b.backup);
  assert.ok(!b.sent.some((m) => m.t === T.MEDIA_BACKUP), 'same name and size already there: not asked for');
  assert.strictEqual(b.backup.view.done, 1);

  // Removed on the phone, deletes off: the copy stays.
  b.library['10'].shift();
  b.backup.kick(true);
  await settle(b.backup);
  assert.ok(fs.existsSync(path.join(cam, 'IMG_1.jpg')), 'deletes off: the copy stays');
  assert.deepStrictEqual(b.trashed, []);

  // Deletes on: this backup's copy goes to the Trash; a changed one would stay.
  const c = world();
  c.library['10'].shift();
  fs.rmSync(path.join(cam, 'IMG_1.jpg'));
  fs.rmSync(file);
  const c2 = world();
  await c2.backup.act({ a: 'set', on: true, deletes: true, albums: { 10: 'Camera', 20: 'Screenshots' } });
  await settle(c2.backup);
  const shot = path.join(pictures, 'TwinDesk', 'Pixel', 'Screenshots', 'shot.png');
  assert.ok(fs.existsSync(shot), 'the second album too, in its own folder');
  c2.library['20'] = [];
  fs.appendFileSync(path.join(cam, 'IMG_1.jpg'), 'changed here');
  c2.library['10'] = [];
  c2.backup.kick(true);
  await settle(c2.backup);
  assert.deepStrictEqual(c2.trashed, [shot], 'only the unchanged copy goes to the Trash');
  assert.ok(fs.existsSync(path.join(cam, 'IMG_1.jpg')), 'a copy changed here stays');
  void c;

  // Bluetooth, or a phone app that can't: nothing is asked.
  fs.rmSync(file);
  for (const opts of [{ transport: 'ble' }, { backupCap: false }]) {
    const d = world(opts);
    await d.backup.act({ a: 'set', on: true, albums: { 10: 'Camera' } });
    await settle(d.backup);
    assert.ok(!d.sent.some((m) => m.t === T.MEDIA_INDEX), `${JSON.stringify(opts)}: nothing asked`);
  }

  // The phone session or the backup setting changing while the person's own files move: that
  // item is stale, so it is not asked for and no batch is bound.
  fs.rmSync(file);
  const e = world();
  e.backup.opts.busyWaitMs = 5;
  e.hub.phoneSession = 0;
  await e.backup.act({ a: 'set', albums: { 10: 'Camera' } });
  let moves = 0;
  e.backup.opts.receiver().busy = () => {
    if (++moves === 1) setTimeout(() => { e.hub.phone = { ...e.hub.phone, ws: {} }; e.hub.phoneSession = 1; }, 1);
    return moves < 2;
  };
  await e.backup.act({ a: 'set', on: true });
  await settle(e.backup);
  assert.ok(!e.sent.some((m) => m.t === T.MEDIA_BACKUP), 'a new phone session is not asked for the old item');
  assert.strictEqual(e.backup.status.phone1.state, 'waiting');

  fs.rmSync(file);
  const f = world();
  f.backup.opts.busyWaitMs = 5;
  f.hub.phoneSession = 0;
  await f.backup.act({ a: 'set', albums: { 10: 'Camera' } });
  moves = 0;
  f.backup.opts.receiver().busy = () => {
    if (++moves === 1) setTimeout(() => { f.backup.data.phones.phone1.on = false; }, 1);
    return moves < 2;
  };
  await f.backup.act({ a: 'set', on: true });
  await settle(f.backup);
  assert.ok(!f.sent.some((m) => m.t === T.MEDIA_BACKUP), 'backup turned off while waiting: nothing is asked');

  // The receiver refusing to bind the batch (no authenticated owner) sends nothing.
  fs.rmSync(file);
  const g = world();
  await g.backup.act({ a: 'set', albums: { 10: 'Camera' } });
  g.backup.opts.receiver().expectBackup = () => false;
  await g.backup.act({ a: 'set', on: true });
  await settle(g.backup);
  assert.ok(!g.sent.some((m) => m.t === T.MEDIA_BACKUP), 'a batch nobody can own is not asked for');

  // Taking the album away while the person's own files move: that item is not asked for.
  fs.rmSync(file);
  fs.rmSync(pictures, { recursive: true, force: true });
  const h = world();
  h.backup.opts.busyWaitMs = 5;
  h.hub.phoneSession = 0;
  await h.backup.act({ a: 'set', albums: { 10: 'Camera' } });
  moves = 0;
  h.backup.opts.receiver().busy = () => {
    if (++moves === 1) setTimeout(() => { h.backup.data.phones.phone1.albums = {}; }, 1);
    return moves < 2;
  };
  await h.backup.act({ a: 'set', on: true });
  await settle(h.backup);
  assert.ok(!h.sent.some((m) => m.t === T.MEDIA_BACKUP), 'album taken away while waiting: nothing is asked');
  assert.strictEqual(h.backup.status.phone1.state, 'waiting');

  // Turning backup off after the batch was issued withdraws it, and a late result is not taken.
  fs.rmSync(file);
  fs.rmSync(pictures, { recursive: true, force: true });
  const i = world();
  await i.backup.act({ a: 'set', albums: { 10: 'Camera' } });
  let issued = '';
  const sendI = i.hub.server.sendToClient;
  i.hub.server.sendToClient = (m) => {
    if (m.t === T.MEDIA_BACKUP) { issued = m.batch; return; } // no answer yet
    return sendI(m);
  };
  await i.backup.act({ a: 'set', on: true });
  await new Promise((r) => setTimeout(r, 20));
  assert.ok(issued, 'a batch was issued');
  await i.backup.act({ a: 'set', on: false });
  assert.deepStrictEqual(i.backup.opts.receiver().withdrawn, [issued], 'backup off withdraws the issued batch');
  i.backup.opts.receiver().emit('backup', { batch: issued, ok: true, placed: [path.join(cam, 'IMG_1.jpg')] });
  await settle(i.backup);
  assert.ok(!i.backup.data.phones.phone1.done.i1, 'a late result is not accepted');

  // A refused batch is withdrawn too.
  fs.rmSync(file);
  fs.rmSync(pictures, { recursive: true, force: true });
  const j = world();
  await j.backup.act({ a: 'set', albums: { 10: 'Camera' } });
  let refused = '';
  const sendJ = j.hub.server.sendToClient;
  j.hub.server.sendToClient = (m) => {
    if (m.t === T.MEDIA_BACKUP) { refused = m.batch; setImmediate(() => j.backup.onAnswer({ t: T.MEDIA_BACKUP, batch: m.batch, ok: false })); return; }
    return sendJ(m);
  };
  await j.backup.act({ a: 'set', on: true });
  await settle(j.backup);
  assert.deepStrictEqual(j.backup.opts.receiver().withdrawn, [refused], 'a refused batch is withdrawn');

  // Stop withdraws the issued batch as well as draining the waits.
  fs.rmSync(file);
  fs.rmSync(pictures, { recursive: true, force: true });
  const k = world();
  await k.backup.act({ a: 'set', albums: { 10: 'Camera' } });
  let stopped = '';
  const sendK = k.hub.server.sendToClient;
  k.hub.server.sendToClient = (m) => {
    if (m.t === T.MEDIA_BACKUP) { stopped = m.batch; return; }
    return sendK(m);
  };
  await k.backup.act({ a: 'set', on: true });
  await new Promise((r) => setTimeout(r, 20));
  k.backup.stop();
  assert.deepStrictEqual(k.backup.opts.receiver().withdrawn, [stopped], 'Stop withdraws the issued batch');
  await settle(k.backup);

  // Mirrored deletion needs full access: a limited selection hides items it still has.
  fs.rmSync(file);
  fs.rmSync(pictures, { recursive: true, force: true });
  const l = world();
  l.hub.state.media.perm = 'partial';
  await l.backup.act({ a: 'set', on: true, deletes: true, albums: { 10: 'Camera' } });
  await settle(l.backup);
  assert.ok(fs.existsSync(path.join(cam, 'IMG_1.jpg')), 'backed up with limited access');
  l.library['10'] = [];
  l.backup.kick(true);
  await settle(l.backup);
  assert.deepStrictEqual(l.trashed, [], 'limited access: a hidden item is not taken for a deleted one');
  assert.ok(l.backup.data.phones.phone1.done.i1, 'its receipt stays');
  l.hub.state.media.perm = 'ok';
  l.backup.kick(true);
  await settle(l.backup);
  assert.deepStrictEqual(l.trashed, [path.join(cam, 'IMG_1.jpg')], 'full access: the removed item goes to the Trash');

  // Access changing while media.has is asked: the answer may be partial, so nothing is removed.
  fs.rmSync(file);
  fs.rmSync(pictures, { recursive: true, force: true });
  const n = world();
  await n.backup.act({ a: 'set', on: true, deletes: true, albums: { 10: 'Camera' } });
  await settle(n.backup);
  n.library['10'] = [];
  const sendN = n.hub.server.sendToClient;
  n.hub.server.sendToClient = (m) => {
    if (m.t === T.MEDIA_HAS) n.hub.state.media.perm = 'partial';
    return sendN(m);
  };
  n.backup.kick(true);
  await settle(n.backup);
  assert.deepStrictEqual(n.trashed, [], 'access changed while asking: nothing is trashed');
  assert.ok(n.backup.data.phones.phone1.done.i1, 'the receipt stays');

  // A replaced state object during the pass (even 'ok' again) is not trusted for deletion either.
  fs.rmSync(file);
  fs.rmSync(pictures, { recursive: true, force: true });
  const o = world();
  await o.backup.act({ a: 'set', on: true, deletes: true, albums: { 10: 'Camera' } });
  await settle(o.backup);
  o.library['10'] = [];
  const sendO = o.hub.server.sendToClient;
  o.hub.server.sendToClient = (m) => {
    if (m.t === T.MEDIA_HAS) o.hub.state = { media: { backup: true, perm: 'ok' } };
    return sendO(m);
  };
  o.backup.kick(true);
  await settle(o.backup);
  assert.deepStrictEqual(o.trashed, [], 'a new state object is not trusted mid-pass');
  assert.ok(o.backup.data.phones.phone1.done.i1, 'the receipt stays');

  // Folder names: nothing a system refuses.
  assert.strictEqual(folderName('a/b:c*', 'X'), 'a b c');
  assert.strictEqual(folderName('..', 'X'), 'X');
  assert.strictEqual(folderName('CON', 'X'), 'X');

  fs.rmSync(tmp, { recursive: true, force: true });
  console.log('photo-backup: ok');
})().catch((e) => { console.error(e); process.exit(1); });
