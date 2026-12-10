// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The key-exchange groups a TLS endpoint offers. X25519MLKEM768 is the post-quantum hybrid
// (ML-KEM-768 with X25519) that Node's OpenSSL and Android's Conscrypt both speak, so a
// connection resists a quantum computer that later decrypts it, while it stays an ordinary TLS
// handshake. The classical curves follow it: a peer that cannot do the hybrid picks one of them
// and connects exactly as before.
'use strict';

const tls = require('tls');

const HYBRID = 'X25519MLKEM768';
// What every peer we could reach before still negotiates: the curves OpenSSL's 'auto' list has.
const CLASSICAL = ['X25519', 'P-256', 'P-384'];
const PREFERRED = [HYBRID, ...CLASSICAL];

let chosen; // the list this Node's OpenSSL accepted, worked out once

function supported(groups) {
  try {
    tls.createSecureContext({ ecdhCurve: groups.join(':') });
    return true;
  } catch {
    return false; // an older OpenSSL that does not know the hybrid's name
  }
}

// The ecdhCurve string: hybrid first, then the classical curves. An OpenSSL without the hybrid
// gets the classical list only, so an old runtime is never worse than it was.
function curve() {
  if (chosen === undefined) chosen = supported(PREFERRED) ? PREFERRED.join(':') : CLASSICAL.join(':');
  return chosen;
}

// TLS options for tls.connect, https.createServer and the ws client: the caller's options, with
// the groups above, unless the caller set its own.
function withPq(options = {}) {
  return options.ecdhCurve === undefined ? { ...options, ecdhCurve: curve() } : options;
}

module.exports = { HYBRID, CLASSICAL, curve, withPq };
