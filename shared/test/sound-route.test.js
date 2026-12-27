// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/sound-route.js (Audio › the mixer): the receiver keeps each sender's route and plays it, the
// sender’s pick reaches it as audio.route, what plays goes back as audio.outs, and the receiver
// uses the requested sync delay.
// Run: node shared/test/sound-route.test.js
'use strict';

const assert = require('assert');
const { Routes, normOuts, normRoutes, normList, SYNC_MS } = require('../sound-route.js');
const P = require('../protocol.js');

const T = P.T;

// ---- normalising ----
assert.deepStrictEqual(normOuts([{ id: 'a', vol: 0.704 }, { id: 'a', vol: 1 }, { id: 'b', vol: 7 }, null, { id: 'c', vol: -1 }]),
  [{ id: 'a', vol: 0.7 }, { id: 'b', vol: 1 }, { id: 'c', vol: 0 }], 'clamped, rounded, de-duplicated');
assert.strictEqual(normOuts('x'), null, 'not a route');
assert.deepStrictEqual(normOuts([]), [], 'no speakers is a route (silent)');
assert.strictEqual(normOuts(Array.from({ length: 20 }, (_, i) => ({ id: 'o' + i, vol: 1 }))).length, 8, 'eight speakers at most');
assert.deepStrictEqual(normRoutes({ A: [{ id: 'x', vol: 1 }], B: 'bad', '': [] }), { A: [{ id: 'x', vol: 1 }] });
assert.deepStrictEqual(normList([{ id: 'x', name: 'HDMI', def: 1 }, { id: 3 }]), [{ id: 'x', name: 'HDMI', def: true }]);

// ---- one edge, both ends ----
function end(id, peer) {
  const cfg = { volume: 0.8, routes: {} };
  const sent = [], win = [];
  let saved = 0, receiving = false;
  const r = new Routes({
    send: (m) => sent.push(m), toWin: (m) => win.push(m), peerId: () => peer, cfg: () => cfg,
    save: () => saved++, receiving: () => receiving,
  });
  return { r, cfg, sent, win, saves: () => saved, play: (on) => { receiving = on; } };
}

// Before playback, the host list is all the sender has. Keep the volume and explicit silence.
{
  const receiver = end('B', 'A');
  receiver.r.setOwn([{ id: 'usb', name: 'USB', def: true }]);
  assert.deepStrictEqual(receiver.sent.at(-1).route, [{ id: 'usb', vol: 0.8 }]);
  receiver.r.setLocal([]);
  assert.deepStrictEqual(receiver.sent.at(-1).route, []);
}

// The receiver B plays A's sound; its window lists its speakers.
const B = end('B', 'A');
B.play(true);
B.r.onWin({ outs: [{ id: 'hdmi', name: 'Sonos Beam (HDMI)', def: true }, { id: 'usb', name: 'Headphones (USB)' }], lat: 24 });
let told = B.sent.filter((m) => m.t === T.AUDIO_OUTS).pop();
assert.ok(told, 'its speakers go to the sender');
assert.deepStrictEqual(told.route, [{ id: 'hdmi', vol: 0.8 }], 'no route: the default speaker at the Volume, as it plays');
assert.strictEqual(told.lat, 24);

// The sender A picks two of B's speakers.
const A = end('A', 'B');
A.r.onOuts(told);
assert.strictEqual(A.r.view().remote.outs.length, 2, 'the sender sees the receiver’s speakers');
A.r.setRemote([{ id: 'hdmi', vol: 0.7 }, { id: 'usb', vol: 0.35 }]);
const pick = A.sent.pop();
assert.strictEqual(pick.t, T.AUDIO_ROUTE);
assert.deepStrictEqual(A.r.view().remote.route, [{ id: 'hdmi', vol: 0.7 }, { id: 'usb', vol: 0.35 }], 'shown at once');

// B keeps it (its settings, by the sender's id), plays it and says so.
B.sent.length = 0;
B.r.onRoute(pick);
assert.deepStrictEqual(B.cfg.routes.A, [{ id: 'hdmi', vol: 0.7 }, { id: 'usb', vol: 0.35 }], 'kept by the receiver');
assert.strictEqual(B.saves(), 1, 'saved');
assert.deepStrictEqual(B.win.pop(), { t: 'route', outs: [{ id: 'hdmi', vol: 0.7 }, { id: 'usb', vol: 0.35 }], sync: 0, volume: 0.8 }, 'played');
assert.strictEqual(B.sent.length, 1, 'told once');
assert.deepStrictEqual(B.sent[0].route, B.cfg.routes.A);

// B's own page changes one; the sender hears it.
B.sent.length = 0;
assert.ok(B.r.setLocal([{ id: 'usb', vol: 0.5 }]));
assert.deepStrictEqual(B.sent[0].route, [{ id: 'usb', vol: 0.5 }]);

// A route edit names the device it was made on: another device's edit is never applied here
// (Direct routes with the 'peer' sentinel, so the name is the real client id, not the sentinel).
const F = end('F', 'A');
assert.strictEqual(F.r.setRemote([{ id: 'hdmi', vol: 0.5 }], 'B'), false, 'another device’s edit is refused');
assert.strictEqual(F.sent.length, 0, 'and nothing is sent');
assert.strictEqual(F.r.setLocal([{ id: 'hdmi', vol: 0.5 }], 'B'), false, 'in either direction');
assert.deepStrictEqual(F.cfg.routes, {}, 'and nothing is kept');
assert.strictEqual(F.r.setRemote([{ id: 'hdmi', vol: 0.5 }], 'peer'), false, 'the routing sentinel is no identity');
assert.ok(F.r.setRemote([{ id: 'hdmi', vol: 0.5 }], 'A'), 'its own device’s edit applies');
assert.ok(F.r.setLocal([{ id: 'hdmi', vol: 0.5 }], 'A'), 'and the local one');
assert.ok(F.r.setRemote([{ id: 'hdmi', vol: 0.5 }]), 'an ownerless edit, as from an older app, applies as before');

// A System default click names its device too: a stale one never clears another device's route,
// in either direction, while its own device's still clears.
const G = end('G', 'A');
G.r.onOuts({ t: T.AUDIO_OUTS, outs: [{ id: 'hdmi', name: 'TV (HDMI)', def: true }], route: [{ id: 'hdmi', vol: 1 }], custom: true });
assert.strictEqual(G.r.clearRemote('B'), false, 'another device’s System default (out) is refused');
assert.strictEqual(G.r.clear('B'), false, 'and (in)');
assert.strictEqual(G.sent.length, 0, 'and nothing is sent');
assert.strictEqual(G.r.view().remote.custom, true, 'and the shown route is untouched');
assert.strictEqual(G.r.clearRemote('peer'), false, 'the routing sentinel is no identity');
assert.ok(G.r.clearRemote('A'), 'its own device’s System default (out) applies');
G.r.onOuts({ t: T.AUDIO_OUTS, outs: [{ id: 'hdmi', name: 'TV (HDMI)', def: true }], route: [{ id: 'hdmi', vol: 1 }], custom: true });
assert.ok(G.r.clear('A'), 'and its own (in)');
assert.strictEqual(G.r.clearRemote(), true, 'an ownerless System default, as from an older app, applies as before');

// The 'peer' sentinel is no identity (Direct routes with it): before a device id is known it is
// treated as an ownerless edit, as an older app's is, so its route and System default are attempted.
// Once an id is known, the sentinel is not it.
const H = end('H', '');
assert.strictEqual(H.r.owns('peer'), true, 'the sentinel is no identity');
assert.strictEqual(H.r.setRemote([{ id: 'x', vol: 1 }], 'peer'), true, 'its route is attempted');
assert.deepStrictEqual(H.sent.pop(), { t: T.AUDIO_ROUTE, outs: [{ id: 'x', vol: 1 }] });
assert.strictEqual(H.r.clearRemote('peer'), true, 'and its System default');
assert.deepStrictEqual(H.sent.pop(), { t: T.AUDIO_ROUTE, clear: true });
const H2 = end('H2', 'A');
assert.strictEqual(H2.r.owns('peer'), false, 'once a device id is known, the sentinel is not it');
assert.strictEqual(H2.r.setRemote([{ id: 'x', vol: 1 }], 'peer'), false, 'so its route is refused');
assert.strictEqual(H2.r.clearRemote('peer'), false, 'and its System default');

// A garbled route changes nothing.
B.r.onRoute({ t: T.AUDIO_ROUTE, outs: 'all' });
assert.deepStrictEqual(B.cfg.routes.A, [{ id: 'usb', vol: 0.5 }]);

// Keep speakers in sync: the sender says it, the receiver's window holds to it.
A.r.sayingSync(true);
assert.deepStrictEqual(A.sent.pop(), { t: T.AUDIO_ROUTE, sync: SYNC_MS });
B.r.onRoute({ t: T.AUDIO_ROUTE, sync: SYNC_MS });
assert.strictEqual(B.win.pop().sync, SYNC_MS);
assert.deepStrictEqual(B.cfg.routes.A, [{ id: 'usb', vol: 0.5 }], 'sync alone leaves the route');

// Not playing: its speakers are still told (the sender's mixer lists them before any sound plays), with no delay.
B.play(false);
B.sent.length = 0;
B.r.onWin({ outs: [{ id: 'usb', name: 'Headphones (USB)' }], lat: 0 });
assert.strictEqual(B.sent.length, 1, 'told while its sound doesn’t play here');
assert.strictEqual(B.sent[0].lat, 0);

// Before any sound window: the settings window's list stands in; a speaker's delay is kept in the route.
const D = end('D', 'A');
D.r.setOwn([{ id: 'hdmi', name: 'TV (HDMI)', def: true }, { id: 'bt', name: 'Speaker (Bluetooth)' }]);
assert.deepStrictEqual(D.sent.pop().outs.map((o) => o.id), ['hdmi', 'bt'], 'its speakers, without playing');
assert.deepStrictEqual(D.r.view().local.outs.map((o) => o.id), ['hdmi', 'bt']);
D.r.setLocal([{ id: 'bt', vol: 0.8, delay: 180 }, { id: 'hdmi', vol: 1 }]);
assert.deepStrictEqual(D.cfg.routes.A, [{ id: 'bt', vol: 0.8, delay: 180 }, { id: 'hdmi', vol: 1 }], 'a delay per speaker');
assert.strictEqual(D.r.view().local.custom, true, 'Choose devices');
assert.strictEqual(D.sent[D.sent.length - 1].custom, true, 'said to the sender');

// System default again: the sender clears it (an older receiver takes the default speaker instead).
const E = end('E', 'D');
E.r.onOuts({ t: T.AUDIO_OUTS, outs: [{ id: 'hdmi', name: 'TV (HDMI)', def: true }, { id: 'bt', name: 'Speaker' }], route: [{ id: 'bt', vol: 1 }], custom: true });
assert.strictEqual(E.r.view().remote.custom, true);
E.r.clearRemote();
assert.deepStrictEqual(E.sent.pop(), { t: T.AUDIO_ROUTE, clear: true, outs: [{ id: 'hdmi', vol: 1 }] });
assert.strictEqual(E.r.view().remote.custom, false);
D.r.onRoute({ t: T.AUDIO_ROUTE, clear: true, outs: [{ id: 'hdmi', vol: 1 }] });
assert.strictEqual(D.cfg.routes.A, undefined, 'no route: the system default');
assert.strictEqual(D.r.view().local.custom, false);

// The delay jitters by a millisecond: not said again.
const C = end('C', 'A');
C.play(true);
C.r.onWin({ outs: [{ id: 'x', name: 'X', def: true }], lat: 30 });
const n = C.sent.length;
C.r.onWin({ outs: [{ id: 'x', name: 'X', def: true }], lat: 31 });
assert.strictEqual(C.sent.length, n, 'under 3 ms: not sent');
C.r.onWin({ outs: [{ id: 'x', name: 'X', def: true }], lat: 40 });
assert.strictEqual(C.sent.length, n + 1);

// A link that went: what the peer said is forgotten.
A.r.reset();
assert.strictEqual(A.r.view().remote, null);

console.log('sound-route: all passed');
