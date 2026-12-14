// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A Mac guest whose host reports `asleep` stops retrying (the protocol's contract: don't come back
// on your own, the host invites you when it wakes). The wake invite resumes it with a fresh
// backoff. Direct and Mesh links share the rule; the host state here is faked by feeding the
// production error and close handlers, so no socket or real sleep is involved.
// Run with: node --test mac/test/link-asleep.test.js
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const P = require('../../shared/protocol.js');
const store = require('../store.js');
const { Link: DirectLink } = require('../link.js');
const { Link: MeshLink } = require('../mesh/link.js');

const HOST = {
  id: 'host-1', macId: 'host-1', macName: 'Host Mac', name: 'Host Mac', os: P.OS.MAC,
  address: '127.0.0.1', port: 9, fp: 'a'.repeat(64), token: 'b'.repeat(64), lastSeen: Date.now(),
};

test('Direct guest: asleep stops retries, the wake invite resumes from the first delay', (t) => {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'twindesk-link-asleep-'));
  store.init(profile);
  store.write('hosts.json', [HOST]);
  const link = new DirectLink({ macId: 'guest-1', macName: 'Guest Mac' });
  t.after(() => {
    clearTimeout(link.timers.reconnect);
    fs.rmSync(profile, { recursive: true, force: true });
  });

  link.attempt = 2; // already backed off
  link._onError({ t: P.T.ERROR, code: P.E.ASLEEP, message: 'Asleep' });
  link._onClose(); // the host closes the socket after the error
  assert.equal(link.asleep, true, 'the link remembers the host is asleep');
  assert.equal(link.timers.reconnect, undefined, 'no retry is scheduled while the host is asleep');
  assert.equal(link.attempt, 2, 'the backoff does not advance while paused');
  assert.equal(link.status.state, 'stopped', 'the UI offers Connect instead of retrying forever');
  assert.equal(link.status.message, 'Computer asleep');

  let scheduled = null;
  const schedule = link._scheduleReconnect.bind(link);
  link._scheduleReconnect = (delay) => { scheduled = delay; return schedule(delay); };
  link.wake(); // the host's invite after waking
  assert.equal(link.asleep, false, 'the invite clears the pause');
  assert.equal(scheduled, 0, 'waking retries at once');
  assert.equal(link.attempt, 1, 'the backoff restarts at the first delay');
  assert.ok(link.timers.reconnect, 'a retry is scheduled again');
  clearTimeout(link.timers.reconnect);
});

test('Mesh guest: asleep stops retries, the wake invite resumes from the first delay', (t) => {
  const storage = {
    load: () => ({ ...HOST }),
    save() {},
    clear() {},
  };
  const link = new MeshLink({ device: { id: 'guest-1', name: 'Guest Mac' }, store: storage });
  t.after(() => clearTimeout(link.timers.reconnect));

  link.attempt = 2;
  link._onError({ code: P.E.ASLEEP, message: 'Asleep' });
  link._onClose();
  assert.equal(link.asleep, true, 'the link remembers the host is asleep');
  assert.equal(link.timers.reconnect, undefined, 'no retry is scheduled while the host is asleep');
  assert.equal(link.attempt, 2, 'the backoff does not advance while paused');
  assert.equal(link.status.state, 'stopped', 'the UI offers Connect instead of retrying forever');

  let scheduled = null;
  const schedule = link._scheduleReconnect.bind(link);
  link._scheduleReconnect = (delay) => { scheduled = delay; return schedule(delay); };
  link.wake();
  assert.equal(link.asleep, false, 'the invite clears the pause');
  assert.equal(scheduled, 0, 'waking retries at once');
  assert.equal(link.attempt, 1, 'the backoff restarts at the first delay');
  assert.ok(link.timers.reconnect, 'a retry is scheduled again');
  clearTimeout(link.timers.reconnect);
});

test('A user Disconnect is not resumed by the wake invite', (t) => {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'twindesk-link-asleep-'));
  store.init(profile);
  store.write('hosts.json', [HOST]);
  const link = new DirectLink({ macId: 'guest-1', macName: 'Guest Mac' });
  t.after(() => {
    clearTimeout(link.timers.reconnect);
    fs.rmSync(profile, { recursive: true, force: true });
  });

  link._onError({ t: P.T.ERROR, code: P.E.ASLEEP, message: 'Asleep' });
  link._onClose();
  link.disconnect(); // the person chose to stay away
  link.wake(); // an invite arrives anyway
  assert.equal(link.asleep, false);
  assert.equal(link.timers.reconnect, undefined, 'a deliberate Disconnect still wins');
  assert.equal(link.status.state, 'stopped');
});
