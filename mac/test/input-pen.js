// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A phone stylus on a Mac: mac/input.js turns the `pen` on in.mm/md/mu into the helper's tablet
// pen (shared/protocol.js P.penOf) and sends a stroke's earlier samples before the message's own
// point (P.penPoints). Offline: a stub helper records the injections. It loads no Windows or Linux
// host and needs no other checkout; nothing reaches a device.
// Run with: node mac/test/input-pen.js
'use strict';

const assert = require('assert');
const { EventEmitter } = require('events');
const { Input } = require('../input.js');

const BOUNDS = { x: -1512, y: 0, width: 1512, height: 982 };
const TOUCHING = { p: 0.5, tx: 10, ty: 0, tw: 0, c: true, er: false, bar: false, out: false };

function fixture() {
  const server = new EventEmitter();
  const sends = [];
  const helper = { send(name, args) { sends.push([name, args]); } };
  const displays = { target: () => ({ bounds: BOUNDS }) };
  new Input(server, helper, displays, { enabled: () => true, swapKeys: () => false });
  const send = (msg) => server.emit(`t:${msg.t}`, msg, { deviceId: 'phone', os: 'ios', authed: true, ws: {} });
  const events = () => sends.map(([name, args]) => { assert.strictEqual(name, 'input'); assert.deepStrictEqual(args.bounds, BOUNDS); return args.ev; });
  return { sends, send, events };
}

// in.mm: the pen on the event, and the stroke's earlier samples sent first, in order.
{
  const f = fixture();
  f.send({
    t: 'in.mm', x: 0.5, y: 0.5, pen: { p: 0.5, tx: 10, ty: 0, c: true },
    pts: [[0.1, 0.2, 0.3, 5, -5], [2, 0.4], [0.3, 0.2, -1], [0.4, 0.2, 2]],
  });
  assert.deepStrictEqual(f.events(), [
    { t: 'in.mm', x: 0.1, y: 0.2, pen: { ...TOUCHING, p: 0.3, tx: 5, ty: -5 } },
    { t: 'in.mm', x: 1, y: 0.4, pen: TOUCHING },
    { t: 'in.mm', x: 0.3, y: 0.2, pen: { ...TOUCHING, p: 0 } },
    { t: 'in.mm', x: 0.4, y: 0.2, pen: { ...TOUCHING, p: 1 } },
    { t: 'in.mm', x: 0.5, y: 0.5, pen: TOUCHING },
  ]);
}

// in.md and in.mu carry the pen but send no samples, even when pts is present.
for (const t of ['in.md', 'in.mu']) {
  const f = fixture();
  f.send({ t, x: 0.25, y: 0.75, b: 0, pen: { p: 1, c: true, er: true }, pts: [[0.1, 0.1, 0.5]] });
  assert.deepStrictEqual(f.events(), [{ t, x: 0.25, y: 0.75, b: 0, pen: { p: 1, tx: 0, ty: 0, tw: 0, c: true, er: true, bar: false, out: false } }]);
}

// No pen, or a pen that is not an object: a mouse, with no pen and no samples.
for (const pen of [undefined, 'pen']) {
  const f = fixture();
  f.send({ t: 'in.mm', x: 0.5, y: 0.5, pen, pts: [[0.1, 0.2]] });
  assert.deepStrictEqual(f.events(), [{ t: 'in.mm', x: 0.5, y: 0.5 }]);
}

// A pen is only on the pointer events: a wheel or a key carries none.
{
  const f = fixture();
  f.send({ t: 'in.wh', dx: 1, dy: 2, pen: { c: true } });
  f.send({ t: 'in.kd', code: 'a', pen: { c: true } });
  assert.deepStrictEqual(f.events(), [{ t: 'in.wh', dx: 1, dy: 2 }, { t: 'in.kd', code: 'a' }]);
}

// Hovering: the pen is there with no pressure, and its samples are not sent.
{
  const f = fixture();
  f.send({ t: 'in.mm', x: 0.5, y: 0.5, pen: { p: 0.7, c: false }, pts: [[0.1, 0.2]] });
  assert.deepStrictEqual(f.events(), [{ t: 'in.mm', x: 0.5, y: 0.5, pen: { p: 0, tx: 0, ty: 0, tw: 0, c: false, er: false, bar: false, out: false } }]);
}

// Out of range values are clamped and twist wraps; junk is 0.
{
  const f = fixture();
  f.send({ t: 'in.mm', x: 0, y: 0, pen: { p: 3, tx: 200, ty: -200, tw: -90, c: true, er: true } });
  f.send({ t: 'in.mm', x: 0, y: 0, pen: { p: 0.7, tx: 'x', tw: NaN, bar: true } });
  assert.deepStrictEqual(f.events().map((ev) => ev.pen), [
    { p: 1, tx: 90, ty: -90, tw: 270, c: true, er: true, bar: false, out: false },
    { p: 0, tx: 0, ty: 0, tw: 0, c: false, er: false, bar: true, out: false },
  ]);
}

// Out of the screen's range: neither touching nor the side button.
{
  const f = fixture();
  f.send({ t: 'in.mm', x: 0, y: 0, pen: { p: 0.7, c: true, bar: true, out: true } });
  assert.deepStrictEqual(f.events().map((ev) => ev.pen), [{ p: 0, tx: 0, ty: 0, tw: 0, c: false, er: false, bar: false, out: true }]);
}

// Bad samples send nothing, and never drop the message's own point.
for (const pts of [[[0.1, 'x']], Array.from({ length: 33 }, () => [0, 0]), 'bad', undefined]) {
  const f = fixture();
  f.send({ t: 'in.mm', x: 0.5, y: 0.5, pen: { c: true }, pts });
  assert.deepStrictEqual(f.events(), [{ t: 'in.mm', x: 0.5, y: 0.5, pen: { p: 0, tx: 0, ty: 0, tw: 0, c: true, er: false, bar: false, out: false } }]);
}

// Boundaries: exactly 32 samples are all sent, and a touching pen's pressure clamps up to 0.
for (const [why, pen, pts, samples] of [
  ['exactly 32 samples', { c: true }, Array.from({ length: 32 }, (_, i) => [i / 32, 0.5]), 32],
  ['pressure below 0 while touching', { p: -1, c: true }, undefined, 0],
]) {
  const f = fixture();
  f.send({ t: 'in.mm', x: 0.5, y: 0.5, pen, pts });
  const evs = f.events(), last = evs[evs.length - 1];
  assert.strictEqual(evs.length, samples + 1, why);
  assert.deepStrictEqual(evs.slice(0, samples).map((ev) => ev.x), (pts || []).map((q) => q[0]), why);
  assert.deepStrictEqual([last.pen.c, last.pen.p], [true, 0], why);
}

console.log('mac pen input ok');
