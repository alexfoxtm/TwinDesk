// TwinDesk — Copyright (C) 2026 inukaasith, Erdoğan Yeşil. GPL-3.0, see LICENSE.
// HTTPS + WebSocket server on PORT: many authenticated clients at once (mesh), liveness, routing of
// authenticated messages. The Mac is the native host here; the certificate comes from identity.js.
//
// Many clients at once (mesh): `clients` maps deviceId -> ctx for every authenticated client.
// `current` is the primary client (setPrimary(), else the most recently authenticated one,
// preferring a non-Android client); features that talk to "the phone" keep using it.
//
// A client's session can move between sockets (hello {resume}): ctx.ws is the live socket,
// ctx.alt the fallback. A socket can carry a Bluetooth pipe (ws.transport 'ble', blepipe.js).
//
// Events:
//   'preauth' (ctx, msg)  — hello / pair.* before auth (hostpair.js handles them)
//   'client'  (ctx)       — a client got `welcome`
//   'message' (msg, ctx)  — any message from the authenticated client except ping/pong (peer.js routes)
//   'closed'  (ctx, unexpected) — a session/socket closed, with abnormal loss of a current session flagged
//   'forget'  (deviceId)  — the pairing was forgotten, even if its socket is already gone
//   'rtt'     (ctx)       — ctx.rttMs updated
//   'transport' (ctx)     — the session moved to another socket (hello {resume}) or back (ctx.transport)
//   'listening' / 'listenError' (err)
//   'phoneFree'           — a phone's hold on the session ended (kept for the phone code)
'use strict';

const { cable } = require('../../shared/cableonly.js');

const { embeddedMediaAllowed } = require('../embedded-media.js');

const https = require('https');
const { EventEmitter } = require('events');
const { WebSocketServer } = require('ws');
const P = require('../../shared/protocol.js');
const { withServerCurves } = require('../../shared/tls-curves.js');
const Quiet = require('../../shared/quiet.js'); // idle sessions stop pinging every second (#143)
const CloseInfo = require('../../shared/ws-close-info.js');
const { LanePool } = require('../../shared/inputlane.js');

const ICE_OFFERS = new Set([P.T.RTC_OFFER, P.T.AUDIO_OFFER]);
const isLoopback = (a) => a === '127.0.0.1' || a === '::1';

// Dev only (dev/stream-check): listen elsewhere so a running PC doesn't take over the session.
const LISTEN_PORT = Number(process.env.MACSHARE_DEV_PORT) || P.PORT;

// How often liveness is checked. A ping goes out only when nothing was sent for the interval.
const TICK_MS = 250;

class Server extends EventEmitter {
  // opts: pfx, passphrase; port (default PORT; 0 = any free port, see `port` after 'listening');
  //   now () -> ms (tests inject a fake clock); tick (false: no timer, call liveness() yourself).
  constructor({ keyPem, certPem, port, now, tick = true } = {}) {
    super();
    this.ilPool = new LanePool(); // the input lanes of the clients (shared/inputlane.js)
    this.clients = new Map(); // deviceId -> ctx, authenticated and connected
    this.sockets = new Set(); // every ctx, authed or not
    this.primaryId = null; // setPrimary()
    this.busyFlags = new Map(); // deviceId -> boolean from setBusy()
    this.authSeq = 0; // orders authentications (most recent first)
    this.phoneGrace = null; // always null: a phone no longer holds the session (kept for phone.js)
    this.blePorts = new Map(); // local ports of our own connections that carry a Bluetooth pipe (blepipe.js) -> last bytes
    this._now = now || (() => Date.now());
    this.tls = withServerCurves({ key: keyPem, cert: certPem }); // also the shared folder's server (shared/foldershare.js)
    this.https = https.createServer(this.tls);
    this.https.requestTimeout = 0; // not Node's 5-min cap on a whole request: fast files' PUTs (a phone's, a guest's) outlast it
    this.wss = new WebSocketServer({ server: this.https, maxPayload: P.MAX_PAYLOAD });
    // A phone's own screen (an iPhone's Share Screen, Android's Mirroring › Native): its upload here.
    this.https.on('request', (req, res) => {
      if (require('../../shared/phone-relay.js').ScreenHost.active?.request(req, res)) return; // a phone of ours (an iPhone on our cable, an Android phone connected here), watched from there
      if (require('../../shared/nativescreen.js').NativeScreen.request(req, res)) return;
      if (this.fxRequest && this.fxRequest(req, res)) return; // fast files of a session (session.js)
      if (this.driveRequest && this.driveRequest(req, res)) return; // TwinDesk Drive, while it's on (shared/drive-host.js createMesh)
      res.writeHead(404);
      res.end();
    });
    this.wss.on('connection', (ws, req) => this._onConnection(ws, req));
    this.wss.on('error', () => {}); // ws repeats the server's errors here; listenError below reports them
    this.https.on('error', (err) => this.emit('listenError', err)); // e.g. EADDRINUSE: another copy listens
    this.port = port !== undefined ? port : LISTEN_PORT;
    this.https.listen(this.port, '0.0.0.0', () => {
      this.port = this.https.address().port;
      this.emit('listening');
    });
    this.tick = tick ? setInterval(() => this.liveness(), TICK_MS) : null;
    this.unquiet = tick ? Quiet.onChange(() => this.liveness()) : null; // a hold reaches the other end at once
  }

  // The primary client: setPrimary()'s device while it is connected; else the most recently
  // authenticated one, a non-Android client first. null when nobody is connected.
  get current() {
    if (this.primaryId) {
      const c = this.clients.get(this.primaryId);
      if (c) return c;
    }
    let best = null;
    for (const c of this.clients.values()) {
      if (!best) best = c;
      else if ((P.isPhoneOs(best.os)) !== (P.isPhoneOs(c.os))) {
        if (!P.isPhoneOs(c.os)) best = c;
      } else if (c.authSeq > best.authSeq) best = c;
    }
    return best;
  }

  // The client that is the primary one (null: the most recently authenticated again).
  setPrimary(deviceId) {
    this.primaryId = deviceId || null;
  }

  // A busy client (driving, driven, or selected) is pinged every PING_MS; the others every
  // IDLE_PING_MS. Default: the primary client is busy.
  setBusy(deviceId, flag) {
    if (flag == null) this.busyFlags.delete(deviceId); // null: back to the default (the primary client)
    else this.busyFlags.set(deviceId, !!flag);
  }

  _isBusy(ctx) {
    const flag = this.busyFlags.get(ctx.deviceId);
    return flag === undefined ? ctx === this.current : flag;
  }

  _onConnection(ws, req) {
    const now = this._now();
    const embeddedPeer = this.embeddedPeer?.(req.socket) || null;
    const ctx = {
      ws,
      embeddedPeer,
      authed: false,
      deviceId: null,
      name: null,
      os: null,
      authSeq: 0,
      address: (req.socket.remoteAddress || '').replace(/^::ffff:/, ''),
      connectedAt: now,
      lastRx: now,
      lastTx: now,
      rttMs: null,
      // 'ble': through a Bluetooth pipe (our own connection from 127.0.0.1), else the network
      transport: embeddedPeer ? 'embedded-tailnet' : 'ip',
      alt: null, // the session's other socket, if it moved (resume): the fallback
    };
    if (!embeddedPeer && isLoopback(ctx.address) && this.blePorts.has(req.socket.remotePort)) ctx.transport = 'ble';
    Object.assign(ws, { ctx, lastRx: now, lastTx: now, transport: ctx.transport, address: ctx.address, blePort: ctx.transport === 'ble' ? req.socket.remotePort : 0 });
    // At most 16 sockets from one address that haven't authenticated (a LAN peer can't open
    // thousands and hold each for UNAUTH_TIMEOUT_MS): past that the oldest goes, never the new one,
    // so a phone retrying on flaky Wi-Fi always gets in. Our own Bluetooth/wired pipes are loopback.
    if (!isLoopback(ctx.address)) {
      const waiting = [];
      for (const c of this.sockets) if (!c.authed && c.address === ctx.address) waiting.push(c);
      if (waiting.length >= 16) waiting[0].ws.terminate(); // a Set keeps insertion order: the oldest
    }
    this.sockets.add(ctx);
    ws.on('message', (data, isBinary) => this._onMessage(ws.ctx, data, isBinary, ws));
    CloseInfo.watch(ws, req.socket, now);
    ws.on('close', (code, reason) => this._onSocketClose(ws, code, reason));
    ws.on('error', (err) => console.error(`[server] socket ${ws.address}: ${err.message}`));
    // Once open, ws destroys the socket on a TCP error without passing it on (the close says only
    // 1006): its code (ECONNRESET, ETIMEDOUT, EPIPE…) is kept for the close's line (#327).
    if (ws._socket) ws._socket.on('error', (err) => { ws.sockErr = err.code || err.message; });
  }

  _onSocketClose(ws, code, reason) {
    const ctx = ws.ctx;
    if (ws.detached) return;
    if (ctx.authed && (ctx.ws === ws || ctx.alt === ws)) CloseInfo.log(ws, code, reason, this._now());
    if (ctx.alt === ws) {
      ctx.alt = null;
      this.laptopPower?.drop(ws); // this path's watch goes; the primary keeps its own
      return this.emit('transport', ctx);
    }
    if (ctx.ws !== ws) return;
    // The session's socket went, its other one is still there: carry on through that one.
    const alt = ctx.alt;
    if (alt && alt.readyState === alt.OPEN) {
      const old = ctx.ws;
      ctx.alt = null;
      Object.assign(ctx, { ws: alt, transport: alt.transport, address: alt.address });
      this.laptopPower?.drop(old); // the route changed: the phone negotiates again
      this.laptopPower?.drop(alt);
      console.log(`[server] ${ctx.name}: back on ${alt.transport === 'ble' ? 'Bluetooth' : alt.address}`);
      return this.emit('transport', ctx);
    }
    this.laptopPower?.dropCtx(ctx);
    this.sockets.delete(ctx);
    const wasCurrent = ctx.authed && this.clients.get(ctx.deviceId) === ctx;
    if (wasCurrent) this.clients.delete(ctx.deviceId);
    this.ilPool?.drop(ctx); // its input lane (shared/inputlane.js)
    this.emit('closed', ctx, wasCurrent && code === 1006 && !ctx.expectedClose && !ctx.released && !this.closed);
  }

  // hello {resume}: the session's guest reached us another way (the network, once both are on one,
  // or Bluetooth). The new socket becomes the session's, the old one stays as the fallback.
  _resume(tmp, msg) {
    const c = [...this.clients.values()].find((x) => x.resumeKey && x.resumeKey === msg.resume && x.deviceId === msg.id);
    if (!c || tmp.embeddedPeer || c.embeddedPeer) {
      return this.fail(tmp, P.E.BAD_MESSAGE, 'Nothing to resume');
    }
    // A session that is closing (Forget, Disconnect, a takeover) or whose pairing is no longer the
    // stored one is not live authority: the move must not revive it.
    if (c.expectedClose || c.released) return this.fail(tmp, P.E.BAD_MESSAGE, 'Nothing to resume');
    if (typeof c.credentialCheck === 'function' && !c.credentialCheck()) {
      this._revokeCtx(c, P.E.BAD_TOKEN, 'Not paired with this Mac');
      return this.fail(tmp, P.E.BAD_TOKEN, 'Not paired with this Mac');
    }
    this.sockets.delete(tmp);
    this.laptopPower?.dropCtx(c); // the session moved: both old sockets lose their watch
    const ws = tmp.ws;
    if (c.alt) { // already moved once: the newest path replaces the current one
      c.ws.detached = true;
      c.ws.terminate();
    } else {
      c.alt = c.ws;
    }
    ws.ctx = c;
    Object.assign(c, { ws, transport: ws.transport, address: ws.address });
    ws.send(JSON.stringify({ t: P.T.WELCOME, v: P.PROTOCOL_VERSION, resumed: true }));
    console.log(`[server] ${c.name}: moved to ${ws.transport === 'ble' ? 'Bluetooth' : ws.address}`);
    this.emit('transport', c);
  }

  _onMessage(ctx, data, isBinary, ws) {
    if (ws?.detached) return;
    // A session that is revoked or closing takes no more messages: one already queued on its
    // socket must not reach a feature listener after Forget.
    if (ctx.released || ctx.expectedClose) return;
    const now = this._now();
    ctx.lastRx = now;
    if (ws) ws.lastRx = now;
    let msg;
    try {
      if (isBinary) throw new Error('binary');
      msg = JSON.parse(data.toString('utf8'));
      if (!msg || typeof msg !== 'object' || typeof msg.t !== 'string') throw new Error('no t');
    } catch (e) {
      return this.fail(ctx, P.E.BAD_MESSAGE, 'Expected a JSON object with a "t" field');
    }

    if (!ctx.authed) {
      if (this.asleep && msg.t === P.T.HELLO) return this.fail(ctx, P.E.ASLEEP, 'Asleep');
      if (msg.t === P.T.BYE) {
        ctx.released = true;
        const current = this.clients.get(ctx.pendingId);
        if (ctx.pendingOs === P.OS.ANDROID && (!current || current === ctx.returnBase) &&
            !(ctx.automaticReturn && msg.retry === true)) this.emit('noreclaim', ctx.pendingId);
        return ctx.ws.close();
      }
      if (msg.t === P.T.HELLO && msg.rc === 1) return this.emit('preauth', ctx, msg);
      if (msg.t === P.T.HELLO && typeof msg.resume === 'string') return this._resume(ctx, msg);
      if (msg.t === P.T.HELLO || msg.t.startsWith('pair.')) return this.emit('preauth', ctx, msg);
      return this.fail(ctx, P.E.BAD_MESSAGE, `"${msg.t}" is not allowed before welcome`);
    }
    if (!embeddedMediaAllowed(ctx, msg, ws, true)) return;
    if (ws?.netemTrace && ws === ctx.ws && this.clients.get(ctx.deviceId) === ctx) ws.netemTrace.control('rx', msg, data);
    if (ws && Quiet.seen(ws, msg)) return; // `idle {on}`: the other end's side of a quiet link

    if (msg.t === P.T.PING) return this.send(ctx, { t: P.T.PONG, ts: msg.ts });
    if (msg.t === P.T.BYE) { // Disconnect there: nothing to wait for
      ctx.released = true;
      this.laptopPower?.dropCtx(ctx); // the watch goes now, not at the close event
      this.retireEmbeddedMedia?.(ctx);
      if (ctx.os === P.OS.ANDROID && this.clients.get(ctx.deviceId) === ctx &&
          !(ctx.automaticReturn && msg.retry === true)) this.emit('noreclaim', ctx.deviceId);
      if (ctx.alt) { // the whole session goes, its fallback path too
        const alt = ctx.alt;
        ctx.alt = null;
        alt.detached = true;
        alt.close();
      }
      CloseInfo.mark(ctx.ws, 'bye');
      return ctx.ws.close();
    }
    if (msg.t === P.T.PONG) {
      if (typeof msg.ts === 'number') {
        ctx.rttMs = Math.max(0, this._now() - msg.ts);
        this.emit('rtt', ctx);
      }
      if (this.clients.get(ctx.deviceId) === ctx) this.laptopPower?.pong(ctx, ws, msg); // laptopWatch: grant, renewal or withdrawal
      return;
    }
    this.emit('message', msg, ctx, ws); // ws: the socket that received it. peer.js / session.js route it by type
  }

  // Pings the sockets that have been silent for their interval, closes the ones silent too long.
  // Each of a session's sockets is checked on its own (a quiet fallback goes; the session lives on).
  // Called by the timer; tests call it with a fake clock.
  liveness(now = this._now()) {
    for (const ctx of this.sockets) {
      if (ctx.authed) {
        const busy = this._isBusy(ctx);
        for (const ws of [ctx.ws, ctx.alt]) {
          if (!ws) continue;
          const primary = ws === ctx.ws; // the session's own socket: its times are the client's (ctx)
          const ble = ws.transport === 'ble';
          // through Bluetooth a big message takes seconds: bytes still arriving count as a sign of life
          let rx = Math.max(primary ? ctx.lastRx || 0 : ws.lastRx || 0, (ws.blePort && this.blePorts.get(ws.blePort)) || 0);
          // Quiet links (shared/quiet.js): both ends idle, a ping every few minutes. Not through Bluetooth;
          // never the input partner's link (setBusy true).
          if (!ble && ws.readyState === ws.OPEN) {
            const q = Quiet.tick(ws, now, rx, (m) => this._raw(ws, m), this.busyFlags.get(ctx.deviceId) === true);
            if (q.quiet) {
              if (q.dead) { console.log(`[server] ${ctx.name || ctx.address} silent on a quiet link, closing`); CloseInfo.mark(ws, 'quiet-timeout'); this.laptopPower?.drop(ws); ws.terminate(); }
              else if (q.ping) { ws.lastPing = now; this._raw(ws, this._ping(ctx, ws, now)); }
              continue;
            }
            rx = q.rx;
          }
          const timeout = busy ? (ble ? P.BLE_TIMEOUT_MS : P.TIMEOUT_MS) : (ble ? P.BLE_TIMEOUT_MS : P.IDLE_TIMEOUT_MS);
          const every = busy ? P.PING_MS : P.IDLE_PING_MS;
          const tx = primary ? ctx.lastTx || 0 : ws.lastTx || 0;
          if (now - rx > timeout) {
            console.log(`[server] ${ctx.name || ctx.address} silent for ${timeout} ms on ${ble ? 'Bluetooth' : ws.address}, closing`);
            CloseInfo.mark(ws, 'silence-timeout');
            this.laptopPower?.drop(ws); // the route is going: retire its watch now, not at the close event
            ws.terminate();
          } else if (ws.readyState === ws.OPEN && (busy ? now - (ws.lastPing || 0) >= every : now - tx >= every)) {
            // A busy link pings on its own every PING_MS (both ends measure the round trip, which the
            // window shows); an idle one only when nothing was sent for IDLE_PING_MS.
            ws.lastPing = now;
            if (primary) this.send(ctx, this._ping(ctx, ws, now));
            else this._raw(ws, this._ping(ctx, ws, now));
          }
        }
      } else if (now - ctx.connectedAt > P.UNAUTH_TIMEOUT_MS) {
        ctx.ws.terminate();
      }
    }
  }

  // A numeric heartbeat ping, with the low laptop battery advertisement and sample on this route
  // (shared/laptop-power.js). Synchronous: liveness is never delayed.
  _ping(ctx, ws, ts) {
    const msg = { t: P.T.PING, ts };
    if (!this.laptopPower || this.clients.get(ctx.deviceId) !== ctx) return msg;
    if (!ctx || ws !== ctx.ws) return msg; // only the session's primary socket
    // The actual destination decides: with Bluetooth input a heartbeat can be routed to the
    // fallback, and it must not advertise a watch the pong could never match.
    if (this.socketFor(ctx, msg) !== ws) return msg;
    return this.laptopPower.ping(ctx, ws, msg);
  }

  _raw(ws, msg) {
    const raw = JSON.stringify(msg);
    ws.send(raw);
    ws.netemTrace?.control('tx', msg, raw);
    ws.lastTx = this._now();
  }

  socketFor(ctx, msg) {
    if (!ctx || !ctx.ws || ctx.ws.readyState !== (ctx.ws.OPEN ?? 1)) return null;
    // Cursor sharing can use Bluetooth while other traffic stays on the network socket.
    return this.bleInput ? this.bleInput.route(ctx.ws, ctx.alt, msg) : ctx.ws;
  }

  send(ctx, msg) {
    const ws = this.socketFor(ctx, msg);
    if (!ws || !embeddedMediaAllowed(ctx, msg, ws, false)) return false;
    // A phone on the USB cable: its WebRTC goes through the relay too (wired.js).
    const ice = (msg.t === P.T.RTC_OFFER && ctx.netemIce) || ctx.embeddedIce || ctx.ice;
    if (ice && ICE_OFFERS.has(msg.t)) msg = { ...msg, ice };
    Quiet.sent(ws, msg);
    this._raw(ws, msg);
    ctx.lastTx = ws.lastTx;
    return true;
  }

  // Send to the primary client, if any.
  sendToClient(msg) {
    return this.send(this.current, msg);
  }

  // Send an error and close the socket(s) of that client.
  fail(ctx, code, message) {
    ctx.expectedClose = true;
    this.laptopPower?.dropCtx(ctx); // a displaced or refused session stops watching at once
    this.retireEmbeddedMedia?.(ctx);
    CloseInfo.mark(ctx.ws, 'local-' + code);
    this.send(ctx, { t: P.T.ERROR, code, message });
    if (ctx.alt) { // the whole session goes, not just this path of it
      const alt = ctx.alt;
      ctx.alt = null;
      alt.detached = true;
      alt.close();
    }
    ctx.ws.close();
  }

  // Mark ctx authenticated. A client with the same device id replaces the older socket of that
  // device only; other devices are untouched.
  authenticate(ctx, who, welcome, gate) {
    // The files engine (fx2, shared/meshfx.js) starts on demand and its port goes in this welcome:
    // when it isn't listening yet the welcome waits for it, a few tens of ms, never long.
    if (this.asleep) return this.fail(ctx, P.E.ASLEEP, 'Asleep');
    const { deviceId, name, os } = who;
    ctx.pendingId = deviceId;
    ctx.pendingOs = os;
    if (ctx.released) return this.fail(ctx, P.E.RELEASED, 'The Mac disconnected');
    const wait = ctx.fxWanted && ctx.fx2Wanted && !ctx.fx2Waited && this.fx2Wait ? this.fx2Wait(1500) : null;
    if (wait) {
      ctx.fx2Waited = true;
      const go = () => { if (!ctx.released && !ctx.authed && this.sockets.has(ctx) && ctx.ws.readyState === ctx.ws.OPEN) this.authenticate(ctx, who, welcome, gate); };
      return void wait.then(go, go);
    }
    // The token was checked before the fast-files wait, and the store can change during it: Forget,
    // or a re-pair under the same id. pairing.js asks again here, at the commit, before the welcome.
    if (typeof ctx.credentialCheck === 'function') {
      const ok = ctx.credentialCheck();
      if (!ok) return this.fail(ctx, P.E.BAD_TOKEN, 'Not paired with this Mac');
    }
    // Values derived from the stored pairing (the notification pairId) are set now, at the commit,
    // so a token rotation during the wait is reflected.
    if (typeof ctx.onCommit === 'function') {
      const commit = ctx.onCommit;
      ctx.onCommit = null;
      commit();
    }
    const old = this.clients.get(deviceId);
    if (gate && (!gate() || (old && old !== ctx.returnBase))) {
      return this.fail(ctx, P.E.RELEASED, 'The Mac disconnected');
    }
    if (old && old !== ctx) {
      this.clients.delete(deviceId);
      old.replacedBy = ctx; // the synchronous close below is a replacement, not a loss
      this.fail(old, P.E.REPLACED, 'Another connection from a paired device replaced this one');
      this._finishClose(old);
    }
    ctx.authed = true;
    ctx.deviceId = deviceId;
    ctx.name = name;
    ctx.os = os;
    cable.noteAuthenticated(ctx, who.cable);
    ctx.authSeq = ++this.authSeq;
    this.netemIceFor?.(ctx);
    ctx.ice = !ctx.netemRequested && this.iceFor ? this.iceFor(ctx) : null; // USB's RTCConfiguration
    ctx.resumeKey = P.randomHex(16);
    this.clients.set(deviceId, ctx);
    // The input lane (shared/inputlane.js): a lane of its own, when its hello asked, over the network only.
    const il = ctx.ilWanted && ctx.transport !== 'ble' ? this.ilPool.offer(ctx, ctx.ilWanted, ctx.address) : null;
    ctx.fx = ctx.fxWanted ? P.randomHex(16) : ''; // fast files: this session's token (session.js routes its requests)
    ctx.fx2 = ctx.fx && ctx.fx2Wanted && this.fx2Port ? this.fx2Port() || 0 : 0; // its files engine's port
    this.send(ctx, { ...welcome, resume: ctx.resumeKey, ...(il ? { il } : {}), ...(ctx.fx ? { fx: ctx.fx } : {}), ...(ctx.fx2 ? { fx2: { port: ctx.fx2 } } : {}) });
    this.emit('client', ctx);
  }

  // Phones no longer hold the session: computers are never refused because of one.
  phoneHolds() {
    return false;
  }

  // Kept for phone.js and the app's phone code; no grace period is started any more.
  _phoneGrace() {}

  endPhoneGrace() {
    clearTimeout(this.graceTimer);
    if (!this.phoneGrace) return;
    this.phoneGrace = null;
    this.emit('phoneFree');
  }

  // Disconnect a client on purpose (a phone or a computer): it doesn't resume or reconnect by itself,
  // and the other side may connect at once. Default: the primary client.
  release(ctx = this.current) {
    if (ctx) {
      ctx.released = true;
      this.laptopPower?.dropCtx(ctx);
      if (ctx.os === P.OS.ANDROID && this.clients.get(ctx.deviceId) === ctx) this.emit('noreclaim', ctx.deviceId);
      this.fail(ctx, P.E.RELEASED, 'The Mac disconnected');
      setTimeout(() => ctx.ws.terminate(), 1000); // an older app never answers the close
    }
    this.endPhoneGrace();
  }

  // Disconnect a phone on purpose (ctx: its client; default every phone client).
  releasePhone(ctx = null) {
    for (const c of this.clients.values()) {
      if (!P.isPhoneOs(c.os) || (ctx && c.deviceId !== ctx.deviceId)) continue;
      c.released = true;
      this.laptopPower?.dropCtx(c);
      if (c.os === P.OS.ANDROID) this.emit('noreclaim', c.deviceId);
      this.fail(c, P.E.RELEASED, 'The Mac disconnected the phone');
      setTimeout(() => c.ws.terminate(), 1000); // an older phone app never answers the close
    }
    this.endPhoneGrace();
  }

  // Suspend closes the session and any welcome still waiting on fast files.
  sleep(on) {
    this.asleep = !!on;
    if (!on) return [];
    this.laptopPower?.powerChanged?.(); // no read from before the sleep survives it
    const guests = [...this.clients.keys()];
    for (const ctx of this.sockets) {
      const waiting = !ctx.authed && ctx.fx2Waited;
      if (this.clients.get(ctx.deviceId) !== ctx && !waiting) continue;
      const { ws, alt } = ctx;
      ctx.released = true;
      this.laptopPower?.dropCtx(ctx);
      if (!ctx.expectedClose) this.fail(ctx, P.E.ASLEEP, 'Asleep');
      // End the session even if the guest never answers the Close frame.
      if (this.sockets.has(ctx)) this._onSocketClose(ws);
      ws.detached = true;
      setTimeout(() => {
        ws.terminate();
        if (alt) alt.terminate();
      }, 1000).unref();
    }
    return guests;
  }

  // Take a live session's authority away now, before its close callback: Forget, or a re-pair that
  // replaced the stored credential. The socket still gets its one close event afterwards.
  _revokeCtx(ctx, code, message) {
    if (ctx.revoked) return;
    ctx.revoked = true;
    ctx.released = true;
    ctx.resumeKey = '';
    this.fail(ctx, code, message);
    this._finishClose(ctx);
  }

  // End the session's logical life now (its one 'closed' event) and detach the socket, so the
  // later real close cannot clean up a second time or skip the cleanup because a newer ctx of the
  // same device is current by then. sleep() ends a session the same way.
  _finishClose(ctx) {
    const ws = ctx.ws;
    if (ctx.alt) {
      const alt = ctx.alt;
      ctx.alt = null;
      alt.detached = true;
      alt.close();
    }
    if (this.sockets && this.sockets.has(ctx)) this._onSocketClose(ws);
    ws.detached = true;
    setTimeout(() => ws.terminate?.(), 1000).unref(); // an older app never answers the close
  }

  // Revoke every socket of a device id: an authenticated session, and a hello still waiting for its
  // welcome (pendingId only). No 'forget' event: a re-pair is not a Forget.
  revokeDevice(deviceId, code, message) {
    for (const ctx of [...this.sockets]) {
      if (ctx.deviceId !== deviceId && ctx.pendingId !== deviceId) continue;
      this._revokeCtx(ctx, code, message);
    }
  }

  // Close every socket that belongs to a device id (used by Forget). pair: the lifetime of the
  // direction forgotten, so the waiting files of that direction go and another direction's stay.
  closeDevice(deviceId, code, message, pair = '') {
    this.emit('forget', deviceId, pair);
    this.revokeDevice(deviceId, code, message);
  }

  close() {
    this.closed = true;
    clearInterval(this.tick);
    if (this.unquiet) this.unquiet();
    this.ilPool.close();
    clearTimeout(this.graceTimer);
    for (const ctx of this.sockets) {
      this.laptopPower?.dropCtx(ctx);
      if (ctx.alt) {
        CloseInfo.mark(ctx.alt, 'shutdown');
        ctx.alt.terminate();
      }
      CloseInfo.mark(ctx.ws, 'shutdown');
      ctx.ws.terminate();
    }
    this.wss.close();
    this.https.close();
  }
}

module.exports = { Server };
