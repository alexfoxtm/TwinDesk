// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Multi-device Local API send (mac/mesh/main.js): POST /v1/send hands its paths to the mesh file
// sender, SendSet (mac/mesh/sendset.js), whose send gives them to the selected device or keeps them
// for the device last connected. The production Local API block is evaluated as written against a
// stubbed LocalApi and a stubbed mesh sender: no transport, no Electron app.
// It fails if the send action ignores its paths and answers null, as it did while send was not wired.
// Run with: node --test mac/test/localapi-send-mesh.test.js
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');

const source = fs.readFileSync(path.join(__dirname, '..', 'mesh', 'main.js'), 'utf8');

function cut(begin, end) {
  const a = source.indexOf(begin);
  const b = source.indexOf(end, a + begin.length);
  assert.ok(a >= 0 && b > a, `mac/mesh/main.js has ${begin} … ${end}`);
  return source.slice(a, b);
}

// The Local API setup as written: the LocalApi construction with its actions, up to the switch
// that starts it. `fileSend` is the stub standing in for services.js's SendSet.
function load(fileSend) {
  const block = cut('localApi = new LocalApi({', 'if (settings.app.localApi) applyLocalApi();');
  let actions = null;
  class LocalApi { constructor({ actions: a }) { actions = a; } }
  const ctx = vm.createContext({
    LocalApi,
    localApi: null,
    app: { getPath: () => '/tmp/td-localapi-mesh' },
    hub: { selectedId: null, sessions: new Map() },
    svc: { fileSend },
    dbg: { api: {} },
    taskAlerts: {}, // already made: the block doesn't construct the real one
    settings: { app: { localApi: false } },
    require: () => ({ clipboard: { writeText() {} } }),
    applyLocalApi: () => { throw new Error('the API is off in this test'); },
  });
  vm.runInContext(block, ctx);
  assert.ok(actions, 'the block builds a LocalApi with actions');
  return actions;
}

test('Local API send in Multi-device hands its paths to the mesh file sender', () => {
  const calls = [];
  const actions = load({ send: (paths) => { calls.push(paths); return 'sent'; } });
  assert.equal(typeof actions.send, 'function', 'send is an action');
  assert.deepEqual(actions.send(['/a.txt', '/b.txt']), 'sent', 'the sender’s answer is the action’s');
  assert.deepEqual(calls, [['/a.txt', '/b.txt']], 'the sender got exactly the paths');
});

test('a null or false from the sender is kept, so Local API reports not sent', () => {
  for (const answer of [null, false]) {
    const actions = load({ send: () => answer });
    assert.equal(actions.send(['/a.txt']), answer, `${answer} is reported as not sent`);
  }
});
