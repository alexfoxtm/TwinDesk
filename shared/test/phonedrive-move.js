// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/phonedrive.js, WebDAV MOVE and COPY on the mounted phone: a destination that is the source itself
// (its name in another case, on storage that ignores case) or holds it is never cleared first, and what an
// overwrite replaces is back when the move fails. The rules are the Android server's (Dav.kt, DavTest.kt).
// A stand-in adb runs the real shell commands with /sdcard in a temp folder, with mv, cp and rm logged;
// no phone, nothing mounted. The case-only cases need a temp folder that ignores case (a Mac's).
// Run with: node shared/test/phonedrive-move.js
'use strict';

const assert = require('assert');
const { spawnSync } = require('child_process');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { PhoneDrive } = require('../phonedrive.js');

const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'phonedrive-move-')));
const root = path.join(dir, 'sdcard');
const bin = path.join(dir, 'bin');
const log = path.join(dir, 'log');
fs.mkdirSync(bin);
// Each tool logs its arguments, then does it; `fail` names one that stops part way.
for (const tool of ['mv', 'cp', 'rm']) {
  fs.writeFileSync(path.join(bin, tool), `#!/bin/sh
echo "${tool} $*" >> '${log}'
if [ "$(cat '${dir}/fail')" = ${tool} ]; then
  case "$*" in *.twindesk-dav-*) ;; *) for last; do :; done; [ ${tool} = cp ] && mkdir "$last"; exit 1;; esac
fi
exec /bin/${tool} "$@"
`, { mode: 0o700 });
}
let offline = false;
const adb = {
  bin: '/usr/bin/false',
  available: true,
  run: async (args) => {
    if (offline) return { code: 1, out: '' };
    const cmd = args[args.length - 1].replaceAll('/sdcard', root);
    const r = spawnSync('/bin/sh', ['-c', cmd], { encoding: 'utf8', env: { PATH: `${bin}:/usr/bin:/bin` } });
    return { code: r.status, out: r.stdout };
  },
};

const file = (p) => path.join(root, p);
const put = (p, text) => { fs.mkdirSync(path.dirname(file(p)), { recursive: true }); fs.writeFileSync(file(p), text); };
const read = (p) => fs.readFileSync(file(p), 'utf8');
const names = (p = '') => fs.readdirSync(file(p)).sort();
const removed = () => fs.readFileSync(log, 'utf8').split('\n').filter((l) => l.startsWith('rm '));

(async () => {
  const drive = new PhoneDrive({
    adb, bridge: { state: 'ready', serial: 'fake', server: { current: null } }, phone: { connected: false },
    mounter: { auth: 'path', hide: /^$/, sidecar: /^\._/ },
  });
  drive.volume = 'Phone';
  await drive._listen();
  const request = (method, p, headers = {}, body = '') => new Promise((resolve, reject) => {
    const req = http.request(`${drive._url()}/${p.split('/').map(encodeURIComponent).join('/')}`, { method, headers },
      (res) => { let out = ''; res.on('data', (c) => { out += c; }); res.on('end', () => resolve({ code: res.statusCode, out })); });
    req.on('error', reject);
    req.end(body);
  });
  const transfer = async (method, from, to, headers = {}) =>
    (await request(method, from, { Destination: `${drive._url()}/${to.split('/').map(encodeURIComponent).join('/')}`, ...headers })).code;
  const fresh = () => {
    fs.rmSync(root, { recursive: true, force: true });
    fs.mkdirSync(root);
    fs.writeFileSync(log, '');
    fs.writeFileSync(path.join(dir, 'fail'), '');
    drive.lists.clear();
  };

  fresh();
  put("it's $HOME.jpg", 'one');
  assert.strictEqual(await transfer('MOVE', "it's $HOME.jpg", "it's $HOME.jpg"), 204, 'onto itself: nothing to do');
  assert.strictEqual(await transfer('COPY', "it's $HOME.jpg", "it's $HOME.jpg"), 403, 'a copy onto itself is refused');
  assert.strictEqual(read("it's $HOME.jpg"), 'one');
  assert.deepStrictEqual(removed(), []);

  fresh();
  put('Trip/one.jpg', 'one');
  if (fs.existsSync(file('TRIP'))) {
    assert.strictEqual(await transfer('COPY', 'Trip', 'trip'), 403, 'a copy onto the same folder in another case');
    assert.strictEqual(await transfer('MOVE', 'Trip', 'trip'), 204, 'a case-only rename of a folder');
    assert.deepStrictEqual(names(), ['trip']);
    assert.strictEqual(await transfer('MOVE', 'trip/one.jpg', 'trip/ONE.jpg', { Overwrite: 'F' }), 204, 'and of a file, with nothing to overwrite');
    assert.deepStrictEqual(names('trip'), ['ONE.jpg']);
    assert.strictEqual(read('trip/ONE.jpg'), 'one');
    assert.strictEqual(await transfer('MOVE', 'trip/ONE.jpg', 'TRIP'), 403, 'onto its own folder, in another case');
    assert.strictEqual(await transfer('MOVE', 'trip', 'TRIP/In'), 403, 'into itself, in another case');
    assert.strictEqual(read('trip/ONE.jpg'), 'one');
    assert.deepStrictEqual(removed(), [], 'the source is never removed');
  } else console.log('phonedrive move: the temp folder minds case, the case-only cases are skipped');

  fresh();
  put('Photos/Photos/one.jpg', 'one');
  assert.strictEqual(await transfer('MOVE', 'Photos/Photos', 'Photos'), 403, 'onto the folder it is in');
  assert.strictEqual(await transfer('COPY', 'Photos/Photos/one.jpg', 'Photos'), 403, 'onto one further up');
  assert.strictEqual(await transfer('MOVE', 'Photos', 'Photos/In'), 403, 'into itself');
  assert.strictEqual(await transfer('COPY', 'Photos', 'Photos/Photos/In'), 403, 'and further down');
  assert.strictEqual(read('Photos/Photos/one.jpg'), 'one');
  assert.deepStrictEqual(names('Photos'), ['Photos']);
  assert.deepStrictEqual(removed(), []);

  fresh();
  put('new.txt', 'new');
  put('old.txt', 'old');
  put('PhotosOld/a', 'a');
  assert.strictEqual(await transfer('MOVE', 'new.txt', 'old.txt', { Overwrite: 'F' }), 412);
  assert.strictEqual(read('old.txt'), 'old');
  assert.strictEqual(await transfer('COPY', 'new.txt', 'old.txt'), 204);
  assert.deepStrictEqual([read('new.txt'), read('old.txt')], ['new', 'new']);
  put('new.txt', 'newer');
  assert.strictEqual(await transfer('MOVE', 'new.txt', 'old.txt'), 204);
  assert.strictEqual(read('old.txt'), 'newer');
  assert.strictEqual(await transfer('MOVE', 'old.txt', 'free.txt'), 201);
  assert.strictEqual(await transfer('COPY', 'PhotosOld', 'Photos'), 201, 'a name that only starts the same is not inside');
  assert.strictEqual(await transfer('MOVE', 'gone.txt', 'free.txt'), 404, 'no source: the destination is left alone');
  assert.strictEqual(read('free.txt'), 'newer');
  assert.deepStrictEqual(names(), ['Photos', 'PhotosOld', 'free.txt'], 'nothing else is left there');
  assert.ok(removed().every((l) => /\.twindesk-dav-[^/]*$/.test(l)), `only what was set aside goes: ${removed()}`);

  // An overwrite that fails brings back what was there, and keeps the source.
  for (const [method, tool] of [['MOVE', 'mv'], ['COPY', 'cp']]) {
    fresh();
    put('src/a', 'new');
    put('dst/b', 'old');
    fs.writeFileSync(path.join(dir, 'fail'), tool);
    assert.strictEqual(await transfer(method, 'src', 'dst'), 409, `${method} failed`);
    assert.deepStrictEqual([names(), read('src/a'), names('dst'), read('dst/b')], [['dst', 'src'], 'new', ['b'], 'old'], method);
    assert.ok(removed().every((l) => !l.includes('src')), `${removed()}`);
  }

  // adb gone before it could say what is there: nothing is moved.
  fresh();
  put('a', 'a');
  offline = true;
  assert.strictEqual(await transfer('MOVE', 'a', 'b'), 409);
  offline = false;
  assert.strictEqual(fs.readFileSync(log, 'utf8'), '');

  // The computer's own files are in memory: one moved onto itself stays too.
  assert.strictEqual((await request('PUT', '._a', {}, 'side')).code, 201);
  assert.strictEqual(await transfer('MOVE', '._a', '._a'), 201);
  assert.strictEqual((await request('GET', '._a')).out, 'side');

  drive.server.close();
  console.log('phonedrive move: ok');
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
}).finally(() => { fs.rmSync(dir, { recursive: true, force: true }); setImmediate(() => process.exit()); });
