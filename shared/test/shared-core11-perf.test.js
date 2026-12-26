// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
'use strict';

const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { PhoneHub } = require('../phonehub');
const { CHUNK, Ledger, Mac, itemKey } = require('../photobackup');

test('Files preserves path normalization, rejections and the 500-selection cutoff', () => {
  const sent = [];
  const server = Object.assign(new EventEmitter(), {
    current: { os: 'android', deviceId: 'phone' }, sendToClient: m => sent.push(m),
  });
  const hub = new PhoneHub({ server, getSettings: () => ({ hub: { files: true } }) });
  const paths = [null, '', '/', '.', '..', '../x', 'x/..', 'a/../b', 'a//.//b/', 'a/.../.file',
    'a/..\n', '\0a', 'x/\x1f/y', '📷/写真', '\ud800/\udc00', 'x'.repeat(1000), 'y'.repeat(1001)];
  // Reference the original segment rules, including root vs rejected for fs.list.
  function normalize(v) {
    if (typeof v !== 'string' || v.length > 1000) return null;
    const parts = v.split('/').filter(p => p && p !== '.');
    return parts.some(p => p === '..' || /[\u0000-\u001f]/.test(p)) ? null : parts.join('/');
  }
  for (const p of paths) {
    hub.ask({ t: 'fs.list', path: p });
    const expected = normalize(p);
    assert.deepEqual(sent.splice(0), expected == null ? [] : [{ t: 'fs.list', path: expected, hidden: false }]);
  }
  paths.push(...Array.from({ length: 510 }, (_, i) => 'DCIM/Camera/' + i));
  hub.ask({ t: 'fs.save', paths });
  assert.deepEqual(sent, [{ t: 'fs.save', paths: paths.map(normalize).filter(Boolean).slice(0, 500) }]);
});

test('photo chunks preserve exact bytes and discard the partial file on malformed framing', t => {
  const folder = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'core11-')));
  const ledger = new Ledger(path.join(folder, 'ledger.json'));
  const sent = [], conn = { readyState: 1 };
  const mac = new Mac(ledger, { send: m => sent.push(m), hooks: { credit: true } });
  t.after(() => { mac.unbind(); fs.rmSync(folder, { recursive: true, force: true }); });
  const item = itemKey('primary', 'v', 1);
  const chunks = [Buffer.alloc(CHUNK, 0xff), Buffer.alloc(CHUNK, 0x31), Buffer.from([0, 255, 1]), Buffer.from([2])];
  const bytes = Buffer.concat(chunks);
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  function begin(gen) {
    mac.bind(conn, 'phone', { transport: 'ip', peerPb: true, local: { on: true, folder, mrev: 1 } });
    mac.onState({ on: true, since: 0, rev: 1, perm: 'ok', loc: true, api: 30 }, conn);
    mac.onInv({ req: 'inv', scan: 'scan', sync: mac.syncReq, rev: 1, mrev: 1,
      items: [{ item, gen, size: bytes.length, name: '写真.jpg', added: Date.now() }] }, conn);
    const take = sent.at(-1);
    assert.equal(take.t, 'backup.take');
    mac.onAccept(take, conn);
    return take;
  }
  const take = begin(1);
  chunks.forEach((chunk, seq) => mac.onChunk({ ...take, seq, data: chunk.toString('base64') }, conn));
  mac.onEnd({ ...take, sha256 }, conn);
  assert.equal(sent.at(-1).t, 'backup.done');
  assert.deepEqual(fs.readFileSync(ledger.get('phone', item, 1).dest), bytes);

  for (const data of ['', 'AAA', 'A===', 'AA=A', '=AAA', 'AA\n=', 'AA\ud800=', Buffer.alloc(CHUNK + 1).toString('base64')]) {
    const next = begin(2);
    const part = mac.flight.part;
    mac.onChunk({ ...next, seq: 0, data: chunks[0].toString('base64') }, conn);
    mac.onChunk({ ...next, seq: 1, data }, conn);
    assert.equal(sent.at(-1).t, 'backup.refuse');
    assert.equal(sent.at(-1).why, 'checksum');
    assert.equal(mac.flight, null);
    assert.equal(ledger.get('phone', item, 2), null);
    assert.equal(fs.existsSync(part), false);
  }
});
