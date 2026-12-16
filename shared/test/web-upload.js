// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// TwinDesk Web uploads into the received files folder: a name is never handed out over a link whose
// target is gone, and a finished upload never replaces one that appeared meanwhile or is written
// where it points.
// Run with: node shared/test/web-upload.js
'use strict';

const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Readable } = require('stream');

let WebHub;
try {
  ({ WebHub } = require('../web/webhub.js'));
} catch (e) {
  // Only a missing ws (installed by the hosted job; a bare checkout may lack it) skips. Anything
  // else - the hub gone, a syntax error, a missing fork module - is a failure, never a skip.
  if (e.code !== 'MODULE_NOT_FOUND' || !/'ws'/.test(e.message)) throw e;
  console.log('web-upload: hub skipped (' + e.message + ')');
  process.exit(0);
}

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-webup-'));
  const recv = fs.mkdtempSync(path.join(os.tmpdir(), 'td-webup-recv-'));
  const key = 'disposable-test-key';
  const dev = { id: 'browser', name: 'browser', os: 'ios', keyHash: crypto.createHash('sha256').update(key).digest('hex') };
  const received = [];
  const hub = new WebHub({
    dir, getCfg: () => ({}), self: () => ({ id: 'pc', name: 'PC', os: 'mac' }),
    receivedDir: () => recv, onReceived: (paths) => received.push(...paths),
  });
  hub.devices.push(dev);
  const token = hub._token(dev);

  // One upload; after() runs once the destination name has been chosen and before the bytes land.
  function upload(name, after) {
    return new Promise((resolve) => {
      const req = new Readable({ read() {} });
      req.headers = { 'x-twindesk-token': token, 'content-type': 'text/plain' };
      req.url = '/api/upload?name=' + encodeURIComponent(name);
      const res = {
        headersSent: false,
        writeHead(code) { this.code = code; this.headersSent = true; },
        end(body) { resolve({ code: this.code || 200, body: String(body || '') }); },
      };
      hub._upload(req, res, new URL('http://x' + req.url));
      if (after) after();
      req.push(Buffer.from('payload'));
      req.push(null);
    });
  }

  // A link left in the folder is never handed out: the upload takes the next name, and the link
  // and its target are left alone.
  const outside = path.join(recv, 'outside.txt');
  fs.symlinkSync(outside, path.join(recv, 'a.txt'));
  const first = await upload('a.txt');
  assert.strictEqual(first.code, 200, first.body);
  assert.strictEqual(JSON.parse(first.body).name, 'a 2.txt');
  assert.strictEqual(fs.readFileSync(path.join(recv, 'a 2.txt'), 'utf8'), 'payload');
  assert.ok(fs.lstatSync(path.join(recv, 'a.txt')).isSymbolicLink(), 'the link is left as it was');
  assert.ok(!fs.existsSync(outside), 'nothing written where the link pointed');

  // A link that appears after the name was chosen is refused, not replaced.
  const late = await upload('b.txt', () => fs.symlinkSync(path.join(recv, 'late-target.txt'), path.join(recv, 'b.txt')));
  assert.strictEqual(late.code, 500, 'the upload is refused');
  assert.ok(fs.lstatSync(path.join(recv, 'b.txt')).isSymbolicLink(), 'the late link stays');
  assert.ok(!fs.existsSync(path.join(recv, 'late-target.txt')), 'nothing written where it points');
  assert.ok(!fs.existsSync(path.join(recv, 'b.txt.twindesk-part')), 'the part file is cleared');

  // A free name still receives the file, and it is reported once.
  const plain = await upload('c.txt');
  assert.strictEqual(plain.code, 200, plain.body);
  assert.strictEqual(JSON.parse(plain.body).name, 'c.txt');
  assert.strictEqual(fs.readFileSync(path.join(recv, 'c.txt'), 'utf8'), 'payload');
  assert.deepStrictEqual(received, [path.join(recv, 'a 2.txt'), path.join(recv, 'c.txt')]);

  // Forgetting the device while its upload is still on the way commits nothing: no chat item is
  // written back for it, the file is not delivered, and the part file is cleared.
  assert.ok(hub._chat(dev.id).length > 0, 'the device has a conversation before it is forgotten');
  const receivedBefore = received.length;
  const afterForget = await upload('late.txt', () => hub.forget(dev.id));
  assert.notStrictEqual(afterForget.code, 200, 'an upload that outlived its device is refused');
  assert.deepStrictEqual(hub.devices, [], 'the device stays forgotten');
  assert.strictEqual(hub._byToken(token), null, 'the old file token no longer matches');
  assert.ok(!fs.existsSync(hub._chatFile(dev.id)), 'no chat item is written back');
  assert.strictEqual(received.length, receivedBefore, 'nothing is delivered');
  assert.ok(!fs.existsSync(path.join(recv, 'late.txt')), 'the file is not kept');
  assert.ok(!fs.existsSync(path.join(recv, 'late.txt.twindesk-part')), 'the part file is cleared');

  fs.rmSync(dir, { recursive: true, force: true });
  fs.rmSync(recv, { recursive: true, force: true });
  console.log('web-upload: ok');
})().catch((e) => { console.error(e); process.exit(1); });
