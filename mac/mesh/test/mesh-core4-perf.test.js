// TwinDesk — GPL-3.0, see LICENSE.
'use strict';

const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { test } = require('node:test');
const { Route } = require('../../../shared/hub-route');
const { Mesh } = require('../../../shared/mesh');
const P = require('../../../shared/protocol');
const { Clip } = require('../clipboard');
const { PhoneDir, PhoneSet } = require('../phones');
const { Session } = require('../session');

test('input checks follow the route without building a view and both phone lists share one snapshot', () => {
  const hub = { sessions: new Map(), bus: { onPeer() {} }, route: pick => new Route(hub, pick) };
  const link = new PhoneDir(hub);
  const set = new PhoneSet({
    hub, link, discovery: { list: () => [] }, pairing: { list: () => [] },
    make: () => ({ phone: Object.assign(new EventEmitter(), { view: {} }), bridge: { state: 'ready', via: 'usb' } }),
  });
  const pad = new Session('pad');
  pad.ctx = { authed: true, os: P.OS.IOS, name: 'Tablet', ice: {}, ws: { readyState: 1 } };
  hub.sessions.set(pad.id, pad);
  link.emit('client', { deviceId: pad.id, os: pad.ctx.os });
  set.first.phone.info = { platform: 'iPad', display: { width: 1024 } };
  let reads = 0;
  pad.displayName = () => { reads++; return pad.ctx.name; };
  assert.ok(set.drives('pad') && set.drives() && set.connected);
  assert.equal(reads, 0);
  const view = set.view;
  assert.equal(reads, 2); // active connection and one shared snapshot for nearby and phones
  assert.equal(view.nearby[0].name, 'Tablet');
  assert.deepEqual(view.phones, [{ id: 'pad', name: 'Tablet', usb: true, state: 'ready', via: 'usb', ...set.first.phone.info }]);
  set.first.link.route.drop('pad');
  assert.equal(set.drives('pad'), false);
  assert.deepEqual(set.view.phones, []);
  pad.ctx.name = 'Renamed';
  set.first.link.route.refresh();
  assert.equal(set.view.phones[0].name, 'Renamed');
});

test('outgoing clipboard counts UTF-8 once and rejects a byte beyond either limit', async t => {
  const sent = [];
  const mesh = new Mesh({ selfId: 'mac' });
  mesh.addPeer({ id: 'peer', name: 'Phone', mesh: true, send: m => { sent.push(m); return true; } });
  const bus = Object.assign(new EventEmitter(), { connectedIds: () => ['peer'], onPeer() {} });
  const helper = Object.assign(new EventEmitter(), {
    running: true, request: async () => ({ changeCount: 1, remote: false, concealed: false }),
  });
  const settings = { clipboard: { enabled: true, send: true, maxKB: 512, historySize: 20, skipConcealed: true } };
  const limit = '🙂'.repeat(P.CLIP_MAX_BYTES / 4);
  let text = limit;
  const clip = new Clip({ bus, mesh, helper, getSettings: () => settings, clipboard: { readText: () => text } });
  t.after(() => clip.away.destroy());
  const bytes = t.mock.method(Buffer, 'byteLength');
  await clip.sendIfChanged('instant');
  assert.equal(bytes.mock.calls.filter(c => c.arguments[0] === limit).length, 1);
  assert.equal(sent[0].text, limit);
  assert.equal(clip.history[0].size, P.CLIP_MAX_BYTES);
  // Capture the expected size refusals so local-check doesn't mistake them for skipped tests.
  const refusals = t.mock.method(console, 'log', () => {});
  text = limit + 'a';
  await clip.sendIfChanged('instant');
  settings.clipboard.maxKB = 1;
  text = '🙂'.repeat(256) + 'a';
  await clip.sendIfChanged('instant');
  assert.equal(refusals.mock.callCount(), 2);
  assert.equal(sent.length, 1);
  assert.equal(clip.history.length, 1);
});
