// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/phonedrive.js, a file copied onto the mounted phone (WebDAV PUT): adb exec-in doesn't pass the
// phone's own exit status back, so only the size on the phone tells whether the file is there. The system
// takes a 201 as "copied".
// A stand-in adb writes to a temp folder; no phone, nothing mounted.
// Run with: node shared/test/phonedrive-put.js
'use strict';

const assert = require('assert');
const { mock } = require('node:test');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { PhoneDrive } = require('../phonedrive.js');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'phonedrive-put-'));
const stored = path.join(dir, 'stored');
const bin = path.join(dir, 'adb');
// exec-in: keeps at most $LIMIT bytes (a full phone) and, as adb does, reports success.
fs.writeFileSync(bin, `#!/bin/sh\nhead -c "$(cat '${dir}/limit')" > '${stored}'\ncat > /dev/null\nexit 0\n`, { mode: 0o700 });
const limit = (n) => fs.writeFileSync(path.join(dir, 'limit'), String(n));

const adb = {
  bin,
  available: true,
  run: async (args) => {
    const cmd = args[args.length - 1];
    if (cmd.startsWith(': >')) { fs.writeFileSync(stored, ''); return { code: 0, out: '' }; }
    if (cmd.startsWith('stat -c %s')) return fs.existsSync(stored) ? { code: 0, out: `${fs.statSync(stored).size}\n` } : { code: 1, out: '' };
    throw new Error(`unexpected adb command: ${cmd}`);
  },
};

(async () => {
  const drive = new PhoneDrive({
    adb, bridge: { state: 'ready', serial: 'fake', server: { current: null } }, phone: { connected: false },
    mounter: { auth: 'path', hide: /^$/, sidecar: /^\._/ },
  });
  drive.volume = 'Phone';
  await drive._listen();
  const put = (body, headers) => new Promise((resolve, reject) => {
    fs.rmSync(stored, { force: true });
    const req = http.request(`${drive._url()}/clip.bin`, { method: 'PUT', headers }, (res) => { res.resume(); res.on('end', () => resolve(res.statusCode)); });
    req.on('error', reject);
    req.end(body);
  });
  const body = Buffer.alloc(300000, 7);

  limit(body.length);
  assert.strictEqual(await put(body, { 'Content-Length': body.length }), 201, 'the whole file is there');
  assert.strictEqual(await put(body, { 'Transfer-Encoding': 'chunked' }), 201, 'and with no length given');
  assert.strictEqual(await put('', { 'Content-Length': 0 }), 201, 'an empty file');
  assert.strictEqual(await put('', { 'Transfer-Encoding': 'chunked' }), 201, 'an empty file with no length given');

  // Only the size poll is virtual. Keep the HTTP exchange and adb process real.
  const timeout = global.setTimeout;
  let elapsed = 0;
  mock.method(global, 'setTimeout', (fn, ms, ...args) => {
    if (ms !== 100) return timeout(fn, ms, ...args);
    elapsed += ms;
    return setImmediate(fn, ...args);
  });
  limit(1000);
  const short = await put(body, { 'Content-Length': body.length });
  assert.ok(short >= 400, `a file cut short on the phone is not reported as copied (got ${short})`);

  assert.strictEqual(elapsed, 3000);
  elapsed = 0;

  // Slow, but still growing: the wait goes on past the 3 s it gives a size that stands still.
  limit(body.length);
  const run = adb.run;
  let asked = 0;
  adb.run = async () => ({ code: 0, out: String(++asked >= 40 ? body.length : asked) });
  assert.strictEqual(await put(body, { 'Content-Length': body.length }), 201, 'a phone still writing is waited for');
  assert.strictEqual(elapsed, 3900);
  adb.run = run;

  drive.server.close();
  console.log('phonedrive put: ok');
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
}).finally(() => { mock.restoreAll(); fs.rmSync(dir, { recursive: true, force: true }); setImmediate(() => process.exit()); });
