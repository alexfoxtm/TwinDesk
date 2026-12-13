// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
'use strict';

const { randomBytes } = require('node:crypto');
const net = require('node:net');
const { Duplex } = require('node:stream');
const { WebSocketServer, createWebSocketStream } = require('ws');
const { TurnThread } = require('../shared/turn.js');
const { NativeScreen } = require('../shared/nativescreen.js');
const { T, OS } = require('../shared/protocol.js');
const { IN_TYPES } = require('./input.js');
const { embeddedFolder } = require('../shared/foldershare.js');

const PORT_HOST = '127.0.0.1';
const MAX_FRAME = 32768;
const MAX_SESSIONS = 8;
const MAX_CHILDREN = 6;
const signaling = (type) => typeof type === 'string' && (type === 'screen.policy' || type === 'screen.ctl' ||
  type === T.SCREEN_APPS || type === T.SCREEN_APP_ACTIVATE ||
  type === T.PHONE_MIRROR_WANT ||
  type.startsWith('rtc.') || type.startsWith('rtc2.') ||
  ['audio.offer', 'audio.answer', 'audio.ice', 'audio.policy'].includes(type));

function embeddedMediaAllowed(ctx, msg, ws, incoming) {
  const type = msg.t;
  if (ctx.embeddedScreenOnly || (ctx.embeddedPeer && ctx.os === OS.IOS)) {
    if (type.startsWith('cam.') || type.startsWith('audio.') ||
        type.startsWith('phone.mirror.') || type.startsWith('rtc2.')) return false;
    if (type.startsWith('in.') || type.startsWith('screen.') || type.startsWith('rtc.') || type.startsWith('stream.')) {
      if (!ctx.embeddedScreenOnly || ws !== ctx.ws || msg.ch || msg.multi || msg.wid != null) return false;
      // Initial state can precede TURN startup. It grants neither a viewer nor a media child.
      if (!incoming && type === 'screen.state') {
        if (msg.on === false) ctx.screenRelay?.retire();
        return ctx.canShareMacRoute?.() === true;
      }
      const relay = ctx.screenRelay;
      if (!relay?.current()) return false;
      if (incoming && type === 'screen.policy' && typeof msg.accept === 'boolean') {
        if (msg.accept && ctx.embeddedScreenInput && msg.inputEpoch !== true) return false;
        relay.viewing = msg.accept;
        if (!msg.accept) relay.retire();
        return true;
      }
      if (!incoming && type === 'stream.stop') { relay.retire(); return true; }
      if (!relay.viewing) return false;
      // The Apps row's asks carry no input epoch: they ride the same live capture and view as
      // the desktop picks, so require that capture, not a stale session number.
      if (incoming && (type === T.SCREEN_APPS || type === T.SCREEN_APP_ACTIVATE)) {
        return relay.capture != null && Number.isSafeInteger(msg.session) && msg.session === relay.capture;
      }
      if (incoming && type === 'screen.ctl') {
        if (msg.mode != null && !['mirror', 'extend'].includes(msg.mode)) return false;
        if (msg.displayId != null || msg.inputEpoch != null) {
          return ctx.embeddedScreenInput === true && msg.share === true && relay.allows(msg);
        }
        if (msg.share === false && msg.mode != null) return false;
        // Keep the original Start / Stop exchange. A live interactive picture switches modes by grant.
        if (ctx.embeddedScreenInput && msg.share !== false && (relay.capture || msg.share !== true)) return false;
        if (msg.share === false) {
          relay.viewing = false;
          relay.retire();
        }
        return true;
      }
      if (!incoming && type === 'stream.info') return true;
      if (ctx.embeddedScreenInput) {
        if (incoming && (IN_TYPES.includes(type) || [T.SCREEN_PICK, T.SCREEN_DESKTOPS, T.SCREEN_SPACE].includes(type))) {
          return relay.allows(msg);
        }
        if (!incoming && type === T.STREAM_INPUT) {
          return msg.on === true ? relay.allows(msg) : msg.on === false && msg.inputEpoch === null;
        }
        if (!incoming && [T.SCREEN_PICK_RESULT, T.SCREEN_DESKTOPS, T.SCREEN_SPACE_RESULT, 'screen.textFocus'].includes(type)) {
          return relay.allows(msg);
        }
      }
      if (!Number.isSafeInteger(msg.session) || msg.session <= 0) return false;
      if (!incoming && type === T.RTC_OFFER) {
        relay.retire();
        relay.capture = msg.session;
        return true;
      }
      return relay.capture === msg.session && (type === T.RTC_ICE || (incoming && type === T.RTC_ANSWER));
    }
  }
  return !ctx.embeddedPeer || !signaling(type) || ctx.embeddedMediaReady?.() === true;
}

class EmbeddedMedia {
  constructor(server) {
    this.server = server;
    this.sessions = new Map();
    this.adbGrants = new WeakMap();
    this.adbTunnels = new Map();
    this.wss = new WebSocketServer({ noServer: true, maxPayload: MAX_FRAME, perMessageDeflate: false });
  }

  _owns(ctx, owner) {
    const current = this.server.clients ? this.server.clients.get(ctx.deviceId) : this.server.current;
    return ctx === current && ctx.authed === true && !ctx.released &&
      !ctx.expectedClose && ctx.ws === owner && !!owner && !owner.detached && !owner.released && owner.readyState === owner.OPEN;
  }

  _current(session) {
    return this.sessions.get(session.ctx) === session && this._owns(session.ctx, session.owner) &&
      session.peer === session.ctx.embeddedPeer && (!session.ctx.embeddedScreenOnly || session.ctx.canShareMacRoute?.() === true);
  }

  adbState(ctx, owner, msg) {
    if (!ctx.embeddedPeer || ctx.os !== OS.ANDROID || !this._owns(ctx, owner)) return;
    const { embeddedPort: port, embeddedAdbMode: mode } = msg;
    const cellular = mode === 'cellular' && port === 5555;
    const wifi = mode === undefined && msg.wifi === true && msg.net !== false &&
      Number.isInteger(port) && port > 0 && port < 65536 && port !== 5555;
    const granted = msg.devOptions !== false && (cellular || wifi);
    const old = this.adbGrants.get(ctx);
    if (granted && old?.owner === owner && old.port === port && old.mode === mode && old.peer === ctx.embeddedPeer) return;
    this.adbGrants.delete(ctx);
    if (granted) {
      const grant = { ctx, owner, peer: ctx.embeddedPeer, port, mode };
      grant.open = (current, onClose) => this._openAdb(grant, current, onClose);
      this.adbGrants.set(ctx, grant);
    }
    this.adbTunnels.get(ctx)?.close();
  }

  adbGrant(owner) {
    const ctx = owner?.ctx;
    const grant = this.adbGrants.get(ctx);
    return grant && grant.owner === owner && grant.peer === ctx.embeddedPeer && this._owns(ctx, owner) ? grant : null;
  }

  _openAdb(grant, current, onClose) {
    const { ctx, owner, port, mode } = grant;
    if (this.adbGrant(owner) !== grant || !current() || this.adbTunnels.has(ctx) || this.adbTunnels.size >= MAX_SESSIONS) return null;
    let resolvePort;
    const ready = new Promise((resolve) => { resolvePort = resolve; });
    const tunnel = { grant, ready, close, attached: false, key: '', current: live };
    let tcp, child, timer;
    const listener = net.createServer({ pauseOnConnect: true }, (socket) => {
      socket.on('error', () => {});
      if (!live() || tcp) return socket.destroy();
      tcp = socket;
      tcp.on('error', close);
      tcp.setNoDelay(true);
      tcp.once('close', close);
      tunnel.key = randomBytes(32).toString('hex');
      timer = setTimeout(close, 9000);
      timer.unref();
      const msg = { t: 'embedded.adb.open', key: tunnel.key, port };
      if (mode === 'cellular') msg.mode = mode;
      try {
        if ((this.server.socketFor && this.server.socketFor(ctx, msg) !== owner) || !this.server.send(ctx, msg)) close();
      } catch { close(); }
    });
    const media = this;
    function live() {
      return media.adbTunnels.get(ctx) === tunnel && media.adbGrant(owner) === grant && current();
    }
    function close() {
      if (media.adbTunnels.get(ctx) !== tunnel) return;
      media.adbTunnels.delete(ctx);
      tunnel.key = '';
      tunnel.attached = false;
      clearTimeout(timer);
      listener.close();
      tcp?.destroy();
      child?.destroy();
      resolvePort(null);
      onClose();
    }
    tunnel.attach = (ws) => {
      tunnel.key = '';
      clearTimeout(timer);
      child = framedChild(ws, live);
      child.once('close', close);
      tunnel.attached = true;
      tcp.pipe(child).pipe(tcp);
    };
    this.adbTunnels.set(ctx, tunnel);
    listener.on('error', close);
    listener.listen(0, PORT_HOST, () => {
      if (!live()) return close();
      resolvePort(listener.address().port);
    });
    return tunnel;
  }

  upgradeAdb(req, socket, head, peer) {
    const key = req.headers['x-twindesk-adb'];
    if (typeof key !== 'string' || !/^[0-9a-f]{64}$/.test(key)) return socket.destroy();
    const tunnel = [...this.adbTunnels.values()].find((entry) => entry.key === key && entry.grant.peer === peer);
    if (!tunnel?.current()) return socket.destroy();
    this.wss.handleUpgrade(req, socket, head, (ws) => {
      if (tunnel.key !== key || !tunnel.current()) return ws.terminate();
      tunnel.attach(ws);
    });
  }
  async start(ctx) {
    if (!ctx.embeddedPeer || (!ctx.embeddedMediaWanted && !ctx.embeddedScreenOnly) || this.sessions.size >= MAX_SESSIONS ||
        this.sessions.has(ctx)) return;
    const owner = ctx.ws;
    const turn = new TurnThread({ port: 0, allocationsOnly: true });
    const session = { ctx, owner, peer: ctx.embeddedPeer, turn, key: randomBytes(32).toString('hex'), children: new Set(), pendingDav: new Map() };
    this.sessions.set(ctx, session);
    owner.once('close', () => this.close(ctx));
    try {
      await turn.start();
      if (!this._current(session)) return this.close(ctx);
      turn.worker.once('exit', () => this.close(ctx));
      ctx.embeddedIce = turn.ice();
      if (ctx.embeddedScreenOnly) {
        ctx.screenRelay = {
          current: () => this._current(session),
          viewing: false, capture: null, grant: null,
          allows(msg) {
            const grant = this.grant;
            return !!grant && this.viewing && this.current() && this.capture === grant.session &&
              msg.session === grant.session && msg.inputEpoch === grant.inputEpoch && grant.live();
          },
          revoke() {
            const previous = this.grant;
            this.grant = null;
            previous?.release();
          },
          retire() {
            this.capture = null;
            this.revoke();
            for (const close of session.children) close();
          },
        };
      } else {
        ctx.embeddedMediaReady = () => this._current(session);
        ctx.openEmbeddedDav = (share, callback) => this._openDav(session, share, callback);
      }
      if (!this.server.send(ctx, { t: 'embedded.media', key: session.key })) this.close(ctx);
      else this.server.lockviewRefresh?.();
    } catch {
      this.close(ctx);
    }
  }

  upgrade(req, socket, head, peer) {
    const key = req.headers['x-twindesk-media'];
    if (typeof key !== 'string' || !/^[0-9a-f]{64}$/.test(key)) return socket.destroy();
    const session = [...this.sessions.values()].find((s) => s.ctx.embeddedPeer === peer && s.key === key);
    if (!session || !this._current(session) || session.children.size >= MAX_CHILDREN) return socket.destroy();
    const capture = session.ctx.screenRelay?.capture;
    if (session.ctx.embeddedScreenOnly && !capture) return socket.destroy();
    this.wss.handleUpgrade(req, socket, head, (ws) => {
      if (!this._current(session) || capture !== session.ctx.screenRelay?.capture) return ws.terminate();
      this._pipe(session, ws);
    });
  }

  mirror(req, res, peer) {
    if (!peer) return res.writeHead(403).end();
    return NativeScreen.request(req, res, (screen) => {
      const owner = screen.server.current?.ws;
      const session = [...this.sessions.values()].find((s) => s.owner === owner && s.ctx.embeddedPeer === peer);
      if (!session?.ctx.embeddedMediaReady?.() || session.children.size >= MAX_CHILDREN) return null;
      const close = () => req.destroy();
      session.children.add(close);
      res.once('close', () => session.children.delete(close));
      const current = () => this._current(session) && screen.server.current?.ws === owner;
      return current;
    });
  }

  folder(req, res, peer) {
    for (const session of this.sessions.values()) {
      if (session.ctx.embeddedScreenOnly || session.ctx.embeddedPeer !== peer || !this._current(session) || session.children.size >= MAX_CHILDREN) continue;
      if (!embeddedFolder(session.owner, req, res, () => this._current(session))) continue;
      const close = () => req.destroy();
      session.children.add(close);
      res.once('close', () => session.children.delete(close));
      return;
    }
    res.writeHead(403).end();
  }

  _pipe(session, ws) {
    const tcp = net.connect({ host: PORT_HOST, port: session.turn.port });
    tcp.setNoDelay(true);
    const child = this._child(session, ws);
    child.pipe(tcp);
    tcp.pipe(child);
    child.once('close', () => tcp.destroy());
    tcp.once('close', () => child.destroy());
    tcp.on('error', (error) => child.destroy(error));
  }

  _child(session, ws) {
    const socket = framedChild(ws, () => this._current(session));
    const close = () => socket.destroy();
    session.children.add(close);
    socket.once('close', () => session.children.delete(close));
    return socket;
  }

  _openDav(session, share, callback) {
    if (!this._current(session) || session.children.size + session.pendingDav.size >= MAX_CHILDREN ||
        session.pendingDav.size >= 2) return callback(new Error('The phone folder is unavailable'));
    const key = randomBytes(32).toString('hex');
    const reject = () => {
      if (!session.pendingDav.delete(key)) return;
      clearTimeout(timer);
      callback(new Error('The phone folder is unavailable'));
    };
    const timer = setTimeout(reject, 9000);
    timer.unref();
    session.pendingDav.set(key, { timer, callback, reject });
    if (!this.server.send(session.ctx, { t: 'embedded.dav.open', key, share })) reject();
  }

  upgradeDav(req, socket, head, peer) {
    const key = req.headers['x-twindesk-dav'];
    if (typeof key !== 'string' || !/^[0-9a-f]{64}$/.test(key)) return socket.destroy();
    const session = [...this.sessions.values()].find((s) => s.ctx.embeddedPeer === peer && s.pendingDav.has(key));
    if (!session || !this._current(session)) return socket.destroy();
    this.wss.handleUpgrade(req, socket, head, (ws) => {
      const request = session.pendingDav.get(key);
      if (!request || !this._current(session)) return ws.terminate();
      session.pendingDav.delete(key);
      clearTimeout(request.timer);
      request.callback(null, this._child(session, ws));
    });
  }

  close(ctx) {
    this.adbGrants.delete(ctx);
    this.adbTunnels.get(ctx)?.close();
    const session = this.sessions.get(ctx);
    if (!session) return;
    this.sessions.delete(ctx);
    ctx.screenRelay?.retire();
    ctx.screenRelay = null;
    ctx.embeddedMediaReady = null;
    ctx.embeddedIce = null;
    ctx.openEmbeddedDav = null;
    for (const entry of session.pendingDav.values()) entry.reject();
    for (const close of session.children) close();
    session.turn.stop();
  }

  closeAll() {
    this.adbGrants = new WeakMap();
    for (const tunnel of this.adbTunnels.values()) tunnel.close();
    for (const ctx of this.sessions.keys()) this.close(ctx);
  }
}

function framedChild(ws, current) {
  // Reject invalid frames before createWebSocketStream can hand them to the TCP stream.
  ws.on('message', (data, binary) => { if (!binary || !data.length) socket.destroy(); });
  const incoming = createWebSocketStream(ws);
  const socket = new Duplex({
    read() { incoming.resume(); },
    write(chunk, _encoding, done) {
      let offset = 0;
      function next(error) {
        if (error || offset === chunk.length) return done(error);
        if (!current()) return done(new Error('TwinDesk Network disconnected'));
        const frame = chunk.subarray(offset, offset + MAX_FRAME);
        offset += frame.length;
        ws.send(frame, next);
      }
      next();
    },
    final(done) { ws.close(); done(); },
    destroy(error, done) { ws.terminate(); incoming.destroy(); done(error); },
  });
  socket.on('error', () => {});
  incoming.on('data', (chunk) => {
    if (socket.destroyed || !current()) return socket.destroy();
    if (!socket.push(chunk)) incoming.pause();
  });
  incoming.on('error', (error) => socket.destroy(error));
  incoming.once('close', () => socket.destroy());
  return socket;
}

module.exports = { EmbeddedMedia, embeddedMediaAllowed };
