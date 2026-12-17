// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Desktop space and desktop-refresh messages: mac/services.js registers both direct listeners on
// the peer server, and mac/peer.js emits (msg, ctx, ws, bytes). The authorize gate only compares
// ctx.ws with the live session, so a resumed session's fallback socket (same ctx, old ws) could
// still switch a space or refresh the desktop list. Each listener must drop a carried socket that
// is not the live session's primary one, while a message the app injects itself (no ws) is heard.
// Slices just the two listen arrows out of services.js; no Electron and no mac/services.js require.
// Run with: node mac/test/services-desktop-socket.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const services = fs.readFileSync(path.join(__dirname, '../services.js'), 'utf8');

// The next top-level property after each listen arrow ends it.
const ENDS = { SCREEN_SPACE: '\n    helper,', SCREEN_DESKTOPS: '\n    authorize:' };

function listenSource(event) {
  const marker = `listen: (fn) => server.on(\`t:\${P.T.${event}}\``;
  const start = services.indexOf(marker);
  assert.ok(start >= 0, `the ${event} listen`);
  const end = services.indexOf(ENDS[event], start);
  assert.ok(end > start, `the ${event} listen end`);
  return services.slice(start + 'listen: '.length, end).trim().replace(/,$/, '');
}

function load(event) {
  const handlers = new Map();
  const server = {
    current: null,
    on(ev, fn) { handlers.set(ev, fn); return server; },
  };
  const P = { T: { SCREEN_SPACE: 'screen.space', SCREEN_DESKTOPS: 'screen.desktops' } };
  const listen = vm.runInNewContext(listenSource(event), { server, P });
  const got = [];
  listen((request, wrapped) => got.push([request, wrapped]));
  return {
    server,
    got,
    fire: (request, ctx, ws) => handlers.get(`t:${P.T[event]}`)(request, ctx, ws),
  };
}

const WS = { id: 'primary' };
const OLD = { id: 'fallback' };

for (const event of ['SCREEN_SPACE', 'SCREEN_DESKTOPS']) {
  // The live session's primary socket is heard, and the request is wrapped for the handler.
  {
    const f = load(event);
    f.server.current = { deviceId: 'phone', ws: WS };
    const request = { t: event };
    const ctx = { embeddedScreenInput: false };
    f.fire(request, ctx, WS);
    assert.strictEqual(f.got.length, 1, `${event}: the live primary socket is heard`);
    assert.strictEqual(f.got[0][0], request, `${event}: the request is passed through`);
    assert.strictEqual(f.got[0][1].request, request, `${event}: the wrapper carries the request`);
    assert.strictEqual(f.got[0][1].ctx, ctx, `${event}: the wrapper carries the ctx`);
  }

  // A resumed session's fallback socket (the same ctx, the old ws) is not the live primary.
  {
    const f = load(event);
    f.server.current = { deviceId: 'phone', ws: WS };
    f.fire({}, {}, OLD);
    assert.deepStrictEqual(f.got, [], `${event}: a carried fallback socket is not heard`);
  }

  // No ws: the app's own message, still decided by the live context.
  {
    const f = load(event);
    f.server.current = { deviceId: 'phone', ws: WS };
    const request = { t: event };
    f.fire(request, {}, undefined);
    assert.strictEqual(f.got.length, 1, `${event}: a message with no socket is heard`);
    assert.strictEqual(f.got[0][0], request, `${event}: the request is passed through`);
  }

  // No live session: a carried socket is still dropped, not let through by the missing current.
  {
    const f = load(event);
    f.server.current = null;
    f.fire({}, {}, WS);
    assert.deepStrictEqual(f.got, [], `${event}: with no live session a carried socket is not heard`);
  }
}

console.log('mac services desktop socket ok');
