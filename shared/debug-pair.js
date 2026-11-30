// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
'use strict';

const { sha256Hex, OS } = require('./protocol.js');

const digest = (fields) => sha256Hex(JSON.stringify(fields));
const roles = new Set(Object.values(OS));
const diagnosticRole = (os) => roles.has(os) ? os : null;

// Earlier records have only the mutable session OS or an inferred pairedOs.
const hostPair = (p) => p?.tokenHash && diagnosticRole(p.diagnosticOs)
  ? digest(['debug host pair', p.id, p.diagnosticOs, p.tokenHash]) : null;
const guestPair = (p) => p?.fp && p?.token && diagnosticRole(p.diagnosticOs)
  ? digest(['debug guest pair', p.macId, p.diagnosticOs, p.fp, p.token]) : null;

module.exports = { diagnosticRole, digest, hostPair, guestPair };
