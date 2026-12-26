// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Run with node --test shared/test/shared-protocol3-perf.test.js
'use strict';

const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { test } = require('node:test');
const { match } = require('../search-index.js');
const { PhoneNet } = require('../phonenet.js');
const { PhoneRemote } = require('../phone-remote.js');

test('repeated search tracks the current label, translation, keywords and page', () => {
  const e = { t: 'Notes', k: 'ink', pageTitle: 'Drawing' };
  const other = { t: 'Tools', k: 'pencils' };
  let label = 'Crayón';
  const search = q => match(q, [other, e], x => x === e ? label : x.t);
  assert.deepEqual(search('cray'), [e]);
  label = 'Pencils';
  assert.deepEqual(search('cray'), []);
  assert.deepEqual(search('pencils'), [e, other]); // translated title wins the tie
  for (const [key, word] of Object.entries(e)) {
    assert.deepEqual(search(word), [e]);
    e[key] = 'Paper';
    assert.deepEqual(search(word), []);
  }
});

test('remote text strips controls before counting 64 code points, including a split pair', () => {
  const server = new EventEmitter();
  server.current = { os: 'android', ws: {} };
  const sent = [];
  const remote = new PhoneRemote({ server, helper: { send: (...args) => sent.push(args) },
    getSettings: () => ({}), atHome: () => true });
  remote.canType = true;
  const text = '\x80' + 'é'.repeat(63) + '\ud83d\n\ude80' + 'extra'.repeat(1024);
  server.emit('t:remote.text', { text }, server.current, server.current.ws);
  clearTimeout(remote.usingTimer);
  assert.deepEqual(sent, [['type', { text: 'é'.repeat(63) + '🚀' }]]);
});

test('fragmented CONNECT preserves the binary tail at 64 KiB and rejects overflow before dial', async () => {
  const start = Buffer.from('CONNECT example.test:443 HTTP/1.1\r\nX: ');
  const end = Buffer.from('\r\n\r\n\x00\xff\x80', 'latin1');
  const fill = Buffer.alloc(65536 - start.length - end.length, 97);
  for (const extra of [0, 1]) {
    const events = [];
    const sock = new EventEmitter();
    sock.pause = sock.resume = () => {};
    sock.destroy = () => events.push('destroy');
    sock.write = data => events.push(data);
    const proxy = new PhoneNet({ server: new EventEmitter() });
    proxy.dial = async (host, port) => {
      events.push([host, port]);
      return { write: data => events.push(data) };
    };
    proxy._pipe = () => events.push('pipe');
    proxy._http(sock, start);
    for (let i = 0; i < fill.length; i += 257) sock.emit('data', fill.subarray(i, i + 257));
    for (let i = 0; i < 3; i++) sock.emit('data', end.subarray(i, i + 1));
    sock.emit('data', Buffer.concat([end.subarray(3), Buffer.alloc(extra)]));
    await Promise.resolve();
    assert.deepEqual(events, extra ? ['destroy'] : [
      ['example.test', 443], 'HTTP/1.1 200 Connection established\r\n\r\n', end.subarray(4), 'pipe',
    ]);
  }
});
