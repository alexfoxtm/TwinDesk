// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The files engine in Multi-device (shared/meshfx2.js, shared/meshfx2-engine.js): files go through
// it both ways with every session at once, and a device reaches only its own session's files.
'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const https = require('https');
const crypto = require('crypto');
const P = require('../../../shared/protocol.js');
const { plan } = require('../../../shared/fx2-engine.js');
const { describe, test: run, after } = require('node:test');
const { node, close, waitFor, pair, linked } = require('./lib/mesh.js');
const { fxOf } = require('../peer.js');

const T = P.T;
const tests = [];
const test = (name, fn) => tests.push([name, fn]);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'meshfx2-'));
const file = (name, bytes) => {
  const p = path.join(dir, name);
  fs.writeFileSync(p, crypto.randomBytes(bytes));
  return p;
};
const sha = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const sessionsOf = (n) => (n.hub ? n.hub.sessions : n.sessions);
const sess = (a, b) => sessionsOf(a).get(b.id);
const shut = (...ns) => { for (const n of ns) { const m = sessionsOf(n).fxShared.fx2; if (m) m.fx2.close(); } close(...ns); };

// A receiver as the apps' (drop.js, filerecv.js): files it expects go to its tmp, adopted when checked.
function receiver(n) {
  const r = { expect: new Map(), done: new Map(), ranges: new Map() };
  sessionsOf(n).fxShared.hooks.push({
    target: (id) => (r.expect.has(id) ? r.expect.get(id) : null),
    untarget: () => {},
    range: (id, i, hash) => {
      const list = r.ranges.get(id) || [];
      list.push({ i, hash });
      r.ranges.set(id, list);
    },
    adopt: (id) => r.done.set(id, 'ok'),
    fail: (id, why) => r.done.set(id, 'failed: ' + why),
  });
  return r;
}

async function sendOne(from, r, id, p) {
  r.expect.set(id, path.join(dir, `in-${id}`));
  const sum = await from.fx.send(id, p, fs.statSync(p).size, () => {});
  from.send({ t: T.FILE_END, id, sha256: sum, ...from.fx.endFields(id) });
  await waitFor(() => r.done.has(id), `${id} adopted`);
  assert.strictEqual(r.done.get(id), 'ok');
  assert.strictEqual(sha(r.expect.get(id)), sha(p), 'the same bytes');
  assert.strictEqual(from.fx.last.way, 'fx2', 'through the files engine');
}

test('two guests of one host: files both ways through the engine, at once', async () => {
  const A = await node('A');
  const B = await node('B');
  const C = await node('C');
  try {
    await pair(B, A);
    await pair(C, A);
    await waitFor(() => linked(A, B) && linked(A, C), 'B and C linked to A');
    const aB = sess(A, B), aC = sess(A, C), bA = sess(B, A), cA = sess(C, A);
    assert.ok(aB.ctx.fx2 > 0 && bA.link.fx2Port === aB.ctx.fx2, 'the welcome gave the engine port');
    assert.strictEqual(aB.fx.describe().next, 'fx2');
    assert.strictEqual(bA.fx.describe().next, 'fx2');
    const onA = receiver(A), onB = receiver(B), onC = receiver(C);
    // All at once: B and C up to A, A down to both.
    await Promise.all([
      sendOne(bA, onA, 'b-up', file('b-up', 9 * 1024 * 1024 + 3)), // big: parallel ranges
      sendOne(cA, onA, 'c-up', file('c-up', 300 * 1024)),
      sendOne(aB, onB, 'a-down-b', file('a-down-b', 2 * 1024 * 1024)),
      sendOne(aC, onC, 'a-down-c', file('a-down-c', 1024)),
    ]);
  } finally {
    shut(A, B, C);
  }
});

test('a device reaches only its own session\'s files; one leaving stops only its own', async () => {
  const A = await node('A');
  const B = await node('B');
  const C = await node('C');
  try {
    await pair(B, A);
    await pair(C, A);
    await waitFor(() => linked(A, B) && linked(A, C), 'B and C linked to A');
    const aB = sess(A, B), aC = sess(A, C);
    const p = file('secret', 5000);
    const served = aB.fx2v.serve('secret', p, 5000, () => {}).catch((e) => e); // for B
    await new Promise((r) => setTimeout(r, 50));
    const get = (token) => new Promise((resolve, reject) => {
      const req = https.request({ host: '127.0.0.1', port: aB.ctx.fx2, path: '/twindesk/fx2/secret?i=0&off=0&len=5000&total=5000', method: 'GET', headers: { 'x-twindesk-fx': token }, rejectUnauthorized: false }, (res) => { res.resume(); res.on('end', () => resolve(res.statusCode)); });
      req.on('error', reject);
      req.end();
    });
    assert.strictEqual(await get(aC.ctx.fx), 404, "C's token: not its file");
    assert.strictEqual(await get(P.randomHex(16)), 403, 'no session: refused');
    assert.strictEqual(await get(aB.ctx.fx), 200, "B's token: its file");
    assert.ok(Array.isArray(await served), 'served to B');

    // C's session resets: B's file in flight goes on.
    const p2 = file('long', 1000);
    const keep = aB.fx2v.serve('keep', p2, 1000, () => {}).then(() => 'done', (e) => e.message);
    aC.fx2v.reset();
    await new Promise((r) => setTimeout(r, 50));
    const keepGet = await new Promise((resolve, reject) => {
      const req = https.request({ host: '127.0.0.1', port: aB.ctx.fx2, path: '/twindesk/fx2/keep?i=0&off=0&len=1000&total=1000', method: 'GET', headers: { 'x-twindesk-fx': aB.ctx.fx }, rejectUnauthorized: false }, (res) => { res.resume(); res.on('end', () => resolve(res.statusCode)); });
      req.on('error', reject);
      req.end();
    });
    assert.strictEqual(keepGet, 200);
    assert.strictEqual(await keep, 'done');
  } finally {
    shut(A, B, C);
  }
});

test('resumed transfers both ways send only remaining ranges and fire rangeRecv; facadeFx.send forwards have', async () => {
  const A = await node('A');
  const B = await node('B');
  try {
    await pair(B, A);
    await waitFor(() => linked(A, B), 'B linked to A');
    const aB = sess(A, B), bA = sess(B, A);
    const onA = receiver(A), onB = receiver(B);

    const p = file('res-src', 9 * 1024 * 1024 + 3);
    const src = fs.readFileSync(p);
    const ranges = plan(src.length);
    assert.strictEqual(ranges.length, 4, 'four ranges');
    const h = ranges.map((r) => crypto.createHash('sha256').update(src.subarray(r.off, r.off + r.len)).digest('hex'));
    const kept = h.slice(0, 2);
    const wantBytes = ranges[2].len + ranges[3].len;
    const expectedRanges = [{ i: 2, hash: h[2] }, { i: 3, hash: h[3] }];

    // Guest -> Host: PUT skips ranges 0-1, rangeRecv fires for ranges 2-3.
    const upPart = path.join(dir, 'in-res-up');
    fs.writeFileSync(upPart, src.subarray(0, ranges[2].off));
    onA.expect.set('res-up', { path: upPart, have: kept });
    let upBytes = 0;
    const upSum = await bA.fx.send('res-up', p, src.length, (n) => { upBytes += n; }, kept);
    const upEnd = { t: T.FILE_END, id: 'res-up', sha256: upSum, ...bA.fx.endFields('res-up') };
    assert.deepStrictEqual(upEnd.fx2, h, 'guest -> host file.end carries all 4 range hashes');
    bA.send(upEnd);
    await waitFor(() => onA.done.has('res-up'), 'res-up adopted');
    assert.strictEqual(onA.done.get('res-up'), 'ok');
    assert.strictEqual(upBytes, wantBytes, `guest -> host sent only remaining ranges (${upBytes} of ${src.length})`);
    assert.strictEqual(sha(upPart), sha(p), 'guest -> host checksum matches');
    assert.deepStrictEqual((onA.ranges.get('res-up') || []).slice().sort((a, b) => a.i - b.i), expectedRanges, 'guest -> host rangeRecv fired for ranges 2-3');

    // Host -> Guest: serve/pull skips ranges 0-1, rangeRecv fires for ranges 2-3.
    const downPart = path.join(dir, 'in-res-down');
    fs.writeFileSync(downPart, src.subarray(0, ranges[2].off));
    onB.expect.set('res-down', { path: downPart, have: kept });
    let downBytes = 0;
    const downSum = await aB.fx.send('res-down', p, src.length, (n) => { downBytes += n; }, kept);
    const downEnd = { t: T.FILE_END, id: 'res-down', sha256: downSum, ...aB.fx.endFields('res-down') };
    assert.deepStrictEqual(downEnd.fx2, h, 'host -> guest file.end carries all 4 range hashes');
    aB.send(downEnd);
    await waitFor(() => onB.done.has('res-down'), 'res-down adopted');
    assert.strictEqual(onB.done.get('res-down'), 'ok');
    assert.strictEqual(downBytes, wantBytes, `host -> guest sent only remaining ranges (${downBytes} of ${src.length})`);
    assert.strictEqual(sha(downPart), sha(p), 'host -> guest checksum matches');
    assert.deepStrictEqual((onB.ranges.get('res-down') || []).slice().sort((a, b) => a.i - b.i), expectedRanges, 'host -> guest rangeRecv fired for ranges 2-3');

    // facadeFx.send forwards `have`: resumed transfer skips kept ranges, and when fx2 is unavailable
    // FastFiles.send sees `resumed = true` and refuses the fx v1 path instead of starting at byte 0.
    const facade = fxOf({ session: bA, hub: B.hub });
    const facPart = path.join(dir, 'in-fac-res');
    fs.writeFileSync(facPart, src.subarray(0, ranges[2].off));
    onA.expect.set('fac-res', { path: facPart, have: kept });
    let facBytes = 0;
    const facSum = await facade.send('fac-res', p, src.length, (n) => { facBytes += n; }, kept);
    const facEnd = { t: T.FILE_END, id: 'fac-res', sha256: facSum, ...facade.endFields('fac-res') };
    assert.deepStrictEqual(facEnd.fx2, h, 'facadeFx file.end carries all 4 range hashes');
    bA.send(facEnd);
    await waitFor(() => onA.done.has('fac-res'), 'fac-res adopted');
    assert.strictEqual(onA.done.get('fac-res'), 'ok');
    assert.strictEqual(facBytes, wantBytes, 'facadeFx.send forwarded have so only ranges 2-3 went');
    assert.strictEqual(sha(facPart), sha(p), 'facadeFx resumed file matches');
    assert.deepStrictEqual((onA.ranges.get('fac-res') || []).slice().sort((a, b) => a.i - b.i), expectedRanges, 'facadeFx rangeRecv fired for ranges 2-3');

    bA.fx.broken2 = true;
    await assert.rejects(
      facade.send('fac-guard', p, src.length, () => {}, kept),
      (e) => e.early === true && /cannot resume/.test(e.message),
      'facadeFx.send forwards have so FastFiles.send respects resumed=true and blocks fx v1 fallback',
    );
  } finally {
    shut(A, B);
  }
});

// Distinct loopback servers and transfer IDs keep these files independent.
after(() => fs.rmSync(dir, { recursive: true, force: true }));
describe('Mesh fast files', { concurrency: 3 }, () => {
  for (const [name, fn] of tests) run(name, fn);
});
