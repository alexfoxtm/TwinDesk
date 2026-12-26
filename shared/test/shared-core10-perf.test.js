// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const W = require('../layout-world.js');
const { MeshDebug, BLE_MAX } = require('../meshdebug.js');

test('a fallback display ignores its stale anchor until real monitors split the crossing', () => {
  const world = { mac: { x: 0, y: 0 }, peer: { x: 100, y: 0, ox: -50, oy: -20 } };
  const ids = Object.keys(world);
  const displays = {
    mac: [{ id: 'main', x: -80, y: 30, w: 100, h: 200 }],
    peer: [null, { id: 'bad', x: -500, y: -500, w: 0, h: 40 }],
  };
  const phone = id => id === 'peer';
  const right = () => W.stretches(world, displays, ids, 'mac', undefined, phone).right;
  assert.deepEqual(right(), [{ from: 0, to: 200, at: 100, dev: 'peer', display: 'screen', gap: 0 }]);
  displays.peer.push({ id: 'lower', x: -50, y: 80, w: 100, h: 100 },
    { id: 'upper', x: -50, y: 5, w: 100, h: 75 });
  assert.deepEqual(right(), [
    { from: 25, to: 100, at: 100, dev: 'peer', display: 'upper', gap: 0 },
    { from: 100, to: 200, at: 100, dev: 'peer', display: 'lower', gap: 0 },
  ]);
});

test('mesh log search preserves decoded lines and byte caps, and rejects oversized phone replies', async () => {
  const debug = new MeshDebug({});
  const file = 'TwinDesk.log';
  const guard = { current: () => true };
  for (const [bytes, grep] of [
    [Buffer.alloc(0), 'x'],
    [Buffer.from('📱📱\r\n📱\n\nmiss\n📱'), '\ud83d'],
    [Buffer.from([0xff, 10, 0x61, 10, 0xc3]), '\ufffd'],
    [Buffer.from('one\ntwo'), 'e\nt'],
    [Buffer.from('αβ\n'.repeat(20000)), 'β'],
    [Buffer.from('last'), 'last'],
  ]) {
    const local = { files: () => [{ name: file, size: bytes.length }], read: () => bytes };
    const matches = bytes.toString('utf8').split('\n').filter(line => line.includes(grep));
    const bin = Buffer.from(matches.length ? matches.join('\n') + '\n' : '');
    const data = { file, size: bytes.length, from: 0, len: bytes.length, grep, lines: matches.length };
    assert.deepEqual(await debug._log({ file, grep }, true, local), { data, bin: bin.subarray(-BLE_MAX) });
    const phone = debug._doPhone(local, 'log', { file, grep }, guard, true);
    if (bin.length > bytes.length) await assert.rejects(phone, { code: 'log unavailable' });
    else assert.deepEqual(await phone, { data, bin });
  }
});
