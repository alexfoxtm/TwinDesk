// TwinDesk — GPL-3.0, see LICENSE.
// Run with env -u NODE_PATH node --test mac/test/mac-stream-bridge-perf.test.js
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const { after, test } = require('node:test');
const vm = require('node:vm');
const { T } = require('../../shared/protocol');

const load = Module._load;
Module._load = function (name) {
  return name === 'electron' ? {} : load.apply(this, arguments);
};
after(() => { Module._load = load; });
const { Stream } = require('../mesh/stream');
const { Notifs } = require('../mesh/notifs');

test('Mesh snapshots read one display inventory and apply current per-peer hides to private rows', () => {
  const sharing = { on: true, remote: true };
  let target = { id: 7, extra: 1 }, reads = 0;
  const st = Object.assign(Object.create(Stream.prototype), {
    choice: { mode: 'mirror', extra: 1 }, getSettings: () => ({ sharing }),
    displays: { extraDisplay() { reads++; return target; } },
  });
  const state = { t: T.SCREEN_STATE, on: true, mode: 'mirror', remote: true, modes: ['mirror'], extendFill: true, input: true };
  assert.equal(JSON.stringify(st.screenView(true)), JSON.stringify(state));
  assert.equal(reads, 1);
  target = null;
  assert.deepEqual(st.screenView(false), { ...state, on: false, remote: false, input: false });
  assert.equal(reads, 2);
  st.choice = null;
  st.displays.target = () => ({ virtual: true });
  sharing.remote = false;
  assert.deepEqual(st.screenView(true), { ...state, mode: 'extend', modes: ['extend'], remote: false });

  const fromApps = { phone: { a: 'Old' } };
  const n = Object.assign(Object.create(Notifs.prototype), { getSettings: () => ({ notifs: { fromApps } }) });
  for (const app of ['a', 'b']) n._seen('phone', { app, appName: 'Mail' });
  const rows = n.appsFrom().phone;
  assert.deepEqual(rows, [{ app: 'a', name: 'Mail', hidden: true }, { app: 'b', name: 'Mail', hidden: false }]);
  rows[0].name = 'edited';
  delete fromApps.phone.a;
  fromApps.phone.b = 'Old';
  assert.deepEqual(n.appsFrom().phone, [{ app: 'a', name: 'Mail', hidden: false }, { app: 'b', name: 'Mail', hidden: true }]);
  fromApps.phone.c = 'Mail';
  n._seen('phone', { app: 'a', appName: 'Mail' });
  assert.deepEqual(n.appsFrom().phone.map(x => x.app), ['b', 'a', 'c']);
});

test('phone audio preserves sample bytes, transfer ownership and Opus timestamps across malformed packets', async () => {
  const source = fs.readFileSync(require.resolve('../phoneview-renderer'), 'utf8');
  for (const fallback of [false, true]) {
    const events = [];
    let receive;
    const element = { classList: { add() {} }, style: {}, focus() {}, getContext() {}, addEventListener() {}, setAttribute() {}, appendChild() {} };
    const ctx = vm.createContext({
      window: {
        phoneview: { on(key, fn) { if (key === 'netaudio') receive = fn; } },
        addEventListener() {}, PlayerI18n: { translate() {}, text() {}, onChange() {} },
      },
      document: { body: element, getElementById: k => k === 'screen' ? element : null,
        querySelector: () => null, createElement: () => element, addEventListener() {} },
      location: { search: '?kind=netsound' }, URLSearchParams, atob,
      ResizeObserver: class { observe() {} },
      AudioContext: class { audioWorklet = { addModule() {} }; },
      AudioWorkletNode: class {
        connect() {}
        port = { postMessage(f, transfer) {
          assert.equal(transfer[0], f.buffer);
          events.push([...structuredClone(f, { transfer })]);
          assert.equal(f.byteLength, 0);
        } };
      },
      AudioDecoder: class {
        configure(c) { events.push([c.codec, c.sampleRate, c.numberOfChannels]); }
        decode(c) { events.push([c.type, c.timestamp, ...c.data]); }
      },
      EncodedAudioChunk: class { constructor(c) { Object.assign(this, c); } },
    });
    if (fallback) vm.runInContext('Uint8Array.fromBase64 = undefined', ctx);
    vm.runInContext(source, ctx);
    receive({ codec: 'pcm', p: ['AAAA'] }); // starts the worklet, drops this packet
    await new Promise(setImmediate);
    receive({ codec: 'pcm', p: ['AID/fwE='] }); // -32768, 32767, odd trailing byte
    assert.throws(() => receive({ codec: 'opus', p: [' /w\nA=', '!', 'AQ=='] }), { name: 'InvalidCharacterError' });
    receive({ codec: 'opus', p: ['Ag'] });
    assert.deepEqual(events, [[-1, 32767 / 32768], ['opus', 48000, 2], ['key', 0, 255, 0], ['key', 20000, 2]]);
  }
});
