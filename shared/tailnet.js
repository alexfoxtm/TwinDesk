// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Tailscale (#161): reaching a paired computer away from its network, e.g. a phone on mobile data.
// Each computer tells the device that dials it its own Tailscale addresses (welcome.tail); the device
// keeps them with the computer and, when local discovery doesn't see that computer, every other
// attempt dials one of them instead of the last address. Only when this device is on Tailscale
// itself (it has an address in 100.64.0.0/10 or fd7a:115c:a1e0::/48), and only with
// settings.net.tailscale on (on by default: without Tailscale nothing here ever runs a dial).
// Nothing else changes: same port, same pinned certificate and token as on the local network.
'use strict';
const net = require('net');
const os = require('os');

const MAX = 2; // addresses kept per computer
let enabled = () => true; // General › Tailscale (main.js: use)
function use(fn) { if (typeof fn === 'function') enabled = fn; }

function isTailnet(a) {
  if (typeof a !== 'string') return false;
  const m = /^100\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(a);
  if (m) return net.isIPv4(a) && +m[1] >= 64 && +m[1] <= 127 && +m[2] <= 255 && +m[3] <= 255;
  return /^fd7a:115c:a1e0:/i.test(a) && !a.includes('%') && net.isIPv6(a);
}

// This device's Tailscale addresses (IPv4 first); read again after a few seconds at most.
// An IPv4 address in 100.64.0.0/10 counts as a host route (/32), or when the platform
// reports no prefix. Carrier NAT borrows that range with a shorter prefix. Counting that
// as membership makes every other reconnect dial an address this network cannot route,
// and the handshake sits there until it times out. An IPv6 address in fd7a:115c:a1e0::/48
// counts at /48 (macOS reports that prefix on utun), at /128, or with no prefix.
let cached = null, cachedAt = 0;
function mine() {
  if (cached && Date.now() - cachedAt < 5000) return cached;
  cachedAt = Date.now();
  return (cached = read());
}
function prefixBits(n) {
  const cidr = typeof n.cidr === 'string' ? n.cidr : '';
  const slash = cidr.lastIndexOf('/');
  if (slash !== -1) {
    const bits = Number(cidr.slice(slash + 1));
    if (Number.isInteger(bits) && bits >= 0 && bits <= 128) return bits;
  }
  const mask = typeof n.netmask === 'string' ? n.netmask : '';
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(mask)) {
    return mask.split('.').reduce((sum, oct) => {
      const n = Number(oct);
      return sum + (n <= 255 ? (n.toString(2).match(/1/g) || []).length : 0);
    }, 0);
  }
  return null;
}
function hostRoute(n) {
  const bits = prefixBits(n);
  if (bits === null) return true; // no prefix to judge: keep the address
  return String(n.address).includes(':') ? bits === 48 || bits === 128 : bits === 32;
}
function read() {
  const out = [];
  try {
    for (const list of Object.values(os.networkInterfaces())) {
      for (const n of list || []) {
        if (!n || n.internal || !isTailnet(n.address) || out.includes(n.address) || !hostRoute(n)) continue;
        out.push(n.address);
      }
    }
  } catch {}
  return out.sort((a, b) => Number(a.includes(':')) - Number(b.includes(':'))).slice(0, MAX);
}

// welcome.tail from the other side: Tailscale addresses only, at most MAX.
function clean(list) {
  return Array.isArray(list) ? [...new Set(list.filter(isTailnet))].slice(0, MAX) : [];
}

const same = (a, b) => (a || []).join(',') === (b || []).join(',');

// The address to store after a dial. pick uses a Tailscale address for that attempt only; writing it
// over the computer's address leaves mobile data with nothing else to try (and a carrier's own
// 100.64.0.0/10 address, which is not in tail, still updates).
function remembered(dialed, saved, tail) {
  if (typeof dialed !== 'string' || typeof saved !== 'string' || dialed === saved) return dialed;
  const want = dialed.toLowerCase();
  return clean(tail).some((a) => a.toLowerCase() === want) ? saved : dialed;
}

// The address for this attempt. seen: discovery found it (always wins). tail: its stored Tailscale
// addresses. attempt: the reconnect count (odd ones go through Tailscale). on: the setting.
function pick({ address, seen, tail, attempt, on = enabled(), here = mine }) {
  if (seen || !on || attempt % 2 === 0) return address;
  const peers = clean(tail);
  if (!peers.length) return address;
  const local = here();
  if (!local.length) return address;
  // A v6-only tunnel and a dual-stack peer: don't spend the handshake timeout
  // on v4. Retain the sole advertised address and prefer v4 on dual stack.
  const wantV6 = local.every(a => a.includes(':'));
  return peers.find(a => a.includes(':') === wantV6) || peers[0];
}

module.exports = { isTailnet, mine, clean, same, pick, remembered, use, MAX };
