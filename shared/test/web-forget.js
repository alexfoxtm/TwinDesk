// TwinDesk (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// What a Web Hub leaves when a device is forgotten while its work is still running: a Shortcuts
// clipboard read answers nothing, a clipboard alert does not fire, and a download stops without
// recording or announcing itself. Run with: node shared/test/web-forget.js [shortcut|alert|download]
'use strict';

const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Writable } = require('stream');

let WebHub;
try {
  ({ WebHub } = require('../web/webhub.js'));
} catch (e) {
  // Only a missing ws (installed by the hosted job; a bare checkout may lack it) skips. Anything
  // else - the hub gone, a syntax error, a missing fork module - is a failure, never a skip.
  if (e.code !== 'MODULE_NOT_FOUND' || !/'ws'/.test(e.message)) throw e;
  console.log('web-forget: hub skipped (' + e.message + ')');
  process.exit(0);
}

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-webforget-'));
const tick = () => new Promise((r) => setImmediate(r));

function hubWith() {
  const hub = new WebHub({
    dir: fs.mkdtempSync(path.join(dir, 'hub-')),
    getCfg: () => ({}),
    self: () => ({ id: 'pc', name: 'PC', os: 'mac' }),
  });
  const key = 'disposable-test-key';
  const dev = { id: 'browser', name: 'browser', os: 'ios', keyHash: crypto.createHash('sha256').update(key).digest('hex') };
  hub.devices.push(dev);
  return { hub, dev };
}

// A Shortcuts clipboard read that is waiting when the device is forgotten answers no clipboard.
async function shortcut() {
  const { hub, dev } = hubWith();
  let answer;
  hub._readClip = () => new Promise((r) => { answer = r; });
  const req = { method: 'GET', headers: { 'x-twindesk-token': hub._token(dev) }, url: '/api/clip' };
  const res = { writeHead(code) { this.code = code; }, end(body) { this.body = String(body || ''); } };
  const pending = hub._shortcut(req, res, '/api/clip');
  hub.forget(dev.id);
  answer('the clipboard secret');
  await pending;
  await tick();
  assert.strictEqual(res.code, 401, 'a forgotten device gets no clipboard');
  assert.ok(!res.body.includes('secret'), 'and not the text either');
}

// A clipboard alert is a burst with a timer: forgetting the device clears it.
async function alert() {
  const { hub, dev } = hubWith();
  const pushed = [];
  hub.push = { send: (...a) => { pushed.push(a); return Promise.resolve({ ok: true }); } };
  hub._alert(dev, 'clip', { title: 'Copied', body: 'x', go: 'copy' });
  hub.forget(dev.id);
  assert.strictEqual(hub.alertTimers.size, 0, 'the waiting alert is cleared at Forget');
  await new Promise((r) => setTimeout(r, 1300));
  assert.strictEqual(pushed.length, 0, 'the waiting alert does not fire after Forget');
}

// A download that Forget interrupts stops, records nothing and announces nothing.
async function download() {
  const { hub, dev } = hubWith();
  const big = path.join(dir, 'big.bin');
  fs.writeFileSync(big, Buffer.alloc(2 << 20, 7));
  const item = hub._chatAdd(dev.id, { from: 'pc', kind: 'files', file: { name: 'big.bin', size: 2 << 20, path: big } });
  const sent = [];
  const real = hub._send.bind(hub);
  hub._send = (id, m) => { sent.push(m); return real(id, m); };
  const req = { method: 'GET', headers: { 'x-twindesk-token': hub._token(dev) } };
  const res = new Writable({ write(c, e, cb) { cb(); } });
  res.writeHead = () => {};
  hub._download(req, res, new URL('http://x/api/f/x'), item.file.fid);
  hub.forget(dev.id);
  assert.strictEqual(hub.streams.size, 0, 'the stream is stopped at Forget');
  res.emit('finish'); // a finish already queued from before Forget
  await new Promise((r) => setTimeout(r, 600));
  assert.strictEqual(item.file.saved || 0, 0, 'the finished download is not recorded');
  assert.ok(!sent.some((m) => m.t === 'chat.state'), 'and nothing is announced for it');
}

(async () => {
  const all = { shortcut, alert, download };
  const pick = process.argv[2];
  if (pick && !all[pick]) throw new Error(`unknown test ${pick}`);
  for (const [name, fn] of Object.entries(all)) if (!pick || pick === name) { await fn(); console.log(`web-forget ${name}: ok`); }
})().catch((e) => { console.error(e); process.exit(1); });
