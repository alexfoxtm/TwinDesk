// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
'use strict';

const tls = require('node:tls');

const ecdhCurve = 'X25519MLKEM768:X25519:prime256v1';

function withServerCurves(options) {
  // Probe just the groups so certificate and key errors still come from the server.
  try {
    tls.createSecureContext({ ecdhCurve });
  } catch (error) {
    if (error.code !== 'ERR_CRYPTO_OPERATION_FAILED' || error.message !== 'Failed to set ECDH curve') throw error;
    return options;
  }
  return { ...options, ecdhCurve };
}

module.exports = { withServerCurves };
