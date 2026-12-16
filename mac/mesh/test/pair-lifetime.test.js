// TwinDesk — Copyright (C) 2026 inukaasith, Erdoğan Yeşil. GPL-3.0, see LICENSE.
// A real host (Server + Pairing) and a real guest (LinkManager) over loopback sockets: pair, queue a
// file, grant, reconnect, and the file goes to the same pairing. For a new pair, for a pair whose
// saved lifetimes are 168's 64-hex value, after a guest restart between the grant and the hello, and
// after two grants. The outbox is the real MeshOutbox; its sender only records.
// Run with: node mac/mesh/test/pair-lifetime.test.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const P = require('../../../shared/protocol.js');
const { runTests } = require('./lib/run.js');
const { node, close, waitFor, pair, linked, HOST } = require('./lib/mesh.js');
const { MeshOutbox } = require('../../../shared/filedrop-mesh.js');

const tests = [];
const test = (name, fn) => tests.push([name, fn]);

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-pair-lifetime-'));
process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true }));
const file = path.join(dir, 'waiting.txt');
fs.writeFileSync(file, 'waiting');
let rounds = 0;

// The outbox as the Mac's Multi-device Send files uses it: each entry bound to the device and the
// lifetime the live session or the saved records prove. A real MeshOutbox; the sender only records.
function outboxFor(n, sent, file = null) {
  const pairOf = (id) => {
    const s = n.hub.sessions.get(id);
    if (s && s.connected && s.pairId) return s.pairId;
    const seen = new Set();
    const host = n.hub.pairing && n.hub.pairing.pairIdOf(id);
    if (host) seen.add(host);
    const link = n.hub.links && n.hub.links.get(id);
    const guest = link && link.pairing && link.pairing.lifetime;
    if (guest) seen.add(guest);
    return seen.size === 1 ? [...seen][0] : '';
  };
  const box = new MeshOutbox({
    hub: n.hub,
    file,
    hours: () => 24,
    senderOf: () => ({
      sendList: (list) => { sent.push(list); return true; },
      sendBatch: (paths) => { sent.push(paths); return true; },
    }),
    pairOf,
  });
  return box;
}

async function up(host, guest) {
  await pair(guest, host); // the guest dials the host
  await waitFor(() => linked(host, guest), 'both directions linked');
}

async function down(guest, host) {
  const link = guest.links.get(host.id);
  link.disconnect();
  await waitFor(() => !link.authed, 'the guest link closed');
  await waitFor(() => !host.hub.sessions.get(guest.id) || !host.hub.sessions.get(guest.id).connected, 'the host session closed');
  return link;
}

// One round: pair, make the saved records look like `shape`, queue a file, grant `grants` times,
// maybe restart the guest, reconnect, and the file must go to the pairing it was queued for.
async function round({ shape, grants = 1, restart = false } = {}) {
  const hostId = '11111111-1111-4111-8111-111111111111';
  const guestId = '22222222-2222-4222-8222-222222222222';
  const host = await node('Host', { deviceId: hostId });
  let guest = await node('Guest', { deviceId: guestId });
  try {
    await up(host, guest);
    let link = guest.links.get(host.id);
    if (shape === '168') {
      // The records as 168 saved them: one 64-hex lifetime, the token hash's pairing value, and no
      // proof remembered on the guest. A welcome in the upgraded app records it, as a reconnect does.
      const rec = host.pairing.paired.find((x) => x.id === guest.id);
      rec.lifetime = P.pairIdOfHash(rec.tokenHash);
      delete rec.oldHashes;
      delete rec.oldLifetimes;
      rec.lastIn = { [rec.lifetime]: rec.tokenHash };
      host.pairing._save();
      link.pairing.lifetime = P.pairIdOfToken(link.pairing.token);
      delete link.pairing.lastIn;
      guest.links._save(link, link.pairing);
      link = await down(guest, host);
      link.connect();
      await waitFor(() => link.authed, 'the upgraded guest is welcomed once');
      link = await down(guest, host);
    } else {
      link = await down(guest, host);
    }

    const sent = [];
    const savedBox = path.join(dir, `${rounds++}.json`); // read again, as a real restart would
    // The outbox is the host's: the side that accepts decides which lifetime a hello opened, and a
    // waiting file is promised to that lifetime. Queued while the guest is away.
    let box = outboxFor(host, sent, savedBox);
    assert.strictEqual(box.viewFor(guest.id).add([file]), 'queued', 'a file for the away device is kept');
    const queued = box.outbox.entries[0];
    assert.ok(queued && queued.pair, 'the entry belongs to a saved lifetime');

    for (let i = 0; i < grants; i++) {
      const grant = host.pairing.grantFor({ id: guest.id, name: 'Guest', os: P.OS.MAC });
      assert.ok(grant && grant.token, 'the host made a new credential');
      // addGrant returns false for an already saved link by design; what matters is the kept token.
      guest.links.addGrant({ ...grant, macId: host.id, macName: 'Host', address: HOST, port: host.port, fp: host.fp });
      assert.strictEqual(guest.links.get(host.id).pairing.token, grant.token, 'the guest kept the new credential');
    }

    if (restart) {
      // A real guest restart between the grant and the hello: a new LinkManager from the same saved files.
      guest.links.close();
      guest.server.close();
      guest = await node('Guest', { deviceId: guestId, storage: guest.storage });
      box = outboxFor(host, sent, savedBox); // the same saved outbox, read again
      assert.strictEqual(box.outbox.entries.length, 1, 'the waiting file survived the restart');
      guest.links.start();
    } else {
      link.connect();
    }
    await waitFor(() => guest.links.get(host.id) && guest.links.get(host.id).authed, 'the guest is connected again');
    await waitFor(() => host.hub.sessions.get(guest.id) && host.hub.sessions.get(guest.id).connected, 'its session is up');
    box.connected(guest.id);
    await waitFor(() => sent.length === 1, 'the waiting file goes');
    assert.deepStrictEqual(sent[0], [file]);
    assert.strictEqual(box.outbox.entries.length, 0, 'nothing stays waiting');
  } finally {
    close(host, guest);
  }
}

test('a new pair: pair, queue, grant, reconnect, the file goes', async () => round());

test('a pair upgraded from 168 (64-hex lifetime): the proof still joins it', async () => round({ shape: '168' }));

test('a guest restart between the grant and the hello: the proof survives', async () => round({ restart: true }));

test('two grants before the hello: the first lifetime still joins', async () => round({ grants: 2 }));

runTests(tests);
