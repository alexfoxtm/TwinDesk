// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
'use strict';

const { sha256Hex, OS } = require('./protocol.js');

const digest = (fields) => sha256Hex(JSON.stringify(fields));
const hostPair = (p) => p?.tokenHash && digest(['debug host pair', p.id, p.pairedOs || p.os || OS.WIN, p.tokenHash]);
const guestPair = (p) => p?.fp && p?.token && digest(['debug guest pair', p.macId, p.pairedOs || p.os || OS.MAC, p.fp, p.token]);

module.exports = { digest, hostPair, guestPair };
