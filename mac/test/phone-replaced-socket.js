// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// mac/phone.js delivers a phone's messages (phone.info, adb.state, screen.policy, phone.apps.ready)
// only from the live ingress. Direct follows mac/input.js: the live session's primary socket, and
// with no session an unreleased context (a replaced or released one changes nothing, and a resumed
// session's fallback socket is not the primary). Mesh follows phone.info's own rule: the current
// phone by device id, not object identity, on the same connection when both sides name one.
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

const T = P.T;

function fixture({ route = false } = {}) {
  const server = new EventEmitter();
  server.current = null;
  if (route) server.route = { onState() {} };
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

// Mesh with a live session: the ingress the phone's message arrived on is not the outbound link,
// and a socket the session no longer holds (replaced) delivers nothing.
{
  const ingress = { readyState: 1 };
  const replaced = { readyState: 1 };
  const outbound = { readyState: 1 };
  const f = fixture({ route: true });
  f.server.route.session = { connected: true, hostUp: true, ctx: { ws: ingress, authed: true, released: false } };
  f.server.current = f.ctx('phone-a', {}, { conn: outbound });

  f.info('ingress', f.ctx('phone-a', {}, { conn: ingress }));
  assert.deepStrictEqual(f.seen, ['ingress'], 'an authenticated ingress of the current phone delivers beside the outbound link');

  f.info('replaced', f.ctx('phone-a', {}, { conn: replaced }));
  assert.deepStrictEqual(f.seen, ['ingress'], 'a replaced socket of the same phone delivers nothing');

  f.server.route.session.ctx.released = true;
  f.info('released', f.ctx('phone-a', {}, { conn: ingress }));
  assert.deepStrictEqual(f.seen, ['ingress'], 'a released ingress delivers nothing');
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
