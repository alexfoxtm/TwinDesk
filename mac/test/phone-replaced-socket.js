// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// mac/phone.js delivers a phone's messages (phone.info, adb.state, screen.policy, phone.apps.ready)
// only from the live ingress. Direct follows mac/input.js: the live session's primary socket, and
// with no session an unreleased context (a replaced or released one changes nothing, and a resumed
// session's fallback socket is not the primary). Mesh follows phone.info's own rule: the current
// phone by device id, not object identity, on the same connection when both sides name one, or on
// the authenticated ingress that session still holds when the phone dialled us.
// Offline: a stub server and stand-in contexts; no socket, phone, Electron or UI.
// Run with: node mac/test/phone-replaced-socket.js
'use strict';

const assert = require('assert');
const Module = require('module');
const { EventEmitter } = require('events');

// phone.js loads without Electron today; the stub keeps that true if a shared module starts to.
const realLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === 'electron') return {};
  return realLoad.call(this, request, parent, isMain);
};
const { Phone } = require('../phone.js');
Module._load = realLoad;
const P = require('../../shared/protocol.js');
const { Route } = require('../../shared/hub-route.js');

const T = P.T;

function fixture({ route = false } = {}) {
  const server = new EventEmitter();
  server.current = null;
  if (route) server.route = route === true ? { onState() {} } : route;
  const phone = new Phone({ server, raw: {}, discovery: {}, pairing: {} });
  const seen = [];
  phone.on('info', (info) => seen.push(info.model));
  const ctx = (deviceId, ws = {}, extra = {}) => ({ deviceId, os: P.OS.ANDROID, authed: true, ws, released: false, ...extra });
  const info = (model, from, ws) => server.emit(`t:${T.PHONE_INFO}`, { t: T.PHONE_INFO, model }, from, ws);
  return { server, seen, ctx, info };
}

// Direct (no server.route): only the live session's primary socket delivers. A message with no ws
// still applies for the live context, but a fallback socket, a replaced session and a released
// context do not, and with no session only an unreleased context does.
{
  const f = fixture();
  const live = f.ctx('phone');
  f.server.current = live;

  f.info('live', live, live.ws);
  assert.deepStrictEqual(f.seen, ['live'], 'the live session’s own socket delivers');

  f.info('no-ws', live);
  assert.deepStrictEqual(f.seen, ['live', 'no-ws'], 'a message with no ws still applies for the live context');

  f.info('fallback', live, {});
  assert.deepStrictEqual(f.seen, ['live', 'no-ws'], 'a resumed session’s fallback socket delivers nothing');

  const newer = f.ctx('tablet');
  f.server.current = newer;
  f.info('replaced', live, live.ws);
  assert.deepStrictEqual(f.seen, ['live', 'no-ws'], 'a session replaced later delivers nothing');
  f.info('newer', newer, newer.ws);
  assert.deepStrictEqual(f.seen, ['live', 'no-ws', 'newer'], 'the new live session delivers');

  f.server.current = null;
  f.info('unreleased', f.ctx('phone'));
  assert.deepStrictEqual(f.seen, ['live', 'no-ws', 'newer', 'unreleased'], 'with no session an unreleased context delivers');
  f.info('released', f.ctx('phone', {}, { released: true }));
  assert.deepStrictEqual(f.seen, ['live', 'no-ws', 'newer', 'unreleased'], 'a released context delivers nothing');
}

// Mesh (server.route set): the current phone by device id, even as a fresh view object, and the
// same connection when both sides name one. Another device id, or another conn, delivers nothing.
// A different conn that the session still holds as its ingress (the phone dialled us, so it is not
// the outbound link) is the live ingress, not a replaced socket.
{
  const f = fixture({ route: true });
  const conn = {};
  f.server.current = f.ctx('phone-a', {}, { conn });

  f.info('same', f.ctx('phone-a', {}, { conn }));
  assert.deepStrictEqual(f.seen, ['same'], 'the current phone by device id delivers a fresh view');

  f.info('other-device', f.ctx('phone-b', {}, { conn }));
  assert.deepStrictEqual(f.seen, ['same'], 'another device id delivers nothing');

  f.info('other-conn', f.ctx('phone-a', {}, { conn: {} }));
  assert.deepStrictEqual(f.seen, ['same'], 'another conn delivers nothing when both sides have one');

  f.info('no-conn', f.ctx('phone-a'));
  assert.deepStrictEqual(f.seen, ['same', 'no-conn'], 'a view with no conn still matches the phone');

  f.info('mac', f.ctx('phone-a', {}, { os: P.OS.MAC, conn }));
  assert.deepStrictEqual(f.seen, ['same', 'no-conn'], 'a non-phone context delivers nothing in Mesh either');
}

// Mesh with a live session, delivered the way Mesh really delivers (Route.deliver): the message
// carries the socket it arrived on, which is not the Mac's outbound link, and a socket the session
// has replaced, released, closed or detached is delivered with conn and ingress null and changes
// nothing.
{
  const ingress = { readyState: 1 };
  const outbound = { readyState: 1 };
  const session = {
    id: 'phone-a', peerOs: P.OS.ANDROID, role: 'guest', transport: 'ip', pairId: '', lastRx: 0,
    connected: true, hostUp: true, linkUp: false, status: {},
    ctx: { ws: ingress, authed: true, released: false },
    displayName: () => 'Phone A',
  };
  const route = new Route({ sessions: { get: (id) => (id === session.id ? session : null) } }, () => session.id);
  route.refresh();
  // Route.deliver is synchronous: take the view it emits for this carrying socket.
  const delivered = (sock) => {
    let view = null;
    route.once(`t:${T.PHONE_INFO}`, (_m, v) => { view = v; });
    route.deliver({ t: T.PHONE_INFO, model: 'via-route' }, sock);
    return view;
  };
  const f = fixture({ route });
  f.server.current = f.ctx('phone-a', {}, { conn: outbound });

  const live = delivered(ingress);
  assert.equal(live.conn, ingress, 'the view carries the authenticated ingress, not the outbound link');
  f.info('route-ingress', live);
  assert.deepStrictEqual(f.seen, ['route-ingress'], 'an authenticated ingress of the current phone delivers beside the outbound link');

  for (const [label, sock] of [
    ['replaced', { readyState: 1 }],
    ['released', { readyState: 1, released: true }],
    ['closed', { readyState: 3 }],
    ['detached', { readyState: 1, detached: true }],
  ]) {
    const stale = delivered(sock);
    assert.equal(stale.conn, null, `${label}: the delivery names no ingress`);
    assert.equal(stale.ingress, null, `${label}: the delivery names no ingress`);
    f.info(`route-${label}`, stale);
    assert.deepStrictEqual(f.seen, ['route-ingress'], `a ${label} carrying socket delivers nothing`);
  }
}

// isPhone is still required in Direct.
{
  const f = fixture();
  const live = f.ctx('phone');
  f.server.current = live;
  f.info('mac', { ...live, os: P.OS.MAC });
  assert.deepStrictEqual(f.seen, [], 'a non-phone context delivers nothing');
}

console.log('mac phone replaced-socket ok');
