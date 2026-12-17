// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/term-names.js, the socket guard on term.names: a carried socket is heard only from the
// session's live reply socket (bus.replySocket(from)); a message with no socket is still heard,
// and a missing replySocket or a null one drops a carried socket.
// Run: node shared/test/term-names-socket.test.js
'use strict';

const assert = require('assert');
const { EventEmitter } = require('events');
const { termNames } = require('../term-names.js');

// One term.names arrival from M carrying `ws`, through a bus that may or may not know
// replySocket. Returns the settings after the listener ran: no sockets, no files.
function arrive({ ws, replySocket } = {}) {
  const settings = { termNames: { list: {}, at: 0 } };
  const e = new EventEmitter();
  const bus = { on: (ev, fn) => e.on(ev, fn), onPeer: (ev, fn) => e.on('peer:' + ev, fn) };
  if (replySocket) bus.replySocket = replySocket;
  const peers = [{ id: 'M', mesh: true, pool: true, send: () => true }];
  termNames({
    bus, mesh: { peers: () => peers }, selfId: 'SELF',
    settings: () => settings,
    save: () => {},
    isPhone: () => false,
    names: () => ({}),
    onChange: () => {},
  });
  e.emit('term.names', { t: 'term.names', o: 'M', s: 1, d: ['M'], h: 0, list: { M: 'Office Mac' }, at: 100 }, 'M', undefined, ws);
  return settings.termNames;
}

const live = {};
const other = {};

// The carried socket is the live reply socket: heard, and the list is kept.
assert.deepStrictEqual(arrive({ ws: live, replySocket: () => live }).list, { M: 'Office Mac' },
  'the live socket is heard');

// No carried socket (an injected message): heard even when replySocket knows nothing.
assert.deepStrictEqual(arrive({ replySocket: () => null }).list, { M: 'Office Mac' },
  'no socket is heard');

// A carried socket that is not the live one: dropped, nothing changes.
assert.deepStrictEqual(arrive({ ws: other, replySocket: () => live }), { list: {}, at: 0 },
  'a different socket is dropped');

// A null reply socket drops a carried socket: it cannot be shown to be live.
assert.deepStrictEqual(arrive({ ws: live, replySocket: () => null }), { list: {}, at: 0 },
  'a null reply socket drops a carried socket');

// A bus without replySocket drops a carried socket the same way.
assert.deepStrictEqual(arrive({ ws: live }), { list: {}, at: 0 },
  'a missing reply socket drops a carried socket');

console.log('term-names-socket: passed');
