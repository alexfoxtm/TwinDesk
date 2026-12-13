// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Galaxy -> Mac folder sync through the real Mac receive handler (mac/drop.js).
// Main path: a nested file, an update cut off mid-file, a reconnect and whole-file retry,
// then the successful acknowledgment lost and a retry that uploads nothing.
// Denial path: no negotiated capability, and a late completion from the replaced socket.
// The ordinary transfer path still works, and neither denial writes into the sync folder.
// Real uploads: the bytes of an fx PUT (file.chunk delivered with no socket) land, and a chunk
// from another socket is ignored; an fx2 file is checked against the bytes the engine wrote,
// so an honest file lands and an offer whose digest is not the bytes' is not published.
// Staging: moving a parent out of the destination stops writes and clears partial bytes.
// Approval: a stale click grants nothing. A current approval grants the announced selection.
// Cancel: an ID-only cancel during the destination hash retires the offer, so no stage or
// acceptance follows; another socket cannot, and a grant reset clears it.
// Run with: node shared/test/folder-sync.js
'use strict';

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');
const { EventEmitter } = require('node:events');
const { PassThrough } = require('node:stream');
const P = require('../protocol.js');
const { FastFiles } = require('../fastfile.js');
const { Engine } = require('../fx2-engine.js');

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'td-folder-sync-')));
const dest = path.join(root, 'dest');
const files = path.join(root, 'files');
const outside = path.join(root, 'outside');
fs.mkdirSync(dest);
fs.mkdirSync(files);
fs.mkdirSync(outside);
const pair = crypto.createHash('sha256').update('folder sync:test token').digest('hex');

const ipcMain = Object.assign(new EventEmitter(), { handle() {} });
const load = Module._load;
Module._load = function (id, ...args) {
  if (id === 'electron') return { ipcMain, shell: { showItemInFolder() {} }, screen: { getCursorScreenPoint: () => ({ x: 0, y: 0 }) } };
  return load.call(this, id, ...args);
};
const { Drop } = require('../../mac/drop.js');
const { setupIpc } = require('../../mac/ipc.js');
const store = require('../../mac/store.js');
Module._load = load;

const sha = (data) => crypto.createHash('sha256').update(data).digest('hex');
const socket = () => ({ readyState: 1 });
const sent = [];
const server = Object.assign(new EventEmitter(), { current: null, sendToClient: (m) => sent.push(m) });
// The fast-file receiver as mac/peer.js wires it: an fx PUT body arrives as file.chunk for
// the current peer with ws = null.
server.fx = new FastFiles({
  session: () => ({ host: true, token: 'tok', transport: 'ip', address: '127.0.0.1' }),
  deliver: (m) => server.current && server.emit(`t:${m.t}`, m, server.current, null),
  send: () => true,
});
const settings = {
  files: { acceptDrops: true, folder: files, reveal: false },
  folderSync: { folder: dest, peers: { galaxy: { pair, on: true, sel: 'tree-1' } } },
};
const drop = new Drop({
  server,
  helper: Object.assign(new EventEmitter(), { request: async () => ({}), send() {} }),
  displays: { target: () => null },
  getSettings: () => settings,
});

store.init(path.join(root, 'profile'));
const actions = setupIpc({ state: { connect: {} }, settings, server, drop, pushState() {} });

// Enter at the engine's PUT-body handler, as the fx fixture does for the fx body.
const engine = new Engine((m) => {
  if (m.ev === 'want') {
    void server.fx._target(m.id, m.size, (stage) => engine.handle({ op: 'target', id: m.id, path: stage }));
  } else if (m.ev === 'done') {
    server.fx._got2(m.id, m.hashes);
  } else if (m.ev === 'failed') {
    server.fx._recvFailed2(m.id, m.early, m.message);
  }
});
function put2(id, size) {
  const body = new PassThrough();
  engine._putIn(id, { i: 0, off: 0, len: size, total: size }, body, { writeHead() {}, end() {} });
  return body;
}

function connect(capable = true, pairing = pair) {
  const ws = socket();
  const ctx = {
    deviceId: 'galaxy', name: 'Galaxy', os: 'android', authed: true,
    folderSync: capable, folderSyncPair: pairing, ws,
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

  // ---- real uploads ----
  ctx = connect();
  g = await grant();
  const done = (id) => sent.find((m) => m.t === P.T.FILE_DONE && m.id === id);

  // fx: the PUT body is delivered with no socket. A chunk for the same id from a replaced
  // socket is ignored; the PUT's bytes land and match the source.
  const viaFx = Buffer.from('bytes of an encrypted fx PUT');
  sent.length = 0;
  offer(g, 'x1', 'Fx/put.txt', viaFx);
  await until(() => sent.some((m) => m.t === P.T.FILE_ACCEPT && m.id === 'x1'));
  emit({ t: P.T.FILE_CHUNK, id: 'x1', seq: 0, data: Buffer.from('intruder').toString('base64') }, replaced, replaced.ws);
  emit({ t: P.T.FILE_CHUNK, id: 'x1', seq: 0, data: Buffer.from('intruder').toString('base64') }, ctx, socket());
  assert.equal(drop.active.get('x1').got, 0, 'a chunk from another socket is ignored');
  const body = new PassThrough();
  let answered = false;
  server.fx._receive('x1', body, () => { answered = true; });
  body.end(viaFx);
  await until(() => answered);
  end('x1', viaFx);
  await until(() => done('x1'));
  assert.equal(done('x1').ok, true, JSON.stringify(done('x1')));
  assert.equal(fs.readFileSync(path.join(dest, 'Fx/put.txt'), 'utf8'), viaFx.toString());

  // fx2: the files engine writes the staged file and hands it over. Honest bytes land.
  const viaFx2 = Buffer.from('bytes the fx2 engine wrote');
  sent.length = 0;
  offer(g, 'x2', 'Fx/two.txt', viaFx2);
  await until(() => sent.some((m) => m.t === P.T.FILE_ACCEPT && m.id === 'x2'));
  put2('x2', viaFx2.length).end(viaFx2);
  assert.equal(server.fx.incoming({ t: P.T.FILE_END, id: 'x2', fx2: [sha(viaFx2)] }), true);
  await until(() => done('x2'));
  assert.equal(done('x2').ok, true, JSON.stringify(done('x2')));
  assert.equal(fs.readFileSync(path.join(dest, 'Fx/two.txt'), 'utf8'), viaFx2.toString());

  // fx2 with an offered digest that is not the bytes' (the empty string's): not published.
  const unoffered = Buffer.from('bytes whose hash was never offered');
  sent.length = 0;
  offer(g, 'x3', 'Fx/bad.txt', unoffered, { sha256: sha('') });
  await until(() => sent.some((m) => m.t === P.T.FILE_ACCEPT && m.id === 'x3'));
  put2('x3', unoffered.length).end(unoffered);
  assert.equal(server.fx.incoming({ t: P.T.FILE_END, id: 'x3', fx2: [sha(unoffered)] }), true);
  await until(() => done('x3'));
  assert.equal(done('x3').ok, false);
  assert.equal(done('x3').error, 'checksum mismatch');
  assert.equal(fs.existsSync(path.join(dest, 'Fx/bad.txt')), false);
  await until(() => !fs.readdirSync(path.join(dest, 'Fx')).some((n) => n.includes('twindesk')));

  // A parent moved out of the destination and replaced by a link during the upload.
  const moved = Buffer.from('must stay inside');
  sent.length = 0;
  offer(g, 'x4', 'Moved/in/new.txt', moved);
  await until(() => sent.some((m) => m.t === P.T.FILE_ACCEPT && m.id === 'x4'));
  fs.renameSync(path.join(dest, 'Moved'), path.join(outside, 'Moved'));
  fs.symlinkSync(path.join(outside, 'Moved'), path.join(dest, 'Moved'));
  const transfer = drop.active.get('x4');
  bytes('x4', moved);
  await transfer.q;
  assert.ok(!tree(path.join(outside, 'Moved')).some((entry) => entry.includes(moved.toString())),
    'the staging file outside the destination contains no source bytes');
  end('x4', moved);
  await until(() => done('x4'));
  assert.equal(done('x4').ok, false);
  assert.equal(fs.existsSync(path.join(outside, 'Moved/in/new.txt')), false, 'nothing is published outside the destination');
  fs.unlinkSync(path.join(dest, 'Moved'));

  // The staging path is gone. The phone hears a fixed reason, not the Mac path.
  const gone = Buffer.from('path must stay on the mac');
  sent.length = 0;
  offer(g, 'x4-gone', 'Gone/in/new.txt', gone);
  await until(() => sent.some((m) => m.t === P.T.FILE_ACCEPT && m.id === 'x4-gone'));
  fs.renameSync(path.join(dest, 'Gone'), path.join(outside, 'Gone'));
  bytes('x4-gone', gone);
  end('x4-gone', gone);
  await until(() => done('x4-gone'));
  assert.equal(done('x4-gone').ok, false);
  assert.equal(done('x4-gone').error, 'The staged file moved outside the destination');
  assert.equal(done('x4-gone').error.includes(dest), false);
  assert.equal(done('x4-gone').error.includes('ENOENT'), false);

  // The fx2 engine started writing while the directory was inside the destination.
  // The rest is a full engine write, so a missing guard appends it before file.end.
  const first = Buffer.alloc(1024 * 1024, 0x61);
  const rest = Buffer.alloc(1024 * 1024, 0x62);
  const fx2Data = Buffer.concat([first, rest]);
  offer(g, 'x4-fx2', 'MovedFx2/in/new.txt', fx2Data);
  await until(() => sent.some((m) => m.t === P.T.FILE_ACCEPT && m.id === 'x4-fx2'));
  const fx2Transfer = drop.active.get('x4-fx2');
  const fx2Body = put2('x4-fx2', fx2Data.length);
  fx2Body.write(first);
  await until(() => fs.statSync(fx2Transfer.tmp).size === first.length);
  fs.renameSync(path.join(dest, 'MovedFx2'), path.join(outside, 'MovedFx2'));
  const movedStage = path.join(outside, 'MovedFx2/in', path.basename(fx2Transfer.tmp));
  fx2Body.end(rest);
  await until(() => fs.statSync(movedStage).size !== first.length);
  assert.equal(fs.statSync(movedStage).size, 0,
    'the engine refuses the rest and clears the moved stage before file.end');
  await until(() => done('x4-fx2'));
  assert.equal(done('x4-fx2').ok, false);
  assert.equal(done('x4-fx2').error, 'The staged file moved outside the destination');
  assert.equal(done('x4-fx2').error.includes(root), false);
  assert.equal(fs.existsSync(path.join(outside, 'MovedFx2/in/new.txt')), false);
  assert.equal(fs.statSync(movedStage).size, 0,
    'the moved stage keeps neither the earlier partial upload nor the rest');

  // ---- a cancel while the destination is hashed ----
  // The offer is not active yet. An ID-only cancel from the granting socket retires it:
  // no stage and no acceptance appear afterwards, and the receiver is not left busy.
  const busy1 = Buffer.from('new bytes while hashing');
  fs.writeFileSync(path.join(dest, 'Busy.txt'), 'old');
  sent.length = 0;
  offer(g, 'busy-1', 'Busy.txt', busy1);
  assert.equal(drop.active.has('busy-1'), false, 'the offer hashes before it is active');
  emit({ t: P.T.FILE_CANCEL, id: 'busy-1' });
  await until(() => !drop.fs.pending?.has('busy-1'));
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(sent.some((m) => m.t === P.T.FILE_ACCEPT && m.id === 'busy-1'), false, 'a cancelled offer is not accepted');
  assert.equal(drop.active.has('busy-1'), false);
  assert.equal(drop.busy(), false, 'a cancelled offer does not hold the receiver');
  assert.equal(fs.readFileSync(path.join(dest, 'Busy.txt'), 'utf8'), 'old');
  assert.deepEqual(fs.readdirSync(dest).filter((n) => n.endsWith('.part')), []);

  // Another socket cannot retire it, and a grant reset clears it: the digest's end
  // creates nothing under a grant that is no longer the offer's.
  const busy2 = Buffer.from('new bytes on another socket');
  fs.writeFileSync(path.join(dest, 'Busy2.txt'), 'old');
  sent.length = 0;
  offer(g, 'busy-2', 'Busy2.txt', busy2);
  emit({ t: P.T.FILE_CANCEL, id: 'busy-2' }, replaced, replaced.ws);
  assert.equal(drop.fs.pending?.has('busy-2'), true, 'another socket cannot retire the offer');
  g = await grant();
  await until(() => !drop.fs.pending?.has('busy-2'));
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(sent.some((m) => m.t === P.T.FILE_ACCEPT && m.id === 'busy-2'), false, 'a grant reset retires the offer');
  assert.equal(drop.active.has('busy-2'), false);
  assert.equal(drop.busy(), false);
  assert.equal(fs.readFileSync(path.join(dest, 'Busy2.txt'), 'utf8'), 'old');
  assert.deepEqual(fs.readdirSync(dest).filter((n) => n.endsWith('.part')), []);

  // ---- a new source selection ----
  // A replaced socket's announce changes nothing on the current socket.
  sent.length = 0;
  emit({ t: P.T.FOLDER_SYNC, sel: 'tree-1', on: true }, replaced, replaced.ws);
  assert.equal(sent.length, 0);
  assert.ok(drop.fs.grant && drop.fs.grant.token === g, 'the current grant survives');
  // The Galaxy chose another folder: no grant until the Mac approves that selection.
  const shown = drop.folderSyncView();
  sent.length = 0;
  emit({ t: P.T.FOLDER_SYNC, sel: 'tree-2', on: true });
  const asked = sent.find((m) => m.t === P.T.FOLDER_SYNC);
  assert.equal(asked.on, false);
  assert.equal(asked.why, 'not_approved');
  assert.equal(asked.grant, undefined);
  assert.equal(drop.folderSyncView().on, false);
  assert.equal(drop.folderSyncView().changed, true);
  const early = Buffer.from('not yet');
  offer(g, 'x5', 'Early.txt', early);
  await until(() => sent.some((m) => m.t === P.T.FILE_REFUSE && m.id === 'x5'));
  assert.equal(fs.existsSync(path.join(dest, 'Early.txt')), false);
  // A click from the view of the old selection cannot approve the new one.
  sent.length = 0;
  await actions.folderSync({ do: 'on', on: true, pair: shown.pair, sel: shown.selected });
  assert.equal(sent.length, 0, 'a stale approval issues no grant');
  assert.equal(settings.folderSync.peers.galaxy.sel, 'tree-1', 'a stale approval saves nothing');
  // The Mac approves the announced selection through IPC: a fresh grant at once.
  const current = drop.folderSyncView();
  await actions.folderSync({ do: 'on', on: true, pair: current.pair, sel: current.selected });
  const approved = sent.find((m) => m.t === P.T.FOLDER_SYNC);
  assert.equal(approved.on, true);
  assert.equal(approved.sel, 'tree-2');
  assert.ok(approved.grant && approved.grant !== g);

  // Re-pairing with the same device id and selection also expires the displayed approval.
  ctx = connect(true, sha('replacement pairing'));
  sent.length = 0;
  emit({ t: P.T.FOLDER_SYNC, sel: 'tree-2', on: true });
  assert.equal(sent.find((m) => m.t === P.T.FOLDER_SYNC).why, 'not_approved');
  sent.length = 0;
  await actions.folderSync({ do: 'on', on: true, pair: current.pair, sel: current.selected });
  assert.equal(sent.length, 0, 'an approval for the previous pairing issues no grant');
  assert.equal(settings.folderSync.peers.galaxy.pair, pair);

  console.log('folder-sync: ok');
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
}).finally(() => {
  engine.handle({ op: 'reset' });
  fs.rmSync(root, { recursive: true, force: true });
});
