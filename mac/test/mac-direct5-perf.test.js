// TwinDesk — GPL-3.0, see LICENSE.
// Run with node --test mac/test/mac-direct5-perf.test.js
'use strict';

const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const Module = require('node:module');
const { after, test } = require('node:test');
const vm = require('node:vm');
const P = require('../../shared/protocol');
const { Phone } = require('../phone');

const screen = new EventEmitter();
let text;
const load = Module._load;
let Displays, Clipboard;
Module._load = function (name) {
  if (name === 'electron') return { screen, clipboard: { readText: () => text } };
  return load.apply(this, arguments);
};
try {
  ({ Displays } = require('../displays'));
  ({ Clipboard } = require('../clipboard'));
} catch (err) {
  Module._load = load;
  throw err;
}
after(() => { Module._load = load; });

test('live pongs skip phone discovery and each screen announcement uses one fresh inventory', () => {
  const main = fs.readFileSync(require.resolve('../main'), 'utf8');
  const section = (a, b) => main.slice(main.indexOf(a), main.indexOf(b, main.indexOf(a)));
  const packets = [], pings = [];
  const peer = Object.assign(new EventEmitter(), {
    current: { deviceId: 'a', os: P.OS.ANDROID, rttMs: 7 }, sendToClient: m => packets.push(m),
  });
  const phone = new Phone({ server: peer });
  const settings = { virtual: { enabled: false }, sharing: { on: true } };
  const displays = new Displays(new EventEmitter(), () => settings);
  let reads = 0, id = 1;
  screen.getPrimaryDisplay = () => ({ id });
  screen.getAllDisplays = () => {
    reads++;
    return [{ id, size: { width: 1440, height: 900 }, scaleFactor: 2 }];
  };
  const { pushRtt, sendScreenState } = vm.runInNewContext(
    section('function pushRtt(', '// The viewer asked to mirror') +
    section('function displayMode(', 'function refreshPermissions(') + '\n({ pushRtt, sendScreenState })', {
      peer, settings, P, svc: { displays, phone, input: { enabled: () => true } },
      require: Module.createRequire(require.resolve('../main')), Pick: require('../../shared/screen-pick'),
      rttSend: { push: (...args) => pings.push(args) },
    });
  pushRtt(peer.current);
  peer.current = { deviceId: 'b', os: P.OS.MAC, rttMs: 12 };
  pushRtt(peer.current);
  assert.deepEqual(pings, [[7, 7, 'a', null], [12, null, 'b', null]]);
  sendScreenState();
  sendScreenState();
  id = 2;
  sendScreenState();
  assert.equal(reads, 3);
  assert.deepEqual(packets.map(m => [m.mode, m.displayId, m.displays[0].id]),
    [['mirror', '1', '1'], ['mirror', '2', '2']]);
});

test('Direct measures each outgoing copy once, including a copy just over either limit', async t => {
  const sent = [];
  const server = Object.assign(new EventEmitter(), {
    current: { name: 'phone', ws: { readyState: 1 } }, outbound: c => c.ws,
    send: (_, m) => sent.push(m),
  });
  const helper = Object.assign(new EventEmitter(), {
    running: true, request: async () => ({ changeCount: 1, remote: false, concealed: false }),
  });
  const cfg = { enabled: true, send: true, maxKB: 512, historySize: 2 };
  const board = new Clipboard(server, helper, () => ({ clipboard: cfg }));
  const bytes = t.mock.method(Buffer, 'byteLength');
  const exact = '😀'.repeat(P.CLIP_MAX_BYTES / 4);
  for (const [copy, maxKB] of [[exact, 512], [exact + 'x', 512], ['é'.repeat(513), 1]]) {
    text = copy;
    cfg.maxKB = maxKB;
    await board.sendIfChanged('instant');
    assert.equal(bytes.mock.calls.filter(c => c.arguments[0] === text).length, 1);
  }
  assert.deepEqual(sent, [{ t: P.T.CLIP, text: exact }]);
  assert.equal(board.history.length, 1);
  assert.equal(board.history[0].size, P.CLIP_MAX_BYTES);
});
