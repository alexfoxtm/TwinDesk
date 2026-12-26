// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Run: node shared/test/connection-doctor-session.js
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { EventEmitter } = require('node:events');
const { mock } = require('node:test');
const { mount } = require('./connection-doctor.js');

const root = path.resolve(__dirname, '../..');
const desktops = ['mac', 'mac/mesh'];

function preload(dir, ipcRenderer) {
  let api;
  const filename = path.join(root, dir, 'preload-control.js');
  const electron = {
    ipcRenderer,
    contextBridge: { exposeInMainWorld(name, value) { if (name === 'macshare') api = value; } },
  };
  vm.runInNewContext(fs.readFileSync(filename, 'utf8'), {
    require(name) {
      assert.equal(name, 'electron');
      return electron;
    },
  }, { filename });
  assert.equal(typeof api?.sessionCheck, 'function', dir + ' exposes Check in its control window');
  return api;
}

class Socket extends EventEmitter {
  constructor() {
    super();
    this.readyState = 1;
    this.address = '192.168.1.23';
    this.sent = [];
  }

  send(data) {
    const ping = JSON.parse(data);
    assert.equal(ping.t, 'ping');
    this.sent.push(ping);
    if (this.hold) return;
    queueMicrotask(() => this.echo(ping));
  }

  echo(ping) {
    this.emit('message', Buffer.from(JSON.stringify({ t: 'pong', ts: ping.ts })), false);
  }
}

async function main() {
  const answers = new Map();
  const ipcMain = { handle: (name, fn) => answers.set(name, fn), on: (name, fn) => answers.set(name, fn) };
  const controlURL = 'file:///control.html';
  const win = { webContents: { mainFrame: { url: controlURL } }, isDestroyed: () => false };
  const event = { sender: win.webContents, senderFrame: win.webContents.mainFrame };
  const ipcRenderer = {
    invoke: async (name, req) => answers.get(name)(event, req),
    send: (name, req) => answers.get(name)(event, req),
  };
  const apis = desktops.map(dir => preload(dir, ipcRenderer));

  const { directSession, meshSession, registerSessionCheck } = require('../connection-doctor-session.js');
  const { RelayHost } = require('../relay.js');
  const ws = new Socket();
  let current = ws;
  let peer = { id: 'chosen', os: 'android' };
  const direct = { get current() { return { deviceId: peer.id }; }, outbound: () => current };
  const hub = { get selected() { return { id: peer.id, outbound: () => current }; } };
  let getSession = () => directSession(direct);
  registerSessionCheck(ipcMain, () => win, () => getSession(), controlURL);
  const budget = 8 * 1024 * 1024;
  let token = 100;
  const click = (api, kind, id = 'chosen', timeoutMs = kind === 'rtt' ? 5000 : 8000) => api.sessionCheck({
    id, kind, token: ++token, timeoutMs, maxBytes: budget,
  });
  const flush = () => new Promise(resolve => setImmediate(resolve));
  const link = { state: 'connected' };
  const state = () => ({ link, client: peer, session: peer, peerSession: peer, doctorRoute: getSession().route });

  // Exercise the existing card through each real preload with the appropriate selected-session adapter.
  assert.equal(ws.sent.length, 0);
  let card;
  for (const [i, api] of apis.entries()) {
    const [platform, mode] = desktops[i].split('/');
    getSession = mode === 'mesh' ? () => meshSession(hub) : () => directSession(direct);
    card = mount(platform, {}, api);
    card.card.update(state());
    card.toggle();
    const count = ws.sent.length;
    assert.equal(card.visible('Session check'), true);
    assert.equal(card.press('Measure'), false);
    assert.equal(ws.sent.length, count);
    assert.equal(card.press('Check'), true);
    await flush();
    assert.match(card.hint('Session check'), /^Round-trip time \d+ ms$/);
    assert.equal(card.hint('Route'), 'Local network');
    assert.equal(ws.sent.length, count + 1);
  }
  assert.equal(card.press('Measure'), true);
  await flush();
  assert.match(card.hint('Speed sample, at most 8 MiB'), /^[\d.]+ Mb\/s$/);
  const frames = ws.sent.slice(apis.length);
  const total = frames.reduce((sum, ping) => sum + 2 * Buffer.byteLength(JSON.stringify(ping)), 0);
  assert.ok(total > 0 && total <= budget);

  // A stale selection, or the same selection now on Bluetooth or the relay, must send no sample.
  for (const route of ['ble', 'relay']) {
    ws.transport = route === 'ble' ? 'ble' : 'ip';
    if (route === 'relay') RelayHost.addrs.add(ws.address);
    const count = ws.sent.length;
    card.card.update(state());
    assert.equal(card.press('Measure'), false);
    assert.equal((await click(apis[0], 'sample')).error, true);
    assert.equal((await click(apis[0], 'rtt', 'other')).error, true);
    assert.equal(ws.sent.length, count);
    assert.equal((await click(apis[0], 'rtt')).route, route);
  }

  RelayHost.addrs.delete(ws.address);
  await click(apis[0], 'rtt');
  ws.hold = true;
  const inFlight = click(apis[0], 'sample');
  current = new Socket();
  const count = ws.sent.length;
  ws.echo(ws.sent.at(-1));
  assert.equal((await inFlight).error, true);
  assert.equal(ws.sent.length, count);
  assert.equal(current.sent.length, 0);
  assert.equal(ws.listenerCount('message'), 0);

  current.hold = true;
  assert.equal((await click(apis[0], 'rtt', peer.id, 10)).timeout, true);
  assert.equal(current.listenerCount('message'), 0);

  card.card.update(state());
  assert.equal(card.press('Check'), true);
  peer = { ...peer, id: 'replacement' };
  card.card.update(state());
  await flush();
  assert.equal(current.listenerCount('message'), 0, 'selecting another device cancels IPC');
  assert.equal(card.hint('Session check'), 'Not checked yet');

  // A window that asks for a minute still stops at the 8 s cap. A raised cap would miss this bound.
  current.hold = false;
  assert.equal((await click(apis[0], 'rtt', peer.id)).route, 'lan');
  current.hold = true;
  mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.now() });
  try {
    const started = Date.now();
    const sample = click(apis[0], 'sample', peer.id, 60000);
    mock.timers.tick(7999);
    assert.equal(current.listenerCount('message'), 1, 'still waiting just before the cap');
    mock.timers.tick(1);
    const stopped = await Promise.race([sample, flush()]);
    assert.ok(stopped, 'sample stopped at the cap');
    const took = Date.now() - started;
    assert.equal(stopped.timeout, true);
    assert.ok(took >= 7000 && took < 9500, `sample stop took ${took} ms`);
    assert.equal(current.listenerCount('message'), 0);
  } finally { mock.timers.reset(); }
}

main().then(() => console.log('connection-doctor-session: ok'), (err) => {
  console.error(err);
  process.exitCode = 1;
});
