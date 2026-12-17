// TwinDesk — Copyright (C) 2026 inukaasith, Erdoğan Yeşil. GPL-3.0, see LICENSE.
// A bus message that carries the socket it arrived on runs only while that is still the sender's
// live reply socket (hub.bus.replySocket): a reconnect can leave the old socket open, and the bus
// still delivers its messages. A message with no carried socket (inject, an in-process caller) runs
// as before; a carried one is dropped when there is no live socket. Plain Node, no Electron.
'use strict';

function staleSocket(bus, from, ws) {
  if (!ws) return false;
  const live = bus && typeof bus.replySocket === 'function' ? bus.replySocket(from) : null;
  return ws !== live;
}

module.exports = { staleSocket };
