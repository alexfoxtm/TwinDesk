// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/blelan.js (#65): a BLE LAN offer carries at most four private or link-local IPv4
// addresses and skips the rest. localAddresses is not exported, so drive its only caller.
'use strict';

const assert = require('assert');
const os = require('os');
const { EventEmitter } = require('events');
const P = require('../protocol.js');
const { advertiseBleLan } = require('../blelan.js');

const ip = (address, extra = {}) => ({ family: 'IPv4', internal: false, address, ...extra });

// A stubbed interface list in, the NET_LAN messages the BLE peer receives out.
function offers(interfaces) {
  const real = os.networkInterfaces;
  os.networkInterfaces = () => interfaces;
  try {
    const server = new EventEmitter();
    server.port = 47920;
    const sent = [];
    const ws = { transport: 'ble', OPEN: 1, readyState: 1, send: (raw) => sent.push(JSON.parse(raw)) };
    const ctx = { ws, deviceId: 'phone', os: P.OS.ANDROID, transport: 'ble', authed: true, released: false };
    server.current = ctx;
    advertiseBleLan(server);
    server.emit('client', ctx);
    return sent;
  } finally {
    os.networkInterfaces = real;
  }
}

// Four valid addresses survive; loopback, IPv6, public, out-of-range, malformed and duplicate
// entries do not, and the numeric family 4 counts as IPv4.
assert.deepStrictEqual(offers({
  lo0: [ip('127.0.0.1', { internal: true })],
  en0: [
    ip('192.168.1.10'),
    { family: 'IPv6', internal: false, address: 'fd00::1' },
    ip('8.8.8.8'),
    ip('172.32.0.1'),
    ip('169.254.0.4'),
    ip('169.254.255.4'),
    ip('10.1.2.256'),
    ip('100.64.0.1'),
  ],
  en1: [
    { family: 4, internal: false, address: '10.0.0.5' },
    ip('10.0.0.5'),
    ip('172.16.0.1'),
    ip('169.254.1.1'),
  ],
}), [{ t: P.T.NET_LAN, addresses: ['192.168.1.10', '10.0.0.5', '172.16.0.1', '169.254.1.1'], port: 47920 }]);

// The cap: four private addresses fill the list, so later private and link-local ones are dropped.
assert.deepStrictEqual(offers({
  eth: [ip('10.0.0.1'), ip('10.0.0.2'), ip('192.168.1.1'), ip('172.20.0.1'), ip('10.0.0.3'),
    ip('169.254.1.1'), ip('169.254.2.2')],
})[0].addresses, ['10.0.0.1', '10.0.0.2', '192.168.1.1', '172.20.0.1']);

// Nothing usable: the offer is still sent, with an empty list.
assert.deepStrictEqual(offers({ eth: [ip('8.8.8.8'), { family: 'IPv6', address: 'fd00::1' }] })[0].addresses, []);

console.log('passed: blelan');
