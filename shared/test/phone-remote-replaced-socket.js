// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The phone as this computer's remote (shared/phone-remote.js): only the live session's primary
// socket may move, click, type or drive the pad. A newer client replaces the old session, and a
// resumed session keeps its old socket as a fallback: neither may drive the phone remote. A
// message the app injects itself carries no ws and is still decided by the live context.
// Offline: a stub helper records the injections.
// Run with: node shared/test/phone-remote-replaced-socket.js
'use strict';

const assert = require('assert');
const { EventEmitter } = require('events');
const { PhoneRemote } = require('../phone-remote.js');

const server = new EventEmitter();
const sends = [];
const helper = { send: (name, args) => sends.push([name, args]), request: () => Promise.resolve({}) };
const settings = { remote: { allow: true } };
new PhoneRemote({ server, helper, getSettings: () => settings, atHome: () => true });

const ctx = (ws) => ({ os: 'android', ws });
const live = ctx({ id: 'live' });
server.current = live;
const send = (msg, from, ws = from && from.ws) => server.emit(`t:${msg.t}`, msg, from, ws);
const injections = () => sends.filter(([name]) => name === 'inject').map(([, args]) => args.ev);
const move = { t: 'remote.mm', dx: 1, dy: 2 };

// A socket that is no longer the live primary injects nothing.
send(move, ctx({ id: 'old' }));
assert.deepStrictEqual(injections(), [], 'a foreign socket moves nothing');

// The live context carrying its old socket (a resumed session's fallback) injects nothing.
send(move, live, { id: 'old' });
assert.deepStrictEqual(injections(), [], 'a carried fallback socket moves nothing');

// The live primary socket reaches the handler.
send(move, live);
assert.deepStrictEqual(injections(), [{ t: 'k.mm', dx: 1, dy: 2, smooth: false }], 'the live socket moves');

// A message with no ws still reaches it when the context is the live one.
server.emit('t:remote.mm', move, live);
assert.strictEqual(injections().length, 2, 'a missing ws still moves for the live context');

console.log('phone-remote replaced-socket ok');
process.exit(0); // the accepted moves hold "in use" timers
