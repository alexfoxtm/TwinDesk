// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The headless install contract (shared/iossign-host.js --install-developer): the argv gate, the
// exact UDID, an absolute --user-data, the no-Apple-sign-in renewer, and the manual install's
// force/keepNewerInstalled defaults. Device and Apple calls are stand-ins: no devicectl, no network.
'use strict';

const assert = require('assert');
const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const HOST = path.join(__dirname, '..', 'iossign-host.js');
// The UDID forms the contract accepts: 8-16 hex, or one 40-hex string (case-insensitive).
const UDID = '00008110-0002285C02BA801E';
const CORE_ID = '00000000-0000-0000-0000-000000000000';
const APP = 'io.github.alexfoxtm.twindesk.ios';
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'iossign-headless-'));
const contractFile = path.join(dir, 'contract.json');
const standInFile = path.join(dir, 'stand-in.js');

// Loaded before iossign-host.js in the accepted run. It answers as a Mac, hands the host a
// developer whose list/apps/install are fixtures, and makes the Apple renewer absent (null), so
// nothing here can reach a device or Apple.
fs.writeFileSync(standInFile, `'use strict';
const Module = require('module');
const fs = require('fs');
Object.defineProperty(process, 'platform', { value: 'darwin' });
const UDID = ${JSON.stringify(UDID)};
const record = {};
const developer = {
  STORED: (userData) => userData + '/ios-developer/TwinDesk.ipa',
  IPA: '/app/ios-developer/TwinDesk.ipa',
  create(options) {
    record.renewer = options.renewer === null ? null : 'present';
    record.ipas = options.ipas.length;
    return {
      bundled: () => false,
      list: async () => [{ udid: UDID, coreId: ${JSON.stringify(CORE_ID)}, name: 'Stand-in iPhone', klass: 'iPhone', connection: 'usb' }],
      apps: async () => null,
      install: async (selected, signal, options) => {
        record.install = { udid: selected.udid, force: options.force, keepNewerInstalled: options.keepNewerInstalled,
          requireNewer: options.requireNewer, renewWithin: options.renewWithin, minExpiry: options.minExpiry };
        fs.writeFileSync(process.env.CONTRACT_OUT, JSON.stringify(record));
        return { udid: UDID, bundleId: ${JSON.stringify(APP)}, version: '3.3.4', build: '172', expires: 4102444800 };
      },
      close() {},
    };
  },
};
const load = Module._load;
Module._load = function (request, parent, isMain) {
  if (parent && String(parent.filename).endsWith('iossign-host.js')) {
    if (request === '../mac/ios-developer-sign.js') return developer;
    if (request === '../mac/ios-provision-profiles.js') return { create: () => null };
  }
  return load.call(this, request, parent, isMain);
};
`);

function run(args, { standIn = false } = {}) {
  const argv = [...(standIn ? ['--require', standInFile] : []), HOST, ...args];
  return spawnSync(process.execPath, argv, { encoding: 'utf8', timeout: 60000,
    env: { ...process.env, CONTRACT_OUT: contractFile } });
}

// A malformed UDID is refused by installFromCommand itself (exit 1, no install).
const malformed = run(['--install-developer', '00008110-0002285C02BA801']);
assert.strictEqual(malformed.status, 1, 'a malformed UDID fails');
assert.match(malformed.stderr, /Use --install-developer with the exact iPhone or iPad UDID on a Mac/);
assert.ok(!fs.existsSync(contractFile), 'and reaches no install');

// --user-data must be absolute: the gate refuses before any install.
const relative = run(['--install-developer', UDID, '--user-data', 'relative/profile']);
assert.strictEqual(relative.status, 1, 'a relative --user-data fails');
assert.match(relative.stderr, /Usage: node iossign-host\.js --install-developer UDID/);
assert.ok(!fs.existsSync(contractFile), 'and reaches no install');

// The exact UDID with an absolute --user-data is accepted, and the manual install's contract holds.
const accepted = run(['--install-developer', UDID, '--user-data', path.join(dir, 'profile')], { standIn: true });
assert.strictEqual(accepted.status, 0, accepted.stderr);
const printed = accepted.stdout.trim().split('\n').filter(Boolean).at(-1);
assert.strictEqual(JSON.parse(printed).udid, UDID, 'the receipt is for the exact UDID');
const contract = JSON.parse(fs.readFileSync(contractFile, 'utf8'));
assert.strictEqual(contract.renewer, null, 'no Apple sign-in: the renewer is absent');
assert.strictEqual(contract.ipas, 2, 'the stored IPA, then the app copy');
assert.strictEqual(contract.install.udid, UDID);
assert.strictEqual(contract.install.force, true, 'a headless install is a manual install');
assert.strictEqual(contract.install.keepNewerInstalled, false, 'it installs over whatever is there');
assert.strictEqual(contract.install.requireNewer, false);
assert.strictEqual(contract.install.minExpiry, 0);
assert.strictEqual(contract.install.renewWithin, 3 * 86400);

// The renewer null path exists downstream too: the Mac developer tolerates no renewer (no
// Xcode/Apple call is offered), which is what makes the headless run sign-in free.
const macDeveloper = require('../../mac/ios-developer-sign.js').create({ renewer: null });
assert.strictEqual(macDeveloper.accountStatus, undefined);
assert.strictEqual(macDeveloper.watchAccount, undefined);

fs.rmSync(dir, { recursive: true, force: true });
console.log('iossign-headless: ok');
