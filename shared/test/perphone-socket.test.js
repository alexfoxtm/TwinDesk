// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/perphone.js: a phone's message is taken only from the phone held now and on its live
// socket; a ws carried from an older socket is dropped, and so is the Remote-off answer to it.
'use strict';
const assert = require('assert');
const { EventEmitter } = require('events');
const { anyPhone, phoneRemote } = require('../perphone.js');
const P = require('../protocol.js');

// A phone's scoped link: its current view (with the socket it is on) and what it was sent.
function link(os) {
  const l = new EventEmitter();
  l.current = { os, deviceId: 'd-' + Math.random(), ws: { socket: true } };
  l.sent = [];
  l.sendToClient = (m) => { l.sent.push(m); return true; };
  return l;
}

// anyPhone: the held phone's live socket forwards, a missing ws forwards, another socket doesn't.
{
  const any = anyPhone({ want: () => true });
  const heard = [];
  any.link.on('phone.msg', (m) => heard.push(m.n));
  const u = { link: link(P.OS.IOS) };
  any.unit(u);
  const live = u.link.current;
  u.link.emit('t:phone.msg', { n: 1 }); // no ctx, no ws: an older sender
  u.link.emit('t:phone.msg', { n: 2 }, live); // the live view, no ws
  u.link.emit('t:phone.msg', { n: 3 }, live, live.ws); // the live socket
  u.link.emit('t:phone.msg', { n: 4 }, live, { socket: false }); // another socket
  u.link.emit('t:phone.msg', { n: 5 }, { ...live }, live.ws); // another view
  assert.deepStrictEqual(heard, [1, 2, 3]);
  // The carried ws is dropped when no phone is live, even with a matching view.
  u.link.current = null;
  u.link.emit('t:phone.msg', { n: 6 }, live, live.ws);
  assert.deepStrictEqual(heard, [1, 2, 3]);
}

// phoneRemote off: the Remote-off reply goes only to the live socket, never to another one.
{
  class FakeRemote {
    constructor(o) { this.server = o.server; }
    refresh() {}
  }
  const a = { link: link(P.OS.ANDROID) };
  const phones = { all: [a], active: a };
  const rem = phoneRemote({ PhoneRemote: FakeRemote, opts: {}, wanted: () => false, phones: () => phones });
  rem.unit(a);
  const live = a.link.current;
  const offs = () => a.link.sent.filter((m) => m.t === P.T.REMOTE_STATE && m.off === true);
  a.link.emit(`t:${P.T.REMOTE_HELLO}`, {}); // no ws
  assert.strictEqual(offs().length, 1);
  a.link.emit(`t:${P.T.REMOTE_HELLO}`, {}, live); // the live view, no ws
  assert.strictEqual(offs().length, 2);
  a.link.emit(`t:${P.T.REMOTE_HELLO}`, {}, live, live.ws); // the live socket
  assert.strictEqual(offs().length, 3);
  a.link.emit(`t:${P.T.REMOTE_HELLO}`, {}, live, { socket: false }); // another socket
  assert.strictEqual(offs().length, 3);
  a.link.emit(`t:${P.T.REMOTE_HELLO}`, {}, { ...live }, live.ws); // another view
  assert.strictEqual(offs().length, 3);
}

console.log('perphone-socket: ok');
