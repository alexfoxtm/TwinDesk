// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
'use strict';

const os = require('os');
const { randomBytes } = require('crypto');
const { OS, T } = require('./protocol.js');
const { localAddress, localRoute, localSessionRoute } = require('./local-net.js');
const { isLanInterface } = require('./lanaddrs.js');
const { ifaceFor } = require('./lantype.js');
const { activeSocket } = require('./peerstate.js');
const { ingressOf } = require('./hub-route.js');

const OPS = ['hello', 'files', 'log'];
const MAX_BYTES = 64 * 1024; // One whole file, and the Android producer's maximum read.
const NAME = /^TwinDesk\.log(?:\.[12])?$/;
const DESKTOPS = new Set([OS.MAC, OS.WIN, OS.LINUX]);
const err = (code) => Object.assign(new Error(code), { code });

const ipv4 = (ip) => String(ip || '').replace(/^::ffff:/i, '');
const loopback = (ip) => ip === '::1' || ipv4(ip).startsWith('127.');

function lanSocket(ws, interfaces) {
  const peer = ipv4(ws?._socket?.remoteAddress);
  const local = ipv4(ws?._socket?.localAddress);
  if (loopback(peer) || loopback(local) || !localAddress(peer) || !localAddress(local)) return false;
  let available;
  try { available = interfaces(); } catch { return false; }
  const matching = Object.create(null);
  for (const [name, addresses] of Object.entries(available || {})) {
    if (isLanInterface(name) && !/vpn|wireguard/i.test(name)) {
      matching[name] = addresses.filter((a) => a.address === local);
    }
  }
  return !!ifaceFor(peer, matching);
}

function phoneDebug(hub, { cableKnows = () => false, interfaces = os.networkInterfaces } = {}) {
  const cableNonces = new WeakMap();
  const consent = new WeakMap(); // a new grant each time sharing is enabled on this socket
  const pending = new Map();

  function authenticatedPhone(id) {
    const s = hub.sessions.get(id);
    const ctx = s?.ctx;
    const ws = activeSocket(s);
    if (!ws || ctx?.ws !== ws || ctx.os !== OS.ANDROID || ctx.authed !== true || ctx.expectedClose ||
        hub.server?.clients.get(id) !== ctx || ingressOf(s, ws) !== ws ||
        ctx.transport === 'ble' || !localRoute(ctx) ||
        !hub.pairing?.list().some((p) => p.id === id && p.os === OS.ANDROID)) return null;
    return ws;
  }

  function phoneSocket(id) {
    const ws = authenticatedPhone(id);
    if (!ws) return null;
    if (lanSocket(ws, interfaces)) return ws;
    const nonce = cableNonces.get(ws);
    return nonce && loopback(ws._socket?.remoteAddress) && cableKnows(nonce) ? ws : null;
  }

  function computerSocket(id) {
    const s = hub.sessions.get(id);
    if (!s || !DESKTOPS.has(s.peerOs) || s.transport === 'ble' || !localSessionRoute(s)) return null;
    const ws = activeSocket(s);
    if (!ws || ingressOf(s, ws) !== ws || !lanSocket(ws, interfaces)) return null;
    if (s.ctx?.ws === ws && (s.ctx.expectedClose || hub.server?.clients.get(id) !== s.ctx ||
        !hub.pairing?.list().some((p) => p.id === id && p.os === s.peerOs))) return null;
    return ws;
  }

  function cancel(id) {
    for (const p of pending.values()) if (p.id === id && !p.current()) p.done(err('unreachable'));
  }

  hub.bus.onPeer('closed', cancel);
  hub.bus.onPeer('transport', cancel);
  hub.bus.on('phone.wired', (m, id, source, socket) => {
    const ws = authenticatedPhone(id);
    if (ws && ws === (socket || source) && loopback(ws._socket?.remoteAddress) && cableKnows(m.nonce)) {
      cableNonces.set(ws, m.nonce);
    }
  });
  hub.bus.on(T.PHONE_INFO, (m, id, source, socket) => {
    const ws = authenticatedPhone(id);
    if (!ws || ws !== (socket || source)) return;
    if (Array.isArray(m.caps) && m.caps.includes('debug.log.safe')) {
      if (!consent.has(ws)) consent.set(ws, {});
    } else {
      consent.delete(ws);
      cancel(id);
    }
  });

  hub.bus.on(T.PHONE_DBG_RES, (m, id, source, socket) => {
    const p = m && pending.get(m.req);
    if (!p || p.id !== id || p.ws !== (socket || source)) return;
    if (!p.current()) return p.done(err('unreachable'));
    if (m.error) return p.done(err('log unavailable'));
    p.done(null, m);
  });

  function tools(id) {
    const ws = phoneSocket(id);
    const grant = ws && consent.get(ws);
    if (!grant) return null;
    const current = () => phoneSocket(id) === ws && consent.get(ws) === grant;
    const ask = (msg, permitted) => new Promise((resolve, reject) => {
      if (!current() || !permitted()) return reject(err('not allowed'));
      if ([...pending.values()].some((p) => p.id === id)) return reject(err('busy'));
      const req = randomBytes(16).toString('hex');
      const done = (error, result) => {
        pending.delete(req);
        clearTimeout(timer);
        if (error) reject(error); else resolve(result);
      };
      const timer = setTimeout(() => done(err('timeout')), 5000);
      timer.unref();
      pending.set(req, { id, ws, current: () => current() && permitted(), done });
      if (!hub.bus.send(id, { t: T.PHONE_DBG, req, ...msg })) done(err('unreachable'));
    });

    return {
      current,
      async files(permitted) {
        const r = await ask({ op: 'files' }, permitted);
        if (!Array.isArray(r.files) || r.files.length > 3) throw err('log unavailable');
        return r.files.filter((f) => f && typeof f.name === 'string' && NAME.test(f.name) &&
          Number.isInteger(f.size) && f.size > 0 && f.size <= MAX_BYTES)
          .map(({ name, size }) => ({ name, size }));
      },
      async read(name, from, len, permitted) {
        if (!NAME.test(name) || !Number.isInteger(from) || from < 0 || from > MAX_BYTES ||
            !Number.isInteger(len) || len < 1 || len > MAX_BYTES) throw err('log unavailable');
        const r = await ask({ op: 'read', name, from, len }, permitted);
        if (!Number.isInteger(r.size) || r.size < from || r.size > MAX_BYTES ||
            typeof r.data !== 'string' || r.data.length > Math.ceil(len / 3) * 4) throw err('log unavailable');
        const bytes = Buffer.from(r.data, 'base64');
        if (r.data !== bytes.toString('base64') || bytes.length !== Math.min(len, r.size - from)) throw err('log unavailable');
        return bytes;
      },
    };
  }

  return { tools, computerSocket };
}

module.exports = { phoneDebug, OPS, MAX_BYTES };
