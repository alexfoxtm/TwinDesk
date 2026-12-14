// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The headless install contract (shared/iossign-host.js --install-developer): the argv gate, the
// exact UDID, an absolute --user-data, the live renewer developerFor passes, and the manual
// install's force/keepNewerInstalled defaults. Device and Apple calls are stand-ins: no devicectl,
// no network, no Xcode.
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
const SIGN_IN = 'Sign in to Xcode › Settings › Accounts';
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'iossign-headless-'));
const standInFile = path.join(dir, 'stand-in.js');

// Loaded before iossign-host.js in the accepted runs. It answers as a Mac, hands the host a
// developer whose list/apps are fixtures, and gives it a renewer with the real shape
// (mac/ios-provision-profiles.js): current while the profiles are valid, SIGN_IN without an
// Xcode team, and a throw when there are no profiles. RENEWER_CASE picks which one this run
// models. The developer's install models mac/ios-developer-sign.js install(): a manual install
// (force) always asks the renewer, reports it through onRenewal, and still installs over valid
// cached profiles when the renewal is blocked. Nothing here can reach a device or Apple.
fs.writeFileSync(standInFile, `'use strict';
const Module = require('module');
const fs = require('fs');
Object.defineProperty(process, 'platform', { value: 'darwin' });
const UDID = ${JSON.stringify(UDID)};
const APP = ${JSON.stringify(APP)};
const SIGN_IN = ${JSON.stringify(SIGN_IN)};
const RENEW_FAILED = 'Xcode could not renew TwinDesk’s profiles';
const NONE_NOT_RENEWED = 'Xcode has no TwinDesk profiles for this device. Prepare them in Xcode, then Refresh now';
const CASE = process.env.RENEWER_CASE || 'current';
const record = { case: CASE };
const renewer = {
  accountStatus: async () => 'ready',
  accountPrefsKey: () => 'stub',
  watchAccount: () => () => {},
  setCheck(signal, check) { record.check = typeof check?.validate === 'function'; },
  clearCheck() { record.checkCleared = true; },
  async renew(signal, { udid } = {}) {
    record.renew = udid;
    if (CASE === 'signedOut') return { state: 'account', message: SIGN_IN };
    if (CASE === 'noProfiles') throw new Error('Xcode needs to prepare TwinDesk for the selected device');
    return { state: 'current', message: '' };
  },
};
const developer = {
  STORED: (userData) => userData + '/ios-developer/TwinDesk.ipa',
  IPA: '/app/ios-developer/TwinDesk.ipa',
  create(options) {
    const renewer = options.renewer;
    record.renewer = renewer && typeof renewer.renew === 'function' ? 'live' : String(renewer);
    record.accountStatus = typeof renewer?.accountStatus;
    record.ipas = options.ipas.length;
    return {
      accountStatus: renewer?.accountStatus,
      bundled: () => false,
      list: async () => [{ udid: UDID, coreId: ${JSON.stringify(CORE_ID)}, name: 'Stand-in iPhone', klass: 'iPhone', connection: 'usb' }],
      apps: async () => null,
      install: async (selected, signal, options) => {
        record.install = { udid: selected.udid, force: options.force, keepNewerInstalled: options.keepNewerInstalled,
          requireNewer: options.requireNewer, renewWithin: options.renewWithin, minExpiry: options.minExpiry };
        if (options.force && typeof renewer?.setCheck === 'function') {
          renewer.setCheck(signal, { validate: async () => CASE !== 'noProfiles' });
        }
        let outcome;
        try { outcome = await renewer.renew(signal, { udid: selected.udid }); }
        catch { outcome = { state: 'failed', message: RENEW_FAILED }; }
        finally { renewer?.clearCheck?.(signal); }
        record.outcome = outcome.state;
        options.onRenewal?.({ ...outcome, before: 0, after: 0 });
        // mac/ios-developer-sign.js install(): with no cached profiles the run fails. A failed
        // renewal names the missing profiles; an apparently current one leaves the scan error.
        if (CASE === 'noProfiles') {
          throw new Error(outcome.state === 'account' ? outcome.message
            : outcome.state === 'current' ? 'Xcode needs to prepare TwinDesk for the selected device'
            : NONE_NOT_RENEWED);
        }
        fs.writeFileSync(process.env.CONTRACT_OUT, JSON.stringify(record));
        return { udid: UDID, bundleId: APP, version: '3.3.4', build: '172', expires: 4102444800 };
      },
      close() {},
    };
  },
};
const load = Module._load;
Module._load = function (request, parent, isMain) {
  if (parent && String(parent.filename).endsWith('iossign-host.js')) {
    if (request === '../mac/ios-developer-sign.js') return developer;
    if (request === '../mac/ios-provision-profiles.js') return { create: () => renewer };
  }
  return load.call(this, request, parent, isMain);
};
`);

function run(args, { standIn = false, renewerCase = '' } = {}) {
  const argv = [...(standIn ? ['--require', standInFile] : []), HOST, ...args];
  const out = path.join(dir, `contract-${renewerCase || 'gate'}.json`);
  const r = spawnSync(process.execPath, argv, { encoding: 'utf8', timeout: 60000,
    env: { ...process.env, CONTRACT_OUT: out, ...(renewerCase ? { RENEWER_CASE: renewerCase } : {}) } });
  return { status: r.status, stdout: r.stdout, stderr: r.stderr, out };
}
const lastJson = (r) => JSON.parse(r.stdout.trim().split('\n').filter(Boolean).at(-1));
const readOut = (r) => JSON.parse(fs.readFileSync(r.out, 'utf8'));

// A malformed UDID is refused by installFromCommand itself (exit 1, no install).
const malformed = run(['--install-developer', '00008110-0002285C02BA801']);
assert.strictEqual(malformed.status, 1, 'a malformed UDID fails');
assert.match(malformed.stderr, /Use --install-developer with the exact iPhone or iPad UDID on a Mac/);
assert.ok(!fs.existsSync(malformed.out), 'and reaches no install');

// --user-data must be absolute: the gate refuses before any install.
const relative = run(['--install-developer', UDID, '--user-data', 'relative/profile']);
assert.strictEqual(relative.status, 1, 'a relative --user-data fails');
assert.match(relative.stderr, /Usage: node iossign-host\.js --install-developer UDID/);
assert.ok(!fs.existsSync(relative.out), 'and reaches no install');

const acceptedArgs = ['--install-developer', UDID, '--user-data', path.join(dir, 'profile')];

// Profiles valid: the renewer is asked (force) and answers current, so the install needs no
// Apple sign-in, and the manual install's contract holds.
const accepted = run(acceptedArgs, { standIn: true, renewerCase: 'current' });
assert.strictEqual(accepted.status, 0, accepted.stderr);
const receipt = lastJson(accepted);
assert.strictEqual(receipt.udid, UDID, 'the receipt is for the exact UDID');
assert.strictEqual(receipt.renewal.message, '', 'a current renewal needs no Apple sign-in');
assert.ok(!/Sign in to Xcode/.test(accepted.stdout + accepted.stderr), 'and never mentions it');
const contract = readOut(accepted);
assert.strictEqual(contract.renewer, 'live', 'the host passes the renewer developerFor builds, never null');
assert.strictEqual(contract.accountStatus, 'function', 'the Mac developer exposes the renewer’s account status');
assert.strictEqual(contract.renew, UDID, 'force: true asked the renewer for the exact device');
assert.strictEqual(contract.outcome, 'current', 'the renewer answered current');
assert.strictEqual(contract.check, true, 'Refresh now records the profile check for the renewal');
assert.strictEqual(contract.checkCleared, true, 'and clears it afterwards');
assert.strictEqual(contract.ipas, 2, 'the stored IPA, then the app copy');
assert.strictEqual(contract.install.udid, UDID);
assert.strictEqual(contract.install.force, true, 'a headless install is a manual install');
assert.strictEqual(contract.install.keepNewerInstalled, false, 'it installs over whatever is there');
assert.strictEqual(contract.install.requireNewer, false);
assert.strictEqual(contract.install.minExpiry, 0);
assert.strictEqual(contract.install.renewWithin, 3 * 86400);

// No Xcode team: the renewer answers SIGN_IN. A blocked renewal still installs with valid cached
// profiles, and the sign-in message reaches the receipt.
const signedOut = run(acceptedArgs, { standIn: true, renewerCase: 'signedOut' });
assert.strictEqual(signedOut.status, 0, signedOut.stderr);
assert.strictEqual(readOut(signedOut).outcome, 'account', 'without a team the renewer reports the account');
assert.strictEqual(lastJson(signedOut).renewal.message, SIGN_IN, 'and the receipt says to sign in');

// No profiles: the renewer throws, nothing is cached to install, so the run exits 1.
const noProfiles = run(acceptedArgs, { standIn: true, renewerCase: 'noProfiles' });
assert.strictEqual(noProfiles.status, 1, 'with no profiles the install fails');
assert.match(noProfiles.stderr, /Xcode has no TwinDesk profiles for this device/);
assert.ok(!fs.existsSync(noProfiles.out), 'and no install is recorded');

// A live renewer is wired straight through: the Mac developer exposes its account status and
// watcher (mac/ios-developer-sign.js). A null renewer is not a production configuration.
const live = { accountStatus: async () => 'ready', watchAccount: () => () => {} };
const macDeveloper = require('../../mac/ios-developer-sign.js').create({ renewer: live });
assert.strictEqual(macDeveloper.accountStatus, live.accountStatus);
assert.strictEqual(macDeveloper.watchAccount, live.watchAccount);

fs.rmSync(dir, { recursive: true, force: true });
console.log('iossign-headless: ok');
