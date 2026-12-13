// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/mesh-control-api.js createMeshControlApi: the Local API's /v1/pair, /v1/audio and /v1/kvm in
// Multi-device, for every device of the mesh by its id. A switch changes as it does in the Multi-device
// tab's matrix: the selected device's through syncAction (the window's SYNC_ACTIONS), any other
// device's through consent.set (saved and told to it). The loopback server wants the key on every route.
// Run with: node shared/test/mesh-control-api.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { createMeshControlApi } = require('../mesh-control-api.js');
const { consent } = require('../consent.js');
const { LocalApi } = require('../localapi.js');
const { FEATURES } = require('../../mac/pairsync.js');

const settings = {
  clipboard: { send: true, receive: false }, notifs: {}, audio: { send: false, receive: true, micSend: false, volume: 0.5 },
  kvm: { driveOther: true, beDriven: false }, terminal: {}, files: { acceptDrops: true }, apps: {}, papps: {}, pairSync: {},
};
const hub = { selectedId: 'A' };
const sent = []; // pair.sync told to the other device
const c = consent({ features: FEATURES, settings: () => settings, selectedId: () => hub.selectedId, send: (id, m) => sent.push([id, m]), save: () => {} });
const synced = []; // the selected device's switches, through the window's action
const audio = []; // this computer's sound switches
const kvm = { mode: 'home', partner: null };
const api = createMeshControlApi({
  hub, consent: () => c, features: FEATURES,
  syncAction: (f, dir, on) => { const [sec, key] = FEATURES[f][dir]; settings[sec][key] = on; synced.push([f, dir, on]); },
  settings: () => settings, setAudio: (p) => { Object.assign(settings.audio, p); audio.push(p); },
  kvm: () => kvm, knownIds: () => ['S', 'A', 'B', 'C'], selfId: 'S',
});

function call(port, method, p, { headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method, path: p, headers }, (res) => {
      let s = '';
      res.on('data', (chunk) => { s += chunk; });
      res.on('end', () => resolve({ code: res.statusCode, body: s ? JSON.parse(s) : null }));
    });
    req.on('error', reject);
    if (body !== undefined) req.write(body);
    req.end();
  });
}

(async () => {
  // GET /v1/pair: every device except this one; the selected device from the settings, another from its pair.
  const pairs = api.pair.get();
  assert.deepStrictEqual(Object.keys(pairs), ['A', 'B', 'C'], 'not this Mac');
  assert.deepStrictEqual(pairs.B.clipboard, { out: true, in: false });
  assert.ok(!('rezume' in pairs.B) && !('mic' in pairs.B), 'only the Multi-device tab’s switches');
  assert.deepStrictEqual(Object.keys(pairs.B.audio), ['out', 'in']);
  assert.deepStrictEqual(pairs.B.files, { in: true }, 'files has one way');

  // POST /v1/pair: the selected device through syncAction, another through consent (saved and told).
  const r = api.pair.post({ id: 'A', feature: 'clipboard', dir: 'out', on: false });
  assert.strictEqual(r.ok, true);
  assert.deepStrictEqual(synced.pop(), ['clipboard', 'out', false]);
  assert.strictEqual(settings.clipboard.send, false, 'the settings, as the tab');
  assert.strictEqual(sent.length, 0);
  const b = api.pair.post({ id: 'B', feature: 'clipboard', dir: 'in', on: true });
  assert.strictEqual(b.ok, true);
  assert.deepStrictEqual(settings.pairSync.B.clipboard, { in: true });
  assert.deepStrictEqual(sent.pop(), ['B', { t: 'pair.sync', feature: 'clipboard', dir: 'in', on: true }]);
  assert.strictEqual(b.body.clipboard.in, true);
  assert.strictEqual(api.pair.post({ id: 'Z', feature: 'clipboard', dir: 'out', on: true }).error, 'unknown device');
  assert.strictEqual(api.pair.post({ id: 'B', feature: 'files', dir: 'out', on: true }).error, 'dir and on');

  // GET/POST /v1/audio: this computer's sound, and each device's pair.
  const a = api.audio.get();
  assert.strictEqual(a.volume, 0.5);
  assert.deepStrictEqual(a.peers.B, { out: false, in: false }, 'sound for another device is off until it has a pair');
  const ap = api.audio.post({ micSend: true, peers: { B: { out: true } } });
  assert.strictEqual(ap.ok, true);
  assert.deepStrictEqual(audio.pop(), { micSend: true });
  assert.deepStrictEqual(settings.pairSync.B.audio, { out: true });
  assert.deepStrictEqual(sent.pop(), ['B', { t: 'pair.sync', feature: 'audio', dir: 'out', on: true }]);
  assert.strictEqual(api.audio.post({ volume: 2 }).error, 'volume');
  assert.strictEqual(api.audio.post({ peers: { Z: { out: true } } }).error, 'unknown device');

  // GET /v1/kvm: where the keyboard and mouse are.
  assert.deepStrictEqual(api.kvm.get(), { mode: 'home', partner: null, selected: 'A' });
  kvm.mode = 'driving'; kvm.partner = 'B';
  assert.deepStrictEqual(api.kvm.get(), { mode: 'driving', partner: 'B', selected: 'A' });

  // The loopback server: the key on every route, and the same two ways a switch changes.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-mesh-api-'));
  const server = new LocalApi({ dir, actions: { status: () => ({ connected: true, device: 'B' }), send: () => null, clipboard: () => {}, control: api } });
  try {
    await server.start();
    const key = JSON.parse(fs.readFileSync(server.file, 'utf8')).key;
    const auth = { authorization: `Bearer ${key}` };
    const json = { ...auth, 'content-type': 'application/json' };
    for (const p of ['/v1/pair', '/v1/audio', '/v1/kvm']) assert.strictEqual((await call(server.port, 'GET', p)).code, 401, p);
    assert.strictEqual((await call(server.port, 'GET', '/v1/pair', { headers: auth })).code, 200);
    assert.strictEqual((await call(server.port, 'GET', '/v1/audio', { headers: auth })).code, 200);
    assert.strictEqual((await call(server.port, 'GET', '/v1/kvm', { headers: auth })).code, 200);
    synced.length = 0;
    assert.strictEqual((await call(server.port, 'POST', '/v1/pair', { headers: json, body: JSON.stringify({ id: 'A', feature: 'cursor', dir: 'out', on: true }) })).code, 200);
    assert.deepStrictEqual(synced.pop(), ['cursor', 'out', true], 'the selected device’s action');
    assert.strictEqual((await call(server.port, 'POST', '/v1/pair', { headers: json, body: JSON.stringify({ id: 'C', feature: 'cursor', dir: 'in', on: true }) })).code, 200);
    assert.deepStrictEqual(sent.pop(), ['C', { t: 'pair.sync', feature: 'cursor', dir: 'in', on: true }], 'another device’s pair');
    assert.strictEqual((await call(server.port, 'POST', '/v1/pair', { headers: json, body: JSON.stringify({ id: 'Z', feature: 'cursor', dir: 'out', on: true }) })).code, 400);
    assert.strictEqual((await call(server.port, 'POST', '/v1/audio', { headers: json, body: JSON.stringify({ peers: { Z: { out: true } } }) })).code, 400);
  } finally {
    await server.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
  console.log('mesh-control-api: ok');
})().catch((e) => { console.error(e); process.exit(1); });
