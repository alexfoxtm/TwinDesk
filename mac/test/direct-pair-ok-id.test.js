// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// pair.ok from the Direct host saves only a real device id: 32 lowercase hex or a lowercase
// UUID. A newline, a path, uppercase or a prefix is refused as a bad pairing (nothing saved,
// no session), while a host id already on disk under any other string still loads and Hello
// does not re-check it. The mesh guest has the same rule in mac/mesh/link.js.
// Run with: node mac/test/direct-pair-ok-id.test.js
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const store = require('../store.js');
const { Link } = require('../link.js');

const HEX32 = '0123456789abcdef0123456789abcdef';
const UUID = '01234567-89ab-cdef-0123-456789abcdef';
const TOKEN = 'b'.repeat(64);

test('pair.ok saves only a device id', (t) => {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'twindesk-direct-pair-ok-id-'));
  store.init(profile);
  t.after(() => fs.rmSync(profile, { recursive: true, force: true }));

  // A fresh link, mid-pairing, with the host's certificate fingerprint already seen.
  const fresh = () => {
    fs.rmSync(store.filePath('hosts.json'), { force: true });
    const link = new Link({ macId: 'guest', macName: 'Guest Mac' });
    link.mode = 'pair';
    link.pairState = { phase: 'waiting', address: '127.0.0.1', port: 9, name: 'Host Mac', code: '', error: '' };
    link.seenFp = 'a'.repeat(64);
    return link;
  };
  const stop = (link) => {
    clearTimeout(link.timers.hello);
    clearTimeout(link.timers.reconnect);
    link.stop();
  };

  for (const bad of ['abc\n', '/Users/me/host', HEX32.toUpperCase(), 'x' + HEX32, `${UUID}-extra`]) {
    const link = fresh();
    link._onPairOk({ token: TOKEN, macId: bad });
    const label = JSON.stringify(bad);
    assert.equal(link.pairState.phase, 'failed', `${label} is refused`);
    assert.equal(link.pairState.error, 'The other computer sent a bad pairing message.', `${label} gets the bad-pairing failure`);
    assert.deepEqual(link.hosts, [], `${label} is not saved`);
    assert.equal(fs.existsSync(store.filePath('hosts.json')), false, `${label} writes nothing to disk`);
    assert.equal(link.mode, 'pair', `${label} does not enter the session`);
    assert.equal(link.host, null, `${label} leaves no host`);
    stop(link);
  }

  for (const good of [HEX32, UUID]) {
    const link = fresh();
    link._onPairOk({ token: TOKEN, macId: good, macName: 'Host Mac' });
    assert.equal(link.pairState, null, `${good} finishes pairing`);
    assert.equal(link.mode, 'session', `${good} enters the session`);
    assert.equal(link.host.id, good, `${good} becomes the host`);
    assert.deepEqual(link.hosts.map((h) => h.id), [good], `${good} is saved in memory`);
    const onDisk = JSON.parse(fs.readFileSync(store.filePath('hosts.json'), 'utf8'));
    assert.deepEqual(onDisk.map((h) => h.id), [good], `${good} is saved on disk`);
    assert.equal(link.status.state, 'connecting', `${good} goes on to Hello`);
    stop(link);
  }

  // An id saved before this check existed still loads, and Hello does not re-check it.
  const odd = 'OLD-HOST\n/not-an-id';
  store.write('hosts.json', [{
    id: odd, name: 'Old Host', os: 'mac', address: '127.0.0.1', port: 9,
    fp: 'c'.repeat(64), token: 'd'.repeat(64), lastSeen: 1,
  }]);
  const link = new Link({ macId: 'guest', macName: 'Guest Mac' });
  assert.deepEqual(link.hosts.map((h) => h.id), [odd], 'the saved host still loads');
  link.mode = 'session';
  link.host = link.hosts[0];
  link._hello();
  assert.equal(link.host.id, odd, 'Hello keeps the saved host id');
  assert.deepEqual(link.hosts.map((h) => h.id), [odd], 'Hello drops nothing');
  stop(link);
});
