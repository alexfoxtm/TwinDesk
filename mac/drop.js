// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Files from the PC: receive file.* chunks, check size + SHA-256, save where
// they were dropped — the Finder window under the point, else the Desktop if dropped on it, else
// the Files folder — never overwriting, then reveal in Finder.
//   drop:'point'   (Monitor 2) x,y normalized over the shared display
//   drop:'release' (dragged across the edge) wait in a temp folder until the PC's left button comes
//                  up while it drives this Mac (release()), then go where the pointer is.
//   drop:'drag' part of a native drag here: dragin.js says where it lands.
//   drop:'send' / 'paste' a batch with folders by `rel`: Send files goes to the Files
//                  folder, a paste to the folder chosen when the paste shortcut was pressed.
//
// Events: 'change' — this.view changed (at most 4 times a second: 10,000 small files are 20,000
//   changes, and each one redrew the window), 'batch' — a Send files / paste batch ended.
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFile } = require('child_process');
const { shell, screen } = require('electron');
const { EventEmitter } = require('events');
const P = require('../shared/protocol.js');
const { receiverHook } = require('../shared/fastfile.js');
const { AskedSends, connectionOf, DEFAULT_MS } = require('../shared/asked-send.js');
const photoSave = require('./photo-save-as.js');
const { statIdentity, placedIdentity, sameFile, placeFile, removePlaced } = require('../shared/received.js');
const { DragIn } = require('./dragin');

const DESKTOP = path.join(os.homedir(), 'Desktop');
const DOWNLOADS = path.join(os.homedir(), 'Downloads');
const MAX_RECENT = 20;
const reservedPaths = new Map(); // all Drop instances can receive into the same folder
const stagingDirs = new Map();
const MAX_NAME_ATTEMPTS = 10000;
// Received bytes are written in order but off the main thread's way (a write chain per file);
// fast files (shared/fastfile.js) pause the transfer while more than this waits for the disk.
const HIGH_WATER = 8 * 1024 * 1024;
const writes = () => ({ q: Promise.resolve(), pending: 0, err: null, wake: null });

// All of buf at the file's current end.
function writeAll(fd, buf) {
  return new Promise((resolve, reject) => {
    const go = (off) => fs.write(fd, buf, off, buf.length - off, null, (err, n) => {
      if (err) return reject(err);
      if (off + n < buf.length) return go(off + n);
      resolve();
    });
    go(0);
  });
}
const INCOMING = path.join(os.tmpdir(), 'macshare-incoming');

function cleanName(name) {
  let n = path.basename(String(name || '')).replace(/[\u0000-\u001f/:\\]/g, '_').trim();
  if (!n || n === '.' || n === '..') n = 'file';
  if (n.length > 200) {
    const ext = path.extname(n).slice(0, 20);
    n = n.slice(0, 200 - ext.length) + ext;
  }
  return n;
}

function directoryKey(dir) {
  const { dev, ino } = fs.statSync(dir, { bigint: true });
  return `${dev}:${ino}`;
}

// "name.ext", "name 2.ext", "name 3.ext"…
function uniquePath(dir, name, claim = null, stage = stagingDirs.get(directoryKey(dir))) {
  const ext = path.extname(name);
  const base = name.slice(0, name.length - ext.length);
  for (let i = 1; i <= MAX_NAME_ATTEMPTS; i++) {
    const p = path.join(dir, i === 1 ? name : `${base} ${i}${ext}`);
    const pending = stage && path.join(stage.dir, path.basename(p));
    if (fs.existsSync(p) || reservedPaths.has(photoSave.pathKey(p)) || (pending && fs.existsSync(pending))) continue;
    try {
      return claim ? claim(p) : p;
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
    }
  }
  throw new Error('No unused name for the received file');
}

// Claim the leaf by its actual name on the destination filesystem, in a private staging
// directory shared across receivers. The final path stays vacant until verified placement.
function stageBatchFile(dir, name) {
  const parent = fs.realpathSync.native(dir);
  const key = directoryKey(parent);
  let stage = stagingDirs.get(key);
  if (!stage) {
    stage = { key, dir: fs.mkdtempSync(path.join(parent, '.twindesk-incoming-')), count: 0 };
    stagingDirs.set(key, stage);
  }
  ++stage.count;
  try {
    return uniquePath(dir, name, (final) => {
      const tmp = path.join(stage.dir, path.basename(final));
      return { final, tmp, stage, fd: fs.openSync(tmp, 'wx', 0o644) };
    }, stage);
  } catch (e) {
    releaseStage(stage);
    throw e;
  }
}

function releaseStage(stage) {
  if (--stage.count) return;
  stagingDirs.delete(stage.key);
  try { fs.rmdirSync(stage.dir); } catch { /* already removed or still in use */ }
}

async function verifiedFolder(top, files, live) {
  try {
    const identity = statIdentity(await fs.promises.lstat(top));
    if (!identity?.folder) return false;
    const root = await fs.promises.realpath(top);
    const entries = new Map();
    const folders = new Set();
    for (const [file, receipt] of files) {
      if (!live()) return false;
      const actual = await fs.promises.realpath(file);
      if (!actual.startsWith(root + path.sep) || entries.has(actual)) return false;
      entries.set(actual, receipt);
      for (let dir = path.dirname(actual); dir !== root && !folders.has(dir); dir = path.dirname(dir)) folders.add(dir);
    }

    const complete = async (dir) => {
      for (const entry of await fs.promises.readdir(dir, { withFileTypes: true })) {
        if (!live()) return false;
        const file = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          if (!folders.delete(file) || !await complete(file)) return false;
        } else if (!entry.isFile() || !sameFile(entries.get(file), statIdentity(await fs.promises.lstat(file))) || !entries.delete(file)) {
          return false;
        }
      }
      return true;
    };
    return await complete(root) && !entries.size && !folders.size
      && sameFile(identity, statIdentity(await fs.promises.lstat(top)));
  } catch { return false; } // an entry was moved or became unreadable
}

// Finder windows with their bounds {left, top, right, bottom} and folder.
function finderWindows() {
  const script = 'tell application "Finder" to set out to ""\n'
    + 'tell application "Finder" to repeat with w in (every Finder window)\n'
    + '  try\n    set b to bounds of w\n'
    + '    set out to out & (item 1 of b) & "," & (item 2 of b) & "," & (item 3 of b) & "," & (item 4 of b) & "," & (POSIX path of (target of w as alias)) & linefeed\n'
    + '  end try\nend repeat\nreturn out';
  return new Promise((resolve) => {
    execFile('/usr/bin/osascript', ['-e', script], { timeout: 3000 }, (err, out) => {
      if (err) return resolve([]);
      resolve(out.split('\n').filter(Boolean).map((l) => {
        const [x1, y1, x2, y2, ...rest] = l.split(',');
        return { x1: +x1, y1: +y1, x2: +x2, y2: +y2, dir: rest.join(',') };
      }));
    });
  });
}

class Drop extends EventEmitter {
  // accepts(): Receive files from this device, its pair's switch (shared/consent.js); else the settings'
  // relayDir(to, batch): Multi-device, a phone's batch for another device (shared/files-relay.js), else none.
  constructor({ server, helper, displays, getSettings, accepts = null, relayDir = null }) {
    super();
    Object.assign(this, { server, helper, displays, getSettings, accepts, relayDir });
    this.active = new Map(); // id -> transfer
    this.recent = []; // newest first: {name, size, path, at, ok, error}
    this.drag = null; // { dest: null|dir, waiting: [transfer] } while files are dragged in (drop:'release')
    this.batches = new Map(); // Batch -> { kind, dir, count, done, ok, tops: Map, placed: Map }
    // Keep folders and file receipts for an interrupted Send files batch (file.offer cont).
    this.kept = new Map();
    if (server.fx) server.fx.pressure((id) => this.pressure(id)); // fast files wait for our disk
    // Fast files v2 (shared/fx2.js): the files engine writes the file into its tmp; we finish it.
    if (server.fx && server.fx.receiver) {
      server.fx.receiver(receiverHook({
        find: (id) => { const t = this.active.get(id); return t && !t.ending && !t.photo ? t : null; },
        progress: (t) => {
          if (t.got - (t.shown || 0) < 4 * 1024 * 1024) return;
          t.shown = t.got;
          this._changed();
        },
        end: (t) => this._end({ id: t.id, sha256: '' }),
        fail: (t, why) => this._abort(t.id, why, true),
      }));
    }
    this.expected = new Map(); // batch (fclip id) -> dir chosen when this Mac pasted
    this.photoRequest = null;
    // Photos › Save / Files › Save (#239): one Send from the session that was asked, with Accept files off.
    this.asked = new AskedSends();
    this.dragIn = new DragIn({ server, helper, getSettings, remember: (r) => this._remember(r) });
    this.dragIn.replayOffer = (m) => this._offer(m);
    this.dragIn.onAbort = (drag) => {
      for (const t of [...this.active.values()]) if (t.drag === drag) this._abort(t.id, 'cancelled', false);
    };

    const on = (t, fn) => server.on(`t:${t}`, fn);
    on(P.T.FILE_OFFER, (m, ctx, ws) => this._offer(m, ctx, ws));
    on(P.T.MEDIA_SAVE_AS, (m, ctx, ws) => {
      const r = this.photoRequest;
      if (r && !r.file && m.ok === false && m.batch === r.batch && this._photoSource(r, ctx, ws)) this._finishPhoto(r, 'The photo is unavailable');
    });
    const receive = (m, ctx, ws) => {
      const t = this.active.get(m.id);
      const b = ws && t?.batch && this.batches.get(t.batch);
      if (b && b.conn !== ws) b.conn = null;
      return !t?.photo || this._photoSource(t.photo, ctx, ws);
    };
    on(P.T.FILE_CHUNK, (m, ctx, ws) => { if (receive(m, ctx, ws)) this._chunk(m); });
    on(P.T.FILE_END, (m, ctx, ws) => { if (receive(m, ctx, ws)) this._end(m); });
    on(P.T.FILE_CANCEL, (m, ctx, ws) => {
      if (!receive(m, ctx, ws)) return;
      if (m.pause) this._paused(m.id);
      else this._abort(m.id, 'cancelled', false);
    });
    server.on('closed', (ctx) => {
      this.checkPhotoSave();
      this.asked.release(ctx); // Stop / Forget / the session replaced: this Save is over
      if (!server.current) {
        for (const [batch, b] of this.batches) {
          this._keep(batch, b);
          this._retireBatch(batch, b);
        }
        for (const id of [...this.active.keys()]) this._abort(id, 'disconnected', false);
        this._changed();
      }
    });
    server.on('transport', () => this.checkPhotoSave());
    if (server.route) server.route.onState(() => this.checkPhotoSave());
  }

  announceRelayReady() {
    const c = this.server.current;
    const socket = c && c.transport !== 'ble' && !P.isPhoneOs(c.os) ? this.server.outbound(c) : null;
    if (!socket) { this.relayReady = null; return; }
    const ready = this.cfg.acceptDrops === true && !this.getSettings().modules?.off?.includes('files');
    if (this.relayReady?.socket === socket && this.relayReady.ready === ready) return;
    if (this.server.sendNow({ t: P.T.FILES_RELAY_READY, ready })) this.relayReady = { socket, ready };
  }

  get cfg() {
    return this.getSettings().files;
  }

  _accepts() {
    return this.accepts ? !!this.accepts() : !!this.cfg.acceptDrops;
  }

  // Where a drop at normalized (x, y) on the shared display should land.
  async _destination(m) {
    const t = this.displays.target();
    if (!t || typeof m.x !== 'number' || typeof m.y !== 'number') return this.cfg.folder || DOWNLOADS;
    return this._destAt(t.bounds.x + m.x * t.bounds.width, t.bounds.y + m.y * t.bounds.height);
  }

  // Folder for a drop at a global point: Finder window under it, the desktop, or the Files folder.
  async _destAt(gx, gy) {
    const fallback = this.cfg.folder || DOWNLOADS;
    try {
      const w = await this.helper.request('windowAt', { x: gx, y: gy });
      if (!w.owner) return DESKTOP; // dropped on the desktop itself
      if (w.owner === 'Finder') {
        const hit = (await finderWindows()).find((f) => Math.abs(f.x1 - w.bounds.x) < 6 && Math.abs(f.y1 - w.bounds.y) < 30 && Math.abs(f.x2 - (w.bounds.x + w.bounds.width)) < 6);
        if (hit && fs.existsSync(hit.dir)) return hit.dir;
      }
    } catch { /* fall back */ }
    return fallback;
  }

  // The phone was asked for files here (PhoneHub 'asked'): one Send from that session.
  allowAsked(session, ms) {
    const ws = typeof this.server.outbound === 'function' ? this.server.outbound(session) : undefined;
    return this.asked.grant(session, ms, ws);
  }

  clearAsked() {
    this.asked.clear();
  }

  async savePhotoAs({ id, route, live, choose }) {
    if (this.photoRequest || !live()) return false;
    const request = { route, live };
    this.photoRequest = request;
    try {
      const target = await choose();
      if (!target || this.photoRequest !== request || !live()) return false;
      Object.assign(request, { target, batch: crypto.randomUUID(), until: Date.now() + DEFAULT_MS });
      request.timer = setTimeout(() => this._finishPhoto(request, 'timed out'), DEFAULT_MS);
      request.timer.unref();
      if (this.server.sendNow({ t: P.T.MEDIA_SAVE_AS, id, batch: request.batch }) === false) {
        this._finishPhoto(request, 'disconnected');
        return false;
      }
      return true;
    } catch (e) {
      if (this.photoRequest === request) this._finishPhoto(request, e.message);
      return false;
    } finally {
      if (this.photoRequest === request && !request.batch) this.photoRequest = null;
    }
  }

  checkPhotoSave() {
    const r = this.photoRequest;
    if (r && !r.live()) this._finishPhoto(r, 'disconnected');
  }

  _photoSource(r, ctx, ws) {
    if (this.photoRequest !== r || !r.batch || !r.live() || Date.now() >= r.until) return false;
    const source = connectionOf(ctx, ws);
    return source && source.conn === r.route.conn && source.deviceId === r.route.deviceId;
  }

  _offerPhoto(m, ctx, ws) {
    const r = this.photoRequest;
    const size = m.size;
    if (!r || !this._photoSource(r, ctx, ws)) return; // no reply on a different route
    if (!m.id || r.file || m.batch !== r.batch || m.count !== 1 || m.index !== 0 || m.cont
      || !Number.isSafeInteger(size) || size <= 0 || size > P.FILE_MAX_BYTES) {
      return this.server.sendNow({ t: P.T.FILE_REFUSE, id: m.id, why: 'not_allowed' });
    }
    const name = path.basename(r.target.final);
    try {
      const staged = photoSave.stage(r.target);
      this.active.set(m.id, { id: m.id, name, size, ...staged, photo: r, got: 0, seq: 0, hash: crypto.createHash('sha256'), at: Date.now(), ...writes() });
    } catch (e) {
      r.file = m.id;
      return this._finishPhoto(r, e.message);
    }
    r.file = m.id;
    this.server.sendNow({ t: P.T.FILE_ACCEPT, id: m.id });
    this._changed();
  }

  _finishPhoto(r, error) {
    if (this.photoRequest !== r) return;
    if (error && this.active.has(r.file)) return this._abort(r.file, error, false);
    const live = r.live();
    this.photoRequest = null;
    clearTimeout(r.timer);
    if (live && r.batch) {
      if (r.file) this.server.sendNow({ t: P.T.FILE_DONE, id: r.file, ok: !error, ...(error ? { error: 'Save As failed' } : {}) });
      this.server.sendNow({ t: P.T.FILES_DONE, batch: r.batch, ok: !error, files: error ? 0 : 1 });
    }
    if (r.target) {
      const final = r.target.final;
      this._remember({ name: path.basename(final), size: 0, path: error ? null : final, ok: !error, ...(error ? { error } : {}) });
      if (!error && this.cfg.reveal) shell.showItemInFolder(final);
    }
  }

  async _offer(m, ctx, ws) {
    const refuse = (why) => this.server.sendToClient({ t: P.T.FILE_REFUSE, id: m.id, why });
    if (typeof m.id !== 'string' || this.active.has(m.id)) return;
    if (Object.hasOwn(m, 'to')) return refuse('not_allowed'); // explicit destinations must go through the Mesh relay
    if (m.drop === 'photo-save-as') return this._offerPhoto(m, ctx, ws);
    if (m.drop === 'send' || m.drop === 'paste' || m.drop === 'rezume') return this._offerBatch(m, refuse, ctx, ws); // rezume: a document taken here (shared/rezume.js)
    if (!this._accepts()) return refuse('not_allowed');
    const size = Number(m.size);
    if (!Number.isFinite(size) || size < 0 || size > P.FILE_MAX_BYTES) return refuse('too_big');
    const name = cleanName(m.name);
    if (m.drop === 'drag') return this._offerDrag(m, size, name);
    const release = m.drop === 'release';
    if (release && !this.drag) this.drag = { dest: null, waiting: [] }; // offer before kvm.take: fine
    const dir = release ? INCOMING : await this._destination(m);
    const tmp = path.join(dir, `.${name}.${P.randomHex(4)}.macshare-part`); // not m.id: the PC's string
    let fd;
    try {
      fs.mkdirSync(dir, { recursive: true });
      fd = fs.openSync(tmp, 'w', 0o644);
    } catch (e) {
      console.error(`[drop] ${tmp}: ${e.message}`);
      return refuse('not_allowed');
    }
    this.active.set(m.id, { id: m.id, name, size, dir, tmp, fd, release, got: 0, seq: 0, hash: crypto.createHash('sha256'), at: Date.now(), ...writes() });
    this.server.sendToClient({ t: P.T.FILE_ACCEPT, id: m.id });
    this._changed();
  }

  // This Mac pressed paste: files of that batch go to `dir`. app: they're for an app in front
  // (fclip.js puts them on the clipboard), so Finder doesn't show them.
  expectBatch(batch, dir, app = false) {
    this.expected.set(batch, { dir, app });
    setTimeout(() => this.expected.delete(batch), 10 * 60 * 1000);
  }

  // One file of a Send files / paste batch.
  _offerBatch(m, refuse, ctx, ws) {
    const size = Number(m.size);
    const count = Number(m.count);
    if (typeof m.batch !== 'string' || !m.batch || !Number.isInteger(count) || count < 1) return refuse('bad_message');
    if (!Number.isFinite(size) || size < 0 || size > P.FILE_MAX_BYTES) return refuse('too_big');
    let b = this.batches.get(m.batch);
    if (!b) {
      const pasted = this.expected.get(m.batch);
      if ((m.drop === 'paste' || m.drop === 'rezume') && !pasted) return refuse('not_allowed'); // we never asked for it
      const asked = m.drop === 'send' && this.asked.allow(ctx, m, ws);
      if (m.drop === 'send' && !this._accepts() && !asked) return refuse('not_allowed');
      const saved = m.drop === 'send' && typeof m.cont === 'string' ? this.kept.get(m.cont) : null;
      const was = saved && saved.from === ctx?.deviceId ? saved : null;
      // A phone's batch for another device of the mesh (shared/files-relay.js): into a folder of its own, passed on.
      const relay = m.drop === 'send' && !was && typeof m.to === 'string' && m.to && this.relayDir ? this.relayDir(m.to.slice(0, 64), m.batch) : '';
      b = { from: ctx?.deviceId, conn: ws || null, kind: m.drop, to: relay ? m.to.slice(0, 64) : '', dir: relay || (was ? was.dir : (pasted && pasted.dir) || this.cfg.folder || DOWNLOADS), app: !!(pasted && pasted.app), count, done: 0, ok: 0, tops: new Map(was?.tops), placed: new Map(was?.placed), failed: new Map(was?.failed), current: new Set(),
        bytes: Number(m.bytes) > 0 ? Number(m.bytes) : 0, doneBytes: 0, at: Date.now(), cont: was ? m.cont : '', reserved: new Set(),
        askedGrant: !this._accepts() && asked ? this.asked.open : null }; // bytes: the batch's total, when the sender says
      this.batches.set(m.batch, b);
      this.expected.delete(m.batch);
      if (asked) this.asked.take(m.batch);
    }
    if (b.finishing) return refuse('not_allowed');
    if (ws && b.conn !== ws) b.conn = null;
    if (b.askedGrant && (this.asked.open !== b.askedGrant || !this.asked.allow(ctx, m, ws))) return refuse('not_allowed');
    const rel = String(m.rel || m.name);
    const segs = rel.split('/').filter(Boolean).map(cleanName);
    if (!segs.length) segs.push(cleanName(m.name));
    const folder = segs.length > 1 ? segs[0] : '';
    let top, staged;
    try {
      if (!b.dirReady) {
        fs.mkdirSync(b.dir, { recursive: true });
        b.dirReady = true;
      }
      if (folder) {
        const previous = b.tops.get(folder);
        if (previous) {
          const old = path.join(b.dir, previous);
          const key = photoSave.pathKey(old);
          if (!reservedPaths.has(key) || b.reserved.has(key)) top = old;
        }
        top ||= uniquePath(b.dir, folder, (p) => { fs.mkdirSync(p); return p; });
        b.tops.set(folder, path.basename(top));
        this._reservePath(b, top);
      }
      const parent = top ? path.join(top, ...segs.slice(1, -1)) : b.dir;
      if (top) fs.mkdirSync(parent, { recursive: true });
      const name = segs.at(-1);
      staged = stageBatchFile(parent, name);
      this._reservePath(b, staged.final);
    } catch (e) {
      console.error(`[drop] ${top || b.dir}: ${e.message}`);
      this._batchStep(m.batch, false, rel, folder);
      return refuse('not_allowed');
    }
    this.active.set(m.id, { id: m.id, name: segs.at(-1), size, ...staged, top: top || staged.final, rel, folder, batch: m.batch, got: 0, seq: 0, hash: crypto.createHash('sha256'), at: Date.now(), ...writes() });
    this.server.sendToClient({ t: P.T.FILE_ACCEPT, id: m.id });
    this._changed();
  }

  _reservePath(b, file) {
    const key = photoSave.pathKey(file);
    reservedPaths.set(key, file);
    b.reserved.add(key);
  }

  _releaseBatchPaths(b) {
    for (const key of b.reserved) reservedPaths.delete(key);
    b.reserved.clear();
  }

  _retireBatch(batch, b) {
    this.batches.delete(batch);
    this._releaseBatchPaths(b);
  }

  async _placedPaths(b, live, paused) {
    const groups = new Map();
    const failedFolders = new Set(b.failed.values());
    for (const [file, { top, folder, receipt }] of b.placed) {
      let group = groups.get(top);
      if (!group) {
        group = { folder, files: new Map(), current: false };
        groups.set(top, group);
      }
      group.files.set(file, receipt);
      if (b.current.has(file)) group.current = true;
    }
    let current = false;
    const placed = [];
    for (const [top, group] of groups) {
      const { folder, files } = group;
      if (!live()) return [];
      if (!paused && folder && !failedFolders.has(folder) && await verifiedFolder(top, files, live)) {
        placed.push(top);
        if (group.current) current = true;
        continue;
      }
      for (const [file, receipt] of files) {
        if (!live()) return [];
        const stat = await fs.promises.lstat(file).catch(() => null);
        if (!stat || !sameFile(receipt, statIdentity(stat))) continue;
        placed.push(file);
        if (b.current.has(file)) current = true;
      }
    }
    return current ? placed : [];
  }

  // A batch file finished (or failed); after the last one: files.done, reveal, popup.
  _batchStep(batch, ok, rel, folder) {
    const b = this.batches.get(batch);
    if (!b || b.finishing) return;
    b.done++;
    if (ok) {
      b.ok++;
      b.failed.delete(rel);
    } else if (folder) b.failed.set(rel, folder);
    if (b.done < b.count) return this._changed();
    return this._completeBatch(batch, b);
  }

  async _completeBatch(batch, b, paused = false) {
    b.finishing = true;
    if (paused) this._releaseBatchPaths(b);
    const kept = paused && this._keep(batch, b);
    const connection = () => {
      const ctx = this.server.current;
      if (ctx?.deviceId !== b.from || !ctx?.authed || ctx.released) return null;
      return this.server.outbound ? this.server.outbound(ctx) : connectionOf(ctx)?.conn;
    };
    const owner = b.from ? connection() : null;
    const live = () => this.batches.get(batch) === b && (!kept || this.kept.get(b.cont || batch) === kept)
      && (!b.from || (!!owner && connection() === owner));
    const placed = b.ok ? await this._placedPaths(b, live, paused) : [];
    if (this.batches.get(batch) !== b) return;
    const publish = live();
    this._retireBatch(batch, b);
    if (!paused) {
      if (!publish || b.ok < b.count) this._keep(batch, b);
      else if (b.cont) this.kept.delete(b.cont);
    }
    if (!publish || paused) {
      if (publish && placed.length) this._remember({ name: placed.length === 1 ? path.basename(placed[0]) : `${placed.length} items`, size: 0, path: placed[0], ok: true });
      return this._changed();
    }
    if (b.ok === b.count) this.asked.finish(batch, b.cont); // the asked-for transfer is in: the exception ends
    const where = b.dir.replace(os.homedir(), '~');
    this.server.sendToClient({ t: P.T.FILES_DONE, batch, ok: b.ok === b.count, where, files: b.ok });
    const name = placed.length === 1 ? path.basename(placed[0]) : `${placed.length} items`;
    this._remember({ name, size: 0, path: placed[0] || null, ok: !!placed.length, ...(b.ok === b.count ? {} : { error: `${b.count - b.ok} of ${b.count} failed` }) });
    if (placed.length && !b.app && !b.to && (this.cfg.reveal || b.kind === 'paste')) shell.showItemInFolder(placed[0]);
    // Files › Put received files on the clipboard: Send files and shares, ready for ⌘V.
    if (placed.length && !b.to && b.kind === 'send' && this.cfg.clipReceived) require('../shared/pastefiles.js').toClipboard(placed).catch(() => {});
    this.emit('batch', { batch, from: b.from, conn: b.conn, kind: b.kind, files: b.ok, count: b.count, ok: b.ok === b.count, placed, receipt: b.receipt, to: b.to });
  }

  // A file of a native drag (dragin.js): streamed into the drag's temp tree.
  _offerDrag(m, size, name) {
    if (this.dragIn.holdOffer(m)) return;
    const final = this.dragIn.tmpFor(m);
    if (!final) return this.server.sendToClient({ t: P.T.FILE_REFUSE, id: m.id, why: 'not_allowed' });
    const tmp = `${final}.macshare-part`;
    let fd;
    try {
      fs.mkdirSync(path.dirname(tmp), { recursive: true });
      fd = fs.openSync(tmp, 'w', 0o644);
    } catch (e) {
      console.error(`[drop] ${tmp}: ${e.message}`);
      this.dragIn.arrived({ drag: m.drag, rel: m.rel, id: m.id }, false);
      return this.server.sendToClient({ t: P.T.FILE_REFUSE, id: m.id, why: 'not_allowed' });
    }
    this.active.set(m.id, { id: m.id, name, size, tmp, final, fd, drag: m.drag, rel: m.rel, got: 0, seq: 0, hash: crypto.createHash('sha256'), at: Date.now(), ...writes() });
    this.server.sendToClient({ t: P.T.FILE_ACCEPT, id: m.id });
    this._changed();
  }

  _chunk(m) {
    const t = this.active.get(m.id);
    if (!t || (t.photo && t.ending)) return;
    if (m.seq !== t.seq || (typeof m.data !== 'string' && !Buffer.isBuffer(m.data))) return this._abort(m.id, 'chunks out of order', true);
    const buf = (typeof m.data === 'string' ? Buffer.from(m.data, 'base64') : m.data); // a Buffer from fast files (shared/fastfile.js)
    if (t.got + buf.length > t.size) return this._abort(m.id, 'more data than offered', true);
    this._write(t, buf);
    t.hash.update(buf);
    t.got += buf.length;
    t.seq++;
    if (t.got - (t.shown || 0) >= 4 * 1024 * 1024) { // progress, every 4 MB
      t.shown = t.got;
      this._changed();
    }
  }

  // Queued after the writes before it; a failed write fails the file at its end.
  _write(t, buf) {
    t.pending += buf.length;
    t.q = t.q.then(() => (t.err || t.fd === null ? null : writeAll(t.fd, buf).catch((e) => { t.err = e; }))).then(() => {
      t.pending -= buf.length;
      if (t.pending <= HIGH_WATER / 2) this._wake(t);
    });
  }

  _wake(t) {
    const w = t.wake;
    t.wake = null;
    if (w) w();
  }

  // shared/fastfile.js asks after each chunk: a promise while the disk is behind (the transfer
  // waits for it), else null.
  pressure(id) {
    const t = this.active.get(id);
    if (!t || t.pending <= HIGH_WATER) return null;
    return new Promise((resolve) => {
      const prev = t.wake;
      t.wake = () => { if (prev) prev(); resolve(); };
    });
  }

  // file.end: once every byte before it is on the disk.
  _end(m) {
    const t = this.active.get(m.id);
    if (!t || t.ending) return;
    t.ending = true;
    t.q.then(() => this._ended(t, m));
  }

  async _ended(t, m) {
    if (this.active.get(t.id) !== t) return; // aborted meanwhile
    const digest = t.hash.digest('hex');
    const batch = t.batch && this.batches.get(t.batch);
    const singleFile = batch?.kind === 'send' && batch.count === 1 && t.top === t.final;
    if (batch) {
      try { t.completedIdentity = statIdentity(fs.fstatSync(t.fd)); } catch (e) { t.err = t.err || e; }
    }
    try { fs.closeSync(t.fd); } catch (e) { t.err = t.err || e; }
    t.fd = null;
    if (t.err) return this._abort(t.id, t.err.message, true);
    if (t.got !== t.size || (!t.verified && String(m.sha256).toLowerCase() !== digest)) {
      return this._abort(t.id, t.got !== t.size ? 'size mismatch' : 'checksum mismatch', true);
    }
    if (!t.batch) this.active.delete(t.id);
    if (t.photo) {
      let error = '';
      try {
        if (this.photoRequest !== t.photo || !t.photo.live() || Date.now() >= t.photo.until) throw new Error('The photo request expired');
        const target = t.photo.target;
        // An ordinary incoming batch may already have reserved this name or its containing tree.
        for (const p of reservedPaths.values()) {
          if (photoSave.contains(p, target.final)) throw new Error('Another transfer is using the destination');
        }
        photoSave.publish(target, t.tmp);
      } catch (e) { error = e.message; }
      photoSave.discard(t.tmp);
      return this._finishPhoto(t.photo, error);
    }
    if (t.batch) {
      if (!batch || batch.finishing) return this._abort(t.id, 'cancelled', false);
      t.placing = true;
      try {
        const receipt = await placeFile(t, t.final);
        if (this.active.get(t.id) !== t || this.batches.get(t.batch) !== batch || batch.finishing) {
          removePlaced(t.final, receipt);
          if (this.active.get(t.id) === t) this._abort(t.id, 'cancelled', false);
          return;
        }
        if (!sameFile(receipt, placedIdentity(t.final))) throw new Error('The received file moved during placement');
        batch.placed.set(t.final, { top: t.top, folder: t.folder, receipt });
        batch.current.add(t.final);
        if (singleFile) batch.receipt = receipt;
      } catch (e) {
        if (this.active.get(t.id) === t) this._abort(t.id, e.message, true);
        return;
      } finally {
        t.placing = false;
        try { if (this.active.get(t.id) !== t) fs.rmSync(t.tmp, { force: true }); }
        finally { releaseStage(t.stage); }
      }
      this.active.delete(t.id);
      batch.doneBytes += t.size;
      this.server.sendToClient({ t: P.T.FILE_DONE, id: t.id, ok: true, path: t.final.replace(os.homedir(), '~') });
      return this._batchStep(t.batch, true, t.rel, t.folder);
    }
    if (t.drag) {
      try {
        fs.renameSync(t.tmp, t.final);
      } catch (e) {
        return this._abort(t.id, e.message, true);
      }
      this.dragIn.arrived(t, true);
      return this._changed();
    }
    if (t.release && !(this.drag && this.drag.dest)) {
      // Not dropped yet: wait for the release (kept complete in the temp folder).
      if (!this.drag) this.drag = { dest: null, waiting: [] };
      this.drag.waiting.push(t);
      return this._changed();
    }
    this._place(t, t.release ? this.drag.dest : t.dir);
  }

  _place(t, dir) {
    let final;
    try {
      fs.mkdirSync(dir, { recursive: true });
      final = uniquePath(dir, t.name);
      try {
        fs.renameSync(t.tmp, final);
      } catch (e) {
        if (e.code !== 'EXDEV') throw e;
        fs.copyFileSync(t.tmp, final); // temp folder on another volume
        fs.rmSync(t.tmp, { force: true });
      }
    } catch (e) {
      fs.rmSync(t.tmp, { force: true });
      this.server.sendToClient({ t: P.T.FILE_DONE, id: t.id, ok: false, error: e.message });
      return this._remember({ name: t.name, size: t.size, path: null, ok: false, error: e.message });
    }
    this.server.sendToClient({ t: P.T.FILE_DONE, id: t.id, ok: true, path: final.replace(os.homedir(), '~') });
    this._remember({ name: path.basename(final), size: t.size, path: final, ok: true });
    if (this.cfg.reveal) shell.showItemInFolder(final);
  }

  // kvm.take with `drag`: files are about to be dragged in.
  armDrag() {
    if (!this.drag) this.drag = { dest: null, waiting: [] };
  }

  // The PC's left button came up while it drives this Mac: drop here.
  async release() {
    if (!this.drag || this.drag.dest) return;
    if (!this.drag.waiting.length && ![...this.active.values()].some((t) => t.release)) {
      this.drag = null; // a drag (dragin.js) or nothing sent: nothing to place
      return;
    }
    const p = screen.getCursorScreenPoint();
    const dest = await this._destAt(p.x, p.y);
    if (!this.drag) return;
    this.drag.dest = dest;
    for (const t of this.drag.waiting.splice(0)) this._place(t, dest);
    // Later files of this drag go straight there; forget the drag once nothing is in flight.
    setTimeout(() => {
      if (this.drag && this.drag.dest === dest && ![...this.active.values()].some((t) => t.release)) this.drag = null;
    }, 30000);
  }

  // The PC went home without dropping: throw the waiting files away.
  cancelDrag() {
    if (!this.drag || this.drag.dest) return;
    for (const t of this.drag.waiting.splice(0)) fs.rmSync(t.tmp, { force: true });
    this.drag = null;
    this._changed();
  }

  // A Send files batch not finished: its folders, for the rest.
  _keep(batch, b) {
    if (b.kind !== 'send') return;
    const saved = { from: b.from, dir: b.dir, tops: b.tops, placed: b.placed, failed: b.failed, at: Date.now() };
    this.kept.set(b.cont || batch, saved);
    for (const [k, v] of this.kept) if (this.kept.size > 20 || Date.now() - v.at > 7 * 86400000) this.kept.delete(k);
    return saved;
  }

  // file.cancel {pause}: the sender paused its batch (shared/outbox.js): this file stops, and the
  // batch ends here quietly, its folders kept for the rest.
  _paused(id) {
    const t = this.active.get(id);
    const b = t && t.batch && this.batches.get(t.batch);
    if (b && !b.finishing) this._completeBatch(t.batch, b, true);
    this._abort(id, 'paused', false);
  }

  _abort(id, error, tell) {
    const t = this.active.get(id);
    if (!t) return;
    this.active.delete(id);
    this._wake(t);
    // After the writes in flight: closing the fd under them could hand its number to another file.
    const placing = t.placing;
    t.q.then(() => {
      if (t.fd !== null) try { fs.closeSync(t.fd); } catch { /* already closed */ }
      t.fd = null;
      if (t.photo) photoSave.discard(t.tmp);
      else if (!placing) {
        try { fs.rmSync(t.tmp, { force: true }); }
        finally { if (t.stage) releaseStage(t.stage); }
      }
    });
    if (t.photo) return this._finishPhoto(t.photo, error);
    if (tell) this.server.sendToClient({ t: P.T.FILE_DONE, id, ok: false, error });
    if (t.batch) return this._batchStep(t.batch, false, t.rel, t.folder);
    if (t.drag) {
      this.dragIn.arrived(t, false);
      return this._changed();
    }
    this._remember({ name: t.name, size: t.size, path: null, ok: false, error });
  }

  // 'change', at most every 250 ms (the last one always goes).
  _changed() {
    if (this._changeTimer) return void (this._changeLater = true);
    this.emit('change');
    this._changeTimer = setTimeout(() => {
      this._changeTimer = null;
      if (this._changeLater) { this._changeLater = false; this._changed(); }
    }, 250);
    if (this._changeTimer.unref) this._changeTimer.unref();
  }

  _remember(r) {
    this.recent.unshift({ ...r, at: Date.now() });
    this.recent.length = Math.min(this.recent.length, MAX_RECENT);
    this._changed();
  }

  // Files › Recent › Clear: only the list; the files stay where they are.
  clearRecent() {
    this.recent.length = 0;
    this._changed();
  }

  reveal(index) {
    const r = this.recent[index];
    if (r && r.path && fs.existsSync(r.path)) shell.showItemInFolder(r.path);
  }

  // Files on their way: a batch (Send files, a paste) as one entry, {count, done, bytes, got, at}; the
  // others one by one (the first few: a drag of 10,000 files isn't 10,000 lines).
  get view() {
    const batches = new Map([...this.batches].map(([id, b]) => [id, { kind: b.kind, count: b.count, done: b.done, bytes: b.bytes, got: b.doneBytes, at: b.at }]));
    const receiving = [];
    let more = 0;
    for (const t of this.active.values()) {
      const b = t.batch && batches.get(t.batch);
      if (b) b.got += t.got;
      else if (receiving.length < 5) receiving.push({ name: t.name, size: t.size, got: t.got });
      else more++;
    }
    return {
      receiving,
      receivingMore: more,
      inBatches: [...batches.values()],
      recent: this.recent,
      defaultFolder: DOWNLOADS,
    };
  }
}

module.exports = { Drop };
