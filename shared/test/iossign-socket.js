// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/iossign.js only hears the live peer: a STATE carried from another connection (its ws) or
// another context is dropped, while a link that sends neither (an older one) still delivers. No
// Electron, no helper, no device: a plain EventEmitter as the link.
'use strict';

const assert = require('assert');
const { EventEmitter } = require('events');
const { IosSign, T } = require('../iossign.js');

const link = new EventEmitter();
link.sent = [];
link.send = (m) => link.sent.push(m);
const socket = {};
link.current = { os: 'ios', deviceId: 'phone-1', pairId: 'pair-1', authed: true, name: 'An iPhone', ws: socket };

const sign = new IosSign({ link, bins: [], cfg: () => ({ on: false }), setCfg: () => {}, vault: null });
const state = (n) => ({ signedIn: true, email: `a${n}@b.c`, until: Date.now() + 1000, auto: true });
const heard = (n) => assert.strictEqual(sign.phone.email, `a${n}@b.c`);

// The live socket, with no context carried: delivered.
link.emit(T.STATE, state(1), undefined, socket);
heard(1);

// A link that carries neither (an older one): still delivered.
link.emit(T.STATE, state(2));
heard(2);

// The live context, with no socket carried: still delivered.
link.emit(T.STATE, state(3), link.current);
heard(3);

// Another connection's carried ws: dropped, even though the context is the live one.
link.emit(T.STATE, state(4), link.current, {});
heard(3);

// Another context: dropped too.
link.emit(T.STATE, state(5), { ...link.current });
heard(3);

// A live context that names no ws: a carried ws is not it, so it is dropped (the strict check,
// not `ws && live && ...`, which would let this one through).
link.current = { os: 'ios', deviceId: 'phone-1', pairId: 'pair-1', authed: true, name: 'An iPhone' };
link.emit(T.STATE, state(6), link.current, socket);
heard(3);

// The session is gone: a carried ws is dropped with it.
link.current = null;
link.emit(T.STATE, state(7), undefined, socket);
heard(3);

sign.close();
console.log('iossign-socket: ok');
