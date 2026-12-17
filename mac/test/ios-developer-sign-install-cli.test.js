// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { installCommand } = require('../ios-developer-sign.js');

// Synthetic identities only: no real UDID, certificate, team or Apple ID.
const IPAD = '00008142-AAAAAAAAAAAAAAAA';
const IPHONE = '00008110-BBBBBBBBBBBBBBBB';
const CORE = 'AAA00000-1000-4000-8000-000000000000';
const device = {
  udid: IPAD, coreId: CORE, klass: 'iPad', name: 'Test Tablet',
  usb: true, wifi: false, connection: 'usb', developerMode: 'on',
};

// The signer is replaced whole: the device list, lock state and install() are stubs, so no
// device tool runs, no bundle is signed, and nothing touches the network.
function stubSigner(devices, calls, { locked = false } = {}) {
  return () => ({
    list: async () => {
      calls.push('list');
      return devices;
    },
    lockState: async (d) => {
      calls.push(`lock ${d.udid}`);
      return { passcodeRequired: locked };
    },
    install: async (d) => {
      calls.push(`install ${d.udid}`);
      return { udid: d.udid, bundleId: 'io.github.alexfoxtm.twindesk.ios' };
    },
  });
}

test('--install resolves one listed device and calls install once', async () => {
  const calls = [];
  const receipt = await installCommand(['--device', IPAD.toLowerCase()], {
    signerFor: stubSigner([device], calls), log: () => {},
  });
  assert.deepEqual(calls, ['list', `lock ${IPAD}`, `install ${IPAD}`]);
  assert.equal(receipt.udid, IPAD);
});

for (const [label, devices, locked] of [
  ['no match', [{ ...device, udid: IPHONE }], false],
  ['more than one match', [device, { ...device }], false],
  ['locked device', [device], true],
]) {
  test(`--install refuses a ${label} without calling install`, async () => {
    const calls = [];
    await assert.rejects(installCommand(['--device', IPAD], {
      signerFor: stubSigner(devices, calls, { locked }), log: () => {},
    }), locked ? /Connect or unlock/ : undefined);
    assert.equal(calls.includes('list'), true);
    if (locked) assert.ok(calls.includes(`lock ${IPAD}`), 'the lock state was checked');
    assert.ok(!calls.some((call) => call.startsWith('install')), 'install() was not called');
  });
}

test('--install refuses a malformed id before the device list is read', async () => {
  const calls = [];
  await assert.rejects(installCommand(['--device', 'not-a-udid'], {
    signerFor: stubSigner([device], calls), log: () => {},
  }), /exact iPhone or iPad UDID/);
  assert.deepEqual(calls, []);
});

test('--ipa accepts one absolute existing path and refuses a relative or missing one', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ios-install-cli-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const ipa = path.join(dir, 'TwinDesk.ipa');
  await fs.writeFile(ipa, '');
  const chosen = [];
  const factory = (value) => {
    chosen.push(value);
    return stubSigner([device], [])();
  };
  const deps = { signerFor: factory, log: () => {} };
  await installCommand(['--device', IPAD, '--ipa', ipa], deps);
  assert.deepEqual(chosen, [ipa]);
  for (const refused of ['TwinDesk.ipa', ipa + '.missing']) {
    chosen.length = 0;
    await assert.rejects(installCommand(['--device', IPAD, '--ipa', refused], deps));
    assert.deepEqual(chosen, [], `${refused} is refused before the signer is created`);
  }
});
