// TwinDesk — GPL-3.0, see LICENSE.
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const crypto = require('node:crypto');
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
  const request = (operation, rel = '', method = 'GET', body, { token = offer().token, name } = {}) => new Promise((resolve, reject) => {
    const req = https.request({ hostname: '127.0.0.1', port: embedded ? listener.address().port : share.port,
      path: (embedded ? EMBEDDED_FOLDER : '') + `/${token}/${operation}?p=${encodeURIComponent(rel)}` +
        (name ? `&name=${encodeURIComponent(name)}` : ''), method, ca: tls.cert },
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
    assert.equal((await f.request('mkdir', 'Photos/album', 'POST')).code, 201);
    assert.equal((await f.request('mkdir', 'Photos/album', 'POST')).code, 409);
    assert.equal((await f.request('delete', 'Photos/outside', 'POST')).code, 204);
    assert.equal(fs.lstatSync(path.join(f.folders[0], 'outside'), { throwIfNoEntry: false }), undefined);
    assert.equal(fs.readFileSync(path.join(f.folders[2], 'private.txt'), 'utf8'), 'private');
    assert.equal((await f.request('delete', 'Photos/outside', 'POST')).code, 404);
    const missing = path.join(f.folders[2], 'absent'), link = path.join(f.folders[0], 'dangling');
    fs.symlinkSync(missing, link);
    const rename = (from, name) => f.request('rename', 'Photos/' + from, 'POST', undefined, { name });
    assert.equal((await rename('one.txt', 'dangling')).code, 412);
    assert.equal((await rename('missing', 'unused')).code, 409);
    assert.equal((await f.request('file', 'Photos/dangling', 'PUT', 'data')).code, 409);
    assert.equal(fs.readlinkSync(link), missing);
    assert.equal(fs.existsSync(missing), false);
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

test('large listings keep directory order and report only reachable files and links', async t => {
  const f = await setup(t, false);
  const folder = f.folders[0];
  const names = ['one.txt', 'album', 'alias'];
  fs.mkdirSync(path.join(folder, 'album'));
  fs.symlinkSync('one.txt', path.join(folder, 'alias'));
  fs.symlinkSync('missing', path.join(folder, 'dangling'));
  for (const name of ['.DS_Store', '._photo', 'Desktop.ini', 'Thumbs.db']) fs.writeFileSync(path.join(folder, name), '');
  for (let i = 0; i < 300; i++) {
    const name = `photo-${i}.jpg`;
    fs.writeFileSync(path.join(folder, name), String(i));
    names.push(name);
  }
  const list = await f.request('list', 'Photos');
  assert.equal(list.code, 200);
  const { items, free } = JSON.parse(list.body);
  assert.ok(Number.isFinite(free));
  const reachable = new Set(names);
  assert.equal(items.length, names.length);
  assert.deepEqual(items, fs.readdirSync(folder).filter(name => reachable.has(name)).map(name => {
    const st = fs.statSync(path.join(folder, name));
    return { name, dir: st.isDirectory(), size: st.isDirectory() ? 0 : st.size, mtime: Math.floor(st.mtimeMs) };
  }));
});

async function waitFor(predicate) {
  for (let i = 0; i < 200 && !predicate(); i++) await new Promise(resolve => setTimeout(resolve, 10));
  assert.ok(predicate());
}

test('uploads own their temporary file and interrupted writes preserve the previous file', async t => {
  const f = await setup(t, false);
  const target = path.join(f.folders[0], 'one.txt');
  const randomBytes = crypto.randomBytes;
  t.mock.method(crypto, 'randomBytes', (size, ...args) => size === 8 ? Buffer.alloc(8) : randomBytes(size, ...args));
  const tmp = target + '.twindesk-part-0000000000000000';
  fs.writeFileSync(tmp, 'occupied');
  assert.equal((await f.request('file', 'Photos/one.txt', 'PUT', 'collision')).code, 409);
  assert.equal(fs.readFileSync(tmp, 'utf8'), 'occupied');
  fs.unlinkSync(tmp);

  const upload = https.request({ hostname: '127.0.0.1', port: f.share.port, ca: f.tls.cert, method: 'PUT',
    path: `/${f.offer().token}/file?p=Photos%2Fone.txt`, headers: { 'Content-Length': 128 } });
  upload.on('error', () => {}); // aborted below
  upload.write('partial');
  await waitFor(() => fs.statSync(tmp, { throwIfNoEntry: false })?.size === 7);
  assert.equal(fs.statSync(tmp).mode & 0o777, 0o600);
  upload.destroy();
  await waitFor(() => !fs.existsSync(tmp) && !f.share.live.size);
  assert.equal(fs.readFileSync(target, 'utf8'), 'first photo');
  assert.equal((await f.request('file', 'Photos/one.txt', 'PUT', 'replacement')).code, 201);
  assert.equal(fs.existsSync(tmp), false);
  assert.equal(fs.readFileSync(target, 'utf8'), 'replacement');
});

test('GET, HEAD and directory listings reject a link installed after path resolution', async t => {
  const f = await setup(t, false);
  const local = f.share._local.bind(f.share);
  t.mock.method(f.share, '_local', async (...args) => {
    const file = await local(...args);
    const directory = fs.statSync(file).isDirectory();
    if (directory) fs.rmdirSync(file);
    else fs.unlinkSync(file);
    fs.symlinkSync(directory ? f.folders[2] : path.join(f.folders[2], 'private.txt'), file);
    return file;
  });
  for (const method of ['GET', 'HEAD']) {
    fs.writeFileSync(path.join(f.folders[0], method), 'original');
    assert.equal((await f.request('file', 'Photos/' + method, method)).code, 404);
  }
  fs.mkdirSync(path.join(f.folders[0], 'album'));
  assert.equal((await f.request('list', 'Photos/album')).code, 404);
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
    const staged = () => fs.readdirSync(f.folders[0]).some(name => name.startsWith('blocked.txt.twindesk-part'));
    await waitFor(staged);
    const capture = f.share.capture;
    assert.equal(capture.closers.size, 1);
    f.settings.sharedFolders = f.settings.sharedFolders.filter(x => x.id !== 'first');
    const hosting = f.share.host();
    assert.equal(capture.closers.size, 0, 'host revokes the active upload synchronously');
    await hosting;
    assert.notEqual(f.offer().token, old);
    assert.equal(await ended, 'aborted');
    assert.equal(fs.existsSync(path.join(f.folders[0], 'blocked.txt')), false);
    const stale = await f.request('file', 'Photos/one.txt', 'GET', undefined, { token: old }).catch(() => ({ code: 0 }));
    assert.ok([0, 403, 404].includes(stale.code), 'old token cannot read another mount');
    await waitFor(() => !staged() && !f.share.live.size);
    const current = f.offer().token;
    f.replace({ deviceId: 'galaxy', address: '127.0.0.1', transport: 'ip', ws: { readyState: 1 } });
    await f.share.host();
    assert.notEqual(f.offer().token, current);
  }
});
