// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Run with: node --test shared/test/shared-engine-perf.test.js
'use strict';

const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { test } = require('node:test');
const { encodeEvents } = require('../inputlane.js');
const { IosUsbScreen } = require('../iosusb.js');
const { PhoneDrive } = require('../phonedrive.js');

test('EVENTS keeps the newest contiguous suffix in wire order, including an exact fit', () => {
  const small = { es: 0x12345678, json: Buffer.from('é') };
  const large = { es: 9, json: Buffer.alloc(1157, 42) };
  const expected = Buffer.concat([Buffer.from('02090000008504', 'hex'), large.json,
    Buffer.from('785634120200c3a9', 'hex')]);
  assert.deepEqual(encodeEvents([small, large, small]), expected);
  const tooBig = { es: 10, json: Buffer.alloc(1166) };
  assert.deepEqual(encodeEvents([small, tooBig, small]), Buffer.from('01785634120200c3a9', 'hex'));
  assert.equal(encodeEvents([small, tooBig]), null);
});

test('PhoneDrive cached stats keep the first exact match, sidecar precedence and listing lifetime', async () => {
  const dir = '/sdcard/DCIM';
  const drive = new PhoneDrive({ mounter: { hide: /^hidden$/, sidecar: /^\._/ } });
  const names = ['Pic', 'pic', 'Pic', 'hidden', '._pic'];
  const listing = names.map((name, i) => `regular file\t${i}\t1\t${dir}/${name}`).join('\n');
  drive._sh = async () => ({ out: listing });
  drive.sidecars.set(`${dir}/._pic`, { data: Buffer.alloc(7), mtime: 99 });
  const entries = await drive._list('fake', dir);
  drive._sh = async () => assert.fail('unexpected stat while the listing is fresh');
  const stat = name => drive._stat('fake', `${dir}/${name}`);
  assert.equal(await stat('Pic'), entries[0]);
  assert.equal(await stat('pic'), entries[1]);
  assert.equal(await stat('PIC'), null);
  assert.equal(await stat('hidden'), null);
  assert.equal((await stat('._pic')).size, 7);
  drive._changed(`${dir}/Pic`);
  drive._sh = async () => ({ out: 'regular file\t42\t2' });
  assert.equal((await stat('Pic')).size, 42);
});

function header(flags, size) {
  const h = Buffer.alloc(12);
  h.writeBigUInt64BE(flags);
  h.writeUInt32BE(size, 8);
  return h;
}

test('USB screen preserves frame bytes, flags and config across split and coalesced reads', () => {
  const config = Buffer.from([0, 0, 1, 103]);
  const key = Buffer.alloc(2048, 123);
  const packets = Buffer.concat([
    header(1n << 63n | 900n, 1200), header(1n << 63n | 900n, 16384),
    header(1n << 62n, config.length), config, header(1n << 61n | 17n, key.length), key, header(23n, 0),
  ]);
  for (const step of [1, 37, packets.length]) {
    const screen = new IosUsbScreen();
    const stream = new EventEmitter();
    const frames = [];
    screen.on('video', f => frames.push(f));
    screen._read(stream);
    const wire = Buffer.from(packets);
    for (let i = 0; i < wire.length; i += step) stream.emit('data', wire.subarray(i, i + step));
    wire.fill(0);
    assert.deepEqual(screen.size, { width: 900, height: 1200 });
    assert.equal(screen.config, frames[0].data);
    assert.deepEqual(frames, [
      { config: true, key: false, pts: 0, data: config },
      { config: false, key: true, pts: 17, data: key },
      { config: false, key: false, pts: 23, data: Buffer.alloc(0) },
    ]);
  }
});

test('USB screen withholds incomplete frames and stops on an oversized header', () => {
  for (const size of [2, 8 * 1024 * 1024 + 1]) {
    const screen = new IosUsbScreen();
    const stream = new EventEmitter();
    screen.on('video', () => assert.fail('unexpected frame'));
    screen._read(stream);
    stream.emit('data', Buffer.concat([header(1n, size), Buffer.from([1])]));
    assert.equal(screen.closed, size > 2);
  }
});
