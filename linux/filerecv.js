// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Files from the other computer (copy of windows/filerecv.js): `file.offer {drop:'release'}`
// waits in a temp folder until the other computer's left button comes up here, then goes to the
// file manager folder under the pointer (fm.js), else Downloads — never overwriting — and is shown
// in the file manager. `drop:'send'` / `'paste'` batches (Send files, the paste shortcut): every file
// with its `rel` path straight into Downloads or the folder chosen at paste time, then `files.done`.
const { app, shell } = require('electron');
const fm = require('./fm');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const P = require('../shared/protocol.js');
const { streamPressure, receiverHook } = require('../shared/fastfile.js');
const { plan } = require('../shared/fx2-engine.js');
const { propose } = require('../shared/file-resume.js');
const { receivedDir, fileIdentity, sameFile, statIdentity, placedIdentity, placeFile, removePlaced } = require('../shared/received.js');

const receiveHistory = require('../shared/receive-history.js');

const T = P.T;
const reservedPaths = new Set(); // all receivers can share a download folder

class FileRecv {
  // opts: link, helper, settings (shared), onChange()
  constructor(opts) {
    Object.assign(this, opts);
    this.recent = [];       // newest first; Activity indexes this. Not saved, never a renderer path.
    this.dir = path.join(app.getPath('userData'), 'incoming');
    // Fast files (shared/fastfile.js) wait while a file's bytes wait for the disk.
    if (this.link && this.link.fx) this.link.fx.pressure((id) => { const f = this.files.get(id) || (this.bfiles && this.bfiles.get(id)); return streamPressure(f && f.out); });
    // Fast files v2 (shared/fx2.js): the files engine writes the file into its tmp; we finish it.
    if (this.link && this.link.fx && this.link.fx.receiver) {
      this.link.fx.receiver(receiverHook({
        find: (id) => { const f = this.files.get(id) || this.bfiles.get(id); return f && !f.done ? f : null; },
        open: (f) => !!f.out || this._open(f),
        progress: (f, n) => {
          const b = f.batch && this.batches.get(f.batch);
          if (!b) return;
          b.got += n;
          if (b.kind === 'backup') this._backupProgress(b); // Photo backup's own slot, never the popup's
          else if (this.onBatchProgress) this.onBatchProgress(b);
        },
        end: (f) => this._end({ t: T.FILE_END, id: f.id, sha256: '' }),
        fail: (f, why) => (f.batch ? this._batchFail(f, why) : this._finish(f, false, why)),
        restart: (f) => this._restart(f),
      }));
    }
    this.files = new Map(); // id → {name, size, got, seq, hash, out, tmp, done, released}
    this.target = null;     // folder chosen at release time for this drag
    this.last = null;       // {name, ok, text, at} for the Files tab
    this.batches = new Map(); // Batch → {kind, dir, count, done, ok, tops: Map, placed: []}
    this.bfiles = new Map();  // id → batch file {id, batch, name, size, final, tmp, got, seq, hash, out}
    this.expected = new Map(); // batch (fclip id) → {dir, bytes} chosen when this PC pasted
    // Send files batches that didn't finish (paused, cut off): their folders, so the rest (file.offer
    // cont: the first batch's id, shared/outbox.js) goes into them, not into "Photos 2".
    this.kept = new Map(); // first batch id → {dir, tops, placed, receipts, files, at}
    this.cancelledBatches = new Map();
    const link = this.link;
    link.on(T.FCLIP_GONE, (m, ws) => {
      if (!ws || ws !== link.screenSocket?.()) return;
      if (receiveHistory.withdrawPaste(this.cancelledBatches, m.id, this.batches.get(m.id))) this.expected.delete(m.id);
    });
    link.on(T.FILE_OFFER, (m, ws) => this._offer(m, ws));
    link.on(T.FILE_RESUME, (m, ws) => this._resume(m, ws));
    link.on(T.FILE_CHUNK, (m, ws) => { if (this._batchSocket(m.id, ws)) this._chunk(m); });
    link.on(T.FILE_END, (m, ws) => { if (this._batchSocket(m.id, ws)) this._end(m); });
    link.on(T.FILE_CANCEL, (m, ws) => {
      const f = this.bfiles.get(m.id);
      if (typeof m.batch === 'string' && m.batch) {
        const b = this.batches.get(m.batch);
        // The scoped link authenticates the peer. Ignore a cancel from a superseded route.
        if (!b || receiveHistory.refuses(this.cancelledBatches.get(m.batch), b, m.id) ||
            ((b.kind === 'paste' || b.kind === 'rezume') && !b.ids.has(m.id)) || (f && f.batch !== m.batch) || (ws && link.screenSocket && link.screenSocket() !== ws)) return;
        if (m.pause) return this._paused(m.batch);
        receiveHistory.retire(this.cancelledBatches, m.batch, b.kind, b.ids);
        this._retireBatch(m.batch, b);
        if (b.cont && this.kept.get(b.cont)?.placed === b.placed) this._dropKept(b.cont);
        for (const file of this.bfiles.values()) if (file.batch === m.batch) this._batchFail(file, null);
        link.send({ t: T.FILES_DONE, batch: m.batch, ok: false, cancelled: true, files: b.ok });
        this.onBatchStopped?.(b);
        this.onChange();
        return;
      }
      if (!f) return this._drop(m.id);
      if (m.pause) return this._paused(f.batch);
      this._batchFail(f, null);
    });
    const endSession = () => {
      this.cancelledBatches.clear();
      for (const [batch, b] of this.batches) { this._keep(batch, b, this._collectPartials(b)); this._retireBatch(batch, b); }
      for (const id of [...this.files.keys()]) this._drop(id);
      for (const f of [...this.bfiles.values()]) this._batchFail(f, null);
      this.expected.clear();
      this.target = null;
    };
    link.on('closed', endSession);
    link.on('welcome', endSession); // Direct can replace its authenticated peer before the old socket closes.
    // Leftovers of an earlier run, once: Multi-device has a FileRecv per device (shared/files-mesh.js),
    // made when each one comes, and their parts share this folder.
    if (!FileRecv.cleaned) {
      FileRecv.cleaned = true;
      try { fs.rmSync(this.dir, { recursive: true, force: true }); } catch (_) { /* leftovers */ }
    }
  }

  // Receive files from this link's device: its pair's switch (opts.accepts, shared/consent.js), else the settings'.
  _accepts() {
    return this.accepts ? !!this.accepts() : !!this.settings.files.acceptFromMac;
  }

  // The phone was asked for files here (Photos › Save, Files › Save: PhoneHub 'asked'): a Send batch
  // starting in the next 2 minutes is taken whatever Take files from says (#239).
  askedSends(ms = 120000) {
    this.askedUntil = Date.now() + ms;
  }

  _offer(m, ws) {
    if (typeof m.id !== 'string' || this.files.has(m.id) || this.bfiles.has(m.id) || m.drop === 'drag') return; // drags: dragrecv.js
    if (this.claims && this.claims(m)) return; // a paste Windows copies itself (dragrecv.js)
    const refuse = (why) => this.link.send({ t: T.FILE_REFUSE, id: m.id, why });
    if (m.drop === 'send' || m.drop === 'paste' || m.drop === 'rezume' || m.drop === 'backup') return this._offerBatch(m, refuse, ws); // rezume: a document taken here (shared/rezume.js); backup: Photo backup's (shared/photo-backup.js)
    if (!this._accepts()) return refuse('not_allowed');
    if (!(m.size >= 0) || m.size > P.FILE_MAX_BYTES) return refuse('too_big');
    const name = safeName(m.name);
    fs.mkdirSync(this.dir, { recursive: true });
    const tmp = path.join(this.dir, P.randomHex(16) + '.part'); // not m.id: the other computer's string
    const f = { id: m.id, name, size: m.size, got: 0, seq: 0, hash: crypto.createHash('sha256'), out: null, tmp, done: false };
    if (this.files.size === 0) {
      this.target = null; // a new drag
      this.drag = {};
    }
    this.files.set(m.id, f);
    if (!this._open(f)) return;
    this.link.send({ t: T.FILE_ACCEPT, id: m.id });
    this.onChange();
  }

  _batchSocket(id, ws) {
    const b = this.batches.get(this.bfiles.get(id)?.batch);
    if (!b) return true;
    // A backup is owned by one socket: bytes from any other one are not written or counted at
    // all (clearing a marker would let the next chunk continue unowned). Other batches keep the
    // old marker behaviour (a route change ends the resume, not the transfer).
    if (b.kind === 'backup') return !!b.route && this._ingress(ws) === b.route;
    if (ws && b.conn !== ws) b.conn = null;
    return true;
  }

  _chunk(m) {
    const f = this.files.get(m.id) || this.bfiles.get(m.id);
    if (!f || f.done || m.seq !== f.seq || (typeof m.data !== 'string' && !Buffer.isBuffer(m.data))) return;
    if (f.proposed && !f.checked) { // the first byte repeats where it starts: no file.resume, or not ours = start over
      f.checked = true;
      if (!f.resumeOk || Number(m.off) !== f.expectedOff) this._restart(f);
      // An fx2 want can open the stream before file.resume. Reopen at the checked offset
      // before writing chunks, since fx2 writes through its own descriptor.
      if (f.out && f.outStart !== (f.base || 0)) {
        f.out.destroy();
        f.out = null;
      }
    }
    if (!f.out && !this._open(f)) return;
    const buf = (typeof m.data === 'string' ? Buffer.from(m.data, 'base64') : m.data); // a Buffer from fast files (shared/fastfile.js)
    if (f.got + buf.length > f.size - (f.base || 0)) { // more than it offered: not written (it could fill the disk)
      if (f.batch) return this._batchFail(f, 'size mismatch');
      this._drop(f.id);
      return this.link.send({ t: T.FILE_DONE, id: f.id, ok: false, error: 'size mismatch' });
    }
    f.seq++;
    f.got += buf.length;
    f.hash.update(buf);
    f.out.write(buf);
    const b = f.batch && this.batches.get(f.batch);
    if (b) { // Copy/paste and Send files show progress like a drag
      b.got += buf.length;
      if (b.kind === 'backup') this._backupProgress(b); // Photo backup's own slot, never the popup's
      else if (this.onBatchProgress) this.onBatchProgress(b);
    }
  }

  _end(m) {
    if (this.bfiles.has(m.id)) return this._batchEnd(this.bfiles.get(m.id), m);
    const f = this.files.get(m.id);
    if (!f || f.done) return;
    f.done = true;
    f.out.once('close', () => {
      if (this.files.get(f.id) !== f) return;
      const got = f.fx2 ? f.got : (f.base || 0) + f.got;
      const ok = got === f.size && (f.verified || f.hash.digest('hex') === m.sha256);
      if (!ok) return this._finish(f, false, got !== f.size ? 'size mismatch' : 'checksum mismatch');
      f.complete = true;
      if (this.target) this._place(f);
    });
    f.out.end();
  }

  _open(f) {
    // A resumed file keeps its bytes: open at the boundary, not truncating.
    f.outStart = f.base || 0;
    const flags = f.outStart || fs.existsSync(f.tmp) ? 'r+' : 'wx';
    const out = fs.createWriteStream(f.tmp, { flags, start: f.outStart });
    f.out = out;
    out.once('open', () => { f.ownsTemp = true; });
    out.once('finish', () => {
      try { f.completedIdentity = statIdentity(fs.fstatSync(out.fd)); }
      catch { /* placement requires a completed source */ }
    });
    out.on('error', (e) => {
      if (f.out !== out) return;
      if (f.batch) this._batchFail(f, e.message);
      else this._finish(f, false, e.message);
    });
    out.once('close', () => { if (f.out === out && f.removed && !f.placing && !f.keepStage) removeTemp(f); });
    return true;
  }

  // The Mac's left button came up on this PC: decide the folder once, place what's complete.
  async onRelease() {
    if (!this.files.size || this.target) return;
    const drag = this.drag;
    const r = await fm.at(this.helper);
    if (this.drag !== drag || !this.files.size || this.target) return;
    const folder = (r && r.folder) || '';
    this.target = folder && fs.existsSync(folder) ? folder : receivedDir(this.settings, app.getPath('downloads'));
    this.revealed = this.target === folder; // dropped on a folder that's on screen: nothing to show
    for (const f of this.files.values()) if (f.complete) this._place(f);
  }

  async _place(f) {
    if (this.files.get(f.id) !== f || f.placing) return;
    f.placing = true;
    const dest = uniquePath(this.target, f.name, reservedPaths);
    reservedPaths.add(dest);
    try {
      const receipt = await placeFile(f, dest);
      if (this.files.get(f.id) !== f) return removePlaced(dest, receipt);
      if (!sameFile(receipt, placedIdentity(dest))) throw new Error('The received file moved during placement');
      this._finish(f, true, dest, receipt);
      if (!this.revealed) { this.revealed = true; shell.showItemInFolder(dest); }
    } catch (e) {
      this._finish(f, false, e.message);
    } finally {
      if (f.removed) removeTemp(f);
      reservedPaths.delete(dest);
    }
  }

  _finish(f, ok, pathOrError, receipt = null) {
    if (this.files.get(f.id) !== f) return;
    this._drop(f.id, false);
    this.link.send(ok ? { t: T.FILE_DONE, id: f.id, ok: true, path: pathOrError } : { t: T.FILE_DONE, id: f.id, ok: false, error: pathOrError });
    this.last = { name: f.name, ok, text: ok ? 'Saved to ' + path.dirname(pathOrError) : pathOrError, at: Date.now() };
    this._remember({ name: f.name, path: ok ? pathOrError : '', ok, receipt });
    this.onChange();
  }

  _drop(id, notify = true) {
    const f = this.files.get(id);
    if (!f) return;
    this.files.delete(id);
    f.removed = true;
    f.out?.destroy();
    if (!f.placing) removeTemp(f);
    if (!this.files.size) this.target = null;
    if (notify) this.onChange();
  }

  // ---- Send files / paste batches ----

  // This computer pressed paste: the files of that batch go to `dir`. bytes: the batch's size from
  // fclip.offer, for the progress popup. reveal: show them afterwards (not when `dir` is the file
  // manager window in front, where they appear anyway).
  // Photo backup asked the phone for one file (shared/photo-backup.js): it goes straight into `dir`,
  // without a window, Recent or a notification, and onBackup({batch, ok, placed}) tells it.
  // route {deviceId, conn} is the asking phone's authenticated connection: an offer is taken only
  // over it, and its bytes go only to onBackupProgress while it is still the live one.
  expectBackup(batch, dir, route) {
    const deviceId = route && typeof route.deviceId === 'string' ? route.deviceId : '';
    const conn = route && route.conn;
    // No named owner: nothing is registered, so no offer can be taken without one.
    if (typeof batch !== 'string' || !batch || !deviceId || !conn) return false;
    const e = { dir, bytes: 0, backup: true, deviceId, conn };
    this.expected.set(batch, e);
    setTimeout(() => { if (this.expected.get(batch) === e) this.expected.delete(batch); }, 10 * 60 * 1000).unref();
    return true;
  }

  // Withdraw exactly this Photo backup request, pending or in flight (Stop, disable, timeout).
  // True when something was withdrawn. The caller owns the batch id, so nothing is guessed.
  retireBackup(batch) {
    if (typeof batch !== 'string' || !batch) return false;
    let retired = false;
    const e = this.expected.get(batch);
    if (e && e.backup) { this.expected.delete(batch); retired = true; }
    const b = this.batches.get(batch);
    if (b && b.kind === 'backup') {
      this._retireBatch(batch, b);
      for (const f of [...this.bfiles.values()]) if (f.batch === batch) this._batchFail(f, null);
      retired = true;
    }
    return retired;
  }

  // The socket the link sends on now. Linux Mesh names the authenticated physical socket
  // screenSocket(); Direct and the rest name it outbound().
  _linkSocket() {
    const l = this.link;
    if (!l) return null;
    if (typeof l.screenSocket === 'function') return l.screenSocket();
    if (typeof l.outbound === 'function') return l.outbound();
    return null;
  }

  // The authenticated device on this connection: the message's session when it carries one,
  // else the link's current session. Never a name, and never empty for a backup.
  _deviceId(ws) {
    const ctx = ws && ws.ctx;
    const id = (ctx && typeof ctx.deviceId === 'string' && ctx.deviceId) ||
      (this.link && this.link.current && typeof this.link.current.deviceId === 'string' && this.link.current.deviceId) ||
      (this.link && typeof this.link.id === 'string' ? this.link.id : '');
    return id || '';
  }

  // The socket a message arrived on: the ingress socket when the transport gives it, else the
  // link's current one (the fx2 progress path has no message).
  _ingress(ws) {
    return ws || this._linkSocket();
  }

  // Photo backup's bytes: only its live batch, over the connection it was accepted on. Its own
  // slot keeps the receiving popup and its notice out of it.
  _backupProgress(b) {
    if (!this.onBackupProgress || this.batches.get(b.batch) !== b) return;
    if (!b.route || this._linkSocket() !== b.route) return; // the route changed
    this.onBackupProgress(b);
  }

  // Files of the person's own moving now (Photo backup waits for them).
  busy() {
    return this.files.size > 0 || [...this.batches.values()].some((b) => b.kind !== 'backup');
  }

  expectBatch(batch, dir, bytes = 0, reveal = false) {
    const expected = { dir, bytes, reveal };
    this.expected.set(batch, expected);
    setTimeout(() => { if (this.expected.get(batch) === expected) this.expected.delete(batch); }, 10 * 60 * 1000).unref();
  }

  _offerBatch(m, refuse, ws) {
    const size = Number(m.size);
    const count = Number(m.count);
    if (typeof m.batch !== 'string' || !m.batch || !Number.isInteger(count) || count < 1) return refuse('bad_message');
    if (m.drop === 'backup' && count !== 1) return refuse('bad_message'); // one file per Photo backup request
    if (!(size >= 0) || size > P.FILE_MAX_BYTES) return refuse('too_big');
    const retired = this.cancelledBatches.get(m.batch);
    const rel = safeRel(m.rel || m.name);
    if (!rel) return refuse('bad_message');
    let b = this.batches.get(m.batch);
    if (receiveHistory.refuses(retired, b, m.id)) return refuse('not_allowed');
    if (!b) {
      const pasted = (m.drop === 'paste' || m.drop === 'rezume' || m.drop === 'backup') && this.expected.get(m.batch);
      if (retired && retired.kind !== m.drop) return refuse('not_allowed');
      if ((m.drop === 'paste' || m.drop === 'rezume') && !pasted) return refuse('not_allowed'); // we never asked for it
      if (m.drop === 'backup') {
        // Only the one file Photo backup asked for, on the exact owner route: the asking
        // phone's authenticated device and the socket it asked over. No route or no identity
        // means no receiver (fail closed), never a fallback to another device.
        if (!(pasted && pasted.backup && pasted.deviceId && pasted.conn)) return refuse('not_allowed');
        if (this._deviceId(ws) !== pasted.deviceId) return refuse('not_allowed');
        if (this._ingress(ws) !== pasted.conn) return refuse('not_allowed');
      }
      if (m.drop !== 'backup' && pasted && pasted.backup) return refuse('not_allowed');
      if (m.drop === 'send' && !this._accepts() && !(Date.now() < this.askedUntil)) return refuse('not_allowed');
      // total: the whole batch's bytes (file.offer `bytes`, or what fclip.offer said); 0 = unknown.
      const total = Number(m.bytes) > 0 ? Number(m.bytes) : pasted ? pasted.bytes : 0;
      const from = ws?.ctx?.deviceId || this.link.id;
      const saved = m.drop === 'send' && typeof m.cont === 'string' ? this.kept.get(m.cont) : null; // the rest of an earlier one
      // A Direct guest without a device id can reuse the folder. propose() still requires an id to reuse bytes.
      const was = saved && saved.from === from ? saved : null;
      // A phone's batch for another device of the mesh (shared/files-relay.js): into a folder of its own, passed on.
      const relay = m.drop === 'send' && !was && typeof m.to === 'string' && m.to && this.relayDir ? this.relayDir(m.to.slice(0, 64), m.batch) : '';
      b = { batch: m.batch, ids: new Set(), conn: ws || null, from, kind: m.drop, to: relay ? m.to.slice(0, 64) : '', dir: relay || (was ? was.dir : pasted ? pasted.dir : receivedDir(this.settings, app.getPath('downloads'))), reveal: pasted ? pasted.reveal : true, count, done: 0, ok: 0, tops: was ? was.tops : new Map(), placed: was ? was.placed : [], receipts: was?.receipts || new Map(), reserved: new Set(), paths: new Set(), folders: new Map(), cont: was ? m.cont : '', previous: was, total, got: 0, at: Date.now() };
      this.batches.set(m.batch, b);
      if (m.drop === 'backup') { b.route = pasted.conn; b.from = pasted.deviceId; } // the owner it was accepted from
      if (pasted) this.expected.delete(m.batch);
    }
    if (b.kind !== m.drop || b.ids.has(m.id)) return refuse('bad_message');
    if (b.kind === 'backup' && b.ids.size >= b.count) return refuse('bad_message'); // one file per request
    b.ids.add(m.id);
    if (ws && b.conn !== ws) b.conn = null;
    const segs = rel.split('/');
    // The rest of a paused or cut-off batch resends only files that never arrived, so a file of its
    // own name here now is another one (sent meanwhile): this one gets a new name, nothing is replaced.
    if (b.cont && segs.length === 1 && b.tops.has(segs[0]) && !b.previous?.files?.has(rel)) {
      const old = path.join(b.dir, b.tops.get(segs[0]));
      if (fs.existsSync(old) || reservedPaths.has(old)) { b.tops.delete(segs[0]); const i = b.placed.indexOf(old); if (i >= 0) b.placed.splice(i, 1); }
    }
    if (!b.tops.has(segs[0])) { // "Photos 2" when Photos is already there
      const top = uniquePath(b.dir, segs[0], reservedPaths);
      b.tops.set(segs[0], path.basename(top));
      b.placed.push(top);
    }
    const top = path.join(b.dir, b.tops.get(segs[0]));
    if (!fs.existsSync(top) && !reservedPaths.has(top)) {
      reservedPaths.add(top);
      b.reserved.add(top);
    }
    const final = path.join(top, ...segs.slice(1));
    if (b.paths.has(final)) { this._batchStep(m.batch, false); return refuse('bad_message'); }
    b.paths.add(final);
    const rec = b.previous?.files?.get(rel) || null;
    const resume = rec && rec.final === final ? propose(rec, { from: b.from, rel, size }) : null;
    let tmp;
    if (resume) {
      b.previous.files.delete(rel);
      rec.used = true;
      tmp = rec.tmp;
    } else {
      if (rec) { b.previous.files.delete(rel); this._dropRecord(rec); }
      tmp = path.join(path.dirname(final), '.' + P.randomHex(16) + '.macshare-part');
    }
    let folder;
    try {
      fs.mkdirSync(path.dirname(tmp), { recursive: true });
      if (top !== final) {
        if (!b.folders.has(top)) b.folders.set(top, b.receipts.has(top) ? b.receipts.get(top) : fileIdentity(top));
        folder = b.folders.get(top);
      }
    } catch (e) {
      this._batchStep(m.batch, false);
      return refuse('not_allowed');
    }
    // The Mac offers a whole folder at once: the file is opened with its first chunk.
    const f = { id: m.id, batch: m.batch, rel, name: segs[segs.length - 1], size, final, tmp, top, folder, got: 0, seq: 0, hash: (resume && rec.hash) || crypto.createHash('sha256'), out: null, done: false };
    if (resume) Object.assign(f, { proposed: resume, expectedOff: rec.off });
    this.bfiles.set(m.id, f);
    this.link.send({ t: T.FILE_ACCEPT, id: m.id, ...(resume ? { resume } : {}) });
    this.onChange();
  }

  _batchEnd(f, m) {
    if (f.done) return;
    f.done = true;
    if (!f.out && !this._open(f)) return; // an empty file
    const owner = this.batches.get(f.batch);
    const route = owner && owner.kind === 'backup' ? owner.route : null; // a backup is placed only on its owner socket
    f.out.once('close', async () => {
      if (this.bfiles.get(f.id) !== f) return;
      const got = f.fx2 ? f.got : (f.base || 0) + f.got;
      if (got !== f.size) return this._batchFail(f, 'size mismatch');
      if (!f.verified && f.hash.digest('hex') !== m.sha256) return this._batchFail(f, 'checksum mismatch');
      const batch = this.batches.get(f.batch);
      if (!batch) return this._batchFail(f, null); // retired before placement
      if (route && this._linkSocket() !== route) return this._batchFail(f, null); // the route changed before placement
      f.placing = true;
      try {
        const receipt = await placeFile(f, f.final);
        if (this.bfiles.get(f.id) !== f || this.batches.get(f.batch) !== batch) {
          removePlaced(f.final, receipt);
          return this._batchFail(f, null);
        }
        if (route && this._linkSocket() !== route) {
          removePlaced(f.final, receipt);
          return this._batchFail(f, null);
        }
        if (!sameFile(receipt, placedIdentity(f.final))) throw new Error('The received file moved during placement');
        if (!batch.receipts.has(f.top)) {
          batch.receipts.set(f.top, f.top === f.final ? receipt : (sameFile(f.folder, fileIdentity(f.top)) ? f.folder : null));
        }
      } catch (e) {
        return this._batchFail(f, e.message);
      } finally {
        f.placing = false;
        if (f.removed) removeTemp(f);
      }
      this.bfiles.delete(f.id);
      this.link.send({ t: T.FILE_DONE, id: f.id, ok: true, path: f.final });
      this._batchStep(f.batch, true);
    });
    f.out.end();
  }

  _retireBatch(batch, b) {
    this.batches.delete(batch);
    for (const top of b.reserved) reservedPaths.delete(top);
  }

  // A Send files batch not finished: its folders, for the rest. records: rel -> what a continuation
  // may skip (partial files still on disk).
  _keep(batch, b, records = null) {
    if (b.kind !== 'send' || b.saved) return;
    const files = new Map(b.previous?.files || []);
    for (const [rel, rec] of records || []) files.set(rel, rec);
    b.saved = { from: b.from, dir: b.dir, tops: b.tops, placed: b.placed, receipts: b.receipts, files, at: Date.now() };
    this.kept.set(b.cont || batch, b.saved);
    for (const [k, v] of this.kept) if (this.kept.size > 20 || Date.now() - v.at > 7 * 86400000) this._dropKept(k);
  }

  // Forget a kept batch: its kept partial files go too (they are in memory only).
  _dropKept(key) {
    const v = this.kept.get(key);
    if (!v) return;
    this.kept.delete(key);
    for (const rec of v.files?.values() || []) this._dropRecord(rec);
  }

  _dropRecord(rec) {
    if (!rec || rec.used) return;
    rec.used = true;
    try { fs.rmSync(rec.tmp, { force: true }); } catch (_) { /* gone */ }
  }

  // A file of a batch that got bytes but did not finish: its complete leading ranges, hashed from
  // what is on disk. The tmp stays for the continuation.
  _partialRecord(f, b) {
    if (!f || f.done || !f.tmp || f.keepStage) return null;
    // fx2 truncates the tmp to its full size up front: its length says nothing. The engine's
    // per-range hashes are what actually arrived.
    const fx2Hashes = f.fx2 && Array.isArray(f.rangeHashes) ? f.rangeHashes : null;
    if (!(f.got > 0) && !(fx2Hashes && fx2Hashes.some((h) => typeof h === 'string'))) return null;
    const ranges = plan(f.size);
    let fd = null, len = 0, own = false;
    try {
      if (f.out && f.out.fd !== undefined) { fd = f.out.fd; len = fs.fstatSync(fd).size; }
      else { fd = fs.openSync(f.tmp, 'r'); own = true; len = fs.fstatSync(fd).size; }
    } catch (_) { return null; }
    const hashes = [];
    const whole = crypto.createHash('sha256');
    const buf = Buffer.allocUnsafe(1024 * 1024);
    let k = 0;
    try {
      while (k < ranges.length && (fx2Hashes ? typeof fx2Hashes[k] === 'string' : ranges[k].off + ranges[k].len <= len)) {
        const r = ranges[k];
        const h = crypto.createHash('sha256');
        let left = r.len, pos = r.off;
        while (left > 0) {
          const n = fs.readSync(fd, buf, 0, Math.min(buf.length, left), pos);
          if (!n) break;
          h.update(buf.subarray(0, n));
          whole.update(buf.subarray(0, n));
          pos += n; left -= n;
        }
        if (left) break;
        hashes.push(fx2Hashes ? fx2Hashes[k] : h.digest('hex'));
        k++;
      }
    } catch (_) { return null; } finally { if (own) try { fs.closeSync(fd); } catch (_) {} }
    if (!k || k >= ranges.length) return null;
    return { rel: f.rel, from: b.from, size: f.size, k, hashes, off: ranges[k].off, tmp: f.tmp, final: f.final, hash: whole, at: Date.now() };
  }

  _collectPartials(b) {
    const records = new Map();
    for (const f of this.bfiles.values()) {
      if (f.batch !== b.batch) continue;
      const rec = this._partialRecord(f, b);
      if (!rec) continue;
      f.keepStage = true;
      records.set(rec.rel, rec);
    }
    return records;
  }

  // file.resume: the sender checked what we proposed and starts at off. Anything else (another
  // offset, or the first byte without it) restarts the file from 0.
  _resume(m, ws) {
    const f = this.bfiles.get(m.id) || this.files.get(m.id);
    if (!f || !f.proposed || f.checked) return; // the first byte already decided
    const b = f.batch && this.batches.get(f.batch);
    if (b && b.conn && ws !== b.conn) return; // only the connection that holds the transfer
    const ok = Number(m.off) === f.expectedOff;
    if (ok) {
      f.have = f.proposed;
      f.resumeOk = true;
      f.base = f.expectedOff;
    } else {
      this._restart(f);
    }
    for (const wake of f.resumeWaiters?.splice(0) || []) wake(ok);
  }

  // Drop a partial the sender did not resume (or resumed at another offset): the file starts at 0.
  _restart(f) {
    f.base = 0;
    f.have = null;
    f.resumeOk = false;
    f.hash = crypto.createHash('sha256');
    try { fs.truncateSync(f.tmp, 0); } catch (_) { /* not there yet */ }
  }

  // file.cancel {pause}: the batch ends here without a files.done (the sender let it go), its
  // folders kept; the files on their way are dropped by the caller.
  _paused(batch) {
    const b = this.batches.get(batch);
    if (!b) return;
    const records = this._collectPartials(b);
    this._retireBatch(batch, b);
    this._keep(batch, b, records);
    for (const f of this.bfiles.values()) if (f.batch === batch) this._batchFail(f, null);
    this.onBatchStopped?.(b);
    this.last = { name: b.placed.length === 1 ? path.basename(b.placed[0]) : b.placed.length + ' items', ok: true, text: 'Paused', at: Date.now() };
    const first = b.placed.find((p) => b.receipts.has(p));
    if (b.ok > 0 && first) this._remember({ name: this.last.name, path: first, receipt: b.receipts.get(first), from: b.from, ok: true, files: b.placed.length });
    this.onChange();
  }

  // error null: cancelled or disconnected (nothing to tell the sender).
  _batchFail(f, error) {
    if (this.bfiles.get(f.id) !== f) return;
    this.bfiles.delete(f.id);
    f.removed = true;
    f.out?.destroy();
    if (!f.placing && !f.keepStage) removeTemp(f);
    if (error) this.link.send({ t: T.FILE_DONE, id: f.id, ok: false, error });
    this._batchStep(f.batch, false);
  }

  // A batch file finished (or failed); after the last one: files.done, show them, popup.
  _batchStep(batch, ok) {
    const b = this.batches.get(batch);
    if (!b) return;
    b.done++;
    if (ok) b.ok++;
    if (b.done < b.count) return this.onChange();
    this._retireBatch(batch, b);
    if (b.ok < b.count) this._keep(batch, b);
    else if (b.cont) this._dropKept(b.cont);
    this.link.send({ t: T.FILES_DONE, batch, ok: b.ok === b.count, where: b.dir, files: b.ok });
    if (b.kind === 'backup') { if (this.onBackup) this.onBackup({ batch, ok: b.ok === b.count, placed: b.placed }); return this.onChange(); } // quiet: Photo backup files it
    const name = b.placed.length === 1 ? path.basename(b.placed[0]) : b.placed.length + ' items';
    this.last = { name, ok: b.ok > 0, text: b.ok === b.count ? 'Saved to ' + b.dir : (b.count - b.ok) + ' of ' + b.count + ' failed', at: Date.now() };
    const first = b.placed.find((p) => b.receipts.has(p));
    if (b.ok > 0 && first) this._remember({ name, path: first, receipt: b.receipts.get(first), from: b.from, ok: true, files: b.placed.length });
    else this._remember({ name, ok: false });
    if (b.ok && b.reveal && !b.to) fm.showItems(b.placed);
    // Files › Put received files on the clipboard: Send files and shares, ready for Ctrl+V.
    if (b.ok && !b.to && b.kind === 'send' && this.settings.files.clipReceived) require('../shared/pastefiles.js').toClipboard(b.placed).catch(() => {});
    if (this.onBatch) this.onBatch({ batch, conn: b.conn, from: b.from, kind: b.kind, files: b.ok, count: b.count, ok: b.ok === b.count, placed: b.placed, receipt: b.receipts.get(b.placed[0]), to: b.to });
    this.onChange();
  }

  // Newest first. Activity indexes this list. Never written to disk.
  _remember(r) {
    const name = typeof r.name === 'string' ? r.name : '';
    const filePath = r.ok !== false && typeof r.path === 'string' ? r.path : '';
    if (!name && !filePath) return;
    const files = typeof r.files === 'number' && r.files > 1 ? Math.round(r.files) : 0;
    const row = { revealId: crypto.randomUUID(), name, path: filePath, at: Date.now(), ok: r.ok !== false, from: r.from || this.link.id, ...(files > 1 ? { files } : {}) };
    Object.defineProperty(row, 'receipt', { value: r.receipt || null });
    this.recent.unshift(row);
    if (this.recent.length > 30) this.recent.length = 30;
  }

  clearRecent() {
    this.recent.length = 0;
  }

  // Resolve the row here and recheck the file identity before handing its path to the system.
  reveal(index) {
    if (typeof index === 'string') index = this.recent.findIndex((r) => r.revealId === index);
    if (typeof index !== 'number' || !Number.isInteger(index) || index < 0 || index >= this.recent.length) return;
    const r = this.recent[index];
    if (!r || r.ok === false || typeof r.path !== 'string' || !r.path) return;
    if (!sameFile(r.receipt, fileIdentity(r.path))) return;
    try {
      const { shell } = require('electron');
      if (shell && typeof shell.showItemInFolder === 'function') shell.showItemInFolder(r.path);
    } catch (_) {}
  }

  view() {
    let backup = 0; // Photo backup's files aren't shown
    for (const f of this.bfiles.values()) if ((this.batches.get(f.batch) || {}).kind === 'backup') backup++;
    return { receiving: this.files.size + this.bfiles.size - backup, last: this.last };
  }
}

// A plain base name: no folders, no characters Windows forbids (the other side may be a PC), no reserved device names.
function safeName(name) {
  let n = path.basename(String(name || 'file')).replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').replace(/[. ]+$/, '');
  if (!n || /^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i.test(n)) n = '_' + (n || 'file');
  return n.slice(0, 200);
}

function removeTemp(f) {
  if (f.ownsTemp) try { fs.unlinkSync(f.tmp); } catch { /* already removed */ }
}

// "Photos/2024/a.jpg" → safe Windows segments joined by '/', or null (.., empty, too deep).
function safeRel(rel) {
  if (typeof rel !== 'string' || !rel || rel.length > 4000) return null;
  const segs = rel.split('/');
  if (segs.length > 32) return null;
  const out = [];
  for (const s of segs) {
    if (!s || s === '.' || s === '..') return null;
    out.push(safeName(s));
  }
  return out.join('/');
}

// "name.txt" → "name 2.txt", "name 3.txt"… if taken.
// reserved: paths other batches have taken but not finished yet.
function uniquePath(dir, name, reserved = new Set()) {
  const ext = path.extname(name);
  const base = name.slice(0, name.length - ext.length);
  let p = path.join(dir, name);
  for (let i = 2; fs.existsSync(p) || reserved.has(p); i++) p = path.join(dir, base + ' ' + i + ext);
  return p;
}

module.exports = FileRecv;
