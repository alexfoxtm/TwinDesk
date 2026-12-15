// TwinDesk — Copyright (C) 2026 inukaasith, Erdoğan Yeşil. GPL-3.0, see LICENSE.
// The USB cable check (wired.js _poll) with no phone connected: it asks hasPhone (from main.js) before
// it looks at the cable, so Wired must keep it; without it every poll threw and no phone on a cable
// was ever found in Multi-device mode.
// Run with: node mac/mesh/test/wired.test.js  (NODE_PATH as in CI)
'use strict';

const assert = require('assert');
const { EventEmitter } = require('events');
const { Wired } = require('../wired.js');
const { Wired: DirectWired } = require('../../wired.js');

function make(opts) {
  const asked = [];
  const adb = { available: true, devices: async () => { asked.push('devices'); return []; } };
  const peer = Object.assign(new EventEmitter(), { all: () => [], ctxOf: () => null });
  const w = new Wired({ adb, raw: { current: null }, peer, getId: () => 'pc', getName: () => 'PC', ...opts });
  return { w, asked };
}

async function main() {
  // Nothing paired: no error, and adb is not asked (no adb server started for nothing).
  {
    const { w, asked } = make({ hasPhone: () => false });
    try {
      await w._poll();
      assert.deepStrictEqual(asked, [], 'adb not asked without a paired phone');
    } finally {
      w.stop();
    }
  }
  // Without hasPhone (an older caller): the cable is always looked at.
  {
    const { w } = make({});
    try {
      assert.strictEqual(w.hasPhone(), true);
    } finally {
      w.stop();
    }
  }
  for (const Cable of [Wired, DirectWired]) {
    const sent = [];
    const ctx = { os: 'android', deviceId: 'phone', address: '192.0.2.2', transport: 'lan' };
    const raw = { current: ctx, port: 47800 };
    const peer = Object.assign(new EventEmitter(), { all: () => [raw.current], ctxOf: () => raw.current });
    const adb = {
      available: true,
      devices: async () => [{ serial: 'fixtureUSB', state: 'device' }],
      shell: async (_serial, command) => {
        if (command.startsWith('am broadcast')) sent.push(command);
        return { out: command.startsWith('pm path') ? 'package:fixture.apk' : 'Broadcast completed' };
      },
    };
    const w = new Cable({ adb, raw, peer, getId: () => 'pc', getName: () => 'PC' });
    try {
      w.turn.start = async () => { throw new Error('fixture relay is busy'); };
      w._tcpip = async () => {};
      w._reverse = async (_serial, port) => port;
      await w._poll();
      assert.equal(sent.length, 0, 'relay bind failure leaves the LAN session alone');

      w.turn.start = async () => {};
      let expire;
      const setTimeout = global.setTimeout;
      global.setTimeout = (handler, delay) => {
        assert.equal(delay, 15000);
        expire = handler;
        return { unref() {} };
      };
      try {
        await w._poll();
      } finally {
        global.setTimeout = setTimeout;
      }

      assert.equal(sent.length, 1);
      assert.equal(typeof expire, 'function');
      expire();
      raw.current = { ...ctx };
      w.plugged.get('fixtureUSB').at = 0;
      await w._poll();
      assert.equal(w.toCable('phone'), false);
      assert.equal(sent.length, 1, 'a fresh LAN session must survive the failed cable handoff');
    } finally {
      w.stop();
    }
  }
  // A relay that cannot bind is retried every poll: its identical error is said once per outage,
  // not once per retry, and a relay that recovers starts a fresh outage if it fails again.
  for (const Cable of [Wired, DirectWired]) {
    const raw = { current: null, port: 47800 };
    const peer = Object.assign(new EventEmitter(), { all: () => [], ctxOf: () => null });
    const adb = { available: true, devices: async () => [] };
    const w = new Cable({ adb, raw, peer, getId: () => 'pc', getName: () => 'PC' });
    const errors = [];
    const logs = [];
    const { error, log } = console;
    console.error = (line) => errors.push(line);
    console.log = (line) => logs.push(line);
    try {
      w.turn.start = async () => { throw new Error('listen EADDRINUSE: address already in use 127.0.0.1:47802'); };
      for (let i = 0; i < 4; i++) assert.equal(await w._relay(), false);
      assert.equal(errors.length, 1, 'one line per outage, not one per retry');
      assert.match(errors[0], /EADDRINUSE/);
      assert.equal(w.turnOk, false);

      w.turn.start = async () => { throw new Error('listen EACCES: permission denied 127.0.0.1:47802'); };
      assert.equal(await w._relay(), false);
      assert.equal(errors.length, 2, 'a different error is said too');

      w.turn.start = async () => {};
      assert.equal(await w._relay(), true);
      assert.equal(w.turnOk, true);
      assert.deepStrictEqual(logs, ['[wired] relay on 47802: bound after 5 failed attempts']);

      w.relayStart = null; // the relay is never restarted for real; a new outage must still log
      w.turn.start = async () => { throw new Error('listen EADDRINUSE: address already in use 127.0.0.1:47802'); };
      assert.equal(await w._relay(), false);
      assert.equal(errors.length, 3, 'after recovery the same error is a new outage');
    } finally {
      console.error = error;
      console.log = log;
      w.stop();
    }
  }
  console.log('wired: passed');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
