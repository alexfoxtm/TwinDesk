// TwinDesk — Copyright (C) 2026 inukaasith, Erdoğan Yeşil. GPL-3.0, see LICENSE.
// Pairing (numeric comparison), paired.json, and `hello` auth.
//
// Events: 'change' — the pending request or the paired list changed;
//         'request' — a new code is ready to show (bring the window to the front).
'use strict';

const crypto = require('crypto');
const { EventEmitter } = require('events');
const { PhonePreviews } = require('../phone-preview.js');
const P = require('../../shared/protocol.js');
const { diagnosticRole, hostPair } = require('../../shared/debug-pair.js');
const { PairFails } = require('../../shared/pairfail.js');
const store = require('./store');

const HEX = (n) => new RegExp(`^[0-9a-f]{${n}}$`);
const RETURNS = 'phone-return-mesh.json';
const PROOF_MAX_LIFETIMES = 8; // lastIn is kept for lifetimes no credential names any more; this bounds it

// Bounds lastIn. It is filled by a grant (the new credential) and by every hello (the one let in),
// and lives for lifetimes no credential names any more, so a wait can still join its pairing. The
// live lifetime and the one just used are never dropped; a lifetime no credential names goes first.
function trimLastIn(e) {
  const keys = Object.keys(e.lastIn || {});
  if (keys.length <= PROOF_MAX_LIFETIMES) return false;
  const named = new Set([e.lifetime, ...(e.oldLifetimes || [])].filter((k) => typeof k === 'string' && k));
  const last = keys[keys.length - 1];
  // The live lifetime, the one a hello last used, and the newest entry are never dropped.
  const never = new Set([e.lifetime, e.lastUsed, last].filter((k) => typeof k === 'string' && k));
  const drop = [...keys.filter((k) => !named.has(k) && !never.has(k)), ...keys.filter((k) => named.has(k) && !never.has(k))];
  for (const k of drop) {
    if (Object.keys(e.lastIn).length <= PROOF_MAX_LIFETIMES) break;
    delete e.lastIn[k];
  }
  return Object.keys(e.lastIn).length < keys.length;
}

// One paired record read from disk, made whole: every credential (tokenHash, and each oldHashes
// string) has its own lifetime beside it. oldHashes stays an array of plain strings so the released
// version still reads it. A record from an older version takes the old pairing value as its id once.
function normalize(e) {
  if (!e || typeof e !== 'object' || Array.isArray(e)) return false;
  let changed = false;
  if (typeof e.tokenHash !== 'string') e.tokenHash = '';
  if (typeof e.lifetime !== 'string' || !e.lifetime) { e.lifetime = e.tokenHash ? P.pairIdOfHash(e.tokenHash) : P.randomHex(16); changed = true; }
  const hashes = Array.isArray(e.oldHashes) ? e.oldHashes.filter((h) => typeof h === 'string' && h) : [];
  if (!Array.isArray(e.oldHashes) || hashes.length !== e.oldHashes.length) { e.oldHashes = hashes; changed = true; }
  const lifes = Array.isArray(e.oldLifetimes) ? e.oldLifetimes : [];
  if (lifes.length !== hashes.length) {
    // A record from round 2 had one lifetime for every credential: each kept hash takes it.
    e.oldLifetimes = hashes.map((h, i) => (typeof lifes[i] === 'string' && lifes[i] ? lifes[i] : e.lifetime));
    changed = true;
  }
  if (!e.lastIn || typeof e.lastIn !== 'object' || Array.isArray(e.lastIn)) { e.lastIn = {}; changed = true; }
  if (e.tokenHash && !e.lastIn[e.lifetime]) { e.lastIn[e.lifetime] = e.tokenHash; changed = true; }
  for (let i = 0; i < hashes.length; i++) if (!e.lastIn[e.oldLifetimes[i]]) { e.lastIn[e.oldLifetimes[i]] = hashes[i]; changed = true; }
  if (trimLastIn(e)) changed = true;
  if (e.oldHashes && !e.oldHashes.length) { delete e.oldHashes; delete e.oldLifetimes; changed = true; }
  return changed;
}

class Pairing extends EventEmitter {
  // identity: {macId, macName, fp}. storage: {read, write} (default: store.js). No client is refused
  // because another one is connected (mesh, docs/mesh.md): one pairing at a time.
  constructor(server, identity, { storage } = {}) {
    super();
    this.store = storage || store;
    this.server = server;
    this.id = identity;
    const raw = this.store.read('paired.json', []);
    // {} or another non-list is treated as an empty list, as broken JSON is, and is not written back
    // until something is really saved.
    this.paired = Array.isArray(raw) ? raw : [];
    // Records saved before the lifetime id existed get one once, and every credential gets its own;
    // saved before it is used.
    let upgraded = false;
    for (const e of this.paired) if (normalize(e)) upgraded = true;
    if (upgraded) this._save();
    const saved = this.store.read(RETURNS, []);
    this.returnPairs = new Set(this.paired.filter((e) =>
      e.os === P.OS.ANDROID && Array.isArray(saved) && saved.includes(e.tokenHash)).map((e) => e.tokenHash));
    this.previews = new PhonePreviews(this);
    this.pending = null; // {ctx, id, name, commit, nm, nw, code, confirmed, allowed, timer}
    this.fails = new PairFails(); // failed pairings per address: a lockout after too many (#136)
    server.on('preauth', (ctx, msg) => this._onMessage(ctx, msg));
    server.on('closed', (ctx) => this._onClosed(ctx));
    server.on('client', (ctx) => {
      if (ctx.os === P.OS.ANDROID) this._setReturn(ctx.deviceId, true);
    });
    server.on('noreclaim', (id) => this._setReturn(id, false));
  }

  diagnosticPair(id) {
    const p = this.paired.find(x => x.id === id);
    return p ? { identity: hostPair(p), os: diagnosticRole(p.diagnosticOs) } : null;
  }

  list() {
    return this.paired.map(({ id, name, os, pairedAt, lastSeen }) => ({ id, name, os: os || P.OS.WIN, pairedAt, lastSeen }));
  }

  // The saved pairing lifetime id of a device (the same value ctx.pairId carries), or '' when it is
  // not paired any more. With several credentials it is the live one (the one a hello authenticates
  // as), so a file queued for a device that is away is not dropped for holding an older hash too.
  pairIdOf(id) {
    const e = this.paired.find((x) => x.id === id);
    if (!e) return '';
    const lives = new Set([e.lifetime, ...(e.oldLifetimes || [])].filter((x) => typeof x === 'string' && x));
    if (lives.size === 1) return [...lives][0];
    if (typeof e.lifetime === 'string' && e.lifetime) return e.lifetime;
    const keys = e.lastIn ? Object.keys(e.lastIn) : [];
    return keys.length ? keys[keys.length - 1] : '';
  }

  // Is this lifetime still in the saved record (a credential, or a lifetime lastIn keeps for a
  // wait that a proof can still join)? A tagged `last` is checked against it for a new send.
  hasLifetime(id, pair) {
    const e = this.paired.find((x) => x.id === id);
    if (!e || typeof pair !== 'string' || !pair) return false;
    return e.lifetime === pair || (e.oldLifetimes || []).includes(pair) || !!(e.lastIn && e.lastIn[pair]);
  }

  // The credential a presented token is: its hash and the lifetime it carries.
  _credential(e, token) {
    if (P.tokenMatches(token, e.tokenHash)) return { hash: e.tokenHash, lifetime: e.lifetime, current: true };
    for (let i = 0; i < (e.oldHashes || []).length; i++) {
      if (P.tokenMatches(token, e.oldHashes[i])) return { hash: e.oldHashes[i], lifetime: e.oldLifetimes[i] || '' };
    }
    return null;
  }

  // The optional hello proof (docs/protocol.md), checked in constant time against every lifetime
  // this device remembers a credential for: it returns the lifetime joined, or ''. `of` is the
  // lifetime the guest believes it was let in under (32 or 64 hex: an older record's token hash too),
  // and a proof is accepted for any kept lifetime, so one lost welcome does not lose the pairing.
  _proofOk(e, pl, token) {
    if (!pl || typeof pl !== 'object' || pl.v !== 1 || !(HEX(32).test(pl.of || '') || HEX(64).test(pl.of || '')) || !HEX(64).test(pl.h || '')) return '';
    const got = Buffer.from(pl.h, 'hex');
    for (const [of, last] of Object.entries(e.lastIn || {})) {
      if (typeof last !== 'string' || !last) continue;
      const want = Buffer.from(P.pairProof(last, this.id.macId, e.id, token), 'hex');
      if (got.length === want.length && crypto.timingSafeEqual(got, want)) return of;
    }
    return '';
  }

  // What the control window shows about an in-progress request.
  pendingView() {
    const p = this.pending;
    return p && { name: p.name, os: p.os, code: p.code, confirmed: p.confirmed, allowed: p.allowed, wired: p.wired, qr: p.qr };
  }

  touch(id) {
    const e = this.paired.find((x) => x.id === id);
    if (!e) return;
    e.lastSeen = Date.now();
    this._save();
  }

  forget(id) {
    this._setReturn(id, false);
    // A pairing from it still going would add it straight back when it finishes: it ends here.
    const p = this.pending;
    if (p && p.id === id) { this._clear(); this.server.fail(p.ctx, P.E.PAIR_REFUSED, 'The pairing was forgotten'); }
    const gone = this.paired.find((x) => x.id === id);
    const pair = gone && typeof gone.lifetime === 'string' ? gone.lifetime : '';
    this.paired = this.paired.filter((x) => x.id !== id);
    this._save();
    this.server.closeDevice(id, P.E.BAD_TOKEN, 'This Mac forgot the pairing', pair);
    this.emit('change');
  }

  // A pairing without the 6-digit flow, for a device the mesh introduces (shared/intro.js): the same
  // entry as a finished pairing. Returns the credential for the guest, or null (bad id, list full).
  grantFor({ id, name, os } = {}) {
    if (typeof id !== 'string' || !id || id.length > 128 || id === this.id.macId) return null;
    if (!this.paired.some((x) => x.id === id) && this.paired.length >= P.MAX_DEVICES) return null;
    const token = P.randomHex(32);
    const now = Date.now();
    // The token it has may still be one of the last ones: a grant can be lost on its way (the introducer
    // gone, or the device already linked), and with only the new one valid it was 'not paired' at its
    // next connect and forgot this computer for good. The last two stay valid with the new one.
    this._setReturn(id, false);
    const prev = this.paired.find((x) => x.id === id);
    // Every credential keeps its own lifetime; the new one always gets a new lifetime. The receiver
    // proves continuity itself in its next hello (docs/protocol.md), which may move it back.
    const oldHashes = prev ? [prev.tokenHash].concat(prev.oldHashes || []).filter((h) => typeof h === 'string').slice(0, 2) : [];
    const oldLifetimes = prev ? [prev.lifetime].concat(prev.oldLifetimes || []).slice(0, oldHashes.length) : [];
    const lastIn = prev && prev.lastIn ? { ...prev.lastIn } : {};
    // The lifetime is derived from the token itself, so both sides compute the same one and the
    // token cannot be read back from it (shared/protocol.js). A hello proof may move it back to the
    // lifetime the receiver was already let in under.
    const lifetime = P.pairIdOfToken(token) || P.randomHex(16);
    const entry = {
      id, name: String(name || 'Device').slice(0, 64), os: Object.values(P.OS).includes(os) ? os : P.OS.WIN,
      tokenHash: P.sha256Hex(token), lifetime, pairedAt: now, lastSeen: now,
      ...(oldHashes.length ? { oldHashes, oldLifetimes } : {}),
      lastIn: { ...lastIn, [lifetime]: P.sha256Hex(token) },
      ...(prev && prev.lastUsed ? { lastUsed: prev.lastUsed } : {}),
    };
    trimLastIn(entry);
    this.paired = this.paired.filter((x) => x.id !== id);
    this.paired.push(entry);
    this._save();
    // A proved renewal is moved back to prev's lifetime at its first hello: the marker names it,
    // so PairSync can tell a renewal from a new pairing, also after a restart.
    const provedFrom = prev && typeof prev.lifetime === 'string' ? prev.lifetime : '';
    this.server.emit('paired', { id, lifetime, ...(provedFrom ? { provedFrom } : {}) });
    console.log(`[pairing] introduced ${entry.name} (${id}) by the mesh`);
    this.emit('change');
    return { token, macId: this.id.macId, macName: this.id.macName, os: P.OS.MAC, fp: this.id.fp };
  }

  // Local Allow / Deny.
  respond(allow) {
    const p = this.pending;
    if (!p) return;
    if (!allow) return this._abort(P.E.PAIR_REFUSED, 'The Mac user denied pairing');
    if (!p.code) return; // nothing to compare yet
    p.allowed = true;
    this.emit('change');
    this._maybeFinish();
  }

  _save() {
    this.store.write('paired.json', this.paired);
  }

  _setReturn(id, allow) {
    const e = this.paired.find((entry) => entry.id === id && entry.os === P.OS.ANDROID);
    if (!e || this.returnPairs.has(e.tokenHash) === allow) return;
    if (allow) this.returnPairs.add(e.tokenHash);
    else this.returnPairs.delete(e.tokenHash);
    try {
      this.store.write(RETURNS, [...this.returnPairs]);
    } catch (error) {
      this.returnPairs.clear();
      try { require('fs').unlinkSync(this.store.filePath(RETURNS)); }
      catch (removeError) {
        if (removeError.code !== 'ENOENT') console.error('[pairing] automatic return revocation failed:', removeError.code);
      }
      console.error('[pairing] automatic return disabled:', error.code || 'write');
    }
  }

  _onMessage(ctx, msg) {
    if (msg.t === P.T.HELLO) return this._hello(ctx, msg);

    const p = this.pending;
    if (msg.t === P.T.PAIR_START) {
      if (this.fails.locked(ctx.address)) {
        return this.server.fail(ctx, P.E.PAIR_REFUSED, 'Too many failed pairing attempts from this address; wait a few minutes and try again');
      }
      if (p && p.ctx !== ctx) return this.server.fail(ctx, P.E.BUSY, 'Another pairing is in progress');
      if (p) return this.server.fail(ctx, P.E.BAD_MESSAGE, 'Pairing already started');
      if (msg.v !== P.PROTOCOL_VERSION) {
        return this.server.fail(ctx, P.E.VERSION_MISMATCH, `Mac speaks protocol v${P.PROTOCOL_VERSION}`);
      }
      if (typeof msg.id !== 'string' || !msg.id || typeof msg.commit !== 'string' || !HEX(64).test(msg.commit)) {
        this.fails.fail(ctx.address);
        return this.server.fail(ctx, P.E.BAD_MESSAGE, 'pair.start needs id and commit');
      }
      const embedded = !!ctx.embeddedPeer;
      if (embedded && (!P.isPhoneOs(msg.os) || !this.embeddedTailnet?.knows(msg.wired))) {
        return this.server.fail(ctx, P.E.PAIR_REFUSED, 'Open a fresh embedded Tailscale pairing QR on this Mac');
      }
      const nm = P.randomHex(16);
      this.pending = {
        ctx,
        id: msg.id,
        name: String(msg.name || 'PC').slice(0, 64),
        os: Object.values(P.OS).includes(msg.os) ? msg.os : P.OS.WIN,
        diagnosticOs: diagnosticRole(msg.os),
        commit: msg.commit,
        nm,
        nw: null,
        code: null,
        confirmed: false,
        allowed: false,
        // A phone on the USB cable, with the nonce wired.js sent it through adb (wired.knows):
        // no code to compare, only Allow here.
        wired: !embedded && !!(this.isWired && this.isWired(msg.wired)),
        embeddedNonce: embedded ? msg.wired : null,
        qr: embedded || !!(this.isQr && this.isQr(msg.wired)), // the same, by Connection's QR code: on the network
        timer: setTimeout(() => this._abort(P.E.PAIR_TIMEOUT, 'Pairing timed out'), P.PAIR_TIMEOUT_MS),
      };
      this.server.send(ctx, { t: P.T.PAIR_NONCE, nonce: nm, os: P.OS.MAC });
      return this.emit('change');
    }

    if (!p || p.ctx !== ctx) {
      if (msg.t === P.T.PAIR_CANCEL) return ctx.ws.close();
      return this.server.fail(ctx, P.E.BAD_MESSAGE, `"${msg.t}" without pair.start`);
    }

    switch (msg.t) {
      case P.T.PAIR_REVEAL:
        if (p.nw || typeof msg.nonce !== 'string' || !HEX(32).test(msg.nonce) || P.commitOf(msg.nonce) !== p.commit) {
          return this._abort(P.E.PAIR_REFUSED, 'Nonce does not match the commitment');
        }
        p.nw = msg.nonce;
        p.code = P.sasCode(this.id.fp, p.nw, p.nm);
        this.emit('change');
        this.emit('request');
        return;
      case P.T.PAIR_CONFIRM:
        if (!p.code) return this._abort(P.E.BAD_MESSAGE, 'pair.confirm before pair.reveal');
        p.confirmed = true;
        this.emit('change');
        return this._maybeFinish();
      case P.T.PAIR_CANCEL:
        this.fails.fail(p.ctx.address); // a cancel after an accepted start counts toward the lockout
        this._clear();
        ctx.ws.close();
        return;
      default:
        return this._abort(P.E.BAD_MESSAGE, `Unexpected "${msg.t}" during pairing`);
    }
  }

  _maybeFinish() {
    const p = this.pending;
    if (!p || !p.confirmed || !p.allowed) return;
    if (p.embeddedNonce && !this.embeddedTailnet?.knows(p.embeddedNonce)) {
      return this._abort(P.E.PAIR_REFUSED, 'The embedded Tailscale pairing QR expired');
    }
    const token = P.randomHex(32);
    const now = Date.now();
    this._setReturn(p.id, false);
    this.paired = this.paired.filter((x) => x.id !== p.id);
    // Derived from the token both sides hold, so the guest computes the same lifetime (H1): a
    // person paired these two devices, and a proof may still move it back to an older one.
    const lifetime = P.pairIdOfToken(token) || P.randomHex(16);
    const tokenHash = P.sha256Hex(token);
    this.paired.push({
      id: p.id, name: p.name, os: p.os, diagnosticOs: p.diagnosticOs, tokenHash, pairedAt: now, lastSeen: now,
      lifetime, lastIn: { [lifetime]: tokenHash }, // the credential that will first be let in
      ...(p.embeddedNonce ? { tailNode: p.ctx.embeddedPeer } : {}),
    });
    this._save();
    this.server.emit('paired', { id: p.id, lifetime: this.pairIdOf(p.id) }); // a new pairing: fresh switches
    // A re-pair replaces the credential: the session already live under this id loses its authority
    // now, not when its socket closes. It is not a Forget, so no 'forget' event.
    this.server.revokeDevice(p.id, P.E.BAD_TOKEN, 'This Mac paired again');
    this.fails.clear(p.ctx.address);
    this.server.send(p.ctx, { t: P.T.PAIR_OK, token, macId: this.id.macId, macName: this.id.macName, os: P.OS.MAC, mesh: 1 });
    console.log(`[pairing] paired with ${p.name} (${p.id})`);
    if (p.embeddedNonce) this.embeddedTailnet.consume(p.embeddedNonce);
    else if (p.qr && this.consumeQr) this.consumeQr(); // a QR pairing that went through: the link is single-use
    this._clear();
  }

  _hello(ctx, msg) {
    if (msg.v !== P.PROTOCOL_VERSION) {
      return this.server.fail(ctx, P.E.VERSION_MISMATCH, `Mac speaks protocol v${P.PROTOCOL_VERSION}`);
    }
    const e = this.paired.find((x) => x.id === msg.id);
    const cred = e ? this._credential(e, msg.token) : null;
    const currentToken = !!cred && cred.current === true;
    // A retained mesh token cannot establish a new transport identity.
    const newTailBinding = currentToken && ctx.embeddedPeer && e.tailNode == null &&
      P.isPhoneOs(e.os) && msg.os === e.os;
    const tailOk = !ctx.embeddedPeer || !!(e && (ctx.embeddedPeer === e.tailNode || newTailBinding));
    if (!cred || !tailOk) {
      return this.server.fail(ctx, P.E.BAD_TOKEN, 'Not paired with this Mac');
    }
    // The receiving side proves continuity itself: a right hello proof moves this new credential
    // back to the lifetime it was let in under, saved before it is used.
    let moved = false;
    if (currentToken && msg.pl) {
      const proved = this._proofOk(e, msg.pl, msg.token);
      if (proved) { e.lifetime = proved; moved = true; }
    }
    // The pairing lifetime a notification click is bound to (shared/notif-origin.js users): the
    // credential that authenticated, never the record as it is now.
    ctx.pairId = moved ? e.lifetime : cred.lifetime;
    // Remember the credential that last got in, for the lifetime it opened (it may outlive oldHashes).
    // Newest last, bounded: the live lifetime and the one just used are never the ones dropped.
    const lastIn = { ...(e.lastIn || {}) };
    delete lastIn[ctx.pairId];
    lastIn[ctx.pairId] = cred.hash;
    e.lastIn = lastIn;
    e.lastUsed = ctx.pairId; // kept by the bound: the credential last let in is never dropped
    trimLastIn(e);
    if (moved) this._save();
    // The same question at the commit: that exact credential is still saved, and its lifetime is
    // still the one this session opened. One rule, one function (_credential).
    const opened = ctx.pairId;
    const openedHash = cred.hash;
    ctx.credentialCheck = () => {
      const cur = this.paired.find((x) => x.id === e.id);
      if (!cur) return false;
      const again = this._credential(cur, msg.token);
      return !!again && again.hash === openedHash && again.lifetime === opened;
    };
    // A route update can arrive long after hello. Retained grants and replaced pairs cannot authorize one.
    const { tokenHash, os } = e;
    ctx.canShareMacRoute = currentToken && P.isPhoneOs(os) && msg.os === os
      ? () => this.paired.includes(e) && e.tokenHash === tokenHash && e.os === os && ctx.deviceId === e.id
      : null;
    let gate;
    if (msg.rc === 1) {
      if (e.os !== P.OS.ANDROID || msg.os !== P.OS.ANDROID) {
        return this.server.fail(ctx, P.E.BAD_MESSAGE, 'Reclaim is only for a paired phone');
      }
      gate = () => this.paired.includes(e) && this.returnPairs.has(e.tokenHash);
      if (!gate()) return this.server.fail(ctx, P.E.RELEASED, 'The Mac disconnected');
      ctx.automaticReturn = true;
      ctx.returnBase = this.server.clients.get(e.id);
    }
    if (typeof msg.name === 'string' && msg.name && msg.name !== e.name) e.name = msg.name.slice(0, 64);
    // Keep the paired role for diagnostic authorization while preserving general hello metadata.
    ctx.diagnosticPair = P.tokenMatches(msg.token, e.tokenHash) && msg.os === e.diagnosticOs ? hostPair(e) : null;
    if (Object.values(P.OS).includes(msg.os)) e.os = msg.os;
    e.lastSeen = Date.now();
    this._save();
    ctx.ilWanted = !ctx.embeddedPeer && msg.il && typeof msg.il === 'object' ? msg.il : null; // the input lane (shared/inputlane.js)
    ctx.fx2Wanted = !ctx.embeddedPeer && msg.fx2 === 1; // … and the files engine (shared/meshfx2.js)
    if (!ctx.embeddedPeer && msg.netem === 1) ctx.netemRequested = true;
    // Only the current paired iOS identity may request video. Android's broader em grant stays separate.
    ctx.embeddedScreenOnly = !!ctx.embeddedPeer && os === P.OS.IOS && !!ctx.canShareMacRoute && msg.es === 1;
    ctx.embeddedScreenInput = ctx.embeddedScreenOnly && msg.esi === 1;
    ctx.embeddedMediaWanted = !!ctx.embeddedPeer && e.os === P.OS.ANDROID && msg.em === 1;
    if (e.os === P.OS.ANDROID && msg.pa === 1) {
      ctx.appsPair = P.sha256Hex(`phone apps:${e.id}:${e.tokenHash}`);
      ctx.appsRequestId = msg.par === 1;
    }
    ctx.fxWanted = !ctx.embeddedPeer && msg.fx === 1; // fast files (shared/fastfile.js): the bytes over HTTPS, a token of this session
    ctx.mesh = !!msg.mesh; // the device speaks the mesh (docs/mesh.md): it gets the roster
    this.previews.authorize(ctx, e);
    this.server.authenticate(ctx, { deviceId: e.id, name: e.name, os: e.os || P.OS.WIN, cable: msg.cable }, {
      t: P.T.WELCOME, v: P.PROTOCOL_VERSION, macId: this.id.macId, macName: this.id.macName, os: P.OS.MAC, mesh: 1,
      ...(ctx.embeddedScreenOnly ? { es: 1 } : {}),
      ...(ctx.embeddedScreenInput ? { esi: 1 } : {}),
      ...(ctx.appsPair ? { pa: 1 } : {}),
      ...(e.os === P.OS.ANDROID ? { rc: 1 } : {}),
      tail: require('../../shared/tailnet.js').mine(), // its Tailscale addresses, for reconnecting away from this network (#161)
      lan: require('../../shared/lanaddrs.js').mine(), lanPort: this.server.port, // its LAN addresses: a phone on Bluetooth moves to the Wi-Fi without discovery (#287)
    }, gate);
    // Embedded HELLO authenticates synchronously. Learn its witnessed node only after admission.
    if (newTailBinding && ctx.authed && e.tailNode == null && this.paired.includes(e)) {
      e.tailNode = ctx.embeddedPeer;
      this._save();
    }
    this.emit('change');
  }

  _abort(code, message) {
    const p = this.pending;
    if (!p) return;
    this.fails.fail(p.ctx.address); // a denial, a wrong code, a timeout: all count toward the lockout
    this._clear();
    this.server.fail(p.ctx, code, message);
  }

  _clear() {
    if (!this.pending) return;
    clearTimeout(this.pending.timer);
    this.pending = null;
    this.emit('change');
  }

  _onClosed(ctx) {
    if (this.pending && this.pending.ctx === ctx) {
      this.fails.fail(ctx.address); // a socket dropped mid-pairing counts like a cancel
      this._clear();
    }
    if (ctx.authed && ctx.deviceId) this.touch(ctx.deviceId);
    this.emit('change');
  }
}

module.exports = { Pairing };
