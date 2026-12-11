// TwinDesk — GPL-3.0, see LICENSE.
// node --test mac/test/photo-move.test.js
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
const { Peer } = require('../peer.js');

const load = Module._load;
Module._load = function (id, ...args) {
  return id === 'electron' ? { shell: { showItemInFolder() { assert.fail('reveal is disabled'); } } } : load.call(this, id, ...args);
};
const { Drop } = require('../drop.js');
Module._load = load;
process.env.TWINDESK_NO_FX2 = '1';
process.env.TWINDESK_NO_IL = '1';

const bytes = Buffer.from('synthetic photo');
const sha256 = crypto.createHash('sha256').update(bytes).digest('hex');

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'td-photo-move-'));
  const ctx = { authed: true, deviceId: 'phone', name: 'Phone', os: OS.ANDROID,
    transport: 'ip', ws: { readyState: 1 }, alt: { readyState: 1 } };
  const sent = [];
  const host = Object.assign(new EventEmitter(), {
    current: ctx, clients: new Map(), https: new EventEmitter(), socketFor: (c) => c.ws, setPrimary() {},
    send(_ctx, m) { sent.push(m); return true; },
  });
  const server = new Peer(host, Object.assign(new EventEmitter(), { poke() {} }));
  const settings = { hub: { media: true }, files: { folder: dir, reveal: false, acceptDrops: false } };
  const getSettings = () => settings;
  const drop = new Drop({ server, helper: new EventEmitter(), getSettings });
  const phone = new PhoneHub({ server, getSettings, save() {}, savePhotoAs() {}, movePhotos: drop });
  t.after(() => {
    phone.stopped();
    fs.rmSync(dir, { force: true, recursive: true });
  });
  const receive = (m, ws = ctx.ws) => host.emit('message', m, ctx, ws);
  host.emit('client', ctx);
  receive({ t: T.HUB_STATE, media: { perm: 'ok', move: true, saveAs: true, trash: true } });
  const act = (a, fields) => phone.act({ do: 'move', a, key: phone.view.photoMoveKey,
    phone: { deviceId: ctx.deviceId, session: phone.phoneSession }, ...fields });
  const existing = path.join(dir, 'source.jpg');
  fs.writeFileSync(existing, 'existing');
  const get = () => sent.filter((m) => m.t === T.MEDIA_MOVE && m.a === 'get').at(-1);
  const offer = (fields, ws) => {
    const { op, id: photoId, batch } = get();
    receive({ t: T.FILE_OFFER, id: batch, count: 1, index: 0, drop: 'photo-move', op, photoId, batch,
      size: bytes.length, name: 'source.jpg', sha256, ...fields }, ws);
  };
  const stream = async () => {
    const id = get().batch;
    receive({ t: T.FILE_CHUNK, id, seq: 0, data: bytes.toString('base64') });
    receive({ t: T.FILE_END, id, sha256 });
    await drop.active.get(id)?.completion;
  };
  const see = (state) => new Promise((resolve, reject) => {
    const listener = (m) => {
      if (m.state === state) { phone.off('data', listener); resolve(m); }
      else if (['partial', 'stale', 'changedCopy'].includes(m.state)) {
        phone.off('data', listener);
        reject(new Error('Unexpected state ' + m.state));
      }
    };
    phone.on('data', listener);
  });
  return { dir, existing, ctx, sent, drop, act, offer, get, stream, see };
}

test('verified bytes are synced and read back under a free name before Take files could grant an ordinary receive', { timeout: 3000 }, async (t) => {
  const s = fixture(t);
  assert.equal(s.act('start', { ids: ['i10'] }), true);
  s.offer({}, s.ctx.alt);
  assert.equal(s.drop.active.size, 0);
  s.offer();
  const verified = s.see('verified');
  await s.stream();
  const { op } = await verified;
  assert.deepEqual(fs.readFileSync(path.join(s.dir, 'source 2.jpg')), bytes);
  assert.equal(fs.readFileSync(s.existing, 'utf8'), 'existing');
  assert.equal(s.drop.recent.length, 1);
  assert.equal(s.sent.find((m) => m.t === T.FILES_DONE).ok, true);
  assert.equal(s.act('trash', { op }), true);
  const checking = s.see('checking');
  assert.equal(s.act('trash', { op }), true);
  await checking;
  assert.deepEqual(s.sent.find((m) => m.t === T.MEDIA_MOVE && m.a === 'trash').items,
    [{ id: 'i10', size: bytes.length, sha256 }]);
});

test('a missing or mismatched whole-file offer hash fails the batch without publishing or requesting Trash', { timeout: 3000 }, async (t) => {
  const s = fixture(t);
  assert.equal(s.act('start', { ids: ['i10', 'i20'] }), true);
  s.offer({ sha256: '0'.repeat(64) });
  await s.stream();
  const partial = s.see('partial');
  s.offer({ sha256: undefined });
  const { op, done } = await partial;
  assert.equal(done, 0);
  assert.deepEqual(fs.readdirSync(s.dir), ['source.jpg']);
  assert.equal(fs.readFileSync(s.existing, 'utf8'), 'existing');
  assert.deepEqual(s.sent.filter((m) => m.t === T.FILES_DONE).map((m) => m.ok), [false, false]);
  assert.equal(s.act('trash', { op }), false);
  assert.equal(s.sent.some((m) => m.t === T.MEDIA_MOVE && m.a === 'trash'), false);
});
