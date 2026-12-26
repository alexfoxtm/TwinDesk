// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Your own relay: relay/twindesk-relay.js with shared/relay.js's RelayHost, end to end on this
// machine. A phone-like client joins, its bytes reach the "session server" and the answer comes
// back; a wrong key and an absent computer are refused. Run with: node shared/test/relay.js
'use strict';

const assert = require('assert');
const net = require('net');
const path = require('path');
const { spawn } = require('child_process');
const { EventEmitter, once } = require('events');
const R = require('../relay.js');

const PORT = 47000 + Math.floor(Math.random() * 900);
const KEY = 'test-key-123';

function client(id, key, send) {
  return new Promise((resolve) => {
    const s = net.connect({ host: '127.0.0.1', port: PORT });
    let got = '';
    s.on('connect', () => s.write(`TDR1 join ${id} ${key}\n`));
    s.on('data', (d) => {
      got += d.toString();
      if (got.startsWith('ok\n') && send) { const x = send; send = null; s.write(x); }
      if (/echo:|^no\n|^key\n/.test(got)) { s.destroy(); resolve(got); }
    });
    s.on('close', () => resolve(got));
    s.on('error', () => resolve(got));
  });
}

(async () => {
  const relay = spawn(process.execPath, [path.join(__dirname, '../../relay/twindesk-relay.js'), '--port', String(PORT), '--host', '127.0.0.1', '--key', KEY], { stdio: ['ignore', 'pipe', 'inherit'] });
  await new Promise((r) => relay.stdout.once('data', r));
  try {
    assert.deepStrictEqual(R.parseAddr('relay.example.com'), { host: 'relay.example.com', port: 47100 });
    assert.deepStrictEqual(R.parseAddr('[::1]:5000'), { host: '::1', port: 5000 });
    assert.strictEqual(R.parseAddr('http://x'), null);
    const id = R.idOf('AB:CD');
    assert.match(id, /^[0-9a-f]{32}$/);

    // No computer yet: refused.
    assert.strictEqual(await client(id, KEY), 'no\n');

    const stub = net.createServer((s) => s.on('data', (d) => s.write(`echo:${d}`)));
    const host = new R.RelayHost({ server: { https: stub }, addr: `127.0.0.1:${PORT}`, key: KEY, id });
    const ready = new Promise((r) => host.on('state', (v) => v.state === 'ready' && r()));
    host.start();
    await ready;

    assert.strictEqual(await client(id, KEY, 'hello'), 'ok\necho:hello');
    assert.strictEqual(await client(id, 'wrong', 'x'), 'key\n');
    // Two at once, each to its own.
    const [a, b] = await Promise.all([client(id, KEY, 'one'), client(id, KEY, 'two')]);
    assert.deepStrictEqual([a, b], ['ok\necho:one', 'ok\necho:two']);

    // A computer with the wrong key never gets ready.
    const bad = new R.RelayHost({ server: { https: stub }, addr: `127.0.0.1:${PORT}`, key: 'nope', id: R.idOf('x') });
    const failed = new Promise((r) => bad.on('state', (v) => v.state === 'failed' && r(v.error)));
    bad.start();
    assert.strictEqual(await failed, 'The relay’s key is wrong');
    bad.stop();

    host.stop();
    stub.close();

    // A key the wire cannot spell: shared/relay.js strips whitespace before sending, so the
    // relay must strip it too, or a key like "two words" could never match.
    const spacedPort = PORT + 1;
    const spaced = spawn(process.execPath, [path.join(__dirname, '../../relay/twindesk-relay.js'),
      '--port', String(spacedPort), '--host', '127.0.0.1', '--key', 'two words'], { stdio: ['ignore', 'pipe', 'inherit'] });
    await new Promise((r) => spaced.stdout.once('data', r));
    try {
      const spacedStub = net.createServer();
      const spacedHost = new R.RelayHost({ server: { https: spacedStub }, addr: `127.0.0.1:${spacedPort}`, key: 'two words', id: R.idOf('spaced') });
      const spacedState = new Promise((resolve) => spacedHost.on('state', (v) => (v.state === 'ready' || v.state === 'failed') && resolve(v)));
      spacedHost.start();
      assert.strictEqual((await spacedState).state, 'ready');
      spacedHost.stop();
      spacedStub.close();
    } finally {
      spaced.kill();
    }

    // A key with nothing the wire can carry must not become "no key": the relay refuses to start.
    const none = spawn(process.execPath, [path.join(__dirname, '../../relay/twindesk-relay.js'),
      '--port', String(PORT + 2), '--host', '127.0.0.1', '--key', 'ключ'], { stdio: 'ignore' });
    const left = setTimeout(() => none.kill(), 5000);
    assert.strictEqual(await new Promise((r) => none.once('exit', r)), 2);
    clearTimeout(left);

    // Switching the relay off while a phone connection is still being taken must not hand it
    // to the server afterwards.
    await new Promise((resolve, reject) => {
      const https = new EventEmitter();
      const takes = new EventEmitter();
      let delivered = 0;
      https.on('connection', () => delivered++);
      const stubRelay = net.createServer((s) => {
        s.on('error', () => {});
        s.once('data', (d) => {
          if (d.toString().startsWith('TDR1 host')) {
            s.write('ok\n');
            s.write('call 1\n');
          } else {
            takes.emit('take', s);
          }
        });
      });
      stubRelay.listen(0, '127.0.0.1', async () => {
        try {
          const midDial = new R.RelayHost({ server: { https }, addr: `127.0.0.1:${stubRelay.address().port}`, id: R.idOf('mid-dial') });
          const pending = once(takes, 'take', { signal: AbortSignal.timeout(5000) });
          const ready = new Promise((r) => { midDial.on('state', (v) => v.state === 'ready' && r()); midDial.start(); });
          const [[take]] = await Promise.all([pending, ready]);
          // Stop can reset the peer while its late reply is in flight.
          take.once('close', () => takes.emit('closed'));
          const closed = once(takes, 'closed', { signal: AbortSignal.timeout(5000) });
          midDial.stop();
          take.write('ok\n'); // release the delayed reply only after Stop
          await closed;
          assert.strictEqual(delivered, 0);
          // One already handed over is the server's: switching off does not cut it.
          const handoff = once(https, 'connection', { signal: AbortSignal.timeout(5000) });
          takes.once('take', (s) => s.write('ok\n'));
          const later = new R.RelayHost({ server: { https }, addr: `127.0.0.1:${stubRelay.address().port}`, id: R.idOf('later') });
          later.start();
          const [given] = await handoff;
          assert.ok(given, 'handed over');
          later.stop();
          assert.ok(!given.destroyed, 'a session that is already on goes on');
          given.destroy();
          stubRelay.close();
          resolve();
        } catch (e) { reject(e); }
      });
    });

    console.log('relay: ok');
  } finally {
    relay.kill();
  }
})().catch((e) => { console.error(e); process.exit(1); });
