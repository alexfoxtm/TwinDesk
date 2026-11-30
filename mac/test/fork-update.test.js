'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { ForkUpdate } = require('../fork-update');

async function fixture(t, size = 512 * 1024 + 31) {
  const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'td-fork-update-'));
  t.after(() => fs.promises.rm(dir, { recursive: true, force: true }));
  const apkPath = path.join(dir, 'app.apk');
  const configPath = path.join(dir, 'build');
  const bytes = Buffer.alloc(size, 0x72);
  await fs.promises.writeFile(apkPath, bytes);
  await fs.promises.writeFile(configPath, 'CURRENT_PROJECT_VERSION = 78\n');
  const server = new EventEmitter();
  const ws = { readyState: 1, OPEN: 1 };
  const ctx = { authed: true, deviceId: 'phone', os: 'android', ws };
  const replies = [];
  server.current = ctx;
  server.send = (target, message) => { assert.equal(target, ctx); replies.push(message); return true; };
  const update = new ForkUpdate({ server, apkPath, configPath });
  const check = { t: 'fork.update.check', check: 'a'.repeat(32), package: 'io.github.alexfoxtm.twindesk.android', versionCode: 100077 };
  return { update, ctx, ws, replies, check, bytes, server, apkPath };
}

test('a newer same-version fork APK streams in exact bounded chunks to its authenticated Android owner', async (t) => {
  const f = await fixture(t, 4 * 512 * 1024 + 31);
  await f.update.receive(f.check, f.ctx, f.ws);
  const offer = f.replies.shift();
  assert.equal(offer.version, '3.2.1');
  assert.equal(offer.versionCode, 100078);
  assert.equal(offer.size, f.bytes.length);
  assert.equal(offer.window, 4);
  const received = [];
  for (let offset = 0; offset < offer.size;) {
    await f.update.receive({ t: 'fork.update.request', id: offer.id, offset }, f.ctx, f.ws);
    const chunk = f.replies.shift();
    assert.equal(chunk.offset, offset);
    const bytes = Buffer.from(chunk.data, 'base64');
    assert.ok(bytes.length <= 512 * 1024);
    offset += bytes.length;
    assert.equal(chunk.done, offset === offer.size);
    received.push(bytes);
  }
  assert.deepEqual(Buffer.concat(received), f.bytes);
  await f.update.receive({ ...f.check, versionCode: 100078 }, f.ctx, f.ws);
  assert.equal(f.replies.shift().available, false);

  await f.update.receive(f.check, f.ctx, f.ws);
  const windowed = f.replies.shift();
  const batches = [];
  for (let offset = 0; offset < windowed.size;) {
    const request = { t: 'fork.update.request', id: windowed.id, offset, count: windowed.window };
    await Promise.all([
      f.update.receive(request, f.ctx, f.ws),
      f.update.receive(request, f.ctx, f.ws),
    ]);
    const chunks = f.replies.splice(0);
    assert.equal(chunks.length, Math.min(4, Math.ceil((windowed.size - offset) / windowed.chunk)));
    for (const chunk of chunks) {
      assert.equal(chunk.offset, offset);
      const bytes = Buffer.from(chunk.data, 'base64');
      assert.ok(bytes.length <= windowed.chunk);
      offset += bytes.length;
      assert.equal(chunk.done, offset === windowed.size);
      batches.push(bytes);
    }
  }
  assert.deepEqual(Buffer.concat(batches), f.bytes);
  assert.equal(f.update.sessions.has(f.ws), false);

  await f.update.receive(f.check, f.ctx, f.ws);
  const congested = f.replies.shift();
  f.ws.bufferedAmount = 4 * (Math.ceil(512 * 1024 / 3) * 4 + 256);
  const drained = f.update.receive({ t: 'fork.update.request', id: congested.id, offset: 0, count: 4 }, f.ctx, f.ws);
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(f.replies.length, 0, 'an already full queue cannot admit another updater window');
  f.ws.bufferedAmount = 0;
  await drained;
  assert.equal(f.replies.length, 4, 'the same request progresses once the socket drains');
});

test('wrong, retired, cancelled, replayed and changed-file requests cannot yield APK bytes', async (t) => {
  const f = await fixture(t);
  await f.update.receive(f.check, f.ctx, {});
  assert.equal(f.replies.length, 0);
  await f.update.receive(f.check, f.ctx, f.ws);
  const offer = f.replies.shift();
  const request = { t: 'fork.update.request', id: offer.id, offset: 0 };
  await f.update.receive({ ...request, id: 'b'.repeat(32) }, f.ctx, f.ws);
  await f.update.receive({ ...request, offset: 17 }, f.ctx, f.ws);
  for (const count of [0, 5, 1.5, null, '4']) {
    await f.update.receive({ ...request, count }, f.ctx, f.ws);
  }
  assert.equal(f.replies.length, 0);
  f.ctx.ws = { readyState: 1 };
  await f.update.receive(request, f.ctx, f.ws);
  assert.equal(f.replies.length, 0);
  f.ctx.ws = f.ws;
  await f.update.receive(request, f.ctx, f.ws);
  f.replies.length = 0;
  await f.update.receive(request, f.ctx, f.ws);
  assert.equal(f.replies.length, 0);
  await f.update.receive({ t: 'fork.update.cancel', id: offer.id }, f.ctx, f.ws);
  await f.update.receive({ ...request, offset: 512 * 1024 }, f.ctx, f.ws);
  assert.equal(f.replies.length, 0);
  await f.update.receive(f.check, f.ctx, f.ws);
  const second = f.replies.shift();
  await fs.promises.appendFile(f.apkPath, 'changed');
  await assert.rejects(f.update.receive({ ...request, id: second.id }, f.ctx, f.ws));
  assert.equal(f.replies.length, 0);

  for (const stop of ['cancel', 'retire', 'expire', 'changed']) {
    const mid = await fixture(t, 4 * 512 * 1024 + 31);
    await mid.update.receive(mid.check, mid.ctx, mid.ws);
    const candidate = mid.replies.shift();
    const send = mid.server.send;
    mid.server.send = (ctx, m) => {
      const sent = send(ctx, m);
      if (m.t === 'fork.update.chunk') {
        if (stop === 'cancel') void mid.update.receive({ t: 'fork.update.cancel', id: candidate.id }, mid.ctx, mid.ws);
        else if (stop === 'retire') mid.ctx.ws = { readyState: 1 };
        else if (stop === 'expire') mid.update.sessions.get(mid.ws).until = 0;
        else fs.appendFileSync(mid.apkPath, 'changed');
      }
      return sent;
    };
    const download = mid.update.receive({ t: 'fork.update.request', id: candidate.id, offset: 0, count: 4 }, mid.ctx, mid.ws);
    if (stop === 'changed') await assert.rejects(download, /changed/);
    else await download;
    assert.equal(mid.replies.length, 1, stop + ' stops the current window after its first frame');
    assert.equal(mid.replies[0].offset, 0);
    assert.equal(mid.replies[0].done, false);
  }

  const queued = await fixture(t);
  await queued.update.receive(queued.check, queued.ctx, queued.ws);
  const held = queued.replies.shift();
  queued.ws.bufferedAmount = 4 * (Math.ceil(512 * 1024 / 3) * 4 + 256);
  const waiting = queued.update.receive({ t: 'fork.update.request', id: held.id, offset: 0, count: 4 }, queued.ctx, queued.ws);
  await queued.update.receive({ t: 'fork.update.cancel', id: held.id }, queued.ctx, queued.ws);
  await waiting;
  assert.equal(queued.replies.length, 0, 'cancelling a congested request never queues later data');
});
