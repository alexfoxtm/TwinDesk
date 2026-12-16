// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/localsend/core.js and wire.js under an untrusted peer: consent, where a file lands, off,
// limits, sending and discovery, over real loopback sockets on 127.0.0.1. Every request comes from
// a stranger, so each group is a way one could try to get more than was agreed.
// No multicast: an announce is handed to the node as the datagram it would have received.
'use strict';

const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const https = require('https');
const os = require('os');
const path = require('path');
const tls = require('tls');

const ls = require('../localsend/core.js');
const { API, PORT } = ls;

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'twindesk-localsend-hard-')));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const closers = [];

async function until(fn, what, ms = 8000) {
  const end = Date.now() + ms;
  for (;;) {
    const v = fn();
    if (v) return v;
    if (Date.now() > end) throw new Error(`timed out: ${what}`);
    await sleep(10);
  }
}

function node(name, extra = {}) {
  const save = path.join(tmp, `${name}-received`);
  fs.mkdirSync(save, { recursive: true });
  const n = new ls.LocalSend({ dir: path.join(tmp, `${name}-data`), alias: () => name, saveDir: () => save, port: 0, host: '127.0.0.1', multicast: false, cooldownMs: 300, log: process.env.LS_DEBUG ? console.error : () => {}, ...extra });
  n.save = save;
  n.offered = [];
  n.ended = [];
  n.policy = (o) => n.answer(o.id, true);
  n.on('offer', (o) => { n.offered.push(o); n.policy(o); });
  n.on('offerEnd', (e) => n.ended.push(e));
  closers.push(() => n.stop());
  return n;
}

// A request as the protocol text has it, with nothing of ours. o.identity: the client certificate
// it presents. o.destroy: a promise; when it resolves the request is torn down (the sender giving
// up). o.hold: a promise the second half of the body waits for.
function raw(port, method, target, body, headers = {}, o = {}) {
  return new Promise((resolve) => {
    const data = body == null ? null : Buffer.isBuffer(body) ? body : Buffer.from(JSON.stringify(body));
    const h = { ...headers };
    if (data && !('Transfer-Encoding' in h) && !('Content-Length' in h)) h['Content-Length'] = data.length;
    const mine = o.identity ? { key: o.identity.keyPem, cert: o.identity.certPem } : {};
    const req = https.request({ host: '127.0.0.1', port, method, path: target, rejectUnauthorized: false, agent: false, headers: h, ...mine }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const buf = Buffer.concat(chunks);
        let json = null;
        try { json = JSON.parse(buf.toString()); } catch { /* no body */ }
        resolve({ status: res.statusCode, body: buf, json });
      });
      res.on('error', () => resolve({ status: 0, error: true }));
    });
    req.on('error', () => resolve({ status: 0, error: true }));
    if (o.destroy) o.destroy.then(() => req.destroy());
    if (o.cut && data) { req.write(data); setTimeout(() => req.destroy(), 50); }
    else if (o.hold && data) { req.write(data.subarray(0, 10)); o.hold.then(() => req.end(data.subarray(10))); } else req.end(data || undefined);
  });
}

const rawInfo = { alias: 'Raw Client', version: '2.1', deviceModel: 'Test', deviceType: 'headless', fingerprint: 'ab'.repeat(32), port: PORT, protocol: 'https', download: false };
const offerOf = (files, info = rawInfo) => ({
  info,
  files: Object.fromEntries(files.map((f) => [f.id, { id: f.id, fileName: f.fileName, size: f.data.length, fileType: 'application/octet-stream', ...(f.sha256 ? { sha256: f.sha256 } : {}) }])),
});
const up = (port, s, id, tok, data, headers) => raw(port, 'POST', `${API}/upload?sessionId=${encodeURIComponent(s)}&fileId=${encodeURIComponent(id)}&token=${encodeURIComponent(tok)}`, data, headers);

// ---- 1. Consent: nothing is written before the person accepts, and an accepted offer is only
// what was offered, once, from the address that was answered. ----
async function group1() {
  const n = node('Consent');
  await n.start();
  const data = Buffer.from('consent bytes');
  const other = Buffer.from('other file');
  const files = [{ id: 'c1', fileName: 'consent.txt', data }, { id: 'c2', fileName: 'other.txt', data: other }];

  // Nothing is written, no session exists and no token is given while the question waits.
  n.policy = () => {};
  const held = raw(n.port, 'POST', `${API}/prepare-upload`, offerOf(files));
  await until(() => n.offers().length === 1, 'the offer is asked about');
  assert.deepStrictEqual(fs.readdirSync(n.save), [], 'nothing is in the folder before the answer');
  assert.strictEqual(n._sessions.size, 0, 'no session before the answer');
  assert.ok(!fs.existsSync(path.join(n.o.dir, 'localsend-incoming')), 'no staging before the answer');
  n.answer(n.offers()[0].id, true);
  const prep = await held;
  assert.strictEqual(prep.status, 200);
  const sid = prep.json.sessionId;

  // Only the files that were offered, each with its own token.
  assert.deepStrictEqual(Object.keys(prep.json.files).sort(), ['c1', 'c2']);
  assert.notStrictEqual(prep.json.files.c1, prep.json.files.c2);
  // Another session id, a file id that wasn't offered, another file's token, and another address.
  assert.strictEqual((await up(n.port, 'not-this-session', 'c1', prep.json.files.c1, data)).status, 403);
  assert.strictEqual((await up(n.port, sid, 'c3', prep.json.files.c1, data)).status, 403);
  assert.strictEqual((await up(n.port, sid, 'c1', prep.json.files.c2, data)).status, 403);
  const session = n._sessions.get(sid);
  const realIp = session.ip;
  session.ip = '10.9.9.9';
  assert.strictEqual((await up(n.port, sid, 'c1', prep.json.files.c1, data)).status, 403);
  session.ip = realIp;
  // The same bytes for the file, from the right place, with the right token: kept.
  assert.strictEqual((await up(n.port, sid, 'c1', prep.json.files.c1, data)).status, 200);
  assert.strictEqual(fs.readFileSync(path.join(n.save, 'consent.txt'), 'utf8'), 'consent bytes');
  // The same file again: no.
  assert.strictEqual((await up(n.port, sid, 'c1', prep.json.files.c1, data)).status, 403);
  assert.strictEqual((await up(n.port, sid, 'c2', prep.json.files.c2, other)).status, 200);
  await until(() => !n._sessions.has(sid), 'the session is over');
  // The token outlives the session by nothing.
  assert.strictEqual((await up(n.port, sid, 'c1', prep.json.files.c1, data)).status, 403);

  // A changed file list is another question and another session: the first token means nothing in it.
  n.policy = (o) => n.answer(o.id, true);
  const changed = [{ id: 'c1', fileName: 'renamed.txt', data: Buffer.from('changed') }];
  const prep2 = await raw(n.port, 'POST', `${API}/prepare-upload`, offerOf(changed));
  assert.strictEqual(prep2.status, 200);
  assert.notStrictEqual(prep2.json.sessionId, sid);
  assert.strictEqual((await up(n.port, prep2.json.sessionId, 'c1', prep.json.files.c1, data)).status, 403);
  assert.strictEqual((await up(n.port, prep2.json.sessionId, 'c1', prep2.json.files.c1, changed[0].data)).status, 200);
  await until(() => !n._sessions.has(prep2.json.sessionId), 'the second session is over');

  // The sender gives up while the question waits: the question goes away, and nothing is held
  // against the address (it may ask again at once).
  n.policy = () => {};
  let destroy;
  const gone = raw(n.port, 'POST', `${API}/prepare-upload`, offerOf([{ id: 'g', fileName: 'gone.txt', data }]), {}, { destroy: new Promise((r) => { destroy = r; }) });
  await until(() => n.offers().length === 1, 'the second question');
  destroy();
  await gone;
  await until(() => n.offers().length === 0, 'the question is gone');
  assert.strictEqual(n.ended.at(-1).why, 'gone');
  assert.deepStrictEqual(fs.readdirSync(n.save), ['consent.txt', 'other.txt', 'renamed.txt']);
  n.policy = (o) => n.answer(o.id, true);
  const again = await raw(n.port, 'POST', `${API}/prepare-upload`, offerOf([{ id: 'g2', fileName: 'again.txt', data }]));
  assert.strictEqual(again.status, 200, 'a sender that gave up is not in a cooldown');
  assert.strictEqual((await up(n.port, again.json.sessionId, 'g2', again.json.files.g2, data)).status, 200);
  await until(() => !n._sessions.has(again.json.sessionId), 'the third session is over');
  assert.deepStrictEqual(fs.readdirSync(n.save).sort(), ['again.txt', 'consent.txt', 'other.txt', 'renamed.txt']);
  n.stop();
  console.log('group 1 (consent): ok');
}

// ---- 2. Where files go: the sender's name decides nothing about the folder, and nothing that is
// already there is replaced or written through. ----
async function group2() {
  const n = node('Paths');
  await n.start();
  const outside = path.join(tmp, 'outside');
  fs.mkdirSync(outside, { recursive: true });
  fs.writeFileSync(path.join(outside, 'keep.txt'), 'outside');
  fs.symlinkSync(path.join(outside, 'keep.txt'), path.join(n.save, 'link.txt'));
  fs.symlinkSync(outside, path.join(n.save, 'linkdir'));
  fs.writeFileSync(path.join(n.save, 'keep.txt'), 'original');

  const send = async (files) => {
    const prep = await raw(n.port, 'POST', `${API}/prepare-upload`, offerOf(files));
    assert.strictEqual(prep.status, 200, files.map((f) => f.fileName).join(','));
    for (const f of files) assert.strictEqual((await up(n.port, prep.json.sessionId, f.id, prep.json.files[f.id], f.data)).status, 200, f.fileName);
    await until(() => !n._sessions.has(prep.json.sessionId), 'the session is over');
  };

  const long = `${'я'.repeat(400)}.jpeg`;
  const combined = `${'e\u0301'.repeat(150)}.txt`;
  const sameA = Buffer.from('first same');
  const sameB = Buffer.from('second same');
  await send([
    { id: 'p1', fileName: '../../evil.txt', data: Buffer.from('evil') },
    { id: 'p2', fileName: '..\\..\\win\\CON.txt', data: Buffer.from('con') },
    { id: 'p3', fileName: '/abs/secret:name?.txt ', data: Buffer.from('abs') },
    { id: 'p4', fileName: 'nul\u0000byte\u001f.txt', data: Buffer.from('nul') },
    { id: 'p5', fileName: '.hidden', data: Buffer.from('hidden') },
    { id: 'p6', fileName: '...', data: Buffer.from('dots') },
    { id: 'p7', fileName: long, data: Buffer.from('long') },
    { id: 'p8', fileName: combined, data: Buffer.from('combined') },
    { id: 'p9', fileName: 'keep.txt', data: Buffer.from('second keep') },
    { id: 'p10', fileName: 'same.txt', data: sameA },
    { id: 'p11', fileName: 'same.txt', data: sameB },
    { id: 'p12', fileName: 'link.txt', data: Buffer.from('through?') },
    { id: 'p13', fileName: 'linkdir/x.txt', data: Buffer.from('through a folder?') },
    { id: 'p14', fileName: 'a/../../b.txt', data: Buffer.from('b') },
  ]);

  // Everything is inside the folder, and a path that leaves it is nowhere.
  const walk = (dir, rel = '') => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const at = path.join(dir, e.name);
    const r = path.join(rel, e.name);
    if (e.isSymbolicLink()) return []; // there before the transfer; checked below
    return e.isDirectory() ? walk(at, r) : [r];
  });
  const inside = walk(n.save);
  for (const rel of inside) assert.strictEqual(fs.realpathSync(path.join(n.save, rel)), path.join(n.save, rel), `${rel} is not a link out`);
  assert.ok(!fs.existsSync(path.join(tmp, 'evil.txt')) && !fs.existsSync(path.join(tmp, 'win')) && !fs.existsSync(path.join(tmp, 'abs')), 'nothing beside the folder');

  // Each name, as stored.
  assert.strictEqual(fs.readFileSync(path.join(n.save, 'evil.txt'), 'utf8'), 'evil');
  assert.strictEqual(fs.readFileSync(path.join(n.save, 'win', '_CON.txt'), 'utf8'), 'con');
  assert.strictEqual(fs.readFileSync(path.join(n.save, 'abs', 'secret_name_.txt'), 'utf8'), 'abs');
  assert.strictEqual(fs.readFileSync(path.join(n.save, 'nul_byte_.txt'), 'utf8'), 'nul');
  assert.strictEqual(fs.readFileSync(path.join(n.save, '.hidden'), 'utf8'), 'hidden');
  assert.strictEqual(fs.readFileSync(path.join(n.save, 'file'), 'utf8'), 'dots');
  const longStored = inside.find((r) => r.startsWith('я') && r.endsWith('.jpeg'));
  assert.ok(longStored && Buffer.byteLength(path.basename(longStored)) <= 200, 'a long name is cut to the budget');
  const combinedStored = inside.find((r) => r.endsWith('.txt') && r !== 'keep.txt' && r !== 'keep (2).txt' && !r.includes(path.sep) && r.startsWith('é'));
  assert.ok(combinedStored && combinedStored.normalize('NFC') === combinedStored, 'a combined name is stored composed');
  // A name that is already there is not replaced: the old file stays, the new one is next to it.
  assert.strictEqual(fs.readFileSync(path.join(n.save, 'keep.txt'), 'utf8'), 'original');
  assert.strictEqual(fs.readFileSync(path.join(n.save, 'keep (2).txt'), 'utf8'), 'second keep');
  // Two files with one name at once: both, under different names.
  assert.strictEqual(fs.readFileSync(path.join(n.save, 'same.txt'), 'utf8'), 'first same');
  assert.strictEqual(fs.readFileSync(path.join(n.save, 'same (2).txt'), 'utf8'), 'second same');
  // A link in the folder is not written through: it is not the file that arrived.
  assert.strictEqual(fs.readFileSync(path.join(outside, 'keep.txt'), 'utf8'), 'outside');
  assert.strictEqual(fs.readFileSync(path.join(n.save, 'link (2).txt'), 'utf8'), 'through?');
  assert.strictEqual(fs.readFileSync(path.join(n.save, 'linkdir (2)', 'x.txt'), 'utf8'), 'through a folder?');
  assert.deepStrictEqual(fs.readdirSync(outside).sort(), ['keep.txt']);
  // '..' in the middle of a folder is gone, not a step up.
  assert.strictEqual(fs.readFileSync(path.join(n.save, 'a', 'b.txt'), 'utf8'), 'b');
  n.stop();
  console.log('group 2 (where files go): ok');
}

// ---- 3. Off means off: nothing listens, announces or answers after the switch, also in the middle
// of a transfer, and a restart starts from nothing. ----
async function group3() {
  const n = node('Off');
  await n.start();
  const firstPort = n.port;
  // A file on its way, held half-sent, when the switch goes off.
  const data = Buffer.alloc(64 * 1024, 7);
  const file = { id: 'o1', fileName: 'half.txt', data };
  const prep = await raw(n.port, 'POST', `${API}/prepare-upload`, offerOf([file]));
  assert.strictEqual(prep.status, 200);
  let release;
  const hold = new Promise((r) => { release = r; });
  const upload = raw(n.port, 'POST', `${API}/upload?sessionId=${prep.json.sessionId}&fileId=o1&token=${prep.json.files.o1}`, data, {}, { hold });
  await sleep(100);
  n.stop();
  release();
  const cut = await upload;
  assert.notStrictEqual(cut.status, 200, 'the upload does not finish after off');
  assert.strictEqual(n.running, false);
  assert.strictEqual(n.receiving, false);
  assert.strictEqual(n._sessions.size, 0, 'the session is over');
  assert.strictEqual(n._timers.length, 0, 'no timer runs while it is off');
  assert.deepStrictEqual(fs.readdirSync(n.save), [], 'nothing of it is kept');
  await sleep(50);
  assert.ok(!fs.existsSync(path.join(n.o.dir, 'localsend-incoming')) || fs.readdirSync(path.join(n.o.dir, 'localsend-incoming')).length === 0, 'no part is left');
  // Nothing answers on the port it had.
  assert.strictEqual((await raw(firstPort, 'GET', `${API}/info`)).status, 0);
  // Nothing is announced: announce() with something that would throw if it were used.
  n._udp = { send() { throw new Error('announced while off'); }, setMulticastInterface() {}, addMembership() {} };
  n.announce();
  n._udp = null;
  // A datagram is not heard either.
  n._onDatagram(Buffer.from(JSON.stringify({ ...n.info(true), fingerprint: 'ee'.repeat(32), alias: 'Echo' })), { address: '127.0.0.1' });
  assert.strictEqual(n.peers().length, 0);

  // On again: it listens, answers, sweeps what the last run left, and the old token is worth nothing.
  const staging = path.join(n.o.dir, 'localsend-incoming', 'left');
  fs.mkdirSync(staging, { recursive: true });
  fs.writeFileSync(path.join(staging, 'x.part'), 'left');
  await n.start();
  assert.ok(n.receiving && n.port > 0);
  assert.strictEqual((await raw(n.port, 'GET', `${API}/info`)).status, 200);
  assert.strictEqual((await up(n.port, prep.json.sessionId, 'o1', prep.json.files.o1, data)).status, 403);
  assert.ok(!fs.existsSync(path.join(n.o.dir, 'localsend-incoming', 'left')), 'a part from before is swept');
  n.stop();
  console.log('group 3 (off means off): ok');
}

// ---- 4. Limits: a body longer, shorter or endless, a slow sender, many sessions, a giant or broken
// JSON body, a huge file count, a folder that can't be written. After each: no session, no part. ----
async function group4() {
  const n = node('Limits');
  n.policy = (o) => n.answer(o.id, true);
  await n.start();
  const staging = path.join(n.o.dir, 'localsend-incoming');
  const parts = () => (fs.existsSync(staging) ? fs.readdirSync(staging).flatMap((d) => fs.readdirSync(path.join(staging, d))).length : 0);
  const data = Buffer.from('12345678');
  const open = async (id, size = data.length) => {
    const prep = await raw(n.port, 'POST', `${API}/prepare-upload`, offerOf([{ id, fileName: `${id}.bin`, data: Buffer.alloc(size) }]));
    assert.strictEqual(prep.status, 200, id);
    return prep.json;
  };
  const end = async (sid) => {
    await until(() => !n._sessions.has(sid), 'the session is over');
    await sleep(30);
    assert.strictEqual(parts(), 0, 'no part is left');
  };

  // Longer than announced, in the chunked form (no length to compare): refused at the extra byte.
  {
    const s = await open('long');
    const at = Date.now();
    const over = await up(n.port, s.sessionId, 'long', s.files.long, Buffer.alloc(data.length + 1, 1), { 'Transfer-Encoding': 'chunked' });
    assert.strictEqual(over.status, 400, `over: ${over.status}`);
    assert.ok(Date.now() - at < 5000, 'the sender is told why, not left on a socket until it times out');
    assert.strictEqual(n._sessions.get(s.sessionId).files.get('long').state, 'waiting', 'it may be sent again');
    assert.strictEqual(n._sessions.get(s.sessionId).transfer.done, 0, 'no byte of a refused body counts');
    n.cancel(`in-${s.sessionId}`);
    await end(s.sessionId);
  }
  // Shorter than announced: the sender vanishes half way.
  {
    const s = await open('short');
    const half = raw(n.port, 'POST', `${API}/upload?sessionId=${s.sessionId}&fileId=short&token=${s.files.short}`, data.subarray(0, 4), { 'Content-Length': String(data.length) }, { cut: true });
    const res = await half;
    assert.ok(res.status !== 200 || res.error, 'a short body is not a file');
    await until(() => n._sessions.get(s.sessionId).files.get('short').state === 'waiting', 'it may be sent again');
    assert.strictEqual(n._sessions.get(s.sessionId).transfer.done, 0);
    n.cancel(`in-${s.sessionId}`);
    await end(s.sessionId);
  }
  // Endless: a body that never says it is done is cut at what was offered.
  {
    const s = await open('endless');
    const huge = Buffer.alloc(1024 * 1024, 3);
    const at = Date.now();
    const res = await up(n.port, s.sessionId, 'endless', s.files.endless, huge, { 'Transfer-Encoding': 'chunked' });
    assert.strictEqual(res.status, 400, `endless: ${res.status}`);
    assert.ok(Date.now() - at < 5000, 'an endless body is answered, not held');
    assert.strictEqual(n._sessions.get(s.sessionId).transfer.done, 0);
    n.cancel(`in-${s.sessionId}`);
    await end(s.sessionId);
  }
  // A slow sender: nothing arrives for the socket's idle time, so the connection is ended, not kept.
  {
    const s = await open('slow', 1024 * 1024);
    const started = Date.now();
    const slow = raw(n.port, 'POST', `${API}/upload?sessionId=${s.sessionId}&fileId=slow&token=${s.files.slow}`, Buffer.alloc(1024 * 1024, 4), {}, { hold: new Promise(() => {}) });
    const res = await slow;
    assert.ok(res.status !== 200 && Date.now() - started >= 25_000, `slow: ${res.status} after ${Date.now() - started}ms`);
    await until(() => n._sessions.get(s.sessionId).files.get('slow').state === 'waiting', 'it may be sent again');
    assert.strictEqual(n._sessions.get(s.sessionId).transfer.done, 0);
    n.cancel(`in-${s.sessionId}`);
    await end(s.sessionId);
  }
  // Four sessions at most: the fifth is refused without a question; when one ends, it may ask.
  {
    const sids = [];
    for (let i = 0; i < 4; i++) {
      const s = await open(`many${i}`);
      sids.push(s.sessionId);
    }
    const asked = n.offered.length;
    assert.strictEqual((await raw(n.port, 'POST', `${API}/prepare-upload`, offerOf([{ id: 'm', fileName: 'm', data }]))).status, 409);
    assert.strictEqual(n.offered.length, asked, 'the fifth is not asked about');
    n.cancel(`in-${sids[0]}`);
    await end(sids[0]);
    const fifth = await open('fifth');
    n.cancel(`in-${fifth.sessionId}`);
    for (const sid of sids.slice(1)) n.cancel(`in-${sid}`);
    await end(fifth.sessionId);
    for (const sid of sids.slice(1)) await end(sid);
  }
  // A giant JSON body, with a length and without one.
  {
    const big = Buffer.from(JSON.stringify({ info: rawInfo, files: {}, pad: 'x'.repeat(5 * 1024 * 1024) }));
    const withLength = await raw(n.port, 'POST', `${API}/prepare-upload`, big);
    assert.ok(withLength.status === 400 || withLength.error, `big: ${withLength.status}`);
    const chunked = await raw(n.port, 'POST', `${API}/prepare-upload`, big, { 'Transfer-Encoding': 'chunked' });
    assert.ok(chunked.status === 400 || chunked.error, `big chunked: ${chunked.status}`);
    assert.strictEqual(n._sessions.size, 0);
    assert.strictEqual(parts(), 0);
  }
  // Broken JSON: an array, null, a string, a truncated body.
  for (const body of ['[]', 'null', '"x"', '{', '{"info":1}', '\u0000\u0001']) {
    const res = await raw(n.port, 'POST', `${API}/prepare-upload`, Buffer.from(body));
    assert.strictEqual(res.status, 400, body);
  }
  // A huge file count: 5001 is not an offer; 5000 is, and is the person's question.
  {
    const files = (count) => Object.fromEntries(Array.from({ length: count }, (_, i) => [`k${i}`, { id: `k${i}`, fileName: `f${i}.txt`, size: 0 }]));
    assert.strictEqual((await raw(n.port, 'POST', `${API}/prepare-upload`, { info: rawInfo, files: files(5001) })).status, 400);
    const many = await raw(n.port, 'POST', `${API}/prepare-upload`, { info: rawInfo, files: files(5000) });
    assert.strictEqual(many.status, 200);
    assert.strictEqual(n._sessions.get(many.json.sessionId).files.size, 5000);
    n.cancel(`in-${many.json.sessionId}`);
    await end(many.json.sessionId);
  }
  // The folder can't be written: the offer is accepted, the file is not kept, and the person can be told.
  {
    const ro = path.join(tmp, 'read-only');
    fs.mkdirSync(ro);
    fs.chmodSync(ro, 0o500);
    const r = node('ReadOnly', { saveDir: () => path.join(ro, 'inside') });
    await r.start();
    const prep = await raw(r.port, 'POST', `${API}/prepare-upload`, offerOf([{ id: 'ro', fileName: 'ro.txt', data }]));
    assert.strictEqual(prep.status, 200);
    const res = await up(r.port, prep.json.sessionId, 'ro', prep.json.files.ro, data);
    assert.strictEqual(res.status, 500, 'it says it could not store it');
    assert.strictEqual(r._sessions.get(prep.json.sessionId).files.get('ro').state, 'waiting');
    assert.strictEqual(parts(), 0);
    r.cancel(`in-${prep.json.sessionId}`);
    await until(() => !r._sessions.has(prep.json.sessionId), 'the session is over');
    fs.chmodSync(ro, 0o700);
    r.stop();
  }
  // Hundreds of connections at once: the excess is dropped, and the node still answers after.
  {
    const at = Date.now();
    const held = await Promise.all(Array.from({ length: 120 }, () => new Promise((resolve) => {
      const s = tls.connect({ host: '127.0.0.1', port: n.port, rejectUnauthorized: false });
      s.once('secureConnect', () => resolve(s));
      s.once('error', () => resolve(null));
    })));
    for (const s of held) if (s) s.destroy();
    let answer = null;
    for (let i = 0; i < 100 && !answer; i++) { const r = await raw(n.port, 'GET', `${API}/info`); if (r.status === 200) answer = r; else await sleep(100); }
    assert.ok(answer, `it answers again after ${Date.now() - at}ms`);
    assert.ok(n._server.listening);
  }
  n.stop();
  console.log('group 4 (limits): ok');
}

// A receiver written from the protocol text: a real TLS server on loopback, with the modes a
// stranger can be in (refuse, redirect, take nothing, vanish on the upload). Nothing of ours.
function fakeReceiver() {
  const id = ls.makeIdentity();
  const r = { id, mode: 'ok', prepares: [], uploads: [], cancels: [], redirected: 0, requests: 0, location: '' };
  const info = { alias: 'Fake Phone', version: '2.1', deviceModel: 'Pixel', deviceType: 'mobile', fingerprint: id.fingerprint, download: true };
  r.server = https.createServer({ key: id.keyPem, cert: id.certPem }, (req, res) => {
    r.requests++;
    const url = new URL(req.url, 'https://x');
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const body = Buffer.concat(chunks);
      const send = (status, obj, headers = {}) => { res.writeHead(status, obj ? { 'Content-Type': 'application/json', ...headers } : headers); res.end(obj ? JSON.stringify(obj) : undefined); };
      if (req.method === 'GET' && url.pathname === `${API}/info`) return send(200, info);
      if (url.pathname === `${API}/register`) return send(200, info);
      if (url.pathname === `${API}/prepare-upload`) {
        r.prepares.push({ pin: url.searchParams.get('pin'), dto: JSON.parse(body.toString()) });
        if (r.mode === 'redirect') return send(302, null, { Location: r.location });
        if (r.mode === 'no') return send(403, { message: 'Rejected' });
        if (r.mode === 'empty') return send(200, { sessionId: 'empty', files: {} });
        const ids = Object.keys(JSON.parse(body.toString()).files);
        return send(200, { sessionId: 'S 1', files: Object.fromEntries(ids.map((k) => [k, `tok-${k}`])) });
      }
      if (url.pathname === `${API}/upload`) {
        const fileId = url.searchParams.get('fileId');
        if (r.mode === 'vanish') { req.socket.destroy(); return undefined; }
        r.uploads.push({ fileId, body, length: req.headers['content-length'] });
        return send(200);
      }
      if (url.pathname === `${API}/cancel`) { r.cancels.push(url.searchParams.get('sessionId')); return send(200); }
      return send(404);
    });
  });
  closers.push(() => { r.server.close(); r.server.closeAllConnections(); });
  return new Promise((resolve) => r.server.listen(0, '127.0.0.1', () => { r.port = r.server.address().port; resolve(r); }));
}

// ---- 5. Sending: a receiver that refuses, redirects, takes nothing or vanishes; the person is
// told, and the file being sent is only ever read. ----
async function group5() {
  const a = node('Sender');
  a.seen = new Map();
  a.on('transfer', (t) => a.seen.set(t.id, t));
  await a.start();
  const src = path.join(tmp, 'send-src');
  fs.mkdirSync(src, { recursive: true });
  const file = path.join(src, 'note.txt');
  fs.writeFileSync(file, 'the bytes to send');
  const before = { body: fs.readFileSync(file, 'utf8'), mtime: fs.statSync(file).mtimeMs };

  const r = await fakeReceiver();
  const peer = await a.probe('127.0.0.1', r.port);
  assert.ok(peer.verified);
  const sendOne = async () => {
    const id = a.send(peer.id, [file]);
    const end = await until(() => { const t = a.seen.get(id); return t && t.state !== 'waiting' && t.state !== 'running' ? t : null; }, 'the transfer ends');
    return end;
  };

  // A receiver that says no.
  r.mode = 'no';
  assert.deepStrictEqual((( { state, error }) => [state, error])(await sendOne()), ['declined', 'declined']);
  assert.strictEqual(r.uploads.length, 0);

  // One that redirects elsewhere: not followed, and the other address is never asked.
  const elsewhere = https.createServer({ key: r.id.keyPem, cert: r.id.certPem }, (_req, res) => { r.redirected++; res.end(); });
  await new Promise((resolve) => elsewhere.listen(0, '127.0.0.1', resolve));
  closers.push(() => { elsewhere.close(); elsewhere.closeAllConnections(); });
  r.mode = 'redirect';
  r.location = `https://127.0.0.1:${elsewhere.address().port}${API}/prepare-upload`;
  assert.deepStrictEqual((( { state, error }) => [state, error])(await sendOne()), ['failed', 'answer']);
  assert.strictEqual(r.redirected, 0, 'the redirect is not followed');

  // One that takes none of the files, though it answered the session.
  r.mode = 'empty';
  const none = await sendOne();
  assert.strictEqual(none.state, 'done');
  assert.strictEqual(r.uploads.length, 0);

  // One that vanishes in the middle of the upload: the other side is told it is off, and the
  // transfer fails.
  r.mode = 'vanish';
  const gone = await sendOne();
  assert.deepStrictEqual([gone.state, gone.error], ['failed', 'unreachable']);
  await until(() => r.cancels.includes('S 1'), 'the cancel arrives after the upload died');

  // The file that was sent is the same file: same bytes, same time.
  assert.strictEqual(fs.readFileSync(file, 'utf8'), before.body);
  assert.strictEqual(fs.statSync(file).mtimeMs, before.mtime);
  a.stop();
  console.log('group 5 (sending): ok');
}

// ---- 6. Discovery: a datagram is anyone's. Malformed, spoofed and echoed ones change nothing;
// a device moves only when its own certificate is seen at the new address; old ones expire. ----
async function group6() {
  const a = node('Discover');
  await a.start();
  const heard = (dto, address = '127.0.0.1') => a._onDatagram(Buffer.from(typeof dto === 'string' ? dto : JSON.stringify(dto)), { address });
  const b = node('Peer');
  await b.start();
  const at = { address: '127.0.0.1' };

  // Malformed and unusable datagrams: nothing is listed.
  for (const bad of ['{nope', '[]', 'null', '"x"', '{"alias":""}', { alias: 'no fingerprint', fingerprint: 'short', protocol: 'https' }, { alias: 5, fingerprint: 'aa'.repeat(32) }]) heard(bad);
  assert.strictEqual(a.peers().length, 0);
  // A port that is not one falls back to the protocol's, as a device that gave none.
  heard({ alias: 'huge port', fingerprint: 'aa'.repeat(32), port: 999999 });
  assert.strictEqual(a.peers()[0].port, PORT);
  a._peers.clear();
  // A datagram as long as it likes is not read.
  heard({ ...b.info(true), alias: 'x'.repeat(9000) });
  assert.strictEqual(a.peers().length, 0);
  // Our own echo, even said back at us, is not a device.
  heard(a.info(true));
  assert.strictEqual(a.peers().length, 0);

  // A device is listed as it says, then checked; a datagram can't rename one that was proven.
  heard(b.info(true));
  const peer = await until(() => a.peers().find((p) => p.fingerprint === b.fingerprint && p.verified), 'it is verified');
  heard({ ...b.info(true), alias: 'Printer (do not use)' });
  await sleep(100);
  assert.strictEqual(a.peers().find((p) => p.fingerprint === b.fingerprint).alias, 'Peer');

  // It moves only when its certificate is seen at the new address: a datagram alone does not.
  const moved = node('Peer moved', { dir: b.o.dir }); // the same identity, another port
  await moved.start();
  assert.strictEqual(moved.fingerprint, b.fingerprint);
  heard({ ...b.info(true), port: moved.port + 1 }); // nothing there
  await sleep(150);
  assert.strictEqual(a.peers().find((p) => p.fingerprint === b.fingerprint).port, b.port, 'not moved by a datagram alone');
  heard({ ...b.info(true), port: moved.port });
  await until(() => a.peers().find((p) => p.fingerprint === b.fingerprint).port === moved.port, 'moved after its certificate was seen');
  assert.strictEqual(a.peers().filter((p) => p.fingerprint === b.fingerprint).length, 1);
  // The address it left is not a second entry of it.
  assert.ok(!a.peers().some((p) => p.fingerprint === b.fingerprint && p.port === b.port));

  // A peer that is not heard from again expires; one that is, stays.
  const old = a.peers().find((p) => p.fingerprint === b.fingerprint);
  old.seen = Date.now() - 200_000;
  a._expire();
  assert.strictEqual(a.peers().length, 0, 'a silent peer expires');
  heard(b.info(true));
  await until(() => a.peers().length === 1, 'heard again');
  a._expire();
  assert.strictEqual(a.peers().length, 1, 'a fresh one stays');
  a.stop();
  console.log('group 6 (discovery): ok');
}

// ---- 7. Privacy: an announcement and /info say what a stranger may know, and the log keeps no
// file name and no text that came with a file. ----
async function group7() {
  const n = node('Privacy');
  await n.start();
  const info = (await raw(n.port, 'GET', `${API}/info`)).json;
  assert.deepStrictEqual(Object.keys(info).sort(), ['alias', 'deviceModel', 'deviceType', 'download', 'fingerprint', 'port', 'protocol', 'version']);
  assert.strictEqual(info.alias, 'Privacy');
  assert.ok(!JSON.stringify(info).includes(os.homedir()), 'no home folder');
  assert.ok(!JSON.stringify(info).includes(os.hostname()), 'no computer name');
  const announce = n.info(true);
  assert.deepStrictEqual(Object.keys(announce).sort(), ['alias', 'announce', 'deviceModel', 'deviceType', 'download', 'fingerprint', 'port', 'protocol', 'version']);
  assert.ok(!('peers' in announce) && !('known' in announce) && !('files' in announce));
  n.stop();

  // The log keeps no file name and no text.
  const lines = [];
  const log = (l) => lines.push(l);
  const ro = path.join(tmp, 'log-read-only');
  fs.mkdirSync(ro);
  fs.chmodSync(ro, 0o500);
  const secret = 'private-name.txt';
  const content = 'the secret text of the file';
  const unreachable = node('LogStore', { saveDir: () => path.join(ro, 'inside'), log });
  await unreachable.start();
  const prep = await raw(unreachable.port, 'POST', `${API}/prepare-upload`, offerOf([{ id: 's', fileName: secret, data: Buffer.from(content) }]));
  assert.strictEqual(prep.status, 200);
  assert.strictEqual((await up(unreachable.port, prep.json.sessionId, 's', prep.json.files.s, Buffer.from(content))).status, 500);
  fs.chmodSync(ro, 0o700);
  unreachable.stop();
  const unmarked = node('LogMark', { mark: () => Promise.reject(new Error('no xattr')), log });
  await unmarked.start();
  const prep2 = await raw(unmarked.port, 'POST', `${API}/prepare-upload`, offerOf([{ id: 's', fileName: secret, data: Buffer.from(content) }]));
  assert.strictEqual(prep2.status, 200);
  assert.strictEqual((await up(unmarked.port, prep2.json.sessionId, 's', prep2.json.files.s, Buffer.from(content))).status, 200);
  unmarked.stop();
  assert.ok(lines.length >= 2, 'both were said');
  for (const line of lines) assert.ok(!line.includes(secret) && !line.includes(content), `the log keeps it: ${line}`);

  // An absolute-form target with an out-of-range port makes new URL throw in _route, after allow();
  // the catch that answers 500 logs the method and the path only, never the query (a session token,
  // a file name) and never the raw target.
  const routeLines = [];
  const routed = node('RouteLog', { log: (l) => routeLines.push(String(l)) });
  await routed.start();
  const absolute = (query) => `http://127.0.0.1:99999${API}/upload?${query}`;
  const token = await raw(routed.port, 'GET', absolute('sessionId=s&fileId=f&token=TOKENMARKER12345'));
  const named = await raw(routed.port, 'GET', absolute('fileName=secret-file-name.txt'));
  routed.stop();
  assert.strictEqual(token.status, 500, 'an unparseable target is a server error');
  assert.strictEqual(named.status, 500);
  assert.ok(routeLines.length >= 2, `both were logged: ${routeLines.join(' | ')}`);
  const routeLog = routeLines.join('\n');
  assert.ok(!routeLog.includes('TOKENMARKER12345'), `the log keeps the token: ${routeLog}`);
  assert.ok(!routeLog.includes('secret-file-name.txt'), `the log keeps the file name: ${routeLog}`);
  console.log('group 7 (privacy): ok');
}

// ---- 1b. The question at the app: the prompt goes away when the sender gives up, when the person
// answers on the page, and when the switch goes off. ----
async function group1wire() {
  const { startLocalSend } = require('../localsend/wire.js');
  const cfg = { localsend: { on: true } };
  const asks = [];
  const service = startLocalSend({
    dir: path.join(tmp, 'wire-data'), settings: () => cfg, save() {}, pushState() {}, name: () => 'Wire fixture',
    receivedDir: () => path.join(tmp, 'wire-received'),
    ask: (offer, signal) => new Promise((resolve) => asks.push({ offer, signal, resolve })),
    core: { host: '127.0.0.1', port: 0, multicast: false, cooldownMs: 100, log: () => {} },
  });
  closers.push(() => service.shutdown());
  await until(() => service.view().running, 'the wire starts');
  const one = { id: 'w1', fileName: 'wire.txt', data: Buffer.from('wire') };

  // The sender gives up: the question is aborted, not left on the screen.
  let destroy;
  const gone = raw(service.node.port, 'POST', `${API}/prepare-upload`, offerOf([one]), {}, { destroy: new Promise((r) => { destroy = r; }) });
  await until(() => asks.length === 1, 'the wire asks');
  assert.strictEqual(asks[0].signal.aborted, false);
  destroy();
  await gone;
  await until(() => asks[0].signal.aborted, 'the question goes away when the sender does');

  // Answered on the page: the same.
  const page = raw(service.node.port, 'POST', `${API}/prepare-upload`, offerOf([one]));
  await until(() => asks.length === 2, 'a second question');
  service.actions.lsAnswer({ id: asks[1].offer.id, accept: false });
  await page;
  await until(() => asks[1].signal.aborted, 'the question goes away when the page answers');
  await sleep(150); // past the pause after a no

  // The switch goes off while the question waits.
  const off = raw(service.node.port, 'POST', `${API}/prepare-upload`, offerOf([one]));
  await until(() => asks.length === 3, 'a third question');
  cfg.localsend.on = false;
  service.apply();
  await off;
  await until(() => asks[2].signal.aborted, 'the question goes away when the switch does');
  assert.strictEqual(service.node, null);
  console.log('group 1b (the question at the app): ok');
}

const groups = [group1, group2, group3, group4, group5, group6, group7, group1wire];

(async () => {
  for (const group of groups) await group();
  console.log('localsend-hardening: ok');
})().then((code) => code, (e) => { console.error(e); return 1; }).then((code) => {
  for (const c of closers) { try { c(); } catch { /* closed */ } }
  fs.rmSync(tmp, { recursive: true, force: true });
  process.exit(code);
});
