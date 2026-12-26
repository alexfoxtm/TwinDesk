// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// TwinDesk Drive: one folder kept the same on every device that turns it on (docs/drive.md). Each
// device keeps its own copy, so it works offline; when two devices meet they swap what changed.
// This file is the engine, one per device: the index, scanning, merging what another device has,
// and placing what it downloads. shared/drive-link.js carries it over a session.
//
// The index, per file (by its path in the folder, '/'-separated, NFC):
//   {s: size, m: mtime (ms), h: SHA-256 hex ('' when deleted), d: deleted, v: {deviceId: n}, by}
// v is a version vector: each device counts its own changes to that file. Comparing two:
//   one newer (every count ≥, one >): take it. The same: nothing to do. Neither (both changed it
//   since they last agreed): a conflict. Every device picks the same winner (the later mtime, then
//   the larger device id); the losing side keeps its own copy as "name (conflict from Device
//   date).ext" before taking the winner's, so nothing is lost. A deletion never wins against an edit.
// A deleted file stays in the index (d) so the deletion reaches devices that were away, and it goes
// to the Trash or Recycle Bin, never straight away, and only when the file is still what was seen.
// Downloads go to .twindesk/ inside the folder, are checked against their hash, and are renamed into
// place only if the file there didn't change meanwhile.
//
// Every change goes through one queue (_run), so a scan, a merge and a download never race.
//
// Not being able to see a file is not a deletion. With the folder missing, unreadable, or not the one
// the index is about (a stale mountpoint, another disk), nothing is merged or written there: see
// _isOurs(). A subfolder that can't be listed keeps its entries, and so does everything when there are
// more files than the cap.
//
// new Drive({me, meName, folder, indexFile, trash, watch, maxFiles, maxDepth}):
//   me, meName: this device's id and name. folder(): the folder now. indexFile: where the index is kept.
//   trash(abs) -> Promise: to the Trash (shell.trashItem). watch: fs.watch the folder (off in tests).
// maxFiles, maxDepth: smaller scan bounds, for tests.
// Events: 'changed' (entries: what this device changed, for the others; range: {e, from, to}, the
// numbers they got, see cursor()), 'change' (status).
//
// Every change the others should hear of is numbered (seq), within an epoch that starts again with
// each start(). A device that comes back says the number it has of ours (cursor() when it last had
// everything), and gets only what changed since (entriesSince()): a link that drops and comes back
// costs nothing when nothing changed. Another epoch (this app restarted): everything, as before.
'use strict';

const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const crypto = require('crypto');
const { EventEmitter } = require('events');

const TMP_DIR = '.twindesk';
const ROOT_FILE = 'root'; // .twindesk/root: an id made for this folder, kept in the index too
const ROOT_ID = /^[0-9a-f]{32}$/;
const MAX_FILES = 100000;
const MAX_DEPTH = 32;
const SCAN_BATCH = 16; // bound simultaneous stats and open hash streams
const MAX_REL = 1024;
const SETTLE_MS = 2000; // a file written this recently is still being written: looked at again later
const SCAN_MS = 60000; // a full scan this often, as well as on every change fs.watch sees
const WATCH_DEBOUNCE_MS = 1500;
const SAVE_MS = 1000;

// Never synced: system clutter, office lock files, unfinished downloads, our own temp folder.
// Check each path component once per case policy. Sidecars, Office and Trash use prefixes.
const IGNORE = /^(?:\.twindesk$|\.DS_Store$|\._|Icon\r$|~\$|\.~lock\..*#$|\.Trash|\.fseventsd$|\.Spotlight-V100$)/;
const IGNORE_ICASE = /^(?:Thumbs\.db|desktop\.ini|\$RECYCLE\.BIN|System Volume Information)$|\.(?:crdownload|part|partial|download)$/i;
const ignored = (name) => IGNORE.test(name) || IGNORE_ICASE.test(name);

// Names Windows can't hold (the file stays on the devices that can, and is listed as skipped here).
const WIN_BAD = /[<>:"|?*\u0000-\u001f]|[. ]$/;
const WIN_RESERVED = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\..*)?$/i;

// A path from another device, checked: relative, '/'-separated, no '..', nothing odd. null when bad.
function cleanRel(rel) {
  if (typeof rel !== 'string' || !rel || rel.length > MAX_REL) return null;
  const n = rel.normalize('NFC');
  if (n.startsWith('/') || n.includes('\\') || n.includes('\u0000')) return null;
  const parts = n.split('/');
  if (parts.length > MAX_DEPTH) return null;
  for (const p of parts) if (!p || p === '.' || p === '..' || ignored(p)) return null;
  return n;
}

// Whether this system can hold that path (Windows' rules on Windows).
function holdable(rel, platform = process.platform) {
  if (platform !== 'win32') return true;
  return rel.split('/').every((p) => !WIN_BAD.test(p) && !WIN_RESERVED.test(p));
}

const newEpoch = () => crypto.randomBytes(8).toString('hex');
const cap = (n, max) => (Number.isSafeInteger(n) && n > 0 ? Math.min(n, max) : max);
// A folder whose contents weren't seen, as a prefix of its files' paths. Case-folded: a case-only
// rename on a Mac or PC volume is still the same folder.
const normPrefix = (relDir) => `${relDir.normalize('NFC').toLowerCase()}/`;
const underUnscanned = (rel, prefixes) => {
  if (!prefixes.size) return false;
  const k = rel.normalize('NFC').toLowerCase();
  for (let i = k.indexOf('/'); i !== -1; i = k.indexOf('/', i + 1)) {
    if (prefixes.has(k.slice(0, i + 1))) return true;
  }
  return false;
};
// merge()'s downloads, with .deferred beside them (not one of them: the list stays a plain list).
const withDeferred = (pulls, deferred) => Object.defineProperty(pulls, 'deferred', { value: deferred });

// ---- version vectors ----
function cleanV(v) {
  const out = {};
  if (!v || typeof v !== 'object') return out;
  let n = 0;
  for (const [k, c] of Object.entries(v)) {
    if (typeof k !== 'string' || k.length > 64 || !Number.isSafeInteger(c) || c < 1) continue;
    out[k] = c;
    if (++n >= 64) break;
  }
  return out;
}
// 'eq', 'gt' (a newer), 'lt' (b newer) or 'cc' (concurrent: a conflict).
function cmp(a, b) {
  let gt = false, lt = false;
  // Visit the union without building a Set for every file in the remote index.
  for (const k of Object.keys(a)) {
    const x = a[k] || 0, y = b[k] || 0;
    if (x > y) gt = true;
    else if (x < y) lt = true;
  }
  for (const k of Object.keys(b)) {
    if (Object.prototype.propertyIsEnumerable.call(a, k)) continue;
    const x = a[k] || 0, y = b[k] || 0;
    if (x > y) gt = true;
    else if (x < y) lt = true;
  }
  return gt && lt ? 'cc' : gt ? 'gt' : lt ? 'lt' : 'eq';
}
const merge = (a, b) => {
  const out = { ...a };
  for (const [k, c] of Object.entries(b)) out[k] = Math.max(out[k] || 0, c);
  return out;
};
const bump = (v, me) => ({ ...v, [me]: (v[me] || 0) + 1 });

// The winner of a conflict between two files: the same answer on every device.
function wins(a, b) {
  if (a.m !== b.m) return a.m > b.m;
  return String(a.by) > String(b.by);
}

// An entry from another device, checked (null when bad).
function cleanEntry(e) {
  if (!e || typeof e !== 'object') return null;
  const p = cleanRel(e.p);
  const v = cleanV(e.v);
  if (!p || !Object.keys(v).length) return null;
  const d = e.d === true;
  const h = d ? '' : typeof e.h === 'string' && /^[0-9a-f]{64}$/.test(e.h) ? e.h : null;
  if (h === null) return null;
  const s = d ? 0 : Number.isSafeInteger(e.s) && e.s >= 0 ? e.s : -1;
  if (s < 0) return null;
  const m = Number.isFinite(e.m) && e.m > 0 ? Math.floor(e.m) : 0;
  return { p, s, m, h, d, v, by: typeof e.by === 'string' ? e.by.slice(0, 64) : '' };
}

function hashFile(abs) {
  return new Promise((resolve, reject) => {
    const h = crypto.createHash('sha256');
    fs.createReadStream(abs).on('error', reject).on('data', (b) => h.update(b)).on('end', () => resolve(h.digest('hex')));
  });
}

function stamp(t = Date.now()) {
  const d = new Date(t), z = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())} ${z(d.getHours())}${z(d.getMinutes())}`;
}

// "report.docx" -> "report (conflict from Mac 2026-11-14 1530).docx"
function conflictName(rel, who, t) {
  const dir = path.posix.dirname(rel), base = path.posix.basename(rel);
  const dot = base.lastIndexOf('.');
  const [stem, ext] = dot > 0 ? [base.slice(0, dot), base.slice(dot)] : [base, ''];
  const name = `${stem} (conflict from ${String(who || 'another device').replace(/[/\\:]/g, '_').slice(0, 40)} ${stamp(t)})${ext}`;
  return dir === '.' ? name : `${dir}/${name}`;
}

class Drive extends EventEmitter {
  constructor({ me, meName = '', folder, indexFile, trash, watch = true, platform = process.platform, now = () => Date.now(), maxFiles = MAX_FILES, maxDepth = MAX_DEPTH }) {
    super();
    if (!me) throw new Error('Drive needs this device id');
    Object.assign(this, { me, meName, folderFn: folder, indexFile, trashFn: trash, watchOn: watch, platform, now });
    this.maxFiles = cap(maxFiles, MAX_FILES);
    this.maxDepth = cap(maxDepth, MAX_DEPTH);
    this.rootOk = false; // the last scan saw the Drive folder; only _scan sets it
    this.rootAt = { key: '', mark: '' }; // the folder it saw: _rootKey() and _rootMark()
    this.rootId = ''; // the .twindesk/root the index is about ('' when the index is older than that)
    this.rootEpoch = ''; // the epoch it last did, so a restart sets the folder up again
    this._scanError = ''; // what the last scan couldn't see; cleared by one that can
    this._unscanned = new Set(); // normPrefix of every folder the last scan didn't see into
    this.index = new Map(); // rel -> entry
    this.disk = new Map(); // rel -> its name on disk, when that isn't rel (another normalization)
    this.skipped = new Set(); // rels this system can't hold
    this.pending = new Map(); // rel -> downloads on their way: a scan meanwhile doesn't call it deleted
    this.q = Promise.resolve();
    this.state = 'off';
    this.lastError = '';
    this.lastSync = 0;
    this.conflicts = 0;
    this.saveTimer = null;
    this.scanTimer = null;
    this.watcher = null;
    this.watchTimer = null;
    this.retryTimer = null;
    this.epoch = newEpoch();
    this.seq = 0;
    this.seqOf = new Map(); // rel -> seq of its last change (0: unchanged since this epoch began)
  }

  get folder() {
    return this.folderFn();
  }

  abs(rel) {
    return path.join(this.folder, ...(this.disk.get(rel) || rel).split('/'));
  }

  // ---- life ----
  async start() {
    if (this.state !== 'off') return;
    this.state = 'starting';
    const epoch = this.epoch = newEpoch();
    const stopped = () => this.state !== 'starting' || this.epoch !== epoch;
    this._load(); // first: with files in the index, a missing folder must not be made again
    const hasLive = this._hasLive();
    let rootStat = null;
    try { rootStat = await fsp.stat(this.folder); } catch { /* not there */ }
    if (stopped()) return;
    // With files in the index the folder isn't made. .twindesk/ is the scan's to make, once it has looked.
    if (!hasLive && !rootStat) {
      try {
        await fsp.mkdir(this.folder, { recursive: true });
      } catch (e) {
        if (!stopped()) this.state = 'off';
        throw e;
      }
      if (stopped()) return;
    }
    this.seq = 0;
    this.seqOf.clear();
    this.state = 'idle';
    this.scanTimer = setInterval(() => this.scan(), SCAN_MS); // also how a missing folder is found again
    if (this.scanTimer.unref) this.scanTimer.unref();
    this.emit('change');
    await this.scan();
  }

  async stop() {
    if (this.state === 'off') return;
    if (this.state === 'starting') {
      this.state = 'off'; // nothing scanned yet, so nothing to write
      this.emit('change');
      return;
    }
    clearInterval(this.scanTimer);
    clearTimeout(this.watchTimer);
    clearTimeout(this.retryTimer);
    this._unwatch();
    await this.q.catch(() => {});
    this._unwatch(); // a scan still queued may have found the folder again and watched it
    clearTimeout(this.watchTimer); // as may its watcher have asked for another
    clearTimeout(this.retryTimer);
    this._saveNow();
    this.state = 'off';
    this.emit('change');
  }

  _run(fn) {
    const p = this.q.then(fn, fn);
    this.q = p.catch((e) => { this.lastError = e && e.message ? e.message : String(e); });
    return p;
  }

  _hasLive() {
    for (const e of this.index.values()) if (!e.d) return true;
    return false;
  }

  // ---- which folder this is ----
  // The folder at this path now, as its disk knows it: throws when there is none. BigInts: APFS has
  // inodes past 2^53. A symlink counts as what it points to. Good only while that disk stays mounted (a
  // remount can change the device number, and another disk can get it), so it says that one scan or
  // download had one folder throughout, never that a later one has the same. A disk without inodes says
  // 0, which leaves the device number and the mark.
  async _rootKey() {
    const st = await fsp.stat(this.folder, { bigint: true });
    if (!st.isDirectory()) throw Object.assign(new Error('not a folder'), { code: 'ENOTDIR' });
    return `${st.dev}:${st.ino}`;
  }

  // What .twindesk/root says ('' when there's none, or it can't be read). It stays with the folder
  // through a rename, a remount and a restart, on every computer that disk is plugged into.
  async _rootMark() {
    try {
      const id = await fsp.readFile(path.join(this.folder, TMP_DIR, ROOT_FILE), 'utf8');
      return ROOT_ID.test(id) ? id : '';
    } catch { return ''; }
  }

  async _isRoot({ key, mark }) {
    try { return (await this._rootMark()) === mark && (await this._rootKey()) === key; } catch { return false; }
  }

  // The folder is still the one the last scan saw. Asked right before anything is written or trashed.
  async _rootStill() {
    return this.rootOk && this._isRoot(this.rootAt);
  }

  // Makes .twindesk/ and its root id in the folder key, unless it has one by now. Always a new id, never
  // the index's: if another folder takes the place just before the write, that one gets an id no index
  // knows, and stays held. mkdir is never recursive, which would make the Drive folder too.
  // Written beside it and renamed over: never a half-written id, and a link there is replaced, not
  // written through.
  async _markRoot(key) {
    const dir = path.join(this.folder, TMP_DIR), id = crypto.randomBytes(16).toString('hex');
    const tmp = path.join(dir, `dl-root-${id}`);
    try {
      if (!(await this._isRoot({ key, mark: '' }))) return '';
      await fsp.mkdir(dir).catch((e) => { if (e.code !== 'EEXIST') throw e; });
      try {
        await fsp.writeFile(tmp, id, { flag: 'wx' });
        await fsp.rename(tmp, path.join(dir, ROOT_FILE));
      } catch (e) {
        await fsp.rm(tmp, { force: true }).catch(() => {});
        throw e;
      }
      return id;
    } catch { return ''; } // read-only, or full: tried again at the next scan
  }

  // Whether the folder just listed is the one the index is about: only then is a file missing from it a
  // deleted one. Its root id says so. With another id or none, it takes every file being just as the
  // index has it (.twindesk/ was cleaned away, or the files were copied to a new disk), which deletes
  // nothing. An index from before root ids has no id to compare: one such file is enough.
  async _isOurs(files, mark) {
    if (mark && mark === this.rootId) return true;
    const live = [...this.index.values()].filter((e) => !e.d);
    if (!live.length) return true;
    const at = new Map(files.map((f) => [f.relDisk.normalize('NFC'), f.abs]));
    const one = !this.rootId;
    for (const L of live) {
      const st = at.has(L.p) && await fsp.stat(at.get(L.p)).catch(() => null);
      const same = !!st && st.size === L.s && Math.floor(st.mtimeMs) === L.m;
      if (same === one) return one; // the one that's enough, or the first that isn't as it was
    }
    return !one;
  }

  _clearTmp() {
    const dir = path.join(this.folder, TMP_DIR);
    let names = [];
    try { names = fs.readdirSync(dir); } catch { return; }
    for (const n of names) if (n.startsWith('dl-')) try { fs.unlinkSync(path.join(dir, n)); } catch { /* gone */ }
  }

  // ---- the index on disk ----
  _load() {
    this.index.clear();
    this.rootId = '';
    let data = null;
    try { data = JSON.parse(fs.readFileSync(this.indexFile, 'utf8')); } catch { /* none yet */ }
    if (!data || data.v !== 1 || data.folder !== this.folder || !Array.isArray(data.entries)) return; // another folder: start over
    if (ROOT_ID.test(data.root)) this.rootId = data.root;
    for (const raw of data.entries) {
      const e = cleanEntry(raw);
      if (e) this.index.set(e.p, e);
    }
  }

  _save() {
    if (this.saveTimer) return;
    this.saveTimer = setTimeout(() => this._saveNow(), SAVE_MS);
    if (this.saveTimer.unref) this.saveTimer.unref();
  }

  _saveNow() {
    clearTimeout(this.saveTimer);
    this.saveTimer = null;
    if (!this.indexFile) return;
    const data = { v: 1, folder: this.folder, root: this.rootId, entries: [...this.index.values()] };
    const tmp = this.indexFile + '.tmp';
    try {
      fs.mkdirSync(path.dirname(this.indexFile), { recursive: true });
      fs.writeFileSync(tmp, JSON.stringify(data));
      fs.renameSync(tmp, this.indexFile);
    } catch (e) {
      this.lastError = e.message;
    }
  }

  // ---- watching ----
  _watch() {
    try {
      // Recursive on macOS and Windows, and on Linux with Node 20+; the minute's scan covers the rest.
      this.watcher = fs.watch(this.folder, { recursive: true }, (_ev, name) => {
        if (name && String(name).split(/[\\/]/).some((p) => p === TMP_DIR)) return;
        clearTimeout(this.watchTimer);
        this.watchTimer = setTimeout(() => this.scan(), WATCH_DEBOUNCE_MS);
      });
      this.watcher.on('error', () => { this.watcher = null; });
    } catch {
      this.watcher = null;
    }
  }

  _unwatch() {
    if (this.watcher) try { this.watcher.close(); } catch { /* closed */ }
    this.watcher = null;
  }

  // ---- scanning: what changed here ----
  scan() {
    return this._run(() => this._scan());
  }

  async _scan() {
    if (this.state === 'off') return [];
    this.state = 'scanning';
    this.emit('change');
    const root = this.folder;
    const seen = new Set();
    const changed = [];
    const next = []; // entries for the index, once the folder has proved to be one and the same throughout
    let unsettled = false;
    const files = [];
    const unscanned = new Set(); // of prefixes: siblings that differ only in case share one
    let key = '', rootErr = null, truncated = false;
    let unreadable = '', tooDeep = false; // why a folder is in unscanned, for the card
    const walk = async (dirAbs, relDir, depth) => {
      if (truncated) return;
      if (depth > this.maxDepth) {
        if (relDir) { unscanned.add(normPrefix(relDir)); tooDeep = true; }
        return;
      }
      let list;
      try {
        list = await fsp.readdir(dirAbs, { withFileTypes: true });
      } catch (e) {
        // ENOENT too: the Drive folder itself may have gone mid-walk. A subfolder really deleted is
        // gone from its parent's listing on the retry, and is tombstoned then.
        if (relDir) { unscanned.add(normPrefix(relDir)); unreadable = unreadable || relDir; }
        else rootErr = e;
        return;
      }
      for (const ent of list) {
        if (truncated) return;
        if (ignored(ent.name)) continue;
        const abs = path.join(dirAbs, ent.name);
        const relDisk = relDir ? `${relDir}/${ent.name}` : ent.name;
        if (ent.isDirectory()) await walk(abs, relDisk, depth + 1);
        else if (ent.isFile()) {
          if (files.length >= this.maxFiles) { truncated = true; return; }
          files.push({ abs, relDisk });
        }
        // symlinks and everything else: never followed, never synced
      }
    };
    try { key = await this._rootKey(); } catch (e) { rootErr = e; }
    if (!rootErr) await walk(root, '', 1);
    let mark = await this._rootMark();
    if (rootErr || !(await this._isOurs(files, mark))) {
      return this._hold(!rootErr ? 'Drive folder looks unmounted or replaced (missing, different, or unreadable .twindesk/root)'
        : rootErr.code === 'ENOENT' ? 'Drive folder is missing' : `Cannot read Drive folder: ${rootErr.message || rootErr.code}`);
    }
    const now = this.now();
    const inspect = async ({ abs, relDisk }) => {
      const rel = relDisk.normalize('NFC');
      if (!cleanRel(rel)) return;
      if (rel !== relDisk) this.disk.set(rel, relDisk);
      else this.disk.delete(rel);
      seen.add(rel);
      let st;
      try { st = await fsp.stat(abs); } catch { return; }
      const m = Math.floor(st.mtimeMs);
      const L = this.index.get(rel);
      if (L && !L.d && L.s === st.size && L.m === m) return; // unchanged
      if (now - m < SETTLE_MS) { unsettled = true; return; } // still being written
      let h;
      try { h = await hashFile(abs); } catch { return; }
      if (L && !L.d && L.h === h) return { ...L, s: st.size, m }; // touched, not changed
      return { p: rel, s: st.size, m, h, d: false, v: bump(L ? L.v : {}, this.me), by: this.me };
    };
    // Keep listing order for the index and change numbers even when later reads finish first.
    for (let i = 0; i < files.length; i += SCAN_BATCH) {
      const batch = files.slice(i, i + SCAN_BATCH);
      for (const e of await Promise.all(batch.map(inspect))) {
        if (!e) continue;
        next.push(e);
        if (this.index.get(e.p)?.h !== e.h) changed.push(e);
      }
    }
    // The listing, the root id and the hashes above are of one folder only if it's the same one now,
    // whether or not anything failed. After this, nothing waits until it's all in the index.
    // An id is made only for files still as the index has them, before and after: a disk without inodes
    // can't tell that another folder came in here, and an id would make that one ours.
    if (!mark) {
      const moved = 'Drive folder changed while it was being scanned';
      if (!(await this._isOurs(files, ''))) return this._hold(moved);
      mark = await this._markRoot(key);
      if (mark && !(await this._isOurs(files, ''))) return this._hold(moved);
    }
    if (!(await this._isRoot({ key, mark }))) return this._hold('Drive folder changed while it was being scanned');
    const wasRootOk = this.rootOk && this.rootEpoch === this.epoch && this.rootAt.key === key;
    this.rootOk = true;
    this.rootEpoch = this.epoch;
    this.rootAt = { key, mark };
    const newRoot = mark && mark !== this.rootId;
    if (newRoot) this.rootId = mark;
    if (!wasRootOk) {
      this._clearTmp();
      this._unwatch(); // a remount has a new device: the old watch may be of nothing
      if (this.watchOn) this._watch();
    }
    const before = wasRootOk ? this._unscanned : new Set();
    const newlyUnscanned = unscanned.size !== before.size || [...unscanned].some((p) => !before.has(p));
    this._unscanned = unscanned;
    for (const e of next) this.index.set(e.p, e);
    // Past the file cap there's no telling what's gone, so nothing is.
    for (const [rel, L] of truncated ? [] : this.index) {
      if (L.d || seen.has(rel) || this.skipped.has(rel) || this.pending.has(rel) || underUnscanned(rel, this._unscanned)) continue;
      const e = { p: rel, s: 0, m: now, h: '', d: true, v: bump(L.v, this.me), by: this.me };
      this.index.set(rel, e);
      changed.push(e);
    }
    this._scanError = truncated ? `Drive folder has more than ${this.maxFiles} files; deletions paused`
      : unreadable ? `Cannot read subfolder: ${unreadable}`
        : tooDeep ? `Drive folder has subfolders deeper than ${this.maxDepth} levels; deletions paused there` : '';
    // Looked at again soon when what can't be seen changes. One that stays that way waits for the
    // usual scan, rather than rescanning everything every few seconds.
    if (unsettled || (unscanned.size && newlyUnscanned)) {
      clearTimeout(this.retryTimer);
      this.retryTimer = setTimeout(() => this.scan(), SETTLE_MS + 500);
      if (this.retryTimer.unref) this.retryTimer.unref();
    }
    this.state = 'idle';
    if (newRoot) this._saveNow(); // at once: a restart must know this folder again
    else if (changed.length) this._save();
    if (changed.length) this._changed(changed);
    this.emit('change');
    return changed;
  }

  // The folder can't be seen, or isn't the one: nothing is tombstoned, saved, sent or made there until a
  // scan finds it again.
  _hold(why) {
    this.rootOk = false;
    this._unscanned = new Set();
    this._unwatch();
    this._scanError = why;
    this.state = 'idle';
    this.emit('change');
    return [];
  }

  // Everything, for a device that just connected.
  entries() {
    if (!this.skipped.size) return [...this.index.values()];
    const entries = [];
    for (const e of this.index.values()) if (!this.skipped.has(e.p)) entries.push(e);
    return entries;
  }

  // Where this index is: {e: epoch, n: the last change's number}.
  cursor() {
    return { e: this.epoch, n: this.seq };
  }

  // What changed after number n of this epoch (entries(), but only those).
  entriesSince(n) {
    if (n === this.seq) return [];
    const changed = [];
    // Keep index order without copying the entire index for a small delta.
    for (const e of this.index.values()) {
      if ((this.seqOf.get(e.p) || 0) > n && !this.skipped.has(e.p)) changed.push(e);
    }
    return changed;
  }

  _changed(list) {
    const from = this.seq;
    for (const e of list) this.seqOf.set(e.p, ++this.seq);
    this.emit('changed', list, { e: this.epoch, from, to: this.seq });
  }

  // ---- merging: what another device has ----
  // remote: its entries (as sent). peerName: for a conflict copy's name. Resolves to the downloads
  // needed: [{p, h, s, m, entry}] — get each and hand it to adopt(). Their .deferred is true when
  // an entry was left for later (it changed here meanwhile, or is here but not scanned yet): only
  // the same entry again settles it, so the other side mustn't take this as having it all.
  merge(remote, peerName = '', current = () => true) {
    return this._run(() => this._merge(remote, peerName, current));
  }

  async _merge(remote, peerName, current) {
    if (this.state === 'off' || !current()) return withDeferred([], true);
    await this._scan(); // what's here first, so a change made a moment ago counts
    if (!this.rootOk) return withDeferred([], true); // no folder: nothing is pulled, trashed or made
    const pulls = [];
    const changed = [];
    let deferred = false;
    for (const raw of Array.isArray(remote) ? remote : []) {
      if (!current()) { deferred = true; break; }
      const R = cleanEntry(raw);
      if (!R) continue;
      if (!holdable(R.p, this.platform)) {
        if (!R.d) this.skipped.add(R.p);
        continue;
      }
      // Under a folder that can't be seen into: neither trashed nor downloaded, asked for again later.
      if (underUnscanned(R.p, this._unscanned)) { deferred = true; continue; }
      const L = this.index.get(R.p);
      if (!L) {
        if (R.d) { this.index.set(R.p, R); changed.push(R); } // a deletion of something never here: remembered, and passed on
        else if (await this._exists(R.p)) { // there, but not seen yet (a scan will): a conflict later
          deferred = true;
          continue;
        } else pulls.push(this._pull(R, R.v));
        continue;
      }
      const c = cmp(R.v, L.v);
      if (c === 'eq' || c === 'lt') continue;
      if (c === 'gt') {
        if (R.d) {
          if (!L.d && !(await this._unchanged(L))) { deferred = true; continue; } // changed here meanwhile: the next scan makes it a conflict
          if (!current()) { deferred = true; break; }
          if (!L.d) await this._trash(R.p);
          this.index.set(R.p, R);
          changed.push(R);
        } else if (!L.d && L.h === R.h) {
          const e = { ...R, s: L.s, m: L.m }; // the same file: only the version
          this.index.set(R.p, e);
          changed.push(e);
        } else pulls.push(this._pull(R, R.v, L));
        continue;
      }
      // a conflict: both changed it
      if (R.d && L.d) {
        const e = { ...L, v: merge(L.v, R.v) };
        this.index.set(R.p, e);
        changed.push(e);
      } else if (R.d) { // deleted there, edited here: the edit stays, and now it's newer
        const e = { ...L, v: bump(merge(L.v, R.v), this.me), by: this.me };
        this.index.set(R.p, e);
        changed.push(e);
      } else if (L.d) { // deleted here, edited there: theirs comes back
        pulls.push(this._pull(R, merge(L.v, R.v), L));
      } else if (L.h === R.h) { // both made the same file
        const e = { ...L, v: merge(L.v, R.v) };
        this.index.set(R.p, e);
        changed.push(e);
      } else if (wins(R, L)) { // theirs wins: ours is kept beside it, then theirs comes
        if (!(await this._unchanged(L))) { deferred = true; continue; }
        if (!current()) { deferred = true; break; }
        await this._keepAsConflict(R.p);
        pulls.push(this._pull(R, merge(L.v, R.v), null));
      }
      // ours wins: nothing here; the other device keeps its copy as the conflict and takes ours
    }
    if (changed.length) { // every change to the index here is in changed: nothing else to write
      this._save();
      this._changed(changed);
    }
    this.emit('change');
    return withDeferred(pulls, deferred);
  }

  _pull(R, v, L = null) {
    const pull = { p: R.p, h: R.h, s: R.s, m: R.m, entry: { ...R, v }, expect: L && !L.d ? { s: L.s, m: L.m } : null };
    this.pending.set(R.p, (this.pending.get(R.p) || 0) + 1);
    return pull;
  }

  // A download that won't come (the other device left, it failed): the file may be looked at again.
  release(pull) {
    const n = (this.pending.get(pull.p) || 0) - 1;
    if (n > 0) this.pending.set(pull.p, n);
    else this.pending.delete(pull.p);
  }

  // Every part of rel inside the folder is a folder or file of its own, not a link (a symlink, or a
  // junction on Windows, which Node sees as one) that leads somewhere else: a download, a deletion or a
  // file served through one would reach a file outside the Drive folder. The scan skips links too.
  async _within(rel) {
    let at = this.folder;
    for (const part of (this.disk.get(rel) || rel).split('/')) {
      at = path.join(at, part);
      let st;
      try { st = await fsp.lstat(at); } catch { return true; } // not there from here on: made as folders
      if (st.isSymbolicLink()) return false;
    }
    return true;
  }

  async _exists(rel) {
    try { await fsp.lstat(this.abs(rel)); return true; } catch { return false; }
  }

  // The file is still what the index says (size and mtime), or gone, and in the folder the scan saw. Not
  // being allowed to look isn't gone: past the file cap a folder may be unreadable without a scan having
  // noticed.
  async _unchanged(L) {
    try {
      const st = await fsp.stat(this.abs(L.p));
      if (st.size !== L.s || Math.floor(st.mtimeMs) !== L.m) return false;
    } catch (e) {
      if (e.code !== 'ENOENT' && e.code !== 'ENOTDIR') return false;
    }
    return this._rootStill();
  }

  async _trash(rel) {
    if (!(await this._within(rel))) return;
    const abs = this.abs(rel);
    try { await fsp.lstat(abs); } catch { return; }
    await this.trashFn(abs);
    await this._pruneDirs(path.dirname(abs));
  }

  // Folders a deletion emptied go too (never the Drive folder itself).
  async _pruneDirs(dir) {
    const root = path.resolve(this.folder);
    while (path.resolve(dir).startsWith(root + path.sep)) {
      try {
        const left = (await fsp.readdir(dir)).filter((n) => n !== '.DS_Store');
        if (left.length) return;
        await fsp.rm(path.join(dir, '.DS_Store'), { force: true });
        await fsp.rmdir(dir);
      } catch { return; }
      dir = path.dirname(dir);
    }
  }

  async _keepAsConflict(rel) {
    if (!(await this._within(rel))) return;
    let name = conflictName(rel, this.meName, this.now());
    for (let i = 2; await this._exists(name); i++) name = conflictName(rel, `${this.meName} ${i}`, this.now());
    await fsp.rename(this.abs(rel), path.join(this.folder, ...name.split('/')));
    this.conflicts++;
    // The copy is a new file here: the next scan sends it to everyone.
    clearTimeout(this.retryTimer);
    this.retryTimer = setTimeout(() => this.scan(), 50);
    if (this.retryTimer.unref) this.retryTimer.unref();
  }

  // ---- downloads ----
  // Where a download goes first.
  tempPath() {
    return path.join(this.folder, TMP_DIR, 'dl-' + crypto.randomBytes(8).toString('hex'));
  }

  // A download finished at tmp: checked and put in place (resolves true), or thrown away (false).
  adopt(pull, tmp, current = () => true) {
    return this._run(() => this._adopt(pull, tmp, current));
  }

  async _adopt(pull, tmp, current) {
    try {
      return await this._place(pull, tmp, current);
    } finally {
      this.release(pull);
    }
  }

  async _place(pull, tmp, current) {
    const drop = () => fsp.rm(tmp, { force: true });
    if (this.state === 'off' || !this.rootOk || !current()) { await drop(); return false; }
    let h;
    try { h = await hashFile(tmp); } catch { await drop(); return false; }
    if (h !== pull.h) { await drop(); return false; }
    const L = this.index.get(pull.p);
    // Something newer came in meanwhile, or the file here changed since the merge: not this one.
    if (L && cmp(pull.entry.v, L.v) === 'lt') { await drop(); return false; }
    if (!(await this._within(pull.p))) { await drop(); this.skipped.add(pull.p); return false; } // through a link: elsewhere
    const abs = this.abs(pull.p);
    let st = null;
    try { st = await fsp.stat(abs); } catch { /* not there */ }
    if (st && pull.expect && (st.size !== pull.expect.s || Math.floor(st.mtimeMs) !== pull.expect.m)) { await drop(); return false; }
    if (st && !pull.expect && !(L && L.d)) { await drop(); return false; } // a file appeared there meanwhile
    if (await this._caseClash(pull.p)) { await drop(); this.skipped.add(pull.p); return false; }
    if (!(await this._rootStill())) { await drop(); return false; } // gone, or another one, since the scan: nothing is made there
    try { await this._mkdirs(pull.p); } catch { await drop(); return false; }
    if (!(await this._rootStill()) || !current()) { await drop(); return false; } // nor trashed
    if (st && pull.expect) await this.trashFn(abs).catch(() => {}); // the old version to the Trash, as a deletion would
    await fsp.rename(tmp, abs);
    const m = pull.m ? new Date(pull.m) : new Date();
    await fsp.utimes(abs, m, m).catch(() => {});
    const now = await fsp.stat(abs);
    const e = { ...pull.entry, s: now.size, m: Math.floor(now.mtimeMs) };
    this.index.set(pull.p, e);
    this.lastSync = this.now();
    this._save();
    this._changed([e]); // passed on: a device that only this one meets gets it from here
    this.emit('change');
    return true;
  }

  // rel's folders, made one at a time below the Drive folder. Never the Drive folder itself: if that
  // has gone this fails, rather than starting an empty one.
  async _mkdirs(rel) {
    let at = this.folder;
    for (const part of (this.disk.get(rel) || rel).split('/').slice(0, -1)) {
      at = path.join(at, part);
      try { await fsp.mkdir(at); } catch (e) { if (e.code !== 'EEXIST') throw e; }
    }
  }

  // On a Mac or a PC, "Report.txt" and "report.txt" are one file: the second can't come.
  async _caseClash(rel) {
    if (this.platform !== 'darwin' && this.platform !== 'win32') return false;
    const dir = path.dirname(this.abs(rel)), base = path.basename(rel);
    let names = [];
    try { names = await fsp.readdir(dir); } catch { return false; }
    return names.some((n) => n !== base && n.normalize('NFC').toLowerCase() === base.toLowerCase());
  }

  // ---- serving another device ----
  // The file at rel when it's still the version with hash h: {abs, size}, else null.
  async open(rel, h) {
    const p = cleanRel(rel);
    const L = p && this.index.get(p);
    if (!L || L.d || L.h !== h || !(await this._within(p))) return null;
    try {
      const st = await fsp.stat(this.abs(p));
      if (st.size !== L.s || Math.floor(st.mtimeMs) !== L.m) return null; // changed: a scan will say so
      return { abs: this.abs(p), size: st.size };
    } catch {
      return null;
    }
  }

  // ---- for the page ----
  status() {
    let files = 0, bytes = 0;
    for (const e of this.index.values()) if (!e.d) { files++; bytes += e.s; }
    return { state: this.state, files, bytes, skipped: this.skipped.size, conflicts: this.conflicts, lastSync: this.lastSync, error: this._scanError || this.lastError };
  }
}

module.exports = { Drive, cleanRel, cleanEntry, holdable, cmp, merge, bump, wins, conflictName, ignored, TMP_DIR };
