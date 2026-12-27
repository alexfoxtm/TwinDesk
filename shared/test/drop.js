// TwinDesk — GPL-3.0, see LICENSE.
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { DropRoom, T, MAX_FILE } = require('../drop.js');

function setup(t, on = true) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-drop-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const peers = [
    { id: 'galaxy', name: 'Galaxy', os: 'android', online: true },
    { id: 'ipad', name: 'iPad', os: 'ios', online: true },
    { id: 'desktop', name: 'Other Mac', os: 'mac', online: true },
  ];
  const wire = [];
  const settings = on ? { drop: { on } } : {};
  const create = () => new DropRoom({
    selfId: 'mac', name: 'Mac', os: 'mac', dir, settings: () => settings, save() {},
    neighbors: () => peers.filter(p => p.online).map(p => p.id),
    members: () => peers,
    identity: id => peers.find(p => p.online && p.id === id),
    isLeaf: id => ['galaxy', 'ipad'].includes(id),
    send: (id, m) => { wire.push({ id, m }); return true; },
  });
  const room = create();
  t.after(() => { if (room.saveT) clearTimeout(room.saveT); });
  return { room, peers, wire, create, dir };
}

test('Drop delivers private text and file data only to the intended device and persists catch-up', t => {
  const { room, wire, peers, dir, create } = setup(t);
  const data = Buffer.from('photo fixture');
  const item = { id: 'private-123', from: 'galaxy', name: 'untrusted label', os: 'mac', to: 'ipad', at: Date.now(),
    text: 'Private note', file: { name: 'photo.jpg', size: data.length, mime: 'image/jpeg', data: data.toString('base64') } };
  peers[1].online = false;
  room.heard(T.MSG, { item }, 'galaxy');
  assert.equal(room.view().items.length, 0);
  assert.equal(wire.length, 0);
  assert.deepEqual(fs.readFileSync(path.join(dir, 'drop', 'files', item.id, 'photo.jpg')), data);
  room.flush();
  const restored = create();
  t.after(() => { if (restored.saveT) clearTimeout(restored.saveT); });
  peers[1].online = true;
  restored.heard(T.HI, { ids: [], gone: [] }, 'ipad');
  assert.deepEqual(wire.map(x => x.id), ['ipad']);
  const sent = wire[0].m.items[0];
  assert.equal(sent.name, 'Galaxy');
  assert.equal(sent.os, 'android');
  assert.deepEqual(Buffer.from(sent.file.data, 'base64'), data);
  wire.length = 0;
  restored.heard(T.MSG, { item }, 'galaxy');
  assert.deepEqual(wire.map(x => [x.id, x.m.item.id]), [['ipad', item.id]]);
  wire.length = 0;
  const siblingAck = { t: T.ACK, id: item.id, to: 'galaxy', by: 'ipad' };
  restored.heard(T.ACK, siblingAck, 'ipad');
  assert.deepEqual(wire, [{ id: 'galaxy', m: siblingAck }]);

  wire.length = 0;
  const sentToGalaxy = restored.post({ to: 'galaxy', text: 'Mac reply' });
  assert.equal(restored.view().items.find(x => x.id === sentToGalaxy.id).delivered, false);
  wire.length = 0;
  assert.deepEqual(restored.retry(sentToGalaxy.id), { ok: true });
  assert.deepEqual(wire.map(x => [x.id, x.m.item.id]), [['galaxy', sentToGalaxy.id]]);
  restored.heard(T.ACK, { id: sentToGalaxy.id, to: 'mac', by: 'galaxy' }, 'galaxy');
  assert.equal(restored.view().items.find(x => x.id === sentToGalaxy.id).delivered, true);
  assert.equal(restored.retry(sentToGalaxy.id).ok, false);
  assert.equal(restored.flush(), true);
  assert.equal(create().view().items.find(x => x.id === sentToGalaxy.id).delivered, true);

  wire.length = 0;
  restored.heard(T.DEL, { id: item.id, from: 'galaxy', at: item.at, to: 'ipad' }, 'galaxy');
  assert.deepEqual(wire.map(x => [x.id, x.m.t]), [['ipad', T.DEL]]);
});

test('Drop defaults off and refuses impostors, unlisted recipients, widened deletion and oversized files', t => {
  const { room, wire } = setup(t, false);
  const item = { id: 'note-1234', from: 'galaxy', to: 'mac', at: Date.now(), text: 'Galaxy note' };
  room.heard(T.MSG, { item }, 'galaxy');
  assert.equal(room.state().on, false);
  assert.equal(room.view().items.length, 0);
  room.setOn(true);
  wire.length = 0;
  room.heard(T.MSG, { item }, 'desktop');
  assert.equal(room.view().items.length, 0);
  assert.deepEqual(room.post({ text: 'Private', to: 'not-a-paired-device' }), { ok: false, why: 'target' });
  room.heard(T.MSG, { item: { ...item, file: { name: 'oversize', size: MAX_FILE + 1, data: '' } } }, 'galaxy');
  assert.equal(room.view().items.length, 0);
  room.heard(T.MSG, { item }, 'galaxy');
  const ack = { t: T.ACK, id: item.id, to: 'galaxy', by: 'mac' };
  assert.deepEqual(wire, [{ id: 'galaxy', m: ack }]);
  room.heard(T.MSG, { item: { ...item, text: 'Changed under the same id' } }, 'galaxy');
  assert.deepEqual(wire, [{ id: 'galaxy', m: ack }]);
  room.heard(T.MSG, { item }, 'galaxy');
  assert.deepEqual(wire, [{ id: 'galaxy', m: ack }, { id: 'galaxy', m: ack }]);
  assert.equal(room.view().items.length, 1);
  wire.length = 0;
  room.heard(T.HI, { ids: [item.id] }, 'ipad');
  room.heard(T.HI, { ids: [item.id], gone: [item.id] }, 'galaxy');
  assert.deepEqual(wire, []);
  room.heard(T.HI, { ids: [item.id] }, 'galaxy');
  assert.deepEqual(wire, [{ id: 'galaxy', m: ack }]);
  assert.equal(room.view().items.length, 1);
  wire.length = 0;
  room.heard(T.DEL, { ...item, to: '*' }, 'galaxy');
  room.heard(T.DEL, item, 'desktop');
  assert.equal(room.view().items[0].text, item.text);
  assert.equal(wire.length, 0);

  const own = room.post({ to: 'galaxy', text: 'Pending Mac message' });
  room.heard(T.ACK, { id: own.id, to: 'mac', by: 'galaxy' }, 'ipad');
  room.heard(T.ACK, { id: own.id, to: 'mac', by: 'ipad' }, 'ipad');
  room.heard(T.ACK, { id: own.id, to: 'ipad', by: 'galaxy' }, 'galaxy');
  assert.equal(room.view().items.find(x => x.id === own.id).delivered, false);
  wire.length = 0;
  room.flush = () => false;
  room.heard(T.MSG, { item: { ...item, id: 'unflushed-1' } }, 'galaxy');
  assert.equal(wire.length, 0);
});


test('Drop routes computer authors and receipts over A–B–C with bounded roster authority', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-drop-mesh-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const links = new Map([['A', new Set(['B', 'P'])], ['B', new Set(['A', 'C'])], ['C', new Set(['B'])], ['P', new Set(['A'])]]);
  const rooms = new Map();
  const queue = [];
  const metadata = id => ({ id, name: id, os: id === 'P' ? 'android' : 'mac', online: true });
  for (const [id, adjacent] of links) {
    const known = () => new Set([...adjacent, ...[...adjacent].flatMap(next => [...links.get(next)])].filter(next => next !== id));
    const hop = target => adjacent.has(target) ? target : [...adjacent].find(next => next !== 'P' && links.get(next).has(target));
    const room = new DropRoom({
      selfId: id, name: id, os: metadata(id).os, dir: path.join(dir, id),
      settings: () => ({ drop: { on: true } }), save() {},
      neighbors: () => [...adjacent],
      routesTo: (peer, target) => hop(target) === peer,
      members: () => [...known()].map(metadata),
      isLeaf: peer => peer === 'P',
      identity: peer => adjacent.has(peer) ? metadata(peer) : null,
      relayedIdentity: (author, from) => !adjacent.has(author) && from !== 'P' && adjacent.has(from) && links.get(from).has(author) ? metadata(author) : null,
      send: (target, message) => {
        const next = hop(target);
        if (!next) return false;
        queue.push([next, id, JSON.parse(JSON.stringify(message))]);
        return true;
      },
    });
    rooms.set(id, room);
    t.after(() => { if (room.saveT) clearTimeout(room.saveT); });
  }
  const drain = () => {
    let count = 0;
    while (queue.length) {
      assert.ok(++count < 100, 'a message must not loop around the mesh');
      const [to, from, message] = queue.shift();
      rooms.get(to).heard(message.t, message, from);
    }
  };
  const a = rooms.get('A');
  const b = rooms.get('B');
  const c = rooms.get('C');
  const posted = a.post({ to: 'C', text: 'Only C reads this' });
  assert.equal(posted.ok, true);
  drain();
  assert.equal(c.view().items[0].text, 'Only C reads this');
  assert.equal(b.view().items.length, 0, 'middle computer relays a private item without showing it');
  assert.equal(rooms.get('P').view().items.length, 0, 'the unrelated phone receives no private item');
  assert.equal(a.view().items[0].delivered, true, 'receipt returns through the live computer route');

  const fake = { id: 'unlisted-origin-123', from: 'unknown', name: 'unknown', os: 'mac', to: 'C', at: Date.now(), text: 'unlisted author' };
  c.heard(T.MSG, { item: fake }, 'B');
  b.heard(T.MSG, { item: { ...fake, id: 'spoof-direct-123', from: 'A' } }, 'C');
  a.heard(T.MSG, { item: { ...fake, id: 'spoof-from-phone', from: 'B', to: 'A' } }, 'P');
  assert.equal(c.byId.has(fake.id), false);
  assert.equal(b.byId.has('spoof-direct-123'), false);
  assert.equal(a.byId.has('spoof-from-phone'), false);

  const pending = a.post({ to: 'C', text: 'Keep pending until C acknowledges' });
  queue.length = 0;
  a.heard(T.ACK, { id: pending.id, to: 'A', by: 'unknown' }, 'B');
  a.heard(T.ACK, { id: pending.id, to: 'A', by: 'C' }, 'P');
  assert.equal(a.byId.get(pending.id).delivered, undefined);
  assert.equal(a.retry(pending.id).ok, true);
  drain();
  assert.equal(a.byId.get(pending.id).delivered, true);
  assert.equal(c.view().items.filter(item => item.id === pending.id).length, 1);

  assert.equal(a.del(posted.id, true), true);
  drain();
  assert.equal(c.view().items.some(item => item.id === posted.id), false);
});

test('direct Peer Drop uses native event names and the live outbound socket', async t => {
  const { EventEmitter } = require('node:events');
  const { dropHost } = require('../drop-host.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-peer-drop-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const link = new EventEmitter();
  const socket = { readyState: 1 };
  const args = [];
  link.current = { deviceId: 'galaxy', name: 'Galaxy', os: 'android', transport: 'ip' };
  link.outbound = () => socket;
  link.sendNow = msg => (args.push(msg), true);
  const host = dropHost({
    dir, link, peerEvents: true, selfId: 'desk', name: () => 'Desk', os: 'win',
    settings: () => ({ drop: { on: true } }), push() {}, save() {},
  });
  t.after(() => host.flush());
  let clock = Date.now();
  t.mock.method(Date, 'now', () => clock);
  link.emit('welcome');
  assert.equal(args[0].t, T.HI);
  const item = { id: 'peer-drop-check', from: 'galaxy', to: 'desk', at: Date.now(), text: 'authorized message' };
  link.emit(T.MSG, { item }, { readyState: 1 });
  assert.equal(host.room.view().items.length, 0);
  clock += 5000;
  const send = () => host.act({ do: 'send', to: 'galaxy', text: 'test' });
  assert.deepEqual((await send()).unanswered, ['Galaxy'], 'a stale socket cannot acknowledge Drop');
  link.emit(T.MSG, { item }, socket);
  assert.ok(host.room.view().items.some(x => x.text === item.text));
  assert.deepEqual(args.at(-1), { t: T.ACK, id: item.id, to: 'galaxy', by: 'desk' });
  assert.deepEqual((await send()).unanswered, []);
});

function hostMesh(t, topology = [['P', 'A'], ['A', 'B'], ['B', 'C'], ['C', 'Q'], ['B', 'X']]) {
  const { EventEmitter } = require('node:events');
  const { dropHost } = require('../drop-host.js');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'td-drop-route-'));
  const nodes = new Map();
  const queue = [];
  const traffic = [];
  const meta = id => ({ id, name: id, os: id === 'P' ? 'android' : id === 'Q' ? 'ios' : 'mac' });
  const links = new Map();
  const key = (a, b) => [a, b].sort().join(':');
  const close = (a, b) => {
    links.get(key(a, b)).readyState = 3;
    for (const [from, to] of [[a, b], [b, a]]) {
      nodes.get(from).sessions.delete(to);
      nodes.get(from).hub.emit('change');
    }
  };
  const connect = (a, b) => {
    const ws = { readyState: 1 };
    links.set(key(a, b), ws);
    for (const [from, to] of [[a, b], [b, a]]) {
      nodes.get(from).sessions.set(to, {
        id: to, peerOs: meta(to).os, displayName: () => to, connected: true, transport: 'ip',
        ctx: { ws, authed: true }, hostUp: true, send: m => send(from, to, m, ws),
      });
    }
    for (const id of [a, b]) nodes.get(id).hub.emit('change');
    return ws;
  };
  function send(from, to, m, ws = links.get(key(from, to))) {
    if (!ws || ws.readyState !== 1) return false;
    queue.push({ from, to, m, ws });
    return true;
  }
  for (const id of new Set(topology.flat())) {
    const settings = { drop: { on: true }, mesh: { autoJoin: true } };
    const hub = new EventEmitter();
    const handlers = new Map();
    const sessions = new Map();
    const peers = new Map();
    hub.sessions = sessions;
    hub.peers = () => [...sessions.keys()].map(id => meta(id));
    hub.bus = { connectedIds: () => [...sessions.keys()], on: (type, fn) => handlers.set(type, fn) };
    const common = { selfId: id, name: id, os: meta(id).os, dir: path.join(root, id),
      settings: () => settings, push() {}, save() {} };
    const host = ['P', 'Q'].includes(id) ? { room: new DropRoom({
      ...common, members: () => [...peers.values()],
      identity: from => sessions.has(from) ? meta(from) : null,
      neighbors: () => [...sessions.keys()],
      relayedIdentity: (author, from) => sessions.has(from) ? meta(author) : null,
      routesTo: (peer, target) => sessions.has(peer) && peers.has(target),
      send: (_target, m) => {
        const next = sessions.keys().next().value;
        return next && send(id, next, m);
      },
    }) } : dropHost({ ...common, hub });
    nodes.set(id, { host, hub, sessions, handlers, peers, settings });
  }
  t.after(() => {
    for (const { host } of nodes.values()) host.room.flush();
    fs.rmSync(root, { recursive: true, force: true });
  });
  const drain = async (skip = () => false) => {
    for (let count = 0; count < 400; count += 1) {
      await Promise.resolve(); // host coalesces route sync and catch-up in a microtask
      const event = queue.shift();
      if (!event) return;
      const { from, to, m, ws } = event;
      traffic.push(event);
      if (skip(event)) continue;
      const node = nodes.get(to);
      const handler = node.handlers.get(m.t);
      if (handler) handler(m, from, ws, ws);
      else if (['P', 'Q'].includes(to) && ws === links.get(key(from, to))) {
        if (m.t === T.WHO) {
          node.peers.clear();
          for (const member of m.members) node.peers.set(member.id, member);
        } else node.host.room.heard(m.t, m, from);
      }
    }
    assert.fail('the Drop mesh did not settle');
  };
  for (const [a, b] of topology) connect(a, b);
  return { nodes, queue, traffic, close, connect, send, drain };
}

test('Drop hosts route a private file and receipt across a partial mesh and catch up after a link returns', async t => {
  const { nodes, traffic, close, connect, drain } = hostMesh(t);
  await drain();
  const sender = nodes.get('P').host.room;
  const recipient = nodes.get('Q').host.room;
  assert.equal(nodes.get('P').peers.get('Q')?.online, true);
  const bytes = Buffer.from('private Drop file');
  const first = sender.post({ to: 'Q', file: { name: 'note.txt', data: bytes.toString('base64') } });
  assert.equal(first.ok, true);
  await drain();
  assert.deepEqual(fs.readFileSync(recipient.filePath(first.id)), bytes);
  assert.equal(sender.view().items.find(x => x.id === first.id)?.delivered, true);
  assert.equal(traffic.some(x => x.to === 'X' && [T.MSG, T.MSGS, T.ACK].includes(x.m.t)), false);
  assert.equal(nodes.get('B').host.room.view().items.length, 0);

  const pending = sender.post({ to: 'Q', text: 'Queued during the link change' });
  await drain(event => event.from === 'B' && event.to === 'C' && event.m.t === T.MSG);
  assert.equal(sender.view().items.find(x => x.id === pending.id)?.delivered, false);
  close('B', 'C');
  await drain();
  assert.equal(nodes.get('P').peers.get('Q'), undefined);
  connect('B', 'C');
  await drain();
  assert.equal(recipient.view().items.find(x => x.id === pending.id)?.text, 'Queued during the link change');
  assert.equal(sender.view().items.find(x => x.id === pending.id)?.delivered, true);

  const missedReceipt = sender.post({ to: 'Q', text: 'Retained while the receipt was lost' });
  await drain(event => event.from === 'Q' && event.to === 'C' && event.m.t === T.ACK);
  assert.equal(recipient.view().items.some(x => x.id === missedReceipt.id), true);
  assert.equal(sender.view().items.find(x => x.id === missedReceipt.id)?.delivered, false);
  close('A', 'B');
  await drain();
  connect('A', 'B');
  await drain();
  assert.equal(sender.view().items.find(x => x.id === missedReceipt.id)?.delivered, true);

  const ring = hostMesh(t, [['P', 'A'], ['A', 'B'], ['B', 'Y'], ['Y', 'D'], ['D', 'Q'],
    ['A', 'C'], ['C', 'X'], ['X', 'D']]);
  await ring.drain();
  const ringSender = ring.nodes.get('P').host.room;
  const ringItem = ringSender.post({ to: 'Q', text: 'Two equal routes' });
  assert.equal(ringItem.ok, true);
  await ring.drain();
  assert.ok(ring.traffic.some(x => x.from === 'A' && x.to === 'B' && x.m.item?.id === ringItem.id));
  assert.ok(ring.traffic.some(x => x.from === 'D' && x.to === 'Y' && x.m.t === T.ACK && x.m.id === ringItem.id));
  assert.equal(ringSender.view().items.find(x => x.id === ringItem.id)?.delivered, true);
});

test('Drop hosts withdraw extended routes, reject retired sockets and ignore receipts from other edges', async t => {
  const { nodes, queue, close, connect, send, drain } = hostMesh(t);
  await drain();
  const a = nodes.get('A');
  const b = nodes.get('B');
  const c = nodes.get('C');
  const x = nodes.get('X');
  const pending = a.host.room.post({ to: 'Q', text: 'Waiting for Q' });
  assert.equal(pending.ok, true);
  await drain(event => event.from === 'C' && event.to === 'Q' && event.m.t === T.MSG);
  send('X', 'B', { t: T.ACK, id: pending.id, by: 'Q', to: 'A' });
  await drain();
  assert.equal(a.host.room.view().items[0].delivered, false);
  const retired = b.sessions.get('C').ctx.ws;
  close('B', 'C');
  const replacement = connect('B', 'C');
  await drain();
  const forged = { t: 'drop.msg', item: { id: 'retired-socket-1', from: 'C', to: 'B', at: Date.now(), text: 'stale' } };
  queue.push({ from: 'C', to: 'B', m: forged, ws: retired });
  send('C', 'B', { t: 'drop.routes', routes: [{ id: 'unknown', name: 'Unknown', os: 'ios', path: ['C', 'B', 'C'] }] }, replacement);
  await drain();
  assert.equal(b.host.room.view().items.some(item => item.id === forged.item.id), false);
  assert.equal(b.host.room.view().members.some(item => item.id === 'unknown'), false);
  c.settings.mesh.autoJoin = false;
  c.host.state();
  await drain();
  assert.equal(a.host.room.view().members.some(item => item.id === 'Q'), false);
  assert.deepEqual(a.host.room.post({ to: 'Q', text: 'No route' }), { ok: false, why: 'target' });
  c.settings.mesh.autoJoin = true;
  c.host.state();
  await drain();
  assert.equal(a.host.room.view().members.find(item => item.id === 'Q')?.online, true);
  assert.equal(x.host.room.view().items.length, 0);
});

test('Drop rejects a relay speaking for a direct link and shows the known name', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-drop-neighbor-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const peers = [
    { id: 'A', name: 'Dev A', os: 'mac', online: true },
    { id: 'B', name: 'Dev B', os: 'mac', online: true },
    { id: 'Q', name: 'Phone Q', os: 'android', online: true },
  ];
  const room = new DropRoom({
    selfId: 'C', name: 'C', os: 'mac', dir, settings: () => ({ drop: { on: true } }), save() {},
    neighbors: () => ['B', 'Q'],
    members: () => peers,
    identity: id => peers.find(p => p.id === id && id !== 'A') || null,
    // Permissive on purpose: the room, not the caller, refuses a neighbor's items from someone else.
    relayedIdentity: (author, from) => from === 'B'
      ? { id: author, name: author === 'A' ? 'stale label' : 'claimed', os: 'mac' }
      : null,
    isLeaf: id => id === 'Q',
    send: () => true,
  });
  t.after(() => { if (room.saveT) clearTimeout(room.saveT); });
  const at = Date.now();
  room.heard(T.MSG, { item: { id: 'relayed-000001', from: 'A', name: 'Your laptop', os: 'mac', at, to: '*', text: 'from A, through B' } }, 'B');
  assert.equal(room.byId.get('relayed-000001').name, 'stale label');
  assert.equal(room.view().items.find(x => x.id === 'relayed-000001').name, 'Dev A');
  room.heard(T.MSG, { item: { id: 'spoofed-000001', from: 'Q', name: 'Your laptop', os: 'android', at: at + 1, to: '*', text: 'not really Q' } }, 'B');
  assert.equal(room.view().items.some(x => x.text === 'not really Q'), false);
  room.heard(T.MSG, { item: { id: 'q-keeps-000001', from: 'Q', name: 'liar', os: 'android', at: at + 2, to: '*', text: 'Q keeps this' } }, 'Q');
  room.heard(T.DEL, { id: 'q-keeps-000001', from: 'Q', at: at + 3, to: '*' }, 'B');
  assert.equal(room.view().items.some(x => x.text === 'Q keeps this'), true);
  const data = Buffer.from('x');
  room.heard(T.MSG, { item: { id: 'rtlo-file-0001', from: 'B', at: at + 4, to: '*', file: { name: 'Report\u202efdp.exe', size: 1, mime: 'application/pdf', data: data.toString('base64') } } }, 'B');
  assert.equal(room.view().items.find(x => x.id === 'rtlo-file-0001').file.name, 'Reportfdp.exe');
});

test('Drop shows a program from another device in its folder instead of opening it', async t => {
  const { EventEmitter } = require('node:events');
  const { dropHost } = require('../drop-host.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-drop-open-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const link = new EventEmitter();
  const socket = { readyState: 1 };
  const did = [];
  link.current = { deviceId: 'X', name: 'X', os: 'win', transport: 'ip' };
  link.outbound = () => socket;
  link.sendNow = () => true;
  const host = dropHost({
    dir, link, peerEvents: true, selfId: 'H', name: () => 'H', os: 'win',
    settings: () => ({ drop: { on: true } }), push() {}, save() {},
    open: (p) => did.push(['open', path.basename(p)]),
    reveal: (p) => did.push(['reveal', path.basename(p)]),
  });
  t.after(() => host.flush());
  link.emit('welcome');
  const file = (id, name) => ({ item: { id, from: 'X', at: Date.now(), to: '*', file: { name, size: 1, mime: 'application/octet-stream', data: Buffer.from('x').toString('base64') } } });
  link.emit(T.MSG, file('host-exe-00001', 'setup.exe'), socket);
  link.emit(T.MSG, file('host-pdf-00001', 'notes.pdf'), socket);
  assert.equal((await host.act({ do: 'open', id: 'host-exe-00001' })).shown, true);
  const pdf = await host.act({ do: 'open', id: 'host-pdf-00001' });
  assert.equal(pdf.ok, true);
  assert.equal(pdf.shown, false);
  assert.deepEqual(did.map(d => d[0]), ['reveal', 'open']);
});

test('Drop saves a file beside a link in Downloads, never over it or where it points', async t => {
  const { EventEmitter } = require('node:events');
  const { dropHost } = require('../drop-host.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-drop-save-'));
  const downloads = fs.mkdtempSync(path.join(os.tmpdir(), 'td-drop-dl-'));
  t.after(() => {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(downloads, { recursive: true, force: true });
  });
  const link = new EventEmitter();
  const revealed = [];
  const host = dropHost({
    dir, link, selfId: 'H', name: () => 'H', os: 'mac',
    settings: () => ({ drop: { on: true } }), push() {}, save() {},
    downloads: () => downloads,
    reveal: (p) => revealed.push(p),
  });
  t.after(() => host.flush());
  const posted = host.room.post({ to: '*', file: { name: 'a.txt', mime: 'text/plain', data: Buffer.from('saved').toString('base64') } });
  assert.equal(posted.ok, true);
  const outside = path.join(downloads, 'outside.txt');
  fs.symlinkSync(outside, path.join(downloads, 'a.txt'));
  const r = await host.act({ do: 'save', id: posted.id });
  assert.equal(r.ok, true);
  assert.equal(path.basename(r.path), 'a (2).txt');
  assert.deepEqual(revealed, [r.path]);
  assert.equal(fs.readFileSync(r.path, 'utf8'), 'saved');
  assert.ok(fs.lstatSync(path.join(downloads, 'a.txt')).isSymbolicLink(), 'the link is left as it was');
  assert.ok(!fs.existsSync(outside), 'nothing written where the link pointed');
});
