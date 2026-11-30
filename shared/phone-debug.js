// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
'use strict';

const { randomBytes } = require('crypto');
const { OS, T } = require('./protocol.js');
const { localRoute, localSessionRoute } = require('./local-net.js');
const { activeSocket } = require('./peerstate.js');
const { ingressOf } = require('./hub-route.js');
const { lanSocket } = require('./phone-debug-lan.js');
const { digest, guestPair } = require('./debug-pair.js');

const OPS = ['hello', 'files', 'log'];
const MAX_BYTES = 64 * 1024;
const NAMES = new Set(['TwinDesk.log', 'TwinDesk.log.1', 'TwinDesk.log.2']);
const GRANT = /^[0-9a-f]{32}$/;
const DESKTOPS = new Set([OS.MAC, OS.WIN, OS.LINUX]);
const err = (code) => Object.assign(new Error(code), { code });
const bounded = (n, min = 0, max = MAX_BYTES) => Number.isInteger(n) && n >= min && n <= max;
const loopback = (ip) => ip === '::1' || String(ip || '').replace(/^::ffff:/i, '').startsWith('127.');
const usbSocket = (ws) => loopback(ws._socket?.remoteAddress) && loopback(ws._socket?.localAddress);

function fileList(files) {
  if (!Array.isArray(files) || files.length > 3) return null;
  const names = new Set();
  const result = [];
  for (const f of files) {
    if (typeof f?.name !== 'string' || !NAMES.has(f.name) || !bounded(f.size, 1) || names.has(f.name)) return null;
    names.add(f.name);
    result.push({ name: f.name, size: f.size });
  }
  return result;
}

function decoded(bin, max) {
  if (typeof bin !== 'string' || bin.length > Math.ceil(max / 3) * 4) return null;
  const bytes = Buffer.from(bin, 'base64');
  return bytes.length <= max && bytes.toString('base64') === bin ? bytes : null;
}

function phoneDebug(hub, { cableKnows = () => false, isLan = lanSocket } = {}) {
  const tenures = new Map();
  const pending = new Map();

  function primary(id) {
    const session = hub.sessions.get(id);
    const ws = activeSocket(session);
    if (!ws || ingressOf(session, ws) !== ws) {
      tenures.delete(id);
      return null;
    }
    const prev = tenures.get(id);
    if (prev?.ws === ws) return prev;
    const next = { ws, consent: null, cable: null };
    tenures.set(id, next);
    return next;
  }

  function pairs(id) {
    const host = hub.pairing?.diagnosticPair(id);
    const guest = hub.links?.get(id)?.pairing;
    return { host, guest };
  }

  // A Debug approval follows the same pair over a disconnect, with either authenticated direction.
  function pairIdentity(id) {
    const { host, guest } = pairs(id);
    const inbound = DESKTOPS.has(host?.os) && host.identity || null;
    const outbound = DESKTOPS.has(guest?.pairedOs || guest?.os) && guestPair(guest) || null;
    return inbound || outbound ? digest([inbound, outbound]) : null;
  }

  function authenticatedPhone(id) {
    const s = hub.sessions.get(id);
    const ctx = s?.ctx;
    const tenure = primary(id);
    const pair = hub.pairing?.diagnosticPair(id);
    if (!tenure || ctx?.ws !== tenure.ws || ctx.os !== OS.ANDROID || ctx.authed !== true || ctx.expectedClose ||
        hub.server?.clients.get(id) !== ctx || ctx.transport === 'ble' || !localRoute(ctx) ||
        pair?.os !== OS.ANDROID || !pair.identity || ctx.diagnosticPair !== pair.identity) return null;
    return tenure;
  }

  function phoneSocket(id, physical = true) {
    const tenure = authenticatedPhone(id);
    if (!tenure) return null;
    if (usbSocket(tenure.ws)) return tenure.cable && cableKnows(tenure.cable) ? tenure : null;
    return !physical || isLan(tenure.ws) ? tenure : null;
  }

  function computerHop(id, physical = true) {
    if (!id) return null;
    const s = hub.sessions.get(id);
    if (!s || !DESKTOPS.has(s.peerOs) || s.transport === 'ble' || !localSessionRoute(s)) return null;
    const tenure = primary(id);
    if (!tenure) return null;
    const { host, guest } = pairs(id);
    if (s.ctx?.ws === tenure.ws) {
      if (s.ctx.expectedClose || hub.server?.clients.get(id) !== s.ctx || host?.os !== s.peerOs ||
          !host.identity || s.ctx.diagnosticPair !== host.identity) return null;
    } else if (s.link?.ws !== tenure.ws || (guest?.pairedOs || guest?.os) !== s.peerOs ||
        !s.link.diagnosticPair || s.link.diagnosticPair !== guestPair(guest)) return null;
    return !physical || isLan(tenure.ws) ? tenure : null;
  }

  function recheck() {
    for (const id of tenures.keys()) primary(id);
    for (const p of pending.values()) if (!p.current(false)) p.done(err('unreachable'));
  }

  hub.on('change', recheck);
  for (const event of ['closed', 'forgotten']) hub.bus.onPeer(event, id => {
    tenures.delete(id);
    recheck();
  });
  hub.bus.on('phone.wired', (m, id, source, socket) => {
    const tenure = authenticatedPhone(id);
    if (!tenure || tenure.ws !== (socket || source) || !usbSocket(tenure.ws) || !cableKnows(m.nonce)) return;
    tenure.cable = m.nonce;
    hub.bus.send(id, { t: T.PHONE_DBG_USB, nonce: m.nonce });
  });
  hub.bus.on(T.PHONE_DBG_GRANT, (m, id, source, socket) => {
    const tenure = authenticatedPhone(id);
    if (!tenure || tenure.ws !== (socket || source) ||
        (m.grant !== null && (typeof m.grant !== 'string' || m.grant.length !== 32 || !GRANT.test(m.grant)))) return;
    if (tenure.consent === m.grant) return;
    tenure.consent = m.grant;
    recheck();
  });

  hub.bus.on(T.PHONE_DBG_RES, (m, id, source, socket) => {
    const p = m && pending.get(m.req);
    if (!p || p.id !== id || p.ws !== (socket || source) || m.grant !== p.grant || m.op !== p.op) return;
    if (!p.current()) return p.done(err('unreachable'));
    if (m.error !== undefined) return p.done(err('log unavailable'));
    p.done(null, m);
  });

  function tools(id) {
    const tenure = phoneSocket(id);
    const grant = tenure?.consent;
    if (!grant) return null;
    const current = (physical = true) => phoneSocket(id, physical) === tenure && tenure.consent === grant;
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
      pending.set(req, { id, ws: tenure.ws, grant, op: msg.op, current: physical => current(physical) && permitted(physical), done });
      if (!hub.bus.send(id, { t: T.PHONE_DBG, req, grant, ...msg })) done(err('unreachable'));
    });

    return {
      current,
      async files(permitted) {
        const r = await ask({ op: 'files' }, permitted);
        const list = fileList(r.files);
        if (!list) throw err('log unavailable');
        return list;
      },
      async read(name, from, len, permitted) {
        if (!NAMES.has(name) || !bounded(from) || !bounded(len, 1)) throw err('log unavailable');
        const r = await ask({ op: 'read', name, from, len }, permitted);
        const bytes = decoded(r.data, len);
        if (!bounded(r.size, from) || !bytes || bytes.length !== Math.min(len, r.size - from)) throw err('log unavailable');
        return bytes;
      },
    };
  }

  return { tools, computerHop, pairIdentity, recheck };
}

module.exports = { phoneDebug, OPS, MAX_BYTES, NAMES, bounded, decoded, fileList };
