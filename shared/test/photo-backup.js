// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Photo backup (shared/photo-backup.js): off loads and runs nothing; on, the picked albums' new items
// come one at a time into a folder per album; an item already there (same name and size) isn't asked
// for; never over Bluetooth; nothing is ever deleted here, and a batch is withdrawn as soon as the
// consent it was issued under narrows. node shared/test/photo-backup.js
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
const made = []; // every backup this run made, stopped at the end so no 60 s retry timer keeps it alive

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
  made.push(backup);
  return { backup, hub, library, sent, trashed };
}
const settle = (b) => new Promise((resolve) => {
  const check = () => (b.running ? setTimeout(check, 5) : resolve());
  setTimeout(check, 5);
});
const until = async (fn, ms = 3000) => {
  const end = Date.now() + ms;
  while (!fn()) {
    if (Date.now() > end) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 2));
  }
};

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

  // Deletes on: nothing goes to the Trash, and every receipt stays.
  fs.rmSync(file);
  const c2 = world();
  await c2.backup.act({ a: 'set', on: true, deletes: true, albums: { 10: 'Camera', 20: 'Screenshots' } });
  await settle(c2.backup);
  const shot = path.join(pictures, 'TwinDesk', 'Pixel', 'Screenshots', 'shot.png');
  assert.ok(fs.existsSync(shot), 'the second album too, in its own folder');
  c2.library['20'] = [];
  c2.library['10'] = [];
  c2.backup.kick(true);
  await settle(c2.backup);
  assert.deepStrictEqual(c2.trashed, [], 'with deletes on nothing is moved to the Trash');
  assert.ok(c2.backup.data.phones.phone1.done.i1, 'a receipt stays');
  assert.ok(c2.backup.data.phones.phone1.done.i3, 'the other album’s receipt stays');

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
  fs.rmSync(pictures, { recursive: true, force: true });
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

  // A receiver that cannot take a request back is not asked at all: a platform without
  // withdrawal (Windows and Linux today, which call it retireBackup) keeps backup inactive.
  fs.rmSync(file);
  const nr = world();
  const recvNr = nr.backup.opts.receiver();
  delete recvNr.withdrawBackup;
  recvNr.retireBackup = () => {};
  await nr.backup.act({ a: 'set', albums: { 10: 'Camera' }, on: true });
  await settle(nr.backup);
  assert.ok(!nr.sent.some((m) => m.t === T.MEDIA_INDEX), 'no index is asked of a receiver without withdrawal');
  assert.ok(!nr.sent.some((m) => m.t === T.MEDIA_BACKUP), 'and no file');
  assert.deepStrictEqual(recvNr.routes, [], 'expectBackup is never called');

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

  // Mirrored deletion is off: a missing item is never taken for a deleted one, whatever access
  // the phone reports. No media.has is sent and every receipt stays.
  for (const perm of ['ok', 'partial', undefined]) {
    fs.rmSync(file);
    fs.rmSync(pictures, { recursive: true, force: true });
    const v = world();
    if (perm === undefined) delete v.hub.state.media.perm;
    else v.hub.state.media.perm = perm;
    await v.backup.act({ a: 'set', on: true, deletes: true, albums: { 10: 'Camera' } });
    await settle(v.backup);
    v.library['10'] = [];
    const hasBefore = v.sent.filter((m) => m.t === T.MEDIA_HAS).length;
    v.backup.kick(true);
    await settle(v.backup);
    const label = perm === undefined ? 'no perm' : perm;
    assert.strictEqual(v.sent.filter((m) => m.t === T.MEDIA_HAS).length, hasBefore, `${label}: media.has is not sent`);
    assert.deepStrictEqual(v.trashed, [], `${label}: nothing is moved to the Trash`);
    assert.ok(v.backup.data.phones.phone1.done.i1, `${label}: the receipt stays`);
    // An existence answer nobody asked for changes nothing either.
    v.backup.onAnswer({ t: T.MEDIA_HAS, keys: [] });
    await settle(v.backup);
    assert.ok(v.backup.data.phones.phone1.done.i1, `${label}: an unsolicited answer removes nothing`);
    assert.deepStrictEqual(v.trashed, [], `${label}: still nothing in the Trash`);
  }

  // The deletion setting is no longer read: the view always says off.
  fs.rmSync(file);
  const del = world();
  await del.backup.act({ a: 'set', deletes: true });
  assert.strictEqual(del.backup.view.deletes, false, 'the view says deletes off');

  // Stop during a pass with deletes on: nothing goes to the Trash, the receipt stays.
  fs.rmSync(file);
  fs.rmSync(pictures, { recursive: true, force: true });
  const s = world();
  await s.backup.act({ a: 'set', on: true, deletes: true, albums: { 10: 'Camera' } });
  await settle(s.backup);
  s.library['10'] = [];
  s.backup.kick(true);
  s.backup.stop();
  await settle(s.backup);
  assert.deepStrictEqual(s.trashed, [], 'Stop: nothing is moved to the Trash');
  assert.ok(s.backup.data.phones.phone1.done.i1, 'the receipt stays');

  // Photos off while a batch is pending: withdrawn, and a late result takes nothing.
  fs.rmSync(file);
  fs.rmSync(pictures, { recursive: true, force: true });
  const q = world();
  await q.backup.act({ a: 'set', albums: { 10: 'Camera' } });
  let issuedQ = '';
  const sendQ = q.hub.server.sendToClient;
  q.hub.server.sendToClient = (m) => { if (m.t === T.MEDIA_BACKUP) { issuedQ = m.batch; return; } return sendQ(m); };
  await q.backup.act({ a: 'set', on: true });
  await until(() => issuedQ);
  q.hub.settings.media = false;
  q.backup.recheck();
  assert.deepStrictEqual(q.backup.opts.receiver().withdrawn, [issuedQ], 'Photos off withdraws the issued batch');
  q.backup.opts.receiver().emit('backup', { batch: issuedQ, ok: true, placed: [path.join(cam, 'IMG_1.jpg')] });
  await settle(q.backup);
  assert.ok(!q.backup.data.phones.phone1.done.i1, 'a late result after revocation is not recorded');
  assert.ok(!q.backup.data.phones.phone1.failed.i1, 'and the item is not marked failed');

  // Videos off withdraws a pending video, never a pending photo.
  fs.rmSync(file);
  fs.rmSync(pictures, { recursive: true, force: true });
  const vid = world();
  vid.library['10'] = [vid.library['10'][1]]; // the video only
  await vid.backup.act({ a: 'set', albums: { 10: 'Camera' }, videos: true });
  let issuedV = '';
  const sendV = vid.hub.server.sendToClient;
  vid.hub.server.sendToClient = (m) => { if (m.t === T.MEDIA_BACKUP) { issuedV = m.batch; return; } return sendV(m); };
  await vid.backup.act({ a: 'set', on: true });
  await until(() => issuedV);
  await vid.backup.act({ a: 'set', videos: false });
  assert.deepStrictEqual(vid.backup.opts.receiver().withdrawn, [issuedV], 'a pending video is withdrawn when videos go off');
  vid.backup.stop();

  fs.rmSync(file);
  fs.rmSync(pictures, { recursive: true, force: true });
  const pic = world();
  pic.library['10'] = [pic.library['10'][0]]; // the photo only
  await pic.backup.act({ a: 'set', albums: { 10: 'Camera' }, videos: true });
  let issuedP = '';
  const sendP = pic.hub.server.sendToClient;
  pic.hub.server.sendToClient = (m) => { if (m.t === T.MEDIA_BACKUP) { issuedP = m.batch; return; } return sendP(m); };
  await pic.backup.act({ a: 'set', on: true });
  await until(() => issuedP);
  await pic.backup.act({ a: 'set', videos: false });
  assert.deepStrictEqual(pic.backup.opts.receiver().withdrawn, [], 'a pending photo is not withdrawn when videos go off');
  pic.backup.stop();

  // Videos turned off during the busy wait: the queued video is never registered.
  fs.rmSync(file);
  fs.rmSync(pictures, { recursive: true, force: true });
  const vw = world();
  vw.library['10'] = [vw.library['10'][1]]; // the video only
  vw.backup.opts.busyWaitMs = 5;
  vw.hub.phoneSession = 0;
  await vw.backup.act({ a: 'set', albums: { 10: 'Camera' }, videos: true });
  moves = 0;
  vw.backup.opts.receiver().busy = () => {
    if (++moves === 1) setTimeout(() => { vw.backup.data.phones.phone1.videos = false; }, 1);
    return moves < 2;
  };
  await vw.backup.act({ a: 'set', on: true });
  await settle(vw.backup);
  assert.ok(!vw.sent.some((m) => m.t === T.MEDIA_BACKUP), 'a video turned off while waiting is not asked for');
  assert.deepStrictEqual(vw.backup.opts.receiver().routes, [], 'the receiver is never asked to register it');

  // The batch's album removed after issue, another album still picked: withdrawn.
  fs.rmSync(file);
  fs.rmSync(pictures, { recursive: true, force: true });
  const ab = world();
  await ab.backup.act({ a: 'set', albums: { 10: 'Camera', 20: 'Screenshots' } });
  let issuedAb = '';
  let itemAb = '';
  const sendAb = ab.hub.server.sendToClient;
  ab.hub.server.sendToClient = (m) => { if (m.t === T.MEDIA_BACKUP) { issuedAb = m.batch; itemAb = m.id; return; } return sendAb(m); };
  await ab.backup.act({ a: 'set', on: true });
  await until(() => issuedAb);
  assert.strictEqual(itemAb, 'i3', 'the first item is the second album’s');
  await ab.backup.act({ a: 'set', albums: { 10: 'Camera' } });
  assert.deepStrictEqual(ab.backup.opts.receiver().withdrawn, [issuedAb], 'its album removed: withdrawn');
  ab.backup.stop();

  // A completion that arrives after Photos was switched off, with no recheck: no receipt.
  fs.rmSync(file);
  fs.rmSync(pictures, { recursive: true, force: true });
  const late = world();
  await late.backup.act({ a: 'set', albums: { 10: 'Camera' } });
  let issuedLate = '';
  const sendLate = late.hub.server.sendToClient;
  late.hub.server.sendToClient = (m) => { if (m.t === T.MEDIA_BACKUP) { issuedLate = m.batch; return; } return sendLate(m); };
  await late.backup.act({ a: 'set', on: true });
  await until(() => issuedLate);
  late.hub.settings.media = false;
  late.backup.opts.receiver().emit('backup', { batch: issuedLate, ok: true, placed: [path.join(cam, 'IMG_1.jpg')] });
  await settle(late.backup);
  assert.ok(!late.backup.data.phones.phone1.done.i1, 'no receipt after the setting turned off');
  assert.ok(!late.backup.data.phones.phone1.failed.i1, 'and the item is not marked failed');

  // Folder names: nothing a system refuses.
  assert.strictEqual(folderName('a/b:c*', 'X'), 'a b c');
  assert.strictEqual(folderName('..', 'X'), 'X');
  assert.strictEqual(folderName('CON', 'X'), 'X');

  for (const b of made) b.stop(); // no retry timer or pending wait outlives the test

  fs.rmSync(tmp, { recursive: true, force: true });
  console.log('photo-backup: ok');
})().catch((e) => { console.error(e); process.exit(1); });
