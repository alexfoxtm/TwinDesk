// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// phone.media from a replaced socket (shared/nowplaying.js): only the live session's primary socket
// updates Now Playing, so a resumed or replaced session's queued message changes nothing. A message
// with no ws (the app's own) still counts while its ctx is current.
'use strict';

const assert = require('assert');
const { EventEmitter } = require('events');
const P = require('../protocol.js');
const { NowPlaying } = require('../nowplaying.js');

const T = P.T;

function rig() {
  const server = Object.assign(new EventEmitter(), {
    current: { os: P.OS.ANDROID, ws: { id: 'live' } },
    sendToClient: () => {},
  });
  const np = new NowPlaying({ server, cfg: () => ({ phoneMedia: true }) });
  let changes = 0;
  np.on('change', () => changes++);
  // Emit one phone.media and report whether _got ran (it emits 'change').
  const media = (ws, ctx = server.current) => {
    const before = changes;
    server.emit(`t:${T.PHONE_MEDIA}`, { app: 'com.example.music', title: 'Song', playing: true }, ctx, ws);
    return changes - before;
  };
  return { np, server, media };
}

// The live primary socket updates Now Playing.
{
  const r = rig();
  assert.strictEqual(r.media(r.server.current.ws), 1, 'live ws: _got');
  assert.strictEqual(r.np.now.title, 'Song');
}

// A missing ws still updates while ctx is the current session (the app injects its own messages).
{
  const r = rig();
  assert.strictEqual(r.media(undefined), 1, 'no ws: _got');
  assert.strictEqual(r.np.now.title, 'Song');
}

// A carried ws that is not server.current.ws does not.
{
  const r = rig();
  assert.strictEqual(r.media({ id: 'replaced' }), 0, 'foreign ws: no _got');
  assert.strictEqual(r.np.now, null, 'foreign ws: nothing kept');
}

// Nor does a ctx from a session that is no longer current, even without ws.
{
  const r = rig();
  assert.strictEqual(r.media(undefined, { os: P.OS.ANDROID, ws: { id: 'replaced' } }), 0, 'stale ctx: no _got');
  assert.strictEqual(r.np.now, null, 'stale ctx: nothing kept');
}

console.log('nowplaying-replaced-socket: passed');
