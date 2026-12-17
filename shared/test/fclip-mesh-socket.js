// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/fclip-mesh.js: a paste or key carried on a socket that is not the device's outbound one is
// dropped, while a live outbound socket (or no socket at all) keeps the old behavior.
'use strict';

const assert = require('assert');
const P = require('../protocol.js');
const { meshFileClip } = require('../fclip-mesh.js');

const T = P.T;

// The platform FileClip's shape: its handlers on link, what it sends through link.send.
class FileClip {
  constructor(o) {
    Object.assign(this, o);
    this.offer = null;
    this.incoming = null;
    this.pasting = null;
    this.copySequence = 0;
    this.done = [];
    this.link.on(T.FCLIP_OFFER, (m, from) => { this.incoming = { id: m.id, from, files: 1 }; });
    this.link.on(T.FCLIP_GONE, () => {});
    this.link.on(T.FCLIP_PASTE, () => { throw new Error('the base answers no paste in Multi-device'); });
    this.link.on(T.FCLIP_KEY, (m) => this.done.push(m.action));
    this.link.on('closed', () => { throw new Error('the base hears no closed in Multi-device'); });
  }
}

// A hub whose sessions have an outbound socket per device, and whose bus hands the carried ws to
// each listener as the fourth argument (ws omitted = the old three-argument delivery).
function fakeHub(ids, sockets) {
  const handlers = new Map();
  const peer = new Map();
  const sent = [];
  const sessions = new Map(ids.map((id) => [id, { outbound: () => sockets[id] }]));
  const bus = {
    on: (t, fn) => handlers.set(t, [...(handlers.get(t) || []), fn]),
    onPeer: (e, fn) => peer.set(e, [...(peer.get(e) || []), fn]),
    send: (id, m) => { sent.push([id, m.t, m.id || m.action]); return true; },
    connectedIds: () => ids,
  };
  return {
    bus, sent, sessions, selectedId: ids[0],
    hear: (t, m, from, ws) => { for (const fn of handlers.get(t) || []) fn(m, from, {}, ws); },
    leave: (id) => { ids.splice(ids.indexOf(id), 1); for (const fn of peer.get('closed') || []) fn(id); },
  };
}

const live = { readyState: 1 };
const other = { readyState: 1 };
const hub = fakeHub(['A', 'B'], { A: live, B: live });
const pasted = [];
const Mesh = meshFileClip(FileClip);
const clip = new Mesh({
  hub,
  files: { byId: new Map() },
  onChange() {},
  makeSender: (id) => ({ sendBatch: (paths, kind, batch) => { pasted.push([id, batch]); return true; } }),
});
clip.offer = { id: 'mine', paths: [__filename] };
clip.incoming = { id: 'theirs', from: 'B' };

// A paste carried on B's live outbound socket goes through.
hub.hear(T.FCLIP_PASTE, { id: 'mine' }, 'B', live);
assert.deepStrictEqual(pasted.splice(0), [['B', 'mine']], 'a live outbound socket pastes');

// Without a carried ws the old behavior stays.
hub.hear(T.FCLIP_PASTE, { id: 'mine' }, 'B');
assert.deepStrictEqual(pasted.splice(0), [['B', 'mine']], 'a missing ws still pastes');

// A different carried ws does not.
hub.hear(T.FCLIP_PASTE, { id: 'mine' }, 'B', other);
assert.deepStrictEqual(pasted.splice(0), [], 'a replaced socket does not paste');

// A carried socket is not live when the session has no outbound socket.
const saved = hub.sessions.get('B').outbound;
hub.sessions.get('B').outbound = () => null;
hub.hear(T.FCLIP_PASTE, { id: 'mine' }, 'B', other);
assert.deepStrictEqual(pasted.splice(0), [], 'a carried socket with no outbound does not paste');
hub.sessions.get('B').outbound = saved;

// The driving partner's key: live outbound, missing ws, then a different ws.
clip.kvm = { mode: 'driven', partner: 'B' };
hub.hear(T.FCLIP_KEY, { action: 'paste' }, 'B', live);
assert.deepStrictEqual(clip.done.splice(0), ['paste'], 'a live outbound socket delivers a key');
hub.hear(T.FCLIP_KEY, { action: 'paste' }, 'B');
assert.deepStrictEqual(clip.done.splice(0), ['paste'], 'a missing ws still delivers a key');
hub.hear(T.FCLIP_KEY, { action: 'paste' }, 'B', other);
assert.deepStrictEqual(clip.done.splice(0), [], 'a replaced socket does not deliver a key');

console.log('fclip-mesh-socket: ok');
