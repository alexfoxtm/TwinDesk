// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
'use strict';

const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { test } = require('node:test');
const { NativeScreen } = require('../nativescreen.js');

function header(flags, size) {
  const h = Buffer.alloc(12);
  h.writeBigUInt64BE(flags);
  h.writeUInt32BE(size, 8);
  return h;
}

test('native packets emit only complete, independently owned frames across chunk and request boundaries', () => {
  const config = Buffer.from([0, 0, 0, 1, 103]);
  const key = Buffer.alloc(32 * 1024);
  for (let i = 0; i < key.length; i++) key[i] = i % 251;
  const stream = Buffer.concat([
    header(1n << 63n | 900n, 1200), header(1n << 63n | 1n, 50000),
    header(1n << 62n, config.length), config, header(1n << 61n | 123456n, key.length), key,
    header(7n, 0),
  ]);
  const screen = new NativeScreen({});
  const frames = [], sizes = [];
  screen.on('video', f => frames.push(f));
  screen.on('size', size => sizes.push(size));
  function connect() {
    const req = new EventEmitter();
    req.destroy = () => { req.destroyed = true; req.emit('close'); };
    req.ends = 0;
    screen._stream(req, { end() { req.ends++; } });
    return req;
  }
  for (const bytes of [1, 1400, stream.length]) {
    const req = connect();
    const wire = Buffer.from(stream);
    for (let off = 0; off < wire.length; off += bytes) req.emit('data', wire.subarray(off, off + bytes));
    wire.fill(0);
    req.emit('end');
    req.emit('close');
    assert.equal(req.ends, 1);
    assert.deepEqual(frames.splice(0), [
      { config: true, key: false, pts: 0, data: config },
      { config: false, key: true, pts: 123456, data: key },
      { config: false, key: false, pts: 7, data: Buffer.alloc(0) },
    ]);
  }
  assert.deepEqual(sizes, [{ width: 900, height: 1200 }]);
  const partial = connect();
  partial.emit('data', Buffer.concat([header(0n, key.length), key.subarray(0, 123)]));
  partial.emit('error', new Error('disconnected'));
  partial.emit('close');
  assert.equal(partial.ends, 1);
  const bad = connect();
  bad.emit('data', Buffer.concat([header(0n, 8 * 1024 * 1024 + 1), stream]));
  assert.equal(bad.destroyed, true);
  assert.deepEqual(frames, []);
});

test('async AirPlay probes fall back on failure, isolate concurrent windows and respect Stop', async t => {
  const platform = Object.getOwnPropertyDescriptor(process, 'platform');
  Object.defineProperty(process, 'platform', { value: 'darwin' });
  t.after(() => Object.defineProperty(process, 'platform', platform));
  t.mock.method(require('os'), 'release', () => '25.0.0');
  t.mock.method(require('os'), 'hostname', () => 'Desk.local');
  const calls = [], sent = [];
  t.mock.method(require('child_process'), 'execFile', (file, args, opts, done) => {
    calls.push({ file, opts, done });
  });
  const server = { current: { os: 'ios' }, sendToClient: m => sent.push(m) };
  const a = new NativeScreen(server), b = new NativeScreen(server);
  t.after(() => { a.stop(); b.stop(); });
  const started = Promise.all([a.start(), b.start()]);
  assert.deepEqual(calls.map(c => c.file), ['defaults', 'defaults']);
  assert.deepEqual(sent, []);
  calls[0].done(null, '0\n');
  calls[1].done(new Error('preference missing'));
  await new Promise(setImmediate);
  assert.deepEqual(calls.map(c => c.file), ['defaults', 'defaults', 'open', 'scutil']);
  for (const c of calls.filter(c => c.file !== 'open')) assert.equal(c.opts.timeout, 2000);
  calls[3].done(Object.assign(new Error('timeout'), { killed: true, signal: 'SIGTERM' }));
  await new Promise(setImmediate);
  assert.deepEqual(sent.map(m => [m.key, m.airplay, m.airplayOff]), [
    [a.secret, 'Desk', true], [b.secret, 'Desk', undefined],
  ]);
  a.state({ on: true });
  b.state({ on: true });
  await started;

  const stopped = new NativeScreen(server);
  const pending = stopped.start();
  stopped.stop();
  await assert.rejects(pending, /stopped/);
  calls[4].done(null, '0');
  await new Promise(setImmediate);
  assert.equal(calls.length, 5, 'no late settings launch or second name lookup');
  assert.deepEqual(sent.filter(m => m.key === stopped.secret).map(m => m.on), [false]);

  const replaced = new NativeScreen(server);
  const starting = replaced.start();
  server.current = { os: 'ios' };
  calls[5].done(null, '1');
  await assert.rejects(starting, /connection closed/);
  assert.equal(sent.some(m => m.key === replaced.secret), false);
});
