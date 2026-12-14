// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/foldershare.js: Delete and Rename from the phone act on a link in the shared folder, never on
// what it points to; a file streaming to the phone stops when the phone may no longer reach its folder.
// Run: node shared/test/foldershare-links.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { EventEmitter } = require('events');
const { Writable } = require('stream');
const { FolderShare } = require('../foldershare.js');

(async () => {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'td-fslinks-')));
  const mine = path.join(base, 'Mine');
  const keep = path.join(mine, 'Keep');
  fs.mkdirSync(keep, { recursive: true });
  fs.writeFileSync(path.join(keep, 'a.txt'), 'precious');
  fs.symlinkSync(keep, path.join(mine, 'Shortcut'));
  const app = { hub: { shareServe: true, shareFolder: mine }, drive: { folders: [] } };
  const hub = { settings: app.hub, getSettings: () => app, phone: { deviceId: 'PHONE', address: '1.2.3.4' }, server: { sendToClient() {} }, save() {} };
  const fsh = new FolderShare(hub, { mounter: {}, defaultFolder: mine, tls: () => null });
  fsh._ctx = () => hub.phone;

  // Reading through the link still reaches its target (inside the folder)...
  assert.strictEqual(await fsh._local('Shortcut'), keep);
  // ...but Delete and Rename get the link itself.
  assert.strictEqual(await fsh._local('Shortcut', undefined, { entry: true }), path.join(mine, 'Shortcut'));
  assert.strictEqual(await fsh._local('../x', undefined, { entry: true }), null);
  assert.strictEqual(await fsh._local('Shortcut/../../x', undefined, { entry: true }), null);

  // Through the handler: delete the link, the folder it pointed to stays.
  fsh.capture = { owner: {}, deviceId: 'PHONE', address: '1.2.3.4', token: fsh.token, roots: [{ name: 'Mine', real: mine }], virtual: false, closers: new Set() };
  fsh._currentCapture = () => true;
  fsh._allowed = () => true;
  const call = (method, url) => new Promise((resolve) => {
    const req = new EventEmitter();
    Object.assign(req, { method, url, headers: {}, socket: { remoteAddress: '1.2.3.4' }, resume() {} });
    const res = { writeHead(code) { this.code = code; }, end() { resolve(this.code); }, on() {}, once() {}, destroy() {} };
    fsh._handle(req, res);
  });
  assert.strictEqual(await call('POST', `/${fsh.token}/delete?p=Shortcut`), 204);
  assert.ok(!fs.existsSync(path.join(mine, 'Shortcut')), 'the link is gone');
  assert.strictEqual(fs.readFileSync(path.join(keep, 'a.txt'), 'utf8'), 'precious', 'its target is untouched');

  // Rename a link: the link moves, the target keeps its name.
  fs.symlinkSync(keep, path.join(mine, 'Link2'));
  assert.strictEqual(await call('POST', `/${fsh.token}/rename?p=Link2&name=Link3`), 200);
  assert.ok(fs.lstatSync(path.join(mine, 'Link3')).isSymbolicLink());
  assert.ok(fs.statSync(keep).isDirectory(), 'Keep keeps its name');

  // A stream from the folder is cut once sharing goes off; one still allowed is left alone.
  let destroyed = 0;
  const res = { destroy() { destroyed++; } };
  fsh._track('Keep/a.txt', mine, res);
  await fsh._cut();
  assert.strictEqual(destroyed, 0, 'still shared: carries on');
  app.hub.shareServe = false;
  await fsh._cut();
  assert.strictEqual(destroyed, 1, 'sharing off: stopped now');
  assert.strictEqual(fsh.live.size, 0);

  // Only the folders still shared with the phone keep streaming: unshare one, another stays.
  const other = path.join(base, 'Other');
  fs.mkdirSync(other);
  fs.writeFileSync(path.join(other, 'b.txt'), 'b');
  const cut = { n: 0, destroy() { this.n++; } };
  const kept = { n: 0, destroy() { this.n++; } };
  app.drive.folders = [{ id: 'aaaaaaaa', name: 'Other', path: other, devices: ['PHONE'] }];
  fsh._track('Keep/a.txt', mine, cut);
  fsh._track('b.txt', other, kept);
  await fsh._cut();
  assert.strictEqual(cut.n, 1, 'folder no longer shared: stopped now');
  assert.strictEqual(kept.n, 0, 'folder still shared: carries on');
  app.drive.folders = [];
  await fsh._cut();
  assert.strictEqual(kept.n, 1, 'no folder left: stopped now');

  // A real download through the handler is tracked and cut, not run to the end.
  fs.writeFileSync(path.join(keep, 'big.bin'), Buffer.alloc(2 * 1024 * 1024));
  let sent = 0;
  const sink = new Writable({ highWaterMark: 1024, write(chunk, enc, cb) { sent += chunk.length; /* held: the read pauses */ } });
  sink.writeHead = () => {};
  const get = new EventEmitter();
  Object.assign(get, { method: 'GET', url: `/${fsh.token}/file?p=Keep/big.bin`, headers: {}, socket: { remoteAddress: '1.2.3.4' }, resume() {} });
  fsh._handle(get, sink);
  while (!fsh.live.size) await new Promise((r) => setImmediate(r));
  await fsh._cut();
  assert.ok(sink.destroyed, 'the download is cut');
  assert.ok(sent < 2 * 1024 * 1024, 'not the whole file');

  // Turning the server off ends what streams too.
  const srv = { n: 0, destroy() { this.n++; } };
  fsh._track('Keep/a.txt', mine, srv);
  await fsh._serve(false);
  assert.strictEqual(srv.n, 1);
  assert.strictEqual(fsh.live.size, 0);

  fs.rmSync(base, { recursive: true, force: true });
  console.log('foldershare-links: ok');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
