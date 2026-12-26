// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// ReZume's live documents (shared/rezume.js, setting `live`): the file itself, opened on the other
// computer and saved back here, instead of a copy. Between two computers only.
//   Sharing (here): share(path) serves that one file over WebDAV with TLS, the session's own
//   certificate (tls()), under a secret token as the URL's first segment. The volume shows only that
//   file and the files the app makes next to it while it saves (Word's ~$ lock file, its temporary
//   copy that is renamed over the original); nothing else of its folder is listed, read or written.
//   The system's own files (.DS_Store, ._*, desktop.ini, Thumbs.db) stay in memory. Everything shared
//   is stopped when the session ends (stop()).
//   Mounting (there): mount(info) reaches the first of the sharing computer's addresses that answers
//   with the certificate that came through the session (pinned: nothing else is trusted), puts a
//   plain-http proxy on 127.0.0.1 in front of it (the system's WebDAV clients want plain http) and
//   mounts that as phonedrive.js's mounter does (Finder, a drive letter through WebClient, GVFS).
//   Resolves to the file's path in the mounted volume. At most MAX_MOUNTS at once (the oldest goes);
//   all are unmounted with stop() and at shutdown.
// info (rz.done live): {port, token, volume, file, cert (DER, base64), hosts: [address]}
'use strict';

const fs = require('fs');
const os = require('os');
const net = require('net');
const tls = require('tls');
const path = require('path');
const http = require('http');
const https = require('https');
const crypto = require('crypto');

const MAX_SHARES = 8;
const MAX_MOUNTS = 3;
const MAX_SIDECAR_BYTES = 1024 * 1024; // 1 MiB cap for in-memory OS sidecar files
const MAX_SIDECARS = 64; // cap distinct in-memory OS sidecar entries per share
const SIDECAR = /^(\.DS_Store|\._.*|desktop\.ini|Thumbs\.db|ehthumbs(_vista)?\.db|\.directory)$/i;
const HIDE = /^(\.metadata_never_index.*|\.Spotlight-V100|\.Trashes|\.fseventsd|\.hidden|\.localized|\.ql_disable.*|\.VolumeIcon\.icns|\.com\.apple\..*|\.TemporaryItems|\$RECYCLE\.BIN|System Volume Information|autorun\.inf|\.Trash(-\d+)?)$/i;
const TYPES = { pdf: 'application/pdf', txt: 'text/plain', mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/quicktime', mkv: 'video/x-matroska', webm: 'video/webm', mp3: 'audio/mpeg', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg' };

const xml = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const typeOf = (name) => TYPES[path.extname(name).slice(1).toLowerCase()] || 'application/octet-stream';
const okName = (n) => typeof n === 'string' && n.length > 0 && n.length <= 255 && n !== '.' && n !== '..' && !/[/\\\u0000]/.test(n);
// A volume's name: the document's, without what the file systems refuse.
const volumeOf = (file) => (path.parse(file).name.replace(/[\\/:*?"<>|#%\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 40) || 'Document') + ' (ReZume)';

// The certificate of a TLS context ({key, cert} or {pfx, passphrase}), DER.
function certDer(opts) {
  if (opts.cert) return new crypto.X509Certificate(opts.cert).raw;
  const sock = new tls.TLSSocket(null, { secureContext: tls.createSecureContext(opts) });
  const c = sock.getCertificate();
  sock.destroy();
  return c && c.raw;
}

// This computer's addresses the other one may reach (IPv4, not loopback).
function addresses() {
  const out = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const a of list || []) if (a && a.family === 'IPv4' && !a.internal && !a.address.startsWith('169.254.')) out.push(a.address);
  }
  return out.slice(0, 8);
}

// A non-following stat: null if ENOENT, Stats if present (including a dangling symlink), false on other errors.
function lstatOrNull(p) {
  try { return fs.lstatSync(p); } catch (e) { return e && e.code === 'ENOENT' ? null : false; }
}

// Reject unspecified (0.0.0.0/8), link-local (169.254.0.0/16), and loopback (127.0.0.0/8, unless allowed for tests).
function okHost(h, allowLoopback = false) {
  if (typeof h !== 'string' || !net.isIPv4(h)) return false;
  const p = h.split('.').map(Number);
  if (p.length !== 4 || p.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return false;
  if (p[0] === 0) return false;
  if (p[0] === 127) return allowLoopback === true;
  if (p[0] === 169 && p[1] === 254) return false;
  return true;
}

async function copyFileSafe(src, tmp) {
  const rflags = fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0);
  const wflags = fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | (fs.constants.O_NOFOLLOW || 0);
  const input = await fs.promises.open(src, rflags);
  try {
    const st = await input.stat();
    if (!st.isFile()) {
      const e = new Error('Not a regular file');
      e.code = 'EPERM';
      throw e;
    }
    const output = await fs.promises.open(tmp, wflags, 0o600);
    try {
      const buf = Buffer.allocUnsafe(256 * 1024);
      for (;;) {
        const { bytesRead } = await input.read(buf, 0, buf.length, null);
        if (!bytesRead) break;
        let off = 0;
        while (off < bytesRead) {
          const { bytesWritten } = await output.write(buf, off, bytesRead - off);
          off += bytesWritten;
        }
      }
    } finally {
      await output.close();
    }
  } finally {
    await input.close();
  }
}

class LiveShare {
  // tls() → the session server's {key, cert} | {pfx, passphrase}; mounter: phonedrive.js's
  constructor({ tls: tlsOf, mounter, allowLoopback = false }) {
    this.tlsOf = tlsOf;
    this.mounter = mounter || null;
    this.allowLoopback = allowLoopback === true;
    this.server = null;
    this.port = 0;
    this.shares = new Map(); // token → {dir, file, volume, made: Set(name), sidecars: Map(name → {data, mtime}), at}
    this.mounts = []; // [{at, proxy, agent, token}]
  }

  // ---- sharing ----

  async share(file) {
    const st = fs.statSync(file);
    if (!st.isFile()) throw new Error('Only a file can be shared');
    const opts = this.tlsOf && this.tlsOf();
    if (!opts) throw new Error('This computer has no certificate to share with yet');
    await this._listen(opts);
    for (const [k, s] of this.shares) if (s.dir === path.dirname(file) && s.file === path.basename(file)) this.shares.delete(k); // the same file again: one share
    if (this.shares.size >= MAX_SHARES) this.shares.delete(this.shares.keys().next().value);
    const token = crypto.randomBytes(16).toString('hex');
    const s = { dir: path.dirname(file), file: path.basename(file), volume: volumeOf(file), made: new Set(), sidecars: new Map(), at: Date.now() };
    this.shares.set(token, s);
    return { port: this.port, token, volume: s.volume, file: s.file, cert: Buffer.from(certDer(opts)).toString('base64'), hosts: addresses() };
  }

  _listen(opts) {
    if (this.server) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const srv = https.createServer(opts, (req, res) => this._handle(req, res).catch((e) => {
        console.log(`[rzlive] ${req.method}: ${e.message}`);
        if (!res.headersSent) res.writeHead(500, { 'Content-Length': 0 });
        res.end();
      }));
      srv.keepAliveTimeout = 30000;
      srv.requestTimeout = 0; // not Node's 5-min cap on a whole request: a big upload outlasts it; idle timeouts catch stalls
      srv.on('error', reject);
      srv.listen(0, '0.0.0.0', () => {
        this.server = srv;
        this.port = srv.address().port;
        resolve();
      });
    });
  }

  // URL path → {token, s, name} (name '' for the volume itself), {above} for '/' and '/<token>', or null.
  _where(url) {
    let p = '';
    try { p = decodeURIComponent(String(url).split('?')[0]); } catch (_) { return null; }
    const segs = p.split('/').filter(Boolean);
    if (!segs.length) return { above: true };
    const s = this.shares.get(segs[0]);
    if (!s) return null;
    if (segs.length === 1) return { above: true, token: segs[0] };
    if (segs[1] !== s.volume || segs.length > 3) return null;
    const name = segs[2] || '';
    if (name && !okName(name)) return null;
    return { token: segs[0], s, name };
  }

  // Whether a name is a disk file belonging to the volume: the shared file, or one the app made on disk.
  _oursDisk(s, name) {
    return name === s.file || s.made.has(name);
  }

  // Whether a name is part of the volume: the file, or one the app made through it.
  _ours(s, name) {
    return this._oursDisk(s, name) || s.sidecars.has(name);
  }

  _stat(s, name) {
    if (!name) return { dir: true, size: 0, mtime: s.at, name: s.volume };
    const sc = s.sidecars.get(name);
    if (sc) return { dir: false, size: sc.data.length, mtime: sc.mtime, name };
    if (!this._ours(s, name)) return null;
    const st = lstatOrNull(path.join(s.dir, name));
    return st && !st.isSymbolicLink() && st.isFile() ? { dir: false, size: st.size, mtime: st.mtimeMs, name } : null;
  }

  _href(token, s, name) {
    return '/' + [token, s.volume, name].filter(Boolean).map(encodeURIComponent).join('/') + (name ? '' : '/');
  }

  _entry(href, st) {
    const d = new Date(st.mtime || Date.now());
    return `<D:response><D:href>${xml(href)}</D:href><D:propstat><D:prop>`
      + `<D:displayname>${xml(st.name)}</D:displayname>`
      + `<D:resourcetype>${st.dir ? '<D:collection/>' : ''}</D:resourcetype>`
      + (st.dir ? '' : `<D:getcontentlength>${st.size}</D:getcontentlength><D:getcontenttype>${typeOf(st.name)}</D:getcontenttype>`)
      + `<D:getlastmodified>${d.toUTCString()}</D:getlastmodified><D:creationdate>${d.toISOString()}</D:creationdate>`
      + `<D:getetag>"${st.size.toString(16)}-${Math.floor(st.mtime / 1000).toString(16)}"</D:getetag>`
      + '</D:prop><D:status>HTTP/1.1 200 OK</D:status></D:propstat></D:response>';
  }

  async _handle(req, res) {
    const done = (code, headers = {}, body = '') => {
      req.resume();
      res.writeHead(code, { 'Content-Length': Buffer.byteLength(body), ...headers });
      res.end(body);
    };
    const multistatus = (body) => done(207, { 'Content-Type': 'application/xml; charset=utf-8' }, `<?xml version="1.0" encoding="utf-8"?><D:multistatus xmlns:D="DAV:">${body}</D:multistatus>`);
    if (req.method === 'OPTIONS') return done(200, { DAV: '1, 2', 'MS-Author-Via': 'DAV', Allow: 'OPTIONS, GET, HEAD, PUT, DELETE, PROPFIND, PROPPATCH, COPY, MOVE, LOCK, UNLOCK' });
    const w = this._where(req.url);
    if (!w) return done(404);
    // '/' and '/<token>': empty folders (Windows looks at them while mapping the drive), only with a valid token.
    if (w.above) {
      if (!w.token) return done(404);
      if (req.method !== 'PROPFIND') return done(req.method === 'GET' || req.method === 'HEAD' ? 200 : 405);
      return multistatus(this._entry(`/${w.token}/`, { dir: true, size: 0, mtime: Date.now(), name: w.token }));
    }
    const { token, s, name } = w;
    const file = name ? path.join(s.dir, name) : '';
    if (name && HIDE.test(name)) return done(404);

    switch (req.method) {
      case 'PROPFIND': {
        const st = this._stat(s, name);
        if (!st) return done(404);
        const href = this._href(token, s, name);
        let body = this._entry(href, st);
        if (st.dir && req.headers.depth !== '0') {
          for (const n of new Set([s.file, ...s.made, ...s.sidecars.keys()])) {
            const e = this._stat(s, n);
            if (e) body += this._entry(href + encodeURIComponent(n), e);
          }
        }
        return multistatus(body);
      }
      case 'PROPPATCH':
        return multistatus(`<D:response><D:href>${xml(this._href(token, s, name))}</D:href><D:propstat><D:prop/><D:status>HTTP/1.1 200 OK</D:status></D:propstat></D:response>`);
      case 'LOCK': {
        const lock = `opaquelocktoken:${crypto.randomUUID()}`;
        return done(200, { 'Content-Type': 'application/xml; charset=utf-8', 'Lock-Token': `<${lock}>` },
          `<?xml version="1.0" encoding="utf-8"?><D:prop xmlns:D="DAV:"><D:lockdiscovery><D:activelock><D:locktype><D:write/></D:locktype><D:lockscope><D:exclusive/></D:lockscope><D:depth>0</D:depth><D:timeout>Second-600</D:timeout><D:locktoken><D:href>${lock}</D:href></D:locktoken></D:activelock></D:lockdiscovery></D:prop>`);
      }
      case 'UNLOCK':
        return done(204);
      case 'MKCOL':
        return done(403);
      case 'GET':
      case 'HEAD': {
        const st = this._stat(s, name);
        if (!st) return done(404);
        if (st.dir) return done(200, { 'Content-Type': 'text/plain' });
        const headers = { 'Content-Type': typeOf(name), 'Last-Modified': new Date(st.mtime).toUTCString(), 'Accept-Ranges': 'bytes' };
        let start = 0;
        let end = st.size - 1;
        const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
        if (range && st.size) {
          if (range[1]) start = Number(range[1]);
          if (range[2]) end = range[1] ? Math.min(Number(range[2]), end) : st.size - 1;
          if (!range[1] && range[2]) start = Math.max(0, st.size - Number(range[2]));
          if (start > end) return done(416, { 'Content-Range': `bytes */${st.size}` });
          headers['Content-Range'] = `bytes ${start}-${end}/${st.size}`;
        }
        const len = st.size ? end - start + 1 : 0;
        const sc = s.sidecars.get(name);
        if (sc) {
          res.writeHead(range && st.size ? 206 : 200, { ...headers, 'Content-Length': len });
          if (req.method === 'HEAD' || !len) return res.end();
          return res.end(sc.data.subarray(start, end + 1));
        }
        if (req.method === 'HEAD' || !len) {
          res.writeHead(range && st.size ? 206 : 200, { ...headers, 'Content-Length': len });
          return res.end();
        }
        let fd;
        try { fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0)); } catch (_) { return done(404); }
        res.writeHead(range && st.size ? 206 : 200, { ...headers, 'Content-Length': len });
        const rs = fs.createReadStream(file, { fd, start, end, autoClose: true });
        rs.on('error', () => res.destroy());
        rs.pipe(res);
        return undefined;
      }
      case 'PUT': {
        if (!name) return done(405);
        if (SIDECAR.test(name)) {
          const tooLarge = (already = 0) => new Promise((resolve) => {
            let discarded = already;
            let sent = false;
            const cleanup = () => {
              req.removeListener('data', onData);
              req.removeListener('end', onEnd);
              req.removeListener('error', onDone);
              req.removeListener('aborted', onDone);
              req.removeListener('close', onClose);
            };
            const send413 = (kill) => {
              if (sent) return;
              sent = true;
              cleanup();
              if (!res.headersSent && !res.destroyed) {
                res.writeHead(413, { 'Content-Length': 0, Connection: 'close' });
                res.end();
              }
              if (kill) req.destroy();
              resolve();
            };
            const onData = (c) => {
              discarded += c.length;
              if (discarded > MAX_SIDECAR_BYTES * 4) send413(true);
            };
            const onEnd = () => send413(false);
            const onDone = () => {
              if (sent) return;
              sent = true;
              cleanup();
              resolve();
            };
            const onClose = () => {
              if (req.complete || req.readableEnded) send413(false);
              else onDone();
            };
            if (req.aborted || (req.destroyed && !req.complete && !req.readableEnded)) return onDone();
            if (req.complete || req.readableEnded) return send413(false);
            req.on('data', onData);
            req.on('end', onEnd);
            req.on('error', onDone);
            req.on('aborted', onDone);
            req.on('close', onClose);
            req.resume();
          });
          if (!s.sidecars.has(name) && s.sidecars.size >= MAX_SIDECARS) return tooLarge(0);
          const cl = Number(req.headers['content-length']);
          if (Number.isFinite(cl) && cl > MAX_SIDECAR_BYTES) return tooLarge(0);
          const result = await new Promise((resolve, reject) => {
            const chunks = [];
            let total = 0;
            let settled = false;
            const finish = (err, val) => {
              if (settled) return;
              settled = true;
              req.removeListener('data', onData);
              req.removeListener('end', onEnd);
              req.removeListener('error', onErr);
              req.removeListener('aborted', onAbort);
              req.removeListener('close', onClose);
              err ? reject(err) : resolve(val);
            };
            const onData = (c) => {
              total += c.length;
              if (total > MAX_SIDECAR_BYTES) {
                chunks.length = 0;
                req.pause();
                return finish(null, { tooBig: true, total });
              }
              chunks.push(c);
            };
            const onEnd = () => finish(null, { tooBig: false, body: Buffer.concat(chunks, total) });
            const onErr = (e) => finish(e);
            const onAbort = () => finish(new Error('aborted'));
            const onClose = () => { if (!req.complete) finish(new Error('aborted')); };
            req.on('data', onData);
            req.on('end', onEnd);
            req.on('error', onErr);
            req.on('aborted', onAbort);
            req.on('close', onClose);
          });
          if (result.tooBig) return tooLarge(result.total);
          if (!s.sidecars.has(name) && s.sidecars.size >= MAX_SIDECARS) return done(413);
          s.sidecars.set(name, { data: result.body, mtime: Date.now() });
          return done(201);
        }
        // A new name next to the file is the app's own (a lock or a temporary copy), never one that
        // is already in the folder and wasn't shared — and never through a symlink (including dangling).
        const isNew = !this._oursDisk(s, name);
        const existing = lstatOrNull(file);
        if (existing === false) return done(403);
        if (isNew && existing !== null) return done(403);
        if (existing && (existing.isSymbolicLink() || !existing.isFile())) return done(403);
        const tmp = path.join(s.dir, `.rzlive-${crypto.randomBytes(12).toString('hex')}.tmp`);
        const cleanupTmp = () => { try { fs.unlinkSync(tmp); } catch (_) {} };
        const wflags = fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | (fs.constants.O_NOFOLLOW || 0);
        let fd;
        try { fd = fs.openSync(tmp, wflags, 0o600); } catch (_) { return done(500); }
        if (req.aborted) {
          try { fs.closeSync(fd); } catch (_) {}
          cleanupTmp();
          return undefined;
        }
        try {
          await new Promise((resolve, reject) => {
            let ws;
            try {
              ws = fs.createWriteStream(tmp, { fd, autoClose: true });
            } catch (e) {
              try { fs.closeSync(fd); } catch (_) {}
              return reject(e);
            }
            let finished = false;
            let err = null;
            const cleanupListeners = () => {
              req.removeListener('aborted', onAbort);
              req.removeListener('error', onErr);
              req.removeListener('close', onClose);
            };
            const abort = (e) => {
              if (err) return;
              err = e || new Error('aborted');
              req.unpipe(ws);
              ws.destroy();
            };
            const onAbort = () => abort(new Error('aborted'));
            const onErr = (e) => abort(e);
            const onClose = () => { if (!req.complete) abort(new Error('aborted')); };
            ws.on('error', (e) => abort(e));
            ws.on('finish', () => { finished = true; });
            ws.on('close', () => {
              cleanupListeners();
              if (err) return reject(err);
              if (!finished || !req.complete || req.aborted) return reject(new Error('aborted'));
              resolve();
            });
            req.on('aborted', onAbort);
            req.on('error', onErr);
            req.on('close', onClose);
            req.pipe(ws);
          });
        } catch (e) {
          cleanupTmp();
          if (req.aborted || res.destroyed) return undefined;
          throw e;
        }
        try {
          const after = lstatOrNull(file);
          if (after === false) { cleanupTmp(); return done(403); }
          if (isNew) {
            if (after !== null) { cleanupTmp(); return done(403); }
            fs.linkSync(tmp, file);
            cleanupTmp();
          } else {
            if (after && (after.isSymbolicLink() || !after.isFile())) { cleanupTmp(); return done(403); }
            fs.renameSync(tmp, file);
          }
        } catch (e) {
          cleanupTmp();
          if (e && e.code === 'EEXIST') return done(403);
          throw e;
        }
        if (isNew) s.made.add(name);
        return done(isNew ? 201 : 204);
      }
      case 'DELETE': {
        if (!name) return done(403);
        if (s.sidecars.delete(name)) return done(204);
        if (!this._ours(s, name)) return done(404);
        const st = lstatOrNull(file);
        if (st === false || (st && st.isSymbolicLink())) return done(403);
        try { fs.unlinkSync(file); } catch (_) { return done(409); }
        s.made.delete(name);
        return done(204);
      }
      case 'MOVE':
      case 'COPY': {
        let dest = null;
        try { dest = this._where(new URL(String(req.headers.destination || ''), 'http://127.0.0.1').pathname); } catch (_) { dest = null; }
        if (!name || !dest || dest.above || dest.s !== s || !dest.name) return done(400);
        if (HIDE.test(dest.name)) return done(403);
        if (!this._ours(s, name)) return done(404);
        const sc = s.sidecars.get(name);
        if (sc) {
          if (!SIDECAR.test(dest.name)) return done(403);
          const exists = s.sidecars.has(dest.name);
          if (exists && String(req.headers.overwrite || 'T').toUpperCase() === 'F') return done(412);
          if (!exists && req.method === 'COPY' && s.sidecars.size >= MAX_SIDECARS) return done(413);
          s.sidecars.set(dest.name, { ...sc });
          if (req.method === 'MOVE' && dest.name !== name) s.sidecars.delete(name);
          return done(exists ? 204 : 201);
        }
        if (SIDECAR.test(dest.name)) return done(403);
        const to = path.join(s.dir, dest.name);
        const oursTo = this._oursDisk(s, dest.name);
        const toSt = lstatOrNull(to);
        if (toSt === false) return done(403);
        if (toSt && (toSt.isSymbolicLink() || !toSt.isFile())) return done(403);
        if (!oursTo && toSt !== null) return done(403); // never over a file that wasn't shared
        const exists = oursTo && toSt !== null;
        if (exists && String(req.headers.overwrite || 'T').toUpperCase() === 'F') return done(412);
        const srcSt = lstatOrNull(file);
        if (srcSt === false) return done(403);
        if (!srcSt) return done(404);
        if (srcSt.isSymbolicLink() || !srcSt.isFile()) return done(403);
        if (req.method === 'MOVE') {
          try {
            if (!oursTo) {
              fs.linkSync(file, to);
              fs.unlinkSync(file);
            } else {
              fs.renameSync(file, to);
            }
          } catch (e) {
            if (e && e.code === 'EEXIST') return done(403);
            return done(409);
          }
        } else {
          const tmp = path.join(s.dir, `.rzlive-${crypto.randomBytes(12).toString('hex')}.tmp`);
          const cleanupTmp = () => { try { fs.unlinkSync(tmp); } catch (_) {} };
          try {
            await copyFileSafe(file, tmp);
            const after = lstatOrNull(to);
            if (after === false || (after && (after.isSymbolicLink() || !after.isFile()))) {
              cleanupTmp();
              return done(403);
            }
            if (!oursTo) {
              if (after !== null) { cleanupTmp(); return done(403); }
              fs.linkSync(tmp, to);
              cleanupTmp();
            } else {
              fs.renameSync(tmp, to);
            }
          } catch (e) {
            cleanupTmp();
            if (e && (e.code === 'EEXIST' || e.code === 'ELOOP' || e.code === 'EPERM')) return done(403);
            return done(409);
          }
        }
        if (dest.name !== s.file) s.made.add(dest.name);
        if (req.method === 'MOVE' && name !== s.file) s.made.delete(name);
        return done(exists ? 204 : 201);
      }
      default:
        return done(405);
    }
  }

  // ---- mounting ----

  async mount(info) {
    if (!this.mounter) throw new Error('Files can’t be opened in place on this computer');
    const ok = info && Number.isInteger(info.port) && info.port > 0 && info.port < 65536 && /^[a-f0-9]{32}$/.test(String(info.token || ''))
      && okName(info.file) && typeof info.volume === 'string' && okName(info.volume) && /^[A-Za-z0-9+/=]{100,8000}$/.test(String(info.cert || '')) && Array.isArray(info.hosts);
    if (!ok) throw new Error('The shared file could not be opened');
    const cert = `-----BEGIN CERTIFICATE-----\n${info.cert.match(/.{1,64}/g).join('\n')}\n-----END CERTIFICATE-----\n`;
    const host = await this._reach(info.hosts.filter((h) => okHost(h, this.allowLoopback)).slice(0, 8), info.port, cert);
    if (!host) throw new Error('The other computer could not be reached over the network');
    while (this.mounts.length >= MAX_MOUNTS) await this._unmount(this.mounts[0]);
    const m = { at: '', token: info.token };
    const local = await this._proxy(m, { host, port: info.port, cert });
    const url = `http://127.0.0.1:${local}/${encodeURIComponent(info.token)}/${encodeURIComponent(info.volume)}`;
    try {
      m.at = await this.mounter.mount(url, { user: 'twindesk', password: crypto.randomBytes(12).toString('hex'), port: local, volume: info.volume, host: '127.0.0.1' });
    } catch (e) {
      this._closeProxy(m);
      throw e;
    }
    this.mounts.push(m);
    let p;
    if (/^[A-Z]:$/i.test(m.at)) {
      p = `${m.at}\\${info.file}`;
    } else {
      const base = path.resolve(m.at);
      p = path.resolve(base, info.file);
      if (path.dirname(p) !== base || path.basename(p) !== info.file) {
        await this._unmount(m);
        throw new Error('The shared file could not be opened');
      }
    }
    console.log(`[rzlive] mounted ${info.volume}`);
    return p;
  }

  // The first address that answers with the pinned certificate.
  _reach(hosts, port, cert) {
    return new Promise((resolve) => {
      let left = hosts.length;
      let won = false;
      if (!left) return resolve('');
      for (const host of hosts) {
        const sock = tls.connect({ host, port, ca: cert, checkServerIdentity: () => undefined, timeout: 3000 }, () => {
          sock.destroy();
          if (!won) { won = true; resolve(host); }
        });
        const fail = () => { sock.destroy(); if (--left === 0 && !won) resolve(''); };
        sock.on('error', fail);
        sock.on('timeout', fail);
      }
    });
  }

  // Plain http on 127.0.0.1 here, to the other computer over TLS with its certificate pinned.
  _proxy(m, to) {
    const agent = new https.Agent({ keepAlive: true, maxSockets: 8, ca: to.cert, checkServerIdentity: () => undefined });
    const srv = http.createServer((req, res) => {
      const headers = { ...req.headers, host: `${to.host}:${to.port}` };
      delete headers.authorization; // Finder's (the token in the path is what counts)
      if (headers.destination) {
        try { headers.destination = new URL(headers.destination, 'http://127.0.0.1').pathname; } catch (_) { delete headers.destination; }
      }
      const up = https.request({ host: to.host, port: to.port, method: req.method, path: req.url, headers, agent }, (r) => {
        res.writeHead(r.statusCode, r.headers);
        r.pipe(res);
      });
      up.on('error', () => {
        if (!res.headersSent) res.writeHead(502, { 'Content-Length': 0 });
        res.end();
      });
      res.on('close', () => { if (!res.writableFinished) up.destroy(); });
      req.pipe(up);
    });
    srv.keepAliveTimeout = 30000;
    srv.requestTimeout = 0; // not Node's 5-min cap on a whole request: a big upload outlasts it; idle timeouts catch stalls
    m.proxy = srv;
    m.agent = agent;
    return new Promise((resolve, reject) => {
      srv.on('error', reject);
      srv.listen(0, '127.0.0.1', () => resolve(srv.address().port));
    });
  }

  _closeProxy(m) {
    if (m.proxy) m.proxy.close();
    if (m.agent) m.agent.destroy();
    m.proxy = m.agent = null;
  }

  async _unmount(m) {
    this.mounts = this.mounts.filter((x) => x !== m);
    if (m.at) await this.mounter.unmount(m.at).catch(() => {});
    this._closeProxy(m);
  }

  // The session ended: what we shared stops, what was mounted here goes.
  stop() {
    this.shares.clear();
    if (this.server) {
      this.server.close();
      this.server = null;
      this.port = 0;
    }
    for (const m of [...this.mounts]) this._unmount(m).catch(() => {});
  }

  // Quit: unmounted before the proxies go (a WebDAV volume without its server hangs the file manager).
  shutdown() {
    for (const m of this.mounts) {
      try { if (m.at) this.mounter.unmountSync(m.at); } catch (_) { /* already gone */ }
      this._closeProxy(m);
    }
    this.mounts = [];
    this.shares.clear();
    if (this.server) this.server.close();
    this.server = null;
  }
}

module.exports = { LiveShare, volumeOf, addresses, okHost, MAX_SIDECAR_BYTES, MAX_SIDECARS };
