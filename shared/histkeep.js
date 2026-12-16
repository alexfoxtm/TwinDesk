// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Clipboard and notification history kept on this computer, encrypted, when the person turns it on
// (settings.history.save, off at first; settings.history.days, how long: 1, 7, 30 or 365).
//
// No keychain prompt at start (macOS asks each time an app reads its keychain item when the app's
// signature changed, and a Linux keyring may ask to be unlocked): writing never needs the keychain.
// The file is a log of sealed records, one a line: {t, k, n, c} — t the newest item's time (so old
// lines can go without opening them), and the items sealed to this computer's public key (an X25519
// key agreement with a key made for that line, then AES-256-GCM). The private key is kept wrapped by
// the system's safe storage (Electron's safeStorage: the keychain, DPAPI, the keyring) and is
// unwrapped only by unlock(), which the app calls when the person opens a history: then all lines
// are read, merged with this session's, the old ones dropped, and the file written again in one line.
//
// new HistKeep({dir, name, wrap: {encrypt(buf) → buf, decrypt(buf) → buf}})
//   add(items): seals and appends (when on). unlock() → items (newest first) or throws.
//   setOn(on, days): turning on makes the key pair (wrap.encrypt once); off removes the file and keys.
//   clear(): the saved history goes. clearUnpinned(rows): it goes, and the page's pinned rows are saved in its place.
//   days: how long items are kept.
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const Safe = require('./safefile.js');

const DAY = 86400000;
const DAYS = [1, 7, 30, 365];

// The public key a key file holds, or null when it holds none that can be used.
function publicKeyOf(k) {
  if (!k || typeof k.pub !== 'string' || typeof k.priv !== 'string') return null;
  try { return crypto.createPublicKey({ key: Buffer.from(k.pub, 'base64'), format: 'der', type: 'spki' }); } catch (_) { return null; }
}

class HistKeep {
  constructor({ dir, name, wrap, max = 2000 }) {
    this.file = path.join(dir, `${name}.hist`);
    this.keyFile = path.join(dir, `${name}.key`);
    this.wrap = wrap;
    this.max = max;
    this.on = false;
    this.days = 7;
    this.unlocked = null; // the items once unlocked this session
  }

  // The settings (settings.history), at start and when they change.
  setOn(on, days) {
    this.days = DAYS.includes(Number(days)) ? Number(days) : 7;
    if (on && !this.on) {
      this.on = true;
      // A key file that cannot be read is not a missing one: never make a new pair over it.
      if (!this._pub() && !this.keyBlocked) this._makeKeys();
    } else if (!on && this.on) {
      this.on = false;
      this.forget();
    } else this.on = !!on;
  }

  // The public key (plain, in the key file); null when there's none yet. A key file that cannot be
  // read (permission, I/O) sets keyBlocked: it is left alone, never replaced by a new pair, because
  // the kept history could only be opened by it. A file that cannot be used is kept as .kept first.
  _pub() {
    const { value: k, state } = Safe.readJson(this.keyFile, null, { valid: (k) => !!publicKeyOf(k) });
    this.keyBlocked = state === 'unreadable';
    return publicKeyOf(k);
  }

  _makeKeys() {
    const { publicKey, privateKey } = crypto.generateKeyPairSync('x25519');
    const pub = publicKey.export({ format: 'der', type: 'spki' }).toString('base64');
    const priv = privateKey.export({ format: 'der', type: 'pkcs8' });
    const wrapped = this.wrap.encrypt(priv).toString('base64');
    Safe.writeJson(this.keyFile, { v: 1, pub, priv: wrapped }, { mode: 0o600 });
  }

  _seal(items) {
    const pub = this._pub();
    if (!pub) throw new Error('no key');
    const eph = crypto.generateKeyPairSync('x25519');
    const shared = crypto.diffieHellman({ privateKey: eph.privateKey, publicKey: pub });
    const key = crypto.hkdfSync('sha256', shared, Buffer.alloc(0), Buffer.from('twindesk history'), 32);
    const iv = crypto.randomBytes(12);
    const c = crypto.createCipheriv('aes-256-gcm', Buffer.from(key), iv);
    const body = Buffer.concat([c.update(JSON.stringify(items), 'utf8'), c.final(), c.getAuthTag()]);
    return { k: eph.publicKey.export({ format: 'der', type: 'spki' }).toString('base64'), n: iv.toString('base64'), c: body.toString('base64') };
  }

  _open(rec, priv) {
    const eph = crypto.createPublicKey({ key: Buffer.from(rec.k, 'base64'), format: 'der', type: 'spki' });
    const shared = crypto.diffieHellman({ privateKey: priv, publicKey: eph });
    const key = crypto.hkdfSync('sha256', shared, Buffer.alloc(0), Buffer.from('twindesk history'), 32);
    const body = Buffer.from(rec.c, 'base64');
    const d = crypto.createDecipheriv('aes-256-gcm', Buffer.from(key), Buffer.from(rec.n, 'base64'));
    d.setAuthTag(body.subarray(body.length - 16));
    return JSON.parse(Buffer.concat([d.update(body.subarray(0, body.length - 16)), d.final()]).toString('utf8'));
  }

  // New items (each with at, ms): sealed and added to the file. Nothing when it's off.
  add(items) {
    if (!this.on || !items || !items.length) return;
    const list = items.filter((x) => x && Number(x.at)).map((x) => ({ ...x }));
    if (!list.length) return;
    try {
      const rec = { t: Math.max(...list.map((x) => Number(x.at))), ...this._seal(list) };
      fs.appendFileSync(this.file, JSON.stringify(rec) + '\n', { mode: 0o600 });
      if (this.unlocked) this.unlocked = merge(list, this.unlocked, this.max);
    } catch (_) { /* not kept this time */ }
  }

  // Everything kept (newest first), reading the private key once a session; then the file is
  // written again as one line without what's older than days.
  unlock() {
    if (!this.on) return [];
    if (this.unlocked) return this.unlocked.filter((x) => x.at >= Date.now() - this.days * DAY);
    let lines = [];
    let whole = true; // the log read in full: only then may it be rewritten
    try { lines = fs.readFileSync(this.file, 'utf8').split('\n').filter(Boolean); } catch (e) { whole = e.code === 'ENOENT'; }
    const since = Date.now() - this.days * DAY;
    let items = [];
    let bad = false; // a line that did not open: kept, so the log is not compacted over it
    if (lines.length) {
      const { value: k } = Safe.readJson(this.keyFile, null, { valid: (k) => !!publicKeyOf(k) });
      if (!k) return [];
      const priv = crypto.createPrivateKey({ key: this.wrap.decrypt(Buffer.from(k.priv, 'base64')), format: 'der', type: 'pkcs8' });
      for (const l of lines) {
        try {
          const rec = JSON.parse(l);
          if (Number(rec.t) < since) continue;
          items = merge(this._open(rec, priv), items, Infinity);
        } catch (_) { bad = true; /* a broken line: skipped, and left in the file */ }
      }
    }
    items = items.filter((x) => Number(x.at) >= since).slice(0, this.max);
    this.unlocked = items;
    if (whole && !bad) this._compact();
    return items;
  }

  // Old lines go without opening them (their t), at start and now and then.
  prune() {
    if (!this.on) return;
    const since = Date.now() - this.days * DAY;
    try {
      const lines = fs.readFileSync(this.file, 'utf8').split('\n').filter(Boolean);
      // A line that does not parse is kept: it may be a record cut short by a power cut, and a
      // rewrite without it would drop it for good. Only lines whose time is surely old go.
      const keep = lines.filter((l) => { try { return Number(JSON.parse(l).t) >= since; } catch (_) { return true; } });
      if (keep.length !== lines.length) Safe.writeText(this.file, keep.length ? keep.join('\n') + '\n' : '', { mode: 0o600 });
    } catch (_) { /* none */ }
  }

  _compact() {
    try {
      if (!this.unlocked.length) { fs.rmSync(this.file, { force: true }); return; }
      const rec = { t: Math.max(...this.unlocked.map((x) => Number(x.at))), ...this._seal(this.unlocked) };
      Safe.writeText(this.file, JSON.stringify(rec) + '\n', { mode: 0o600 });
    } catch (_) { /* the log stays as it was */ }
  }

  clear() {
    this.unlocked = this.on ? [] : null;
    for (const f of [this.file, Safe.keptName(this.file)]) { try { fs.rmSync(f, { force: true }); } catch (_) { /* gone */ } }
  }

  // Clear: the saved history goes and the page's pinned rows are saved in its place, one saved row
  // for each row given. rows: the page's pinned items, already one for each pin. The only caller,
  // HistoryKeeper._hookClear, removes duplicates on the page's whole text (pagePins in
  // histkeeper.js). Rows here carry clipped text, so two different pins can have the same text and
  // this method must not merge rows by it. The page decides which pins exist, before and after an
  // unlock, so a row unpinned there is not kept, whatever its saved copy says. A Clear never reads
  // the safe storage.
  clearUnpinned(rows = []) {
    if (!this.on) return;
    const pinned = rows.filter((x) => x && x.pinned);
    if (!this.unlocked) {
      this.clear();
      this.add(pinned);
      return;
    }
    this.unlocked = pinned.map((x) => ({ ...x }))
      .sort((a, b) => Number(b.at) - Number(a.at)).slice(0, this.max);
    this._compact();
  }

  // Off: the saved history and the keys go, kept copies too (a .kept key file is still the key).
  forget() {
    this.unlocked = null;
    for (const f of [this.file, Safe.keptName(this.file), this.keyFile, Safe.keptName(this.keyFile)]) {
      try { fs.rmSync(f, { force: true }); } catch (_) { /* gone */ }
    }
  }
}

// Newest first, the same item (its id, else its time and text) once.
function merge(a, b, max) {
  const seen = new Set();
  const out = [];
  for (const x of [...a, ...b].sort((p, q) => Number(q.at) - Number(p.at))) {
    const k = x.id ? 'i' + x.id : 't' + x.at + ':' + (x.text || x.title || '');
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(x);
    if (out.length >= max) break;
  }
  return out;
}

// Electron's safeStorage as the wrap (asked for only when called).
function safeWrap() {
  const ss = () => require('electron').safeStorage;
  return {
    encrypt: (buf) => ss().encryptString(buf.toString('base64')),
    decrypt: (buf) => Buffer.from(ss().decryptString(buf), 'base64'),
  };
}

module.exports = { HistKeep, merge, safeWrap, DAYS };
