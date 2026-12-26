// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Run: node shared/test/sound-mesh.test.js
'use strict';

const assert = require('assert');
const { sendsTo, mixOf } = require('../sound-mesh.js');
const { consent } = require('../consent.js');

function fakeHub(ids) {
  const peers = ids.map((id) => ({ id, peerOs: 'win', connected: true, displayName: () => id }));
  return { device: { id: 'self', name: 'Mac' }, sessions: { list: () => peers }, selectedId: ids[0] };
}

// The selected device uses settings.audio. Other devices use their own pairs.
{
  const hub = fakeHub(['selected', 'other']);
  const settings = { audio: { send: false, receive: true }, pairSync: { other: { audio: { out: true, in: false } } } };
  hub.consent = consent({ features: { audio: { out: ['audio', 'send'], in: ['audio', 'receive'] } },
    settings: () => settings, selectedId: () => hub.selectedId });
  assert.strictEqual(sendsTo(hub, settings, 'selected'), false);
  assert.strictEqual(sendsTo(hub, settings, 'other'), true);
  const remote = { id: 'speaker' };
  assert.deepStrictEqual(mixOf(hub, settings, 'other', 'win', { remote }),
    { os: 'win', sendOn: true, recvOn: false, remote, local: null });
}

// Without per-device consent the send switch still obeys the graph's six-device limit.
{
  const ids = Array.from({ length: 8 }, (_, i) => 'd' + i);
  const hub = fakeHub(ids);
  const settings = { audio: { send: true } };
  assert.deepStrictEqual(ids.filter((id) => sendsTo(hub, settings, id)), ids.slice(0, 6));
  assert.deepStrictEqual(mixOf(hub, settings, 'd0', 'linux', {}),
    { os: 'linux', sendOn: true, recvOn: false, remote: null, local: null });
}

console.log('sound-mesh: all passed');
