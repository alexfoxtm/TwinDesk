// TwinDesk — GPL-3.0, see LICENSE.
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { EventEmitter } = require('node:events');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const https = require('node:https');
const os = require('node:os');
const path = require('node:path');
const { FolderShare, embeddedFolder, EMBEDDED_FOLDER } = require('../foldershare.js');

async function setup(t, embedded) {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'td-multiple-folders-'));
  const key = path.join(temp, 'key.pem'), cert = path.join(temp, 'cert.pem');
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', key, '-out', cert,
    '-days', '1', '-subj', '/CN=TwinDesk Fixture', '-addext', 'subjectAltName=IP:127.0.0.1'], { stdio: 'ignore' });
  const tls = { key: fs.readFileSync(key), cert: fs.readFileSync(cert) };
  const folders = ['first/Photos', 'second/Photos', 'secret'].map(n => path.join(temp, n));
  for (const folder of folders) fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folders[0], 'one.txt'), 'first photo');
  fs.writeFileSync(path.join(folders[1], 'two.txt'), 'second photo');
  fs.writeFileSync(path.join(folders[2], 'private.txt'), 'private');
  fs.symlinkSync(folders[2], path.join(folders[0], 'outside'));
  const owner = { readyState: 1 };
  let phone = { deviceId: 'galaxy', address: '127.0.0.1', transport: embedded ? 'embedded-tailnet' : 'ip',
    ws: owner, ...(embedded ? { embeddedPeer: true, embeddedMediaWanted: true } : {}) };
  const settings = { shareServe: false, sharedFolders: [
    { id: 'first', folder: folders[0], devices: ['galaxy'] },
    { id: 'second', folder: folders[1], devices: ['galaxy'] },
    { id: 'private', folder: folders[2], devices: ['other-phone'] },
  ] };
  const messages = [];
  const hub = { get phone() { return phone; }, settings, server: { sendToClient(m) { messages.push(m); } }, save() {} };
  const share = new FolderShare(hub, { defaultFolder: folders[2], tls: () => tls,
    serialOf: () => 'fixture-usb', adb: { run: async () => ({}) } });
  let listener;
  if (embedded) {
    listener = https.createServer(tls, (req, res) => {
      if (!embeddedFolder(owner, req, res, () => phone?.ws === owner)) { res.writeHead(403); res.end(); }
    });
    await new Promise(resolve => listener.listen(0, '127.0.0.1', resolve));
  }
  await share.host();
  const offer = () => messages.at(-1);
  const request = (operation, rel = '', method = 'GET', body, token = offer().token) => new Promise((resolve, reject) => {
    const req = https.request({ hostname: '127.0.0.1', port: embedded ? listener.address().port : share.port,
      path: (embedded ? EMBEDDED_FOLDER : '') + `/${token}/${operation}?p=${encodeURIComponent(rel)}`, method, ca: tls.cert },
    async res => {
      const chunks = [];
      for await (const part of res) chunks.push(part);
      resolve({ code: res.statusCode, body: Buffer.concat(chunks).toString() });
    });
    req.on('error', reject);
    req.end(body);
  });
  t.after(async () => {
    share.stop();
    if (listener) { listener.closeAllConnections(); await new Promise(resolve => listener.close(resolve)); }
    fs.rmSync(temp, { recursive: true, force: true });
  });
  return { share, folders, settings, offer, request, tls, listener, owner, replace: value => { phone = value; } };
}

test('assigned virtual folders browse and edit through direct, USB and embedded requests without changing legacy paths', async t => {
  for (const embedded of [false, true]) {
    const f = await setup(t, embedded);
    assert.equal(f.offer().virtual, true);
    assert.equal(f.offer().embedded, embedded ? 1 : undefined);
    const list = await f.request('list');
    assert.equal(list.code, 200);
    assert.deepEqual(JSON.parse(list.body).items.map(x => x.name), ['Photos', 'Photos 2']);
    assert.equal(JSON.parse((await f.request('stat', 'Photos 2')).body).name, 'Photos 2');
    assert.deepEqual(await f.request('file', 'Photos/one.txt'), { code: 200, body: 'first photo' });
    assert.deepEqual(await f.request('file', 'Photos 2/two.txt'), { code: 200, body: 'second photo' });
    assert.equal((await f.request('file', 'secret/private.txt')).code, 404);
    assert.equal((await f.request('file', 'Photos/outside/private.txt')).code, 400);
    assert.equal((await f.request('mkdir', '', 'POST')).code, 403);
    assert.equal((await f.request('delete', 'Photos', 'POST')).code, 403);
    assert.equal((await f.request('file', 'Photos/new.txt', 'PUT', 'new photo')).code, 201);
    assert.equal(fs.readFileSync(path.join(f.folders[0], 'new.txt'), 'utf8'), 'new photo');
    const old = f.offer().token;
    f.settings.sharedFolders = [];
    f.settings.shareServe = true;
    f.settings.shareFolder = f.folders[0];
    await f.share.host();
    assert.notEqual(f.offer().token, old);
    assert.equal(f.offer().virtual, undefined);
    assert.deepEqual(await f.request('file', 'one.txt'), { code: 200, body: 'first photo' });
  }
});

test('revoked assignments and replacement owners reject old capabilities and abort deferred uploads', async t => {
  for (const embedded of [false, true]) {
    const f = await setup(t, embedded);
    const old = f.offer().token;
    const endpoint = embedded ? f.listener.address().port : f.share.port;
    const uploading = https.request({ hostname: '127.0.0.1', port: endpoint, ca: f.tls.cert, method: 'PUT',
      path: (embedded ? EMBEDDED_FOLDER : '') + `/${old}/file?p=Photos%2Fblocked.txt`,
      headers: { 'Content-Length': 128 } });
    const ended = new Promise(resolve => {
      uploading.on('error', () => resolve('aborted'));
      uploading.on('response', res => { res.resume(); resolve(res.statusCode); });
    });
    uploading.write('partial');
    await new Promise(resolve => setTimeout(resolve, 30));
    f.settings.sharedFolders = f.settings.sharedFolders.filter(x => x.id !== 'first');
    await f.share.host();
    assert.notEqual(f.offer().token, old);
    await ended;
    assert.equal(fs.existsSync(path.join(f.folders[0], 'blocked.txt')), false);
    const stale = await f.request('file', 'Photos/one.txt', 'GET', undefined, old).catch(() => ({ code: 0 }));
    assert.ok([0, 403, 404].includes(stale.code), 'old token cannot read another mount');
    await new Promise(resolve => setTimeout(resolve, 20));
    assert.equal(fs.readdirSync(f.folders[0]).some(name => name.startsWith('blocked.txt.twindesk-part')), false);
    const current = f.offer().token;
    f.replace({ deviceId: 'galaxy', address: '127.0.0.1', transport: 'ip', ws: { readyState: 1 } });
    await f.share.host();
    assert.notEqual(f.offer().token, current);
  }
});
