// TwinDesk — GPL-3.0, see LICENSE.
'use strict';

const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { readFileSync } = require('node:fs');
const { test } = require('node:test');
const { runInNewContext } = require('node:vm');
const { Mesh } = require('../../../shared/mesh');
const { Hub } = require('../hub');
const { RttSend } = require('../../rtt-send');

test('one fresh roster per peer list includes paired and indirect devices in order', () => {
  const mesh = new Mesh({ selfId: 'self' });
  const links = Object.assign(new EventEmitter(), { list: () => [], get: () => null });
  const hub = new Hub({ device: { id: 'self' }, links, mesh });
  hub.pairing = { list: () => [{ id: 'pad', name: 'My iPad', os: 'ios' }] };
  hub.forgotten.add('old');
  mesh.addPeer({ id: 'desk', name: 'Studio' });
  mesh.handle('desk', { t: 'mesh.roster', members: [
    { id: 'mini', name: 'Mini' }, { id: 'pad', name: 'Tablet' }, { id: 'old' },
  ] });
  let reads = 0;
  const known = mesh.known.bind(mesh);
  mesh.known = () => { reads++; return known(); };
  const rows = () => hub.peers().map(p => [p.id, p.name, p.state, p.via]);
  assert.deepEqual(rows(), [
    ['pad', 'My iPad', 'via', ['Studio']],
    ['mini', 'Mini', 'via', ['Studio']],
  ]);
  assert.equal(reads, 1);
  mesh.removePeer('desk');
  assert.deepEqual(rows(), [['pad', 'My iPad', 'waiting', undefined]]);
  assert.equal(reads, 2);
});

test('a ping follows the active phone through switches and disconnects without building its view', () => {
  const source = readFileSync(require.resolve('../main.js'), 'utf8');
  const adapter = source.match(/^const phonesLink = \{[\s\S]*?^\};/m)[0];
  const push = source.match(/^function pushRtt\(ctx\) \{[\s\S]*?^\}/m)[0];
  const sent = [];
  const phone = { get view() { assert.fail('ping built the full phone view'); } };
  const ping = runInNewContext(adapter + '\n' + push + '\npushRtt;', {
    svc: { phone }, win: {}, controlWatch: { watching: () => true },
    hub: { facade: { session: { lane: () => ({ rttMs: 4.6 }) } } },
    rttSend: new RttSend(m => sent.push(m)),
  });
  for (const current of [{ deviceId: 'a', rttMs: 12 }, { deviceId: 'b', rttMs: 0 }, null]) {
    phone.active = { link: { current } };
    ping({ deviceId: 'desk', rttMs: 9 });
  }
  assert.deepEqual(sent, [12, 0, null].map(phone => ({ id: 'desk', client: 9, phone, lane: 5 })));
});
