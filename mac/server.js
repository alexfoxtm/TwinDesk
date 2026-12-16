// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// HTTPS + WebSocket server on PORT: sessions, liveness, routing of authenticated messages.
//
// Events:
//   'preauth' (ctx, msg)  — hello / pair.* before auth (pairing.js handles them)
//   'client'  (ctx)       — a client got `welcome`
//   'message' (msg, ctx)  — any message from the authenticated client except ping/pong (peer.js routes)
//   'closed'  (ctx, unexpected) — a session/socket closed, with abnormal loss of the current session flagged
//   'forget'  (deviceId)  — the pairing was forgotten, even if its socket is already gone
//   'rtt'     (ctx)       — ctx.rttMs updated
//   'transport' (ctx)     — the session moved to another socket (hello {resume}) or back (ctx.transport)
//   'listening' / 'listenError' (err)
'use strict';

const { cable } = require('../shared/cableonly.js');

const { embeddedMediaAllowed } = require('./embedded-media.js');

const https = require('https');
const { EventEmitter } = require('events');
const { WebSocketServer } = require('ws');
const P = require('../shared/protocol.js');
const { withServerCurves } = require('../shared/tls-curves.js');
const { unauthRoute } = require('../shared/reclaim.js');
const Quiet = require('../shared/quiet.js'); // idle sessions stop pinging every second (#143)
const CloseInfo = require('../shared/ws-close-info.js');

const ICE_OFFERS = new Set([P.T.RTC_OFFER, P.T.AUDIO_OFFER]);
const isLoopback = (a) => a === '127.0.0.1' || a === '::1';

// Dev only (dev/stream-check): listen elsewhere so a running PC doesn't take over the session.
const LISTEN_PORT = Number(process.env.MACSHARE_DEV_PORT) || P.PORT;

class Server extends EventEmitter {
  // opts: hold — don't listen yet, listen() does (main.js: the first session waits for the input lane).
  constructor({ keyPem, certPem }, opts = {}) {
    super();
    this.current = null; // ctx of the authenticated client
    this.phoneGrace = null; // {id, until}: a phone's session just dropped, it may come back (P.PHONE_GRACE_MS)
    this.sockets = new Set();
    this.blePorts = new Map(); // local ports of our own connections that carry a Bluetooth pipe (blepipe.js) -> last bytes
    this.tls = withServerCurves({ key: keyPem, cert: certPem }); // also the shared folder's server (shared/foldershare.js)
    this.https = https.createServer(this.tls);
    this.https.requestTimeout = 0; // not Node's 5-min cap on a whole request: fast files' PUTs (a phone's, a guest's) outlast it
    this.wss = new WebSocketServer({ server: this.https, maxPayload: P.MAX_PAYLOAD });
    this.wss.on('connection', (ws, req) => this._onConnection(ws, req));
    this.wss.on('error', () => {}); // ws repeats the server's errors here; listenError below reports them
    this.https.on('error', (err) => this.emit('listenError', err));
    this.port = LISTEN_PORT;
    // Cancel the fork's lock-view lease before the remaining Forget listeners or socket closure.
    this.prependListener('forget', (deviceId) => this.emit('deviceClosed', deviceId));
    if (!opts.hold) this.listen();
    this.tick = null; // the liveness timer: only while there are sockets (_arm), none on an idle tray
    this.unquiet = Quiet.onChange(() => { if (this.tick) this._liveness(); }); // a hold reaches the other end at once
  }

  listen() {
    if (this.https.listening || this._listenAsked) return;
    this._listenAsked = true;
    this.https.listen(LISTEN_PORT, '0.0.0.0', () => this.emit('listening'));
  }

  _onConnection(ws, req) {
    if (req.url && req.url.split('?')[0] === P.LOCK_PATH) {
      if (this.lockview) return this.lockview.accept(ws, req, this.embeddedPeer?.(req.socket) || null);
      ws.on('error', () => {});
      return ws.close(1008, 'Unavailable');
    }
    const now = Date.now();
    const embeddedPeer = this.embeddedPeer?.(req.socket) || null;
    const ctx = {
      ws,
      embeddedPeer,
      authed: false,
      deviceId: null,
      name: null,
      address: (req.socket.remoteAddress || '').replace(/^::ffff:/, ''),
      connectedAt: now,
      lastRx: now,
      rttMs: null,
      // 'ble': through a Bluetooth pipe (our own connection from 127.0.0.1), else the network
      transport: embeddedPeer ? 'embedded-tailnet' : 'ip',
      alt: null, // the session's other socket, if it moved (resume): the fallback
    };
    if (!embeddedPeer && isLoopback(ctx.address) && this.blePorts.has(req.socket.remotePort)) ctx.transport = 'ble';
    Object.assign(ws, { ctx, lastRx: now, transport: ctx.transport, address: ctx.address, blePort: ctx.transport === 'ble' ? req.socket.remotePort : 0 });
    // At most 16 sockets from one address that haven't authenticated (a LAN peer can't open
    // thousands and hold each for UNAUTH_TIMEOUT_MS): past that the oldest goes, never the new one,
    // so a phone retrying on flaky Wi-Fi always gets in. Our own Bluetooth/wired pipes are loopback.
    if (!isLoopback(ctx.address)) {
      const waiting = [];
      for (const c of this.sockets) if (!c.authed && c.address === ctx.address) waiting.push(c);
      if (waiting.length >= 16) waiting[0].ws.terminate(); // a Set keeps insertion order: the oldest
    }
    this.sockets.add(ctx);
    this._arm();
    ws.on('message', (data, isBinary) => this._onMessage(ws.ctx, data, isBinary, ws));
    CloseInfo.watch(ws, req.socket, now);
    ws.on('close', (code, reason) => this._onSocketClose(ws, code, reason));
  }

  _onSocketClose(ws, code, reason) {
    const ctx = ws.ctx;
    if (ws.detached) return;
    if (ctx.authed && (ctx.ws === ws || ctx.alt === ws)) CloseInfo.log(ws, code, reason, Date.now());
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
      ctx.outboundEpoch = (ctx.outboundEpoch || 0) + 1; // the primary socket changed: a held grant is stale
      this.laptopPower?.drop(old); // the route changed: the phone negotiates again
      this.laptopPower?.drop(alt);
      console.log('[server] switched to the fallback socket');
      return this.emit('transport', ctx);
    }
    this.laptopPower?.dropCtx(ctx);
    this.sockets.delete(ctx);
    const wasCurrent = this.current === ctx;
    if (wasCurrent) {
      this.current = null;
      if (P.isPhoneOs(ctx.os) && !ctx.released) this._phoneGrace(ctx.deviceId);
    }
    this.emit('closed', ctx, wasCurrent && code === 1006 && !ctx.expectedClose && !ctx.released && !this.closed);
  }

  // hello {resume}: the session's guest reached us another way (the network, once both are on one).
  // The new socket becomes the session's, the old one stays as the fallback.
  _resume(tmp, msg) {
    const c = this.current;
    if (!c || tmp.embeddedPeer || c.embeddedPeer || !c.resumeKey || msg.resume !== c.resumeKey || msg.id !== c.deviceId) {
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
    c.outboundEpoch = (c.outboundEpoch || 0) + 1; // the primary socket changed: a held grant is stale
    ws.send(JSON.stringify({ t: P.T.WELCOME, v: P.PROTOCOL_VERSION, resumed: true }));
    console.log(`[server] ${c.name}: moved to ${ws.transport === 'ble' ? 'Bluetooth' : ws.address}`);
    this.emit('transport', c);
  }

  _onMessage(ctx, data, isBinary, ws) {
    if (ws?.detached) return;
    // A session that is revoked or closing takes no more messages: one already queued on its
    // socket must not reach a feature listener after Forget.
    if (ctx.released || ctx.expectedClose) return;
    ctx.lastRx = ws.lastRx = Date.now();
    let msg;
    try {
      if (isBinary) throw new Error('binary');
      msg = JSON.parse(data.toString('utf8'));
      if (!msg || typeof msg !== 'object' || typeof msg.t !== 'string') throw new Error('no t');
    } catch {
      return this.fail(ctx, P.E.BAD_MESSAGE, 'Expected a JSON object with a "t" field');
    }

    if (!ctx.authed) {
      if (this.asleep && msg.t === P.T.HELLO) return this.fail(ctx, P.E.ASLEEP, 'Asleep');
      // Disconnect while hello is in flight (the phone is still "connecting"). Bye is allowed
      // here so a deferred welcome cannot commit afterwards. Only a phone is remembered.
      if (msg.t === P.T.BYE) {
        ctx.released = true;
        if (P.isPhoneOs(ctx.pendingOs) && (!ctx.canRevokeReturn || ctx.canRevokeReturn()) && (!this.current || this.current === ctx.returnBase) && !(ctx.automaticReturn && msg.retry === true)) this.noteReleased(ctx.pendingId);
        return ctx.ws.close();
      }
      // rc:1 is a reclaim (shared/reclaim.js). Checked before resume so an older host, which
      // does not do this, still lands on _resume and refuses it instead of taking the session.
      const route = unauthRoute(msg, { reclaim: true });
      if (route === 'resume') return this._resume(ctx, msg);
      if (route === 'reclaim' || route === 'preauth') return this.emit('preauth', ctx, msg);
      return this.fail(ctx, P.E.BAD_MESSAGE, `"${msg.t}" is not allowed before welcome`);
    }
    if (!embeddedMediaAllowed(ctx, msg, ws, true) || Quiet.seen(ws, msg)) return;

    if (msg.t === P.T.PING) return this.send(ctx, { t: P.T.PONG, ts: msg.ts });
    if (msg.t === P.T.BYE) { // Disconnect there: nothing to wait for
      ctx.released = true;
      this.laptopPower?.dropCtx(ctx); // the watch goes now, not at the close event
      this.retireEmbeddedMedia?.(ctx);
      // A phone's own Disconnect. A Windows or Linux guest must not be written into noreclaim.json.
      if (this.current === ctx && P.isPhoneOs(ctx.os) && !(ctx.automaticReturn && msg.retry === true)) this.noteReleased(ctx.deviceId);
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
        ctx.rttMs = Math.max(0, Date.now() - msg.ts);
        this.emit('rtt', ctx);
      }
      if (this.current === ctx) this.laptopPower?.pong(ctx, ws, msg); // laptopWatch: grant, renewal or withdrawal
      return;
    }
    this.emit('message', msg, ctx, ws, data.length); // peer.js routes by type; lockview also checks the exact IP socket
  }

  // Pings and silence checks every PING_MS while any socket is open; with none, nothing wakes the app.
  _arm() {
    if (this.tick || this.closed) return;
    this.tick = setInterval(() => {
      this._liveness();
      if (!this.sockets.size) { clearInterval(this.tick); this.tick = null; }
    }, P.PING_MS);
  }

  _liveness() {
    const now = Date.now();
    for (const ctx of this.sockets) {
      if (ctx.authed) {
        // Each of the session's sockets on its own (a quiet fallback goes; the session lives on).
        for (const ws of [ctx.ws, ctx.alt]) {
          if (!ws) continue;
          const limit = ws.transport === 'ble' ? P.BLE_TIMEOUT_MS : P.TIMEOUT_MS;
          let rx = Math.max(ws.lastRx, (ws.blePort && this.blePorts.get(ws.blePort)) || 0); // through Bluetooth, bytes of a big message count too
          // Quiet links (shared/quiet.js): both ends idle. A ping every few minutes, or every
          // PING_MS_IDLE_PERF with TIMEOUT_MS_IDLE_PERF when Prioritize performance is the only
          // reason and the peer said `idle {perf:1}`. The 1 s / 8 s path below is active use
          // and an older peer. Not through Bluetooth. One side switching a tick early stays
          // inside the other's limit: 3 s is under 8 s, and leaving a long quiet raises rx.
          if (ws.transport !== 'ble' && ws.readyState === ws.OPEN) {
            const q = Quiet.tick(ws, now, rx, (m) => ws.send(JSON.stringify(m)));
            if (q.quiet) {
              if (q.dead) { console.log(`[server] ${ctx.name || ctx.address} silent on a quiet link, closing`); CloseInfo.mark(ws, 'quiet-timeout'); this.laptopPower?.drop(ws); ws.terminate(); }
              else if (q.ping) ws.send(JSON.stringify(this._ping(ctx, ws, now)));
              continue;
            }
            rx = q.rx;
          }
          if (now - rx > limit) {
            console.log(`[server] ${ctx.name || ctx.address} silent for ${limit} ms on ${ws.transport === 'ble' ? 'Bluetooth' : ws.address}, closing`);
            CloseInfo.mark(ws, 'silence-timeout');
            this.laptopPower?.drop(ws); // the route is going: retire its watch now, not at the close event
            ws.terminate();
          } else if (ws.readyState === ws.OPEN) {
            ws.send(JSON.stringify(this._ping(ctx, ws, now)));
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
    if (!this.laptopPower || this.current !== ctx) return msg;
    if (!ctx || ws !== ctx.ws) return msg; // only the session's primary socket
    // The actual destination decides: with Bluetooth input a heartbeat can be routed to the
    // fallback, and it must not advertise a watch the pong could never match.
    if (this.socketFor(ctx, msg) !== ws) return msg;
    return this.laptopPower.ping(ctx, ws, msg);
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
    ws.send(JSON.stringify(msg));
    return true;
  }

  // Send to the authenticated client, if any.
  sendToClient(msg) {
    return this.send(this.current, msg);
  }

  // Send an error and close the socket.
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

  // Mark ctx authenticated; a newer client replaces the older one.
  // gate: reclaim only. Run at the commit, after the fast-files wait, before anyone is evicted.
  // Not ok: this socket is refused and the session already held stays.
  authenticate(ctx, who, welcome, gate) {
    if (this.asleep) return this.fail(ctx, P.E.ASLEEP, 'Asleep');
    if (who && typeof who.deviceId === 'string') {
      ctx.pendingId = who.deviceId;
      ctx.pendingOs = who.os;
    }
    if (typeof gate === 'function') ctx.reclaimGate = gate;
    // Bye already won (Disconnect while connecting). Do not commit, and do not evict whoever is current.
    if (ctx.released) return this.fail(ctx, P.E.RELEASED, 'The Mac disconnected');
    // Fast files v2: the files engine starts on demand (shared/fx2.js) and its port goes in this
    // welcome, so when it isn't listening yet (a session that asked for it is what starts it, see
    // mac/peer.js) the welcome waits for it, at most 1.5 s. Never longer: without it, the fx way.
    const wait = ctx.fxWanted && ctx.fx2Wanted && this.fxOn && !ctx.fx2Waited && this.fx2Wait ? this.fx2Wait(1500) : null;
    if (wait) {
      ctx.fx2Waited = true;
      const go = () => {
        if (ctx.released || ctx.authed || !this.sockets.has(ctx) || ctx.ws.readyState !== ctx.ws.OPEN) return;
        this.authenticate(ctx, who, welcome);
      };
      return void wait.then(go, go);
    }
    if (ctx.released) return this.fail(ctx, P.E.RELEASED, 'The Mac disconnected');
    // The token was checked before the fast-files wait, and the store can change during it: Forget,
    // or a re-pair under the same id with a new token. pairing.js asks again here, at the commit,
    // before anyone is evicted or welcomed. A no is the same refusal an unknown token gets.
    if (typeof ctx.credentialCheck === 'function') {
      const ok = ctx.credentialCheck();
      if (!ok) return this.fail(ctx, P.E.BAD_TOKEN, 'Not paired with this Mac');
    }
    if (typeof ctx.reclaimGate === 'function') {
      const decision = ctx.reclaimGate();
      ctx.reclaimGate = null;
      if (!decision || !decision.ok) {
        return this.fail(ctx, (decision && decision.code) || P.E.BUSY, (decision && decision.message) || 'Reclaim refused');
      }
    }
    const { deviceId, name, os } = who;
    if (this.current && this.current !== ctx) {
      const old = this.current;
      this.current = null;
      old.released = true; // taken over: a phone gets no grace
      // A computer a phone took over from waits and comes back when the phone lets go (busy);
      // one a computer took over from stays away until someone connects it again (replaced).
      if (P.isPhoneOs(os) && !P.isPhoneOs(old.os)) this.fail(old, P.E.BUSY, `In use by ${name}`);
      else this.fail(old, P.E.REPLACED, old.deviceId === deviceId ? 'Another connection from this device replaced this one' : `${name} took over`);
      this._finishClose(old);
    }
    ctx.authed = true;
    ctx.deviceId = deviceId;
    ctx.name = name;
    ctx.os = os;
    cable.noteAuthenticated(ctx, who.cable);
    this.netemIceFor?.(ctx);
    ctx.ice = !ctx.netemRequested && this.iceFor ? this.iceFor(ctx) : null; // USB's RTCConfiguration
    ctx.resumeKey = P.randomHex(16);
    // Fast files (shared/fastfile.js): when its hello asked and this app serves them, a token for them.
    ctx.fx = ctx.fxWanted && this.fxOn ? P.randomHex(16) : '';
    // … and fast files v2 (shared/fx2.js) when it asked too and our files engine is listening.
    ctx.fx2 = ctx.fx && ctx.fx2Wanted && this.fx2Port ? this.fx2Port() || 0 : 0;
    this.current = ctx;
    // The input lane (shared/inputlane.js): when its hello asked, over the network only.
    const il = ctx.ilWanted && ctx.transport === 'ip' && this.ilOffer ? this.ilOffer(ctx) : null;
    this.send(ctx, { ...welcome, resume: ctx.resumeKey, ...(ctx.fx ? { fx: ctx.fx } : {}), ...(ctx.fx2 ? { fx2: { port: ctx.fx2 } } : {}), ...(this.fxPlainOffer ? this.fxPlainOffer(ctx) : {}), ...(il ? { il } : {}) });
    this.emit('client', ctx);
  }

  // A phone holds the session (or just dropped it and may resume): computers are refused.
  phoneHolds() {
    if (this.current && P.isPhoneOs(this.current.os)) return true;
    return !!this.phoneGrace && Date.now() < this.phoneGrace.until;
  }

  _phoneGrace(id) {
    clearTimeout(this.graceTimer);
    this.phoneGrace = { id, until: Date.now() + P.PHONE_GRACE_MS };
    this.graceTimer = setTimeout(() => this.endPhoneGrace(), P.PHONE_GRACE_MS);
  }

  // The computers may connect again (the phone's grace ran out, or it was let go).
  endPhoneGrace() {
    clearTimeout(this.graceTimer);
    if (!this.phoneGrace) return;
    this.phoneGrace = null;
    this.emit('phoneFree');
  }

  // Disconnect on purpose (a phone or a computer): it doesn't resume or reconnect by itself, and
  // a computer may connect at once.
  // A phone's Disconnect / Forget / bye: pairing.js refuses a later reclaim from this id.
  // Computers are not written there.
  noteReleased(id) {
    if (typeof id === 'string' && id) this.emit('noreclaim', id);
  }

  // A phone hello that has not committed yet (fast files can defer welcome). Disconnect during
  // that wait must block reclaim and must not let the callback welcome.
  releasePending(id) {
    for (const ctx of [...this.sockets]) {
      if (ctx.authed || ctx.released) continue;
      if (typeof ctx.pendingId !== 'string' || !ctx.pendingId || !P.isPhoneOs(ctx.pendingOs)) continue;
      if (typeof id === 'string' && id && ctx.pendingId !== id) continue;
      ctx.released = true;
      this.noteReleased(ctx.pendingId);
      if (ctx.ws && ctx.ws.readyState === ctx.ws.OPEN) ctx.ws.close();
    }
  }

  release() {
    const c = this.current;
    if (c && c.deviceId && P.isPhoneOs(c.os)) this.noteReleased(c.deviceId);
    if (c) {
      c.released = true;
      this.laptopPower?.dropCtx(c);
      this.fail(c, P.E.RELEASED, 'The Mac disconnected');
      setTimeout(() => c.ws.terminate(), 1000); // an older app never answers the close
    }
    this.endPhoneGrace();
  }

  // Suspend closes the session and any welcome still waiting on fast files.
  sleep(on) {
    this.asleep = !!on;
    if (!on) return '';
    this.laptopPower?.powerChanged?.(); // no read from before the sleep survives it
    const guest = this.current;
    for (const ctx of this.sockets) {
      const waiting = !ctx.authed && ctx.fx2Waited;
      if (ctx !== guest && !waiting) continue;
      // Suppress grace for this socket while preserving the phone's saved return.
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
    this.endPhoneGrace();
    return guest?.deviceId || '';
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

  // End the session's logical life now (its one 'closed' event, and everything that hangs on it)
  // and detach the socket, so the later real close cannot clean up a second time or skip the
  // cleanup because another device is current by then. sleep() ends a session the same way.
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

  // Revoke every socket of a device id: an authenticated session, a hello still waiting for its
  // welcome (pendingId only), and a phone's grace. No 'forget' event: a re-pair is not a Forget.
  revokeDevice(deviceId, code, message) {
    if (this.phoneGrace && this.phoneGrace.id === deviceId) this.endPhoneGrace();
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
    this.emit('closing');
    if (this.unquiet) this.unquiet();
    clearInterval(this.tick);
    this.tick = null;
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
