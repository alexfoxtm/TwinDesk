// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/devctl-mesh.js: a DevCtl per device, one DevLocal. A device that isn't selected can ring this
// computer; another device going doesn't stop that ring, the device that rang going does; Overview shows
// the selected device's state. On the facade only the selected device was answered (#313).
// Run: node shared/test/devctl-mesh.test.js
'use strict';

const assert = require('assert');
const { mock } = require('node:test');
const { EventEmitter } = require('events');
const { DevCtl } = require('../devctl.js');
const { devCtlSet, onHub } = require('../devctl-mesh.js');
const { Route } = require('../hub-route.js');

function fakeLink(id) {
  const e = new EventEmitter();
  e.sent = [];
  e.current = { deviceId: id, name: 'Dev-' + id, os: 'win' };
  return { on: (ev, fn) => e.on(ev, fn), send: (m) => { e.sent.push(m); return true; }, get current() { return e.current; }, e };
}

const local = {
  did: [], stops: 0, ringStops: 0, ringFrom: '',
  can: () => ({ ring: true, ringStop: true }),
  state: async () => ({ ringing: false }),
  do: async (m) => { local.did.push(m.do); },
  stopRing() { local.ringStops++; },
  stop() { local.stops++; },
};

async function main() {
  const flush = () => new Promise((resolve) => setImmediate(resolve));
  mock.timers.enable({ apis: ['setTimeout'] });
  const links = {};
  let selected = 'A';
  const set = devCtlSet({
    selectedId: () => selected, local,
    make: (id) => new DevCtl({ link: (links[id] = fakeLink(id)), local, sharedLocal: true, version: '3.2.1', watching: () => false }),
  });
  set.ensure('A');
  set.ensure('B');
  set.ensure('A');
  assert.strictEqual(set.byId.size, 2, 'one each, made once');
  for (const id of ['A', 'B']) links[id].e.emit('welcome', {});
  await flush();
  assert.ok(links.B.e.sent.some((m) => m.t === 'dev.state'), 'B, not selected, is told this computer’s state');

  // B rings this computer while A is selected.
  links.B.e.emit('dev.do', { do: 'ring' });
  await flush();
  assert.deepStrictEqual(local.did, ['ring'], 'B’s dev.do reached this computer');
  assert.strictEqual(local.ringFrom, 'Dev-B');
  // A goes: B's ring goes on. B goes: it stops.
  links.A.e.emit('closed');
  assert.strictEqual(local.stops, 0, 'another device going doesn’t stop B’s ring');
  links.B.e.emit('closed');
  assert.strictEqual(local.stops, 0, 'the shared sampler is not shut down');
  assert.strictEqual(local.ringStops, 1, 'the ring the departing device started stops');

  // Overview: the selected device's state.
  links.A.e.emit('welcome', {});
  links.A.e.emit('dev.state', { can: { ring: true }, volume: 0.5 });
  links.B.e.emit('welcome', {});
  links.B.e.emit('dev.state', { can: { lock: true }, volume: 0.2 });
  assert.strictEqual(set.view.volume, 0.5, 'A’s');
  selected = 'B';
  assert.strictEqual(set.view.volume, 0.2, 'now B’s');
  await set.do({ do: 'lock' });
  assert.ok(links.B.e.sent.some((m) => m.t === 'dev.do' && m.do === 'lock'), 'Overview’s buttons go to the selected device');
  assert.ok(!links.A.e.sent.some((m) => m.t === 'dev.do'));
  // The ring stopping by itself: every device is told.
  const before = links.A.e.sent.length + links.B.e.sent.length;
  local.onStop();
  await flush();
  assert.ok(links.A.e.sent.length + links.B.e.sent.length >= before + 2, 'both told');
  set.stop();

  // The scoped link exposes metadata only. A mutual pair sends on the guest link
  // while the host socket can still deliver state and commands.
  const host = { readyState: 1 };
  const sent = [];
  const session = {
    id: 'P', connected: true, displayName: () => 'Phone', status: {}, peerOs: 'android',
    hostUp: true, ctx: { ws: host, authed: true },
    linkUp: true, link: { ws: { readyState: 1 }, authed: true },
    send(m) { sent.push(m); return true; },
  };
  const hub = new EventEmitter();
  hub.selectedId = session.id;
  hub.sessions = new Map([[session.id, session]]);
  hub._connectedIds = () => [session.id];
  const route = new Route(hub, () => session.id);
  route.refresh();
  hub.scoped = (id) => ({
    id, send: (m) => route.send(m),
    on: (t, fn) => route.on(t === 'welcome' ? 'client' : t === 'closed' ? t : 't:' + t, fn),
  });
  const mesh = onHub(hub, { local, make: (link) => new DevCtl({ link, local, sharedLocal: true, watching: () => true }) });
  route.deliver({ t: 'dev.state', battery: 42, asks: 1 }, host);
  route.deliver({ t: 'dev.do', do: 'ring' }, host);
  await flush();
  assert.strictEqual(mesh.view?.battery, 42);
  assert.strictEqual(local.ringFrom, 'Phone');
  assert.strictEqual(sent.length, 2);
  const old = session.link.ws;
  let finish;
  local.state = () => new Promise((resolve) => { finish = resolve; });
  route.deliver({ t: 'dev.state', battery: 43, asks: 1, ask: true }, old);
  session.link.ws = { readyState: 1 };
  local.state = async () => ({ battery: 49 });
  route.deliver({ t: 'dev.state', battery: 12 }, old);
  route.deliver({ t: 'dev.do', do: 'lock' }, old);
  mesh.look();
  finish({ battery: 61 });
  await flush();
  assert.strictEqual(mesh.view.battery, 43);
  assert.deepStrictEqual(local.did, ['ring', 'ring']);
  assert.strictEqual(mesh.selected.polls, false, 'the old demand expired on handoff');
  assert.deepStrictEqual(sent.slice(2).map((m) => [m.battery, m.ask]), [[49, true]]);
  mesh.stop();
  mock.timers.tick(300); // drain both delayed ring replies after teardown
  mock.timers.reset();
  console.log('devctl-mesh: ok');
}

main().catch((e) => { console.error(e); process.exit(1); });
