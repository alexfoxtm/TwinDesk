// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// mac/audio.js in Direct mode: peer.js delivers a message from a socket that is no longer
// server.current. Its sound messages must change nothing: not what the peer accepts, the speakers,
// the receive, or what the sound window gets. The same messages from server.current still apply.
// Run: node mac/test/audio-replaced-socket.js
'use strict';

const assert = require('assert');
const Module = require('module');
const { EventEmitter } = require('events');

const wins = [];
class FakeWin extends EventEmitter {
  constructor() {
    super();
    this.sent = [];
    this.webContents = Object.assign(new EventEmitter(), { send: (ch, m) => this.sent.push([ch, m]) });
    wins.push(this);
  }
  loadFile() { return Promise.resolve(); }
  isDestroyed() { return false; }
  destroy() {}
}
const load = Module._load;
Module._load = function (id, ...args) {
  if (id === 'electron') return { BrowserWindow: FakeWin, ipcMain: new EventEmitter() };
  return load.call(this, id, ...args);
};
const { Audio } = require('../audio.js');
Module._load = load;

const tick = () => new Promise((r) => setImmediate(r));
const copy = (v) => JSON.parse(JSON.stringify(v));

function fixture({ server = new EventEmitter(), meshHub = null } = {}) {
  if (!('current' in server)) server.current = { deviceId: 'peer', ice: null };
  server.out = [];
  server.sendToClient = (m) => server.out.push(m);
  const stream = Object.assign(new EventEmitter(), { audio: { on: false } });
  const captures = [];
  const hub = { error: '', acquire: async (n) => { captures.push(n); return true; }, release() {}, applyMute() {} };
  const settings = { audio: { send: true, receive: true, muteLocal: false, volume: 1, routes: {} } };
  const a = new Audio({ server, hub, stream, getSettings: () => settings, meshHub });
  const first = wins.length;
  // Everything a sound message can change.
  const state = () => copy({
    accepts: a.peerAccepts, sending: a.sending, receiving: a.receiving, captures,
    routes: settings.audio.routes, sync: a.routes.sync, remote: a.routes.remote,
    out: server.out, windows: wins.slice(first).map((w) => w.sent),
  });
  return { a, server, settings, state };
}

const POLICY = ['audio.policy', { accept: true }];
const ROUTE = ['audio.route', { outs: [{ id: 'spk', vol: 0.5 }], sync: 200 }];
const OUTS = ['audio.outs', { outs: [{ id: 'far', name: 'Far' }], route: [{ id: 'far', vol: 1 }], lat: 5 }];
const OFFER = ['audio.offer', { dir: 'w2m', session: 9, sdp: 'replaced' }];
const STOP = ['audio.stop', { dir: 'w2m' }];
const ANSWER = ['audio.answer', { dir: 'm2w', session: 1, sdp: 'a' }];
const ICE = ['audio.ice', { dir: 'm2w', session: 1, candidate: 'c' }];
const ALL = [POLICY, ROUTE, OUTS, OFFER, STOP, ANSWER, ICE];

(async () => {
  // Same device id on both: only the socket's own context tells them apart.
  const replaced = { deviceId: 'peer', ice: null };

  // Nothing playing yet: each message, and the same one again, changes nothing and opens no window.
  for (const [t, m] of ALL) {
    const { server, state } = fixture();
    server.emit('client');
    await tick();
    const before = state();
    for (const turn of ['first', 'second']) {
      server.emit(`t:${t}`, m, replaced);
      await tick();
      assert.deepStrictEqual(state(), before, `${t} from a replaced socket, ${turn} time`);
    }
  }

  // Sound running both ways with the live peer, through the same handlers.
  const { a, server, settings, state } = fixture();
  const live = (t, m) => server.emit(`t:${t}`, m, server.current);
  server.emit('client');
  assert.strictEqual(a.peerAccepts, false);
  live(...POLICY);
  await tick();
  assert.strictEqual(a.peerAccepts, true, 'the live peer’s policy applies');
  assert.ok(a.sending, 'and this Mac’s sound starts');
  live('audio.offer', { dir: 'w2m', session: 7, sdp: 'live' });
  await tick();
  assert.strictEqual(a.receiving && a.receiving.session, 7, 'the live peer’s offer is taken');
  live('audio.route', { outs: [{ id: 'desk', vol: 1 }] });
  live('audio.outs', { outs: [{ id: 'tv', name: 'TV' }], route: [], lat: 0 });
  assert.deepStrictEqual(settings.audio.routes, { peer: [{ id: 'desk', vol: 1 }] });
  assert.strictEqual(a.routes.remote.outs[0].id, 'tv');

  const before = state();
  for (const turn of ['first', 'second']) {
    for (const [t, m] of [['audio.policy', { accept: false }], ...ALL]) {
      server.emit(`t:${t}`, m, replaced);
      await tick();
      assert.deepStrictEqual(state(), before, `${t} from a replaced socket while sound runs, ${turn} time`);
    }
  }

  const win = wins[wins.length - 1];
  const remote = () => win.sent.filter(([ch]) => ch === 'remote').length;
  live(...ANSWER);
  live(...ICE);
  assert.strictEqual(remote(), 2, 'the live peer’s answer and ice reach the window');
  live(...STOP);
  assert.strictEqual(a.receiving, null, 'the live peer’s stop ends the receive');
  clearTimeout(a.dropTimer);

  // With a mesh hub `current` is a new object on every read (shared/hub-route.js viewOf), so the same
  // device's message never is that object: it still applies. This is the getter's shape, not a mesh run.
  {
    const route = new EventEmitter();
    Object.defineProperty(route, 'current', { get: () => ({ deviceId: 'peer', ice: null }) });
    const mesh = fixture({ server: route, meshHub: { consent: null, setAudioSticky() {} } });
    route.emit('client');
    route.emit('t:audio.policy', { accept: true }, route.current);
    await tick();
    assert.strictEqual(mesh.a.peerAccepts, true, 'a mesh route’s message is not dropped by identity');
  }

  console.log('audio-replaced-socket: passed');
})().catch((e) => { console.error(e); process.exit(1); });
