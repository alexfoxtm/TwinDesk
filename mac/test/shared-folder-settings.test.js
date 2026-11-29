// TwinDesk — GPL-3.0, see LICENSE.
'use strict';

const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { createSharedFolders } = require('../shared-folder-settings');

async function setup(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'td-folder-rules-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const pair = [
    { id: 'galaxy', os: 'android', name: 'Galaxy' },
    { id: 'ipad', os: 'ios', name: 'iPad' },
  ];
  const pairing = Object.assign(new EventEmitter(), { list: () => pair });
  const settings = { hub: { shareServe: true, shareFolder: '/legacy' } };
  let saves = 0;
  const api = createSharedFolders({ getSettings: () => settings, pairing, choose: async () => dir,
    save: () => saves++, changed() {} });
  return { api, pair, pairing, settings, saves: () => saves };
}

test('adds without access, assigns a paired Galaxy, and revokes that assignment on Forget', async (t) => {
  const { api, pair, pairing, settings, saves } = await setup(t);
  assert.deepEqual(await api.act({ do: 'add' }), { ok: true });
  const { id, devices } = api.snapshot().sharedFolderShares[0];
  assert.deepEqual(devices, []);
  assert.deepEqual(api.snapshot().sharedFolderDevices, [{ id: 'galaxy', name: 'Galaxy' }]);
  assert.deepEqual(await api.act({ do: 'setDevices', id, devices: ['galaxy'] }), { ok: true });
  assert.deepEqual(api.snapshot().sharedFolderShares[0].devices, ['galaxy']);
  pair.shift();
  pairing.emit('change');
  assert.deepEqual(api.snapshot().sharedFolderShares[0].devices, []);
  pair.push({ id: 'galaxy', os: 'android', name: 'Galaxy' });
  pairing.emit('change');
  assert.deepEqual(api.snapshot().sharedFolderShares[0].devices, []);
  assert.deepEqual(await api.act({ do: 'remove', id }), { ok: true });
  assert.deepEqual(api.snapshot().sharedFolderShares, []);
  assert.equal(saves(), 4);
  assert.equal(settings.hub.shareServe, true);
  assert.equal(settings.hub.shareFolder, '/legacy');
});

test('rejects duplicate folders, unpaired grants, and a picker opened by a retired window', async (t) => {
  const { api, settings, saves } = await setup(t);
  let active = true;
  const work = api.act({ do: 'add' }, () => active);
  active = false;
  assert.deepEqual(await work, { ok: false, why: 'cancelled' });
  assert.deepEqual(await api.act({ do: 'add' }), { ok: true });
  assert.deepEqual(await api.act({ do: 'add' }), { ok: false, why: 'duplicate' });
  const { id } = settings.hub.sharedFolders[0];
  assert.deepEqual(await api.act({ do: 'setDevices', id, devices: ['galaxy', 'unknown'] }), { ok: false, why: 'invalid' });
  assert.deepEqual(await api.act({ do: 'setDevices', id, devices: ['ipad'] }), { ok: false, why: 'invalid' });
  assert.deepEqual(settings.hub.sharedFolders[0].devices, []);
  assert.equal(saves(), 1);
});
