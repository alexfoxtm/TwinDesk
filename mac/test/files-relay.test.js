// TwinDesk — GPL-3.0, see LICENSE.
'use strict';

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const Module = require('node:module');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { OS, T } = require('../../shared/protocol.js');
const { Hub } = require('../mesh/hub');

const load = Module._load;
const electron = { shell: { showItemInFolder: assert.fail }, app: {} };
Module._load = function (id, ...args) {
  return id === 'electron' ? electron : load.call(this, id, ...args);
};
const { FilesRelay } = require('../mesh/files-relay');
const { Drop } = require('../drop');
const { Peer } = require('../mesh/peer');
test.after(() => { Module._load = load; });

const content = Buffer.from('photo from Share Sheet');
const checksum = crypto.createHash('sha256').update(content).digest('hex');
const offer = { t: T.FILE_OFFER, id: 'file-1', batch: 'batch-1', index: 0, count: 1, name: 'photo.jpg', drop: 'send', size: content.length, to: 'target' };
const socket = () => ({ readyState: 1, OPEN: 1, bufferedAmount: 0 });
async function until(read) {
  const end = Date.now() + 2000;
  while (Date.now() < end) {
    const value = read();
    if (value) return value;
    await new Promise(resolve => setTimeout(resolve, 5));
  }
  assert.fail('timed out waiting for transfer');
}

function setup(t, transport, realReceiver = false) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'td-relay-test-'));
  const settings = { files: { acceptDrops: true } };
  const sent = [];
  const host = Object.assign(new EventEmitter(), {
    https: new EventEmitter(),
    clients: new Map(),
    socketFor: c => c.ws,
    setPrimary() {},
    send(c, m) { sent.push({ id: c.deviceId, ws: c.ws, m }); return true; },
  });
  const links = Object.assign(new EventEmitter(), { list: () => [], bindServer() {} });
  const hub = new Hub({ device: { id: 'mac' }, links, mesh: null, server: host });
  const relay = new FilesRelay(hub, () => settings, root);
  hub.filesRelay = relay;
  const connect = (id, os, tr = 'ip') => {
    const c = { authed: true, deviceId: id, name: id, os, transport: tr, ws: socket(), ...(tr === 'embedded-tailnet' ? { embeddedPeer: 'verified-node' } : {}) };
    host.clients.set(id, c);
    host.emit('client', c);
    return c;
  };
  const target = connect('target', OS.MAC);
  const receiverFolder = fs.mkdtempSync(path.join(os.tmpdir(), 'td-relay-received-'));
  if (realReceiver) {
    const remoteHost = Object.assign(new EventEmitter(), {
      https: new EventEmitter(), clients: new Map(), socketFor: c => c.ws, setPrimary() {},
      send(c, m) {
        if (c === remote) queueMicrotask(() => host.emit('message', m, target, target.ws));
        return true;
      },
    });
    const remoteLinks = Object.assign(new EventEmitter(), { list: () => [], bindServer() {} });
    const receiverHub = new Hub({ device: { id: 'target' }, links: remoteLinks, mesh: null, server: remoteHost });
    receiverHub.filesRelay = new FilesRelay(receiverHub, () => settings, root);
    const peer = new Peer(receiverHub.facade, remoteHost);
    const drop = new Drop({ server: peer, helper: new EventEmitter(),
      getSettings: () => ({ files: { folder: receiverFolder, acceptDrops: true, reveal: false } }) });
    const unrelated = { authed: true, deviceId: 'unrelated', name: 'unrelated', os: OS.MAC, transport: 'ip', ws: socket() };
    const remote = { authed: true, deviceId: 'mac', name: 'mac', os: OS.MAC, transport: 'ip', ws: socket() };
    for (const c of [unrelated, remote]) {
      remoteHost.clients.set(c.deviceId, c);
      remoteHost.emit('client', c);
    }
    assert.equal(receiverHub.selectedId, unrelated.deviceId);
    const send = host.send;
    host.send = (c, m) => {
      if (c === target) queueMicrotask(() => remoteHost.emit('message', m, remote, remote.ws));
      return send(c, m);
    };
    target.selectReceiver = () => receiverHub.select(remote.deviceId);
    t.after(() => {
      receiverHub.filesRelay.shutdown();
      assert.equal(drop.active.size, 0);
    });
  } else {
    host.emit('message', { t: T.FILES_RELAY_READY, ready: true }, target, target.ws);
  }
  const phone = connect('phone', OS.ANDROID, transport);
  connect('other-phone', OS.IOS);
  const inbound = (c, msg, ws = c.ws) => host.emit('message', msg, c, ws);
  const replies = (c, type) => sent.filter(x => x.id === c.deviceId && x.m.t === type).map(x => x.m);
  t.after(async () => {
    relay.shutdown();
    await until(() => fs.readdirSync(root).length === 0);
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(receiverFolder, { recursive: true, force: true });
  });
  return { root, settings, host, hub, relay, phone, target, inbound, replies, receiverFolder };
}

test('an explicitly selected desktop receives the same file through Wi-Fi and embedded phone sessions', async t => {
  for (const transport of ['ip', 'embedded-tailnet']) {
    const { root, hub, phone, target, inbound, replies, receiverFolder } = setup(t, transport, true);
    assert.equal(hub.selectedId, 'target', 'relay is independent of the selected phone');
    assert.equal(replies(phone, T.FILES_TARGETS).length, 0, 'recipient is not offered while another device is selected there');
    assert.equal(target.selectReceiver(), true);
    assert.deepEqual((await until(() => replies(phone, T.FILES_TARGETS).at(-1))).targets, [{ id: 'target', name: 'target' }]);
    inbound(phone, offer);
    assert.equal(replies(phone, T.FILE_ACCEPT).length, 1);
    inbound(phone, { t: T.FILE_CHUNK, id: offer.id, seq: 0, data: content.toString('base64') });
    inbound(phone, { t: T.FILE_END, id: offer.id, sha256: checksum });
    const outbound = await until(() => replies(target, T.FILE_OFFER)[0]);
    assert.equal(outbound.name, offer.name);
    assert.equal(outbound.to, undefined);
    assert.equal((await until(() => replies(target, T.FILE_END)[0])).sha256, checksum);
    const chunk = replies(target, T.FILE_CHUNK)[0];
    assert.deepEqual(Buffer.from(chunk.data, 'base64'), content);
    await until(() => replies(phone, T.FILES_DONE).length);
    assert.deepEqual(replies(phone, T.FILES_DONE), [{ t: T.FILES_DONE, batch: offer.batch, ok: true, files: 1, where: target.name }]);
    assert.deepEqual(fs.readFileSync(path.join(receiverFolder, offer.name)), content);
    await until(() => fs.readdirSync(root).length === 0);
  }
});

test('stale socket and destination revocation cannot deliver or fall back to the receiving Mac', async t => {
  const { host, hub, relay, phone, target, inbound, replies } = setup(t, 'embedded-tailnet');
  const legacy = [];
  hub.facade.on(`t:${T.FILE_OFFER}`, m => legacy.push(m));
  inbound(phone, offer, socket());
  assert.equal(replies(phone, T.FILE_ACCEPT).length, 0);
  inbound(phone, { ...offer, to: 'other-phone' });
  assert.equal(replies(phone, T.FILE_REFUSE).length, 1);
  inbound(phone, offer);
  assert.equal(replies(phone, T.FILE_ACCEPT).length, 1);
  target.alt = target.ws;
  target.ws = socket();
  host.emit('transport', target);
  relay.refresh();
  inbound(phone, { t: T.FILE_CHUNK, id: offer.id, seq: 0, data: content.toString('base64') });
  inbound(phone, { t: T.FILE_END, id: offer.id, sha256: checksum });
  assert.deepEqual(replies(phone, T.FILES_DONE), [{ t: T.FILES_DONE, batch: offer.batch, ok: false, files: 0 }]);
  assert.equal(replies(target, T.FILE_OFFER).length, 0);
  assert.deepEqual(legacy, []);

  // Revoking the source after the forwarding offer still cancels the same recipient's file.
  const next = setup(t, 'ip');
  next.inbound(next.phone, offer);
  next.inbound(next.phone, { t: T.FILE_CHUNK, id: offer.id, seq: 0, data: content.toString('base64') });
  next.inbound(next.phone, { t: T.FILE_END, id: offer.id, sha256: checksum });
  const forwarded = await until(() => next.replies(next.target, T.FILE_OFFER)[0]);
  next.phone.ws = socket();
  next.host.emit('transport', next.phone);
  assert.deepEqual(next.replies(next.target, T.FILE_CANCEL), [{ t: T.FILE_CANCEL, id: forwarded.id, batch: forwarded.batch }]);
  assert.equal(next.replies(next.phone, T.FILES_DONE).length, 0, 'never send the previous socket’s receipt to the replacement');
});

function portable(t, platform) {
  const { portableFilesRelay } = require('../../shared/portable-files-relay.js');
  const { NetLink } = require('../../shared/netlink.js');
  const { Hub: PortableHub } = require(`../../${platform}/mesh/hub.js`);
  const FileRecv = require(`../../${platform}/filerecv.js`);
  const FileDrop = require(`../../${platform}/filedrop.js`);
  const { app } = require('electron');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'td-portable-relay-'));
  const downloads = path.join(root, 'downloads');
  fs.mkdirSync(downloads);
  app.getPath = (name) => name === 'downloads' ? downloads : root;
  const wires = [];
  const hub = new EventEmitter();
  const sessions = new Map();
  hub.sessions = { get: (id) => sessions.get(id), list: () => [...sessions.values()] };
  const endpoint = (id, peerOs) => {
    const ctx = { ws: socket(), authed: true };
    const s = {
      id, peerOs, ctx, hostUp: true, connected: true, transport: 'ip',
      displayName: () => id,
      send(m) { wires.push({ id, m, ws: ctx.ws }); return true; },
    };
    sessions.set(id, s);
    return s;
  };
  const phone = endpoint('phone', OS.ANDROID);
  const target = endpoint('target', OS.MAC);
  hub.selected = endpoint('unrelated', OS.WIN);
  const allow = new Set([phone.id, target.id]);
  const settings = { files: { acceptDrops: false } };
  const consent = { get: (id, feature, dir) => feature === 'files' && dir === 'in' && allow.has(id) };
  const relay = portableFilesRelay({ hub, settings: () => settings, consent, FileRecv, FileDrop, tmp: root });
  const net = new NetLink({});
  hub.filesRelay = relay;
  hub.netTarget = phone.id;
  hub.netTap = m => net.onMessage(m);
  hub._busHandlers = new Map();
  relay.refresh();
  const inbound = (s, m, ws = s.ctx.ws) => PortableHub.prototype._fromDevice.call(hub, s, m, ws);
  const messages = (s, type) => wires.filter(entry => entry.id === s.id && entry.m.t === type).map(entry => entry.m);
  t.after(async () => {
    relay.shutdown();
    await until(() => fs.readdirSync(root).length === 1);
    assert.deepEqual(fs.readdirSync(downloads), [], 'the targeted file does not land in local Downloads');
    fs.rmSync(root, { recursive: true, force: true });
  });
  return { hub, relay, net, phone, target, allow, settings, inbound, messages };
}

test('Windows and Linux relays advertise consented desktop routes and wait for final-recipient delivery', async t => {
  for (const platform of ['windows', 'linux']) {
    const { hub, net, phone, target, inbound, messages } = portable(t, platform);
    assert.deepEqual(messages(target, T.FILES_RELAY_READY), [{ t: T.FILES_RELAY_READY, ready: true }]);
    assert.deepEqual(messages(hub.selected, T.FILES_RELAY_READY), []);
    assert.equal(messages(phone, T.FILES_TARGETS).length, 0);
    inbound(target, { t: T.FILES_RELAY_READY, ready: true });
    assert.deepEqual(messages(phone, T.FILES_TARGETS).at(-1).targets, [{ id: 'target', name: 'target' }]);
    assert.equal(inbound(phone, offer), true);
    assert.equal(messages(phone, T.FILE_ACCEPT).length, 1);
    const oldActivity = Date.now() - 21000;
    net.needs.set('files', { idleMs: 20000, last: oldActivity });
    assert.equal(inbound(phone, { t: T.FILE_CHUNK, id: offer.id, seq: 0, data: content.toString('base64') }), true);
    assert.ok(net.needs.get('files').last > oldActivity, 'relay activity keeps the fallback link alive');
    inbound(phone, { t: T.FILE_END, id: offer.id, sha256: checksum });
    const forwarded = await until(() => messages(target, T.FILE_OFFER)[0]);
    assert.equal(forwarded.to, undefined);
    assert.equal(forwarded.name, offer.name);
    assert.equal(messages(phone, T.FILES_DONE).length, 0, 'the intermediate disk write is not delivery');

    inbound(target, { t: T.FILE_ACCEPT, id: forwarded.id });
    assert.equal((await until(() => messages(target, T.FILE_END)[0])).sha256, checksum);
    assert.deepEqual(Buffer.concat(messages(target, T.FILE_CHUNK).map(m => Buffer.from(m.data, 'base64'))), content);
    inbound(target, { t: T.FILE_DONE, id: forwarded.id, ok: true });
    inbound(target, { t: T.FILES_DONE, batch: forwarded.batch, ok: true, files: 1 });
    const receipt = await until(() => messages(phone, T.FILES_DONE)[0]);
    assert.deepEqual(receipt, { t: T.FILES_DONE, batch: offer.batch, ok: true, files: 1, where: target.id });
  }
});

test('the portable relay withdraws a revoked phone route and refuses replacement-socket delivery', async t => {
  for (const platform of ['windows', 'linux']) {
    const { relay, phone, target, allow, settings, inbound, messages } = portable(t, platform);
    inbound(target, { t: T.FILES_RELAY_READY, ready: true });
    inbound(phone, offer);
    assert.equal(messages(phone, T.FILE_ACCEPT).length, 1);
    target.ctx.ws = socket();
    relay.refresh();
    assert.deepEqual(messages(phone, T.FILES_TARGETS).at(-1).targets, []);
    assert.deepEqual(messages(phone, T.FILES_DONE), [{ t: T.FILES_DONE, batch: offer.batch, ok: false, files: 0 }]);
    inbound(target, { t: T.FILES_RELAY_READY, ready: true });
    assert.equal(messages(phone, T.FILES_TARGETS).at(-1).targets[0]?.id, 'target');
    allow.delete(phone.id);
    relay.refresh();
    assert.deepEqual(messages(phone, T.FILES_TARGETS).at(-1).targets, []);
    assert.equal(inbound(phone, offer), true, 'false may route this offer to ordinary Downloads');
    assert.equal(messages(phone, T.FILE_REFUSE).length, 1);
    assert.equal(messages(target, T.FILE_OFFER).length, 0);
    allow.add(phone.id);
    settings.modules = { off: ['files'] };
    relay.refresh();
    assert.deepEqual(messages(phone, T.FILES_TARGETS).at(-1).targets, []);
    assert.deepEqual(messages(target, T.FILES_RELAY_READY).at(-1), { t: T.FILES_RELAY_READY, ready: false });
  }
});

test('Linux relay cancellation cleans up staging while the recipient socket stays backpressured', async t => {
  const { relay, phone, target, inbound, messages } = portable(t, 'linux');
  inbound(target, { t: T.FILES_RELAY_READY, ready: true });
  inbound(phone, offer);
  const { dir } = relay.active.get(phone.id);
  inbound(phone, { t: T.FILE_CHUNK, id: offer.id, seq: 0, data: content.toString('base64') });
  inbound(phone, { t: T.FILE_END, id: offer.id, sha256: checksum });
  const forwarded = await until(() => messages(target, T.FILE_OFFER)[0]);
  const ws = target.ctx.ws;
  let blocked = true;
  let waiting = false;
  Object.defineProperty(ws, 'bufferedAmount', { get() {
    waiting = true;
    return blocked ? 2 * 1024 * 1024 : 0;
  } });
  try {
    inbound(target, { t: T.FILE_ACCEPT, id: forwarded.id });
    await until(() => waiting);
    inbound(phone, { t: T.FILE_CANCEL, id: offer.id });
    try {
      await until(() => !fs.existsSync(dir));
    } catch (error) {
      throw new Error('Linux staging remains after cancellation with a full socket', { cause: error });
    }
    assert.equal(target.ctx.ws, ws);
    assert.equal(ws.readyState, ws.OPEN);
    assert.deepEqual(messages(target, T.FILE_CANCEL), [{ t: T.FILE_CANCEL, id: forwarded.id, batch: forwarded.batch }]);
    assert.equal(messages(target, T.FILE_CHUNK).length, 0);
    assert.equal(messages(target, T.FILE_END).length, 0);
    assert.deepEqual(messages(phone, T.FILES_DONE), [{ t: T.FILES_DONE, batch: offer.batch, ok: false, files: 0 }]);
  } finally {
    blocked = false;
  }
});
