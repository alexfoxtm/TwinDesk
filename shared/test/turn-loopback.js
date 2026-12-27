// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The contract of shared/turn.js: an Allocate with the test credentials on 127.0.0.1 is challenged
// once, then answered with a relayed address on 127.0.0.1. Every socket is closed at the end.
// Run with: node shared/test/turn-loopback.js
'use strict';

const assert = require('assert');
const { createHash, createHmac, randomBytes } = require('crypto');
const { createConnection } = require('net');

const { Turn } = require('../turn.js');

const HOST = '127.0.0.1';
const COOKIE = 0x2112a442;
const USERNAME = 'td';
const PASSWORD = 'loopback-fixture';
const REALM = 'twindesk';

const M = { ALLOCATE: 0x0003 };
const A = {
  USERNAME: 0x0006, MESSAGE_INTEGRITY: 0x0008, ERROR_CODE: 0x0009, LIFETIME: 0x000d,
  REALM: 0x0014, NONCE: 0x0015, XOR_RELAYED_ADDRESS: 0x0016, REQUESTED_TRANSPORT: 0x0019,
  XOR_MAPPED_ADDRESS: 0x0020,
};

function attr(type, data) {
  const buf = Buffer.alloc(4 + ((data.length + 3) & ~3));
  buf.writeUInt16BE(type, 0);
  buf.writeUInt16BE(data.length, 2);
  data.copy(buf, 4);
  return buf;
}

// A request; with a key, MESSAGE-INTEGRITY over everything before it (its length counted).
function request(type, attrs, key) {
  const body = Buffer.concat(attrs);
  const header = Buffer.alloc(20);
  header.writeUInt16BE(type, 0);
  header.writeUInt16BE(body.length + (key ? 24 : 0), 2);
  header.writeUInt32BE(COOKIE, 4);
  randomBytes(12).copy(header, 8);
  const frame = Buffer.concat([header, body]);
  return key ? Buffer.concat([frame, attr(A.MESSAGE_INTEGRITY, createHmac('sha1', key).update(frame).digest())]) : frame;
}

function readAttr(frame, type) {
  for (let offset = 20; offset < frame.length;) {
    const length = frame.readUInt16BE(offset + 2);
    if (frame.readUInt16BE(offset) === type) return frame.subarray(offset + 4, offset + 4 + length);
    offset += 4 + ((length + 3) & ~3);
  }
  return null;
}

function unXor(buf) {
  assert.ok(buf && buf.length >= 8, 'an address attribute');
  assert.strictEqual(buf[1], 0x01, 'an IPv4 address');
  const port = buf.readUInt16BE(2) ^ (COOKIE >>> 16);
  const n = (buf.readUInt32BE(4) ^ COOKIE) >>> 0;
  return { ip: [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join('.'), port };
}

async function* frames(socket) {
  let buffered = Buffer.alloc(0);
  for await (const data of socket) {
    buffered = Buffer.concat([buffered, data]);
    while (buffered.length >= 20) {
      const length = 20 + buffered.readUInt16BE(2);
      if (length > buffered.length) break;
      yield buffered.subarray(0, length);
      buffered = buffered.subarray(length);
    }
  }
}

// Bound ChannelData at the queue limit, including all four TCP padding lengths.
{
  const turn = new Turn({ port: 0 });
  const from = { address: HOST, port: 43210 };
  const writes = [];
  const sock = { writableLength: 65536, write: frame => writes.push(frame) };
  const client = { sock, peers: new Map([['127.0.0.1:43210', 0x4001]]) };
  for (let n = 1; n <= 4; n++) {
    const data = Buffer.alloc(n, 0xab);
    turn._fromPeer(client, data, from);
    data.fill(0);
    assert.deepStrictEqual(writes[n - 1], Buffer.concat([Buffer.from([0x40, 1, 0, n]), Buffer.alloc(n, 0xab), Buffer.alloc(4 - n)]));
  }
  sock.writableLength++;
  turn._fromPeer(client, Buffer.alloc(1200), from);
  assert.strictEqual(client.dropped, 1);
  assert.strictEqual(writes.length, 4);
}

async function main() {
  const turn = new Turn({ port: 0, password: PASSWORD });
  await turn.start();
  const bound = turn.server.address();
  assert.strictEqual(bound.address, HOST, 'the relay listens on 127.0.0.1 only');

  const socket = createConnection(bound.port, HOST);
  socket.on('error', () => {});
  const reader = frames(socket);
  try {
    await new Promise((resolve) => socket.once('connect', resolve));

    // No credentials: one 401 with the realm and a nonce.
    const transport = attr(A.REQUESTED_TRANSPORT, Buffer.from([17, 0, 0, 0]));
    socket.write(request(M.ALLOCATE, [transport]));
    const challenge = (await reader.next()).value;
    assert.strictEqual(challenge.readUInt16BE(0), M.ALLOCATE | 0x0110, 'a 401 for an unsigned Allocate');
    const error = readAttr(challenge, A.ERROR_CODE);
    assert.strictEqual((error[2] & 7) * 100 + error[3], 401);
    const realm = readAttr(challenge, A.REALM);
    const nonce = readAttr(challenge, A.NONCE);
    assert.strictEqual(realm.toString(), REALM);
    assert.ok(nonce && nonce.length > 0, 'a nonce');

    // The test credentials: Allocate succeeds and names a relayed address on 127.0.0.1.
    const key = createHash('md5').update(`${USERNAME}:${realm}:${PASSWORD}`).digest();
    const auth = [transport, attr(A.USERNAME, Buffer.from(USERNAME)), attr(A.REALM, realm), attr(A.NONCE, nonce)];
    socket.write(request(M.ALLOCATE, auth, key));
    const allocated = (await reader.next()).value;
    assert.strictEqual(allocated.readUInt16BE(0), M.ALLOCATE | 0x0100, 'a successful Allocate');
    const relayed = unXor(readAttr(allocated, A.XOR_RELAYED_ADDRESS));
    assert.strictEqual(relayed.ip, HOST, 'the relayed address is on 127.0.0.1');
    assert.ok(relayed.port > 0, 'a relayed port');
    const mapped = unXor(readAttr(allocated, A.XOR_MAPPED_ADDRESS));
    assert.strictEqual(mapped.ip, HOST);
    assert.strictEqual(mapped.port, socket.localPort, 'the mapped address is this connection');
    const lifetime = readAttr(allocated, A.LIFETIME);
    assert.ok(lifetime && lifetime.readUInt32BE(0) > 0, 'a lifetime');
  } finally {
    socket.destroy();
    turn.stop();
  }
  console.log('passed: turn-loopback');
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
