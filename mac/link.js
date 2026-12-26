// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Guest role: this Mac connects to another Mac that hosts.
// WSS client with certificate pinning, pairing as the initiator, hello, liveness, reconnect.
// Same protocol as windows/link.js; stored hosts live in hosts.json.
//
// Events: 'change' — status/pairing changed; 'welcome' (msg); 'closed'; 'message' (msg); 'rtt'.
'use strict';

const WebSocket = require('ws');
const { EventEmitter } = require('events');
const P = require('../shared/protocol.js');
const Tailnet = require('../shared/tailnet.js');
const Quiet = require('../shared/quiet.js'); // idle sessions stop pinging every second (#143)
const { PairLimit, versionMessage } = require('../shared/pairlimit.js');
const store = require('./store');

const T = P.T;
// A device id is 32 lowercase hex characters, or a lowercase UUID (8-4-4-4-12 hex): a newline,
// a path, uppercase or a prefix is not one, and a pairing that sends one is refused.
const DEVICE_ID = /^(?:[0-9a-f]{32}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/;
// How long a pressed Connect counts: its Take over and the address it gave. By the wall clock, which goes
// on while this Mac sleeps. Room for a handshake that times out and a retry: 5 s when nothing answers, up to
// 10 s when something takes the connection and then says nothing.
const PRESS_MS = 15 * 1000;
const PAIR_ERRORS = {
  [P.E.PAIR_REFUSED]: 'Pairing was refused.',
  [P.E.PAIR_TIMEOUT]: 'Pairing timed out.',
  [P.E.BUSY]: 'That computer is busy with another device.',
  [P.E.VERSION_MISMATCH]: 'That computer runs a different TwinDesk version. Update both.',
};

class Link extends EventEmitter {
  // id: {macId, macName}; canConnect() -> false while this Mac hosts a session;
  // inbound() -> the session it hosts (server.js ctx) or null, endInbound(ctx) ends that one
  constructor(id, { canConnect = () => true, resolve = () => null, inbound = () => null, endInbound = () => {} } = {}) {
    super();
    this.id = id;
    this.canConnect = canConnect;
    this.inbound = inbound;
    this.endInbound = endInbound;
    this.resolve = resolve; // hostId -> {address, port} seen by discovery
    this.hosts = store.read('hosts.json', []); // [{id, name, os, address, port, fp, token, lastSeen}]
    this.pairState = null; // {phase, address, port, name, code, error}
    this.status = { state: 'idle', message: '' };
    this.ws = null;
    this.mode = null; // 'session' | 'pair'
    this.authed = false;
    this.host = null; // the stored host we are connected/connecting to
    // Where discovery last saw a host, tried but not yet believed: anyone on the network can send a
    // beacon with its id (and its fingerprint, which beacons show). The host's address becomes it once a
    // session is up there; a different certificate there only makes it an address not to try again.
    this.badAt = new Set(); // 'address:port' where something else answered, till the next session
    this.silentSeen = new Map(); // hostId -> Set<'address:port'> that did not answer, till that host's stored address fails or next session
    this.dialSeen = null; // discovery's entry this attempt dials
    this.ctx = null; // peer context while authed
    this.attempt = 0;
    // Disconnect here, or the host let us go / another device took over: no reconnecting by itself
    // until connect(). {why: 'local' | released | replaced, message}
    this.stopped = null;
    // The host reported it is asleep: no retries until it invites us after waking (or Connect).
    this.asleep = false;
    this.saidBy = null; // the id of the host that said the latest of stopped, asleep, busyBy
    // Take over ends another device's session on the host: only a hello to the host Connect was pressed for
    // carries it, and only shortly after the press (_hello).
    this.takeover = false;
    this.pressedAt = 0; // when Connect was pressed
    this.pressedId = null; // the host it was for: the one named, else the first one dialled for it
    this.retired = null; // { id } of an active guest host just retired to switch to another host
    this.given = null; // {address, port} Connect named for that host, not yet believed (as dialSeen)
    this.silent = new Set(); // 'address:port' dialled since that press where nothing answered
    this.dialled = ''; // the 'address:port' of the latest dial, and whether anything answered
    this.opened = false;
    this.busyBy = ''; // the host is in use by someone else: tried again now and then
    this.timers = {};
    this.pairLimit = new PairLimit((why) => this._pairFailed(why)); // shared/pairlimit.js
  }

  start() {
    this._scheduleReconnect(500);
  }

  stop() {
    clearTimeout(this.timers.reconnect);
    this._closeSocket();
  }

  // The public host rows. pushState reads them on every change; the stored token and fingerprint stay out.
  // An in-place rename or lastSeen still builds a new list. The previous list is left as it was.
  _publicHosts() {
    const hosts = this.hosts;
    const prev = this._hostPub;
    if (prev && prev.src === hosts && prev.n === hosts.length) {
      let same = true;
      for (let i = 0; i < hosts.length; i++) {
        const h = hosts[i], row = prev.rows[i];
        if (h.id !== row.id || h.name !== row.name || h.os !== row.os || h.address !== row.address || h.lastSeen !== row.lastSeen) { same = false; break; }
      }
      if (same) return prev.rows;
    }
    const rows = hosts.map(({ id, name, os, address, lastSeen }) => ({ id, name, os, address, lastSeen }));
    this._hostPub = { src: hosts, n: hosts.length, rows };
    return rows;
  }

  view() {
    const said = this.stopped ? this.stopped.why !== 'local' : (this.asleep || !!this.busyBy);
    const busy = this.authed ? '' : this.busyBy;
    const forHost = said && this.hosts.some((h) => h.id === this.saidBy) ? this.saidBy : '';
    const hosts = this._publicHosts();
    const pair = this.pairState;
    const cached = this._viewCache;
    if (cached && cached.status === this.status && cached.busy === busy && cached.forHost === forHost && cached.hosts === hosts && cached.pair === pair) {
      if (!pair) return cached.view;
      const prev = cached.pairFields;
      if (prev.phase === pair.phase && prev.code === pair.code && prev.error === pair.error && prev.address === pair.address && prev.port === pair.port && prev.name === pair.name) return cached.view;
    }
    const view = {
      status: { ...this.status, busy, forHost },
      pairing: pair ? { ...pair } : null,
      hosts,
    };
    this._viewCache = {
      status: this.status, busy, forHost, hosts, pair, view,
      pairFields: pair ? { phase: pair.phase, code: pair.code, error: pair.error, address: pair.address, port: pair.port, name: pair.name } : null,
    };
    return view;
  }

  send(obj) {
    if (!this.authed || !this.ws || this.ws.readyState !== WebSocket.OPEN) return false;
    Quiet.sent(this.ws, obj);
    this.ws.send(JSON.stringify(obj));
    return true;
  }

  startPairing({ address, port, name }) {
    clearTimeout(this.timers.reconnect);
    this.pairState = { phase: 'connecting', address, port: port || P.PORT, name: name || address, code: '', error: '' };
    this._connect('pair');
    this._changed();
  }

  confirmCode() {
    const ps = this.pairState;
    if (!ps || ps.phase !== 'code' || this.mode !== 'pair') return;
    this._raw({ t: T.PAIR_CONFIRM });
    ps.phase = 'waiting';
    this._changed();
  }

  cancelPair() {
    if (!this.pairState) return;
    if (this.mode === 'pair' && this.pairState.phase !== 'failed') this._raw({ t: T.PAIR_CANCEL });
    this.pairState = null;
    if (this.mode === 'pair') this._closeSocket();
    this._changed();
    this._scheduleReconnect();
  }

  forget(hostId) {
    clearTimeout(this.timers.reconnect); // it may be waiting to dial this host
    const current = !!this.host && this.host.id === hostId;
    if (current) this._closeSocket();
    // A pairing attempt has no stored host (_connect), but what the last one said still holds the others back.
    if (current || (!this.host && this.saidBy === hostId)) {
      // What this host said (asleep, in use, let us go) and a Take over meant for it go with it, or the
      // others are never tried. Our own Disconnect was not about this host: it holds until Connect.
      this.asleep = false;
      this.busyBy = '';
      this.lastError = '';
      this.takeover = false;
      if (this.retired && this.retired.id === hostId) this.retired = null;
      if (this.stopped && this.stopped.why !== 'local') this.stopped = null;
      if (!this.stopped && this.status.state === 'stopped') this._setStatus('reconnecting', '');
    }
    if (this.saidBy === hostId) this.busyBy = ''; // also while another one is dialled: it is not that one's word
    this.hosts = this.hosts.filter((h) => h.id !== hostId);
    this._save();
    if (!this.hosts.length) this._setStatus('idle', '');
    else if (!this.ws) this._scheduleReconnect(); // the others are still wanted
    this._changed();
  }

  // Another session ended or started on this Mac: try again / stand back.
  poke() {
    if (!this.ws && !this.pairState && !this.stopped) this._scheduleReconnect(300);
  }

  // Disconnect: stays away until Connect.
  disconnect() {
    this.stopped = { why: 'local', message: '' };
    this.retired = null;
    clearTimeout(this.timers.reconnect);
    if (this.authed) this._raw({ t: T.BYE }); // on purpose: the host doesn't wait for us
    this._closeSocket();
    this._setStatus('stopped', '');
  }

  // Connect again, or Take over (takeover: the host's session with another device ends).
  // prefer: a host id, or {id, address, port} from Connect by address, so that host is the one dialled.
  // pressedAt: when the user initiated Connect (preserved across delayed follow-ups so sleep cannot refresh PRESS_MS).
  connect(takeover = false, prefer = null, pressedAt = Date.now()) {
    if (!this.hosts.length || this.pairState) return;
    const named = prefer && typeof prefer === 'object' ? prefer : { id: prefer };
    // Switching from an active guest session to another saved host: retire the old guest session first,
    // and remember its id during this press window so its reverse poke() gets BUSY while the switch dials.
    if (this.ws && this.authed && named.id && this.host && this.host.id !== named.id) {
      this.retired = { id: this.host.id };
      this._raw({ t: T.BYE });
      this._closeSocket();
    } else if (!named.id || (this.retired && this.retired.id === named.id)) {
      this.retired = null;
    }
    this.stopped = null;
    this.asleep = false;
    this.busyBy = ''; // what it said before this press: its slow retry would outlast the press
    this.takeover = !!takeover;
    this.pressedAt = typeof pressedAt === 'number' ? pressedAt : Date.now();
    this.pressedId = named.id || (this.ws && this.host ? this.host.id : null); // a dial under way is the first one
    this.given = named.id && named.address ? { address: named.address, port: named.port } : null;
    this.silent.clear();
    this.silentSeen.clear();
    this.attempt = 0;
    this._scheduleReconnect(0);
  }

  // True while a manual switch away from `id` is still inside its press window (so a two-way peer
  // that pokes back after our BYE gets BUSY instead of hijacking this Mac before the new host answers).
  switchingFrom(id) {
    return !!this.retired && this.retired.id === id && this._pressed() && this.pressedId !== id;
  }

  // The last Connect was pressed a moment ago. A clock set back since then ends it too.
  _pressed() {
    const age = Date.now() - this.pressedAt;
    return age >= 0 && age < PRESS_MS;
  }

  // ---- connection ----

  _save() {
    store.write('hosts.json', this.hosts);
  }

  // at: another address for this attempt (its Tailscale one, shared/tailnet.js); the host's stays.
  // seen: where discovery sees it, dialed this attempt and saved once a session is up there.
  _connect(mode, host, at = '', seen = null) {
    this._closeSocket();
    clearTimeout(this.timers.reconnect);
    this.mode = mode;
    this.host = host || null;
    this.nw = this.nm = null;
    this.dialSeen = mode === 'session' ? seen : null;
    const target = mode === 'pair' ? this.pairState
      : seen ? { ...host, address: seen.address, port: seen.port } : { ...host, address: at || host.address };
    this.dialled = target.address + ':' + target.port;
    this.opened = false;
    const addr = typeof target.address === 'string' ? target.address : '';
    const dialHost = addr.includes(':') && !addr.startsWith('[') ? `[${addr}]` : addr;
    let ws;
    try {
      ws = new WebSocket(`wss://${dialHost}:${target.port}`, {
        rejectUnauthorized: false, // self-signed; the fingerprint is pinned instead
        maxPayload: P.MAX_PAYLOAD,
        handshakeTimeout: 5000,
      });
    } catch (err) {
      this.ws = null;
      this.lastError = (err && (err.code || err.message)) || 'Invalid address';
      this._onClose();
      return;
    }
    this.ws = ws;
    let seenFp = '';
    ws.on('upgrade', (res) => { seenFp = P.normFingerprint(res.socket.getPeerCertificate().fingerprint256); });
    ws.on('open', () => ws === this.ws && this._onOpen(seenFp, target.address));
    ws.on('message', (data, isBinary) => ws === this.ws && !isBinary && this._onMessage(String(data)));
    ws.on('error', (err) => { if (ws === this.ws) this.lastError = err.code || err.message; });
    ws.on('close', () => ws === this.ws && this._onClose());
  }

  _onOpen(seenFp, address) {
    this.opened = true;
    this.seenFp = seenFp;
    this.address = address;
    this.lastRx = Date.now();
    this.lastError = '';
    if (this.mode === 'pair') {
      this.nw = P.randomHex(16);
      this._raw({ t: T.PAIR_START, v: P.PROTOCOL_VERSION, id: this.id.macId, name: this.id.macName, os: P.OS.MAC, commit: P.commitOf(this.nw) });
      this.pairState.phase = 'starting';
      return this._changed();
    }
    if (!seenFp || seenFp !== this.host.fp) {
      const seen = this.dialSeen;
      this._closeSocket();
      if (seen || address !== this.host.address) {
        // Not where the host was: whatever told us it was there (a beacon) was wrong. Not that one again.
        if (seen) {
          this.badAt.add(seen.address + ':' + seen.port);
          this._dropGiven(); // Connect's address: the known one is next
        }
        this.lastError = 'Another device answered at ' + address;
        return this._scheduleReconnect();
      }
      // The pressed host is out of sight and something else has its address: that does not hold back one in sight.
      if (this.host.id === this.pressedId && !this._inSight(this.host) && this.hosts.some((h) => this._inSight(h))) {
        this.silent.add(this.dialled);
        this.lastError = 'Another device answered at ' + address;
        return this._scheduleReconnect();
      }
      return this._setStatus('identity_changed', `${this.host.name} looks different now. Forget it and pair again.`);
    }
    this._hello();
  }

  _hello() {
    if (!this._pressed()) this.takeover = false;
    const take = this.takeover && (!this.pressedId || this.pressedId === this.host.id); // another host is only asked
    this._raw({ t: T.HELLO, v: P.PROTOCOL_VERSION, id: this.id.macId, name: this.id.macName, os: P.OS.MAC, token: this.host.token, fx: 1, ...(this.fx2Hello && this.fx2Hello() ? { fx2: 1 } : {}), ...(this.fxPlainHello ? this.fxPlainHello() : {}), ...this._ilHello(), ...(take ? { takeover: true } : {}) });
    this.timers.hello = setTimeout(() => {
      this.lastError = 'No answer';
      if (this.ws) this.ws.terminate();
    }, P.HELLO_TIMEOUT_MS);
  }

  // The input lane (shared/inputlane.js): its port, when this app has one (peer.js sets ilHello).
  _ilHello() {
    const il = this.ilHello ? this.ilHello() : null;
    return il ? { il } : {};
  }

  _onMessage(text) {
    let msg;
    try {
      msg = JSON.parse(text);
    } catch {
      return;
    }
    if (!msg || typeof msg.t !== 'string') return;
    this.lastRx = Date.now();
    if (this.ctx) this.ctx.lastRx = this.lastRx;
    if (this.authed && Quiet.seen(this.ws, msg)) return; // `idle {on}`: the other end's side of a quiet link
    switch (msg.t) {
      case T.PAIR_NONCE: return this._onNonce(msg);
      case T.PAIR_OK: return this._onPairOk(msg);
      case T.PAIR_CANCEL: return this._pairFailed('Pairing was cancelled on the other computer.');
      case T.WELCOME: return this._onWelcome(msg);
      case T.ERROR: return this._onError(msg);
      case T.PING: return this.authed && this._raw({ t: T.PONG, ts: msg.ts });
      case T.PONG:
        if (typeof msg.ts === 'number' && this.ctx) {
          this.ctx.rttMs = Math.max(0, Date.now() - msg.ts);
          this.emit('rtt', this.ctx);
        }
        return;
    }
    if (this.authed) this.emit('message', msg, this.ws);
  }

  _onNonce(msg) {
    const ps = this.pairState;
    if (this.mode !== 'pair' || !ps || !this.nw || this.nm) return;
    if (typeof msg.nonce !== 'string' || !/^[0-9a-f]{32,128}$/.test(msg.nonce) || msg.nonce.length % 2) {
      return this._pairFailed('The other computer sent a bad pairing message.');
    }
    if (msg.os && msg.os !== P.OS.MAC) return this._pairFailed('That computer isn’t a Mac. Pair from TwinDesk on it instead.');
    this.nm = msg.nonce;
    this._raw({ t: T.PAIR_REVEAL, nonce: this.nw });
    ps.code = P.sasCode(this.seenFp, this.nw, this.nm);
    ps.phase = 'code';
    this._changed();
    this.emit('request');
  }

  _onPairOk(msg) {
    const ps = this.pairState;
    if (this.mode !== 'pair' || !ps || ps.phase !== 'waiting') return;
    if (typeof msg.token !== 'string' || !msg.token || typeof msg.macId !== 'string' || !DEVICE_ID.test(msg.macId)) {
      return this._pairFailed('The other computer sent a bad pairing message.');
    }
    const host = {
      id: msg.macId,
      name: typeof msg.macName === 'string' && msg.macName ? msg.macName.slice(0, 64) : ps.name,
      os: msg.os || P.OS.MAC,
      address: ps.address,
      port: ps.port,
      fp: this.seenFp,
      token: msg.token,
      lastSeen: Date.now(),
    };
    this.hosts = [host, ...this.hosts.filter((h) => h.id !== host.id)];
    this._save();
    this.pairState = null;
    // A new pairing is a Connect: an earlier Disconnect, sleep or busy host doesn't hold this one back.
    this.stopped = null;
    this.asleep = false;
    this.busyBy = '';
    this.takeover = false; // a Connect pressed before was not for this pairing, nor is the address it gave
    this.given = null;
    this.attempt = 0;
    this.mode = 'session';
    this.host = host;
    this._setStatus('connecting', '');
    this._hello();
  }

  // The session this same host opened here while we dialled it (two Macs paired both ways), when ours
  // is the one to keep; else null. Both sides must not give theirs up, or both dial again in step for
  // ever: the smaller device id's dial stays, as in Multi-device (mesh/links.js). A socket already
  // closing is no session to wait for, whoever's id is smaller (its Take over let that one go).
  // A session with any other device is never ended here.
  _inboundTwin() {
    const c = this.inbound();
    if (!c || c.deviceId !== this.host.id) return null;
    return this.id.macId < this.host.id || c.ws.readyState !== WebSocket.OPEN ? c : null;
  }

  _onWelcome(msg) {
    if (this.mode !== 'session' || this.authed) return;
    // Another session started on this Mac while we waited: one at a time. poke() dials again after it.
    const twin = this._inboundTwin();
    if (twin) this.endInbound(twin);
    else if (!this.canConnect()) {
      this.takeover = false; // poke() dials by itself: it must not end someone else's session there
      this._raw({ t: T.BYE });
      this._closeSocket();
      return this._setStatus('standby', '');
    }
    clearTimeout(this.timers.hello);
    this.authed = true;
    this.attempt = 0;
    const h = this.host;
    if (typeof msg.macName === 'string' && msg.macName) h.name = msg.macName.slice(0, 64);
    const tail = Tailnet.clean(msg.tail); // its Tailscale addresses, for away from its network
    if (tail.length || msg.tail) h.tail = tail;
    h.lastSeen = Date.now();
    this._save();
    this.ctx = {
      ws: this.ws, authed: true, deviceId: h.id, name: h.name, os: msg.os || P.OS.MAC, role: 'host',
      address: this.address, lastRx: Date.now(), rttMs: null,
      fx: typeof msg.fx === 'string' && /^[0-9a-f]{32}$/.test(msg.fx) ? msg.fx : '', // fast files (shared/fastfile.js); older hosts: none
      il: msg.il && typeof msg.il === 'object' ? msg.il : null, // the input lane (shared/inputlane.js); older hosts: none
      fx2Port: msg.fx2 && typeof msg.fx2 === 'object' && Number.isInteger(msg.fx2.port) && msg.fx2.port > 0 && msg.fx2.port < 65536 ? msg.fx2.port : 0, // fast files v2 (shared/fx2.js); older hosts: none
      fxPlainMsg: msg.fxPlain, // unencrypted file transfers (shared/fastfile.js parsePlain); older hosts: none
    };
    const beat = () => {
      const ws = this.ws;
      if (!ws || ws.readyState !== WebSocket.OPEN) return;
      const now = Date.now();
      // Quiet links (shared/quiet.js): both ends idle, a ping every few minutes.
      const q = Quiet.tick(ws, now, this.lastRx, (m) => ws.send(JSON.stringify(m)));
      if (q.quiet) {
        if (q.dead) { this.lastError = 'Stopped answering'; ws.terminate(); }
        else if (q.ping) this._raw({ t: T.PING, ts: now });
        return;
      }
      if (now - q.rx > P.TIMEOUT_MS) {
        this.lastError = 'Stopped answering';
        ws.terminate();
        return;
      }
      this._raw({ t: T.PING, ts: now });
    };
    this._beat = beat;
    if (!this.unquiet) this.unquiet = Quiet.onChange(() => { if (this.authed && this._beat) this._beat(); }); // a hold reaches the other end at once
    this.timers.ping = setInterval(beat, P.PING_MS);
    this.takeover = false;
    this.retired = null;
    this.given = null;
    this.busyBy = '';
    this.badAt.clear();
    this.silentSeen.clear();
    const seen = this.dialSeen;
    if (seen && (seen.address !== this.host.address || seen.port !== this.host.port)) {
      Object.assign(this.host, { address: seen.address, port: seen.port }); // the host is here now: proven
      this._save();
    }
    this._setStatus('connected', '');
    this.emit('welcome', this.ctx);
  }

  _onError(msg) {
    const code = msg.code;
    if (this.mode === 'pair') {
      const name = (this.pairState && this.pairState.name) || 'The other computer';
      return this._pairFailed((code === P.E.VERSION_MISMATCH && versionMessage(msg, name)) || PAIR_ERRORS[code] || `Pairing failed (${code}).`);
    }
    if (code === P.E.BAD_TOKEN && this.host) {
      const name = this.host.name;
      this.forget(this.host.id);
      return this._setStatus('idle', `${name} forgot this Mac. Pair again.`);
    }
    // Only for the codes that set one of the three: another host's other error leaves them, and whose they are.
    if (this.host && [P.E.REPLACED, P.E.RELEASED, P.E.BUSY, P.E.ASLEEP].includes(code)) this.saidBy = this.host.id;
    if (code === P.E.REPLACED || code === P.E.RELEASED) {
      this.stopped = { why: code, message: String(msg.message || (code === P.E.RELEASED ? 'Disconnected' : 'Another device took over')).slice(0, 120) };
    } else if (code === P.E.BUSY) this.lastError = this.busyBy = String(msg.message || 'In use by another device').slice(0, 120);
    else if (code === P.E.ASLEEP) {
      // The protocol says don't come back on your own: the host invites us when it wakes.
      this.asleep = true;
      this.takeover = false; // the dial after it wakes is an automatic one
      this.lastError = 'Computer asleep';
    } else this.lastError = `Closed (${code})`;
  }

  _pairFailed(error) {
    const ps = this.pairState;
    if (!ps) return;
    Object.assign(ps, { phase: 'failed', error, code: '' });
    this._closeSocket();
    this._changed();
    this._scheduleReconnect();
  }

  _onClose() {
    this._clearSocketTimers();
    this.ws = null;
    const wasAuthed = this.authed;
    this._dropSession();
    if (this.mode === 'pair') {
      const ps = this.pairState;
      if (ps && ps.phase !== 'failed') {
        this._pairFailed(ps.phase === 'connecting'
          ? `Couldn’t connect to ${ps.address}${this.lastError ? ` (${this.lastError})` : ''}.`
          : 'The connection closed.');
      }
      return;
    }
    if (!this.opened) {
      this.silent.add(this.dialled);
      this._dropGiven();
      if (this.host) {
        const stored = this.host.address + ':' + this.host.port;
        if (this.dialSeen && this.dialled !== stored) {
          let set = this.silentSeen.get(this.host.id);
          if (!set) { set = new Set(); this.silentSeen.set(this.host.id, set); }
          set.add(this.dialSeen.address + ':' + this.dialSeen.port);
        } else if (!this.dialSeen && this.dialled === stored) {
          this.silentSeen.delete(this.host.id); // this host's own stored address failed too: discovery may be tried again next cycle
        }
      }
    }
    if (!wasAuthed && this.host && this.pressedId && this.host.id !== this.pressedId && this._pressed()) {
      this.silent.clear(); // fallback host did not connect: retry the pressed host within its press window
    }
    if (this.stopped) return this._setStatus('stopped', this.stopped.message);
    if (this.status.state !== 'identity_changed') this._scheduleReconnect();
  }

  _dropSession() {
    if (!this.authed) return;
    this.authed = false;
    const ctx = this.ctx;
    this.ctx = null;
    this.emit('closed', ctx);
  }

  // The latest dial did not find the host where Connect said: the known address is next. A dial that was
  // under way before Connect, to somewhere else, says nothing about that address.
  _dropGiven() {
    const g = this.given;
    if (g && this.host && this.host.id === this.pressedId && this.dialled === g.address + ':' + (g.port || this.host.port)) this.given = null;
  }

  // Whether discovery currently sees a host (ignoring silentSeen so a failed discovery address still
  // lets that host be picked and fall back to its stored address).
  _inSight(host) {
    const at = this.resolve(host.id);
    return !!(at && !this.badAt.has(at.address + ':' + at.port));
  }

  // Where discovery sees a host, unless something else answered there or it just failed to answer.
  _seen(host) {
    const at = this.resolve(host.id);
    const k = at && at.address + ':' + at.port;
    const skipped = this.silentSeen.get(host.id);
    return at && !this.badAt.has(k) && !(skipped && skipped.has(k)) ? at : null;
  }

  // The host said it was asleep and now invites us (it woke): try again from the first delay.
  wake() {
    if (!this.asleep) return;
    this.asleep = false;
    this.attempt = 0;
    this._scheduleReconnect(0);
  }

  // How to reach a host this attempt: moved, where discovery sees it (or Connect said) when that is not its
  // stored address; at, that address, the stored one, or its Tailscale one every other attempt (#161).
  _way(host, given) {
    // A given one is tried even where something else answered before: the person asked.
    const seen = given ? { address: given.address, port: given.port || host.port } : this._seen(host);
    const moved = seen && (seen.address !== host.address || seen.port !== host.port) ? seen : null;
    return { moved, at: Tailnet.pick({ address: host.address, seen, tail: host.tail, attempt: this.attempt }) };
  }

  // Reconnect to the host Connect was just pressed for, else to the most recently used stored host that
  // discovery sees (else the last address). A pressed host that is out of sight and gave no answer there
  // does not hold back one in sight, which is only asked (_hello).
  _scheduleReconnect(delay) {
    clearTimeout(this.timers.reconnect);
    if (this.stopped) return this._setStatus('stopped', this.stopped.message);
    // Asleep: the host wakes us with an invite, so no timer and no backoff grows meanwhile.
    if (this.asleep) return this._setStatus('stopped', this.lastError || 'Computer asleep');
    if (!this.hosts.length || this.pairState) {
      if (!this.hosts.length && this.status.state !== 'idle') this._setStatus('idle', this.status.message);
      return;
    }
    const delays = P.RECONNECT_MS;
    const d = delay !== undefined ? delay : this.busyBy && !this._pressed() ? 10000 : delays[Math.min(this.attempt, delays.length - 1)];
    this.attempt++;
    if (this.status.state === 'connected') this._setStatus('reconnecting', this.lastError || '');
    this.timers.reconnect = setTimeout(() => {
      const pressed = this._pressed();
      if (!pressed) { // over for good, whatever the clock does next
        this.takeover = false;
        this.retired = null;
        this.given = null;
      }
      const preferred = pressed && this.hosts.find((h) => h.id === this.pressedId);
      if (this.pairState || this.ws) return;
      if (!this.canConnect()) {
        // As in _onWelcome: the dial after this is an automatic one. Not while the session we let go for this
        // very Connect is still closing (ipc.js releases it and reserves the chosen host): its close pokes,
        // and that dial is the one the person asked for.
        const held = this.inbound();
        if (!held || !held.released) this.takeover = false;
        return this._setStatus('standby', '');
      }
      // The first in sight, also while it gives no answer: on to the next one, and a word from that one (asleep,
      // in use, another certificate) would hold back the first when it returns. Connect picks another.
      const inSight = this.hosts.find((h) => this._inSight(h));
      let host = preferred || inSight || this.hosts[0];
      if (pressed && !this.pressedId) this.pressedId = host.id;
      let way = this._way(host, preferred && this.given);
      const to = way.moved || { address: way.at, port: host.port };
      if (preferred && inSight && !this._inSight(host) && this.silent.has(to.address + ':' + to.port)) {
        host = inSight;
        way = this._way(host, null);
      }
      this._setStatus('connecting', this.lastError || '');
      this._connect('session', host, way.at, way.moved);
    }, d);
  }

  _closeSocket() {
    const ws = this.ws;
    this._clearSocketTimers();
    this.ws = null;
    this._dropSession();
    if (!ws) return;
    if (ws.readyState === WebSocket.OPEN) ws.close();
    else ws.terminate();
  }

  _clearSocketTimers() {
    clearInterval(this.timers.ping);
    this._beat = null;
    clearTimeout(this.timers.hello);
  }

  _raw(obj) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(obj));
  }

  _setStatus(state, message) {
    this.status = { state, message: message || '' };
    this._changed();
  }

  _changed() {
    const ps = this.pairState;
    this.pairLimit.update(ps, ps && ps.name, ps && ps.address);
    this.emit('change');
  }
}

module.exports = { Link };
