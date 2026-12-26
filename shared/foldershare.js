// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Shared folders with a phone, both ways, for the Mac, PC and Linux apps (FolderShare.kt on the
// phone). Made by phonehub.js while a phone is connected; on USB, Wi-Fi or Wi-Fi Direct, never
// through Bluetooth: there the phone says it shares one (share.offer {on: false, wifi}), and Open
// moves the session onto Wi-Fi Direct first (wifi(true), netlink.js), kept up while it's mounted.
//   - The phone's folder here: the phone serves the folder chosen in TwinDesk there over WebDAV
//     with TLS (share.offer {on, port, secret, name, cert}: its certificate comes through the
//     session, so it's pinned) and this computer mounts it as the Mount page mounts the phone
//     (Finder, a drive letter, GVFS: phonedrive.js's mounter) through a proxy on 127.0.0.1 here,
//     as the file managers want plain http. To the phone's address, or through `adb forward` when
//     the session runs through the cable. No adb otherwise.
//   - This computer's folder on the phone: a small file server here over HTTPS with the session's
//     own certificate, which the phone pinned when it paired (the folder, nothing above it, a
//     secret token as the URL's first segment), that the phone shows in Android's Files app and
//     every app's file picker (share.host {on, port, token, name}). Through the cable the phone
//     reaches it with `adb reverse`.
// Each end takes connections only from the other's address in the session (the cable: 127.0.0.1),
// and nothing crosses the network unencrypted.
// settings (hub), both off until switched on: shareMount (mount the phone's folder when it shares
// one), shareServe (share this computer's folder), shareFolder ('' = default).
//
// Drive's extra folders and the fork's per-phone folders appear as a virtual top level.
// Events: 'change' (view).
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const https = require('https');
const tls = require('tls');
const crypto = require('crypto');
const { EventEmitter } = require('events');
const { finished } = require('stream/promises');
const P = require('./protocol.js');

const op = (url) => String(url).replace(/^\/[^/?]+/, '/…'); // a request, for the log: never the token
const isLoopback = (a) => a === '127.0.0.1' || a === '::1' || a === 'localhost';
const str = (v, n = 200) => (typeof v === 'string' ? v.slice(0, n) : '');
const EMBEDDED_FOLDER = '/embedded/folder';
const embeddedShares = new WeakMap();

function embeddedFolder(owner, req, res, current) {
  const offer = embeddedShares.get(owner);
  const url = req.url.slice(EMBEDDED_FOLDER.length);
  if (!offer || !url.startsWith(`/${offer.token}/`)) return false;
  const allowed = () => current() && embeddedShares.get(owner) === offer && offer.share._currentCapture(offer);
  if (!allowed()) return false;
  void offer.share._handle(req, res, { url, capture: offer, allowed })
    .catch(() => {
      if (!res.headersSent) res.writeHead(500);
      res.end();
    });
  return true;
}

class FolderShare extends EventEmitter {
  // hub: phonehub.js (settings, save, phone, server). mounter: phonedrive.js's for this system.
  // adb: the phone bridge's (run), only for a phone on the cable. serialOf(deviceId): its USB serial.
  // chooseFolder(): a folder picked here. defaultFolder: shared when none was chosen.
  // tls(): the session server's certificate and key ({key, cert} or {pfx, passphrase}).
  // wifi(on): through Bluetooth, Wi-Fi Direct for the folder (resolves true once the session is on
  // it) or not any more; none where this computer has no Bluetooth sessions.
  constructor(hub, { mounter, adb, serialOf, chooseFolder, defaultFolder, tls, wifi }) {
    super();
    Object.assign(this, { hub, mounter, adb, serialOf, chooseFolder, defaultFolder, tls, wifi });
    this.offerBle = ''; // the folder's name while the phone shares one and the session is on Bluetooth
    this.wantMount = false; // Open through Bluetooth: mounted when the offer comes on Wi-Fi
    this.proxy = null; // 127.0.0.1 -> the phone's WebDAV over TLS, while mounted
    // The phone's folder here
    this.offer = null; // {port, secret, name} while the phone shares one
    this.mountPath = '';
    this.mountPort = 0; // the port as this computer reaches it (adb forward's through the cable)
    this.mountHost = '';
    this.busy = '';
    this.message = '';
    // This computer's folder on the phone
    this.server = null;
    this.port = 0;
    this.token = crypto.randomBytes(16).toString('hex');
    this.live = new Set(); // {rel, root, res}: files streaming to or from the phone now (_cut ends them)
    this.serveError = '';
    this.capture = null;
    this.hostSequence = 0;
    this.timer = setInterval(() => this._watch(), 5000);
  }

  get settings() {
    return this.hub.settings;
  }

  get folder() {
    return this.settings.shareFolder || this.defaultFolder;
  }

  // A phone receives only the roots explicitly assigned to its authenticated device id.
  _roots() {
    const id = this._ctx()?.deviceId;
    const extras = (Array.isArray(this.settings.sharedFolders) ? this.settings.sharedFolders : [])
      .slice(0, 10).filter(f => f && typeof f.id === 'string' && typeof f.folder === 'string' && path.isAbsolute(f.folder)
        && Array.isArray(f.devices) && id && f.devices.includes(id))
      .sort((a, b) => a.id.localeCompare(b.id));
    const driveFolders = this.hub.getSettings && id
      ? require('./drive-folders.js').forDevice(this.hub.getSettings(), id) : [];
    const roots = this.settings.shareServe ? [{ id: '', folder: this.folder }] : [];
    roots.push(...extras);
    const paths = new Set(roots.map(f => path.resolve(f.folder)));
    for (const f of driveFolders) {
      const absolute = path.resolve(f.path);
      if (paths.has(absolute)) continue;
      paths.add(absolute);
      roots.push({ id: `drive:${absolute}`, folder: absolute, name: f.name });
    }
    const names = new Set();
    return { virtual: extras.length > 0 || driveFolders.length > 0, roots: roots.map(f => {
      const base = (f.name || path.basename(f.folder) || 'Folder').replace(/[\u0000-\u001f\\]/g, '_');
      let name = base;
      for (let i = 2; names.has(name.toLowerCase()); i++) name = `${base} ${i}`;
      names.add(name.toLowerCase());
      let real = '', dev = '', ino = '';
      try {
        real = fs.realpathSync(f.folder);
        const stat = fs.statSync(real);
        if (!stat.isDirectory()) real = '';
        else { dev = String(stat.dev); ino = String(stat.ino); }
      } catch { /* an unavailable folder stays unavailable */ }
      return { id: f.id, name, folder: f.folder, real, dev, ino };
    }) };
  }

  // Cheap between batches. host() and session teardown revoke all requests on the old capture.
  _currentCapture(capture) {
    const ctx = this._ctx();
    return !!capture && !!ctx && !!capture.owner && this.capture === capture && ctx.authed !== false && ctx.released !== true && ctx.ws === capture.owner && ctx.deviceId === capture.deviceId
      && (capture.owner.readyState === undefined || capture.owner.readyState === 1)
      && ctx.address === capture.address && !!ctx.embeddedPeer === capture.embedded;
  }

  // Recheck canonical root identities at request boundaries and on the shared watcher.
  _validCapture(capture) {
    return this._currentCapture(capture) && JSON.stringify(this._roots()) === capture.key;
  }

  _revokeCapture() {
    const capture = this.capture;
    if (!capture) return;
    this.capture = null;
    if (embeddedShares.get(capture.owner) === capture) embeddedShares.delete(capture.owner);
    if (this.embedded === capture) this.embedded = null;
    for (const close of capture.closers) close();
    capture.closers.clear();
  }

  _ctx() {
    const c = this.hub.phone;
    return c && c.transport !== 'ble' ? c : null;
  }

  // ---- the session ----

  // A phone's session started, or moved (Bluetooth <-> Wi-Fi): the offers again.
  started() {
    this.host();
  }

  async stopped() {
    this._revokeCapture();
    this.offer = null;
    this.offerBle = '';
    this.wantMount = false;
    await this.unmount('');
    this._proxy(null);
    this._serve(false);
    this.emit('change');
  }

  stop() {
    this._revokeCapture();
    clearInterval(this.timer);
    if (this.mountPath) {
      try { this.mounter.unmountSync(this.mountPath); } catch {}
    }
    this._serve(false);
    this._proxy(null);
  }

  // From the phone: {on, port, secret, name, cert (its certificate, DER in base64)}.
  onOffer(m) {
    const embedded = !!this._ctx()?.embeddedPeer;
    if (embedded !== (m?.embedded === 1)) return;
    const cert = str(m && m.cert, 8000);
    const ok = m && m.on && Number.isInteger(m.port) && m.port > 0 && m.port < 65536 && /^[a-f0-9]{16,64}$/.test(String(m.secret || '')) && /^[A-Za-z0-9+/=]{100,}$/.test(cert);
    const was = this.offer;
    this.offerBle = m && !m.on && m.wifi ? this._volume(str(m.name, 80)) : '';
    this.offer = ok ? { port: m.port, secret: m.secret, name: this._volume(str(m.name, 80)),
      cert: `-----BEGIN CERTIFICATE-----\n${cert.match(/.{1,64}/g).join('\n')}\n-----END CERTIFICATE-----\n`, embedded } : null;
    const same = was && this.offer && was.port === this.offer.port && was.secret === this.offer.secret &&
      was.cert === this.offer.cert && was.embedded === this.offer.embedded && was.name === this.offer.name;
    if (same) this.offer = was;
    if (!this.offer || !same) this.unmount('').then(() => this._auto());
    else this._auto();
    this.emit('change');
  }

  _volume(name) {
    return name.replace(/[/:\\"<>|?*%#]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60) || 'Phone';
  }

  // Open waiting for Wi-Fi Direct opens the folder once mounted; the automatic mount of a phone
  // that shares one (shareMount, at every connect) maps it quietly: no file manager window each
  // time, nor Windows' "Location is not available" when the phone's server isn't answering yet.
  // An explicit Open still reveals the mount. Embedded ownership checks in mount() stay in place.
  _auto() {
    if (this.offer && this.wantMount && !this.mountPath && !this.busy && this._ctx()) return this.mount();
    if (this.offer && this.settings.shareMount && !this.mountPath && !this.busy && this._ctx()) this.mount({ quiet: true });
  }

  // Cable in or out moves the session (a new address): the phone sends its offer again then; this
  // only notices a volume ejected in the file manager.
  async _watch() {
    if (this.capture && !this._validCapture(this.capture)) void this.host().catch(() => {});
    if (!this.mountPath || this.busy) return;
    if (!(await this.mounter.mountedAt(this.mountPort, this.mountHost))) {
      this.mountPath = '';
      this.message = '';
      if (this.wifi) this.wifi(false);
      this.emit('change');
    }
  }

  // ---- the phone's folder here ----

  async mount({ quiet = false } = {}) {
    if (this.busy) return;
    if (this.mountPath) return quiet ? undefined : this.reveal();
    const c = this.hub.phone;
    if (c && c.transport === 'ble' && this.offerBle && this.wifi) {
      // Wi-Fi Direct first: the phone offers it again there, and _auto mounts it then.
      this.wantMount = true;
      this._set('wifi', '');
      const ok = await this.wifi(true);
      this._set('', ok ? '' : 'Wi-Fi Direct with the phone didn’t come up');
      if (!ok) this.wantMount = false;
      return this._auto();
    }
    const ctx = this._ctx();
    if (!this.offer || !ctx) return;
    this.wantMount = false;
    this._set('mounting', '');
    try {
      const offer = this.offer;
      const current = () => this._ctx()?.ws === ctx.ws && this.offer === offer;
      let host = ctx.address;
      let port = offer.port;
      let open;
      if (offer.embedded) {
        if (!ctx.openEmbeddedDav) throw new Error('the phone folder is unavailable');
        host = '127.0.0.1';
        open = (callback) => current() ? ctx.openEmbeddedDav(offer.secret, callback)
          : callback(new Error('the phone folder disconnected'));
      } else if (isLoopback(host)) { // through the cable
        const serial = this.serialOf && this.serialOf(ctx.deviceId);
        if (!serial || !this.adb) throw new Error('the phone is on the cable, but adb can’t reach it');
        const r = await this.adb.run(['-s', serial, 'forward', 'tcp:0', `tcp:${port}`], { timeout: 5000 });
        port = Number(String(r.out).trim());
        if (!port) throw new Error(`adb forward: ${String(r.err || r.out).trim()}`);
        host = '127.0.0.1';
      }
      const { secret, name, cert } = offer;
      const local = await this._proxy({ host, port, cert, open });
      const url = `http://127.0.0.1:${local}/${secret}/${encodeURIComponent(name)}`;
      this.mountHost = '127.0.0.1';
      this.mountPort = local;
      const mounted = await this.mounter.mount(url, { user: 'twindesk', password: secret, port: local, host: '127.0.0.1', volume: name });
      if (offer.embedded && !current()) {
        await this.mounter.unmount(mounted).catch(() => {});
        throw new Error('the phone folder disconnected');
      }
      this.mountPath = mounted;
      this._set('', '');
      if (!quiet) this.reveal();
    } catch (e) {
      this._set('', `Couldn’t open it: ${String(e.message).split('\n')[0]}`);
      if (this.wifi) this.wifi(false);
    }
  }

  async unmount(message = '') {
    const at = this.mountPath;
    if (!at) return;
    this._set('unmounting', '');
    await this.mounter.unmount(at).catch(() => {});
    this.mountPath = '';
    this._proxy(null);
    if (this.wifi) this.wifi(false);
    this._set('', message);
  }

  // The file manager's plain http on 127.0.0.1 here, to the phone over TLS, its certificate pinned
  // (the one that came through the session: nothing else is trusted, whatever its name). Resolves
  // to the local port. null: closed.
  _proxy(to) {
    if (this.proxy) { this.proxy.server.close(); this.proxy.agent.destroy(); this.proxy = null; }
    if (!to) return Promise.resolve(0);
    const agent = new https.Agent({ keepAlive: true, maxSockets: 8, ca: to.cert, checkServerIdentity: () => undefined });
    if (to.open) {
      agent.maxSockets = 2;
      agent.createConnection = (opts, callback) => {
        to.open((error, socket) => {
          if (error) return callback(error);
          if (this.proxy?.agent !== agent) {
            socket.destroy();
            return callback(new Error('the phone folder disconnected'));
          }
          try { callback(null, tls.connect({ ...opts, socket })); }
          catch (failure) { socket.destroy(); callback(failure); }
        });
      };
    }
    const srv = http.createServer((req, res) => {
      const headers = { ...req.headers, host: `${to.host}:${to.port}` };
      if (headers.destination) {
        try { const u = new URL(headers.destination, 'http://127.0.0.1'); headers.destination = u.pathname; } catch { delete headers.destination; }
      }
      const up = https.request({ host: to.host, port: to.port, method: req.method, path: req.url, headers, agent }, (r) => {
        res.writeHead(r.statusCode, r.headers);
        r.pipe(res);
      });
      up.on('error', (e) => {
        console.log(`[share] ${req.method} ${req.url.replace(/^\/[^/]+/, '/…')}: ${e.message}`);
        if (!res.headersSent) res.writeHead(502, { 'Content-Length': 0 });
        res.end();
      });
      res.on('close', () => { if (!res.writableFinished) up.destroy(); });
      req.pipe(up);
    });
    srv.keepAliveTimeout = 30000;
    srv.requestTimeout = 0; // not Node's 5-min cap on a whole request: a big upload outlasts it; idle timeouts catch stalls
    this.proxy = { server: srv, agent };
    return new Promise((resolve, reject) => {
      srv.on('error', reject);
      srv.listen(0, '127.0.0.1', () => resolve(srv.address().port));
    });
  }

  reveal() {
    if (this.mountPath) this.mounter.reveal(this.mountPath);
  }

  _set(busy, message) {
    this.busy = busy;
    this.message = message;
    this.emit('change');
  }

  // ---- this computer's folder on the phone ----

  // Tell the phone (again): on with where, or off.
  async host() {
    this._cut();
    const sequence = ++this.hostSequence;
    const ctx = this._ctx();
    if (ctx && this.settings.shareServe) {
      try { fs.mkdirSync(this.folder, { recursive: true }); } catch (e) {
        this._revokeCapture();
        this.serveError = String(e.message).split('\n')[0];
        this.hub.server.sendToClient({ t: P.T.SHARE_HOST, on: false, serve: true,
          ...(ctx.embeddedPeer ? { embedded: 1 } : {}) });
        this.emit('change');
        return this._serve(false);
      }
    }
    if (ctx && this.hub.getSettings) {
      const roots = require('./drive-folders.js').forDevice(this.hub.getSettings(), ctx.deviceId);
      for (const root of roots) {
        try { fs.mkdirSync(root.path, { recursive: true }); } catch { /* unavailable roots stay unavailable */ }
      }
    }
    const snapshot = this._roots();
    const want = !!ctx && snapshot.roots.length > 0;
    if (!want) {
      this._revokeCapture();
      if (this.hub.phone) this.hub.server.sendToClient({ t: P.T.SHARE_HOST, on: false, serve: !!this.settings.shareServe,
        ...(ctx?.embeddedPeer ? { embedded: 1 } : {}) });
      return this._serve(false);
    }
    const key = JSON.stringify(snapshot);
    if (!this._currentCapture(this.capture) || this.capture.key !== key) {
      this._revokeCapture();
      this.capture = {
        owner: ctx.ws, deviceId: ctx.deviceId, address: ctx.address, embedded: !!ctx.embeddedPeer,
        share: this, key, roots: snapshot.roots, virtual: snapshot.virtual,
        token: crypto.randomBytes(16).toString('hex'), closers: new Set(),
      };
      this.token = this.capture.token;
    }
    const capture = this.capture;
    const name = `${capture.virtual ? 'TwinDesk' : path.basename(this.folder)} on ${os.hostname().replace(/\.local$/, '')}`.slice(0, 80);
    try {
      if (ctx.embeddedPeer) {
        this._serve(false);
        if (ctx.embeddedMediaWanted && this._currentCapture(capture)) {
          this.embedded = capture;
          embeddedShares.set(ctx.ws, capture);
          this.hub.server.sendToClient({ t: P.T.SHARE_HOST, on: true, serve: true, port: P.PORT,
            token: capture.token, name, ...(capture.virtual ? { virtual: true } : {}), embedded: 1 });
        }
        return;
      }
      await this._serve(true);
      if (sequence !== this.hostSequence || !this._validCapture(capture)) return;
      let port = this.port;
      if (isLoopback(ctx.address)) {
        const serial = this.serialOf && this.serialOf(ctx.deviceId);
        const result = serial && this.adb ? await this.adb.run(['-s', serial, 'reverse', `tcp:${port}`, `tcp:${this.port}`], { timeout: 5000 }) : null;
        if (!result || result.err) throw new Error('adb reverse didn’t work through the cable');
        port = this.port;
      }
      if (sequence !== this.hostSequence || !this._validCapture(capture)) return;
      this.serveError = '';
      this.hub.server.sendToClient({ t: P.T.SHARE_HOST, on: true, serve: true, port, token: capture.token, name, ...(capture.virtual ? { virtual: true } : {}) });
    } catch (e) {
      if (sequence !== this.hostSequence || this.capture !== capture) return;
      this._revokeCapture();
      this.serveError = String(e.message).split('\n')[0];
      this.hub.server.sendToClient({ t: P.T.SHARE_HOST, on: false, serve: true,
        ...(ctx.embeddedPeer ? { embedded: 1 } : {}) });
    }
    this.emit('change');
  }

  _serve(on) {
    if (!on) {
      // close() only refuses new connections: a file already streaming would carry on to the end.
      for (const l of this.live) l.res.destroy();
      this.live.clear();
      if (this.server) {
        this.server.close();
        this.server.closeAllConnections?.();
      }
      this.server = null;
      this.port = 0;
      return Promise.resolve();
    }
    if (this.server) return this.servePending || Promise.resolve();
    const tls = this.tls && this.tls();
    if (!tls) return Promise.reject(new Error('no certificate yet'));
    this.servePending = new Promise((resolve, reject) => {
      const srv = https.createServer(tls, (req, res) => this._handle(req, res).catch((e) => {
        console.log(`[share] ${req.method} ${op(req.url)}: ${e.message}`);
        if (!res.headersSent) res.writeHead(500);
        res.end();
      }));
      // Only the phone in the session (the cable: adb reverse, from 127.0.0.1), before TLS even starts.
      srv.on('connection', (sock) => { if (!this._allowed(sock.remoteAddress)) sock.destroy(); });
      srv.keepAliveTimeout = 30000;
      srv.requestTimeout = 0; // not Node's 5-min cap on a whole request: a big upload outlasts it; idle timeouts catch stalls
      srv.on('error', reject);
      this.server = srv;
      srv.listen(0, '0.0.0.0', () => {
        if (this.server !== srv) { srv.close(); reject(new Error('The folder session changed')); return; }
        this.port = srv.address().port;
        resolve();
      });
    });
    return this.servePending;
  }

  _allowed(address) {
    const ctx = this._ctx();
    const a = String(address || '').replace(/^::ffff:/, '');
    return !!ctx && !!a && a === String(ctx.address || '').replace(/^::ffff:/, '');
  }

  _track(rel, root, res) {
    const l = { rel, root, res, cut: false };
    this.live.add(l);
    return l;
  }

  // Sharing changed (off, a folder no longer shared with this phone): what streams from a folder the
  // phone may no longer reach stops now, not when it's done.
  async _cut() {
    if (!this.live.size) return;
    // The folders this phone may reach right now, not the ones it had when the stream started.
    const roots = new Set(this._ctx() ? this._roots().roots.map((r) => r.real).filter(Boolean) : []);
    for (const l of [...this.live]) {
      // Still a folder this phone may reach, and resolved again inside it: a path that is gone, or
      // a link now pointing out of it, is no longer reachable either.
      const at = roots.has(l.root) ? await this._local(l.rel, l.root).catch(() => null) : null;
      if (at && (at === l.root || at.startsWith(l.root + path.sep))) continue;
      l.cut = true;
      this.live.delete(l);
      l.res.destroy();
    }
  }

  // A path the phone sent, inside the folder (null when it isn't). By its real path: a link inside
  // the folder that points out of it is outside. One that doesn't exist yet (a new file or
  // folder) goes by its parent's.
  async _local(rel, folder = this.folder, { entry = false } = {}) {
    const fsp = fs.promises;
    const root = await fsp.realpath(path.resolve(folder)).catch(() => null);
    if (!root) return null;
    const parts = String(rel || '').split('/').filter((p) => p && p !== '.');
    if (parts.some((p) => p === '..' || /[\u0000-\u001f\\]/.test(p))) return null;
    const inside = (p) => p === root || p.startsWith(root + path.sep);
    const p = path.join(root, ...parts);
    // entry: the name itself (Delete, Rename), a link included, never what the link points to.
    if (entry && parts.length) {
      const parent = await fsp.realpath(path.dirname(p)).catch(() => null);
      return parent && inside(parent) ? path.join(parent, path.basename(p)) : null;
    }
    const real = await fsp.realpath(p).catch((e) => (e.code === 'ENOENT' ? null : undefined));
    if (real === undefined) return null;
    if (real) return inside(real) ? real : null;
    const parent = await fsp.realpath(path.dirname(p)).catch(() => null);
    return parent && inside(parent) ? path.join(parent, path.basename(p)) : null;
  }

  // /<token>/<op>?p=<path>[&name=]: list, stat, file (GET, PUT), mkdir, delete, rename.
  async _handle(req, res, embedded) {
    const capture = embedded?.capture || this.capture;
    const u = new URL(embedded?.url || req.url, 'http://x');
    const [token, op] = u.pathname.split('/').filter(Boolean);
    const done = (code, body = '', type = 'application/json') => {
      req.resume();
      if (res.destroyed) return;
      res.writeHead(code, { 'Content-Type': type, 'Content-Length': Buffer.byteLength(body) });
      res.end(body);
    };
    const allowed = () => this._validCapture(capture) &&
      (embedded ? embedded.allowed() : !capture.embedded && this._allowed(req.socket.remoteAddress));
    if (!allowed()) return req.socket.destroy();
    const t = Buffer.from(String(token || '')), mine = Buffer.from(capture.token);
    if (t.length !== mine.length || !crypto.timingSafeEqual(t, mine)) return done(404);
    const close = () => { req.destroy(); res.destroy(); };
    capture.closers.add(close);
    res.once('close', () => capture.closers.delete(close));
    const parts = String(u.searchParams.get('p') || '').split('/').filter(p => p && p !== '.');
    if (parts.some(p => p === '..' || /[\u0000-\u001f\\]/.test(p))) return done(400);
    if (capture.virtual && !parts.length) {
      if (req.method === 'GET' && op === 'stat') return done(200, JSON.stringify({ name: '', dir: true, size: 0, mtime: 0 }));
      if (req.method !== 'GET' || op !== 'list') return done(403);
      const items = [];
      for (const root of capture.roots) {
        if (!root.real) continue;
        const stat = await fs.promises.stat(root.real).catch(() => null);
        if (stat?.isDirectory()) items.push({ name: root.name, dir: true, size: 0, mtime: Math.floor(stat.mtimeMs) });
      }
      if (!allowed()) return close();
      return done(200, JSON.stringify({ items, free: 0 }));
    }
    const mount = capture.virtual ? parts.shift() : '';
    const chosen = capture.virtual ? capture.roots.find(root => root.name === mount) : capture.roots[0];
    if (!chosen?.real) return done(404);
    const rel = parts.join('/');
    // Delete and Rename take the name itself (a link included), never what the link points to.
    const p = await this._local(rel, chosen.real, { entry: req.method === 'POST' && (op === 'delete' || op === 'rename') });
    if (!p) return done(400);
    const root = chosen.real;
    if (p === root && !['GET list', 'GET stat'].includes(`${req.method} ${op}`)) return done(403);
    const entry = (f, st) => ({ name: path.basename(f), dir: st.isDirectory(), size: st.isDirectory() ? 0 : st.size, mtime: Math.floor(st.mtimeMs) });
    const fsp = fs.promises;
    const parent = path.dirname(p);
    const inside = () => p.startsWith(root + path.sep) && fs.realpathSync(parent) === parent;
    const publishable = () => allowed() && inside();
    const sameFile = (st, now) => now.isFile() && now.dev === st.dev && now.ino === st.ino;
    if (req.aborted || res.destroyed) return;
    if (!allowed()) return close();
    switch (`${req.method} ${op}`) {
      case 'GET list': {
        const entries = await fsp.readdir(p, { withFileTypes: true }).catch(() => null);
        if (!entries) return done(404);
        const items = [];
        const describe = async dirent => {
          const n = dirent.name;
          if (n === '.DS_Store' || n.startsWith('._') || /^(desktop\.ini|Thumbs\.db)$/i.test(n)) return;
          const file = path.join(p, n);
          const real = dirent.isSymbolicLink() ? await fsp.realpath(file).catch(() => null) : file;
          if (!real || !(real === root || real.startsWith(root + path.sep))) return;
          // Never follow a link swapped in after readdir or realpath.
          const st = await fsp.lstat(real).catch(() => null);
          if (st && (st.isDirectory() || st.isFile())) return entry(file, st);
        };
        for (let i = 0; i < entries.length; i += 32) {
          if (res.destroyed || !this._currentCapture(capture)) return close();
          const batch = await Promise.all(entries.slice(i, i + 32).map(describe));
          for (const item of batch) if (item) items.push(item);
        }
        let free = 0;
        try { const s = await fsp.statfs(p); free = s.bavail * s.bsize; } catch {}
        // The directory itself (or an ancestor) may have become a link since _local.
        if (p !== root && await fsp.realpath(p).catch(() => null) !== p) return done(404);
        if (!allowed()) return close();
        return done(200, JSON.stringify({ items, free }));
      }
      case 'GET stat': {
        const st = await fsp.stat(p).catch(() => null);
        if (!allowed()) return close();
        if (!st) return done(404);
        const item = entry(p, st);
        if (capture.virtual && !parts.length) item.name = chosen.name;
        return done(200, JSON.stringify(item));
      }
      case 'GET file':
      case 'HEAD file': {
        let fd;
        try {
          // _local already resolved allowed links. Pin the file before sending headers or data.
          const { O_RDONLY, O_NOFOLLOW, O_NONBLOCK } = fs.constants;
          fd = fs.openSync(p, O_RDONLY | O_NOFOLLOW | O_NONBLOCK);
          const st = fs.fstatSync(fd);
          if (!st.isFile() || !sameFile(st, fs.lstatSync(p)) || !inside()) return done(404);
          let start = 0;
          let end = st.size - 1;
          const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
          if (range && st.size) {
            if (range[1]) start = Number(range[1]);
            if (range[2]) end = range[1] ? Math.min(Number(range[2]), end) : st.size - 1;
            if (!range[1] && range[2]) start = Math.max(0, st.size - Number(range[2]));
            if (start > end) return done(416);
          }
          const len = st.size ? end - start + 1 : 0;
          res.writeHead(range && st.size ? 206 : 200, {
            'Content-Type': 'application/octet-stream', 'Content-Length': len, 'Accept-Ranges': 'bytes',
            ...(range && st.size ? { 'Content-Range': `bytes ${start}-${end}/${st.size}` } : {}),
          });
          if (req.method === 'HEAD' || !len) return res.end();
          const s = fs.createReadStream(p, { fd, start, end });
          fd = undefined; // the stream now owns it
          s.on('error', () => res.destroy());
          const l = this._track(rel, root, res);
          res.on('close', () => { s.destroy(); this.live.delete(l); });
          return s.pipe(res);
        } catch {
          return res.headersSent ? res.destroy() : done(404);
        } finally {
          if (fd !== undefined) fs.close(fd, () => {});
        }
      }
      case 'PUT file': {
        const tmp = `${p}.twindesk-part-${crypto.randomBytes(8).toString('hex')}`;
        const writable = () => publishable() && !fs.lstatSync(p, { throwIfNoEntry: false })?.isSymbolicLink();
        const l = this._track(rel, root, res);
        let fd, staged;
        try {
          if (!writable()) return done(409);
          fd = fs.openSync(tmp, 'wx', 0o600);
          staged = fs.fstatSync(fd);
          if (!inside() || !sameFile(staged, fs.lstatSync(tmp))) return done(409);
          const out = fs.createWriteStream(tmp, { fd });
          fd = undefined;
          const abort = () => out.destroy();
          req.once('aborted', abort);
          req.once('error', abort);
          res.once('close', () => { if (!req.complete || !out.writableFinished) abort(); });
          req.pipe(out);
          await finished(out);
          if (!req.complete || l.cut || !writable()) return done(409);
          const st = fs.lstatSync(tmp);
          if (!sameFile(staged, st)) return done(409);
          fs.renameSync(tmp, p);
          staged = null;
          return done(201, JSON.stringify(entry(p, st)));
        } catch {
          return done(409);
        } finally {
          this.live.delete(l);
          if (fd !== undefined) fs.close(fd, () => {});
          // Even after revocation, remove only the file this request actually created.
          try { if (staged && inside() && sameFile(staged, fs.lstatSync(tmp))) fs.unlinkSync(tmp); } catch {}
        }
      }
      case 'POST mkdir':
        try {
          if (!publishable()) return done(409);
          fs.mkdirSync(p);
          return done(201, JSON.stringify(entry(p, fs.lstatSync(p))));
        } catch { return done(409); }
      case 'POST delete':
        try {
          if (!publishable()) return done(409);
          fs.rmSync(p, { recursive: true });
          return done(204);
        } catch (e) { return done(e.code === 'ENOENT' ? 404 : 409); }
      case 'POST rename': {
        const name = str(u.searchParams.get('name'), 255);
        if (!name || /[/\\\u0000-\u001f]/.test(name) || name === '.' || name === '..' || p === root) return done(400);
        const to = path.join(parent, name);
        try {
          if (!publishable()) return done(409);
          if (fs.lstatSync(to, { throwIfNoEntry: false })) return done(412);
          fs.renameSync(p, to);
          return done(200, JSON.stringify(entry(to, fs.lstatSync(to))));
        } catch { return done(409); }
      }
      default:
        return done(405);
    }
  }

  // ---- from the window: {a: 'mount'|'unmount'|'open'|'choose'|'default', on?} ----

  async act(a, r = {}) {
    const s = this.settings;
    if (a === 'mount' || a === 'open') return this.mount();
    if (a === 'unmount') return this.unmount('');
    if (a === 'auto') {
      s.shareMount = !!r.on;
      this.hub.save();
      if (s.shareMount) this._auto(); else await this.unmount('');
    } else if (a === 'serve') {
      s.shareServe = !!r.on;
      this.hub.save();
      await this.host();
    } else if (a === 'folder') {
      const f = r.path;
      if (typeof f !== 'string' || !path.isAbsolute(f)) return;
      const stat = await fs.promises.stat(f).catch(() => null);
      if (!stat?.isDirectory()) return;
      s.shareFolder = f;
      s.shareServe = true;
      this.hub.save();
      await this.host();
    } else if (a === 'choose' && this.chooseFolder) {
      const f = await this.chooseFolder();
      if (!f) return;
      s.shareFolder = f;
      this.hub.save();
      await this.host();
    } else if (a === 'default') {
      s.shareFolder = '';
      this.hub.save();
      await this.host();
    }
    this.emit('change');
  }

  get view() {
    return {
      phone: { offered: !!(this.offer || this.offerBle), name: this.offer ? this.offer.name : this.offerBle, wifi: !this.offer && !!this.offerBle && !!this.wifi, mounted: this.mountPath, busy: this.busy, message: this.message, auto: !!this.settings.shareMount },
      mine: { on: !!this.settings.shareServe, folder: this.folder, error: this.serveError, serving: !!(this.server || this.embedded) && !!this._ctx() },
    };
  }
}

module.exports = { FolderShare, EMBEDDED_FOLDER, embeddedFolder };
