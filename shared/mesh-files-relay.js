// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
'use strict';

const { EventEmitter } = require('node:events');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const P = require('./protocol.js');
const { ingressOf, outboundOf } = require('./hub-route.js');

const T = P.T;
const DESKTOPS = new Set([P.OS.MAC, P.OS.WIN, P.OS.LINUX]);
const CHUNKS = new Set([T.FILE_CHUNK, T.FILE_END, T.FILE_CANCEL]);
const RECEIPTS = new Set([T.FILE_ACCEPT, T.FILE_DONE, T.FILE_REFUSE, T.FILE_CANCEL, T.FILES_DONE]);
const ID = /^[A-Za-z0-9._-]{1,64}$/;
const MAX_TARGETS = 16;
const MAX_TRANSFERS = 4;
const MAX_FILES = 10000; // same bound as FileSend
const IDLE_MS = 2 * 60 * 1000;

// The relay owns private staging and two exact sockets. The selected-device receiver and sender
// never see its packets. Both hops deliberately use the existing file.chunk transport.
class FilesRelay {
  constructor(hub, getSettings, tmp = os.tmpdir(), { makeReceiver, makeSender, canAccept } = {}) {
    if (typeof makeReceiver !== 'function' || typeof makeSender !== 'function') throw new Error('File relay adapters are required');
    Object.assign(this, { hub, getSettings, tmp, makeReceiver, makeSender });
    this.perPair = typeof canAccept === 'function';
    this.canAccept = canAccept || (session => P.isPhoneOs(session?.peerOs) || session === hub.selected);
    this.active = new Map(); // source device id -> its one active share
    this.advertised = new Map(); // source device id -> exact socket and current list
    this.ready = new Map(); // desktop that can currently receive from this computer -> exact socket
    this.announced = new Map(); // accepted desktop -> socket we offered reception to
    hub.on('change', () => this.refresh());
  }

  enabled() {
    const settings = this.getSettings();
    return !settings.modules?.off?.includes('files') && (this.perPair || settings.files?.acceptDrops === true);
  }

  socket(session) {
    return session?.connected && session.transport !== 'ble' ? outboundOf(session) : null;
  }

  live(session, socket) {
    return !!socket && this.hub.sessions.get(session.id) === session && this.socket(session) === socket;
  }

  send(session, socket, msg) {
    return this.live(session, socket) && session.send(msg) === true;
  }

  canReceive(session, ws) {
    return this.ready.get(session?.id) === ws && !!ws;
  }

  announce() {
    const accepted = this.enabled() ? this.hub.sessions.list()
      .filter(s => DESKTOPS.has(s.peerOs) && this.canAccept(s)) : [];
    for (const [s, ws] of this.announced) {
      if (accepted.includes(s) && this.live(s, ws)) continue;
      this.send(s, ws, { t: T.FILES_RELAY_READY, ready: false });
      this.announced.delete(s);
    }
    for (const s of accepted) {
      const ws = this.socket(s);
      if (ws && !this.announced.has(s) && this.send(s, ws, { t: T.FILES_RELAY_READY, ready: true })) {
        this.announced.set(s, ws);
      }
    }
  }

  targets() {
    if (!this.enabled()) return [];
    return this.hub.sessions.list()
      .filter(s => DESKTOPS.has(s.peerOs) && ID.test(s.id) && this.canReceive(s, this.socket(s)))
      .map(s => ({ id: s.id, name: String(s.displayName()).slice(0, 100) || s.id }))
      .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
      .slice(0, MAX_TARGETS);
  }

  refresh() {
    for (const [id, ws] of this.ready) if (this.socket(this.hub.sessions.get(id)) !== ws) this.ready.delete(id);
    this.announce();
    for (const batch of this.active.values()) if (!this.current(batch)) this.finish(batch, false);
    const targets = this.targets();
    const phones = new Set();
    for (const s of this.hub.sessions.list()) {
      const ws = this.socket(s);
      if (!ws || !P.isPhoneOs(s.peerOs)) continue;
      phones.add(s.id);
      const offered = this.canAccept(s) ? targets : [];
      const key = JSON.stringify(offered);
      const previous = this.advertised.get(s.id);
      if (previous?.ws === ws && previous.key === key) continue;
      if (!offered.length && previous?.ws !== ws) continue;
      if (this.send(s, ws, { t: T.FILES_TARGETS, targets: offered })) this.advertised.set(s.id, { ws, key, targets: offered });
    }
    for (const id of this.advertised.keys()) if (!phones.has(id)) this.advertised.delete(id);
  }

  current(b) {
    return this.enabled() && this.canAccept(b.source) && this.live(b.source, b.inSocket) && this.live(b.target, b.outSocket) && this.canReceive(b.target, b.outSocket);
  }

  receive(msg, s, conn, ws) {
    const exact = !!conn && this.live(s, ws) && ingressOf(s, ws) === ws;
    if (msg.t === T.FILES_RELAY_READY) {
      if (exact && DESKTOPS.has(s.peerOs) && typeof msg.ready === 'boolean') {
        if (msg.ready) this.ready.set(s.id, ws);
        else this.ready.delete(s.id);
        this.refresh();
      }
      return true;
    }
    if (msg.t === T.FILE_OFFER && Object.hasOwn(msg, 'to')) {
      if (exact) this.offer(msg, s, ws);
      return true;
    }
    const b = this.active.get(s.id);
    if (CHUNKS.has(msg.t) && b?.files.has(msg.id)) {
      if (exact && s === b.source && ws === b.inSocket && this.current(b)) {
        if (msg.t === T.FILE_CANCEL) this.finish(b, false);
        else if (!b.sender) {
          b.timer.refresh();
          b.receiver.emit(msg.t, msg);
        }
      }
      return true;
    }
    if (!RECEIPTS.has(msg.t)) return false;
    for (const next of this.active.values()) {
      if (next.target.id !== s.id || !next.sender) continue;
      if (msg.t === T.FILES_DONE ? next.forwardId !== msg.batch : !next.sender.has(msg.id)) continue;
      if (exact && ws === next.outSocket && this.current(next)) {
        next.timer.refresh();
        if (msg.t === T.FILE_REFUSE || msg.t === T.FILE_CANCEL || (msg.t === T.FILE_DONE && msg.ok !== true)) {
          this.finish(next, false);
        } else {
          const answer = msg.t === T.FILES_DONE && msg.files !== next.count ? { ...msg, ok: false } : msg;
          next.sender.emit(msg.t, answer);
        }
      }
      return true;
    }
    return false;
  }

  offer(msg, source, ws) {
    const validId = typeof msg.id === 'string' && ID.test(msg.id);
    const refuse = () => validId && this.send(source, ws, { t: T.FILE_REFUSE, id: msg.id, why: 'not_allowed' });
    const advertised = this.advertised.get(source.id);
    const target = typeof msg.to === 'string' ? this.hub.sessions.get(msg.to) : null;
    const outSocket = this.socket(target);
    if (!this.enabled() || !this.canAccept(source) || !P.isPhoneOs(source.peerOs) || advertised?.ws !== ws
        || !advertised.targets.some(t => t.id === msg.to)
        || !this.canReceive(target, outSocket) || !DESKTOPS.has(target.peerOs) || msg.drop !== 'send' || Object.hasOwn(msg, 'cont')
        || !validId || typeof msg.batch !== 'string' || !ID.test(msg.batch)
        || !Number.isSafeInteger(msg.count) || msg.count < 1 || msg.count > MAX_FILES
        || !Number.isSafeInteger(msg.index) || msg.index < 0 || msg.index >= msg.count
        || !Number.isSafeInteger(msg.size) || msg.size < 0 || msg.size > P.FILE_MAX_BYTES
        || typeof msg.name !== 'string' || (msg.rel != null && (typeof msg.rel !== 'string' || msg.rel.length > 4096))) {
      refuse();
      return;
    }
    let b = this.active.get(source.id);
    if (b && (b.batch !== msg.batch || b.target !== target || b.outSocket !== outSocket || b.inSocket !== ws
      || b.count !== msg.count || b.indices.has(msg.index) || b.files.has(msg.id) || b.sender)) {
      if (b.batch === msg.batch) this.finish(b, false);
      refuse();
      return;
    }
    if (!b) {
      if (this.active.size >= MAX_TRANSFERS) { refuse(); return; }
      let dir;
      try { dir = fs.mkdtempSync(path.join(this.tmp, 'twindesk-share-')); } catch { refuse(); return; }
      b = { source, inSocket: ws, target, outSocket, dir, batch: msg.batch, count: msg.count, files: new Set(), indices: new Set() };
      this.active.set(source.id, b);
      b.timer = setTimeout(() => this.finish(b, false), IDLE_MS).unref();
      b.input = new EventEmitter();
      b.input.sendToClient = (m) => {
        if (m.t === T.FILES_DONE) return true; // final receipt comes from the second hop
        if (m.t === T.FILE_REFUSE) {
          const sent = this.send(source, ws, m);
          this.finish(b, false);
          return sent;
        }
        if (m.t === T.FILE_DONE) {
          if (!m.ok) this.finish(b, false);
          return true; // don't expose our private staging path
        }
        return this.current(b) && this.send(source, ws, m);
      };
      b.receiver = this.makeReceiver(b.input, dir, target.id, received => this.forward(b, received), {
        deviceId: source.id, socket: ws, live: () => this.active.get(source.id) === b && this.current(b),
      });
    }
    b.timer.refresh();
    b.files.add(msg.id);
    b.indices.add(msg.index);
    const local = { ...msg };
    delete local.to;
    b.receiver.emit(T.FILE_OFFER, local);
  }

  forward(b, received) {
    if (this.active.get(b.source.id) !== b) return;
    if (!received.ok || !this.current(b)) { this.finish(b, false); return; }
    const output = new EventEmitter();
    Object.defineProperty(output, 'current', { get: () => this.current(b) && { ws: b.outSocket, deviceId: b.target.id, name: b.target.displayName() } });
    output.sendToClient = (m) => {
      // A revoked source cannot send more data, but the still-current recipient can cancel it.
      if (m.t === T.FILE_CANCEL) return this.send(b.target, b.outSocket, m);
      const sent = this.current(b) && this.send(b.target, b.outSocket, m);
      if (sent && this.active.get(b.source.id) === b) b.timer.refresh();
      return sent;
    };
    b.output = output;
    b.sender = this.makeSender(output, result => this.finish(b, result.ok));
    b.forwardId = crypto.randomUUID();
    const sent = b.sender.sendBatch(received.placed, 'send', b.forwardId);
    if (!sent || sent.files !== b.count) this.finish(b, false);
  }

  finish(b, ok) {
    if (this.active.get(b.source.id) !== b) return;
    this.active.delete(b.source.id);
    clearTimeout(b.timer);
    const closed = b.receiver.close();
    const cancelled = !ok ? b.sender?.cancel() : undefined;
    this.send(b.source, b.inSocket, { t: T.FILES_DONE, batch: b.batch, ok, files: ok ? b.count : 0,
      ...(ok ? { where: String(b.target.displayName()).slice(0, 100) } : {}) });
    // Each adapter closes its files after queued writes. Remove staging only when it has finished.
    Promise.allSettled([closed, cancelled]).then(() => fs.promises.rm(b.dir, { recursive: true, force: true })).catch(() => {});
  }

  shutdown() {
    for (const b of this.active.values()) this.finish(b, false);
  }
}

module.exports = { FilesRelay };
