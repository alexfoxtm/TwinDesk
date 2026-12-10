// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Run with: node shared/test/drop-routes.js
'use strict';

const assert = require('assert');
const { DropRoutes, ROUTES, MAX_PATH, MAX_ROUTES } = require('../drop-routes.js');

const liveSocket = () => ({ readyState: 1, released: false, detached: false });
const peer = (os, name, socket = liveSocket()) => ({ os, name, socket });

function world(peers, options = {}) {
  const sockets = new Map();
  for (const [id, entry] of Object.entries(peers)) sockets.set(id, entry.socket);
  const sent = [];
  const state = { onChange: 0 };
  const dr = new DropRoutes({
    selfId: options.selfId ?? 'me',
    name: options.name ?? 'Me',
    os: options.os ?? 'mac',
    neighbors: () => Object.keys(peers),
    identity: id => peers[id],
    socket: id => sockets.get(id),
    enabled: options.enabled ?? (() => true),
    send: options.send ?? ((id, message) => { sent.push({ id, routes: message.routes }); return true; }),
    onChange: options.onChange ?? (() => { state.onChange++; }),
    allowed: options.allowed ?? (() => true),
  });
  return { dr, peers, sockets, sent, state };
}

const identityError = (fn) => {
  let thrown;
  try { fn(); } catch (err) { thrown = err; }
  assert.strictEqual(thrown instanceof Error, true);
  assert.strictEqual(thrown.message, 'Drop routes need a computer identity');
};

// The constants and the identity the constructor insists on.
assert.strictEqual(ROUTES, 'drop.routes');
assert.strictEqual(MAX_PATH, 6);
assert.strictEqual(MAX_ROUTES, 64);
const base = { selfId: 'me', name: 'Me', os: 'mac', neighbors: () => [], identity: () => null, socket: () => null, send: () => true };
for (const os of ['android', 'ios', 'phone', '']) identityError(() => new DropRoutes({ ...base, os }));
for (const selfId of ['', 'bad id']) identityError(() => new DropRoutes({ ...base, selfId }));
for (const os of ['mac', 'win', 'linux']) assert.strictEqual(new DropRoutes({ ...base, os }).os, os);

// One desktop, one Windows machine and one phone: each computer hears about the others.
const w = world({ a: peer('mac', 'Alice'), b: peer('win', 'Bob'), p: peer('android', 'Phone') });
w.dr.sync();
assert.strictEqual(w.sent.length, 2);
const pairs = id => w.sent.find(message => message.id === id).routes.map(route => `${route.id}:${route.path.join('>')}`);
assert.deepStrictEqual(pairs('a'), ['me:me', 'b:me>b', 'p:me']);
assert.deepStrictEqual(pairs('b'), ['me:me', 'a:me>a', 'p:me']);
assert.strictEqual(w.state.onChange, 0);
assert.strictEqual(w.sent.some(message => message.id === 'p'), false);

// A phone advertised by a trusted computer is reachable, keyed by its own id.
const phone = { id: 'phone1', name: 'Pixel', os: 'android', path: ['a'] };
assert.strictEqual(w.dr.receive({ t: 'drop.routes', routes: [phone] }, 'a', w.sockets.get('a')), true);
assert.deepStrictEqual(w.dr.lookup('phone1'), { id: 'phone1', name: 'Pixel', os: 'android', path: ['a'], next: 'a' });
assert.deepStrictEqual(w.dr.lookup('phone1', 'a'), { id: 'phone1', name: 'Pixel', os: 'android', path: ['a'], next: 'a' });
assert.strictEqual(w.dr.lookup('me'), null);
assert.strictEqual(w.dr.lookup('b'), null);
assert.deepStrictEqual(w.dr.entries(), [{ id: 'phone1', name: 'Pixel', os: 'android', path: ['a'], next: 'a' }]);

// A desktop must be the last hop on its own path, and a rejected message changes nothing.
const snapshot = w.dr.received.get('a');
assert.strictEqual(w.dr.receive({ t: 'drop.routes', routes: [{ id: 'b', name: 'Bob', os: 'win', path: ['a'] }] }, 'a', w.sockets.get('a')), false);
assert.strictEqual(w.dr.received.get('a'), snapshot);
assert.strictEqual(w.dr.lookup('phone1').id, 'phone1');

// A repeated id in one message, a non-route message, a phone sender and dead sockets are refused.
assert.strictEqual(w.dr.receive({ t: 'drop.routes', routes: [phone, phone] }, 'a', w.sockets.get('a')), false);
assert.strictEqual(w.dr.receive({ t: 'drop.routes', routes: [{ id: 'me', name: 'Me', os: 'mac', path: ['a', 'me'] }, phone] }, 'a', w.sockets.get('a')), true);
assert.deepStrictEqual(w.dr.lookup('phone1'), { id: 'phone1', name: 'Pixel', os: 'android', path: ['a'], next: 'a' });
assert.strictEqual(w.dr.receive({ t: 'nope', routes: [phone] }, 'a', w.sockets.get('a')), false);
assert.strictEqual(w.dr.receive({ t: 'drop.routes', routes: [phone] }, 'p', w.sockets.get('p')), false);

const aSocket = w.sockets.get('a');
aSocket.readyState = 3;
assert.strictEqual(w.dr.receive({ t: 'drop.routes', routes: [phone] }, 'a', aSocket), false);
aSocket.readyState = 1;
aSocket.released = true;
assert.strictEqual(w.dr.receive({ t: 'drop.routes', routes: [phone] }, 'a', aSocket), false);
aSocket.released = false;
aSocket.detached = true;
assert.strictEqual(w.dr.receive({ t: 'drop.routes', routes: [phone] }, 'a', aSocket), false);
aSocket.detached = false;

// Paths are bounded, unique, clean and never contain the advertised id for a phone.
const zed = { id: 'z', name: 'Zed', os: 'linux' };
assert.strictEqual(w.dr.receive({ t: 'drop.routes', routes: [{ ...zed, path: ['a', 'c', 'd', 'e', 'f', 'g', 'h'] }] }, 'a', aSocket), false);
assert.strictEqual(w.dr.receive({ t: 'drop.routes', routes: [{ ...zed, path: ['a', 'z', 'a'] }] }, 'a', aSocket), false);
assert.strictEqual(w.dr.receive({ t: 'drop.routes', routes: [{ ...zed, name: ' Zed', path: ['a', 'z'] }] }, 'a', aSocket), false);
assert.strictEqual(w.dr.receive({ t: 'drop.routes', routes: [{ ...phone, path: ['a', 'phone1'] }] }, 'a', aSocket), false);

// Two computers advertise the same target: the shorter path wins.
const w2 = world({ a: peer('mac', 'Alice'), c: peer('linux', 'Cara') });
assert.strictEqual(w2.dr.receive({ t: 'drop.routes', routes: [{ id: 'far', name: 'Far', os: 'win', path: ['a', 'x', 'far'] }] }, 'a', w2.sockets.get('a')), true);
assert.strictEqual(w2.dr.receive({ t: 'drop.routes', routes: [{ id: 'far', name: 'Far', os: 'win', path: ['c', 'far'] }] }, 'c', w2.sockets.get('c')), true);
assert.deepStrictEqual(w2.dr.lookup('far'), { id: 'far', name: 'Far', os: 'win', path: ['c', 'far'], next: 'c' });
assert.deepStrictEqual(w2.dr.entries().map(entry => entry.id), ['far']);

// Drop switched off: nothing is accepted and nothing is listed.
const w3 = world({ a: peer('mac', 'Alice') }, { enabled: () => false });
assert.strictEqual(w3.dr.receive({ t: 'drop.routes', routes: [phone] }, 'a', w3.sockets.get('a')), false);
assert.strictEqual(w3.dr.entries().length, 0);

// An unlabelled peer is sent under its id, and a stored route is a copy.
const w4 = world({ a: peer('mac', ' Alice'), b: peer('win', 'Bob') });
w4.dr.sync();
assert.deepStrictEqual(w4.sent.filter(message => message.id === 'b').at(-1).routes, [
  { id: 'me', name: 'Me', os: 'mac', path: ['me'] },
  { id: 'a', name: 'a', os: 'mac', path: ['me', 'a'] },
]);
assert.strictEqual(w4.state.onChange, 0);
assert.strictEqual(w4.dr.receive({ t: 'drop.routes', routes: [{ id: 'phone1', name: 'Pixel', os: 'ios', path: ['a'] }] }, 'a', w4.sockets.get('a')), true);
assert.strictEqual(w4.state.onChange, 1);
w4.dr.lookup('phone1').path.push('mutated');
assert.deepStrictEqual(w4.dr.lookup('phone1').path, ['a']);

// A refused send is retried on the next sync.
const messages = [];
const w5 = world({ a: peer('mac', 'Alice') }, { send: (id, message) => { messages.push({ id, routes: message.routes }); return false; } });
w5.dr.sync();
assert.strictEqual(messages.length, 1);
assert.strictEqual(w5.dr.sent.size, 0);
w5.dr.sync();
assert.strictEqual(messages.length, 2);

// clear() forgets everything a neighbor advertised.
const w6 = world({ a: peer('mac', 'Alice') });
assert.strictEqual(w6.dr.receive({ t: 'drop.routes', routes: [phone] }, 'a', w6.sockets.get('a')), true);
w6.dr.clear();
assert.strictEqual(w6.dr.lookup('phone1'), null);
assert.strictEqual(w6.dr.entries().length, 0);

// More routes than the cap is refused outright.
const many = Array.from({ length: 65 }, (_, index) => ({ id: `p${index}`, name: `N${index}`, os: 'android', path: ['a'] }));
assert.strictEqual(w.dr.receive({ t: 'drop.routes', routes: many }, 'a', aSocket), false);

console.log('drop-routes: ok');
