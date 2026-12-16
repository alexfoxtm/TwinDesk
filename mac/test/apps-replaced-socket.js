// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The four Direct Apps requests (list, launch, focus, close) do nothing when the socket that
// carried them is not the live session's: a socket it replaced, or a session another device
// took over, still delivers messages for a moment (mac/apps.js _live). The live socket's own
// requests still apply.
// Run: node mac/test/apps-replaced-socket.js
'use strict';

const assert = require('assert');
const { EventEmitter } = require('events');
const P = require('../../shared/protocol.js');
const { Apps } = require('../apps.js');

const tick = () => new Promise((r) => setImmediate(r));

function harness() {
  const sent = [];
  const calls = [];
  const ws = { readyState: 1, OPEN: 1 };
  const alt = { readyState: 1, OPEN: 1 };
  const old = { readyState: 1, OPEN: 1 }; // still open, but no longer the session's
  const ctx = { authed: true, released: false, deviceId: 'pc-1', ws, alt: null };
  const server = Object.assign(new EventEmitter(), {
    current: ctx,
    sendToClient(m) { sent.push(m); return true; },
  });
  const helper = {
    request(name, args) {
      calls.push([name, args]);
      if (name === 'appsList') return Promise.resolve({ apps: [{ id: 'com.example.Editor', name: 'Editor' }] });
      if (name === 'appLaunch') return Promise.reject(new Error('not opened')); // no polling or move timers
      return Promise.resolve({});
    },
  };
  const displays = { target: () => null, hold: async () => {} };
  const stream = new EventEmitter();
  const apps = new Apps({
    server, helper, displays, stream,
    getSettings: () => ({ apps: { offer: true, onVirtual: false }, sharing: { on: true }, virtual: {} }),
  });
  const deliver = (t, m = {}, c = ctx, s = ctx.ws) => server.emit(`t:${t}`, { t, ...m }, c, s);
  const asked = (name) => calls.some(([n]) => n === name);
  return { ws, alt, old, ctx, server, apps, calls, sent, deliver, asked };
}

// Each request: the helper call it makes, and a message that reaches it.
const REQUESTS = [
  { t: P.T.APPS_LIST, helper: 'appsList', msg: {}, reply: P.T.APPS_RESULT },
  { t: P.T.APP_LAUNCH, helper: 'appLaunch', msg: { id: 'com.example.Editor' }, reply: P.T.APP_LAUNCHED },
  { t: P.T.APP_FOCUS, helper: 'appFocus', msg: { wid: 7 } },
  { t: P.T.APP_CLOSE, helper: 'appClose', msg: { wid: 7 } },
];

(async () => {
  for (const r of REQUESTS) {
    // A replaced socket: same session object, a socket it no longer holds.
    {
      const f = harness();
      f.deliver(r.t, r.msg, f.ctx, f.old);
      await tick();
      assert(!f.asked(r.helper), `${r.t}: a replaced socket does not ${r.helper}`);
      if (r.reply) assert(!f.sent.some((m) => m.t === r.reply), `${r.t}: a replaced socket gets no reply`);
      // The live socket still applies.
      f.deliver(r.t, r.msg);
      await tick();
      assert(f.asked(r.helper), `${r.t}: the live socket still ${r.helper}`);
      if (r.reply) assert(f.sent.some((m) => m.t === r.reply), `${r.t}: the live socket is answered`);
    }
    // A session another device took over: the old ctx and its socket are both stale.
    {
      const f = harness();
      const nextWs = { readyState: 1, OPEN: 1 };
      const next = { authed: true, released: false, deviceId: 'pc-1', ws: nextWs, alt: null };
      f.server.current = next;
      f.deliver(r.t, r.msg, f.ctx, f.ctx.ws);
      await tick();
      assert(!f.asked(r.helper), `${r.t}: a replaced session does not ${r.helper}`);
      if (r.reply) assert(!f.sent.some((m) => m.t === r.reply), `${r.t}: a replaced session gets no reply`);
      f.deliver(r.t, r.msg, next, nextWs);
      await tick();
      assert(f.asked(r.helper), `${r.t}: the new session still ${r.helper}`);
    }
  }
  // The live session's fallback socket is the same session.
  {
    const f = harness();
    f.ctx.alt = f.alt;
    f.deliver(P.T.APPS_LIST, {}, f.ctx, f.alt);
    await tick();
    assert(f.asked('appsList'), 'the live session\'s fallback socket still lists');
  }
  console.log('mac apps-replaced-socket: ok');
})().catch((e) => { console.error(e); process.exit(1); });
