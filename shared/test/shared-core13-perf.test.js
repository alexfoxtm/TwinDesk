// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
'use strict';

const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { test } = require('node:test');
const { Engine } = require('../fx2-engine.js');
const { IosUsbScreen } = require('../iosusb.js');
const { LiveShare } = require('../rzlive.js');

function checkTimestamps() {
  const screen = new IosUsbScreen();
  const stream = new EventEmitter();
  const frames = [];
  screen._read(stream);
  screen.on('video', frame => frames.push(frame));
  const expected = [];
  for (const pts of [0n, 0xffffffffn, 1n << 32n, (1n << 53n) + 3n, (1n << 61n) - 1n]) {
    for (let bits = 0; bits < 4; bits++) {
      const packet = Buffer.alloc(13);
      packet.writeBigUInt64BE((BigInt(bits) << 61n) | pts);
      packet.writeUInt32BE(1, 8);
      packet[12] = bits;
      stream.emit('data', packet.subarray(0, 5));
      stream.emit('data', packet.subarray(5, 12));
      stream.emit('data', packet.subarray(12));
      expected.push({ config: !!(bits & 2), key: !!(bits & 1), pts: Number(pts), data: Buffer.from([bits]) });
    }
  }
  assert.deepEqual(frames, expected);
}

async function checkListing() {
  const live = new LiveShare({});
  const volume = '月 & 🌊 (ReZume)';
  const names = ['._A#%?.txt', '._月 & 🌊.txt'];
  const sidecars = new Map(names.map(name => [name, { data: Buffer.alloc(0), mtime: 1 }]));
  live.shares.set('share', { volume, file: names[0], made: new Set(), sidecars, at: 1 });
  const root = '/share/' + encodeURIComponent(volume) + '/';
  let body;
  await live._handle({ method: 'PROPFIND', url: root, headers: { depth: '1' }, resume() {} },
    { writeHead(code) { assert.equal(code, 207); }, end(xml) { body = xml; } });
  assert.deepEqual([...body.matchAll(/<D:href>(.*?)<\/D:href>/g)].map(m => m[1]),
    [root, ...names.map(name => root + encodeURIComponent(name))]);
}

test('USB timestamps match the 61-bit reference and WebDAV children are encoded once', async () => {
  checkTimestamps();
  await checkListing();
});

test('FX2 cancellation drops only that transfer’s pending progress, even on ID reuse', t => {
  const events = [];
  const engine = new Engine(m => events.push(m));
  t.after(() => {
    clearTimeout(engine.countTimer);
    engine.handle({ op: 'reset' });
  });
  function receive(id, lengths) {
    const src = Object.assign(new EventEmitter(), { resume() {}, destroy() {} });
    const file = { fd: null, got: 0, reqs: new Set([src]) };
    engine.incoming.set(id, file);
    engine._takeRange(id, file, { off: 0, len: 1024 }, src);
    for (const n of lengths) src.emit('data', Buffer.alloc(n));
  }
  const id = 'file-🌊';
  receive(id, [3, 5]);
  receive('other', [4, 6]);
  engine.handle({ op: 'cancel', id });
  receive(id, [7, 8]);
  engine._flushCount('other', 'recv');
  engine._flushCount(id, 'recv');
  assert.deepEqual(events, [
    { ev: 'bytes', id: 'other', dir: 'recv', n: 10 },
    { ev: 'bytes', id, dir: 'recv', n: 15 },
  ]);
});
