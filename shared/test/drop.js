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

test('direct Peer Drop uses native event names and the live outbound socket', t => {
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
  link.emit('welcome');
  assert.equal(args[0].t, T.HI);
  const item = { id: 'peer-drop-check', from: 'galaxy', to: 'desk', at: Date.now(), text: 'authorized message' };
  link.emit(T.MSG, { item }, { readyState: 1 });
  assert.equal(host.room.view().items.length, 0);
  link.emit(T.MSG, { item }, socket);
  assert.equal(host.room.view().items[0].text, item.text);
  assert.deepEqual(args.at(-1), { t: T.ACK, id: item.id, to: 'galaxy', by: 'desk' });
});
