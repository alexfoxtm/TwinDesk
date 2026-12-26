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
const { plan } = require('../shared/fx2-engine.js');
const { propose } = require('../shared/file-resume.js');
const { checkStagedFile, writeStagedFile } = require('../shared/staged-file.js');
const { AskedSends, connectionOf, DEFAULT_MS } = require('../shared/asked-send.js');
const photoSave = require('./photo-save-as.js');
const photoMove = require('./photo-move-file.js');
const { SHA256: PHOTO_SHA256 } = require('../shared/photo-move.js');
const { statIdentity, placedIdentity, sameFile, placeFile, removePlaced, taken, sweepLater } = require('../shared/received.js');
const { DragIn } = require('./dragin');
const receiveHistory = require('../shared/receive-history.js');
const folderSync = require('./folder-sync.js');

const DESKTOP = path.join(os.homedir(), 'Desktop');
const DOWNLOADS = path.join(os.homedir(), 'Downloads');
const MAX_RECENT = 20;
const KEPT_MAX = 20; // unfinished Send files batches remembered for a continuation
const KEPT_MS = 7 * 86400000; // ... and for how long
const BATCH_IDLE_MS = 120000; // a legacy sender has no active file and still owes offers
const VERIFY_MS = 120000;
const reservedPaths = new Map(); // all Drop instances can receive into the same folder
const stagingDirs = new Map();
const STAGE_NAME = /^\.twindesk-incoming-[A-Za-z0-9]{6}$/; // as stageFile's mkdtemp makes it
const SYNC_PART_NAME = /^\.twindesk-sync-[0-9a-f]{16}\.part$/; // a folder sync's stage
const SYNC_PART_MS = 86400000;
// The walk for them, once a run for each folder (every device has its own Drop) and bounded, since the folder
// may be a whole home. Safe: a leftover past the bounds is only a hidden file that stays where it is.
const SYNC_SWEEP_DIRS = 5000;
const SYNC_SWEEP_DEPTH = 16;
const syncSwept = new Set(); // the real paths walked by this process

function claimPath(key) {
  reservedPaths.set(key, (reservedPaths.get(key) || 0) + 1);
}

function releasePath(key) {
  const count = reservedPaths.get(key);
  if (count > 1) reservedPaths.set(key, count - 1);
  else reservedPaths.delete(key);
}
const MAX_NUMBERED_NAMES = 10000;
const nextSuffix = new Map();
const MAX_SUFFIX_HINTS = 256;
const RANDOM_NAME_ATTEMPTS = 16;
const NAME_MAX_BYTES = 255;
// Each file has an ordered write queue. Ordinary writes are asynchronous, and fast files
// (shared/fastfile.js) pause the transfer while more than this waits for the disk.
const HIGH_WATER = 8 * 1024 * 1024;
const writes = () => ({ q: Promise.resolve(), pending: 0, err: null, wake: null });

// Drain one queued group, including a short write in the middle of a buffer.
function writeAll(fd, { buffers, bytes }, position) {
  return new Promise((resolve, reject) => {
    const go = () => {
      if (buffers.length === 1) fs.write(fd, buffers[0], 0, buffers[0].length, position, done);
      else fs.writev(fd, buffers, position, done);
    };
    const done = (err, n) => {
      if (err) return reject(err);
      if (n === bytes) return resolve();
      if (!n) return reject(new Error('File write made no progress'));
      bytes -= n;
      if (position !== null) position += n;
      while (n >= buffers[0].length) n -= buffers.shift().length;
      if (n) buffers[0] = buffers[0].subarray(n);
      go();
    };
    go();
  });
}

// The whole file's SHA-256, read from disk. A kept record read back after a restart has no running
// hash state, so its continued transfer hashes the finished file once instead.
function hashFile(file) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const rs = fs.createReadStream(file, { highWaterMark: 1024 * 1024 });
    rs.on('data', (b) => hash.update(b));
    rs.on('error', reject);
    rs.on('end', () => resolve(hash.digest('hex')));
  });
}
const INCOMING = path.join(os.tmpdir(), 'macshare-incoming');

function cleanName(name, forPhotoMove = false) {
  let n = path.basename(String(name || '')).replace(/[\u0000-\u001f/:\\]/g, '_').trim();
  if (!n || n === '.' || n === '..') n = 'file';
  if (n.length > 200) {
    // A non-BMP code point starting at the last allowed unit needs two.
    // Photo Move is disabled and keeps its original naming rules.
    const prefix = (s, limit) => {
      if (!forPhotoMove && s.codePointAt(limit - 1) > 0xffff) --limit;
      return s.slice(0, limit);
    };
    const ext = prefix(path.extname(n), 20);
    n = prefix(n, 200 - ext.length) + ext;
  }
  return n;
}

function directoryKey(dir) {
  const { dev, ino } = fs.statSync(dir, { bigint: true });
  return `${dev}:${ino}`;
}

// "name.ext", "name 2.ext", "name 3.ext"… then a bounded random suffix.
function uniquePath(dir, name, claim, stage = stagingDirs.get(directoryKey(dir)), owned) {
  const ext = path.extname(name);
  const base = name.slice(0, name.length - ext.length);
  const hint = path.join(dir, name);
  const start = nextSuffix.get(hint) || 2;
  // Always retry the original. Wrap around to holes before falling back to random names.
  for (let attempt = 1; attempt <= MAX_NUMBERED_NAMES + RANDOM_NAME_ATTEMPTS; attempt++) {
    let i = attempt;
    if (attempt > 1 && attempt <= MAX_NUMBERED_NAMES) {
      i = start + attempt - 2;
      if (i > MAX_NUMBERED_NAMES) i -= MAX_NUMBERED_NAMES - 1;
    }
    let candidate = i === 1 ? name : `${base} ${i}${ext}`;
    if (i > MAX_NUMBERED_NAMES) {
      const budget = NAME_MAX_BYTES - Buffer.byteLength(ext) - 1;
      if (budget < 1) break;
      const suffix = crypto.randomBytes(8).toString('hex').slice(0, budget);
      let stem = '';
      let left = budget - suffix.length;
      for (const char of base) {
        left -= Buffer.byteLength(char);
        if (left < 0) break;
        stem += char;
      }
      candidate = `${stem} ${suffix}${ext}`;
    }
    const p = path.join(dir, candidate);
    if (taken(p)) continue; // a link whose target is gone is taken too, never replaced or written through
    const key = photoSave.pathKey(p);
    if ((reservedPaths.has(key) && !owned?.has(key)) ||
        (stage && fs.existsSync(path.join(stage.dir, path.basename(p))))) continue;
    try {
      const result = claim(p);
      nextSuffix.delete(hint);
      if (i > 1 && i < MAX_NUMBERED_NAMES) {
        nextSuffix.set(hint, i + 1);
        if (nextSuffix.size > MAX_SUFFIX_HINTS) nextSuffix.delete(nextSuffix.keys().next().value);
      }
      return result;
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
    }
  }
  throw new Error('No unused name for the received file');
}

// Both receive paths claim their final spelling in one private staging directory on the
// destination filesystem. Save As takes the exact name the user chose.
function stageFile(dir, name, exact = false, owned) {
  const parent = fs.realpathSync.native(dir);
  if (exact) checkPhotoReservation(path.join(parent, name));
  const key = directoryKey(parent);
  let stage = stagingDirs.get(key);
  if (!stage) {
    stage = { key, dir: fs.mkdtempSync(path.join(parent, '.twindesk-incoming-')), count: 0 };
    stagingDirs.set(key, stage);
  }
  ++stage.count;
  try {
    const claim = (final) => {
      const tmp = path.join(stage.dir, path.basename(final));
      const fd = fs.openSync(tmp, 'wx', exact ? 0o600 : 0o644);
      return { final, tmp, stage, fd };
    };
    if (!exact) return uniquePath(dir, name, claim, stage, owned);
    return claim(path.join(dir, name));
  } catch (e) {
    releaseStage(stage);
    throw e;
  }
}

function checkPhotoReservation(final, own = null) {
  const key = photoSave.pathKey(final);
  if (key !== own && reservedPaths.has(key)) throw new Error('Another transfer is using the destination');
  checkReservedDirectory(path.dirname(final));
}

function checkReservedDirectory(dir, owned) {
  // Resolve the nearest existing ancestor, including when mkdir will create the leaf.
  while (true) {
    const key = photoSave.pathKey(dir);
    if (reservedPaths.has(key) && !owned?.has(key)) throw new Error('Another transfer is using the destination');
    if (dir === path.dirname(dir)) break;
    try {
      const real = fs.realpathSync.native(dir);
      if (real !== dir) { dir = real; continue; }
    } catch { /* walk up to the existing parent */ }
    dir = path.dirname(dir);
  }
}

// Web uploads, Finder pastes and explicit Web Save use the same destination claims as Drop.
function reserveFileWrite(dir, name, { upload = false, exact = false, tree = false } = {}) {
  checkReservedDirectory(dir);
  if (upload) fs.mkdirSync(dir, { recursive: true });
  const partFor = (dest) => dest + '.twindesk-part';
  const unavailable = (dest) => reservedPaths.has(photoSave.pathKey(dest)) ||
    (upload && (reservedPaths.has(photoSave.pathKey(partFor(dest))) || fs.existsSync(partFor(dest))));
  const dest = exact ? path.join(dir, name) : require('../shared/web/webhub.js').freeName(dir, name, unavailable);
  if (exact && unavailable(dest)) throw new Error('Another transfer is using the destination');
  if (exact && !tree) checkReservedDirectory(dest);
  const keys = upload ? [photoSave.pathKey(dest), photoSave.pathKey(partFor(dest))] : [photoSave.pathKey(dest)];
  let checkChild;
  if (tree) {
    // An existing directory may itself be an alias into another transfer's tree.
    let root = dest;
    try {
      root = fs.realpathSync.native(dest);
      const owned = new Set([keys[0], photoSave.pathKey(root)]);
      // A promise can merge into an existing tree containing links to other destinations.
      checkChild = file => checkReservedDirectory(file, owned);
    } catch (e) { if (e.code !== 'ENOENT') throw e; }
    checkReservedDirectory(root);
    const key = photoSave.pathKey(root);
    if (!keys.includes(key)) keys.push(key);
    for (const other of reservedPaths.keys()) {
      if (other.startsWith(key + path.sep)) throw new Error('Another transfer is using the destination');
    }
  }
  for (const key of keys) claimPath(key);
  return { dest, checkChild, release: () => { for (const key of keys) releasePath(key); } };
}

function releaseStage(stage) {
  if (--stage.count) return;
  stagingDirs.delete(stage.key);
  try { fs.rmdirSync(stage.dir); } catch { /* already removed or still in use */ }
}

// One regular file last written longer ago than `olderMs`: removed, → 1. Never a link or a folder.
function removeOld(file, olderMs, now) {
  try {
    const st = fs.lstatSync(file);
    if (!st.isFile() || now - st.mtimeMs < olderMs) return 0;
    fs.unlinkSync(file);
    return 1;
  } catch { return 0; } // gone, or not ours to remove
}

function sameDirectory(before, after) {
  return after.isDirectory() && before.dev === after.dev && before.ino === after.ino &&
    before.birthtimeNs === after.birthtimeNs && before.mtimeNs === after.mtimeNs &&
    before.ctimeNs === after.ctimeNs;
}

async function fileStillMatches(file, receipt) {
  const stat = await fs.promises.lstat(file).catch(() => null);
  return !!stat && sameFile(receipt, statIdentity(stat));
}

async function directoriesStillMatch(directories, live) {
  for (const [dir, stamp] of directories) {
    if (!live()) return false;
    const stat = await fs.promises.lstat(dir, { bigint: true }).catch(() => null);
    if (!stat || !sameDirectory(stamp, stat)) return false;
  }
  return live();
}

async function folderMembership(top, files, live) {
  try {
    if (!live()) return null;
    const identity = await fs.promises.lstat(top, { bigint: true });
    if (!identity.isDirectory() || !live()) return null;
    const root = await fs.promises.realpath(top);
    const entries = new Set();
    const folders = new Set();
    const directories = new Map([[top, identity]]);
    for (const file of files.keys()) {
      if (!live()) return null;
      const actual = await fs.promises.realpath(file);
      if (!actual.startsWith(root + path.sep) || entries.has(actual)) return null;
      entries.add(actual);
      for (let dir = path.dirname(actual); dir !== root && !folders.has(dir); dir = path.dirname(dir)) folders.add(dir);
    }

    const complete = async (dir) => {
      if (!live()) return false;
      for (const entry of await fs.promises.readdir(dir, { withFileTypes: true })) {
        if (!live()) return false;
        const file = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          if (!folders.delete(file)) return false;
          const stat = await fs.promises.lstat(file, { bigint: true });
          if (!stat.isDirectory()) return false;
          directories.set(file, stat);
          if (!await complete(file)) return false;
        } else if (!entry.isFile() || !entries.delete(file)) {
          return false;
        }
      }
      return true;
    };
    return await complete(root) && !entries.size && !folders.size ? directories : null;
  } catch { return null; } // an entry was moved or became unreadable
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
    this.active = new Map(); // id -> transfer (owner: the session that sends it, not its device id: the same device may be back on a new one)
    this.recent = []; // newest first: {name, size, path, at, ok, error}
    this.drag = null; // { dest: null|dir, waiting: [transfer] } while files are dragged in (drop:'release')
    this.batches = new Map(); // Batch -> { kind, dir, count, done, ok, tops: Map, placed: Map }
    // Keep folders and file receipts for an interrupted Send files batch (file.offer cont).
    this.kept = new Map();
    try { this._loadKept(); } catch (e) { console.error(`[drop] kept batches: ${e.message}`); }
    this.retired = new WeakMap(); // a live session cannot reopen its retired batch IDs
    // Galaxy folder sync: the source selection announced on this socket, the one
    // grant the Mac gave for it, and the offers still hashing an existing destination
    // before they are active. All of them die with the socket or the grant.
    this.fs = { conn: null, sel: null, want: false, on: false, grant: null, pending: new Map() };
    // Half-received files a crash or a kill left behind: a day after they were last written.
    try { sweepLater(INCOMING, this.cfg.folder || DOWNLOADS, async () => this._sweepStages() + await this._sweepSyncParts()); } catch (_) { /* tests: no settings yet */ }
    if (server.fx) server.fx.pressure((id) => this.pressure(id)); // fast files wait for our disk
    // Fast files v2 (shared/fx2.js): the files engine writes the file into its tmp; we finish it.
    if (server.fx && server.fx.receiver) {
      server.fx.receiver(receiverHook({
        find: (id) => {
          const t = this.active.get(id);
          if (!t || t.ending || t.discarded || t.photo || (t.attempt && !this._batchLive(t.attempt))) return null;
          if (t.folderSync && !this._folderSyncHolds(t)) {
            this._abort(t.id, 'The folder sync stopped', this._batchRoute()?.conn === this.fs.grant?.conn);
            return null;
          }
          return t;
        },
        path: (t) => t.fsStage || t.tmp,
        progress: (t) => {
          if (t.got - (t.shown || 0) < 4 * 1024 * 1024) return;
          t.shown = t.got;
          this._changed();
        },
        end: (t) => this._end({ id: t.id, sha256: '' }),
        fail: (t, why) => this._abort(t.id, why, true),
        restart: (t) => this._restart(t),
      }));
    }
    this.expected = new Map(); // batch (fclip id) -> dir chosen when this Mac pasted
    this.photoRequest = null;
    this.photoMove = null;
    // Photos › Save / Files › Save (#239): one Send from the session that was asked, with Accept files off.
    this.asked = new AskedSends();
    this.dragIn = new DragIn({ server, helper, getSettings, reserveFileWrite, remember: (r) => this._remember(r) });
    this.dragIn.replayOffer = (m, ctx) => this._offer(m, ctx);
    this.dragIn.onAbort = (drag) => {
      for (const t of [...this.active.values()]) if (t.drag === drag) this._abort(t.id, 'cancelled', false);
    };

    const on = (t, fn) => server.on(`t:${t}`, fn);
    on(P.T.FILE_OFFER, (m, ctx, ws) => this._offer(m, ctx, ws));
    on(P.T.FOLDER_SYNC, (m, ctx, ws) => this._folderSyncAnnounce(m, ctx, ws));
    on(P.T.FCLIP_GONE, (m, ctx, ws) => {
      const route = this._batchRoute();
      const source = connectionOf(ctx, ws ?? undefined);
      if (!source || !route || route.conn !== source.conn || route.deviceId !== source.deviceId) return;
      const active = this.batches.get(m.id);
      if (active && active.owner !== route.owner) return;
      let history = this.retired.get(route.owner);
      if (!history && active?.kind === 'paste') this.retired.set(route.owner, history = new Map());
      if (history && receiveHistory.withdrawPaste(history, m.id, active)) this.expected.delete(m.id);
    });
    on(P.T.MEDIA_SAVE_AS, (m, ctx, ws) => {
      const r = this.photoRequest;
      if (r && !r.move && !r.file && m.ok === false && m.batch === r.batch && this._photoSource(r, ctx, ws)) this._finishPhoto(r, 'The photo is unavailable');
    });
    on(P.T.MEDIA_MOVE, (m, ctx, ws) => {
      const r = this.photoRequest;
      if (r?.move && !r.file && m.a === 'get' && m.ok === false && m.op === r.move.id &&
          m.batch === r.batch && this._photoSource(r, ctx, ws)) this._finishPhoto(r, 'The photo is unavailable');
    });
    const receive = (m, ctx, ws, batch) => {
      const t = this.active.get(m.id);
      if (batch !== undefined && t && t.batch !== batch) return false;
      if (t?.photo) return this._photoSource(t.photo, ctx, ws);
      if (t?.folderSync) return this._folderSyncLive(t, ctx, ws);
      const b = batch === undefined ? t?.attempt : this.batches.get(batch);
      if (!b) return batch === undefined;
      if (batch !== undefined && (receiveHistory.refuses(this.retired.get(b.owner)?.get(batch), b, m.id) ||
          ((b.kind === 'paste' || b.kind === 'rezume') && !b.seen.has(m.id)))) return false;
      // Wire delivery carries ingress; internal fast-file deliveries carry the live peer.
      const source = connectionOf(ctx, ws ?? undefined);
      if (source?.conn !== b.conn || source.deviceId !== b.from) return false;
      if (!this._batchLive(b)) {
        this._interruptBatch(batch ?? t.batch, b);
        return false;
      }
      return true;
    };
    on(P.T.FILE_CHUNK, (m, ctx, ws) => { if (receive(m, ctx, ws)) this._chunk(m); });
    on(P.T.FILE_END, (m, ctx, ws) => { if (receive(m, ctx, ws)) this._end(m); });
    on(P.T.FILE_RESUME, (m, ctx, ws) => { if (receive(m, ctx, ws)) this._resume(m); });
    on(P.T.FILE_CANCEL, (m, ctx, ws) => {
      const batch = typeof m.batch === 'string' && m.batch ? m.batch : undefined;
      if (batch !== undefined) {
        if (!receive(m, ctx, ws, batch)) return;
        const b = this.batches.get(batch);
        if (!m.pause) return this._interruptBatch(batch, b, { cancelled: true });
        if (!b.paused) return this._completeBatch(batch, b, true);
        return;
      }
      if (!receive(m, ctx, ws)) return;
      this._folderSyncCancelPending(m.id, ctx, ws);
      const t = this.active.get(m.id);
      if (!m.pause || !t?.attempt) return this._abort(m.id, 'cancelled', false);
      if (!t.attempt.paused) return this._completeBatch(t.batch, t.attempt, true);
    });
    let previousRoute = this._batchRoute();
    const routeChanged = () => {
      this.checkPhotoSave();
      const route = this._batchRoute();
      this._folderSyncRoute(route);
      const changed = route?.owner !== previousRoute?.owner || route?.conn !== previousRoute?.conn;
      previousRoute = route;
      if (this.asked.open && this.asked.open.conn !== route?.conn) this.asked.clear();
      for (const [batch, expected] of this.expected) {
        const paste = expected.paste;
        if (!paste) {
          if (expected.owner !== route?.owner) this.expected.delete(batch);
          continue;
        }
        const rebound = this.rebindPasteRoute(paste.route, route);
        if (rebound) { paste.route = rebound; continue; }
        this.expected.delete(batch);
        this.emit('batchStopped', { batch, kind: 'paste', paste });
      }
      for (const [batch, b] of this.batches) {
        if (!this._batchLive(b, route)) this._interruptBatch(batch, b, { route });
      }
      if (changed) this.emit('pasteRouteChanged');
    };
    this.ended = 0; // sessions that ended (_offer)
    server.on('closed', (ctx) => {
      this.ended++;
      this.asked.release(ctx); // Stop / Forget / the session replaced: this Save is over
      routeChanged();
      if (!server.current) {
        for (const id of [...this.active.keys()]) this._abort(id, 'disconnected', false);
        this._changed();
      } else if (ctx) {
        // Taken over: the new session is current already, and no more of the old one's files comes. One whose
        // end is here needs nothing more and finishes; batches, photos and a folder sync went with their route.
        for (const t of [...this.active.values()]) if (t.owner === ctx && !t.ending) this._abort(t.id, 'disconnected', false);
      }
    });
    server.on('client', routeChanged);
    server.on('transport', routeChanged);
    if (server.route) server.route.onState(routeChanged);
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
    const route = this._batchRoute();
    for (const [batch, b] of this.batches) {
      if (b.askedGrant) this._interruptBatch(batch, b, { route });
    }
    return this.asked.grant(session, ms, ws);
  }

  clearAsked() {
    this.asked.clear();
    // PhoneHub can leave a phone without closing its scoped file socket.
    for (const [batch, b] of this.batches) {
      if (b.askedGrant) this._interruptBatch(batch, b);
    }
  }

  async savePhotoAs({ id, route, live, choose }) {
    if (this.photoRequest || this.photoMove || !live()) return false;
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

  photoMoveDestination() {
    return photoMove.destination(this.cfg.folder || DOWNLOADS);
  }

  reservePhotoMove(op) {
    if (this.photoMove || this.photoRequest) return false;
    this.photoMove = op;
    return true;
  }

  releasePhotoMove(op) {
    if (this.photoMove !== op) return;
    this.photoMove = null;
    if (this.photoRequest?.move === op) this._finishPhoto(this.photoRequest, 'cancelled');
  }

  fetchMoveItem(op, batch, send, photoId) {
    if (this.photoMove !== op || this.photoRequest || !op.live()) return null;
    return new Promise((resolve) => {
      const live = () => this.photoMove === op && op.live();
      const r = this.photoRequest = { move: op, live, route: op.route, target: op.target, batch, photoId, resolve };
      this._photoDeadline(r, 120_000); // includes the phone's first read before it can offer a size
      try {
        if (send() === false) this._finishPhoto(r, 'disconnected');
      } catch {
        this._finishPhoto(r, 'disconnected');
      }
    });
  }

  _photoDeadline(r, ms) {
    clearTimeout(r.timer);
    r.until = Date.now() + ms;
    r.timer = setTimeout(() => this._finishPhoto(r, 'timed out'), ms);
    r.timer.unref();
  }

  async recheckPhotoMove(op) {
    const live = () => this.photoMove === op && op.live();
    photoMove.checkDirectory(op.target);
    for (const { path, receipt, size, sha256 } of op.copies.values()) {
      await photoMove.readBack(path, receipt, size, sha256, live);
    }
    photoMove.checkDirectory(op.target);
    for (const { path, receipt } of op.copies.values()) {
      if (!sameFile(receipt, placedIdentity(path))) throw new Error('The copy changed');
    }
  }

  rememberPhotoMove(op) {
    const first = op.copies.values().next().value;
    if (!first || op.remembered === op.copies.size) return;
    const previous = this.recent.indexOf(op.recent);
    if (previous >= 0) this.recent.splice(previous, 1);
    const count = op.copies.size;
    this._remember({ name: count === 1 ? path.basename(first.path) : `${count} photos`,
      size: 0, path: first.path, ok: true }, () => fileStillMatches(first.path, first.receipt), false);
    op.recent = this.recent[0];
    if (!op.remembered && this.cfg.reveal && sameFile(first.receipt, placedIdentity(first.path))) shell.showItemInFolder(first.path);
    op.remembered = count;
    this._changed();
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
      || !!r.move !== (m.drop === 'photo-move') || !Number.isSafeInteger(size) || size <= 0 || size > P.FILE_MAX_BYTES
      || (r.move && (typeof m.id !== 'string' || this.active.has(m.id) || m.op !== r.move.id || m.photoId !== r.photoId ||
          typeof m.sha256 !== 'string' || !PHOTO_SHA256.test(m.sha256)))) {
      this.server.sendNow({ t: P.T.FILE_REFUSE, id: m.id, why: 'not_allowed' });
      if (r.move && !r.file && m.batch === r.batch) this._finishPhoto(r, 'invalid offer');
      return;
    }
    const name = r.move ? cleanName(m.name, true) : path.basename(r.target.final);
    try {
      if (r.move) {
        photoMove.checkDirectory(r.target);
        this._photoDeadline(r, Math.min(2_147_483_647, 120_000 + 2_000 * Math.ceil(size / 1_000_000)));
      } else photoSave.checkDirectory(r.target);
      const staged = stageFile(r.target.dir, name, !r.move);
      staged.reservation = photoSave.pathKey(staged.final);
      claimPath(staged.reservation);
      this.active.set(m.id, { id: m.id, name, size, ...staged, photo: r, sha256: m.sha256, got: 0, seq: 0, hash: crypto.createHash('sha256'), at: Date.now(), ...writes() });
    } catch (e) {
      r.file = m.id;
      return this._finishPhoto(r, e.message);
    }
    r.file = m.id;
    this.server.sendNow({ t: P.T.FILE_ACCEPT, id: m.id });
    this._changed();
  }

  _finishPhoto(r, error, copy = null) {
    if (this.photoRequest !== r) return;
    if (error && this.active.get(r.file)?.photo === r) return this._abort(r.file, error, false);
    const live = r.live();
    this.photoRequest = null;
    clearTimeout(r.timer);
    if (r.move) {
      // A local copy earns Trash eligibility only after the matching socket accepted its batch reply.
      let accepted = false;
      try {
        if (r.move.live() && (!r.file || this.server.sendNow({ t: P.T.FILE_DONE, id: r.file, ok: !!copy }) !== false)) {
          accepted = this.server.sendNow({ t: P.T.FILES_DONE, batch: r.batch, ok: !!copy, files: copy ? 1 : 0 }) !== false;
        }
      } catch { /* the route closed before the batch receipt could be sent */ }
      r.resolve(accepted ? copy : null);
      this._changed();
      return;
    }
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

  // ---- Galaxy folder sync (one folder copied one way into a Mac folder) ----

  _folderSyncSettings() {
    const s = this.getSettings().folderSync;
    return s && typeof s === 'object' ? s : {};
  }

  _folderSyncRoot() {
    const folder = this._folderSyncSettings().folder;
    if (typeof folder !== 'string' || !folder) return null;
    try {
      const real = fs.realpathSync.native(folder);
      return fs.statSync(real).isDirectory() ? real : null;
    } catch { return null; }
  }

  // The Mac approved this pairing and the one source selection it saw announced. A new
  // selection on the Galaxy (a different folder) needs the Mac's approval again.
  _folderSyncPeer(ctx, sel = this.fs.sel) {
    const peers = this._folderSyncSettings().peers;
    const p = peers && ctx?.deviceId ? peers[ctx.deviceId] : null;
    return !!(p && p.on === true && p.pair === ctx.folderSyncPair && typeof p.sel === 'string' && !!sel && p.sel === sel);
  }

  _folderSyncWhy(ctx, sel = this.fs.sel) {
    if (!ctx || ctx.folderSync !== true) return 'unsupported';
    if (!this._folderSyncRoot()) return 'folder';
    if (!this._folderSyncPeer(ctx, sel)) return 'not_approved';
    return '';
  }

  // One grant for one socket, one source selection and one destination.
  _folderSyncCurrent(g, ctx, ws) {
    return !!g && this.fs.grant === g && this.fs.on === true && this.fs.sel === g.sel &&
      this._folderSyncRoot() === g.dest && this._folderSyncApproved(ctx) &&
      this._batchRoute()?.conn === ws && g.conn === ws;
  }

  _folderSyncApproved(ctx) {
    return this._folderSyncWhy(ctx) === '';
  }

  _folderSyncRevoke(tell = false) {
    this.fs.grant = null;
    this.fs.pending.clear();
    for (const t of [...this.active.values()]) if (t.folderSync) this._abort(t.id, 'cancelled', tell);
  }

  // A new socket (or none) ends the old selection and grant.
  _folderSyncRoute(route) {
    const conn = route?.conn || null;
    if (this.fs.conn === conn) return;
    this._folderSyncRevoke(false);
    this.fs = { conn, sel: null, want: false, on: false, grant: null, pending: new Map() };
  }

  // An ID-only cancel for an offer still hashing the existing destination: it is not
  // active yet, so retire it or it would create a stage afterwards and hold the socket.
  // Only the session and grant it was made for may retire it.
  _folderSyncCancelPending(id, ctx, ws) {
    const p = this.fs.pending.get(id);
    if (!p) return false;
    const source = connectionOf(ctx, ws ?? undefined);
    if (!source || source.conn !== p.conn || source.deviceId !== p.deviceId ||
        this.fs.grant?.token !== p.grant) return false;
    this.fs.pending.delete(id);
    p.stopped = true;
    return true;
  }

  // The grant this transfer was accepted under still holds: same grant, selection and
  // destination, the Mac's approval, and the same socket as the current route.
  _folderSyncHolds(t) {
    const g = this.fs.grant;
    const ctx = this.server.current;
    return !!g && t.fsGrant === g.token && t.fsSel === g.sel && t.fsDest === g.dest &&
      this.fs.on === true && this.fs.sel === g.sel && this._folderSyncRoot() === g.dest &&
      ctx?.deviceId === g.deviceId && this._folderSyncApproved(ctx) && this._batchRoute()?.conn === g.conn;
  }

  // A chunk or file.end for a sync file. The socket delivers with its ws; the fx PUT body
  // (shared/fastfile.js through mac/peer.js) delivers with ws null for the current peer, like
  // batches: resolve the connection and require the grant's socket either way.
  _folderSyncLive(t, ctx, ws) {
    const g = this.fs.grant;
    const source = connectionOf(ctx, ws ?? undefined);
    if (!g || !source || source.conn !== g.conn || source.deviceId !== g.deviceId) return false;
    if (this._folderSyncHolds(t) && this._folderSyncApproved(ctx)) return true;
    this._abort(t.id, 'The folder sync stopped', this._batchRoute()?.conn === g.conn);
    return false;
  }

  // The Galaxy says which readable tree it holds and whether copying is on. The Mac
  // answers with a fresh grant only for the exact pairing and socket it approved.
  _folderSyncAnnounce(m, ctx, ws) {
    const reply = (body) => this.server.sendToClient({ t: P.T.FOLDER_SYNC, ...body });
    const sel = folderSync.validSel(m.sel) ? m.sel : '';
    const route = this._batchRoute();
    const live = !!route && route.conn === ws && route.deviceId === ctx?.deviceId;
    // A replaced socket's announce must not end the current socket's grant or file, and
    // its answer would go to the current socket: ignore it.
    if (!live) return;
    this._folderSyncRevoke(false);
    this.fs.sel = sel || null;
    this.fs.want = m.on === true;
    this.fs.on = false;
    this._changed();
    if (!sel) return reply({ on: false, why: 'route' });
    const why = this._folderSyncWhy(ctx, sel);
    if (why) return reply({ sel, on: false, why });
    if (m.on !== true) return reply({ sel, on: false, why: 'off' });
    this._folderSyncGrant(ctx, ws, sel, reply);
  }

  _folderSyncGrant(ctx, ws, sel, reply) {
    const grant = { token: crypto.randomBytes(18).toString('hex'), sel, conn: ws, deviceId: ctx.deviceId, dest: this._folderSyncRoot(), at: Date.now() };
    this.fs.on = true;
    this.fs.grant = grant;
    reply({ sel, on: true, grant: grant.token });
  }

  // Identify the pairing in the control window without passing its stored consent key.
  folderSyncApproval() {
    const ctx = this.server.current;
    const route = this._batchRoute();
    if (!route || route.conn !== this.fs.conn || route.deviceId !== ctx?.deviceId ||
        ctx.folderSync !== true || typeof ctx.folderSyncPair !== 'string' || !ctx.folderSyncPair) return null;
    return { pair: P.sha256Hex(JSON.stringify([ctx.deviceId, ctx.folderSyncPair])), sel: this.fs.sel };
  }

  async _offerFolderSync(m, ctx, ws, refuse) {
    if (typeof m.id !== 'string' || this.active.has(m.id) || this.fs.pending.has(m.id)) return;
    const why = this._folderSyncWhy(ctx);
    if (why) return refuse(why);
    const g = this.fs.grant;
    if (!this._folderSyncCurrent(g, ctx, ws) || m.grant !== g.token) return refuse('not_allowed');
    const size = Number(m.size);
    if (!Number.isSafeInteger(size) || size < 0 || size > P.FILE_MAX_BYTES) return refuse('too_big');
    if (!folderSync.validSha(m.sha256)) return refuse('bad_message');
    let target;
    try { target = folderSync.resolve(g.dest, m.rel); }
    catch (e) {
      console.error(`[drop] folder sync ${m.rel}: ${e.message}`);
      return refuse('bad_name');
    }
    let directory;
    try {
      directory = fs.lstatSync(target.parent, { bigint: true });
      // Save As's publish compares the approved entry with bigint fields.
      if (target.previous) target.previous = fs.lstatSync(target.final, { bigint: true });
    } catch { return refuse('not_allowed'); }
    if (!this._folderSyncCurrent(g, ctx, ws) || this._folderSyncRoot() !== g.dest) return refuse('not_allowed');
    if (target.previous) {
      // Not active yet: while the existing destination is hashed, an ID-only cancel or a
      // grant reset retires this offer instead of letting a stage appear after it.
      const pending = { id: m.id, grant: g.token, conn: ws, deviceId: ctx.deviceId, stopped: false };
      this.fs.pending.set(m.id, pending);
      let digest;
      try {
        digest = await folderSync.digestOf(target.final);
      } finally {
        if (this.fs.pending.get(m.id) === pending) this.fs.pending.delete(m.id);
      }
      if (!this._folderSyncCurrent(g, ctx, ws)) return refuse('not_allowed');
      if (pending.stopped) return; // the phone cancelled it while it hashed
      // The same bytes are already there (a lost acknowledgment): no upload.
      if (digest && digest.toLowerCase() === String(m.sha256).toLowerCase()) {
        return this.server.sendToClient({ t: P.T.FILE_DONE, id: m.id, ok: true, same: true });
      }
    }
    let fd;
    let tmp;
    try {
      tmp = path.join(target.parent, `.twindesk-sync-${crypto.randomBytes(8).toString('hex')}.part`);
      fd = fs.openSync(tmp, 'wx', 0o644);
    } catch (e) {
      console.error(`[drop] folder sync ${m.rel}: ${e.message}`);
      return refuse('not_allowed');
    }
    let stage;
    try {
      const { dev, ino } = fs.fstatSync(fd, { bigint: true });
      stage = { path: tmp, root: g.dest, dev: String(dev), ino: String(ino) };
      checkStagedFile(stage);
    } catch {
      try { fs.closeSync(fd); } catch { /* already closed */ }
      return refuse('not_allowed');
    }
    // A second offer with this id arrived while the existing file was hashed.
    if (this.active.has(m.id) || !this._folderSyncCurrent(g, ctx, ws)) {
      try { fs.closeSync(fd); } catch { /* already closed */ }
      try { checkStagedFile(stage); photoSave.discard(tmp); } catch { /* the stage moved */ }
      return this.active.has(m.id) ? undefined : refuse('not_allowed');
    }
    const reservation = photoSave.pathKey(target.final);
    claimPath(reservation);
    this.active.set(m.id, {
      id: m.id, name: path.basename(target.final), size, tmp, final: target.final, dir: target.parent,
      fd, reservation, folderSync: true, fsGrant: g.token, fsSel: g.sel, fsDest: g.dest,
      fsPrevious: target.previous, fsDirectory: directory, fsStage: stage, sha256: String(m.sha256).toLowerCase(),
      got: 0, seq: 0, hash: crypto.createHash('sha256'), at: Date.now(), fx: this._receiveEngine(), ...writes(),
    });
    this.server.sendToClient({ t: P.T.FILE_ACCEPT, id: m.id });
    this._changed();
  }

  // file.end of a sync file. The offered SHA-256 is compared with the bytes in the staged
  // file, not the running hash: over fx2 the files engine writes the staged file itself and
  // t.hash never sees a byte (t.verified only says its ranges matched the phone's file.end).
  // Then the grant, the destination and every parent folder are checked again, and the file
  // is published with Save As's no-clobber link or guarded atomic replacement.
  async _finishFolderSync(t, digest) {
    const staged = () => {
      const now = checkStagedFile(t.fsStage);
      if (now.size !== BigInt(t.size)) throw new Error('size mismatch');
      return now;
    };
    const same = (a, b) => a.mtimeNs === b.mtimeNs && a.ctimeNs === b.ctimeNs;
    let onDisk = null;
    let hashed = null;
    let error = '';
    try {
      const before = staged();
      onDisk = await folderSync.digestOf(t.tmp);
      if (onDisk === null) throw new Error('The staged file changed');
      hashed = staged();
      if (!same(before, hashed)) throw new Error('The staged file changed');
    } catch (e) { error = e.message; }
    if (this.active.get(t.id) !== t || t.discarded) return; // revoked or aborted while hashing
    try {
      if (error) throw new Error(error);
      if (onDisk !== t.sha256 || (!t.verified && String(digest).toLowerCase() !== t.sha256)) throw new Error('checksum mismatch');
      if (!this._folderSyncHolds(t)) throw new Error('The folder sync stopped');
      folderSync.checkInside(t.fsDest, t.dir);
      const target = { dir: t.dir, final: t.final, previous: t.fsPrevious, directory: t.fsDirectory };
      if (!same(hashed, staged())) throw new Error('The staged file changed');
      photoSave.publish(target, t.tmp);
      photoSave.discard(t.tmp);
    } catch (e) {
      return this._abort(t.id, e.message, true);
    }
    this.active.delete(t.id);
    try { fs.closeSync(t.fd); } catch { /* the file was published */ }
    t.fd = null;
    if (t.reservation) { releasePath(t.reservation); t.reservation = null; }
    this.server.sendToClient({ t: P.T.FILE_DONE, id: t.id, ok: true });
    this._changed();
  }

  // Settings changed (on/off, destination): the old grant is gone at once.
  // When the current socket asked for its announced selection and the Mac now approves
  // exactly that selection, it gets a fresh grant at once (a pass starts on approval).
  folderSyncChanged() {
    const route = this._batchRoute();
    const here = !!route && route.conn === this.fs.conn;
    const was = !!this.fs.grant && here;
    this._folderSyncRevoke(was);
    this.fs.on = false;
    if (!here) { this.fs.sel = null; this.fs.want = false; }
    const ctx = this.server.current;
    const sel = this.fs.sel;
    const reply = (body) => this.server.sendToClient({ t: P.T.FOLDER_SYNC, ...body });
    if (here && sel && this.fs.want && ctx?.deviceId === route.deviceId && this._folderSyncWhy(ctx, sel) === '') {
      this._folderSyncGrant(ctx, route.conn, sel, reply);
    } else if (was) {
      reply({ ...(sel ? { sel } : {}), on: false, why: 'off' });
    }
    this._changed();
  }

  folderSyncView() {
    const ctx = this.server.current;
    const s = this._folderSyncSettings();
    const stored = ctx?.deviceId && s.peers ? s.peers[ctx.deviceId] : null;
    const p = stored && stored.pair === ctx?.folderSyncPair ? stored : null;
    const approval = this.folderSyncApproval();
    const selected = approval?.sel ?? null;
    return {
      // Approved for an earlier selection: off here until the Mac approves the new one.
      on: p?.on === true && (!selected || p.sel === selected), changed: p?.on === true && !!selected && p.sel !== selected,
      folder: typeof s.folder === 'string' ? s.folder : '',
      peer: ctx?.folderSync === true, approved: this._folderSyncApproved(ctx),
      name: ctx?.name || '', pair: approval?.pair ?? null, selected, receiving: !!this.fs.grant && this.fs.on === true,
    };
  }

  async _offer(m, ctx, ws) {
    const refuse = (why) => this.server.sendToClient({ t: P.T.FILE_REFUSE, id: m.id, why });
    if (typeof m.id !== 'string' || this.active.has(m.id)) return;
    if (Object.hasOwn(m, 'to')) return refuse('not_allowed'); // explicit destinations must go through the Mesh relay
    if (m.drop === 'photo-save-as' || m.drop === 'photo-move') return this._offerPhoto(m, ctx, ws);
    if (m.drop === 'folder-sync') return this._offerFolderSync(m, ctx, ws, refuse);
    if ((m.name != null && typeof m.name !== 'string') || (m.rel != null && typeof m.rel !== 'string')) return refuse('bad_message');
    if (m.drop === 'send' || m.drop === 'paste' || m.drop === 'rezume') return this._offerBatch(m, refuse, ctx, ws); // rezume: a document taken here (shared/rezume.js)
    if (!this._accepts()) return refuse('not_allowed');
    const size = Number(m.size);
    if (!Number.isFinite(size) || size < 0 || size > P.FILE_MAX_BYTES) return refuse('too_big');
    const name = cleanName(m.name);
    if (m.drop === 'drag') return this._offerDrag(m, size, name, ctx);
    const release = m.drop === 'release';
    if (release && !this.drag) this.drag = { dest: null, waiting: [] }; // offer before kvm.take: fine
    const { ended } = this;
    const dir = release ? INCOMING : await this._destination(m);
    // Its session ended, or was taken over, while Finder answered: its 'closed' may be past, so nothing would
    // end this file. In Multi-device ctx is a view made for each message, so it can't be compared; there every
    // 'closed' is this one device's. In Direct one may be the session that this one took over.
    if (ctx && (this.server.route ? this.ended !== ended : ctx !== this.server.current)) return;
    const tmp = path.join(dir, `.${name}.${P.randomHex(4)}.macshare-part`); // not m.id: the PC's string
    let fd;
    try {
      checkReservedDirectory(dir);
      fs.mkdirSync(dir, { recursive: true });
      fd = fs.openSync(tmp, 'wx', 0o644);
    } catch (e) {
      console.error(`[drop] ${tmp}: ${e.message}`);
      return refuse('not_allowed');
    }
    const reservation = photoSave.pathKey(tmp);
    claimPath(reservation);
    this.active.set(m.id, { id: m.id, name, size, dir, tmp, fd, release, reservation, owner: ctx, got: 0, seq: 0, hash: crypto.createHash('sha256'), at: Date.now(), fx: this._receiveEngine(), ...writes() });
    this.server.sendToClient({ t: P.T.FILE_ACCEPT, id: m.id });
    this._changed();
  }

  // This Mac pressed paste: files of that batch go to `dir`. app: they're for an app in front
  // (fclip.js puts them on the clipboard), so Finder doesn't show them.
  expectBatch(batch, dir, app = false, paste = null) {
    if (this.batches.has(batch) || (paste && !this.pasteRouteIsCurrent(paste.route))) return false;
    const expected = { dir, app, paste, owner: this._batchRoute()?.owner };
    this.expected.set(batch, expected);
    setTimeout(() => {
      if (this.expected.get(batch) !== expected) return;
      this.expected.delete(batch);
      if (paste) this.emit('batchStopped', { batch, kind: 'paste', paste });
    }, 10 * 60 * 1000).unref();
    return true;
  }

  forgetPaste(paste) {
    if (this.expected.get(paste.id)?.paste === paste) this.expected.delete(paste.id);
  }

  pasteRoute() { return this._batchRoute(); }

  rebindPasteRoute(route, current = this.pasteRoute()) {
    return current && current.owner === route.owner && current.deviceId === route.deviceId ? current : null;
  }

  pasteRouteIsCurrent(route) {
    return this.rebindPasteRoute(route)?.conn === route.conn;
  }

  _batchRoute() {
    const ctx = this.server.current;
    if (!ctx?.authed || ctx.released || !ctx.deviceId) return null;
    const conn = this.server.outbound ? this.server.outbound(ctx) : connectionOf(ctx)?.conn;
    if (!conn || conn.readyState !== 1 || conn.detached || conn.released) return null;
    const session = this.server.route?.session;
    // A host resume keeps its authenticated context. A different host or guest connection
    // is a different sender, even when its device ID is the same.
    const owner = session ? (session.linkUp ? conn : session.ctx) : ctx;
    return owner ? { owner, conn, deviceId: ctx.deviceId } : null;
  }

  _canReply(b, route) {
    return !!route && route.owner === b.owner && route.deviceId === b.from && (!b.askedGrant || route.conn === b.conn);
  }

  _batchLive(b, route = this._batchRoute()) {
    return this._canReply(b, route) && route.conn === b.conn &&
      (!b.askedGrant || (this.asked.open === b.askedGrant && this.asked.now() < b.askedGrant.until));
  }

  _sendBatchDone(message) {
    if (this.server.sendNow) return this.server.sendNow(message);
    return this.server.sendToClient(message);
  }

  // Photo backup asked the phone for one file (shared/photo-backup.js): it goes straight into `dir`,
  // without Finder, Recent or a notification, and 'backup' {batch, ok, placed} tells it.
  expectBackup(batch, dir) {
    this.expected.set(batch, { dir, app: false, backup: true });
    setTimeout(() => { const e = this.expected.get(batch); if (e && e.backup) this.expected.delete(batch); }, 10 * 60 * 1000).unref();
  }

  // Files of the person's own moving now (Photo backup waits for them).
  busy() {
    return [...this.batches.values()].some((b) => b.kind !== 'backup') || [...this.active.values()].some((t) => !t.batch);
  }

  // One file of a Send files / paste batch.
  _offerBatch(m, refuse, ctx, ws) {
    const size = Number(m.size);
    const count = Number(m.count);
    if (typeof m.batch !== 'string' || !m.batch || !Number.isInteger(count) || count < 1) return refuse('bad_message');
    if (!Number.isFinite(size) || size < 0 || size > P.FILE_MAX_BYTES) return refuse('too_big');
    const route = this._batchRoute();
    const source = connectionOf(ctx, ws ?? undefined);
    const retired = route && this.retired.get(route.owner)?.get(m.batch);
    if (!route || source?.deviceId !== route.deviceId || source.conn !== route.conn) {
      return refuse('not_allowed');
    }
    let b = this.batches.get(m.batch);
    if (receiveHistory.refuses(retired, b, m.id)) return refuse('not_allowed');
    if (b && !this._batchLive(b, route)) {
      this._interruptBatch(m.batch, b, { route });
      return refuse('not_allowed');
    }
    if (!b) {
      const expected = (m.drop === 'paste' || m.drop === 'rezume') && this.expected.get(m.batch);
      const pasted = expected?.owner === route.owner && (!expected.paste || (m.drop === 'paste' && expected.paste.live())) ? expected : null;
      if ((retired && retired.kind !== m.drop) || ((m.drop === 'paste' || m.drop === 'rezume') && !pasted)) {
        return refuse('not_allowed');
      }
      const asked = m.drop === 'send' && this.asked.allow(ctx, m, ws ?? undefined);
      if (m.drop === 'send' && !this._accepts() && !asked) return refuse('not_allowed');
      const saved = m.drop === 'send' && typeof m.cont === 'string' ? this.kept.get(m.cont) : null;
      const was = saved && saved.from === source.deviceId ? saved : null;
      // A phone's batch for another device of the mesh (shared/files-relay.js): into a folder of its own, passed on.
      const relay = m.drop === 'send' && !was && typeof m.to === 'string' && m.to && this.relayDir ? this.relayDir(m.to.slice(0, 64), m.batch) : '';
      b = { from: source.deviceId, conn: source.conn, owner: route.owner, kind: m.drop, to: relay ? m.to.slice(0, 64) : '', dir: relay || (was ? was.dir : (pasted && pasted.dir) || this.cfg.folder || DOWNLOADS), app: !!(pasted && pasted.app), count, offered: 0, done: 0, ok: 0, tops: new Map(was?.tops), placed: new Map(was?.placed), failed: new Map(was?.failed), current: new Set(), transfers: new Set(),
        bytes: Number(m.bytes) > 0 ? Number(m.bytes) : 0, doneBytes: 0, at: Date.now(), cont: was ? m.cont : '', previous: was, reserved: new Set(), seen: new Set(),
        flatNames: new Set(), askedGrant: asked ? this.asked.open : null, paste: pasted?.paste }; // bytes: the batch's total, when the sender says
      this.batches.set(m.batch, b);
      if (was) this._claimContinuation(b, was.pausedPaths);
      if (pasted) {
        this.expected.delete(m.batch);
        if (b.paste) b.paste.admitted = true;
      }
      if (asked) this.asked.take(m.batch);
    }
    if (b.finishing || b.seen.has(m.id) || m.drop !== b.kind || b.offered >= b.count) return refuse('not_allowed');
    clearTimeout(b.idle);
    b.seen.add(m.id);
    b.offered++;
    const rel = String(m.rel || m.name);
    const segs = rel.split('/').filter(Boolean).map((part) => cleanName(part));
    if (!segs.length) segs.push(cleanName(m.name));
    // Android numbers flat duplicates after shortening. If the cut splits that suffix,
    // let uniquePath number the earlier safe base again, keeping rel for resume and receipts.
    if (rel.length > 200 && !rel.includes('/')) {
      const ext = path.extname(rel);
      const stem = rel.slice(0, rel.length - ext.length);
      const suffix = / ([1-9]\d*)$/.exec(stem);
      const copy = suffix && Number(suffix[1]);
      if (ext.length <= 20 && copy >= 2 && copy <= b.offered) {
        const base = stem.slice(0, suffix.index) + ext;
        if (b.flatNames.has(base)) segs[0] = base;
      }
    }
    const folder = segs.length > 1 ? segs[0] : '';
    let top, topKey, key, staged;
    let rec, resume;
    try {
      checkReservedDirectory(b.dir, b.reserved);
      if (!b.dirReady) {
        fs.mkdirSync(b.dir, { recursive: true });
        b.dirReady = true;
      }
      if (folder) {
        const previous = b.tops.get(folder);
        if (previous) {
          const old = path.join(b.dir, previous);
          const key = photoSave.pathKey(old);
          if (b.reserved.has(key) || this._canReserveFolder(key, b)) top = old;
        }
        top ||= uniquePath(b.dir, folder, (p) => { fs.mkdirSync(p); return p; });
        b.tops.set(folder, path.basename(top));
        topKey = photoSave.pathKey(top);
        this._reservePath(b, topKey);
      }
      const parent = top ? path.join(top, ...segs.slice(1, -1)) : b.dir;
      if (top) {
        checkReservedDirectory(parent, b.reserved);
        fs.mkdirSync(parent, { recursive: true });
      }
      const name = segs.at(-1);
      // The rest of an interrupted batch: what this rel already has, if it is the same file.
      rec = b.previous?.files?.get(rel) || null;
      resume = rec ? propose(rec, { from: source.deviceId, rel, size }) : null;
      if (resume) {
        try {
          const fd = fs.openSync(rec.tmp, 'r+');
          fs.ftruncateSync(fd, rec.off); // a half range after the boundary goes
          staged = { final: rec.final, tmp: rec.tmp, stage: rec.stage, fd };
        } catch (e) { resume = null; }
      }
      if (resume) {
        b.previous.files.delete(rel);
        key = rec.key;
        // Its claim is this transfer's now. Read back after a restart, nothing holds it here yet.
        if (rec.reservation) b.reserved.add(key);
        else this._reservePath(b, key);
      } else {
        if (rec) { b.previous.files.delete(rel); this._dropRecord(rec); rec = null; }
        staged = stageFile(parent, name, false, b.reserved);
        key = photoSave.pathKey(staged.final);
        this._reservePath(b, key);
      }
    } catch (e) {
      console.error(`[drop] ${top || b.dir}: ${e.message}`);
      this._batchStep(m.batch, b, false, rel, folder);
      return refuse('not_allowed');
    }
    const t = { id: m.id, name: segs.at(-1), size, ...staged, key, topKey: topKey || key, top: top || staged.final, rel, folder, batch: m.batch, attempt: b, got: 0, seq: 0, hash: (resume && rec.hash) || crypto.createHash('sha256'), at: Date.now(), fx: this._receiveEngine(), ...writes() };
    if (resume) {
      t.resume = { off: rec.off, hashes: resume };
      t.proposed = resume;
      t.expectedOff = rec.off;
      t.pos = rec.off;
      t.reservation = rec.reservation;
      t.rehash = !rec.hash; // read back after a restart: no running whole-file hash to continue
      rec.used = true;
    }
    this.active.set(m.id, t);
    // Only unchanged flat names below the limit can leave room for part of a suffix.
    if (rel.length < 200 && rel === segs[0]) b.flatNames.add(rel);
    b.transfers.add(t);
    this.server.sendToClient({ t: P.T.FILE_ACCEPT, id: m.id, ...(resume ? { resume } : {}) });
    this._changed();
  }

  _claimContinuation(b, pausedPaths) {
    for (const [file, entry] of b.placed) {
      const claimed = reservedPaths.has(entry.key) && !pausedPaths?.has(entry.key);
      if (claimed || this._reservedAncestor(entry.key, b)) b.placed.delete(file);
      else this._reservePath(b, entry.key);
    }
    // Index foreign claims once. Each saved root can then be checked without a global scan.
    const blocked = new Set();
    for (let key of reservedPaths.keys()) {
      if (b.reserved.has(key)) continue;
      while (!blocked.has(key)) {
        blocked.add(key);
        const parent = path.dirname(key);
        if (parent === key) break;
        key = parent;
      }
    }
    for (const { folder, topKey } of b.placed.values()) {
      if (folder && !blocked.has(topKey) && !this._reservedAncestor(topKey, b)) this._reservePath(b, topKey);
    }
  }

  _reservedAncestor(key, b) {
    let parent = path.dirname(key);
    while (parent !== key) {
      if (reservedPaths.has(parent) && !b.reserved.has(parent)) return true;
      key = parent;
      parent = path.dirname(key);
    }
    return false;
  }

  _canReserveFolder(key, b) {
    if (this._reservedAncestor(key, b)) return false;
    for (const other of reservedPaths.keys()) {
      if ((other === key || other.startsWith(key + path.sep)) && !b.reserved.has(other)) return false;
    }
    return true;
  }

  _reservePath(b, key) {
    if (b.reserved.has(key)) return;
    claimPath(key);
    b.reserved.add(key);
  }

  _releaseBatchPaths(b, keep = null) {
    // Stage cleanup or an in-flight exclusive placement still owns its leaf.
    for (const t of b.transfers) {
      if (!t.settled && t.stage && b.reserved.delete(t.key)) t.reservation = t.key;
    }
    for (const key of b.reserved) {
      if (keep?.has(key)) continue;
      releasePath(key);
      b.reserved.delete(key);
    }
  }

  _retireBatch(batch, b) {
    this.batches.delete(batch);
    clearTimeout(b.idle);
    b.stopVerification?.();
    for (const t of b.transfers) {
      this.active.delete(t.id);
      if (!t.settled) this._discard(t);
    }
  }

  _interruptBatch(batch, b, { route = this._batchRoute(), cancelled = false } = {}) {
    if (this.batches.get(batch) !== b) return;
    const records = cancelled ? null : this._collectPartials(b);
    this._retireBatch(batch, b);
    this._releaseBatchPaths(b);
    let retired = this.retired.get(b.owner);
    if (!retired) this.retired.set(b.owner, retired = new Map());
    receiveHistory.retire(retired, batch, b.kind, b.seen);
    if (!cancelled) this._keep(batch, b, records);
    else {
      const key = b.cont || batch;
      const previous = this.kept.get(key);
      if (previous === b.saved || previous === b.previous) this._dropKept(key);
    }
    if (b.askedGrant && this.asked.open === b.askedGrant) this.asked.clear();
    // A regular Send survives transport promotion on the same authenticated session.
    // Settle it on that session's current route. Save grants never follow a new socket.
    if ((!b.paused || cancelled) && this._canReply(b, route)) {
      this._sendBatchDone({ t: P.T.FILES_DONE, batch, ok: false, files: b.ok, ...(cancelled ? { cancelled: true } : {}) });
    }
    this.emit('batchStopped', { batch, from: b.from, conn: b.conn, kind: b.kind, paste: b.paste });
    this._changed();
  }

  async _verifiedPaths(b, live, paused) {
    const groups = new Map();
    const failedFolders = new Set(b.failed.values());
    for (const [file, { top, topKey, folder, receipt }] of b.placed) {
      if (!groups.has(top)) groups.set(top, { topKey, folder, files: new Map() });
      groups.get(top).files.set(file, receipt);
    }
    for (const [top, group] of groups) {
      group.count = group.files.size;
      if (!live()) return null;
      if (!paused && group.folder && b.reserved.has(group.topKey) && !failedFolders.has(group.folder)) {
        group.directories = await folderMembership(top, group.files, live);
      }
    }
    if (!live()) return null;

    // Keep one read queued per verification so retirement stops issuing filesystem work.
    for (const group of groups.values()) {
      for (const [file, receipt] of group.files) {
        if (!live()) return null;
        if (!await fileStillMatches(file, receipt)) group.files.delete(file);
      }
      if (group.directories && !await directoriesStillMatch(group.directories, live)) {
        group.directories = null;
      }
    }
    return groups;
  }

  async _publicationPaths(b, live, paused) {
    const groups = await this._verifiedPaths(b, live, paused);
    if (!groups || !live()) return null;
    const checked = new Map();
    let current = false;
    for (const [top, group] of groups) {
      // Resample the recorded paths once. An earlier observation may have gone stale
      // while another read was pending. Each stat observes one path at a time.
      let whole = group.directories && group.files.size === group.count;
      const leaves = new Map();
      for (const [file, receipt] of group.files) {
        if (!live()) return null;
        if (!await fileStillMatches(file, receipt)) { whole = false; continue; }
        leaves.set(file, receipt);
        if (b.current.has(file)) current = true;
      }
      if (whole && await directoriesStillMatch(group.directories, live)) {
        checked.set(top, async (stillRecent) => {
          for (const [file, receipt] of leaves) {
            if (!stillRecent() || !await fileStillMatches(file, receipt)) return false;
          }
          return directoriesStillMatch(group.directories, stillRecent);
        });
      } else {
        for (const [file, receipt] of leaves) checked.set(file, () => fileStillMatches(file, receipt));
      }
    }
    if (!live()) return null;
    return current ? checked : new Map();
  }

  // A batch file finished (or failed); after the last one: files.done, reveal, popup.
  _batchStep(batch, b, ok, rel, folder) {
    if (this.batches.get(batch) !== b || b.finishing) return;
    b.done++;
    if (ok) {
      b.ok++;
      b.failed.delete(rel);
    } else if (folder) b.failed.set(rel, folder);
    if (b.done < b.count) {
      if (b.done === b.offered) b.idle = setTimeout(() => this._interruptBatch(batch, b), BATCH_IDLE_MS).unref();
      return this._changed();
    }
    return this._completeBatch(batch, b);
  }

  async _completeBatch(batch, b, paused = false) {
    clearTimeout(b.idle);
    b.stopVerification?.();
    b.finishing = true;
    b.paused = paused;
    if (paused) {
      const leaves = new Set([...b.placed.values()].map(({ key }) => key));
      this._releaseBatchPaths(b, leaves);
      const records = this._collectPartials(b, true);
      for (const t of b.transfers) if (!t.settled) this._discard(t);
      this._keep(batch, b, records); // available before a continuation can arrive
      if (b.saved) b.saved.pausedPaths = b.reserved;
    }
    const ms = b.askedGrant ? Math.min(VERIFY_MS, Math.max(0, b.askedGrant.until - this.asked.now())) : VERIFY_MS;
    const deadline = performance.now() + ms;
    const stopSignal = Promise.withResolvers();
    let stopped = false;
    const stop = () => { stopped = true; stopSignal.resolve(null); };
    b.stopVerification = stop;
    const timer = setTimeout(stop, ms).unref();
    const authorized = () => this._batchLive(b) && (!b.saved || this.kept.get(b.cont || batch) === b.saved);
    const live = () => !stopped && this.batches.get(batch) === b && b.stopVerification === stop &&
      performance.now() < deadline && authorized();
    const checked = b.ok ? await Promise.race([this._publicationPaths(b, live, paused), stopSignal.promise]) : new Map();
    clearTimeout(timer);
    if (this.batches.get(batch) !== b || b.stopVerification !== stop) return;
    if (!checked) return this._interruptBatch(batch, b);
    const placed = [...checked.keys()];
    if (!live()) return this._interruptBatch(batch, b);
    this._retireBatch(batch, b);
    try {
      if (paused) {
        this.emit('batchStopped', { batch, from: b.from, conn: b.conn, kind: b.kind });
        if (placed.length && authorized()) this._remember({ name: placed.length === 1 ? path.basename(placed[0]) : `${placed.length} items`, size: 0, path: placed[0], ok: true }, checked.get(placed[0]));
        return this._changed();
      }
      if (b.ok < b.count) this._keep(batch, b);
      else if (b.cont && this.kept.get(b.cont) === b.previous) this._dropKept(b.cont);
      const name = placed.length === 1 ? path.basename(placed[0]) : `${placed.length} items`;
      const where = b.dir.replace(os.homedir(), '~');
      const ok = b.ok === b.count;
      if (!authorized()) {
        if (this._canReply(b, this._batchRoute())) this._sendBatchDone({ t: P.T.FILES_DONE, batch, ok: false, files: b.ok });
        return this._changed();
      }
      this._sendBatchDone({ t: P.T.FILES_DONE, batch, ok, where, files: b.ok });
      if (placed.length && authorized() && (!b.paste || b.paste.live()) && !b.app && !b.to && (this.cfg.reveal || b.kind === 'paste')) shell.showItemInFolder(placed[0]);
      // Files › Put received files on the clipboard: Send files and shares, ready for ⌘V.
      if (placed.length && authorized() && !b.to && b.kind === 'send' && this.cfg.clipReceived) require('../shared/pastefiles.js').toClipboard(placed).catch(() => {});
      if (authorized()) this._remember({ name, size: 0, path: placed[0] || null, ok: !!placed.length, ...(ok ? {} : { error: `${b.count - b.ok} of ${b.count} failed` }) }, checked.get(placed[0]), false);
      if (authorized()) this.emit('batch', { batch, from: b.from, conn: b.conn, kind: b.kind, paste: b.paste, files: b.ok, count: b.count, ok, placed, receipt: b.receipt, to: b.to });
      if (ok && b.askedGrant && this.asked.open === b.askedGrant) this.asked.finish(batch, b.cont);
      this._changed();
      if (b.paste?.publication) await b.paste.publication;
    } finally {
      this._releaseBatchPaths(b);
    }
  }

  // A file of a native drag (dragin.js): streamed into the drag's temp tree.
  _offerDrag(m, size, name, ctx) {
    if (this.dragIn.holdOffer(m, ctx)) return;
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
    this.active.set(m.id, { id: m.id, name, size, tmp, final, fd, drag: m.drag, rel: m.rel, owner: ctx || this.server.current, got: 0, seq: 0, hash: crypto.createHash('sha256'), at: Date.now(), fx: this._receiveEngine(), ...writes() });
    this.server.sendToClient({ t: P.T.FILE_ACCEPT, id: m.id });
    this._changed();
  }

  _chunk(m) {
    const t = this.active.get(m.id);
    if (!t || t.ending || t.settled || t.discarded) return;
    if (m.seq !== t.seq || (typeof m.data !== 'string' && !Buffer.isBuffer(m.data))) return this._abort(m.id, 'chunks out of order', true);
    const buf = (typeof m.data === 'string' ? Buffer.from(m.data, 'base64') : m.data); // a Buffer from fast files (shared/fastfile.js)
    if (t.got + buf.length > t.size) return this._abort(m.id, 'more data than offered', true);
    if (t.proposed && !t.checked) { // the first byte repeats where it starts: no file.resume, or not ours = start over
      t.checked = true;
      if (!t.resumeOk || Number(m.off) !== t.expectedOff) this._restart(t);
    }
    this._write(t, buf);
    t.hash.update(buf);
    t.got += buf.length;
    t.seq++;
    if (t.got - (t.shown || 0) >= 4 * 1024 * 1024) { // progress, every 4 MB
      t.shown = t.got;
      this._changed();
    }
  }

  // Queue writes in order. Folder sync aborts as soon as its staging check fails.
  _write(t, buf) {
    if (!buf.length && !t.folderSync) return;
    const pos = t.proposed ? t.pos : null;
    if (t.proposed) t.pos += buf.length;
    t.pending += buf.length;
    // Join only writes still waiting for their turn. Never delay the first write
    // or combine folder sync's per-chunk staging checks.
    if (t.tail && t.tail.buffers.length < 32 && t.tail.bytes + buf.length <= 2 * 1024 * 1024) {
      t.tail.buffers.push(buf);
      t.tail.bytes += buf.length;
      return;
    }
    const group = { buffers: [buf], bytes: buf.length };
    if (!t.folderSync) t.tail = group;
    t.q = t.q.then(() => {
      if (t.tail === group) t.tail = null;
      if (t.err || t.fd === null) return;
      // Folder sync starts at byte 0 in its own stage. A resumed ordinary file writes at its checked offset.
      if (!t.folderSync) return writeAll(t.fd, group, pos).catch((e) => { t.err = e; });
      if (t.discarded) return;
      try { writeStagedFile(t.fsStage, t.fd, buf); }
      catch (e) { this._abort(t.id, e.message, true); }
    }).then(() => {
      t.pending -= group.bytes;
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
    if (!t || t.discarded || t.pending <= HIGH_WATER) return null;
    return new Promise((resolve) => {
      const prev = t.wake;
      t.wake = () => { if (prev) prev(); resolve(); };
    });
  }

  // file.end: once every byte before it is on the disk.
  _end(m) {
    const t = this.active.get(m.id);
    if (!t || t.ending || t.settled || t.discarded) return;
    t.ending = true;
    t.completion = t.q.then(() => this._ended(t, m));
  }

  async _ended(t, m) {
    if (this.active.get(t.id) !== t || t.discarded) return; // aborted meanwhile
    let digest;
    if (t.rehash && !t.verified) {
      // A continuation read back after a restart: hash the finished file from disk.
      try { digest = await hashFile(t.tmp); } catch (e) { return this._abort(t.id, e.message, true); }
    } else {
      digest = t.hash.digest('hex');
    }
    const batch = t.attempt;
    if (batch && !this._batchLive(batch)) return this._interruptBatch(t.batch, batch);
    const singleFile = batch?.kind === 'send' && batch.count === 1 && t.top === t.final;
    if (batch || t.photo?.move) {
      try { t.completedIdentity = statIdentity(fs.fstatSync(t.fd)); } catch (e) { t.err = t.err || e; }
    }
    // Folder sync keeps its fd until publish so a moved inode can still be cleared.
    if (!t.folderSync) {
      try { fs.closeSync(t.fd); } catch (e) { t.err = t.err || e; }
      t.fd = null;
    }
    if (t.err) return this._abort(t.id, t.err.message, true);
    // fx2 adopts the file with got already at its full size; the resume offset is only missing on
    // the chunk path, where got counts the bytes after it.
    const got = t.got + (t.resumeOk && !t.fx2 ? t.resume.off : 0);
    if (got !== t.size || (!t.verified && String(m.sha256).toLowerCase() !== digest)) {
      return this._abort(t.id, got !== t.size ? 'size mismatch' : 'checksum mismatch', true);
    }
    if (t.folderSync) return this._finishFolderSync(t, digest);
    if (t.photo?.move) {
      const live = () => this.active.get(t.id) === t && t.photo.live() && Date.now() < t.photo.until;
      try {
        const copy = await photoMove.publish(t, t.photo.target, live);
        if (!live()) return;
        this.active.delete(t.id);
        this._clearStage(t);
        return this._finishPhoto(t.photo, null, copy);
      } catch (error) {
        return this._abort(t.id, error.message, false);
      }
    }
    if (!t.batch) this.active.delete(t.id);
    if (t.photo) {
      let error = '';
      try {
        if (this.photoRequest !== t.photo || !t.photo.live() || Date.now() >= t.photo.until) throw new Error('The photo request expired');
        const target = t.photo.target;
        checkPhotoReservation(target.final, t.reservation);
        photoSave.publish(target, t.tmp);
      } catch (e) { error = e.message; }
      this._clearStage(t);
      return this._finishPhoto(t.photo, error);
    }
    if (batch) {
      if (batch.finishing) return;
      let receipt;
      t.placing = true;
      try {
        receipt = await placeFile(t, t.final);
      } catch (e) {
        if (this.active.get(t.id) === t && !t.discarded) this._abort(t.id, e.message, true);
        return;
      } finally {
        t.placing = false;
        this._clearStage(t);
      }
      if (this.active.get(t.id) !== t || t.discarded || batch.finishing || !this._batchLive(batch)) {
        removePlaced(t.final, receipt);
        if (this.batches.get(t.batch) === batch && !this._batchLive(batch)) this._interruptBatch(t.batch, batch);
        return;
      }
      if (!sameFile(receipt, placedIdentity(t.final))) return this._abort(t.id, 'The received file moved during placement', true);
      if (!this._batchLive(batch)) {
        removePlaced(t.final, receipt);
        return this._interruptBatch(t.batch, batch);
      }
      batch.placed.set(t.final, { top: t.top, topKey: t.topKey, key: t.key, folder: t.folder, receipt });
      batch.current.add(t.final);
      if (singleFile) batch.receipt = receipt;
      t.settled = true; // retain its ID for file.cancel until the whole attempt is terminal
      batch.doneBytes += t.size;
      this._sendBatchDone({ t: P.T.FILE_DONE, id: t.id, ok: true, path: t.final.replace(os.homedir(), '~') });
      return this._batchStep(t.batch, batch, true, t.rel, t.folder);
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
      checkReservedDirectory(dir);
      fs.mkdirSync(dir, { recursive: true });
      final = uniquePath(dir, t.name, (candidate) => {
        try {
          fs.linkSync(t.tmp, candidate);
        } catch (e) {
          if (e.code === 'EEXIST') throw e;
          fs.copyFileSync(t.tmp, candidate, fs.constants.COPYFILE_EXCL);
        }
        return candidate;
      });
      fs.rmSync(t.tmp, { force: true });
    } catch (e) {
      fs.rmSync(t.tmp, { force: true });
      this.server.sendToClient({ t: P.T.FILE_DONE, id: t.id, ok: false, error: e.message });
      return this._remember({ name: t.name, size: t.size, path: null, ok: false, error: e.message });
    } finally {
      releasePath(t.reservation);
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
    for (const t of this.drag.waiting.splice(0)) this._discard(t);
    this.drag = null;
    this._changed();
  }

  // A Send files batch not finished: its folders, for the rest.
  _keep(batch, b, records = null) {
    if (b.kind !== 'send' || b.saved) return;
    if (b.cont && this.kept.has(b.cont) && this.kept.get(b.cont) !== b.previous) return;
    const files = new Map(b.previous?.files || []);
    for (const [rel, rec] of records || []) files.set(rel, rec);
    b.saved = { from: b.from, dir: b.dir, tops: b.tops, placed: b.placed, failed: b.failed, files, at: Date.now() };
    this.kept.set(b.cont || batch, b.saved);
    this._keptPrune();
    this._keptSave(b.cont || batch);
  }

  // Forget a kept batch: its kept files' partials go too, and its saved record.
  _dropKept(key) {
    const v = this.kept.get(key);
    if (!v) return;
    this.kept.delete(key);
    for (const rec of v.files?.values() || []) this._dropRecord(rec);
    try { fs.rmSync(this._keptFile(key), { force: true }); } catch (_) { /* gone */ }
  }

  // Kept batches survive a restart: one small JSON file per batch under INCOMING, in a folder named
  // for the folder files arrive in. Only the record is written; the partial's bytes stay where they are.
  _keptRoot() {
    let root = DOWNLOADS;
    try { root = path.resolve(this.cfg.folder || DOWNLOADS); } catch (_) { /* no settings yet */ }
    try { root = fs.realpathSync.native(root); } catch (_) { /* not there now */ }
    const tag = crypto.createHash('sha256').update(root).digest('hex').slice(0, 16);
    return path.join(INCOMING, 'kept', tag);
  }

  _keptFile(key) {
    return path.join(this._keptRoot(), crypto.createHash('sha256').update(String(key)).digest('hex') + '.json');
  }

  _loadKept() {
    const dir = this._keptRoot();
    let names;
    try { names = fs.readdirSync(dir); } catch (_) { return; } // nothing kept before
    const now = Date.now();
    for (const name of names) {
      if (!name.endsWith('.json')) continue;
      const file = path.join(dir, name);
      let v = null;
      try { v = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (_) { /* unreadable: removed below */ }
      const saved = v && typeof v.key === 'string' ? this._keptRestore(v, now) : null;
      if (saved) this.kept.set(v.key, saved);
      else fs.rmSync(file, { force: true });
    }
    this._keptPrune();
  }

  // One saved batch back: a file's record only while its staged bytes are still on disk. The old
  // process's reservations are gone, so a continuation claims them again when it resumes.
  _keptRestore(v, now) {
    const files = new Map();
    for (const [rel, rec] of Array.isArray(v.files) ? v.files : []) {
      if (!rec || typeof rec.tmp !== 'string' || !Array.isArray(rec.hashes)) continue;
      if (!fs.existsSync(rec.tmp)) continue;
      try {
        files.set(rel, {
          rel: rec.rel, from: rec.from, size: rec.size, k: rec.k, hashes: rec.hashes,
          off: rec.off, tmp: rec.tmp, final: rec.final, top: rec.top, topKey: rec.topKey,
          folder: rec.folder, key: rec.key, at: Number(rec.at) || now,
          stage: this._stageFor(rec.tmp), reservation: null,
        });
      } catch (_) { /* its staging folder is gone */ }
    }
    if (!files.size) return null;
    return {
      from: v.from, dir: v.dir,
      tops: new Map(Array.isArray(v.tops) ? v.tops : []),
      placed: new Map(Array.isArray(v.placed) ? v.placed : []),
      failed: new Map(Array.isArray(v.failed) ? v.failed : []),
      files, at: Number(v.at) || now,
    };
  }

  // The staging folder a read-back partial sits in, as a stage this process can release again.
  _stageFor(tmp) {
    const dir = path.dirname(tmp);
    if (!path.basename(dir).startsWith('.twindesk-incoming-')) return null;
    const key = directoryKey(dir);
    let stage = stagingDirs.get(key);
    if (!stage) {
      stage = { key, dir, count: 0 };
      stagingDirs.set(key, stage);
    }
    stage.count++;
    return stage;
  }

  // Staging folders a crash left in the received folder: as old as a kept batch may be, no transfer and
  // no kept record has them. Only old regular files in a real folder with exactly that name go, then the
  // folder if nothing is left in it. → how many files went.
  _sweepStages(now = Date.now()) {
    const root = this.cfg.folder || DOWNLOADS;
    const used = new Set(); // asked now, not when the sweep was scheduled
    const use = (dir) => { try { used.add(directoryKey(dir)); } catch { /* gone */ } };
    for (const stage of stagingDirs.values()) use(stage.dir);
    for (const v of this.kept.values()) for (const rec of v.files?.values() || []) if (rec.tmp) use(path.dirname(rec.tmp));
    let names;
    try { names = fs.readdirSync(root); } catch { return 0; }
    let n = 0;
    for (const name of names) {
      if (!STAGE_NAME.test(name)) continue;
      const dir = path.join(root, name);
      try {
        const st = fs.lstatSync(dir);
        if (!st.isDirectory() || used.has(directoryKey(dir))) continue;
        let went = 0;
        for (const file of fs.readdirSync(dir)) went += removeOld(path.join(dir, file), KEPT_MS, now);
        n += went;
        // A new empty one may be another TwinDesk's, about to be used.
        if (went || now - st.mtimeMs >= KEPT_MS) fs.rmdirSync(dir); // fails while anything is in it
      } catch { /* gone, or something is left in it */ }
    }
    return n;
  }

  // A folder sync's stages from before, a day after their last write. Each was made next to its file, so
  // in any real folder under the root; a link is never followed. This run's own stages are not that old.
  async _sweepSyncParts(now = Date.now(), maxDirs = SYNC_SWEEP_DIRS) {
    const root = this._folderSyncRoot();
    if (!root || syncSwept.has(root)) return 0;
    syncSwept.add(root);
    const dirs = [{ dir: root, depth: 0 }]; // the nearest first; never holds more than maxDirs
    let n = 0;
    for (let i = 0; i < dirs.length; i++) {
      const { dir, depth } = dirs[i];
      let entries;
      try {
        if (await fs.promises.realpath(dir) !== dir) continue; // it became a link meanwhile
        entries = await fs.promises.readdir(dir, { withFileTypes: true });
      } catch { continue; }
      for (const e of entries) {
        if (e.isDirectory()) { // a link is not one
          if (depth < SYNC_SWEEP_DEPTH && dirs.length < maxDirs) dirs.push({ dir: path.join(dir, e.name), depth: depth + 1 });
        } else if (SYNC_PART_NAME.test(e.name)) n += removeOld(path.join(dir, e.name), SYNC_PART_MS, now);
      }
    }
    return n;
  }

  // The same bounds as before: 7 days and 20 batches, the oldest gone first.
  _keptPrune() {
    const now = Date.now();
    for (const [key, v] of [...this.kept]) if (now - v.at > KEPT_MS) this._dropKept(key);
    const over = this.kept.size - KEPT_MAX;
    if (over <= 0) return;
    const oldest = [...this.kept].sort((a, b) => a[1].at - b[1].at);
    for (let i = 0; i < over; i++) this._dropKept(oldest[i][0]);
  }

  // Write (or remove) one kept batch's record: only what a continuation needs and JSON can hold -
  // the peer, and each file's relative path, size, complete leading ranges' hashes and staged path.
  _keptSave(key) {
    const v = this.kept.get(key);
    const file = this._keptFile(key);
    const files = [];
    for (const [rel, rec] of v?.files || []) {
      if (!rec || rec.used) continue;
      files.push([rel, {
        rel: rec.rel, from: rec.from, size: rec.size, k: rec.k, hashes: rec.hashes,
        off: rec.off, tmp: rec.tmp, final: rec.final, top: rec.top, topKey: rec.topKey,
        folder: rec.folder, key: rec.key, at: rec.at,
      }]);
    }
    if (!files.length) {
      fs.rmSync(file, { force: true });
      return;
    }
    const data = {
      key, from: v.from, dir: v.dir, at: v.at,
      tops: [...(v.tops || [])], placed: [...(v.placed || [])], failed: [...(v.failed || [])], files,
    };
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const tmp = `${file}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(data));
      fs.renameSync(tmp, file);
    } catch (e) { console.error(`[drop] kept batches: ${e.message}`); }
  }

  _dropRecord(rec) {
    if (!rec || rec.used) return;
    rec.used = true;
    try { fs.rmSync(rec.tmp, { force: true }); } catch (_) { /* gone */ }
    if (rec.reservation) releasePath(rec.reservation);
    if (rec.stage) releaseStage(rec.stage);
  }

  // The files of a batch that got bytes but did not finish: complete leading ranges, hashed from
  // the staged bytes on disk, with their stage kept for the continuation.
  _partialRecord(t, b) {
    if (!t || t.settled || t.discarded || !t.stage || !t.tmp || t.fd === null) return null;
    // fx2 truncates the tmp to its full size up front: its length says nothing. The engine's
    // per-range hashes are what actually arrived.
    const fx2Hashes = t.fx2 && Array.isArray(t.rangeHashes) ? t.rangeHashes : null;
    // A continuation cut again before its first new byte still has the ranges it proposed. One that was
    // refused was emptied (_restart), so no complete range is found below. Not for fx2: its hashes have them.
    if (fx2Hashes ? typeof fx2Hashes[0] !== 'string' : !(t.got > 0) && !(t.proposed && !t.fx2)) return null;
    const ranges = plan(t.size);
    // A resume must have at least one complete range and one still to send.
    if (ranges.length < 2) return null;
    // The staged fd is write-only: hash through a read-only one.
    let fd;
    try { fd = fs.openSync(t.tmp, 'r'); } catch (_) { return null; }
    try {
      const len = fs.fstatSync(fd).size;
      if (!fx2Hashes && len < ranges[0].len) return null;
      const hashes = [];
      const whole = crypto.createHash('sha256');
      const buf = Buffer.allocUnsafe(1024 * 1024);
      let k = 0;
      while (k < ranges.length && (fx2Hashes ? typeof fx2Hashes[k] === 'string' : ranges[k].off + ranges[k].len <= len)) {
        const r = ranges[k];
        const h = crypto.createHash('sha256');
        let left = r.len;
        let pos = r.off;
        while (left > 0) {
          let n = 0;
          try { n = fs.readSync(fd, buf, 0, Math.min(buf.length, left), pos); } catch (_) { n = 0; }
          if (!n) break;
          h.update(buf.subarray(0, n));
          whole.update(buf.subarray(0, n));
          pos += n;
          left -= n;
        }
        if (left) break;
        hashes.push(fx2Hashes ? fx2Hashes[k] : h.digest('hex'));
        k++;
      }
      if (!k || k >= ranges.length) return null;
      return {
        rel: t.rel, from: b.from, size: t.size, k, hashes, off: ranges[k].off,
        tmp: t.tmp, stage: t.stage, final: t.final, top: t.top, topKey: t.topKey, folder: t.folder,
        key: t.key, reservation: t.reservation, hash: whole, at: Date.now(),
      };
    } finally {
      fs.closeSync(fd);
    }
  }

  _collectPartials(b, keepClaim = false) {
    const records = new Map();
    for (const t of b.transfers) {
      if (!keepClaim && t.stage && b.reserved.delete(t.key)) t.reservation = t.key; // the record keeps it
      const rec = this._partialRecord(t, b);
      if (!rec) continue;
      t.keepStage = true;
      records.set(rec.rel, rec);
    }
    return records;
  }

  // file.resume: the sender checked what we proposed and starts at off. Anything else (another
  // offset, or no message before the first byte) restarts the file from 0.
  // After the fx2 wait ran out (shared/fastfile.js sets t.resumeTimedOut), the file is already
  // emptied and the engine asks for every range, so the answer comes too late. An off of 0 is what
  // the engine asks for: the file is left to the engine's writes and never truncated under them. The
  // proposed offset means the sender will never send the emptied ranges: the file ends now instead of
  // stalling. Its engine range hashes start with a hole, so no partial is kept and the next send
  // starts at 0. The chunk path never sets the flag: its first byte decides (_chunk, t.checked).
  _resume(m) {
    const t = this.active.get(m.id);
    if (!t || !t.proposed || t.checked) return; // the first byte already decided
    if (t.resumeTimedOut) {
      t.checked = true;
      if (Number(m.off) === t.expectedOff) this._abort(t.id, 'The resume answer came too late', true);
      return;
    }
    const ok = Number(m.off) === t.expectedOff;
    if (ok) {
      t.have = t.proposed;
      t.resumeOk = true;
    } else {
      this._restart(t);
    }
    for (const wake of t.resumeWaiters?.splice(0) || []) wake(ok);
  }

  _restart(t) {
    t.have = null;
    t.resumeOk = false;
    t.pos = 0;
    t.hash = crypto.createHash('sha256');
    try { fs.ftruncateSync(t.fd, 0); } catch (_) { /* closed */ }
  }

  _clearStage(t) {
    if (!t.stage) return;
    try { photoSave.discard(t.tmp); }
    finally {
      if (t.reservation) releasePath(t.reservation);
      releaseStage(t.stage);
      t.stage = null;
    }
  }

  _receiveEngine() {
    return this.server.route?.session?.fx ?? this.server.fx;
  }

  _discard(t) {
    if (t.discarded) return;
    t.discarded = true;
    t.fx?.cancel?.(t.id);
    this._wake(t);
    // After the writes in flight: closing the fd under them could hand its number to another file.
    t.q.then(() => {
      if (t.folderSync) {
        if (t.fd !== null) {
          try { fs.ftruncateSync(t.fd, 0); } catch { /* the staging file may be gone */ }
          try { fs.closeSync(t.fd); } catch { /* already closed */ }
          t.fd = null;
        }
        // A moved or replaced path is no longer ours to remove.
        try { checkStagedFile(t.fsStage); photoSave.discard(t.tmp); } catch { /* no staged file at that path */ }
        releasePath(t.reservation);
        return;
      }
      if (t.fd !== null) try { fs.closeSync(t.fd); } catch { /* already closed */ }
      t.fd = null;
      if (t.placing) return; // the placement continuation owns cleanup
      if (t.keepStage) return; // a kept record owns the stage until its continuation or expiry
      if (t.stage) this._clearStage(t);
      else if (!t.attempt) {
        try { fs.rmSync(t.tmp, { force: true }); }
        finally { releasePath(t.reservation); }
      }
    });
  }

  _abort(id, error, tell) {
    const t = this.active.get(id);
    if (!t || t.settled || t.discarded) return;
    const b = t.attempt;
    if (b && !this._batchLive(b)) return this._interruptBatch(t.batch, b);
    this._discard(t);
    if (!b) this.active.delete(id);
    if (t.photo) return this._finishPhoto(t.photo, error);
    if (tell) {
      const ack = { t: P.T.FILE_DONE, id, ok: false, error };
      if (b) this._sendBatchDone(ack);
      else this.server.sendToClient(ack);
    }
    if (b) return this._batchStep(t.batch, b, false, t.rel, t.folder);
    if (t.drag) {
      this.dragIn.arrived(t, false);
      return this._changed();
    }
    if (t.folderSync) return;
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

  _remember(r, valid, notify = true) {
    const row = { ...r, at: Date.now() };
    if (valid) Object.defineProperty(row, 'valid', { value: valid });
    this.recent.unshift(row);
    this.recent.length = Math.min(this.recent.length, MAX_RECENT);
    if (notify) this._changed();
  }

  // Files › Recent › Clear: only the list; the files stay where they are.
  clearRecent() {
    this.recent.length = 0;
    this._changed();
  }

  async reveal(index) {
    const request = this.revealRequest = {};
    const r = this.recent[index];
    if (!r?.path) return;
    const stillRecent = () => this.revealRequest === request && this.recent.includes(r);
    const exists = r.valid ? await r.valid(stillRecent) : await fs.promises.access(r.path).then(() => true, () => false);
    if (exists && stillRecent()) shell.showItemInFolder(r.path);
  }

  // Files on their way: a batch (Send files, a paste) as one entry, {count, done, bytes, got, at}; the
  // others one by one (the first few: a drag of 10,000 files isn't 10,000 lines).
  get view() {
    const batches = this.batches.size ? new Map() : null;
    for (const [id, b] of this.batches) {
      batches.set(id, { batch: id, kind: b.kind, count: b.count, done: b.done, bytes: b.bytes, got: b.doneBytes, at: b.at });
    }
    const receiving = [];
    let more = 0;
    for (const t of this.active.values()) {
      if (t.folderSync) continue;
      const b = t.batch && batches?.get(t.batch);
      if (b) b.got += t.settled || t.discarded ? 0 : t.got;
      else if (receiving.length < 5) receiving.push({ name: t.name, size: t.size, got: t.got });
      else more++;
    }
    return {
      receiving,
      receivingMore: more,
      inBatches: batches ? [...batches.values()] : [],
      recent: this.recent,
      defaultFolder: DOWNLOADS,
    };
  }
}

module.exports = { Drop, reserveFileWrite };
