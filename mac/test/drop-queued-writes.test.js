// TwinDesk — GPL-3.0, see LICENSE.
'use strict';

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const Module = require('node:module');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { T, FILE_CHUNK_BYTES } = require('../../shared/protocol.js');
const { plan } = require('../../shared/fx2-engine.js');

function receiver(t) {
  const load = Module._load;
  t.mock.method(Module, '_load', function (id, ...args) {
    return id === 'electron' ? {} : load.call(this, id, ...args);
  });
  const { Drop } = require('../drop.js');
  const { FileClip } = require('../fclip.js');
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'td-queue-'));
  const ctx = { deviceId: 'peer', authed: true, ws: { readyState: 1 } };
  const sent = [];
  const server = Object.assign(new EventEmitter(), { current: ctx, sendToClient: m => sent.push(m) });
  const files = { folder, acceptDrops: true, copyKeys: 'Control+Alt+C', pasteKeys: 'Control+Alt+V' };
  const opts = { server, getSettings: () => ({ files }), helper: new EventEmitter() };
  const drop = new Drop(opts);
  const clip = new FileClip({ ...opts, drop });
  t.after(() => {
    fs.rmSync(drop._keptRoot(), { recursive: true, force: true });
    fs.rmSync(folder, { recursive: true, force: true });
  });
  const send = (type, m) => server.emit('t:' + type, m, ctx, ctx.ws);
  return { folder, drop, clip, sent, send };
}

test('short vector writes resume at the exact byte, including a partially written chunk', async t => {
  const { drop, clip, sent, send } = receiver(t);
  const key = (code, type = T.K_KEY_DOWN) => clip.intercept({ t: type, code });
  for (const code of ['AltRight', 'ControlLeft', 'ControlRight', 'KeyA']) assert.equal(key(code), false);
  assert.equal(key('KeyC'), true);
  assert.equal(key('KeyC', T.K_KEY_UP), true);
  assert.deepEqual(sent.pop(), { t: T.FCLIP_KEY, action: 'copy' });

  const data = crypto.randomBytes(9 * 1024 * 1024);
  const offset = plan(data.length)[1].off;
  const offer = { drop: 'send', count: 1, name: 'data', size: data.length };
  send(T.FILE_OFFER, { ...offer, id: 'first', batch: 'cut' });
  send(T.FILE_CHUNK, { id: 'first', seq: 0, data: data.subarray(0, offset) });
  await drop.active.get('first').q;
  send(T.FILE_CANCEL, { id: 'first', batch: 'cut', pause: true });
  send(T.FILE_OFFER, { ...offer, id: 'next', batch: 'continue', cont: 'cut' });
  const transfer = drop.active.get('next');
  assert.equal(transfer.expectedOff, offset);
  send(T.FILE_RESUME, { id: 'next', off: offset });
  const writev = fs.writev;
  const calls = t.mock.method(fs, 'writev', (fd, buffers, pos, cb) => {
    const part = pos === offset ? [buffers[0], buffers[1].subarray(0, 7)] : buffers;
    writev(fd, part, pos, cb);
  });
  for (let off = offset, seq = 0; off < data.length; off += FILE_CHUNK_BYTES) {
    send(T.FILE_CHUNK, { id: 'next', seq: seq++, off, data: data.subarray(off, off + FILE_CHUNK_BYTES) });
  }
  send(T.FILE_END, { id: 'next', sha256: crypto.createHash('sha256').update(data).digest('hex') });
  await transfer.completion;
  assert.equal(calls.mock.calls[1].arguments[2], offset + FILE_CHUNK_BYTES + 7);
  assert.equal(transfer.pending, 0);
  assert.ok(fs.readFileSync(transfer.final).equals(data));
});

test('malformed offers and a stalled write leave the previous copy and destination intact', async t => {
  const { folder, drop, clip, sent, send } = receiver(t);
  send(T.FCLIP_OFFER, { id: 'old', items: [{ name: 'safe' }] });
  send(T.FCLIP_OFFER, { id: 'bad', items: [null] });
  assert.equal(clip.incoming.id, 'old');
  const offer = { id: 'file', batch: 'b', drop: 'send', count: 1, size: 2, name: 'a:b' };
  send(T.FILE_OFFER, { ...offer, rel: { toString: null } });
  assert.equal(sent.pop().t, T.FILE_REFUSE);
  assert.equal(drop.batches.size, 0);
  const existing = path.join(folder, 'a_b');
  fs.writeFileSync(existing, 'keep');
  send(T.FILE_OFFER, offer);
  const transfer = drop.active.get(offer.id);
  t.mock.method(fs, 'writev', (fd, buffers, pos, cb) => process.nextTick(cb, null, 0));
  for (const seq of [0, 1]) send(T.FILE_CHUNK, { id: offer.id, seq, data: Buffer.from('x') });
  send(T.FILE_END, { id: offer.id, sha256: crypto.createHash('sha256').update('xx').digest('hex') });
  await transfer.completion;
  assert.match(sent.find(m => m.t === T.FILE_DONE).error, /no progress/);
  assert.equal(transfer.pending, 0);
  assert.equal(transfer.fd, null);
  assert.deepEqual(fs.readdirSync(folder), ['a_b']);
  assert.equal(fs.readFileSync(existing, 'utf8'), 'keep');
});
