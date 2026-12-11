// A hub message that arrives before Calls, Messages, Photos or Files is built
// still reaches the handler that page registers while building. Where
// ensureAllBuilt is absent (Windows, Linux, Multi-device) the dispatch is the
// same one a registered page already had.
// Run: node --test shared/test/ui-hub.js
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');

const source = fs.readFileSync(path.join(__dirname, '..', 'ui-hub.js'), 'utf8');

function boot(UI) {
  const window = {};
  vm.runInNewContext(source, { UI, window, console });
  return UI;
}

test('a hub message before any page is built still reaches that page', () => {
  const hubs = [];
  const got = [];
  const UI = {
    api: { onHub(fn) { hubs.push(fn); } },
    ensureAllBuilt() {
      got.push('build');
      if (UI.built) return;
      UI.built = true;
      UI.hubOn('call', (m) => got.push(m.n));
    },
  };
  boot(UI);
  assert.equal(hubs.length, 1, 'the listener is installed at load, before a page exists');
  hubs[0]({ t: 'call', n: 1 });
  assert.deepEqual(got, ['build', 1]);
  hubs[0]({ t: 'call', n: 2 });
  assert.deepEqual(got, ['build', 1, 'build', 2]);
});

test('without ensureAllBuilt a registered page still gets the message and nothing is built', () => {
  let hub = null;
  const got = [];
  const UI = {
    api: { onHub(fn) { hub = fn; } },
  };
  boot(UI);
  UI.hubOn('call', (m) => got.push(m.n));
  hub({ t: 'call', n: 7 });
  assert.deepEqual(got, [7]);
  hub({ t: 'other', n: 8 });
  assert.deepEqual(got, [7], 'another type is not delivered here');
});

// Use the production mesh view so a tunnel cannot be relabelled by LAN adapter detection.
const { viewOf } = require('../hub-route.js');

const statusSerializers = ['mac/main.js', 'mac/mesh/main.js'].flatMap((file) =>
  fs.readFileSync(path.join(__dirname, '../..', file), 'utf8').split('\n')
    .filter((line) => line.trim().startsWith('state.client = c ?')));

function statusViews(client, socket) {
  return statusSerializers.map((line) =>
    vm.runInNewContext(line + '; state.client', { c: client, peer: { outbound: () => socket }, state: {} }));
}

function session(ctx, extra = {}) {
  return {
    id: 'phone', hostUp: true, linkUp: false, ctx,
    displayName: () => 'Galaxy', peerOs: 'android', role: 'guest',
    transport: 'ip', status: {}, lastRx: 0,
    outbound: () => ctx.ws,
    ...extra,
  };
}

test('an engine-witnessed primary mesh socket reports TwinDesk Network throughout the status UI', () => {
  const UI = boot({ api: {} });
  const ws = { readyState: 1 };
  const ctx = { authed: true, ws, embeddedPeer: 'engine-witness', transport: 'embedded-tailnet', address: '127.0.0.1' };
  const view = viewOf(session(ctx));
  assert.equal(view.transport, 'ip', 'routing retains the established transport value');
  assert.equal(view.embeddedPeer, true);
  assert.equal(view.conn, ws);
  // A notification click's pairing lifetime reaches the per-phone view the click handler reads.
  assert.equal(viewOf(session(ctx, { pairId: 'pair-phone' })).pairId, 'pair-phone');
  assert.equal(view.pairId, '', 'an unpaired view carries no invented pairing');
  assert.equal(statusSerializers.length, 3, 'Direct visible/headless and Multi-device publish this status');
  for (const published of statusViews(view, ws)) {
    assert.equal(published.embedded, true);
    assert.equal(published.transport, 'ip');
    assert.equal(UI.via({ client: published, net: { lan: 'Ethernet', state: 'joined', kind: 'hotspot', onGroup: true } }), 'TwinDesk Network');
  }
  for (const published of statusViews(ctx, ws)) {
    assert.equal(published.embedded, true, 'Direct publishes its engine-witnessed primary context');
    assert.equal(UI.via({ client: published, net: { lan: 'Ethernet' } }), 'TwinDesk Network');
  }
});

test('an old witness never identifies a replacement route and ordinary transport labels stay usable', () => {
  const UI = boot({ api: {} });
  const ws = { readyState: 1 };
  const other = { readyState: 1 };
  const ctx = { authed: true, ws, embeddedPeer: 'old-witness', address: '127.0.0.1' };
  for (const current of [
    session(ctx, { outbound: () => other }),
    session(ctx, { linkUp: true, link: { pairing: { address: '192.0.2.1' } }, outbound: () => other }),
  ]) {
    const view = viewOf(current);
    assert.equal(view.transport, 'ip');
    assert.equal(view.embeddedPeer, undefined);
    for (const published of statusViews(view, other)) {
      assert.equal(published.embedded, false);
      assert.equal(UI.via({ client: published, net: { lan: 'Ethernet' } }), 'Ethernet');
    }
  }
  assert.equal(UI.via({ client: { transport: 'ip' }, net: { lan: 'Ethernet' } }), 'Ethernet');
  assert.equal(UI.via({ client: { transport: 'ip' }, net: { lan: 'Wi-Fi' } }), 'Wi-Fi');
  assert.equal(UI.via({ client: { transport: 'ble' }, net: { lan: 'Ethernet' } }), 'Bluetooth');
  assert.equal(UI.via({ client: { transport: 'ip' }, net: { state: 'joined', onGroup: true, why: ['user'] } }), 'Wi-Fi Direct');
  assert.equal(UI.via({ client: null, net: {} }), 'Wi-Fi');
});
