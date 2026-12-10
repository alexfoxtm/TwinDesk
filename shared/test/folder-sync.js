// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Galaxy -> Mac folder sync through the real Mac receive handler (mac/drop.js).
// Main path: a nested file, an update cut off mid-file, a reconnect and whole-file retry,
// then the successful acknowledgment lost and a retry that uploads nothing.
// Denial path: no negotiated capability, and a late completion from the replaced socket.
// The ordinary transfer path still works, and neither denial writes into the sync folder.
// Run with: node shared/test/folder-sync.js
'use strict';

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');
const { EventEmitter } = require('node:events');
const P = require('../protocol.js');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'td-folder-sync-'));
const dest = path.join(root, 'dest');
const files = path.join(root, 'files');
fs.mkdirSync(dest);
fs.mkdirSync(files);
const pair = crypto.createHash('sha256').update('folder sync:test token').digest('hex');

const load = Module._load;
Module._load = function (id, ...args) {
  if (id === 'electron') return { shell: { showItemInFolder() {} }, screen: { getCursorScreenPoint: () => ({ x: 0, y: 0 }) } };
  return load.call(this, id, ...args);
};
const { Drop } = require('../../mac/drop.js');
Module._load = load;

const sha = (data) => crypto.createHash('sha256').update(data).digest('hex');
const socket = () => ({ readyState: 1 });
const sent = [];
const server = Object.assign(new EventEmitter(), { current: null, sendToClient: (m) => sent.push(m) });
const settings = {
  files: { acceptDrops: true, folder: files, reveal: false },
  folderSync: { folder: dest, peers: { galaxy: { pair, on: true } } },
};
const drop = new Drop({
  server,
  helper: Object.assign(new EventEmitter(), { request: async () => ({}), send() {} }),
  displays: { target: () => null },
  getSettings: () => settings,
});

function connect(capable = true) {
  const ws = socket();
  const ctx = {
    deviceId: 'galaxy', name: 'Galaxy', os: 'android', authed: true,
    folderSync: capable, folderSyncPair: pair, ws,
  };
  server.current = ctx;
  server.emit('client', ctx);
  return ctx;
}

let ctx = connect();
const emit = (m, c = ctx, ws = c.ws) => server.emit(`t:${m.t}`, m, c, ws);
const until = async (fn, ms = 5000) => {
  const end = Date.now() + ms;
  while (!fn()) {
    if (Date.now() > end) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 2));
  }
};
const tree = (dir) => {
  const out = [];
  const walk = (d) => {
    for (const entry of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, entry.name);
      if (entry.isDirectory()) { out.push(path.relative(dir, p) + '/'); walk(p); }
      else out.push(path.relative(dir, p) + ':' + fs.readFileSync(p, 'utf8'));
    }
  };
  if (fs.existsSync(dir)) walk(dir);
  return out.sort();
};

async function grant() {
  sent.length = 0;
  emit({ t: P.T.FOLDER_SYNC, sel: 'tree-1', on: true });
  await until(() => sent.some((m) => m.t === P.T.FOLDER_SYNC));
  const reply = sent.find((m) => m.t === P.T.FOLDER_SYNC);
  assert.equal(reply.on, true);
  return reply.grant;
}

function offer(g, id, rel, data, extra = {}) {
  emit({ t: P.T.FILE_OFFER, id, drop: 'folder-sync', grant: g, rel, name: path.basename(rel), size: data.length, sha256: sha(data), ...extra });
}

function bytes(id, data, fromSeq = 0) {
  emit({ t: P.T.FILE_CHUNK, id, seq: fromSeq, data });
}

function end(id, data) {
  emit({ t: P.T.FILE_END, id, sha256: sha(data) });
}

(async () => {
  // ---- main path ----
  let g = await grant();
  const v1 = Buffer.from('version one');
  offer(g, 'f1', 'Docs/nested/a.txt', v1);
  await until(() => sent.some((m) => m.t === P.T.FILE_ACCEPT && m.id === 'f1'));
  bytes('f1', v1);
  end('f1', v1);
  await until(() => sent.some((m) => m.t === P.T.FILE_DONE && m.id === 'f1'));
  assert.equal(sent.find((m) => m.t === P.T.FILE_DONE && m.id === 'f1').ok, true);
  assert.equal(fs.readFileSync(path.join(dest, 'Docs/nested/a.txt'), 'utf8'), 'version one');

  // An update cut off mid-file: the Mac keeps the completed old copy and no partial.
  const v2 = Buffer.from('version two, longer');
  sent.length = 0;
  offer(g, 'f2', 'Docs/nested/a.txt', v2);
  await until(() => sent.some((m) => m.t === P.T.FILE_ACCEPT && m.id === 'f2'));
  bytes('f2', v2.subarray(0, 4));
  const oldCtx = ctx;
  ctx = connect();
  await until(() => !drop.active.has('f2'));
  await until(() => fs.readdirSync(path.join(dest, 'Docs/nested')).every((n) => n === 'a.txt'));
  assert.equal(fs.readFileSync(path.join(dest, 'Docs/nested/a.txt'), 'utf8'), 'version one');
  assert.deepEqual(fs.readdirSync(path.join(dest, 'Docs/nested')), ['a.txt']);
  end('f2', v2); // late completion on the replaced socket
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(fs.readFileSync(path.join(dest, 'Docs/nested/a.txt'), 'utf8'), 'version one');
  assert.ok(!drop.active.has('f2'), 'the old socket cannot revive the file');

  // Reconnect: a fresh grant and the whole file again.
  g = await grant();
  sent.length = 0;
  offer(g, 'f3', 'Docs/nested/a.txt', v2);
  await until(() => sent.some((m) => m.t === P.T.FILE_ACCEPT && m.id === 'f3'));
  bytes('f3', v2);
  end('f3', v2);
  await until(() => sent.some((m) => m.t === P.T.FILE_DONE && m.id === 'f3'));
  assert.equal(fs.readFileSync(path.join(dest, 'Docs/nested/a.txt'), 'utf8'), 'version two, longer');

  // The successful acknowledgment was lost: the same digest is recognized, no upload.
  sent.length = 0;
  offer(g, 'f4', 'Docs/nested/a.txt', v2);
  await until(() => sent.some((m) => m.t === P.T.FILE_DONE && m.id === 'f4'));
  assert.equal(sent.find((m) => m.t === P.T.FILE_DONE && m.id === 'f4').ok, true);
  assert.equal(sent.some((m) => m.t === P.T.FILE_ACCEPT && m.id === 'f4'), false, 'identical bytes are not uploaded');
  assert.equal(drop.active.has('f4'), false);

  // ---- denial path ----

  // Missing capability: no grant, and the offer writes nothing.
  const before = tree(dest);
  ctx.folderSync = false;
  sent.length = 0;
  emit({ t: P.T.FOLDER_SYNC, sel: 'tree-1', on: true });
  await until(() => sent.some((m) => m.t === P.T.FOLDER_SYNC));
  assert.equal(sent.find((m) => m.t === P.T.FOLDER_SYNC).on, false);
  const denied = Buffer.from('must not land');
  offer(g, 'f5', 'Denied/never.txt', denied);
  await until(() => sent.some((m) => m.t === P.T.FILE_REFUSE && m.id === 'f5'));
  await new Promise((r) => setTimeout(r, 30));
  assert.deepEqual(tree(dest), before);
  assert.equal(sent.some((m) => m.t === P.T.FILE_ACCEPT && m.id === 'f5'), false);

  // A late completion from the replaced socket, after a new socket's grant.
  ctx = connect();
  g = await grant();
  const late = Buffer.from('late socket bytes');
  offer(g, 'f6', 'Late/one.txt', late);
  await until(() => sent.some((m) => m.t === P.T.FILE_ACCEPT && m.id === 'f6'));
  bytes('f6', late.subarray(0, 5));
  const replaced = ctx;
  ctx = connect(); // route change: the grant and the partial file are gone
  await until(() => !drop.active.has('f6'));
  emit({ t: P.T.FILE_END, id: 'f6', sha256: sha(late) }, replaced, replaced.ws);
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(fs.existsSync(path.join(dest, 'Late/one.txt')), false);
  assert.ok(fs.existsSync(path.join(dest, 'Late')), 'the prepared folder stays, the file never appears');
  assert.ok(!fs.readdirSync(path.join(dest, 'Late')).some((n) => n.includes('twindesk')));

  // The ordinary transfer path still works on the current socket, outside the sync folder.
  g = await grant();
  sent.length = 0;
  const ordinary = Buffer.from('ordinary transfer');
  emit({ t: P.T.FILE_OFFER, id: 'o1', drop: 'send', batch: 'b1', count: 1, rel: 'ordinary.txt', name: 'ordinary.txt', size: ordinary.length });
  await until(() => sent.some((m) => m.t === P.T.FILE_ACCEPT && m.id === 'o1'));
  bytes('o1', ordinary);
  end('o1', ordinary);
  await until(() => sent.some((m) => m.t === P.T.FILE_DONE && m.id === 'o1'));
  assert.equal(sent.find((m) => m.t === P.T.FILE_DONE && m.id === 'o1').ok, true);
  assert.equal(fs.readFileSync(path.join(files, 'ordinary.txt'), 'utf8'), 'ordinary transfer');
  assert.equal(fs.existsSync(path.join(dest, 'ordinary.txt')), false);

  console.log('folder-sync: ok');
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
}).finally(() => fs.rmSync(root, { recursive: true, force: true }));
