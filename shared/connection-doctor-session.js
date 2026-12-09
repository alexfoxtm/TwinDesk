// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
'use strict';

const { randomBytes } = require('node:crypto');
const { performance } = require('node:perf_hooks');
const { T } = require('./protocol.js');
const { GROUP_NETS } = require('./netlink.js');
const { RelayHost } = require('./relay.js');
const { isTailnet } = require('./tailnet.js');
const { outboundOf } = require('./hub-route.js');

const CHECK_MS = 5000;
const SAMPLE_MS = 8000;
const SAMPLE_BYTES = 8 * 1024 * 1024;
const CHUNK_BYTES = 256 * 1024;
const MIN_CHUNK_BYTES = 64;
const refused = (route) => route === 'ble' || route === 'relay';

function session(id, ws, peer) {
  if (!id || ws?.readyState !== 1 || ws.released || ws.detached) return null;
  const address = (ws.address || peer?.address || '').replace(/^::ffff:/i, '').toLowerCase();
  const transport = ws.transport || peer?.transport;
  const route = transport === 'ble' ? 'ble'
    : transport === 'relay' || RelayHost.addrs.has(address) ? 'relay'
      : transport === 'embedded-tailnet' ? 'embedded'
        : (address === '127.0.0.1' || address === '::1') && ws.ctx?.ice ? 'usb'
          : isTailnet(address) ? 'tailscale'
            : GROUP_NETS.some(prefix => address.startsWith(prefix)) ? 'wifi-direct' : 'lan';
  return { id, ws, route };
}

function directSession(link) {
  const peer = link?.current;
  return peer ? session(peer.deviceId, link.outbound(peer), peer) : null;
}

function meshSession(hub) {
  const selected = hub?.selected;
  return selected ? session(selected.id, outboundOf(selected)) : null;
}

function sameSession(a, b) {
  return !!a && !!b && a.id === b.id && a.ws === b.ws && a.route === b.route;
}

// A successful Check belongs to the live selected socket. Pin that socket for the whole exchange.
function registerSessionCheck(ipcMain, getWindow, getSession, controlURL) {
  let pending = null;
  let checked = null;
  const trusted = (event) => {
    const win = getWindow();
    const frame = event.senderFrame;
    return win && !win.isDestroyed() && event.sender === win.webContents && frame &&
      frame === event.sender.mainFrame && frame.url.split(/[?#]/, 1)[0] === controlURL;
  };

  ipcMain.on('cancelSessionCheck', (event, token) => {
    if (trusted(event) && pending && token === pending.token) pending.cancel();
  });

  ipcMain.handle('sessionCheck', (event, request) => {
    if (!trusted(event) || pending || !request) return { error: true };
    const { id, kind, token, timeoutMs, maxBytes } = request;
    const sample = kind === 'sample';
    if ((kind !== 'rtt' && !sample) || !Number.isSafeInteger(token) ||
        !Number.isFinite(timeoutMs) || timeoutMs <= 0 ||
        (sample && (!Number.isSafeInteger(maxBytes) || maxBytes <= 0))) return { error: true };

    const selected = getSession();
    if (!selected || selected.id !== id ||
        (sample && (!sameSession(checked, selected) || refused(selected.route)))) return { error: true };
    if (!sample) checked = null;
    const limit = Math.min(timeoutMs, sample ? SAMPLE_MS : CHECK_MS);
    // Count both the sent and echoed data. Leave room per frame for the JSON envelope.
    const budget = sample ? Math.floor(Math.min(maxBytes, SAMPLE_BYTES) / 2) : 0;
    const envelope = 32;
    const nonce = randomBytes(16).toString('hex');
    if (sample && budget < envelope + MIN_CHUNK_BYTES) return { error: true };

    return new Promise((resolve) => {
      const { ws, route } = selected;
      const start = performance.now();
      const elapsed = () => performance.now() - start;
      let used = 0, bytes = 0, index = 0, expected = '';
      const problem = { error: true };
      const timeout = { timeout: true };
      const cancel = () => finish(problem);
      const timer = setTimeout(() => finish(timeout), limit);
      pending = { token, cancel };
      ws.on('message', onMessage);
      ws.once('close', cancel);

      function finish(result) {
        if (pending?.cancel !== cancel) return;
        pending = null;
        clearTimeout(timer);
        ws.removeListener('message', onMessage);
        ws.removeListener('close', cancel);
        resolve(result);
      }

      function valid(ms = elapsed()) {
        if (ms >= limit) { finish(timeout); return false; }
        if (!sameSession(selected, getSession())) { cancel(); return false; }
        return true;
      }

      function send() {
        if (!valid()) return;
        const prefix = nonce + ':' + index++;
        const size = Math.min(CHUNK_BYTES, budget - used - envelope);
        const padding = sample ? size - prefix.length : 0;
        expected = prefix + (padding ? randomBytes(Math.ceil(padding * 3 / 4)).toString('base64').slice(0, padding) : '');
        if (!valid()) return;
        try {
          ws.send(JSON.stringify({ t: T.PING, ts: expected }), { compress: false }, (err) => {
            if (err) cancel();
          });
        } catch {
          cancel();
        }
      }

      function onMessage(data, binary) {
        if (binary || !data.includes(nonce)) return;
        let msg;
        try { msg = JSON.parse(data.toString()); } catch { return; }
        if (msg?.t !== T.PONG || msg.ts !== expected) return;
        const ms = elapsed();
        if (!valid(ms)) return;
        if (!sample) {
          checked = selected;
          finish({ id, rttMs: ms, route });
          return;
        }
        bytes += expected.length;
        used += expected.length + envelope;
        if (budget - used >= envelope + MIN_CHUNK_BYTES) send();
        else finish({ id, bytes: 2 * bytes, ms });
      }

      send();
    });
  });
}

module.exports = { directSession, meshSession, registerSessionCheck };
