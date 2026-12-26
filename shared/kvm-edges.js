// TwinDesk — Copyright (C) 2026 inukaasith, Erdoğan Yeşil. GPL-3.0, see LICENSE.
// The screen edge leading to a paired device in Multi-device mode.
// docs/mesh.md, "Cursor and keyboard".
'use strict';

const P = require('./protocol.js');

const SIDES = P.SIDES; // left, right, top, bottom

// The side that leads to this device, or null.
function edgeForPeer(edges, id) {
  if (!id || !edges) return null;
  for (const side of SIDES) if (edges[side] === id) return side;
  return null;
}

module.exports = { SIDES, edgeForPeer };
