// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Connect by address, in Direct and Multi-device: an address that cannot exist (192.168.1.300) is
// refused with the usual message and never reaches the pairing, which could not dial it and stayed
// on "connecting" for good. A real address still pairs.
// Run with: node --test mac/test/connect-address.test.js
'use strict';

const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const Module = require('node:module');
const { test } = require('node:test');

const ipcMain = new EventEmitter();
ipcMain.handle = () => {};
const load = Module._load;
Module._load = function (id, ...args) {
  return id === 'electron' ? { ipcMain } : load.call(this, id, ...args);
};
test.after(() => { Module._load = load; });

function setup(mode) {
  const paired = [];
  const asked = [];
  const ctx = {
    state: { connect: {}, addresses: ['192.168.1.5'] },
    settings: {},
    pushState() {},
    server: new EventEmitter(),
    link: { hosts: [], startPairing: (target) => paired.push(target.address) },
    pairing: { list: () => [] },
    discovery: { async ask(address) { asked.push(address); return null; } },
  };
  if (mode === 'Mesh') ctx.hub = { bus: { onPeer() {} } };
  const { setupIpc } = require(mode === 'Mesh' ? '../mesh/ipc.js' : '../ipc.js');
  return { actions: setupIpc(ctx), connect: ctx.state.connect, paired, asked };
}

for (const mode of ['Direct', 'Mesh']) {
  test(`${mode} refuses an address that cannot exist and pairs with a real one`, async () => {
    const { actions, connect, paired, asked } = setup(mode);
    for (const bad of ['192.168.1.300', '999.1.1.1', '192.168.1', 'desk']) {
      await actions.connectAddress(bad);
      assert.equal(connect.message, 'Type an address like 192.168.1.20.', bad);
      assert.equal(connect.error, true, bad);
      assert.equal(!!connect.busy, false, bad);
    }
    assert.deepEqual(asked, [], 'nothing is looked up');
    assert.deepEqual(paired, [], 'no pairing starts');

    await actions.connectAddress(' 192.168.1.20 ');
    await new Promise(setImmediate);
    assert.deepEqual(asked, ['192.168.1.20']);
    assert.deepEqual(paired, ['192.168.1.20'], 'a real address still pairs');
    assert.equal(connect.error, false);
  });
}
