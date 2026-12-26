// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Run with node --test shared/test/shared-core14-perf.test.js
'use strict';

const assert = require('node:assert/strict');
const dgram = require('node:dgram');
const dns = require('node:dns');
const { test } = require('node:test');
const { UhidKeyboard, uhidKey } = require('../uhidkbd.js');
const R = require('../tetherrelay.js');
const Sidebar = require('../sidebar-model.js');
const Timeline = require('../timeline.js');

test('HID reports stay byte-identical and skip a repeat or a key outside the six', () => {
  const sent = [];
  const ctl = {
    uhidCreate: (...args) => sent.push(['create', ...args]),
    uhidInput: (_id, report) => sent.push(report.toString('hex')),
  };
  assert.equal(uhidKey(ctl, true, 'ShiftLeft', true), true);
  assert.equal(uhidKey(ctl, true, 'KeyA', true), true);
  assert.equal(uhidKey(ctl, true, 'KeyA', true), true);
  assert.deepEqual(sent.slice(1), ['0200000000000000', '0200040000000000']);
  const board = new UhidKeyboard({ uhidCreate() {}, uhidInput: (_id, report) => sent.push(report.toString('hex')) });
  for (const code of ['KeyA', 'KeyB', 'KeyC', 'KeyD', 'KeyE', 'KeyF', 'KeyG']) board.key(code, true);
  assert.equal(sent.at(-1), '000005060708090a');
  const held = sent.length;
  board.key('KeyG', true);
  board.key('KeyA', false); // older than the six newest: the report bytes do not change
  board.key('KeyZ', false);
  assert.equal(sent.length, held);
  board.key('KeyB', false);
  assert.equal(sent.at(-1), '0000060708090a00');
  board.release();
  assert.equal(sent.at(-1), '0000000000000000');
  assert.equal(board.release(), undefined);
  assert.equal(uhidKey(ctl, false, 'KeyC', true), false);
  assert.equal(sent.at(-1), '0000000000000000');
  assert.equal(uhidKey({ key() {} }, true, 'KeyA', true), false);
});

test('tether packets keep addresses, windows and checksums, including odd IPv4 text', () => {
  const flow = { src: '10.0.0.8', sport: 54321, dst: '1.2.3.4', dport: 443 };
  const mss = Buffer.from([2, 4, 0x05, 0xb4]);
  const packets = [
    ['ack', R.tcpPacket(flow, 0x10, 1, 2, 65535), '450000280000400040062cc3010203040a00000801bbd43100000001000000025010ffffcbd70000'],
    ['data', R.tcpPacket(flow, 0x18, 100, 200, 1000, Buffer.from([1, 2, 255])), '4500002b0000400040062cc0010203040a00000801bbd43100000064000000c8501803e8c6b800000102ff'],
    ['syn', R.tcpPacket(flow, 0x02, 9, 0, 65535, null, mss), '4500002c0000400040062cbf010203040a00000801bbd43100000009000000006002ffffb4230000020405b4'],
    ['udp', R.udpPacket('10.0.0.8', 1, '1.1.1.1', 53, Buffer.from('hi')), '4500001e0000400040112ec60a0000080101010100010035000a8b316869'],
    ['udp0', R.udpPacket('0.0.0.0', 0, '0.0.0.0', 0, Buffer.alloc(0)), '4500001c0000400040113ad20000000000000000000000000008ffde'],
    ['wide', R.tcpPacket(flow, 0x10, 0xffffffff, 0, 999999), '450000280000400040062cc3010203040a00000801bbd431ffffffff000000005010ffffcbda0000'],
    ['closed', R.tcpPacket(flow, 0x10, 1, 2, 0), '450000280000400040062cc3010203040a00000801bbd431000000010000000250100000cbd70000'],
  ];
  for (const [name, packet, hex] of packets) {
    assert.equal(packet.toString('hex'), hex, name);
    const pseudo = R.sum16(packet, 12, 20) + packet[9] + (packet.length - 20);
    assert.equal(R.fold(R.sum16(packet, 0, 20)), 0, name + ' ip');
    assert.equal(R.fold(R.sum16(packet, 20, packet.length, pseudo)), 0, name + ' l4');
  }
  const zeros = Buffer.alloc(20);
  const odd = [
    ['1.2.3.08', '255.255.255.255', 1, 2, 3, 8, 255, 255, 255, 255],
    ['1.2.3.', '10.0.0.1', 1, 2, 3, 0, 10, 0, 0, 1],
    ['1.2.3', '10.0.0.1', 1, 2, 3, 0, 10, 0, 0, 1],
    ['1.2.3.1e2', '8.8.4.4', 1, 2, 3, 100, 8, 8, 4, 4],
    ['1.2.3.256', '1.2.3.4', 1, 2, 3, 0, 1, 2, 3, 4],
    ['+1.+2.+3.+4', '1.2.3.4', 1, 2, 3, 4, 1, 2, 3, 4],
    ['1.2.3.4 ', ' 8.8.8.8', 1, 2, 3, 4, 8, 8, 8, 8],
  ];
  for (const [src, dst, ...bytes] of odd) {
    const packet = R.ipPacket(6, src, dst, zeros, 16);
    assert.deepEqual([...packet.subarray(12, 20)], bytes, src);
    assert.equal(R.fold(R.sum16(packet, 0, 20)), 0, src);
  }
  assert.throws(() => R.ipPacket(6, 0x01020304, '1.2.3.4', zeros, 16), TypeError);
});

test('DNS packets follow a changed resolver list and an explicit server', () => {
  const origServers = dns.getServers;
  const origCreate = dgram.createSocket;
  const sent = [];
  dgram.createSocket = () => ({ on() {}, send(_payload, _port, host) { sent.push(host); }, close() {} });
  const relays = [];
  try {
    dns.getServers = () => ['8.8.8.8'];
    const relay = new R.Relay(() => {});
    relays.push(relay);
    const query = (sport) => R.udpPacket('10.0.0.8', sport, R.DNS_IP, 53, Buffer.from('q'));
    relay.feed(query(1000));
    relay.feed(query(1000));
    dns.getServers = () => ['[2001:4860:4860::8888]:53', '9.9.9.9'];
    relay.feed(query(1000));
    dns.getServers = () => ['127.0.0.1'];
    relay.feed(query(1002));
    const pinned = new R.Relay(() => {}, { dnsServer: '4.4.4.4', dnsPort: 5353 });
    relays.push(pinned);
    pinned.feed(query(1003));
    assert.deepEqual(sent, ['8.8.8.8', '8.8.8.8', '9.9.9.9', '1.1.1.1', '4.4.4.4']);
  } finally {
    for (const relay of relays) relay.close();
    dns.getServers = origServers;
    dgram.createSocket = origCreate;
  }
});

test('sidebar names still merge on case, space and NFC, and connected devices stay separate', () => {
  const tiles = Sidebar.buildTiles({
    peers: [
      { id: 'off', name: 'Mac  Book', os: 'mac', state: 'offline', connected: false },
      { id: 'on', name: 'Desk', os: 'mac', state: 'connected', connected: true, selected: true, rtt: 4 },
      { id: 'on2', name: 'desk', os: 'mac', state: 'connected', connected: true },
      { id: 'fold', name: 'mac book', os: 'mac', state: 'offline', connected: false },
      { id: 'pad', name: 'Mac Book', os: 'ios', state: 'offline', connected: false },
      { id: 'gap', name: 'A\tB\nC', os: 'linux', state: 'offline', connected: false },
      { id: 'gap2', name: 'a b c', os: 'linux', state: 'offline', connected: false },
      { id: 'lowtab', name: 'my\tphone', os: 'android', state: 'offline', connected: false },
      { id: 'lownl', name: 'my\nphone', os: 'android', state: 'offline', connected: false },
      { id: 'lowcr', name: 'my\rphone', os: 'android', state: 'offline', connected: false },
      { id: 'lowvt', name: 'my\vphone', os: 'android', state: 'offline', connected: false },
      { id: 'lowff', name: 'my\fphone', os: 'android', state: 'offline', connected: false },
      { id: 'lowsp', name: 'my phone', os: 'android', state: 'offline', connected: false },
      { id: 'cafe', name: 'Café', os: 'mac', state: 'offline', connected: false },
      { id: 'cafe2', name: 'Cafe\u0301', os: 'mac', state: 'offline', connected: false },
      { id: 'nbsp', name: 'A\u00A0B', os: 'win', state: 'offline', connected: false },
      { id: 'nbsp2', name: 'a b', os: 'win', state: 'offline', connected: false },
    ],
    phones: [{ id: 'near', name: '  Phone\t1 ', os: 'ios', connecting: true }],
    cables: [{ id: 'wire', name: 'phone 1', os: 'ios' }],
  });
  assert.deepEqual(tiles.map((tile) => tile.id), ['on', 'on2', 'near', 'off', 'pad', 'gap', 'lowtab', 'cafe', 'nbsp']);
  assert.deepEqual(tiles.find((tile) => tile.id === 'off').forget, ['off', 'fold']);
  assert.deepEqual(tiles.find((tile) => tile.id === 'lowtab').forget, ['lowtab', 'lownl', 'lowcr', 'lowvt', 'lowff', 'lowsp']);
  assert.deepEqual(tiles.find((tile) => tile.id === 'cafe').forget, ['cafe', 'cafe2']);
  assert.deepEqual(tiles.find((tile) => tile.id === 'nbsp').forget, ['nbsp', 'nbsp2']);
  assert.equal(tiles.find((tile) => tile.id === 'near').cable, 'wire');
  const many = Array.from({ length: 300 }, (_, i) => ({ id: 'n' + i, name: 'Device ' + i, os: 'mac', state: 'offline', connected: false }));
  many.push({ id: 'again', name: 'device 0', os: 'mac', state: 'offline', connected: false });
  const crowded = Sidebar.buildTiles({ peers: many });
  assert.equal(crowded.length, 300);
  assert.deepEqual(crowded[0].forget, ['n0', 'again']);
});

test('timeline search keeps notification pairs apart and drops a stale row after its text changes', () => {
  const rows = [
    { kind: 'notif', id: 'bc', at: 1, title: 'kept', meta: { origin: 'a' } },
    { kind: 'notif', id: 'c', at: 2, title: 'old', meta: { origin: 'ab' } },
    { kind: 'notif', id: 'c', at: 5, title: 'newer', meta: { origin: 'ab' } },
    { kind: 'notif', id: 'x', at: 3, title: 'first empty', meta: { origin: '' } },
    { kind: 'notif', id: 'x', at: 4, title: 'second empty', meta: {} },
    { kind: 'notif', id: 'z', at: 6, title: 'obj', meta: { origin: { toString() { return 'z'; } } } },
    { kind: 'notif', id: 'z', at: 7, title: 'obj2', meta: { origin: {} } },
    { kind: 'clip', id: 'x', at: 9, title: 'Hello   World' },
    { kind: 'file', id: 'f', at: 8, title: 'notes.txt', path: '/tmp/My File.txt' },
  ];
  const items = Timeline.dedupeSort(rows);
  assert.deepEqual(items.map((item) => [item.at, item.title]), [
    [9, 'Hello   World'],
    [8, 'notes.txt'],
    [7, 'obj2'],
    [5, 'newer'],
    [4, 'second empty'],
    [1, 'kept'],
  ]);
  assert.deepEqual(Timeline.filter(items, { query: 'HELLO   world' }).map((item) => item.at), [9]);
  assert.deepEqual(Timeline.filter(items, { query: '   ' }).map((item) => item.at), [9, 8, 7, 5, 4, 1]);
  assert.deepEqual(Timeline.filter(items, { category: 'file', query: 'my file' }).map((item) => item.path), ['/tmp/My File.txt']);
  assert.deepEqual(Timeline.filter(items, { category: 'missing', query: 'obj' }).map((item) => item.at), [7]);
  assert.deepEqual(Timeline.counts(items, 'empty'), { all: 1, clip: 0, notif: 1, file: 0, call: 0 });
  assert.equal(Timeline.counts(null, '').all, 0);
  assert.equal(Timeline.filter(undefined, { query: 'x' }).length, 0);
  assert.throws(() => Timeline.filter(items, null), TypeError);
  const clip = items.find((item) => item.kind === 'clip');
  assert.equal(Timeline.matchQuery(clip, 'hello world'), true);
  clip.title = 'Replaced';
  assert.equal(Timeline.matchQuery(clip, 'hello world'), false);
  assert.equal(Timeline.matchQuery(clip, 'replaced'), true);
  const built = Timeline.build({
    notifs: { history: [{ at: 2, id: 'same', title: 'One', from: 'left' }, { at: 4, id: 'same', title: 'Two', from: 'left' }, { at: 3, id: 'same', title: 'Other', from: 'right' }] },
  });
  assert.deepEqual(built.map((item) => [item.at, item.title, item.meta.origin]), [[4, 'Two', 'left'], [3, 'Other', 'right']]);
});
