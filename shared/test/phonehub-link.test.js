// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/phonehub-link.js: PhoneHub's link takes one phone at a time (the active one), keeps it while it has
// a call, tells the phone it leaves that the hub is off, and a phone that isn't its own leaving changes nothing.
// Run: node shared/test/phonehub-link.test.js
'use strict';

const assert = require('assert');
const { EventEmitter } = require('events');
const P = require('../protocol.js');
const { hubLink } = require('../phonehub-link.js');
const { PhoneHub } = require('../phonehub.js');
const { Tether } = require('../tether.js');

const T = P.T;

// Every phone's link, faked: connected phones, the active one, and the messages each phone gets.
function fakePhones() {
  const phones = new EventEmitter();
  phones.conn = new Map();
  phones.activeId = null;
  phones.sent = [];
  Object.defineProperty(phones, 'current', { get: () => phones.conn.get(phones.activeId) || null });
  phones.come = (id, ws, os = P.OS.ANDROID) => {
    const ctx = { deviceId: id, name: id, os, ws };
    phones.conn.set(id, ctx);
    phones.emit('client', ctx);
  };
  phones.go = (id) => {
    const ctx = phones.conn.get(id);
    phones.emit('closed', ctx); // still listed while its 'closed' goes round
    phones.conn.delete(id);
  };
  phones.say = (id, msg) => phones.emit(`t:${msg.t}`, msg, phones.conn.get(id));
  return phones;
}

const phones = fakePhones();
let call = null;
const link = hubLink({
  phones, ctxOf: (id) => phones.conn.get(id) || null, sendTo: (id, m) => phones.sent.push([id, m]), held: () => !!call, log: () => {},
});
const life = [];
link.on('client', (c) => life.push('client ' + c.deviceId));
link.on('closed', (c) => life.push('closed ' + c.deviceId));
const heard = [];
link.on(`t:${T.CALL_STATE}`, (m, c) => heard.push(c.deviceId));

// A comes and is active: the hub's.
phones.activeId = 'A';
phones.come('A');
assert.strictEqual(link.id, 'A');
assert.deepStrictEqual(life, ['client A']);

// B comes, A stays active: only A is heard; sends go to A.
phones.come('B');
assert.strictEqual(link.id, 'A');
phones.say('B', { t: T.CALL_STATE });
phones.say('A', { t: T.CALL_STATE });
assert.deepStrictEqual(heard, ['A'], 'only its phone is heard');
link.sendToClient({ t: T.CALL_DO, a: 'answer' });
assert.deepStrictEqual(phones.sent.pop(), ['A', { t: T.CALL_DO, a: 'answer' }]);

// B leaving changes nothing (it used to stop the hub, A's call with it).
phones.go('B');
assert.strictEqual(link.id, 'A');
assert.deepStrictEqual(life, ['client A'], 'no closed for A');

// B back and active while A has a call: A keeps it until the call ends.
phones.come('B');
phones.activeId = 'B';
call = { state: 'offhook' };
link.refresh();
assert.strictEqual(link.id, 'A', 'held by the call');
call = null;
link.refresh();
assert.strictEqual(link.id, 'B', 'then the active phone');
assert.deepStrictEqual(life.slice(-2), ['closed A', 'client B']);
const bye = phones.sent.find(([id, m]) => id === 'A' && m.t === T.HUB_POLICY);
assert.ok(bye && bye[1].calls === false && bye[1].messages === false, 'A was told the hub is off here');

// B, its phone, leaves: closed, then A (still there, now active) takes it; B isn't picked while it goes.
phones.activeId = 'B';
phones.on('closed', () => { phones.activeId = 'A'; });
phones.go('B');
setImmediate(() => {
  assert.strictEqual(link.id, 'A');
  assert.deepStrictEqual(life.slice(-2), ['closed B', 'client A']);
  assert.ok(!phones.sent.some(([id, m]) => id === 'B' && m.t === T.HUB_POLICY && m.calls === false), 'a phone that left isn’t sent a goodbye');

  const ws = { readyState: 1 };
  const phone = { deviceId: 'A', ws, authed: true };
  const tether = new Tether({
    settings: { tether: false }, server: phones, get phone() { return { ...phone, conn: ws }; },
  }, { log() {} });
  phones.emit('t:tether.state', { can: true, state: 'on' }, { ...phone }, { readyState: 1 });
  assert.strictEqual(tether.view.can, false, 'a retired socket cannot change Tether state');
  phones.emit('t:tether.state', { can: true, state: 'on' }, { ...phone }, ws);
  assert.strictEqual(tether.view.can, true, 'a new view of the live phone is accepted');
  tether.close();

  // Same phone, a new socket: the link tells the hub, so what the old socket advertised is re-checked.
  const moved = [];
  link.on('transport', (c) => moved.push(c));
  const first = { deviceId: 'A', ws: { readyState: 1 }, os: P.OS.ANDROID };
  phones.conn.set('A', first);
  link.refresh();
  moved.length = 0;
  link.refresh();
  assert.deepStrictEqual(moved, [], 'an unchanged socket is not a transport change');
  const second = { deviceId: 'A', ws: { readyState: 1 }, os: P.OS.ANDROID };
  phones.conn.set('A', second);
  phones.emit('transport', second);
  assert.strictEqual(moved.length, 1, 'a forwarded transport reaches the hub');
  const third = { deviceId: 'A', ws: { readyState: 1 }, os: P.OS.ANDROID };
  phones.conn.set('A', third);
  link.refresh();
  assert.strictEqual(moved.length, 2, 'refresh notices a replacement socket too');

  // Two same-ID socket swaps reported by refresh() while the first policy is outstanding: each
  // replacement is asked, and the last ask goes to the final socket (production HubLink + PhoneHub).
  const phones2 = fakePhones();
  const sent2 = [];
  const link2 = hubLink({
    phones: phones2, ctxOf: (id) => phones2.conn.get(id) || null,
    sendTo: (id, m) => sent2.push([id, m]), held: () => false, log: () => {},
  });
  const hub2 = new PhoneHub({ server: link2, getSettings: () => ({ hub: { files: true, media: false } }), save() {} });
  phones2.activeId = 'A';
  const p1 = { readyState: 1 };
  phones2.come('A', p1, P.OS.IOS);
  const policies2 = () => sent2.filter(([, m]) => m.t === T.HUB_POLICY).length;
  assert.strictEqual(policies2(), 1, 'a client event asks once');
  phones2.say('A', { t: T.HUB_STATE, files: { perm: 'ok', move: true }, media: { perm: 'ok' }, calls: { perm: 'none' }, messages: { perm: 'none' } });
  phones2.conn.set('A', { ...phones2.conn.get('A'), ws: { readyState: 1 } });
  link2.refresh();
  assert.strictEqual(policies2(), 2, 'the first replacement is asked');
  phones2.conn.set('A', { ...phones2.conn.get('A'), ws: { readyState: 1 } });
  link2.refresh();
  assert.strictEqual(policies2(), 3, 'the final replacement is asked while the first is outstanding');
  assert.strictEqual(hub2.filesAskedSocket, phones2.conn.get('A').ws, 'the last ask went to the final socket');

  console.log('phonehub-link: ok');
});
