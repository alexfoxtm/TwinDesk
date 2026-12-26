// TwinDesk — GPL-3.0, see LICENSE.
// Run with node --test mac/test/mac-direct6-perf.test.js
'use strict';

const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const Module = require('node:module');
const { after, test } = require('node:test');
const { Phone } = require('../phone');

const electron = { app: new EventEmitter(), ipcMain: new EventEmitter() };
const load = Module._load;
Module._load = function (name) {
  return name === 'electron' ? electron : load.apply(this, arguments);
};
after(() => { Module._load = load; });
const { PhoneViews } = require('../phoneview');

test('nearby prefers the current phone, then USB, then the first discovery for each paired phone', () => {
  const server = Object.assign(new EventEmitter(), {
    current: { deviceId: 'a', name: 'Live', os: 'ios' },
  });
  const pairs = [
    { id: 'a', name: 'A', os: 'ios' },
    { id: 'b', name: 'B', os: 'android' },
    { id: 'c', name: 'C', os: 'android' },
  ];
  const seen = ['x', 'c', 'b', 'a', 'c'].map((id, i) => ({ id, address: 'host' + i, os: 'android' }));
  const phone = new Phone({ server, pairing: { list: () => pairs }, discovery: { list: () => seen } });
  phone.wired = { byDevice: new Map([['a', true], ['b', true], ['x', true]]) };
  assert.deepEqual(phone.nearby(), [
    { id: 'a', name: 'Live', os: 'ios', connected: true, usb: false },
    { id: 'b', name: 'B', os: 'android', connected: false, usb: true },
    { id: 'c', name: 'C', os: 'android', connected: false, address: 'host1', tv: false },
  ]);
  phone.wired.byDevice.clear();
  pairs.pop();
  assert.deepEqual(phone.nearby().map(p => [p.id, p.address]), [['a', undefined], ['b', 'host2']]);
});

test('sound and mic ignore malformed packets and stop at their own valid packet limit', () => {
  const views = new PhoneViews({ server: new EventEmitter(), bridge: new EventEmitter(), phone: {} });
  views.views.set(1, { id: 1, kind: 'netsound' });
  views.views.set(2, { id: 2, kind: 'mic', net: true });
  const sent = [];
  views._send = (view, channel, msg) => sent.push([view.id, channel, msg]);
  for (const [method, limit] of [['netAudio', 10], ['netMicAudio', 20]]) {
    const packets = Array.from({ length: limit }, (_, i) => String(i));
    const p = [null, ...packets, 0];
    Object.defineProperty(p, limit + 1, { get() { assert.fail('read past the packet limit'); } });
    views[method]({ p });
    assert.deepEqual(sent.pop(), [method === 'netAudio' ? 1 : 2, 'phoneview:netaudio',
      { codec: method === 'netAudio' ? 'opus' : 'pcm', p: packets }]);
  }
  assert.deepEqual(sent, []);
});
