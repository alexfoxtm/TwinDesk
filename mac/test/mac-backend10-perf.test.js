// TwinDesk — GPL-3.0, see LICENSE.
// Run with env -u NODE_PATH node --test mac/test/mac-backend10-perf.test.js
'use strict';

const assert = require('node:assert/strict');
const Module = require('node:module');
const { after, test } = require('node:test');
const { OS } = require('../../shared/protocol');

const load = Module._load;
Module._load = function (name) {
  if (name === 'electron' || name === 'ws') return {};
  return load.apply(this, arguments);
};
after(() => { Module._load = load; });
const { Stream } = require('../stream');
const { Link } = require('../mesh/link');

test('Direct reads one target per view and keeps display, capture and error generations distinct', () => {
  let reads = 0, target = { id: 7, label: 'Main' }, failures = 0;
  const stream = Object.assign(Object.create(Stream.prototype), {
    displays: { target() {
      reads++;
      if (failures > 0) { failures--; throw new Error('inventory unavailable'); }
      return target;
    } },
    getSettings: () => ({ sharing: { on: true } }),
    viewer: true, session: 3, active: { displayId: 7, session: 3 },
  });
  const first = { ...target, generation: 1, session: 3 };
  assert.deepEqual(stream.viewedDisplay(), first);
  assert.equal(reads, 1);
  target = { id: 8 };
  assert.equal(stream.viewedDisplay(), null); // capture still shows 7
  target = { id: 7, label: 'Main' };
  assert.deepEqual(stream.viewedDisplay(), { ...first, generation: 3 });
  stream.active.session = ++stream.session;
  assert.deepEqual(stream.viewedDisplay(), { ...first, generation: 4, session: 4 });
  target = null;
  assert.equal(stream.viewedDisplay(), null);
  assert.equal(reads, 5);
  target = { id: 7 };
  failures = 1;
  assert.deepEqual(stream.viewedDisplay(), { id: 7, generation: 6, session: 4 });
  assert.equal(reads, 7);
  assert.equal(stream.noteViewIdentity(), 7);
  failures = 2;
  assert.throws(() => stream.viewedDisplay(), /inventory unavailable/);
});

test('Mesh snapshots retain every protocol OS, default unknown hosts to Mac and omit private fields', () => {
  const paired = { macId: 'host', macName: 'Desk', address: '192.0.2.1', port: 1234 };
  const link = Object.assign(Object.create(Link.prototype), {
    status: { state: 'connected', rtt: 5, message: '' }, authed: true,
    pairing: { ...paired, token: 'private', fp: 'private' },
  });
  const known = Object.values(OS).map(os => [os, os]);
  for (const [input, os] of [...known, ['unknown', OS.MAC], [undefined, OS.MAC], [null, OS.MAC]]) {
    link.pairing.os = input;
    assert.deepEqual(link.snapshot(), {
      link: { ...link.status, busy: '', macName: paired.macName, address: paired.address },
      pairing: null,
      paired: { ...paired, os },
    });
  }
  link.pairing = null;
  assert.equal(link.snapshot().paired, null);
});
