// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Fast files v2 (docs/protocol.md, capability `fx2`): the engine. It moves file bytes, TLS and
// hashing off the app's main thread: it runs in an Electron utility process (shared/fx2.js starts it),
// or in the same process where there is none (plain node, the tests).
//
// It has its own HTTPS server on an ephemeral port with the session's identity; the guest pins it as
// it pins the session. Requests: PUT|GET /twindesk/fx2/<id>?i=&off=&len=&total=, the fx token in
// x-twindesk-fx. A file up to 8 MB goes as one range, a bigger one as 4 parallel ranges; the receiver
// writes each range at its offset and sizes ordinary targets up front. Each side hashes each
// range (SHA-256) while it streams; file.end carries the sender's, so nothing is read twice.
//
// Messages, main -> engine:
//   {op:'listen', tls}                                    -> {ev:'port', port} (0: none)
//   {op:'tokens', list, plain?}                            the fx tokens our server takes (plain: our plain server's)
//   {op:'plain', on}                                       our plain HTTP server (fxPlain) -> {ev:'plainPort', port}
//   {op:'serve', id, path, size}                           host: the guest GETs it
//   {op:'put', id, path, size, to}                         guest: PUT it (to: {host, port, fp, token, plain?})
//   {op:'pull', id, path, size, to}                        guest: GET it into path
//   {op:'target', id, path}                                host: answer to 'want' (path, guarded stage, or null)
//   {op:'cancel', id}, {op:'reset'}
// engine -> main:
//   {ev:'want', id, size}                                  host: a PUT came for a file not targeted yet
//   {ev:'bytes', id, dir, n}                               progress ('send' | 'recv')
//   {ev:'done', id, dir, hashes}                           every range through; hashes in range order
//   {ev:'failed', id, dir, early, message}                 early: no byte went (send it another way)
'use strict';

const http = require('http');
const https = require('https');
const fs = require('fs');
const crypto = require('crypto');
const { ownsStagedFile, checkStagedFile, writeStagedFile } = require('./staged-file.js');

const PATH = '/twindesk/fx2/';
const HEADER = 'x-twindesk-fx';
const ONE_RANGE_MAX = 8 * 1024 * 1024;
const RANGES = 4;
const ALIGN = 1024 * 1024;
const READ_BYTES = 1024 * 1024;
const WRITE_BYTES = 1024 * 1024; // gathered before a write at an offset
const IDLE_MS = 30000;
const REAP_MS = 10 * 60 * 1000; // a transfer or a served file nothing moved on for this long is dropped
const REAP_EVERY_MS = 60000;
const BYTES_MS = 50; // progress at most this often per file

// [{i, off, len}] for a file of `size` bytes (the same on both sides).
function plan(size) {
  size = Number(size) || 0;
  if (size <= ONE_RANGE_MAX) return [{ i: 0, off: 0, len: size }];
  const step = Math.ceil(size / RANGES / ALIGN) * ALIGN;
  const out = [];
  for (let off = 0, i = 0; off < size; off += step, i++) out.push({ i, off, len: Math.min(step, size - off) });
  return out;
}

const same = (a, b) => {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};

const countKey = (id, dir) => `${id}\0${dir}`;
const normFp = (fp) => String(fp || '').replace(/:/g, '').toLowerCase();

// The hashes a resumed file already has: complete leading ranges, at most all but the last (a whole
// file is not a transfer). Anything else means none.
const haveOf = (have, n) => (Array.isArray(have) ? have.slice(0, Math.max(0, n - 1)).filter((h) => typeof h === 'string') : []);

function early(message) {
  const e = new Error(message);
  e.early = true;
  return e;
}

// Writes into a file at offsets: one fd per file, writes gathered to WRITE_BYTES, the source paused
// while one is on its way.
class RangeWriter {
  constructor(fd, off, len, src, stage) {
    Object.assign(this, { fd, pos: off, left: len, src, stage, parts: [], size: 0, busy: false, err: null, got: 0 });
    this.hash = crypto.createHash('sha256');
    this.waiters = [];
  }

  // A buffer from the network: false when it's more than the range.
  push(b) {
    if (b.length > this.left - this.size) return false;
    this.hash.update(b);
    this.parts.push(b);
    this.size += b.length;
    if (this.size >= WRITE_BYTES) this._write();
    return true;
  }

  _write() {
    if (this.busy || !this.size || this.err) return;
    const buf = this.parts.length === 1 ? this.parts[0] : Buffer.concat(this.parts, this.size);
    this.parts = [];
    this.size = 0;
    this.busy = true;
    if (this.src) this.src.pause();
    const pos = this.pos;
    this.pos += buf.length;
    this.left -= buf.length;
    const complete = (err) => {
      this.busy = false;
      if (err) this.err = err;
      this.got += buf.length;
      if (this.src && !this.err) this.src.resume();
      if (this.size >= WRITE_BYTES) this._write();
      else if (!this.busy) for (const w of this.waiters.splice(0)) w();
    };
    if (this.stage) {
      let error;
      try { writeStagedFile(this.stage, this.fd, buf, pos); }
      catch (e) { error = e; }
      complete(error);
      return;
    }
    const go = (from) => fs.write(this.fd, buf, from, buf.length - from, pos + from, (err, n) => {
      if (!err && from + n < buf.length) return go(from + n);
      complete(err);
    });
    go(0);
  }

  // Everything written: resolves with the range's hash (rejects on a write error or a short range).
  finish() {
    return new Promise((resolve, reject) => {
      const check = () => {
        if (this.err) return reject(this.err);
        if (this.size) return this._write();
        if (this.busy) return;
        if (this.left !== 0) return reject(new Error('size mismatch'));
        resolve(this.hash.digest('hex'));
      };
      this.waiters.push(check);
      check();
    });
  }
}

class Engine {
  constructor(post) {
    this.post = post;
    this.server = null;
    this.port = 0;
    this.tokens = [];
    this.plainServer = null; // fxPlain (shared/fastfile.js): plain HTTP, its own tokens
    this.plainPort = 0;
    this.plainTokens = [];
    this.serving = new Map(); // id -> {path, size, ranges, hashes, left, reqs}
    this.incoming = new Map(); // id -> {size, path|null (waiting), fd, ranges, hashes, left, queue, reqs}
    this.outgoing = new Map(); // id -> {reqs, done}
    this.pulls = new Map(); // id -> {reqs, done}
    this.counts = new Map(); // id\0dir -> bytes not told yet
    this.countTimer = null;
    this.reaper = null; // runs only while something is incoming or served (_arm), so an idle engine never wakes
    this.agent = this._agent();
    this.plainAgent = new http.Agent({ keepAlive: true, maxSockets: 32 });
  }

  _agent() {
    return new https.Agent({ keepAlive: true, maxSockets: 32, rejectUnauthorized: false, maxCachedSessions: 0 });
  }

  handle(m) {
    try {
      switch (m && m.op) {
        case 'listen': return this._listen(m.tls, m.port);
        case 'tokens':
          this.tokens = Array.isArray(m.list) ? m.list.filter((t) => typeof t === 'string' && t) : [];
          this.plainTokens = Array.isArray(m.plain) ? m.plain.filter((t) => typeof t === 'string' && t) : [];
          return;
        case 'plain': return this._plain(!!m.on, m.port);
        case 'serve': return this._serve(m);
        case 'put': return this._put(m);
        case 'pull': return this._pull(m);
        case 'target': return this._target(m.id, m.path, m.have);
        case 'cancel': return this._cancel(m.id, 'Cancelled');
        case 'reset': return this._reset();
      }
    } catch (e) {
      if (m && m.id) this._failed(m.id, m.op === 'pull' || m.op === 'target' ? 'recv' : 'send', e);
    }
  }

  // ---- the server (as the host) ----

  // want: the port to take again (the engine restarted: the other side still has it), else any.
  _listen(tls, want = 0) {
    if (this.server) return this.post({ ev: 'port', port: this.port });
    const opts = {};
    for (const k of ['key', 'cert', 'pfx', 'ca']) if (tls && tls[k]) opts[k] = typeof tls[k] === 'string' ? tls[k] : Buffer.from(tls[k]);
    if (tls && tls.passphrase) opts.passphrase = tls.passphrase;
    let s;
    try { s = https.createServer(opts, (req, res) => this._request(req, res)); } catch (e) {
      console.warn(`[fx2] no server: ${e.message}`);
      return this.post({ ev: 'port', port: 0 });
    }
    let tryPort = Number.isInteger(want) && want > 0 && want < 65536 ? want : 0;
    s.on('error', (e) => {
      if (tryPort && !this.port && e.code === 'EADDRINUSE') { tryPort = 0; return s.listen(0, '0.0.0.0'); } // taken: any port
      console.warn(`[fx2] server: ${e.code || e.message}`);
      if (!this.port) this.post({ ev: 'port', port: 0 });
    });
    s.keepAliveTimeout = 60000;
    s.requestTimeout = 0; // not Node's 5-min cap on a whole request: a big upload outlasts it; idle timeouts catch stalls
    s.on('listening', () => {
      this.server = s;
      this.port = s.address().port;
      this.post({ ev: 'port', port: this.port });
    });
    s.listen(tryPort, '0.0.0.0');
  }

  // Unencrypted file transfers (fxPlain): a plain HTTP server beside the HTTPS one, its own tokens.
  _plain(on, want = 0) {
    if (!on) {
      if (this.plainServer) this.plainServer.close();
      this.plainServer = null;
      this.plainPort = 0;
      this.plainTokens = [];
      return this.post({ ev: 'plainPort', port: 0 });
    }
    if (this.plainServer) return this.post({ ev: 'plainPort', port: this.plainPort });
    const s = http.createServer((req, res) => this._request(req, res, true));
    this.plainServer = s;
    s.keepAliveTimeout = 60000;
    s.requestTimeout = 0; // not Node's 5-min cap on a whole request: a big upload outlasts it; idle timeouts catch stalls
    let tryPort = Number.isInteger(want) && want > 0 && want < 65536 ? want : 0;
    s.on('error', (e) => {
      if (tryPort && !this.plainPort && e.code === 'EADDRINUSE') { tryPort = 0; return s.listen(0, '0.0.0.0'); }
      console.warn(`[fx2] plain server: ${e.code || e.message}`);
    });
    s.listen(tryPort, '0.0.0.0', () => {
      if (this.plainServer !== s) return s.close();
      this.plainPort = s.address().port;
      this.post({ ev: 'plainPort', port: this.plainPort });
    });
  }

  _request(req, res, plain = false) {
    const fail = (code) => { res.writeHead(code); res.end(); };
    if (!req.url.startsWith(PATH)) return fail(404);
    if (!(plain ? this.plainTokens : this.tokens).some((t) => same(req.headers[HEADER], t))) return fail(403);
    let url;
    try { url = new URL(req.url, 'https://x'); } catch (_) { return fail(400); }
    let id;
    try { id = decodeURIComponent(url.pathname.slice(PATH.length)); } catch (_) { id = ''; }
    const q = (k) => Number(url.searchParams.get(k));
    const r = { i: q('i'), off: q('off'), len: q('len'), total: q('total') };
    if (!id || id.length > 100 || !Object.values(r).every(Number.isSafeInteger)) return fail(400);
    const want = plan(r.total)[r.i];
    if (!want || want.off !== r.off || want.len !== r.len) return fail(400);
    req.setTimeout(IDLE_MS, () => req.destroy());
    if (req.method === 'GET') return this._get(id, r, req, res);
    if (req.method === 'PUT') return this._putIn(id, r, req, res);
    return fail(405);
  }

  // GET: a range of a file we serve.
  _get(id, r, req, res) {
    const s = this.serving.get(id);
    if (!s || s.size !== r.total || s.hashes[r.i] !== undefined || s.busy.has(r.i)) {
      res.writeHead(404);
      return res.end();
    }
    s.busy.add(r.i);
    s.touched = Date.now();
    const hash = crypto.createHash('sha256');
    const rs = r.len ? fs.createReadStream(s.path, { start: r.off, end: r.off + r.len - 1, highWaterMark: READ_BYTES }) : null;
    s.reqs.add(res);
    res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': r.len });
    const gone = (e) => {
      if (this.serving.get(id) !== s) return;
      if (rs) rs.destroy();
      this._failed(id, 'send', e || new Error('the transfer stopped'), s.sent === 0);
    };
    res.on('close', () => { if (!res.writableFinished) gone(); });
    res.on('error', gone);
    res.on('finish', () => {
      if (this.serving.get(id) !== s) return;
      s.reqs.delete(res);
      s.hashes[r.i] = hash.digest('hex');
      if (--s.left === 0) {
        this.serving.delete(id);
        this._flushCount(id, 'send');
        this.post({ ev: 'done', id, dir: 'send', hashes: s.hashes });
      }
    });
    if (!rs) return res.end();
    const key = countKey(id, 'send');
    rs.on('error', gone);
    rs.on('data', (b) => { hash.update(b); s.sent += b.length; s.touched = Date.now(); this._count(key, b.length); });
    rs.pipe(res);
  }

  _serve(m) {
    const ranges = plan(m.size);
    const have = haveOf(m.have, ranges.length);
    const hashes = new Array(ranges.length);
    for (let i = 0; i < have.length; i++) hashes[i] = have[i];
    this.serving.set(m.id, { path: m.path, size: Number(m.size), hashes, left: ranges.length - have.length, busy: new Set(), reqs: new Set(), sent: 0, touched: Date.now() });
    this._arm();
  }

  // PUT: a range of a file the guest sends us. The first one asks main where it goes ('want').
  _putIn(id, r, req, res) {
    let f = this.incoming.get(id);
    if (!f) {
      const ranges = plan(r.total);
      f = { size: r.total, path: undefined, fd: null, hashes: new Array(ranges.length), left: ranges.length, queue: [], reqs: new Set(), busy: new Set(), got: 0, touched: Date.now() };
      this.incoming.set(id, f);
      this._arm();
      this.post({ ev: 'want', id, size: r.total });
    }
    if (f.size !== r.total || f.hashes[r.i] !== undefined || f.busy.has(r.i)) {
      res.writeHead(409);
      return res.end();
    }
    f.busy.add(r.i);
    f.touched = Date.now();
    req.pause();
    f.reqs.add(req);
    // A request that dies while it waits for 'target' frees its range, so a retry is not met by
    // 409s; when nothing of the file is left the file fails instead of wedging behind `incoming`.
    let taken = false;
    const go = () => {
      if (this.incoming.get(id) !== f || f.fd === null) {
        taken = true;
        if (!res.writableEnded && !res.destroyed) { res.writeHead(410); res.end(); }
        return;
      }
      if (f.hashes[r.i] !== undefined) {
        taken = true;
        f.reqs.delete(req);
        f.busy.delete(r.i);
        if (!res.writableEnded && !res.destroyed) { res.writeHead(409); res.end(); }
        req.resume();
        return;
      }
      if (req.destroyed) return drop();
      taken = true;
      this._takeRange(id, f, r, req, () => { res.writeHead(200); res.end(); }, (code) => { res.writeHead(code); res.end(); });
    };
    const drop = () => {
      if (taken || this.incoming.get(id) !== f || !f.reqs.delete(req)) return;
      f.busy.delete(r.i);
      const qi = f.queue.indexOf(go);
      if (qi !== -1) f.queue.splice(qi, 1);
      if (!f.reqs.size && !f.busy.size) this._failed(id, 'recv', new Error('the transfer stopped'), f.got === 0);
    };
    req.on('aborted', drop);
    req.on('close', drop);
    if (f.path === undefined) f.queue.push(go);
    else go();
  }

  _target(id, path, have) {
    const f = this.incoming.get(id);
    if (!f || f.path !== undefined) return;
    if (!path) {
      this.incoming.delete(id);
      for (const req of f.reqs) req.destroy();
      return;
    }
    // A guarded stage is one folder-sync file and is not a resume. An ordinary path may keep checked ranges.
    const stage = path && typeof path === 'object' ? path : null;
    const kept = stage ? [] : haveOf(have, f.hashes.length);
    try {
      if (stage) {
        checkStagedFile(stage);
        const fd = fs.openSync(stage.path, fs.constants.O_RDWR | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
        try {
          if (!ownsStagedFile(stage, fs.fstatSync(fd, { bigint: true }))) throw new Error('The staged file changed');
        } catch (e) {
          fs.closeSync(fd);
          throw e;
        }
        f.fd = fd;
        f.stage = stage;
      } else {
        f.fd = fs.openSync(path, fs.constants.O_RDWR | fs.constants.O_CREAT, 0o644);
        // A resumed file keeps the bytes already there; the skipped ranges are not asked for again.
        if (!kept.length) {
          fs.ftruncateSync(f.fd, 0); // a partial from a proposal we did not honour goes
          fs.ftruncateSync(f.fd, f.size);
        }
      }
    } catch (e) {
      // A moved guarded stage must fail the offer, even before its first range.
      return this._failed(id, 'recv', e, !stage);
    }
    if (!stage) {
      for (let i = 0; i < kept.length; i++) f.hashes[i] = kept[i];
      f.left -= kept.length;
    }
    f.path = stage ? stage.path : path;
    for (const go of f.queue.splice(0)) go();
  }

  // The body of a range (a PUT's or a GET response's) into the file at its offset.
  _takeRange(id, f, r, src, ok, refuse) {
    if (this.incoming.get(id) !== f && this.pulls.get(id) !== f) return refuse && refuse(410);
    const key = countKey(id, 'recv');
    const w = new RangeWriter(f.fd, r.off, r.len, src, f.stage);
    src.on('data', (b) => {
      if (!w.push(b)) {
        src.destroy();
        return this._failed(id, 'recv', new Error('more data than offered'));
      }
      if (f.stage && w.err) return this._failed(id, 'recv', w.err);
      f.got += b.length;
      f.touched = Date.now();
      this._count(key, b.length);
    });
    src.on('error', () => {});
    src.on('close', () => { if (!src.complete && !w.done) this._failed(id, 'recv', new Error('the transfer stopped'), f.got === 0); });
    src.on('end', () => {
      w.done = true;
      w.finish().then((hex) => {
        if (this.incoming.get(id) !== f && this.pulls.get(id) !== f) return;
        f.reqs.delete(src);
        f.hashes[r.i] = hex;
        // What actually arrived, per range: a partial's record is made from these, not from the
        // file's length (it was truncated to its full size up front).
        this.post({ ev: 'range', id, i: r.i, hash: hex });
        if (ok) ok();
        if (--f.left === 0) this._received(id, f);
      }, (e) => this._failed(id, 'recv', e));
    });
    src.resume();
  }

  _received(id, f) {
    if (this.incoming.get(id) === f) this.incoming.delete(id);
    if (this.pulls.get(id) === f) this.pulls.delete(id);
    try { fs.closeSync(f.fd); } catch (e) { return this.post({ ev: 'failed', id, dir: 'recv', early: false, message: e.message }); }
    f.fd = null;
    this._flushCount(id, 'recv');
    this.post({ ev: 'done', id, dir: 'recv', hashes: f.hashes });
  }

  // ---- the client (as the guest) ----

  _req(to, method, id, r, size) {
    return (to.plain ? http : https).request({
      host: to.host, port: to.port, method, agent: to.plain ? this.plainAgent : this.agent,
      path: `${PATH}${encodeURIComponent(id)}?i=${r.i}&off=${r.off}&len=${r.len}&total=${size}`,
      headers: { [HEADER]: to.token, ...(method === 'PUT' ? { 'content-type': 'application/octet-stream', 'content-length': r.len } : {}) },
    });
  }

  // Go once the socket is the host's (its fingerprint the paired one): nothing, not even the
  // token, is written before. plain (fxPlain): no certificate to pin, go at once.
  _pinned(req, fp, go, plain = false) {
    if (plain) return go();
    req.on('socket', (sock) => {
      const check = () => {
        const cert = sock.getPeerCertificate() || {};
        if (!fp || !cert.fingerprint256 || normFp(cert.fingerprint256) !== normFp(fp)) return req.destroy(early('not the paired computer'));
        go();
      };
      if ((sock.getPeerCertificate() || {}).fingerprint256) check();
      else sock.once('secureConnect', check);
    });
  }

  _put(m) {
    const ranges = plan(m.size);
    const have = haveOf(m.have, ranges.length);
    const o = { reqs: new Set(), hashes: new Array(ranges.length), left: ranges.length - have.length, sent: 0 };
    for (let i = 0; i < have.length; i++) o.hashes[i] = have[i];
    this.outgoing.set(m.id, o);
    const key = countKey(m.id, 'send');
    for (const r of ranges.slice(have.length)) {
      const req = this._req(m.to, 'PUT', m.id, r, m.size);
      o.reqs.add(req);
      const hash = crypto.createHash('sha256');
      req.setTimeout(IDLE_MS, () => req.destroy(new Error('stalled')));
      req.on('error', (e) => this.outgoing.get(m.id) === o && this._failed(m.id, 'send', o.sent ? e : early(e.message), !o.sent));
      req.on('response', (res) => {
        res.resume();
        res.on('end', () => {
          if (this.outgoing.get(m.id) !== o) return;
          if (res.statusCode !== 200) return this._failed(m.id, 'send', early(`HTTP ${res.statusCode}`), !o.sent);
          o.reqs.delete(req);
          o.hashes[r.i] = hash.digest('hex');
          if (--o.left === 0) {
            this.outgoing.delete(m.id);
            this._flushCount(m.id, 'send');
            this.post({ ev: 'done', id: m.id, dir: 'send', hashes: o.hashes });
          }
        });
      });
      this._pinned(req, m.to.fp, () => {
        if (this.outgoing.get(m.id) !== o) return;
        if (!r.len) return req.end();
        const rs = fs.createReadStream(m.path, { start: r.off, end: r.off + r.len - 1, highWaterMark: READ_BYTES });
        o.reqs.add(rs);
        rs.on('data', (b) => { hash.update(b); o.sent += b.length; this._count(key, b.length); });
        rs.on('error', (e) => { req.destroy(); this._failed(m.id, 'send', e); });
        rs.pipe(req);
      }, !!m.to.plain);
    }
  }

  _pull(m) {
    const ranges = plan(m.size);
    const have = haveOf(m.have, ranges.length);
    let fd;
    try {
      fd = fs.openSync(m.path, fs.constants.O_RDWR | fs.constants.O_CREAT, 0o644);
      if (!have.length) fs.ftruncateSync(fd, Number(m.size));
    } catch (e) {
      return this._failed(m.id, 'recv', early(e.message), true);
    }
    const f = { size: Number(m.size), path: m.path, fd, hashes: new Array(ranges.length), left: ranges.length - have.length, reqs: new Set(), got: 0 };
    for (let i = 0; i < have.length; i++) f.hashes[i] = have[i];
    this.pulls.set(m.id, f);
    for (const r of ranges.slice(have.length)) {
      const req = this._req(m.to, 'GET', m.id, r, m.size);
      f.reqs.add(req);
      req.setTimeout(IDLE_MS, () => req.destroy(new Error('stalled')));
      req.on('error', (e) => this.pulls.get(m.id) === f && this._failed(m.id, 'recv', e, f.got === 0));
      req.on('response', (res) => {
        if (this.pulls.get(m.id) !== f) return res.destroy();
        if (res.statusCode !== 200) {
          res.resume();
          return this._failed(m.id, 'recv', new Error(`HTTP ${res.statusCode}`), f.got === 0);
        }
        f.reqs.add(res);
        this._takeRange(m.id, f, r, res, null, null);
      });
      this._pinned(req, m.to.fp, () => { if (this.pulls.get(m.id) === f) req.end(); }, !!m.to.plain);
    }
  }

  // ---- the rest ----

  _count(k, n) {
    this.counts.set(k, (this.counts.get(k) || 0) + n);
    if (this.countTimer) return;
    this.countTimer = setTimeout(() => {
      this.countTimer = null;
      for (const [key, v] of this.counts) {
        const [i, d] = key.split('\0');
        this.post({ ev: 'bytes', id: i, dir: d, n: v });
      }
      this.counts.clear();
    }, BYTES_MS);
  }

  _flushCount(id, dir) {
    const k = countKey(id, dir);
    const v = this.counts.get(k);
    if (!v) return;
    this.counts.delete(k);
    this.post({ ev: 'bytes', id, dir, n: v });
  }

  // A transfer or a served file nothing has moved on for a while is dropped: a peer that goes
  // quiet mid-file otherwise leaves an open fd and a wedged id until 'reset'.
  _arm() {
    if (this.reaper) return;
    this.reaper = setInterval(() => this._reap(), REAP_EVERY_MS);
    this.reaper.unref();
  }

  _reap() {
    if (!this.incoming.size && !this.serving.size) { clearInterval(this.reaper); this.reaper = null; return; }
    const now = Date.now();
    for (const [id, f] of this.incoming)
      if (now - f.touched > REAP_MS) this._failed(id, 'recv', new Error('the transfer stalled'), f.got === 0);
    for (const [id, s] of this.serving)
      if (now - s.touched > REAP_MS) this._failed(id, 'send', new Error('the transfer stalled'), s.sent === 0);
  }

  // A file failed (once): everything of it stops; main hears why.
  _failed(id, dir, err, isEarly = false) {
    const had = this._stop(id, dir);
    if (!had) return;
    this.counts.delete(countKey(id, dir));
    this.post({ ev: 'failed', id, dir, early: !!(isEarly || (err && err.early)), message: (err && err.message) || 'failed' });
  }

  _stop(id, dir) {
    let had = false;
    const kill = (set) => { for (const x of set) try { x.destroy(); } catch (_) { /* gone */ } };
    if (dir !== 'recv') {
      const s = this.serving.get(id);
      if (s) { this.serving.delete(id); kill(s.reqs); had = true; }
      const o = this.outgoing.get(id);
      if (o) { this.outgoing.delete(id); kill(o.reqs); had = true; }
    }
    if (dir !== 'send') {
      for (const map of [this.incoming, this.pulls]) {
        const f = map.get(id);
        if (!f) continue;
        map.delete(id);
        kill(f.reqs);
        if (f.fd !== null && f.fd !== undefined) {
          const fd = f.fd;
          f.fd = null;
          if (f.stage) {
            // Guarded writes run synchronously, so no write can follow this cleanup.
            try { fs.ftruncateSync(fd, 0); } catch { /* the staging file may be gone */ }
            try { fs.closeSync(fd); } catch { /* closed */ }
          } else {
            setTimeout(() => { try { fs.closeSync(fd); } catch (_) { /* closed */ } }, 50); // after writes in flight
          }
        }
        had = true;
      }
    }
    return had;
  }

  _cancel(id) {
    this._stop(id, null);
    this.counts.delete(countKey(id, 'send'));
    this.counts.delete(countKey(id, 'recv'));
  }

  _reset() {
    for (const map of [this.serving, this.outgoing, this.incoming, this.pulls]) for (const id of [...map.keys()]) this._cancel(id);
    this.agent.destroy();
    this.agent = this._agent();
    this.plainAgent.destroy();
    this.plainAgent = new http.Agent({ keepAlive: true, maxSockets: 32 });
  }
}

// In a utility process (Electron) or a forked child (node): wire the engine to the parent.
if (require.main === module || process.parentPort) {
  const port = process.parentPort;
  if (port) {
    const engine = new Engine((m) => port.postMessage(m));
    port.on('message', (e) => engine.handle(e.data));
  } else if (process.send) {
    const engine = new Engine((m) => process.send(m));
    process.on('message', (m) => engine.handle(m));
    process.on('disconnect', () => process.exit(0));
  }
}

module.exports = { Engine, plan, PATH, HEADER };
