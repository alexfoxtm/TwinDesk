// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/phonehub.js: turning Calls off during a call ends it here. The phone stops sending
// call states once it hears calls: false, so a call kept in this hub would stay in its window
// for ever, with buttons that send nothing. The call stays on the phone; this side shows it ended.
// Run: node shared/test/phonehub-calls-off.js
'use strict';

const assert = require('assert');
const { EventEmitter } = require('events');
const { PhoneHub } = require('../phonehub.js');
const P = require('../protocol.js');

const server = new EventEmitter();
const ctx = { deviceId: 'phone', os: P.OS.ANDROID, ws: { readyState: 1 } };
server.current = ctx;
server.out = [];
server.sendToClient = (m) => server.out.push(m);
const settings = { hub: { calls: true } };
const hub = new PhoneHub({ server, getSettings: () => settings, save: () => {} });

const calls = [];
hub.on('call', (call, was) => calls.push([call, was]));

server.emit(`t:${P.T.CALL_STATE}`, { state: 'ringing', number: '+15550100', name: 'Alex' }, ctx, ctx.ws);
assert.strictEqual(hub.call.state, 'ringing');
const shown = hub.call;

hub.act({ do: 'set', what: 'calls', on: false });
assert.strictEqual(hub.call, null, 'the call is gone from here');
assert.strictEqual(hub.ended.number, '+15550100', 'shown as the call that ended, not an older one');
assert.strictEqual(calls[calls.length - 1][0], null, 'the window is told to close');
assert.strictEqual(calls[calls.length - 1][1], shown, 'for the call it showed');
assert.ok(server.out.some((m) => m.t === P.T.HUB_POLICY && m.calls === false), 'the phone is told Calls is off');

// A late state of that call does not bring it back while Calls is off.
server.emit(`t:${P.T.CALL_STATE}`, { state: 'offhook' }, ctx, ctx.ws);
assert.strictEqual(hub.call, null, 'nothing shown while Calls is off');

// Calls on again, a new call shows.
hub.act({ do: 'set', what: 'calls', on: true });
server.emit(`t:${P.T.CALL_STATE}`, { state: 'ringing' }, ctx, ctx.ws);
assert.strictEqual(hub.call.state, 'ringing');

console.log('phonehub-calls-off: passed');
