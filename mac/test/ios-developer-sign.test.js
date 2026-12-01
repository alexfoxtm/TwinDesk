// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
'use strict';

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { EventEmitter } = require('node:events');
const { test } = require('node:test');
const { create, pairedDevices, pinnedIdentity, TEAM, IDENTITY, APP } = require('../ios-developer-sign.js');
const { IosSign, mergeDevices, T } = require('../../shared/iossign.js');

const IPAD = '00008142-AAAAAAAAAAAAAAAA';
const IPHONE = '00008110-BBBBBBBBBBBBBBBB';
const CORE = 'AAA00000-1000-4000-8000-000000000000';
const valid = `  1) ${IDENTITY} "Apple Development: Test fixture (86RNYWFF97)"\n     1 valid identities found`;
const ids = [APP, APP + '.broadcast', APP + '.share'];
const device = {
  identifier: CORE, hardwareProperties: { udid: IPAD, deviceType: 'iPad' },
  deviceProperties: { name: 'Test Tablet', developerModeStatus: 'enabled' },
  connectionProperties: { pairingState: 'paired', transportType: 'localNetwork' },
};
const target = pairedDevices([device])[0];
const next = () => new Promise(setImmediate);

async function fixture(t) {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'ios-developer-test-'));
  t.after(() => fs.rm(temp, { force: true, recursive: true }));
  const ipa = path.join(temp, 'TwinDesk.ipa');
  const profileDir = path.join(temp, 'profiles');
  await fs.writeFile(ipa, '');
  await fs.mkdir(profileDir);
  const leaf = Buffer.from('synthetic certificate');
  const realHash = crypto.createHash;
  t.mock.method(crypto, 'createHash', (algorithm) => {
    const hash = realHash(algorithm);
    return { update: (data) => Buffer.isBuffer(data) && data.equals(leaf)
      ? { digest: () => IDENTITY.toLowerCase() } : hash.update(data) };
  });
  t.mock.method(crypto, 'X509Certificate', function () {
    return { subject: `OU=${TEAM}`, validFrom: '2020-01-01', validTo: '2100-01-01' };
  });
  const ends = Math.floor(Date.now() / 1000) + 86400;
  const profiles = ids.map((id, i) => ({
    Entitlements: { 'application-identifier': `${TEAM}.${id}`, 'get-task-allow': true,
      'com.apple.developer.team-identifier': TEAM, 'keychain-access-groups': [`${TEAM}.*`] },
    TeamIdentifier: [TEAM], Platform: ['iOS'], ProvisionedDevices: [IPAD],
    ExpirationDate: new Date((ends + (i === 1 ? 0 : 3)) * 1000).toISOString(),
    DeveloperCertificates: `<array><data>${leaf.toString('base64')}</data></array>`,
  }));
  await Promise.all(profiles.map((p, i) => fs.writeFile(path.join(profileDir, i + '.mobileprovision'), JSON.stringify(p))));
  const calls = [];
  const f = { valid, devices: [device], profiles, ends, calls, profileDir, ipa, temp };
  f.exec = async (file, args, options) => {
    options.signal?.throwIfAborted();
    calls.push([file, ...args]);
    let stdout = '';
    if (file === '/usr/bin/xcrun') {
      let result;
      const action = args.slice(1, 4).join(' ');
      if (action.startsWith('list devices')) result = { devices: f.devices };
      else if (action === 'device info lockState') result = { passcodeRequired: !!f.locked };
      else if (action === 'device info apps') result = { apps: [] };
      else if (action === 'device install app') result = { installedApplications: [{ bundleID: APP }] };
      else assert.fail(action);
      if (!action.startsWith('list devices')) assert.equal(args[args.indexOf('--device') + 1], CORE);
      stdout = JSON.stringify({ result });
    } else if (file === '/usr/bin/security') {
      stdout = args[0] === 'find-identity' ? f.valid : await fs.readFile(args.at(-1), 'utf8');
    } else if (file === '/usr/bin/plutil' && args[0] === '-extract') {
      const plist = JSON.parse(await fs.readFile(args.at(-1), 'utf8'));
      stdout = args[2] === 'json' ? JSON.stringify(plist[args[1]]) : plist[args[1]];
    } else if (file === '/usr/bin/ditto') {
      const app = path.join(args.at(-1), 'Payload', 'TwinDesk.app');
      const bundles = [app, path.join(app, 'PlugIns', 'Broadcast.appex'), path.join(app, 'PlugIns', 'Share.appex')];
      for (const [i, bundle] of bundles.entries()) {
        await fs.mkdir(bundle, { recursive: true });
        await fs.writeFile(path.join(bundle, 'Info.plist'), JSON.stringify({
          CFBundleIdentifier: ids[i], CFBundleShortVersionString: '3.2.1', UIDeviceFamily: [1, 2],
        }));
      }
    }
    return { stdout };
  };
  f.developer = create({ exec: f.exec, ipa, tmp: temp, profileDirs: [profileDir] });
  return f;
}

test('a paired iPad joins USB discovery and refreshes through the pinned CoreDevice path on its own schedule', async (t) => {
  const f = await fixture(t);
  const mux = [{ udid: IPHONE, klass: 'iPhone', name: 'Test Phone', usb: true },
    { udid: IPAD.toLowerCase(), name: 'from USB', usb: true }];
  const core = await f.developer.list();
  const [phone, ipad] = mergeDevices(mux, core);
  assert.equal(phone.udid, IPHONE);
  assert.deepEqual(ipad, { udid: IPAD, coreId: CORE, muxUdid: IPAD.toLowerCase(), klass: 'iPad', name: 'Test Tablet', usb: true, wifi: true });
  const signal = new AbortController().signal;
  const receipt = await f.developer.install(ipad, signal);
  assert.equal(receipt.expires, f.ends);
  assert.equal(receipt.team, TEAM);
  assert.equal(receipt.identity, IDENTITY);
  assert.equal(receipt.components.length, 3);
  const signs = f.calls.filter((c) => c[0] === '/usr/bin/codesign' && c.includes('--sign'));
  assert.equal(signs.length, 3);
  assert.ok(signs.every((c) => c[c.indexOf('--sign') + 1] === IDENTITY));
  assert.match(signs.at(-1).at(-1), /TwinDesk\.app$/);
  assert.equal((await f.developer.install(ipad, signal, { minExpiry: receipt.expires, requireNewer: true })), null);
  assert.equal(f.calls.filter((c) => c[2] === 'device' && c[3] === 'install').length, 1);

  let cfg = { on: false, alone: IPHONE.toLowerCase(), auto: true, localInstalls: { [IPAD]: receipt } };
  const link = new EventEmitter();
  link.send = () => {};
  const schedule = [];
  const developer = { ...f.developer, async install(d, s, opts) { schedule.push({ d, s, opts }); return null; } };
  const service = new IosSign({ link, developer, cfg: () => cfg, setCfg: (x) => { cfg = { ...cfg, ...x }; } });
  t.after(() => service.close());
  service._release = () => {};
  service.devices = [phone, ipad];
  service.info = {};
  assert.equal(service.view.mode, 'apple', 'legacy preferences retain Apple ID mode');
  assert.equal(service.view.udid, IPHONE, 'legacy lowercase selection migrates to the exact device');
  // The Apple ID scheduler can refresh a previously enrolled device without
  // using an IPA the person has just chosen for a different one.
  cfg = { ...cfg, on: true, keptFacts: { [IPAD]: { signedIn: true } } };
  const state = { xcode_token: 'fixture' };
  service.vault = { load: () => JSON.stringify({ [IPAD]: state }) };
  service.ipa = '/chosen-for-the-iphone.ipa';
  service.apps[IPAD] = [{ bundleId: APP + '.TESTTEAM12', expires: receipt.expires, twindesk: true }];
  const requests = [];
  service._start = (run, req) => requests.push(req);
  service._auto();
  assert.equal(requests.length, 1);
  assert.equal(requests[0].udid, IPAD);
  assert.equal(requests[0].ipa, undefined);
  assert.equal(service.ipa, '/chosen-for-the-iphone.ipa');

  cfg = { ...cfg, on: true, mode: 'developer', localDevice: IPHONE };
  service._auto();
  assert.equal(schedule[0].d.udid, IPAD);
  const { onRenewal, ...opts } = schedule[0].opts;
  assert.deepEqual(opts, { minExpiry: receipt.expires, requireNewer: true, renewWithin: 3 * 86400, force: false });
  assert.equal(typeof onRenewal, 'function');
  await next();
  service._auto();
  assert.equal(schedule.length, 1, 'bounded retry even when Xcode had no newer profile');
  assert.equal(service.view.devices.find((d) => d.udid === IPAD).expires, f.ends);
  assert.equal(await service.installDeveloper(IPAD), null, 'manual actions must use the current selection');
  link.current = { os: 'ios', id: 'paired-session' };
  link.emit(T.SET, { on: false });
  assert.equal(cfg.on, true, 'the legacy wire cannot change developer mode');
});

test('unpaired, locked, wrong certificate or wrong profile cannot start installation', async (t) => {
  const f = await fixture(t);
  const signal = new AbortController().signal;
  f.locked = true;
  await assert.rejects(f.developer.install(target, signal), /Connect or unlock the iPad/);
  f.locked = false;
  f.devices = [{ ...device, connectionProperties: { ...device.connectionProperties, pairingState: 'unpaired' } }];
  await assert.rejects(f.developer.install(target, signal), /Connect or unlock the iPad/);
  f.devices = [device];
  f.valid = valid.replace(IDENTITY, 'A'.repeat(40));
  assert.equal(pinnedIdentity(f.valid), false);
  await assert.rejects(f.developer.install(target, signal), /certificate is unavailable/);
  f.valid = valid;
  const wrong = path.join(f.profileDir, '2.mobileprovision');
  for (const patch of [{ ProvisionedDevices: [IPHONE] }, { TeamIdentifier: ['OTHERTEAM1'] },
    { DeveloperCertificates: '<array><data>YQ==</data></array>' }]) {
    await fs.writeFile(wrong, JSON.stringify({ ...f.profiles[2], ...patch }));
    await assert.rejects(f.developer.install(target, signal), /Xcode needs to prepare TwinDesk/);
  }
  await assert.rejects(create({ exec: f.exec, ipas: [f.ipa + '.stored-missing', f.ipa + '.bundled-missing'] }).install(target, signal), /^Error: No TwinDesk iPad build stored yet$/);
  assert.ok(!f.calls.some((c) => c[0] === '/usr/bin/codesign' || c[3] === 'install'), 'no ad-hoc or Apple ID fallback');

  const calls = [];
  let finish;
  const link = Object.assign(new EventEmitter(), { send() {} });
  let cfg = { on: false, mode: 'developer', localDevice: IPAD, auto: false };
  const developer = { ...f.developer, install(d, s) {
    calls.push(d.udid);
    return new Promise((resolve) => { finish = () => { assert.equal(s.aborted, true); resolve({ expires: f.ends }); }; });
  } };
  const service = new IosSign({ link, developer, cfg: () => cfg, setCfg: (x) => { cfg = { ...cfg, ...x }; } });
  service.devices = [{ ...target }, { udid: IPHONE, coreId: 'other' }];
  cfg.on = true;
  const started = service.installDeveloper(IPAD);
  service.set({ udid: IPHONE });
  finish();
  assert.equal(await started, null);
  assert.equal(cfg.localInstalls, undefined, 'late result cannot report a canceled install');
  assert.deepEqual(calls, [IPAD]);
  service.close();
});

for (const mode of ['developer', 'apple']) test(`the sole eligible device replaces a missing ${mode} selection without inheriting it`, async (t) => {
  const ipad = { ...target, muxUdid: IPAD };
  const phone = { udid: IPHONE, name: 'Remembered iPhone', coreId: 'phone', muxUdid: IPHONE };
  const ineligible = { udid: '00008111-CCCCCCCCCCCCCCCC', coreId: 'other' };
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'ios-selection-test-'));
  t.after(() => fs.rm(temp, { force: true, recursive: true }));
  const file = path.join(temp, 'Remembered.ipa');
  await fs.writeFile(file, '');
  await fs.writeFile(path.join(temp, 'TwinDesk.ipa'), '');
  await fs.mkdir(path.join(temp, IPHONE));
  await fs.writeFile(path.join(temp, IPHONE, 'TwinDesk.ipa'), '');

  const link = Object.assign(new EventEmitter(), { current: { os: 'ios', id: 'old-phone' }, send() {} });
  const config = { mode, on: false, localDevice: IPHONE, appleDevice: IPHONE, device: { 'old-phone': IPHONE } };
  let cfg = config;
  const installs = [];
  const developer = { bundled: () => true, install: async (d) => { installs.push(d.udid); return null; } };
  let vaultReads = 0;
  const vault = { exists: () => true, load: () => {
    vaultReads++;
    return JSON.stringify({ [IPHONE]: { xcode_token: 'old-phone-fixture' } });
  } };
  const sign = new IosSign({ link, developer, vault, cfg: () => cfg, setCfg: (x) => { cfg = { ...cfg, ...x }; }, cacheDir: temp });
  t.after(() => sign.close());
  sign._look = () => {};
  sign.info = { anyIpa: true };
  sign.devices = [phone];
  cfg = { ...cfg, on: true };
  if (mode === 'apple') {
    assert.equal(sign.view.twindeskIpa, true, 'the exact device’s stored IPA is still usable');
    sign.setIpa(file);
  }
  sign.pending = { udid: IPHONE, state: { token: 'old-phone-fixture' } };
  sign.apps[IPAD] = [{ bundleId: APP + '.TESTTEAM12', expires: 1, twindesk: true }];
  sign.devices = [ipad, mode === 'apple' ? ineligible : { ...ineligible, coreId: '', muxUdid: ineligible.udid }];

  assert.equal(sign.view.udid, IPAD, mode + ' exposes the only eligible app-install target');
  assert.equal(sign.view.ipa, '', 'the previous device’s IPA is unavailable');
  assert.equal(sign.view.twindeskIpa, false, 'the unscoped cache has no exact device owner');
  assert.equal(sign.view.pending, false);
  assert.equal(sign.view.session?.udid || '', '', 'the authenticated session is still bound to the missing device');
  assert.deepEqual(cfg.device, config.device);
  assert.equal(cfg.localDevice, IPHONE);
  assert.equal(cfg.appleDevice, IPHONE);
  if (mode === 'apple') {
    const requests = [];
    sign._start = (run, req) => requests.push(req);
    sign._auto();
    assert.deepEqual(requests, []);
    assert.equal(vaultReads, 0, 'a vault without exact consent metadata cannot authorize fallback refresh');
    sign.setIpa(file, IPHONE); // A dialog opened for the old device completed late.
    assert.equal(sign.view.ipa, '');
    sign.signIn({ udid: IPAD, email: 'fixture@example.test', password: 'fixture' });
    assert.equal(requests[0].udid, IPAD);
    for (const key of ['ipa', 'twindesk_ipa', 'state']) assert.equal(requests[0][key], undefined);
  } else {
    sign._auto();
    assert.deepEqual(installs, [], 'a fallback is not automatically enrolled');
    await sign.installDeveloper(IPAD);
    assert.deepEqual(installs, [IPAD]);
    assert.equal(cfg.localInstalls, undefined);
  }

  sign.devices = [ipad, phone];
  assert.equal(sign.view.udid, IPHONE, 'the explicit choice wins again when it reconnects');
  sign.set({ udid: IPAD });
  assert.equal(sign.view.udid, IPAD);
  assert.deepEqual(cfg.device, config.device, 'the picker cannot rebind an app session');
  assert.equal(cfg.localInstalls, undefined, 'the picker cannot enroll automatic installs');
});

test('a bound legacy device can pause its offline refresh while another device is selected', (t) => {
  const messages = [];
  const link = Object.assign(new EventEmitter(), { current: { os: 'ios', id: 'bound', name: 'My iPhone' }, send: (m) => messages.push(m) });
  let cfg = { mode: 'apple', on: false, appleDevice: IPHONE, device: { bound: IPHONE } };
  const sign = new IosSign({ link, developer: { bundled: () => true }, cfg: () => cfg, setCfg: (x) => { cfg = { ...cfg, ...x }; } });
  t.after(() => sign.close());
  sign._look = () => {};
  sign.info = {};
  sign.devices = [{ ...target, muxUdid: IPAD }];
  cfg = { ...cfg, on: true };
  sign.set({ udid: IPHONE, deviceAuto: false });
  assert.equal(cfg.deviceAuto?.[IPHONE], false);
  assert.equal(sign.view.session.auto, false);
  link.emit(T.STATE, { expires: 1, signedIn: true });
  assert.ok(!messages.some((m) => m.t === T.WANT));
  sign.set({ udid: IPHONE, deviceAuto: true });
  sign._auto();
  assert.equal(messages.filter((m) => m.t === T.WANT).length, 1);
  assert.equal(sign.view.udid, IPAD);
  assert.equal(cfg.appleDevice, IPHONE, 'changing the offline toggle cannot select another device');
});

test('the stored fork IPA wins over the legacy bundled copy and reports its checked version', async (t) => {
  const f = await fixture(t);
  const stored = path.join(f.temp, 'userData', 'ios-developer', 'TwinDesk.ipa');
  const bundled = f.ipa;
  const developer = create({ exec: f.exec, ipas: [stored, bundled], tmp: f.temp, profileDirs: [f.profileDir] });
  assert.deepEqual(developer.source(), { file: bundled, kind: 'bundled' }, 'legacy fallback only when nothing is stored');
  assert.equal((await developer.stored()).kind, 'bundled');
  await fs.mkdir(path.dirname(stored), { recursive: true });
  await fs.writeFile(stored, 'fork');
  assert.deepEqual(developer.source(), { file: stored, kind: 'stored' });
  assert.deepEqual(await developer.stored(), { kind: 'stored', version: '3.2.1', file: stored, valid: true });
  assert.deepEqual(developer.storedInfo(), { kind: 'stored', version: '3.2.1', file: stored, valid: true });
  const from = f.calls.length;
  const receipt = await developer.install(target, new AbortController().signal);
  assert.equal(receipt.ipa, 'stored');
  const unpacked = f.calls.slice(from).filter((c) => c[0] === '/usr/bin/ditto').map((c) => c.at(-2));
  assert.equal(unpacked.at(-1), stored, 'the install unpacks the stored IPA');
  assert.ok(!unpacked.includes(bundled));

  // Inventory rules: exact Payload/TwinDesk.app, the three IDs, iPhone and iPad.
  const realExec = f.exec;
  for (const broken of ['name', 'family', 'extra', 'version']) {
    f.exec = async (file, args, options) => {
      const r = await realExec(file, args, options);
      if (file === '/usr/bin/ditto') {
        const app = path.join(args.at(-1), 'Payload', 'TwinDesk.app');
        if (broken === 'name') await fs.rename(app, path.join(args.at(-1), 'Payload', 'Other.app'));
        if (broken === 'extra') await fs.mkdir(path.join(app, 'PlugIns', 'Extra.appex'));
        if (broken === 'family' || broken === 'version') {
          const info = path.join(app, 'Info.plist');
          const plist = JSON.parse(await fs.readFile(info, 'utf8'));
          if (broken === 'family') plist.UIDeviceFamily = [1];
          else plist.CFBundleShortVersionString = '';
          await fs.writeFile(info, JSON.stringify(plist));
        }
      }
      return r;
    };
    await fs.writeFile(stored, `fork ${broken}`); // a new size/time: checked again
    const checker = create({ exec: (...a) => f.exec(...a), ipas: [stored, bundled], tmp: f.temp });
    const info = await checker.stored();
    assert.equal(info.valid, false, broken);
    assert.equal(info.version, '');
  }
});

function renewerFixture(f, outcome) {
  const calls = [];
  return { calls, async renew(signal, opts) {
    calls.push(opts);
    signal.throwIfAborted();
    if (outcome.write) for (const [i, p] of f.profiles.entries()) {
      await fs.writeFile(path.join(f.profileDir, `renewed-${i}.mobileprovision`),
        JSON.stringify({ ...p, ExpirationDate: new Date((outcome.write + i) * 1000).toISOString() }));
    }
    return { state: outcome.state, message: outcome.message || '', ...(outcome.state === 'current' && outcome.write ? { built: true } : {}) };
  } };
}

test('profile-only renewal runs inside cfg.days and never blocks valid cached profiles', async (t) => {
  const f = await fixture(t);
  const signal = new AbortController().signal;
  const make = (outcome) => {
    const renewer = renewerFixture(f, outcome);
    return { renewer, developer: create({ exec: f.exec, ipa: f.ipa, tmp: f.temp, profileDirs: [f.profileDir], renewer }) };
  };
  // Cached profiles end in ~1 day: inside the default 3 days, so an automatic refresh renews first.
  let { renewer, developer } = make({ state: 'managed', message: 'renew in Xcode' });
  const heard = [];
  let receipt = await developer.install(target, signal, { renewWithin: 3 * 86400, onRenewal: (r) => heard.push(r) });
  assert.deepEqual(renewer.calls, [{ udid: IPAD, renewWithin: 3 * 86400, baselineExpiry: f.ends }], 'exactly the selected paired device');
  assert.equal(receipt.expires, f.ends, 'blocked renewal keeps the valid cached profiles');
  assert.deepEqual(receipt.renewal, { state: 'managed', before: f.ends, after: f.ends });
  assert.equal(heard[0].message, 'renew in Xcode');
  // Outside cfg.days: neither an automatic run nor Refresh now asks Xcode. The cached profiles install.
  ({ renewer, developer } = make({ state: 'current' }));
  receipt = await developer.install(target, signal, { renewWithin: 3600 });
  assert.deepEqual(renewer.calls, []);
  assert.equal(receipt.renewal, undefined);
  receipt = await developer.install(target, signal, { renewWithin: 3600, force: true });
  assert.deepEqual(renewer.calls, [], 'Refresh now keeps a cache that is valid beyond the threshold');
  assert.equal(receipt.expires, f.ends);
  assert.equal(receipt.renewal, undefined);
  // Xcode issued newer profiles: they are the ones embedded, and the scheduler's newer check passes.
  const later = f.ends + 5 * 86400;
  ({ renewer, developer } = make({ state: 'current', write: later }));
  receipt = await developer.install(target, signal, { minExpiry: f.ends, requireNewer: true });
  assert.equal(receipt.expires, later);
  assert.equal(receipt.renewal.state, 'renewed');
  assert.equal(receipt.renewal.after, later);
  // No Xcode account and no usable cache: the exact sign-in guidance, nothing signed or installed.
  await Promise.all([0, 1, 2].map((i) => fs.rm(path.join(f.profileDir, `${i}.mobileprovision`))));
  await Promise.all([0, 1, 2].map((i) => fs.rm(path.join(f.profileDir, `renewed-${i}.mobileprovision`))));
  const before = f.calls.length;
  ({ renewer, developer } = make({ state: 'account', message: 'Sign in to Xcode › Settings › Accounts' }));
  await assert.rejects(developer.install(target, signal), /^Error: Sign in to Xcode › Settings › Accounts$/);
  assert.ok(!f.calls.slice(before).some((c) => c[0] === '/usr/bin/codesign' || c[3] === 'install'));
  // Canceled during renewal: nothing after it runs.
  const controller = new AbortController();
  developer = create({ exec: f.exec, ipa: f.ipa, tmp: f.temp, profileDirs: [f.profileDir],
    renewer: { async renew() { controller.abort(); return { state: 'current' }; } } });
  await assert.rejects(developer.install(target, controller.signal), { name: 'AbortError' });
});

test('automatic developer refresh: next due within cfg.days, retry rest per device, renewal options and scoping', async (t) => {
  const now = Date.parse('2026-11-26T12:00:00Z');
  let clock = now;
  t.mock.method(Date, 'now', () => clock);
  const other = '00008142-CCCCCCCCCCCCCCCC';
  const ipad = { ...target };
  const second = { udid: other, coreId: 'CCC00000-1000-4000-8000-000000000000', klass: 'iPad', name: 'Second' };
  const at = (days) => Math.floor(now / 1000) + days * 86400;
  let cfg = { on: true, mode: 'developer', localDevice: IPAD, auto: true,
    localInstalls: { [IPAD]: { expires: at(4) }, [other]: { expires: at(3.5) } } };
  const installs = [];
  const developer = { bundled: () => true, list: async () => [], storedInfo: () => ({ kind: 'stored', version: '3.2.1', valid: true }),
    async install(d, s, opts) {
      installs.push({ udid: d.udid, ...opts, onRenewal: !!opts.onRenewal });
      opts.onRenewal?.({ state: 'managed', message: 'renew in Xcode' });
      return null;
    } };
  const link = Object.assign(new EventEmitter(), { send() {} });
  const sign = new IosSign({ link, developer, cfg: () => cfg, setCfg: (x) => { cfg = { ...cfg, ...x }; } });
  t.after(() => sign.close());
  sign._look = () => {};
  sign._release = () => {};
  await sign.scanTask; // the constructor's first scan settles before the fixture devices are set
  sign.devices = [ipad, second];
  sign._auto();
  assert.deepEqual(installs, [], 'nothing is due outside the default 3 days');
  cfg = { ...cfg, days: 4 };
  sign._auto();
  assert.deepEqual(installs.map((i) => i.udid), [other], 'the earliest expiry inside cfg.days goes first');
  assert.equal(installs[0].renewWithin, 4 * 86400);
  assert.equal(installs[0].force, false);
  assert.equal(installs[0].requireNewer, true);
  assert.equal(installs[0].minExpiry, at(3.5));
  assert.equal(sign.renewal.udid, other);
  assert.equal(sign.view.renewal, null, 'a renewal for an unselected device is not shown for the selected one');
  await next();
  assert.deepEqual(installs.map((i) => i.udid), [other, IPAD], 'the next due device follows; the first rests');
  await next();
  assert.equal(sign.view.renewal.state, 'managed');
  sign._auto();
  assert.equal(installs.length, 2, 'both rest for cfg.retry (default 6 h)');
  clock = now + 6 * 3600 * 1000 - 1;
  sign._auto();
  assert.equal(installs.length, 2);
  clock = now + 6 * 3600 * 1000;
  sign._auto();
  assert.equal(installs.length, 3, 'retried after exactly 6 h');
  await next();
  assert.deepEqual(installs.slice(2).map((i) => i.udid), [other, IPAD]);
  cfg = { ...cfg, retry: 1, deviceAuto: { [other]: false } };
  clock += 3600 * 1000;
  sign._auto();
  await next();
  assert.deepEqual(installs.slice(4).map((i) => i.udid), [IPAD], 'cfg.retry 1 h; a device paused on its own is skipped');
  // Refresh now: the selected device only. force is passed; a cache beyond cfg.days is not renewed.
  await sign.installDeveloper(IPAD);
  assert.equal(installs.at(-1).force, true);
  assert.equal(installs.at(-1).requireNewer, false);
  assert.equal(await sign.installDeveloper(other), null, 'manual install keeps to the selection');
  // A canceled run cannot report its renewal.
  sign.renewal = null;
  developer.install = (d, s, opts) => new Promise((resolve) => s.addEventListener('abort', () => { opts.onRenewal({ state: 'account', message: 'late' }); resolve(null); }));
  const started = sign.installDeveloper(IPAD);
  sign.stop();
  await started;
  assert.equal(sign.view.renewal, null);
  assert.deepEqual(sign.view.stored, { kind: 'stored', version: '3.2.1', valid: true });
  cfg = { ...cfg, mode: 'apple' };
  assert.equal(sign.view.stored, null, 'Apple ID mode shows no developer build');
});

test('a blocked renewal never claims profiles stay in use when none are valid, and renewer errors never block valid caches', async (t) => {
  const { MANAGED, create: createRenewer } = require('../ios-provision-profiles.js');
  const f = await fixture(t);
  const signal = new AbortController().signal;
  const managed = { async renew() { return { state: 'managed', message: MANAGED }; } };
  const make = (renewer) => create({ exec: f.exec, ipa: f.ipa, tmp: f.temp, profileDirs: [f.profileDir], renewer });
  const installs = () => f.calls.filter((c) => c[0] === '/usr/bin/codesign' || (c[2] === 'device' && c[3] === 'install')).length;

  // Valid cached profiles with 'managed': installs, and the page hears MANAGED.
  let heard = [];
  let receipt = await make(managed).install(target, signal, { force: true, onRenewal: (r) => heard.push(r) });
  assert.equal(receipt.expires, f.ends);
  assert.equal(receipt.renewal.state, 'managed');
  assert.equal(heard[0].message, MANAGED);

  // M2: valid cached profiles and a renewer that throws: the install still goes ahead.
  heard = [];
  const enotempty = { async renew() { throw Object.assign(new Error('ENOTEMPTY'), { code: 'ENOTEMPTY' }); } };
  receipt = await make(enotempty).install(target, signal, { force: true, onRenewal: (r) => heard.push(r) });
  assert.equal(receipt.expires, f.ends);
  assert.equal(receipt.renewal.state, 'failed');
  assert.equal(heard[0].state, 'failed');
  // A renewer that aborts still aborts.
  const controller = new AbortController();
  const aborting = { async renew() { controller.abort(); throw Object.assign(new Error('aborted'), { name: 'AbortError' }); } };
  await assert.rejects(make(aborting).install(target, controller.signal, { force: true }), { name: 'AbortError' });

  // M1: all three profiles expired an hour ago, 'managed': expired guidance, nothing signed or installed.
  const past = Math.floor(Date.now() / 1000) - 3600;
  await Promise.all(f.profiles.map((p, i) => fs.writeFile(path.join(f.profileDir, i + '.mobileprovision'),
    JSON.stringify({ ...p, ExpirationDate: new Date(past * 1000).toISOString() }))));
  heard = [];
  let before = installs();
  await assert.rejects(make(managed).install(target, signal, { onRenewal: (r) => heard.push(r) }), (error) => {
    assert.equal(error.kind, 'xcode');
    assert.match(error.message, /expired/);
    assert.doesNotMatch(error.message, /stay in use/);
    assert.equal(heard[0].message, error.message);
    return true;
  });
  assert.equal(installs(), before);
  // Empty profile directory with 'managed': no profiles for this device.
  await Promise.all([0, 1, 2].map((i) => fs.rm(path.join(f.profileDir, i + '.mobileprovision'))));
  before = installs();
  await assert.rejects(make(managed).install(target, signal), (error) => {
    assert.equal(error.kind, 'xcode');
    assert.match(error.message, /no TwinDesk profiles for this device/i);
    assert.doesNotMatch(error.message, /stay in use/);
    return true;
  });
  assert.equal(installs(), before);

  // renew() with a missing project: 'failed', no Xcode call, nothing left in tmp, profiles untouched.
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'ios-provision-missing-'));
  t.after(() => fs.rm(tmp, { force: true, recursive: true }));
  const prefs = path.join(f.temp, 'prefs.json');
  await fs.writeFile(prefs, JSON.stringify({ IDEProvisioningTeamByIdentifier: { someone: [{ teamID: TEAM }] } }));
  const calls = [];
  const exec = async (file, args, options) => {
    calls.push(file);
    if (file === '/usr/bin/xcrun') assert.fail(`unexpected ${args.join(' ')}`);
    return f.exec(file, args, options);
  };
  const result = await createRenewer({
    exec, tmp, project: path.join(tmp, 'missing-project'), prefs, profileDir: f.profileDir, log: () => {},
    processes: async () => [], waitMs: 0, sleep: async () => {},
  }).renew(undefined, { udid: IPAD });
  assert.equal(result.state, 'failed');
  assert.ok(!calls.includes('/usr/bin/xcrun'));
  assert.deepEqual(await fs.readdir(tmp), []);
  assert.deepEqual((await fs.readdir(f.temp)).filter((n) => n.startsWith('.twindesk-') && n !== '.twindesk-profile-renew.lock.gate'), [], 'no backup or legacy lock left');
});

// A stand-in Mac for the renewer: Xcode's profile folder, prefs and identities, and an xcodebuild
// whose behavior each case chooses.
async function renewRig(t, xcodebuild, opts = {}) {
  const f = await fixture(t);
  const renew = require('../ios-provision-profiles.js');
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'ios-provision-rig-'));
  t.after(() => fs.rm(tmp, { force: true, recursive: true }));
  const prefs = path.join(f.temp, 'prefs.json');
  await fs.writeFile(prefs, JSON.stringify({ IDEProvisioningTeamByIdentifier: { someone: [{ teamID: TEAM, isFreeProvisioningTeam: true }] } }));
  // Not TwinDesk's for this device: another app, and TwinDesk for another device. Never moved.
  const unrelated = {
    'other-app.mobileprovision': { ...f.profiles[0], Entitlements: { ...f.profiles[0].Entitlements, 'application-identifier': `${TEAM}.com.example.other` } },
    'other-device.mobileprovision': { ...f.profiles[0], ProvisionedDevices: [IPHONE] },
  };
  for (const [name, p] of Object.entries(unrelated)) await fs.writeFile(path.join(f.profileDir, name), JSON.stringify(p));
  const r = { f, renew, tmp, prefs, unrelated, xcode: [], logs: [] };
  r.fresh = (patch = {}) => Promise.all(f.profiles.map((p, i) => fs.writeFile(path.join(f.profileDir, `fresh-${i}.mobileprovision`),
    JSON.stringify({ ...p, ExpirationDate: new Date((f.ends + 6 * 86400) * 1000).toISOString(), ...patch }))));
  r.exec = async (file, args, options) => {
    if (file === '/usr/bin/xcrun' && args[0] === 'xcodebuild') {
      r.xcode.push(args);
      options.signal?.throwIfAborted();
      // Xcode sees no TwinDesk profiles for the device: they were moved aside.
      const names = await fs.readdir(f.profileDir);
      assert.deepEqual(names.sort(), Object.keys(unrelated).sort(), 'only the device’s three TwinDesk profiles are moved aside');
      return xcodebuild(r, args, options);
    }
    return f.exec(file, args, options);
  };
  r.waits = [];
  const userSleep = opts.sleep || (async () => {});
  r.renewer = r.renew.create({
    exec: r.exec, tmp, prefs, profileDir: f.profileDir, log: (l) => r.logs.push(l),
    processes: opts.processes || (async () => []),
    sleep: async (ms, signal) => { r.waits.push(ms); signal?.throwIfAborted(); await userSleep(ms, signal); },
    now: opts.now || Date.now, waitMs: opts.waitMs ?? 0, pollMs: opts.pollMs ?? 1, retryWaitMs: opts.retryWaitMs ?? 0,
  });
  r.names = async () => (await fs.readdir(f.profileDir)).sort();
  r.leftovers = async () => (await fs.readdir(f.temp)).filter((n) => n.startsWith('.twindesk-') && n !== '.twindesk-profile-renew.lock.gate');
  r.original = ['0.mobileprovision', '1.mobileprovision', '2.mobileprovision', ...Object.keys(unrelated)].sort();
  return r;
}

test('guarded automatic renewal: pinned arguments, profiles moved aside, fresh profiles validated, backup removed', async (t) => {
  const r = await renewRig(t, async (rig) => { await rig.fresh(); return { stdout: '** BUILD SUCCEEDED **', stderr: '' }; });
  const developer = create({ exec: r.f.exec, ipa: r.f.ipa, tmp: r.f.temp, profileDirs: [r.f.profileDir], renewer: r.renewer });
  const receipt = await developer.install(target, new AbortController().signal, { force: true });
  assert.equal(receipt.renewal.state, 'renewed');
  assert.equal(receipt.renewal.before, r.f.ends);
  assert.equal(receipt.expires, r.f.ends + 6 * 86400, 'the fresh profiles are the ones installed');
  const argv = r.xcode[0];
  assert.deepEqual(argv, r.renew.args(path.dirname(argv[argv.indexOf('-project') + 1]), IPAD));
  for (const pin of ['-allowProvisioningUpdates', 'CODE_SIGN_STYLE=Automatic', `DEVELOPMENT_TEAM=${TEAM}`, `id=${IPAD}`]) assert.ok(argv.includes(pin), pin);
  assert.ok(!argv.some((a) => /DeviceRegistration|authenticationKey|archive|Manual/i.test(a)), argv.join(' '));
  assert.deepEqual(await r.names(), [...Object.keys(r.unrelated), 'fresh-0.mobileprovision', 'fresh-1.mobileprovision', 'fresh-2.mobileprovision'].sort(),
    'old TwinDesk profiles are gone after a validated renewal; unrelated ones untouched');
  assert.deepEqual(await r.leftovers(), [], 'no backup or lock left');
  assert.deepEqual(await fs.readdir(r.tmp), []);
  // The shipped project: automatic signing for the pinned team, exactly TwinDesk's three IDs, nothing else.
  const pbx = await fs.readFile(path.join(r.renew.PROJECT, 'TwinDeskProvision.xcodeproj', 'project.pbxproj'), 'utf8');
  assert.deepEqual([...new Set([...pbx.matchAll(/PRODUCT_BUNDLE_IDENTIFIER = ([^;]+);/g)].map((m) => m[1]))].sort(), ids.slice().sort());
  assert.ok([...pbx.matchAll(/DEVELOPMENT_TEAM = (\w+);/g)].every((m) => m[1] === TEAM));
  assert.ok(!/ENTITLEMENTS|PROVISIONING_PROFILE|Manual/.test(pbx));
});

test('guarded automatic renewal restores the moved profiles on failure, abort, bad profiles or a new certificate', async (t) => {
  const NEW = 'B'.repeat(40);
  const cases = {
    failure: async () => { throw Object.assign(new Error('Command failed'), { code: 65, stdout: 'error: No profiles for com.twindesk.ios' }); },
    'no device': async (rig) => { await rig.fresh({ ProvisionedDevices: [IPHONE] }); return { stdout: '' }; },
    'other certificate': async (rig) => { await rig.fresh({ DeveloperCertificates: '<array><data>YQ==</data></array>' }); return { stdout: '' }; },
    'new certificate': async (rig) => {
      rig.f.valid = `${rig.f.valid}\n  2) ${NEW} "Apple Development: Test fixture (NEWCERT123)"`;
      await rig.fresh();
      return { stdout: '' };
    },
    'no account': null,
    'no pinned certificate': null,
  };
  for (const [name, xcodebuild] of Object.entries(cases)) {
    const r = await renewRig(t, xcodebuild || (async () => assert.fail('xcodebuild must not run')));
    if (name === 'no account') await fs.writeFile(r.prefs, JSON.stringify({ IDEProvisioningTeamByIdentifier: { someone: [{ teamID: 'OTHERTEAM1' }] } }));
    if (name === 'no pinned certificate') r.f.valid = r.f.valid.replace(IDENTITY, 'A'.repeat(40));
    const result = await r.renewer.renew(new AbortController().signal, { udid: IPAD });
    const expected = { failure: 'failed', 'no device': 'failed', 'other certificate': 'failed', 'new certificate': 'failed', 'no account': 'account', 'no pinned certificate': 'failed' }[name];
    assert.equal(result.state, expected, name);
    if (name === 'no account') assert.equal(result.message, 'Sign in to Xcode › Settings › Accounts');
    if (name === 'no pinned certificate') assert.equal(result.message, 'The Mac’s TwinDesk signing certificate is unavailable');
    if (name === 'new certificate') {
      assert.match(result.message, /Xcode created a new certificate/);
      assert.deepEqual(result.identities, [NEW]);
      assert.ok(r.logs.some((l) => l.includes(NEW) && /not revoked/.test(l)));
      assert.ok(!r.f.calls.some((c) => c.includes('delete-identity') || c.includes('delete-certificate')), 'nothing revoked or deleted');
      const witness = (await r.leftovers()).filter((entry) => entry.startsWith('.twindesk-profile-backup-'));
      assert.equal(witness.length, 1, 'a blocked identity keeps the backup witness');
      assert.equal(await fs.readFile(path.join(r.f.temp, witness[0], '0.mobileprovision'), 'utf8'), JSON.stringify(r.f.profiles[0]));
    }
    if (!xcodebuild) assert.equal(r.xcode.length, 0, name);
    const names = await r.names();
    for (const old of r.original) assert.ok(names.includes(old), `${name}: ${old} restored`);
    if (name !== 'new certificate') assert.deepEqual(await r.leftovers(), [], name);
  }

  // Abort during xcodebuild: rejects, and the profiles are back.
  const controller = new AbortController();
  const r = await renewRig(t, (rig, args, options) => new Promise((resolve, reject) => {
    options.signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
    controller.abort();
  }));
  await assert.rejects(r.renewer.renew(controller.signal, { udid: IPAD }), { name: 'AbortError' });
  assert.deepEqual(await r.names(), r.original);
  const witness = (await r.leftovers()).filter((entry) => entry.startsWith('.twindesk-profile-backup-'));
  assert.equal(witness.length, 1, 'cancellation keeps the original bytes in the backup');
  assert.equal(await fs.readFile(path.join(r.f.temp, witness[0], '0.mobileprovision'), 'utf8'), JSON.stringify(r.f.profiles[0]));
});

test('a backup that cannot be restored is kept and recovered by the next run; one renewal at a time', async (t) => {
  const fsp = require('node:fs/promises');
  const r = await renewRig(t, async () => { throw Object.assign(new Error('Command failed'), { code: 65 }); });
  const link = t.mock.method(fsp, 'link', async () => { throw Object.assign(new Error('EIO'), { code: 'EIO' }); });
  assert.equal((await r.renewer.renew(new AbortController().signal, { udid: IPAD })).state, 'failed');
  const kept = (await r.leftovers()).filter((n) => n.startsWith('.twindesk-profile-backup-'));
  assert.equal(kept.length, 1, 'the backup is preserved');
  const keptNames = await fs.readdir(path.join(r.f.temp, kept[0]));
  assert.equal(keptNames.filter((name) => name.endsWith('.mobileprovision')).length, 3);
  assert.ok(r.logs.some((l) => /kept in/.test(l)));
  link.mock.restore();
  // The next run puts them back first (then Xcode fails again and they are restored again).
  assert.equal((await r.renewer.renew(new AbortController().signal, { udid: IPAD })).state, 'failed');
  assert.deepEqual(await r.names(), r.original);
  assert.deepEqual(await r.leftovers(), []);

  // A live lock whose wait has already run out: no xcodebuild, and the other lock stays.
  // A lock left by a dead process: taken over.
  const lock = path.join(r.f.temp, '.twindesk-profile-renew.lock');
  await fs.mkdir(lock);
  await fs.writeFile(path.join(lock, 'pid'), String(process.pid));
  const xcode = r.xcode.length;
  assert.equal((await r.renewer.renew(new AbortController().signal, { udid: IPAD })).state, 'failed');
  assert.equal(r.xcode.length, xcode);
  assert.deepEqual(await r.names(), r.original);
  await fs.writeFile(path.join(lock, 'pid'), '999999');
  await r.renewer.renew(new AbortController().signal, { udid: IPAD });
  assert.equal(r.xcode.length, xcode + 1);
  assert.deepEqual(await r.leftovers(), []);
  // A malformed UDID never runs anything.
  assert.equal((await r.renewer.renew(new AbortController().signal, { udid: 'nope' })).state, 'failed');
  assert.equal(r.xcode.length, xcode + 1);
});

test('Refresh now re-signs a cache valid beyond cfg.days and renews only a short, missing, or expired one', async (t) => {
  const f = await fixture(t);
  const clock = Date.parse('2026-11-30T18:00:00Z');
  t.mock.method(Date, 'now', () => clock);
  const signal = new AbortController().signal;
  const write = (seconds) => Promise.all(f.profiles.map((p, i) => fs.writeFile(path.join(f.profileDir, `${i}.mobileprovision`),
    JSON.stringify({ ...p, ExpirationDate: new Date(seconds * 1000).toISOString() }))));
  const calls = [];
  const renewer = { async renew(_s, opts) { calls.push(opts); return { state: 'managed', message: 'renew in Xcode' }; } };
  const developer = create({ exec: f.exec, ipa: f.ipa, tmp: f.temp, profileDirs: [f.profileDir], renewer });
  const signs = () => f.calls.filter((c) => c[0] === '/usr/bin/codesign' && c.includes('--sign')).length;
  const far = Math.floor(clock / 1000) + 10 * 86400;
  await write(far);
  const before = signs();
  let receipt = await developer.install(target, signal, { renewWithin: 3 * 86400, force: true });
  assert.deepEqual(calls, [], 'ten days out skips xcodebuild');
  assert.equal(receipt.renewal, undefined);
  assert.equal(receipt.expires, far);
  assert.ok(signs() > before, 'the stored IPA is signed and installed from the cache');

  const soon = Math.floor(clock / 1000) + 2 * 86400;
  await write(soon);
  receipt = await developer.install(target, signal, { renewWithin: 3 * 86400, force: true });
  assert.deepEqual(calls, [{ udid: IPAD, renewWithin: 3 * 86400, baselineExpiry: soon }], 'two days is inside the default three');
  assert.equal(receipt.expires, soon, 'the blocked renewal still installs the valid cache');
  assert.equal(receipt.renewal.state, 'managed');

  calls.length = 0;
  await write(soon);
  receipt = await developer.install(target, signal, { renewWithin: 86400, force: true });
  assert.deepEqual(calls, [], 'the same cache is beyond a one-day threshold');
  assert.equal(receipt.expires, soon);

  const past = Math.floor(clock / 1000) - 3600;
  await write(past);
  await assert.rejects(developer.install(target, signal, { renewWithin: 86400, force: true }), (error) => {
    assert.equal(error.kind, 'xcode');
    assert.match(error.message, /expired/);
    return true;
  });
  assert.equal(calls.length, 1, 'expired profiles are renewed');

  await write(far);
  await fs.rm(path.join(f.profileDir, '0.mobileprovision'));
  await assert.rejects(developer.install(target, signal, { renewWithin: 3 * 86400, force: true }), (error) => error.kind === 'xcode');
  assert.equal(calls.length, 2, 'a missing target is renewed');
  assert.ok(!f.calls.some((c) => c[0] === '/usr/bin/xcrun' && c[1] === 'xcodebuild'), 'the stand-in renewer is not xcodebuild');
});

test('an exec failure keeps its command, status and stderr for the page and the log', async (t) => {
  const f = await fixture(t);
  const developer = create({
    exec: async (file, args, options) => {
      if (file === '/usr/bin/ditto') {
        throw Object.assign(new Error('Command failed: /usr/bin/ditto -x -k app.ipa /tmp/out'), { code: 1, stderr: 'ditto: not a zip' });
      }
      return f.exec(file, args, options);
    },
    ipa: f.ipa, tmp: f.temp, profileDirs: [f.profileDir],
  });
  await assert.rejects(developer.install(target, new AbortController().signal), (error) => {
    assert.equal(error.code, 1);
    assert.match(error.cmd, /^\/usr\/bin\/ditto /);
    assert.equal(error.stderr, 'ditto: not a zip');
    return true;
  });

  const lines = [];
  const link = Object.assign(new EventEmitter(), { send() {} });
  let cfg = { on: false, mode: 'developer', localDevice: IPAD, auto: true, localInstalls: { [IPAD]: { expires: 1 } } };
  const queue = [];
  const page = {
    bundled: () => true, list: async () => [], storedInfo: () => null,
    install: async () => { const error = queue.shift(); if (error) throw error; return null; },
  };
  const sign = new IosSign({ link, developer: page, log: (line) => lines.push(line), cfg: () => cfg, setCfg: (x) => { cfg = { ...cfg, ...x }; } });
  t.after(() => sign.close());
  sign._look = () => {};
  sign._release = () => {};
  sign.devices = [{ ...target }];
  cfg = { ...cfg, on: true };
  queue.push(Object.assign(new Error('Command failed: /usr/bin/ditto -x -k /tmp/TwinDesk.ipa /tmp/out'), {
    code: 1, cmd: '/usr/bin/ditto -x -k /tmp/TwinDesk.ipa /tmp/out', stderr: 'password=hunter2\nNo such file or directory',
  }));
  assert.equal(await sign.installDeveloper(IPAD), null);
  assert.equal(sign.view.last.error.message, 'ditto exited 1: No such file or directory');
  assert.equal(sign.view.last.error.code, undefined, 'an exec status is not shown as an Apple error code');
  let logged = lines.join('\n');
  assert.match(logged, new RegExp(`manual refresh for ${IPAD} \\(manual\\): failed: ditto exited 1`));
  assert.match(logged, /command: \/usr\/bin\/ditto -x -k \/tmp\/TwinDesk\.ipa \/tmp\/out; status: 1; stderr:/);
  assert.match(logged, /No such file or directory/);
  assert.doesNotMatch(logged, /hunter2/);
  assert.doesNotMatch(logged, /Could not prepare or install TwinDesk/);

  lines.length = 0;
  queue.push(Object.assign(new Error("ENOENT: no such file or directory, scandir '/tmp/Provisioning Profiles'"), { code: 'ENOENT' }));
  assert.equal(await sign.installDeveloper(IPAD, true), null);
  assert.match(sign.view.last.error.message, /^ENOENT: no such file or directory/);
  logged = lines.join('\n');
  assert.match(logged, new RegExp(`automatic refresh for ${IPAD} \\(install receipt\\): failed: ENOENT`));
  assert.match(logged, /command: \(none\); status: ENOENT; message:/);
  assert.doesNotMatch(logged, /Could not prepare or install TwinDesk/);
});

test('renewal waits for a lock or another xcodebuild, retries one transient toolchain error, then installs the cache', async (t) => {
  let seen = 0;
  const busy = await renewRig(t, async (rig) => { await rig.fresh(); return { stdout: '** BUILD SUCCEEDED **', stderr: '' }; }, {
    waitMs: 5000, pollMs: 5,
    processes: async () => (seen++ < 2 ? ['/usr/bin/xcodebuild -project AppShare.xcodeproj build'] : []),
  });
  const kills = [];
  const origKill = process.kill.bind(process);
  t.mock.method(process, 'kill', (pid, signal) => {
    kills.push(signal);
    if (signal !== 0) throw new Error(`signal ${signal} would stop a process`);
    return origKill(pid, signal);
  });
  const waited = await busy.renewer.renew(new AbortController().signal, { udid: IPAD });
  assert.equal(waited.state, 'current');
  assert.equal(busy.xcode.length, 1, 'xcodebuild starts only after the other one is gone');
  assert.ok(busy.waits.length >= 2);
  assert.ok(busy.logs.some((l) => /waiting for another xcodebuild/.test(l)));
  assert.deepEqual(kills, [], 'a competing xcodebuild is not signalled');

  const stuck = await renewRig(t, async () => { throw new Error('xcodebuild must not run'); }, {
    waitMs: 0, processes: async () => ['/Applications/Xcode.app/Contents/Developer/usr/bin/xcodebuild -project Other.xcodeproj build'],
  });
  assert.equal((await stuck.renewer.renew(new AbortController().signal, { udid: IPAD })).state, 'failed');
  assert.equal(stuck.xcode.length, 0);
  assert.deepEqual(await stuck.names(), stuck.original, 'profiles are not moved while another build is running');
  assert.ok(stuck.logs.some((l) => /another xcodebuild is still running/.test(l)));

  let lockPath = '';
  const locked = await renewRig(t, async (rig) => { await rig.fresh(); return { stdout: '** BUILD SUCCEEDED **', stderr: '' }; }, {
    waitMs: 5000, pollMs: 5,
    sleep: async () => { if (lockPath) await fs.rm(lockPath, { recursive: true, force: true }); },
  });
  lockPath = path.join(locked.f.temp, '.twindesk-profile-renew.lock');
  await fs.mkdir(lockPath);
  await fs.writeFile(path.join(lockPath, 'pid'), String(process.pid));
  const afterLock = await locked.renewer.renew(new AbortController().signal, { udid: IPAD });
  assert.equal(afterLock.state, 'current');
  assert.equal(locked.xcode.length, 1);
  assert.ok(locked.logs.some((l) => /waiting for the other renewal/.test(l)));
  assert.deepEqual(kills.filter((signal) => signal !== 0), [], 'the lock holder is not killed');

  let tries = 0;
  const metal = 'Error Domain=IDESimulatorFoundation.DownloadsError Code=2 "Metal toolchain search path"';
  const failed = await renewRig(t, async () => {
    tries += 1;
    throw Object.assign(new Error('Command failed: /usr/bin/xcrun xcodebuild'), { code: 70, stderr: `password=hunter2\n${metal}` });
  }, { retryWaitMs: 25 });
  const developer = create({ exec: failed.f.exec, ipa: failed.f.ipa, tmp: failed.f.temp, profileDirs: [failed.f.profileDir], renewer: failed.renewer });
  const receipt = await developer.install(target, new AbortController().signal, { force: true, renewWithin: 3 * 86400 });
  assert.equal(tries, 2, 'a transient toolchain error is tried once more');
  assert.ok(failed.waits.includes(25));
  assert.equal(receipt.expires, failed.f.ends, 'the restored cache is installed');
  assert.equal(receipt.renewal.state, 'failed');
  const detail = failed.logs.join('\n');
  assert.match(detail, /command: \/usr\/bin\/xcrun xcodebuild /);
  assert.match(detail, /status: 70/);
  assert.match(detail, /Metal toolchain search path/);
  assert.doesNotMatch(detail, /hunter2/);
  assert.deepEqual(await failed.names(), failed.original);

  let plain = 0;
  const ordinary = await renewRig(t, async () => {
    plain += 1;
    throw Object.assign(new Error('Command failed'), { code: 2, stderr: 'error: No profiles for com.twindesk.ios were found' });
  }, { retryWaitMs: 25 });
  assert.equal((await ordinary.renewer.renew(new AbortController().signal, { udid: IPAD })).state, 'failed');
  assert.equal(plain, 1, 'a Code=2 that is not the toolchain error is not retried');

  let recovered = 0;
  const again = await renewRig(t, async (rig) => {
    recovered += 1;
    if (recovered === 1) throw Object.assign(new Error('Command failed'), { code: 1, stderr: 'Metal toolchain search-path error Code=2' });
    await rig.fresh();
    return { stdout: '** BUILD SUCCEEDED **', stderr: '' };
  }, { retryWaitMs: 10 });
  assert.equal((await again.renewer.renew(new AbortController().signal, { udid: IPAD })).state, 'current');
  assert.equal(recovered, 2);
});

test('profileExpiry: the earliest valid TwinDesk profile for the exact device, read only and remembered until the profiles change', async (t) => {
  const f = await fixture(t);
  const decodes = () => f.calls.filter((c) => c[0] === '/usr/bin/security' && c[1] === 'cms').length;
  assert.equal(await f.developer.profileExpiry(IPAD), f.ends, 'the earliest of app, share and broadcast');
  assert.equal(decodes(), 3);
  assert.equal(await f.developer.profileExpiry(IPAD.toLowerCase()), f.ends, 'the exact device in any spelling');
  assert.equal(decodes(), 3, 'remembered: no decode while the profiles are unchanged');
  assert.ok(f.calls.every((c) => (c[0] === '/usr/bin/security' && c[1] === 'cms') || (c[0] === '/usr/bin/plutil' && c[1] === '-extract')),
    'no signing, keychain identity, Xcode, CoreDevice or IPA work');
  assert.equal(await f.developer.profileExpiry(IPHONE), 0, 'another device has no profiles');
  assert.equal(await f.developer.profileExpiry('not-a-device'), 0);
  await assert.rejects(f.developer.profileExpiry(IPAD, AbortSignal.abort()), { name: 'AbortError' });

  const write = (i, p) => fs.writeFile(path.join(f.profileDir, i + '.mobileprovision'), JSON.stringify(p));
  await fs.rm(path.join(f.profileDir, '2.mobileprovision'));
  assert.equal(await f.developer.profileExpiry(IPAD), 0, 'a missing extension profile arms nothing');
  await write(2, { ...f.profiles[2], Entitlements: { ...f.profiles[2].Entitlements, 'application-identifier': `${TEAM}.com.example.other` } });
  assert.equal(await f.developer.profileExpiry(IPAD), 0, 'another bundle does not count');
  await write(2, { ...f.profiles[2], ExpirationDate: new Date(Date.now() - 1000).toISOString() });
  assert.equal(await f.developer.profileExpiry(IPAD), 0, 'an expired profile does not count');
  await write(2, f.profiles[2]);
  assert.equal(await f.developer.profileExpiry(IPAD), f.ends, 'valid again after the change');
});

test('no receipt: the selected paired iPad with TwinDesk installed arms automatic refresh from its cached profiles', async (t) => {
  const expiry = Date.parse('2026-12-03T11:43:35Z') / 1000; // 06:43:35 EST, the earliest cached profile
  const due = (expiry - 3 * 86400) * 1000; // 2026-11-30 06:43:35 EST
  const hour = 3600 * 1000;
  let clock = Date.parse('2026-11-26T12:06:00Z');
  t.mock.method(Date, 'now', () => clock);
  const ipad = { ...target };
  let installed = { bundleIdentifier: APP, version: '3.2.1' };
  let expires = expiry;
  let appsFail = false;
  const reads = [];
  const installs = [];
  const unlock = () => { throw Object.assign(new Error('Connect or unlock the iPad'), { kind: 'device' }); };
  let outcome = unlock;
  const developer = {
    bundled: () => true, list: async () => [ipad], stored: async () => null, storedInfo: () => null,
    apps: async () => { if (appsFail) throw new Error('unavailable'); return installed; },
    profileExpiry: async (u) => { reads.push(u); return expires; },
    install: async (d, s, opts) => { installs.push({ udid: d.udid, ...opts }); return outcome(s); },
  };
  let cfg = { on: false, mode: 'developer', localDevice: IPAD, auto: true };
  const lines = [];
  const link = Object.assign(new EventEmitter(), { send() {} });
  const sign = new IosSign({ link, developer, log: (l) => lines.push(l), cfg: () => cfg, setCfg: (x) => { cfg = { ...cfg, ...x }; } });
  t.after(() => sign.close());
  sign._release = () => {};
  const settle = async () => { await next(); await next(); while (sign.scanTask) await sign.scanTask; };
  const fires = async () => { sign.tried.clear(); const n = installs.length; sign._auto(); await settle(); return installs.length - n; };
  const prefix = `[ios-developer] automatic refresh for ${IPAD}`;
  cfg = { ...cfg, on: true };
  await sign._look();

  assert.deepEqual(reads, [IPAD], 'the cached profiles are read for the exact selected device');
  assert.deepEqual(installs, [], 'nothing before 3 days ahead of the earliest profile');
  assert.deepEqual(lines, [`[ios-developer] automatic refresh armed for ${IPAD} from cached profiles (no install receipt): `
    + 'profiles until 2026-12-03T11:43:35.000Z, due 2026-11-30T11:43:35.000Z (3 days before), retry every 6 h']);
  assert.equal(cfg.localInstalls, undefined, 'arming never writes a receipt');
  await sign._look();
  sign._auto();
  assert.equal(lines.length, 1, 'later scans and ticks do not log again');

  clock = due - 1;
  sign._auto();
  assert.equal(installs.length, 0);
  clock = due;
  sign._auto();
  assert.equal(installs.length, 1, 'due exactly cfg.days before the earliest profile');
  assert.deepEqual({ ...installs[0], onRenewal: undefined }, { udid: IPAD, minExpiry: 0, requireNewer: true, renewWithin: 3 * 86400, force: false, onRenewal: undefined });
  await settle();
  assert.equal(sign.view.devices[0].result.error.message, 'Connect or unlock the iPad', 'the existing result');
  assert.deepEqual(lines.slice(1), [`${prefix} (cached profiles): started`, `${prefix} (cached profiles): failed: Connect or unlock the iPad`]);
  assert.equal(cfg.localInstalls, undefined, 'a failed fallback refresh records nothing');
  clock = due + 6 * hour - 1;
  sign._auto();
  assert.equal(installs.length, 1, 'rests for cfg.retry (default 6 h)');
  clock = due + 6 * hour;
  sign._auto();
  assert.equal(installs.length, 2, 'retried after exactly 6 h');
  await settle();

  // Guards: on, mode, auto, the device's own switch and the exact selection.
  for (const [patch, why] of [[{ auto: false }, 'auto off'], [{ deviceAuto: { [IPAD]: false } }, 'paused for this device'],
    [{ mode: 'apple' }, 'Apple ID mode'], [{ localDevice: IPHONE }, 'another device selected'], [{ localDevice: undefined }, 'no explicit selection']]) {
    const saved = cfg;
    cfg = { ...cfg, ...patch };
    assert.equal(await fires(), 0, why);
    cfg = saved;
  }
  sign.devices = [{ ...ipad, coreId: 'DDD00000-1000-4000-8000-000000000000' }];
  assert.equal(await fires(), 0, 'another pairing of the same UDID is not the armed one');
  await sign._look();
  assert.equal(await fires(), 1, 'armed again on the next scan of the same pairing');

  // A receipt of an install made here keeps priority.
  cfg = { ...cfg, localInstalls: { [IPAD]: { expires: expiry + 30 * 86400 } } };
  assert.equal(await fires(), 0, 'a later receipt wins over the cached profiles');
  assert.equal(lines.at(-1), `[ios-developer] automatic refresh armed for ${IPAD} from install receipt: `
    + 'profiles until 2027-01-02T11:43:35.000Z, due 2026-12-30T11:43:35.000Z (3 days before), retry every 6 h');
  cfg = { ...cfg, localInstalls: { [IPAD]: { expires: expiry - 86400, version: '3.2.1' } } };
  assert.equal(await fires(), 1);
  assert.equal(installs.at(-1).minExpiry, expiry - 86400, 'the receipt still sets the floor');
  assert.equal(lines.at(-1), `${prefix} (install receipt): failed: Connect or unlock the iPad`);
  cfg = { ...cfg, localInstalls: undefined };
  await sign._look();
  assert.equal(await fires(), 1);

  // No installed evidence, another bundle, an unreadable inventory, missing or expired profiles: disarmed.
  const armedLines = () => lines.filter((l) => l.includes(' armed ')).length;
  const logged = armedLines();
  for (const [change, undo, why] of [
    [() => { installed = undefined; }, () => { installed = { bundleIdentifier: APP, version: '3.2.1' }; }, 'not installed'],
    [() => { installed = { bundleIdentifier: APP + '.share' }; }, () => { installed = { bundleIdentifier: APP, version: '3.2.1' }; }, 'another bundle'],
    [() => { appsFail = true; }, () => { appsFail = false; }, 'stale inventory'],
    [() => { expires = 0; }, () => { expires = expiry; }, 'missing or invalid profiles'],
    [() => { expires = Math.floor(clock / 1000) - 1; }, () => { expires = expiry; }, 'expired profiles']]) {
    change();
    await sign._look();
    assert.equal(await fires(), 0, why);
    undo();
    await sign._look();
  }
  assert.equal(armedLines(), logged, 'disarming and re-arming the same schedule logs no new arming');
  assert.equal(cfg.localInstalls, undefined);

  // cfg.days and cfg.retry move the schedule; the new one is logged once.
  cfg = { ...cfg, days: 4, retry: 1 };
  sign.tried.clear();
  clock = due - 86400 * 1000;
  sign._auto();
  await settle();
  assert.equal(lines.filter((l) => l.includes('armed')).at(-1), `[ios-developer] automatic refresh armed for ${IPAD} from cached profiles (no install receipt): `
    + 'profiles until 2026-12-03T11:43:35.000Z, due 2026-11-29T11:43:35.000Z (4 days before), retry every 1 h');
  assert.equal(installs.at(-1).renewWithin, 4 * 86400);
  const n = installs.length;
  clock += hour - 1;
  sign._auto();
  assert.equal(installs.length, n);
  clock += 1;
  sign._auto();
  assert.equal(installs.length, n + 1, 'cfg.retry 1 h');
  await settle();

  // Stopping the run cancels it: no receipt.
  outcome = (s) => new Promise((resolve, reject) => s.addEventListener('abort', () => reject(s.reason)));
  sign.tried.clear();
  sign._auto();
  sign.stop();
  await settle();
  assert.equal(sign.view.devices[0].result.error.message, 'Stopped');
  assert.equal(cfg.localInstalls, undefined);

  // Only the app's own successful install records a receipt, and then the receipt schedules.
  outcome = () => ({ udid: IPAD, expires: expiry + 7 * 86400, version: '3.2.1', bundleId: APP });
  assert.equal(await fires(), 1);
  assert.equal(cfg.localInstalls[IPAD].expires, expiry + 7 * 86400);
  assert.equal(lines.at(-2), `${prefix} (cached profiles): installed, profiles until 2026-12-10T11:43:35.000Z`);
  assert.equal(lines.at(-1), `[ios-developer] automatic refresh armed for ${IPAD} from install receipt: `
    + 'profiles until 2026-12-10T11:43:35.000Z, due 2026-12-06T11:43:35.000Z (4 days before), retry every 1 h', 'the receipt that took over is logged');
  assert.equal(sign._armed(IPAD), null);
  assert.equal(await fires(), 0, 'the new receipt is not due');
});

test('a saved install receipt logs its arming once: the actual expiry, due time and retry', async (t) => {
  const expiry = 1796300096; // 2026-12-03 07:14:56 EST
  let clock = Date.parse('2026-11-26T12:30:00Z');
  t.mock.method(Date, 'now', () => clock);
  const ipad = { ...target };
  const reads = [];
  const installs = [];
  const developer = {
    bundled: () => true, list: async () => [ipad], stored: async () => null, storedInfo: () => null,
    apps: async () => ({ bundleIdentifier: APP, version: '3.2.1' }),
    profileExpiry: async (u) => { reads.push(u); return expiry + 86400; },
    install: async (d, s, opts) => { installs.push(opts); return null; },
  };
  let cfg = { on: true, mode: 'developer', localDevice: IPAD, auto: true, localInstalls: { [IPAD]: { expires: expiry, version: '3.2.1' } } };
  const lines = [];
  const link = Object.assign(new EventEmitter(), { send() {} });
  const sign = new IosSign({ link, developer, log: (l) => lines.push(l), cfg: () => cfg, setCfg: (x) => { cfg = { ...cfg, ...x }; } });
  t.after(() => sign.close());
  sign._release = () => {};
  const settle = async () => { await next(); await next(); while (sign.scanTask) await sign.scanTask; };
  const armed = (rest) => `[ios-developer] automatic refresh armed for ${IPAD} from install receipt: ${rest}`;
  await settle();
  await sign._look();
  assert.deepEqual(lines, [armed('profiles until 2026-12-03T12:14:56.000Z, due 2026-11-30T12:14:56.000Z (3 days before), retry every 6 h')]);
  assert.deepEqual(reads, [], 'a receipt never reads the cached profiles');
  assert.deepEqual(installs, []);
  await sign._look();
  sign._auto();
  assert.equal(lines.length, 1, 'later scans and ticks do not log again');
  cfg = { ...cfg, localDevice: IPHONE };
  await sign._look();
  assert.equal(lines.length, 1, 'a receipt arms its device whichever is selected: the same arming');
  cfg = { ...cfg, localDevice: IPAD, days: 2, retry: 12 };
  sign._auto();
  assert.equal(lines.at(-1), armed('profiles until 2026-12-03T12:14:56.000Z, due 2026-12-01T12:14:56.000Z (2 days before), retry every 12 h'));
  assert.equal(lines.length, 2);
  for (const patch of [{ auto: false }, { deviceAuto: { [IPAD]: false } }, { mode: 'apple' }, { on: false }]) {
    const saved = cfg;
    cfg = { ...cfg, ...patch, days: 5 };
    sign._auto();
    assert.equal(lines.length, 2, 'not armed, not logged: ' + JSON.stringify(patch));
    cfg = saved;
  }
  assert.deepEqual(installs, [], 'logging dispatches nothing before the due time');
  clock = (expiry - 2 * 86400) * 1000;
  sign._auto();
  assert.equal(installs.length, 1, 'the receipt still dispatches at its due time');
  assert.equal(installs[0].minExpiry, expiry);
  await settle();
  assert.equal(cfg.localInstalls[IPAD].expires, expiry);
});

test('no receipt: profiles renewed by a refresh that then failed to install keep the earlier schedule and the retry', async (t) => {
  const expiry = Date.parse('2026-12-03T11:43:35Z') / 1000;
  const renewed = expiry + 4 * 86400;
  const hour = 3600 * 1000;
  let clock = (expiry - 3 * 86400) * 1000;
  t.mock.method(Date, 'now', () => clock);
  const ipad = { ...target };
  let expires = expiry;
  let installed = { bundleIdentifier: APP, version: '3.2.1' };
  const installs = [];
  let outcome = () => { expires = renewed; throw new Error('The device didn’t install TwinDesk'); };
  const developer = {
    bundled: () => true, list: async () => [ipad], stored: async () => null, storedInfo: () => null,
    apps: async () => installed, profileExpiry: async () => expires,
    install: async (d, s, opts) => { installs.push(opts); return outcome(); },
  };
  let cfg = { on: true, mode: 'developer', localDevice: IPAD, auto: true };
  const lines = [];
  const link = Object.assign(new EventEmitter(), { send() {} });
  const sign = new IosSign({ link, developer, log: (l) => lines.push(l), cfg: () => cfg, setCfg: (x) => { cfg = { ...cfg, ...x }; } });
  t.after(() => sign.close());
  sign._release = () => {};
  const settle = async () => { await next(); await next(); while (sign.scanTask) await sign.scanTask; };
  await settle();
  await sign._look();
  await settle();
  assert.equal(installs.length, 1, 'due: the refresh renews the profiles, then fails to install');
  assert.equal(cfg.localInstalls, undefined);
  assert.deepEqual({ expires: sign._armed(IPAD).expires, since: sign._armed(IPAD).since }, { expires: renewed, since: expiry },
    'the renewed profiles arm it, on the schedule of the profiles TwinDesk was seen with');
  assert.equal(lines.at(-1), `[ios-developer] automatic refresh armed for ${IPAD} from cached profiles (no install receipt): `
    + 'profiles until 2026-12-07T11:43:35.000Z, due 2026-11-30T11:43:35.000Z (3 days before 2026-12-03T11:43:35.000Z, '
    + 'the profiles seen before a renewal that was not installed), retry every 6 h');
  clock += 6 * hour - 1;
  await sign._look();
  assert.equal(installs.length, 1, 'rests for cfg.retry');
  clock = (expiry + 60) * 1000; // the profiles TwinDesk was installed with have run out; the renewed ones have not
  outcome = () => ({ udid: IPAD, expires: renewed, version: '3.2.1', bundleId: APP });
  await sign._look();
  await settle();
  assert.equal(installs.length, 2, 'still due, retried');
  assert.equal(installs[1].minExpiry, 0);
  assert.equal(cfg.localInstalls[IPAD].expires, renewed, 'only the install records the receipt');
  assert.deepEqual(sign.armFloor, {}, 'the receipt ends the fallback schedule');

  // TwinDesk confirmed gone from the device: the earlier schedule goes with it.
  cfg = { ...cfg, localInstalls: undefined };
  clock = (expiry - 4 * 86400) * 1000;
  expires = expiry;
  await sign._look();
  expires = renewed;
  installed = undefined;
  await sign._look();
  installed = { bundleIdentifier: APP, version: '3.2.1' };
  await sign._look();
  assert.equal(sign._armed(IPAD).since, renewed);
});

// The page and TwinDesk.log for one Refresh now, with a stand-in installer. No device and no Xcode.
function refreshPage(t, developer, { automatic = false, days = 3 } = {}) {
  let cfg = { on: false, mode: 'developer', localDevice: IPAD, auto: true, days, localInstalls: { [IPAD]: { expires: 1 } } };
  const lines = [];
  const link = Object.assign(new EventEmitter(), { send() {} });
  const sign = new IosSign({ link, developer, cfg: () => cfg, setCfg: (patch) => { cfg = { ...cfg, ...patch }; }, log: (line) => lines.push(line) });
  t.after(() => sign.close());
  sign._look = () => {};
  sign._release = () => {};
  sign.devices = [{ ...target }];
  cfg = { ...cfg, on: true };
  return { sign, lines, get cfg() { return cfg; }, run: () => sign.installDeveloper(IPAD, automatic) };
}

test('skip-renew and failed-renew installs record the localInstalls receipt on the success path', async (t) => {
  const f = await fixture(t);
  const clock = Date.parse('2026-11-30T18:00:00Z');
  t.mock.method(Date, 'now', () => clock);
  const write = (seconds) => Promise.all(f.profiles.map((p, i) => fs.writeFile(path.join(f.profileDir, `${i}.mobileprovision`),
    JSON.stringify({ ...p, ExpirationDate: new Date(seconds * 1000).toISOString() }))));
  const far = Math.floor(clock / 1000) + 10 * 86400;
  await write(far);
  let renews = 0;
  const skipping = create({
    exec: f.exec, ipa: f.ipa, tmp: f.temp, profileDirs: [f.profileDir],
    renewer: { async renew() { renews += 1; throw new Error('xcodebuild must not run'); } },
  });
  const skip = refreshPage(t, skipping, { days: 3 });
  skip.sign.renewal = { udid: IPAD, state: 'failed', message: 'no valid profiles', at: 1 };
  const skipped = await skip.run();
  assert.equal(skip.sign.view.renewal, null);
  assert.equal(renews, 0, 'a cache beyond cfg.days does not ask Xcode');
  assert.equal(skipped.expires, far);
  assert.equal(skipped.renewal, undefined);
  assert.equal(skip.cfg.localInstalls[IPAD], skipped, 'Refresh now stores the receipt setCfg already writes');

  const soon = Math.floor(clock / 1000) + 86400;
  await write(soon);
  let seenWithin;
  const failing = create({
    exec: f.exec, ipa: f.ipa, tmp: f.temp, profileDirs: [f.profileDir],
    renewer: { async renew(_signal, opts) { renews += 1; seenWithin = opts.renewWithin; return { state: 'failed', message: 'Xcode could not renew TwinDesk’s profiles' }; } },
  });
  const failed = refreshPage(t, failing, { days: 3 });
  const installed = await failed.run();
  assert.equal(renews, 1);
  assert.equal(seenWithin, 3 * 86400, 'cfg.days is still the renewal threshold');
  assert.equal(installed.expires, soon);
  assert.equal(installed.renewal.state, 'failed');
  assert.equal(failed.cfg.localInstalls[IPAD], installed, 'a failed renewal still records the valid cache');
});

// A second process holds the real OS lock. The same process can open O_EXLOCK again, so the
// deadline and the live-owner race have to be proved from outside.
function holdRenewal(profileDir, { legacy = false } = {}) {
  const modulePath = require.resolve('../ios-provision-profiles.js');
  const lines = [
    "const fs = require('node:fs');",
    "const path = require('node:path');",
    `const { tryRenewalGate } = require(${JSON.stringify(modulePath)});`,
    `const profileDir = ${JSON.stringify(profileDir)};`,
    'const gate = tryRenewalGate(profileDir);',
    "if (!gate) { process.stderr.write('no gate\\n'); process.exit(2); }",
  ];
  if (legacy) {
    lines.push(
      "const lock = path.join(path.dirname(profileDir), '.twindesk-profile-renew.lock');",
      'fs.mkdirSync(lock);',
      "fs.writeFileSync(path.join(lock, 'pid'), String(process.pid));",
      "fs.writeFileSync(path.join(lock, 'sentinel'), 'live-owner');",
      "fs.writeFileSync(lock + '.hold', process.pid + ':replacement\\n');",
    );
  }
  lines.push("process.stdout.write('ready\\n');", 'setInterval(() => {}, 1000);');
  const child = spawn(process.execPath, ['-e', lines.join('\n')], { stdio: ['ignore', 'pipe', 'pipe'] });
  let err = '';
  child.stderr.on('data', (chunk) => { err += chunk; });
  let settled = false;
  const ready = new Promise((resolve, reject) => {
    let buf = '';
    child.stdout.on('data', (chunk) => {
      buf += chunk;
      if (!settled && buf.includes('ready')) { settled = true; resolve(); }
    });
    child.on('exit', (code) => {
      if (!settled) { settled = true; reject(new Error(`holder exited ${code}: ${err}`)); }
    });
  });
  return { child, ready };
}

async function stopHolder(child) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  child.kill('SIGKILL');
  if (child.exitCode !== null || child.signalCode !== null) return;
  await new Promise((resolve) => child.once('exit', resolve));
}

test('an abandoned lock directory is recovered, and a missing parent fails once', async (t) => {
  const r = await renewRig(t, async () => ({ stdout: 'ok' }), { waitMs: 0 });
  const lock = path.join(r.f.temp, '.twindesk-profile-renew.lock');
  await fs.mkdir(lock);
  const abandoned = new Date(Date.now() - 10000);
  await fs.utimes(lock, abandoned, abandoned);
  await fs.writeFile(`${lock}.hold`, '999999:dead\n');
  await r.renewer.renew(new AbortController().signal, { udid: IPAD });
  assert.equal(r.xcode.length, 1, 'a directory left before its pid was published does not block once it is old');
  assert.equal(await fs.stat(lock).then(() => true, () => false), false);
  assert.equal(await fs.stat(`${lock}.hold`).then(() => true, () => false), false);
  assert.deepEqual(await r.names(), r.original);
  assert.deepEqual(await r.leftovers(), []);

  const missing = path.join(r.f.temp, 'absent', 'UserData', 'profiles');
  const fsSync = require('node:fs');
  const realOpen = fsSync.openSync;
  let opens = 0;
  t.mock.method(fsSync, 'openSync', (file, ...args) => {
    if (String(file).endsWith('.twindesk-profile-renew.lock.gate')) opens += 1;
    return realOpen.call(fsSync, file, ...args);
  });
  let slept = 0;
  const renew = r.renew.create({
    exec: r.exec, tmp: r.tmp, prefs: r.prefs, profileDir: missing, log: () => {}, processes: async () => [],
    waitMs: 0, sleep: async () => { slept += 1; },
  });
  const outcome = await renew.renew(new AbortController().signal, { udid: IPAD });
  assert.deepEqual({ opens, slept, state: outcome.state }, { opens: 1, slept: 0, state: 'failed' });
});

test('a live OS lock keeps its legacy directory, and the next renewal builds once that process is gone', async (t) => {
  const r = await renewRig(t, async (rig) => { await rig.fresh(); return { stdout: 'ok' }; }, {
    waitMs: 80, pollMs: 20, sleep: async (ms) => { await new Promise((resolve) => setTimeout(resolve, ms)); },
  });
  const holder = holdRenewal(r.f.profileDir, { legacy: true });
  t.after(() => holder.child.kill('SIGKILL'));
  await holder.ready;
  const blocked = await r.renewer.renew(new AbortController().signal, { udid: IPAD });
  const lock = path.join(r.f.temp, '.twindesk-profile-renew.lock');
  assert.equal(blocked.state, 'failed');
  assert.equal(r.xcode.length, 0);
  assert.equal(await fs.readFile(path.join(lock, 'sentinel'), 'utf8'), 'live-owner');
  assert.match(await fs.readFile(`${lock}.hold`, 'utf8'), /replacement/);
  assert.deepEqual(await r.names(), r.original);
  await stopHolder(holder.child);
  const next = await r.renewer.renew(new AbortController().signal, { udid: IPAD });
  assert.equal(next.state, 'current');
  assert.equal(r.xcode.length, 1);
  assert.equal(await fs.stat(lock).then(() => true, () => false), false);
  assert.deepEqual(await r.leftovers(), []);
});

test('a renewal that wakes after its deadline does not take the lock the owner just released', async (t) => {
  let clock = 0;
  let holder;
  const r = await renewRig(t, async () => { throw new Error('xcodebuild must not run'); }, {
    waitMs: 10, pollMs: 1000, now: () => clock,
    sleep: async (ms) => {
      clock += ms + 1;
      await stopHolder(holder.child);
    },
  });
  holder = holdRenewal(r.f.profileDir);
  t.after(() => holder.child.kill('SIGKILL'));
  await holder.ready;
  const blocked = await r.renewer.renew(new AbortController().signal, { udid: IPAD });
  assert.equal(blocked.state, 'failed');
  assert.equal(r.xcode.length, 0);
  assert.deepEqual(r.waits, [10]);
  assert.deepEqual(await r.names(), r.original);
});

test('a competing build, a bad process list, and a fresh cache after the wait do not start another renewal', async (t) => {
  let busy = false;
  let overlapping = 0;
  const metal = Object.assign(new Error('synthetic toolchain failure'), { code: 70, stderr: 'Metal toolchain search-path error Code=2' });
  const raced = await renewRig(t, async (rig) => {
    if (rig.xcode.length === 1) throw metal;
    if (busy) overlapping += 1;
    throw metal;
  }, { waitMs: 0, retryWaitMs: 19, processes: async () => (busy ? ['/usr/bin/xcodebuild -project fixture'] : []), sleep: async () => { busy = true; } });
  await raced.renewer.renew(new AbortController().signal, { udid: IPAD });
  assert.equal(overlapping, 0);

  const blind = await renewRig(t, async () => ({ stdout: 'ok' }), {
    waitMs: 0, processes: async () => { throw Object.assign(new Error('fixture ps failure'), { code: 'ETIMEDOUT' }); },
  });
  await blind.renewer.renew(new AbortController().signal, { udid: IPAD });
  assert.equal(blind.xcode.length, 0);

  const named = await renewRig(t, async (rig) => { await rig.fresh(); return { stdout: 'ok' }; }, {
    waitMs: 0, processes: async () => ['/usr/bin/tail -f /tmp/build-logs/xcodebuild'],
  });
  await named.renewer.renew(new AbortController().signal, { udid: IPAD });
  assert.equal(named.xcode.length, 1);

  let lock;
  const supplied = await renewRig(t, async () => ({ stdout: 'ok' }), {
    waitMs: 1000, sleep: async () => { await supplied.fresh(); await fs.rm(lock, { recursive: true, force: true }); },
  });
  lock = path.join(supplied.f.temp, '.twindesk-profile-renew.lock');
  await fs.mkdir(lock);
  await fs.writeFile(path.join(lock, 'pid'), String(process.pid));
  const result = await create({ exec: supplied.f.exec, ipa: supplied.f.ipa, tmp: supplied.f.temp, profileDirs: [supplied.f.profileDir], renewer: supplied.renewer })
    .install(target, new AbortController().signal, { force: true });
  assert.equal(result.expires, supplied.f.ends + 6 * 86400);
  assert.equal(supplied.xcode.length, 0);
  assert.equal(await fs.readFile(path.join(supplied.f.profileDir, '0.mobileprovision'), 'utf8'), JSON.stringify(supplied.f.profiles[0]), 'the moved profile is restored beside the supplied set');
});

test('a Release Candidate xcodebuild is the executable, whether comm= or a command line', async (t) => {
  const release = 'Xcode - Release Candidate.app/Contents/Developer/usr/bin/xcodebuild';
  const rig = await renewRig(t, async (r) => { await r.fresh(); return { stdout: 'ok' }; });
  const renewer = rig.renew.create({
    exec: async (file, args, opts) => (file === '/bin/ps' ? { stdout: `${release}\n` } : rig.exec(file, args, opts)),
    tmp: rig.tmp, prefs: rig.prefs, profileDir: rig.f.profileDir, log: (line) => rig.logs.push(line),
    processes: null, waitMs: 0, sleep: async () => {},
  });
  await renewer.renew(new AbortController().signal, { udid: IPAD });
  const commanded = await renewRig(t, async () => ({ stdout: 'must not build' }), {
    waitMs: 0, processes: async () => [`${release} -project Other.xcodeproj build`],
  });
  await commanded.renewer.renew(new AbortController().signal, { udid: IPAD });
  assert.deepEqual({ comm: rig.xcode.length, command: commanded.xcode.length }, { comm: 0, command: 0 });
  assert.ok(rig.logs.some((line) => /another xcodebuild is still running/.test(line)));
});

test('identity is checked after each attempt, and a Metal search-path failure without Code=2 is retried once', async (t) => {
  const metal = Object.assign(new Error('synthetic toolchain failure'), { code: 70, stderr: 'Metal toolchain search-path error Code=2' });
  const guarded = await renewRig(t, async (rig) => {
    if (rig.xcode.length === 1) rig.f.valid += `\n  2) ${'A'.repeat(40)} "Apple Development: Test fixture (NEWCERT123)"`;
    throw metal;
  });
  const stopped = await guarded.renewer.renew(new AbortController().signal, { udid: IPAD });
  assert.match(stopped.message, /new certificate/);
  assert.equal(guarded.xcode.length, 1);

  const retried = await renewRig(t, async (rig) => {
    if (rig.xcode.length === 1) {
      throw Object.assign(new Error('fixture transient toolchain failure'), {
        code: 70, stderr: 'Failed to obtain search paths for the Metal toolchain: Resource temporarily unavailable',
      });
    }
    await rig.fresh();
    return { stdout: 'ok' };
  });
  const again = await retried.renewer.renew(new AbortController().signal, { udid: IPAD });
  assert.deepEqual({ tries: retried.xcode.length, state: again.state }, { tries: 2, state: 'current' });

  const unable = await renewRig(t, async () => {
    throw Object.assign(new Error('fixture toolchain failure'), { code: 70, stderr: 'Unable to resolve search paths for the Metal toolchain' });
  });
  await unable.renewer.renew(new AbortController().signal, { udid: IPAD });
  const split = [
    'IDESimulatorFoundation DownloadsError Code=0 "informational simulator download"',
    'The account could not be used Code=2',
  ].join('\n');
  const beside = await renewRig(t, async () => {
    throw Object.assign(new Error('fixture account failure'), { code: 70, stderr: split });
  });
  await beside.renewer.renew(new AbortController().signal, { udid: IPAD });
  const joined = [
    'IDESimulatorFoundation DownloadsError Code=0 "informational simulator download"',
    'The account could not be used Code=2',
  ].join(' ');
  const sameLine = await renewRig(t, async () => {
    throw Object.assign(new Error('fixture account failure'), { code: 70, stderr: joined });
  });
  await sameLine.renewer.renew(new AbortController().signal, { udid: IPAD });
  assert.deepEqual({ unable: unable.xcode.length, beside: beside.xcode.length, sameLine: sameLine.xcode.length }, { unable: 2, beside: 1, sameLine: 1 });

  const blocked = await renewRig(t, async (rig) => {
    rig.f.valid += `\n  2) ${'A'.repeat(40)} "Apple Development: Test fixture (NEWCERT123)"`;
    await rig.fresh();
    return { stdout: 'ok' };
  });
  const receipt = await create({ exec: blocked.f.exec, ipa: blocked.f.ipa, tmp: blocked.f.temp, profileDirs: [blocked.f.profileDir], renewer: blocked.renewer })
    .install(target, new AbortController().signal, { force: true });
  assert.equal(receipt.renewal.state, 'failed');
  assert.equal(receipt.expires, blocked.f.ends);
  assert.equal(await create({ exec: blocked.f.exec, ipa: blocked.f.ipa, tmp: blocked.f.temp, profileDirs: [blocked.f.profileDir] }).profileExpiry(IPAD), blocked.f.ends);
});

test('a failed or unsuitable renewal keeps the validated profile set', async (t) => {
  const broken = await renewRig(t, async (rig) => {
    await fs.writeFile(path.join(rig.f.profileDir, '0.mobileprovision'), 'incomplete fixture profile');
    throw Object.assign(new Error('fixture renewal failure'), { code: 65 });
  });
  await broken.renewer.renew(new AbortController().signal, { udid: IPAD });
  const original = await fs.readFile(path.join(broken.f.profileDir, '0.mobileprovision'), 'utf8').catch(() => '');
  const backups = (await broken.leftovers()).filter((name) => name.includes('backup'));
  const retained = await Promise.all(backups.map((name) => fs.readFile(path.join(broken.f.temp, name, '0.mobileprovision'), 'utf8').catch(() => '')));
  const keptNames = (await fs.readdir(broken.f.profileDir)).filter((name) => name.endsWith('.mobileprovision'));
  const keptBodies = await Promise.all(keptNames.map((name) => fs.readFile(path.join(broken.f.profileDir, name), 'utf8').catch(() => '')));
  assert.ok([original, ...retained, ...keptBodies].includes(JSON.stringify(broken.f.profiles[0])), 'original validated profile is still available');

  const busy = await renewRig(t, async () => { throw Object.assign(new Error('fixture renewal failure'), { code: 65 }); });
  t.mock.method(fs, 'link', async () => { throw Object.assign(new Error('fixture busy'), { code: 'EBUSY' }); });
  const restored = await create({ exec: busy.f.exec, ipa: busy.f.ipa, tmp: busy.f.temp, profileDirs: [busy.f.profileDir], renewer: busy.renewer })
    .install(target, new AbortController().signal, { force: true });
  assert.equal(restored.expires, busy.f.ends);
  assert.equal(restored.renewal.state, 'failed');

  const television = await renewRig(t, async (rig) => { await rig.fresh({ Platform: ['tvOS'] }); return { stdout: 'ok' }; });
  const kept = await create({ exec: television.f.exec, ipa: television.f.ipa, tmp: television.f.temp, profileDirs: [television.f.profileDir], renewer: television.renewer })
    .install(target, new AbortController().signal, { force: true });
  assert.equal(kept.expires, television.f.ends);

  const earlier = await renewRig(t, async (rig) => {
    await rig.fresh({ ExpirationDate: new Date((rig.f.ends - 600) * 1000).toISOString() });
    return { stdout: 'ok' };
  });
  const same = await create({ exec: earlier.f.exec, ipa: earlier.f.ipa, tmp: earlier.f.temp, profileDirs: [earlier.f.profileDir], renewer: earlier.renewer })
    .install(target, new AbortController().signal, { minExpiry: earlier.f.ends, force: true });
  assert.equal(same.expires, earlier.f.ends);
});

test('recovery keeps the later complete set when an older backup collides', async (t) => {
  const day = 86400;
  const r = await renewRig(t, async () => { throw Object.assign(new Error('fixture renewal failure'), { code: 65, stderr: 'synthetic failure' }); });
  const later = r.f.ends + day;
  const second = path.join(r.f.temp, 'legacy');
  await fs.mkdir(second);
  const write = (dir, index, seconds, name = `${index}.mobileprovision`) => fs.writeFile(path.join(dir, name),
    JSON.stringify({ ...r.f.profiles[index], ExpirationDate: new Date(seconds * 1000).toISOString() }));
  await fs.rm(path.join(r.f.profileDir, '2.mobileprovision'));
  await write(r.f.profileDir, 0, later);
  await write(r.f.profileDir, 1, later);
  await write(second, 2, later, 'other-2.mobileprovision');
  const backup = await fs.mkdtemp(path.join(r.f.temp, '.twindesk-profile-backup-'));
  for (let i = 0; i < 3; i++) await write(backup, i, r.f.ends);
  r.renewer.useProfileDirs([r.f.profileDir, second]);
  const result = await r.renewer.renew(new AbortController().signal, { udid: IPAD });
  const disk = await create({ exec: r.f.exec, ipa: r.f.ipa, tmp: r.f.temp, profileDirs: [r.f.profileDir, second] }).profileExpiry(IPAD);
  const kept = JSON.parse(await fs.readFile(path.join(r.f.profileDir, '0.mobileprovision'), 'utf8'));
  assert.equal(result.state, 'failed');
  assert.equal(disk, later);
  assert.equal(Date.parse(kept.ExpirationDate), later * 1000);
});

test('a symlink is not an eligible profile, so the regular backup is not deleted', async (t) => {
  let second = '';
  const r = await renewRig(t, async (rig) => {
    const later = new Date((rig.f.ends + 86400) * 1000).toISOString();
    await fs.writeFile(path.join(rig.f.profileDir, '0.mobileprovision'), JSON.stringify({ ...rig.f.profiles[0], ExpirationDate: later }));
    await fs.writeFile(path.join(rig.f.profileDir, '1.mobileprovision'), JSON.stringify({ ...rig.f.profiles[1], ExpirationDate: later }));
    const outside = path.join(rig.f.temp, 'outside.mobileprovision');
    await fs.writeFile(outside, JSON.stringify({ ...rig.f.profiles[2], ExpirationDate: later }));
    await fs.symlink(outside, path.join(second, '2.mobileprovision'));
    return { stdout: '** BUILD SUCCEEDED **' };
  });
  second = path.join(r.f.temp, 'legacy');
  await fs.mkdir(second);
  r.renewer.useProfileDirs([r.f.profileDir, second]);
  const result = await r.renewer.renew(new AbortController().signal, { udid: IPAD });
  const disk = await create({ exec: r.f.exec, ipa: r.f.ipa, tmp: r.f.temp, profileDirs: [r.f.profileDir, second] }).profileExpiry(IPAD);
  const restored = await fs.lstat(path.join(r.f.profileDir, '2.mobileprovision'));
  assert.equal(result.state, 'failed');
  assert.equal(restored.isFile(), true);
  const keptLater = JSON.parse(await fs.readFile(path.join(r.f.profileDir, '0.mobileprovision'), 'utf8'));
  assert.equal(Date.parse(keptLater.ExpirationDate), (r.f.ends + 86400) * 1000);
  assert.equal(disk, r.f.ends + 3);
});

test('manual and automatic refresh keep the command, status, and redacted reason', async (t) => {
  const exposed = [];
  for (const automatic of [false, true]) {
    const f = await fixture(t);
    const developer = create({
      exec: async (file, args, opts) => {
        if (file === '/usr/bin/xcrun' && args.slice(0, 4).join(' ') === 'devicectl device install app') {
          throw Object.assign(new Error('fixture install failure'), { code: 17, stderr: 'Application verification failed in the synthetic fixture' });
        }
        return f.exec(file, args, opts);
      },
      ipa: f.ipa, tmp: f.temp, profileDirs: [f.profileDir],
    });
    const page = refreshPage(t, developer, { automatic });
    await page.run();
    const ui = page.sign.view.last?.error?.message || '';
    const logs = page.lines.join('\n');
    exposed.push({
      automatic,
      ui: ui.includes('Application verification failed'),
      cmd: logs.includes('devicectl device install app'),
      code: logs.includes('status: 17'),
      reason: logs.includes('Application verification failed'),
    });
  }
  assert.deepEqual(exposed, [false, true].map((automatic) => ({ automatic, ui: true, cmd: true, code: true, reason: true })));

  const messageOnly = refreshPage(t, {
    bundled: () => true,
    install: async () => { throw Object.assign(new Error('synthetic source archive missing'), { code: 1, cmd: '/usr/bin/ditto -x archive out', stderr: '' }); },
  });
  await messageOnly.run();
  assert.match(messageOnly.sign.view.last.error.message, /archive missing/);

  const stderr = '{"access_token":"SYNTHETIC_JSON_VALUE"}\nAuthorization: Bearer SYNTHETIC_HEADER_VALUE\nArchive could not be read';
  const secrets = [];
  for (const automatic of [false, true]) {
    const page = refreshPage(t, {
      bundled: () => true,
      install: async () => { throw Object.assign(new Error('synthetic archive failure'), { code: 1, cmd: '/usr/bin/ditto archive out', stderr }); },
    }, { automatic });
    await page.run();
    const ui = page.sign.view.last.error.message;
    const logs = page.lines.join('\n');
    secrets.push({ automatic, ui: ui.includes('SYNTHETIC_JSON_VALUE'), log: logs.includes('SYNTHETIC_JSON_VALUE'), header: logs.includes('SYNTHETIC_HEADER_VALUE') });
  }
  assert.deepEqual(secrets, [false, true].map((automatic) => ({ automatic, ui: false, log: false, header: false })));

  const signalled = refreshPage(t, {
    bundled: () => true,
    install: async () => {
      throw Object.assign(new Error('Command failed: fixture\npassword=SYNTHETIC_NULL_CODE_VALUE'), {
        code: null, signal: 'SIGTERM', stderr: 'password=SYNTHETIC_NULL_CODE_VALUE', cmd: '/usr/bin/ditto archive out',
      });
    },
  }, { automatic: true });
  await signalled.run();
  const signalText = `${signalled.sign.view.last.error.message}\n${signalled.lines.join('\n')}`;
  assert.equal(signalText.includes('SYNTHETIC_NULL_CODE_VALUE'), false);

  const reason = 'The synthetic archive central directory is corrupt';
  const verbose = refreshPage(t, {
    bundled: () => true,
    install: async () => {
      throw Object.assign(new Error('fixture archive failure'), {
        code: 1, cmd: '/usr/bin/ditto archive out', stderr: `${reason}\n${'progress record\n'.repeat(120)}`,
      });
    },
  });
  await verbose.run();
  const logged = verbose.lines.join('\n');
  const at = logged.indexOf('command: /usr/bin/ditto');
  assert.ok(at >= 0);
  assert.ok(logged.slice(at).includes(reason));

  const renewal = await renewRig(t, async () => {
    throw Object.assign(new Error('fixture spawn failed'), {
      code: 'ENOENT', stderr: '{"access_token":"SYNTHETIC_JSON_VALUE"}\nAuthorization: Bearer SYNTHETIC_HEADER_VALUE',
    });
  });
  await renewal.renewer.renew(new AbortController().signal, { udid: IPAD });
  const renewLog = renewal.logs.join('\n');
  assert.equal(renewLog.includes('status: ENOENT'), true);
  assert.equal(renewLog.includes('SYNTHETIC_JSON_VALUE'), false);
  assert.equal(renewLog.includes('SYNTHETIC_HEADER_VALUE'), false);
});

test('a standalone serialized diagnostic is masked, and a harmless one is copied unchanged', async (t) => {
  const marker = 'STANDALONE_SECRET_MARKER';
  const record = JSON.stringify(JSON.stringify({ password: marker, reason: 'profiles missing' }));
  const seen = [];
  for (const automatic of [false, true]) {
    const page = refreshPage(t, {
      bundled: () => true,
      install: async () => { throw Object.assign(new Error('synthetic standalone failure'), { code: 1, cmd: '/usr/bin/ditto archive out', stderr: record }); },
    }, { automatic });
    await page.run();
    const ui = page.sign.view.last?.error?.message || '';
    const logs = page.lines.join('\n');
    seen.push({ automatic, ui: ui.includes(marker), log: logs.includes(marker), reason: ui.includes('profiles missing') || logs.includes('profiles missing') });
  }
  const harmless = '{\n  "id": 9007199254740993,\n  "note": "ready"\n}';
  const renewal = await renewRig(t, async () => {
    throw Object.assign(new Error('fixture spawn failed'), { code: 65, stderr: harmless });
  });
  await renewal.renewer.renew(new AbortController().signal, { udid: IPAD });
  const renewLog = renewal.logs.join('\n');
  const standalone = await renewRig(t, async () => {
    throw Object.assign(new Error('fixture spawn failed'), { code: 65, stderr: record });
  });
  await standalone.renewer.renew(new AbortController().signal, { udid: IPAD });
  const provision = standalone.logs.join('\n');
  assert.deepEqual(seen, [false, true].map((automatic) => ({ automatic, ui: false, log: false, reason: true })));
  assert.equal(renewLog.includes(harmless), true);
  const exact = `${harmless}\n`;
  const trailing = await renewRig(t, async () => {
    throw Object.assign(new Error('fixture spawn failed'), { code: 65, stderr: exact });
  });
  await trailing.renewer.renew(new AbortController().signal, { udid: IPAD });
  assert.equal(trailing.logs.join('\n').includes(exact), true, 'the detailed record keeps the final newline');
  assert.equal(renewLog.includes('9007199254740992'), false);
  assert.equal(provision.includes(marker), false);
  assert.equal(provision.includes('profiles missing'), true);
});

test('recovery keeps another device and a profile that completes a later set', async (t) => {
  const r = await renewRig(t, async () => { throw new Error('xcodebuild must not run'); });
  const later = r.f.ends + 86400;
  const stamp = (seconds) => new Date(seconds * 1000).toISOString();
  await fs.writeFile(path.join(r.f.profileDir, '0.mobileprovision'), JSON.stringify({ ...r.f.profiles[0], ExpirationDate: stamp(later) }));
  await fs.writeFile(path.join(r.f.profileDir, '1.mobileprovision'), JSON.stringify({ ...r.f.profiles[1], ExpirationDate: stamp(later) }));
  const backup = await fs.mkdtemp(path.join(r.f.temp, '.twindesk-profile-backup-'));
  await fs.writeFile(path.join(backup, 'newer-2.mobileprovision'), JSON.stringify({ ...r.f.profiles[2], ExpirationDate: stamp(later) }));
  for (let i = 0; i < 3; i++) {
    await fs.writeFile(path.join(backup, `phone-${i}.mobileprovision`), JSON.stringify({
      ...r.f.profiles[i], ProvisionedDevices: [IPHONE], ExpirationDate: stamp(later),
    }));
  }
  const result = await r.renewer.renew(new AbortController().signal, { udid: IPAD, renewWithin: 3600 });
  const developer = create({ exec: r.f.exec, ipa: r.f.ipa, tmp: r.f.temp, profileDirs: [r.f.profileDir] });
  assert.equal(result.state, 'current');
  assert.equal(r.xcode.length, 0);
  assert.equal(await developer.profileExpiry(IPAD), later);
  assert.equal(await developer.profileExpiry(IPHONE), later);
});

test('a symlink at the profile name does not delete the regular backup', async (t) => {
  const r = await renewRig(t, async () => { throw new Error('xcodebuild must not run'); });
  const targetFile = path.join(r.f.profileDir, '2.mobileprovision');
  const bytes = await fs.readFile(targetFile);
  const outside = path.join(r.f.temp, 'linked-2.mobileprovision');
  await fs.writeFile(outside, bytes);
  await fs.rm(targetFile);
  await fs.symlink(outside, targetFile);
  const backup = await fs.mkdtemp(path.join(r.f.temp, '.twindesk-profile-backup-'));
  await fs.writeFile(path.join(backup, '2.mobileprovision'), bytes);
  const result = await r.renewer.renew(new AbortController().signal, { udid: IPAD, renewWithin: 3600 });
  const developer = create({ exec: r.f.exec, ipa: r.f.ipa, tmp: r.f.temp, profileDirs: [r.f.profileDir] });
  const names = await fs.readdir(r.f.profileDir);
  let regular = false;
  for (const name of names) {
    const full = path.join(r.f.profileDir, name);
    const st = await fs.lstat(full);
    if (st.isFile() && name.endsWith('.mobileprovision') && (await fs.readFile(full)).equals(bytes)) regular = true;
  }
  assert.equal(result.state, 'current');
  assert.equal(r.xcode.length, 0);
  assert.equal(regular, true);
  assert.equal(await developer.profileExpiry(IPAD), r.f.ends);
});

test('a legacy directory that has not published its pid is not removed', async (t) => {
  const r = await renewRig(t, async () => { throw new Error('xcodebuild must not run'); }, { waitMs: 0 });
  const lock = path.join(r.f.temp, '.twindesk-profile-renew.lock');
  await fs.mkdir(lock);
  const outcome = await r.renewer.renew(new AbortController().signal, { udid: IPAD });
  assert.equal(outcome.state, 'failed');
  assert.equal(r.xcode.length, 0);
  assert.equal((await fs.lstat(lock)).isDirectory(), true);
});

test('the gate file keeps its inode and the legacy directory names the holder', async (t) => {
  let seen;
  const r = await renewRig(t, async (rig) => {
    const lock = path.join(rig.f.temp, '.twindesk-profile-renew.lock');
    const gate = path.join(rig.f.temp, '.twindesk-profile-renew.lock.gate');
    seen = {
      pid: (await fs.readFile(path.join(lock, 'pid'), 'utf8')).trim(),
      owner: (await fs.readFile(path.join(lock, 'owner'), 'utf8')).trim(),
      ino: (await fs.stat(gate)).ino,
    };
    await rig.fresh();
    return { stdout: 'ok' };
  });
  const first = await r.renewer.renew(new AbortController().signal, { udid: IPAD });
  const gate = path.join(r.f.temp, '.twindesk-profile-renew.lock.gate');
  const after = await fs.stat(gate);
  const second = await r.renewer.renew(new AbortController().signal, { udid: IPAD });
  const again = await fs.stat(gate);
  assert.equal(first.state, 'current');
  assert.equal(second.state, 'current');
  assert.equal(seen.pid, String(process.pid));
  assert.equal(seen.owner, 'gate');
  assert.equal(String(after.ino), String(seen.ino));
  assert.equal(String(again.ino), String(seen.ino));
  assert.equal(await fs.stat(path.join(r.f.temp, '.twindesk-profile-renew.lock')).then(() => true, () => false), false);
});

test('a volume without flock renews through the legacy directory', async (t) => {
  const fsSync = require('node:fs');
  const realOpen = fsSync.openSync;
  t.mock.method(fsSync, 'openSync', (file, ...args) => {
    if (String(file).endsWith('.twindesk-profile-renew.lock.gate')) {
      throw Object.assign(new Error('fixture volume'), { code: 'ENOTSUP' });
    }
    return realOpen.call(fsSync, file, ...args);
  });
  const r = await renewRig(t, async (rig) => { await rig.fresh(); return { stdout: 'ok' }; });
  const outcome = await r.renewer.renew(new AbortController().signal, { udid: IPAD });
  assert.equal(outcome.state, 'current');
  assert.equal(r.xcode.length, 1);
  assert.equal(await fs.stat(path.join(r.f.temp, '.twindesk-profile-renew.lock')).then(() => true, () => false), false);
  const blocked = await renewRig(t, async () => { throw new Error('xcodebuild must not run'); }, { waitMs: 0 });
  const lock = path.join(blocked.f.temp, '.twindesk-profile-renew.lock');
  await fs.mkdir(lock);
  await fs.writeFile(path.join(lock, 'pid'), String(process.pid));
  const denied = await blocked.renewer.renew(new AbortController().signal, { udid: IPAD });
  assert.equal(denied.state, 'failed');
  assert.equal(blocked.xcode.length, 0);
  assert.equal((await fs.readFile(path.join(lock, 'pid'), 'utf8')).trim(), String(process.pid));
});

test('xcodebuild.exe does not count as xcodebuild', async (t) => {
  const rig = await renewRig(t, async (r) => { await r.fresh(); return { stdout: 'ok' }; }, {
    waitMs: 0,
    processes: async () => ['/tmp/xcodebuild.exe'],
  });
  const outcome = await rig.renewer.renew(new AbortController().signal, { udid: IPAD });
  assert.equal(outcome.state, 'current');
  assert.equal(rig.xcode.length, 1);
});

test('a process wait is capped to the budget and does not build after it', async (t) => {
  let clock = 0;
  const sleeps = [];
  const late = await renewRig(t, async () => { throw new Error('xcodebuild must not run'); }, {
    waitMs: 10, pollMs: 1000, now: () => clock,
    sleep: async (ms) => { sleeps.push(ms); clock = 11; },
    processes: async () => (clock >= 11 ? [] : ['/usr/bin/xcodebuild']),
  });
  const outcome = await late.renewer.renew(new AbortController().signal, { udid: IPAD });
  assert.equal(outcome.state, 'failed');
  assert.equal(late.xcode.length, 0);
  assert.deepEqual(sleeps, [10]);
  assert.equal(late.logs.some((line) => /wait ended before a build could start/.test(line)), true);
});

test('a process list that keeps failing does not wait out the budget', async (t) => {
  let polls = 0;
  const sleeps = [];
  const blind = await renewRig(t, async () => ({ stdout: 'ok' }), {
    waitMs: 300000, pollMs: 2000,
    sleep: async (ms) => { sleeps.push(ms); },
    processes: async () => { polls += 1; throw Object.assign(new Error('fixture ps failure'), { code: 'EIO' }); },
  });
  const outcome = await blind.renewer.renew(new AbortController().signal, { udid: IPAD });
  assert.equal(outcome.state, 'failed');
  assert.equal(blind.xcode.length, 0);
  assert.equal(polls, 2);
  assert.deepEqual(sleeps, [2000]);
  assert.equal(blind.logs.some((line) => /could not list processes before xcodebuild: EIO/.test(line)), true);
  assert.deepEqual(await blind.names(), blind.original);
});

test('a cache that is still valid does not wait on the process list', async (t) => {
  let polls = 0;
  const r = await renewRig(t, async () => { throw new Error('xcodebuild must not run'); }, {
    waitMs: 300000,
    processes: async () => { polls += 1; return ['/usr/bin/xcodebuild']; },
    sleep: async () => { throw new Error('should not wait'); },
  });
  const outcome = await r.renewer.renew(new AbortController().signal, { udid: IPAD, renewWithin: 3600 });
  assert.equal(outcome.state, 'current');
  assert.equal(polls, 0);
  assert.equal(r.xcode.length, 0);
});

test('device inventory and lock-state failures keep the connect hint and the command detail', async (t) => {
  const f = await fixture(t);
  const realExec = f.exec;
  const fail = (action) => create({
    exec: async (file, args, options) => {
      const seen = args.slice(1, 4).join(' ');
      if (file === '/usr/bin/xcrun' && (action === 'list devices' ? seen.startsWith('list devices') : seen === action)) {
        throw Object.assign(new Error('Command failed'), {
          code: 1,
          cmd: [file, ...args.map(String)].join(' '),
          stderr: 'synthetic device unavailable\n',
        });
      }
      return realExec(file, args, options);
    },
    ipa: f.ipa, tmp: f.temp, profileDirs: [f.profileDir],
  });
  for (const action of ['list devices', 'device info lockState']) {
    const developer = fail(action);
    await assert.rejects(developer.install(target, new AbortController().signal), (error) => {
      assert.equal(error.kind, 'device');
      assert.equal(error.code, 1);
      assert.match(String(error.stderr), /synthetic device unavailable/);
      return true;
    });
    const page = refreshPage(t, developer);
    await page.run();
    assert.equal(page.sign.view.devices[0].result.error.kind, 'device');
    assert.equal(page.sign.view.last.error.message, 'Connect or unlock the iPad');
    const logs = page.lines.join('\n');
    assert.match(logs, /status: 1/);
    assert.match(logs, /synthetic device unavailable/);
  }
});

test('manual and automatic logs keep the complete sanitized stderr', async (t) => {
  const stderr = '{\n  "id": 9007199254740993,\n  "note": "ready"\n}\n';
  for (const automatic of [false, true]) {
    const page = refreshPage(t, {
      bundled: () => true,
      install: async () => {
        throw Object.assign(new Error('fixture archive failure'), {
          code: 1, cmd: '/usr/bin/ditto archive out', stderr,
        });
      },
    }, { automatic });
    await page.run();
    assert.equal(page.lines.join('\n').includes(stderr), true);
  }
});

test('a simulator Code=2 is one retry, and a resolved Metal path beside an account failure is not', async (t) => {
  const { transientToolchain } = require('../ios-provision-profiles.js');
  assert.equal(transientToolchain('IDESimulatorFoundation DownloadsError Code=0\nIDESimulatorFoundation.DownloadsError Code=2'), true);
  assert.equal(transientToolchain('IDESimulatorFoundation DownloadsError Code=0 "note" IDESimulatorFoundation DownloadsError Code=2'), true);
  assert.equal(transientToolchain('IDESimulatorFoundation DownloadsError Code=0\nThe account could not be used Code=2'), false);
  assert.equal(transientToolchain('Metal toolchain search paths resolved successfully. The account could not be used'), false);
  assert.equal(transientToolchain('Metal toolchain search paths resolved successfully\nNo account for team'), false);
  assert.equal(transientToolchain('Failed to resolve search paths for the Metal toolchain'), true);
  assert.equal(transientToolchain('Unable to resolve search paths for the Metal toolchain'), true);
  assert.equal(transientToolchain('Metal toolchain search paths (Code=0)'), false);
  assert.equal(transientToolchain('Metal toolchain search path resolved, Metal toolchain search path failed'), true);
  assert.equal(transientToolchain('completed without error'), false);
  assert.equal(transientToolchain('Metal toolchain search paths (Code=0), Failed to obtain search paths for the Metal toolchain'), true);
  assert.equal(transientToolchain('Metal toolchain search paths not found'), true);
  assert.equal(transientToolchain('Metal toolchain search paths resolved successfully Code=2'), true);

  const same = await renewRig(t, async () => {
    throw Object.assign(new Error('fixture download'), {
      code: 70,
      stderr: 'IDESimulatorFoundation DownloadsError Code=0 "note" IDESimulatorFoundation DownloadsError Code=2',
    });
  });
  await same.renewer.renew(new AbortController().signal, { udid: IPAD });
  const resolved = await renewRig(t, async () => {
    throw Object.assign(new Error('fixture account'), {
      code: 70,
      stderr: 'Metal toolchain search paths resolved successfully. The account could not be used',
    });
  });
  await resolved.renewer.renew(new AbortController().signal, { udid: IPAD });
  assert.deepEqual({ same: same.xcode.length, resolved: resolved.xcode.length }, { same: 2, resolved: 1 });
});

test('a retry runs again for profiles this attempt wrote, and skips when a different set appears', async (t) => {
  const own = await renewRig(t, async () => ({ stdout: 'ok' }));
  own.exec = async (file, args, options) => {
    if (file === '/usr/bin/xcrun' && args[0] === 'xcodebuild') {
      own.xcode.push(args);
      options.signal?.throwIfAborted();
      if (own.xcode.length === 1) {
        await own.fresh();
        throw Object.assign(new Error('fixture transient'), { code: 70, stderr: 'Unable to resolve search paths for the Metal toolchain' });
      }
      await own.fresh();
      return { stdout: 'ok' };
    }
    return own.f.exec(file, args, options);
  };
  own.renewer = own.renew.create({
    exec: own.exec, tmp: own.tmp, prefs: own.prefs, profileDir: own.f.profileDir, log: (line) => own.logs.push(line),
    processes: async () => [], sleep: async () => {}, now: Date.now, waitMs: 0, pollMs: 1, retryWaitMs: 0,
  });
  const again = await own.renewer.renew(new AbortController().signal, { udid: IPAD, renewWithin: 86400 });
  assert.equal(again.state, 'current');
  assert.equal(own.xcode.length, 2);
  assert.equal(own.logs.filter((line) => /retrying once/.test(line)).length, 1);

  let wrote = false;
  const supplied = await renewRig(t, async () => {
    throw Object.assign(new Error('fixture transient'), { code: 70, stderr: 'Unable to resolve search paths for the Metal toolchain' });
  }, { retryWaitMs: 5, sleep: async () => { if (!wrote) { wrote = true; await supplied.fresh(); } } });
  const skipped = await supplied.renewer.renew(new AbortController().signal, { udid: IPAD, renewWithin: 86400 });
  assert.equal(skipped.state, 'current');
  assert.equal(supplied.xcode.length, 1);
  assert.equal(supplied.logs.some((line) => /retrying once/.test(line)), false);
});

test('an ordinary failure can install a better rescanned set without calling it renewed', async (t) => {
  const better = await renewRig(t, async (rig) => {
    await rig.fresh();
    throw Object.assign(new Error('fixture renewal failure'), { code: 65, stderr: 'synthetic failure' });
  });
  const receipt = await create({ exec: better.f.exec, ipa: better.f.ipa, tmp: better.f.temp, profileDirs: [better.f.profileDir], renewer: better.renewer })
    .install(target, new AbortController().signal, { force: true });
  assert.equal(receipt.renewal.state, 'failed');
  assert.equal(receipt.expires, better.f.ends + 6 * 86400);
});

test('the renewed log reports the usable profile, not a newer file for another certificate', async (t) => {
  const logged = await renewRig(t, async (rig) => {
    await rig.fresh();
    await fs.writeFile(path.join(rig.f.profileDir, 'newer-wrong.mobileprovision'), JSON.stringify({
      ...rig.f.profiles[0],
      ExpirationDate: new Date((rig.f.ends + 30 * 86400) * 1000).toISOString(),
      DeveloperCertificates: '<array><data>YQ==</data></array>',
    }));
    return { stdout: 'ok' };
  });
  const result = await logged.renewer.renew(new AbortController().signal, { udid: IPAD });
  const line = logged.logs.find((entry) => entry.startsWith('renewed '));
  assert.equal(result.state, 'current');
  assert.match(line, new RegExp(`${APP.replace(/\./g, '\\.')} until ${new Date((logged.f.ends + 6 * 86400) * 1000).toISOString()}`));
  assert.equal(line.includes(new Date((logged.f.ends + 30 * 86400) * 1000).toISOString()), false);
});

test('a signed-out account still puts a backup back', async (t) => {
  const far = await renewRig(t, async () => { throw new Error('xcodebuild must not run'); });
  await fs.writeFile(far.prefs, JSON.stringify({ IDEProvisioningTeamByIdentifier: { someone: [{ teamID: 'OTHERTEAM1' }] } }));
  const backup = await fs.mkdtemp(path.join(far.f.temp, '.twindesk-profile-backup-'));
  await fs.rm(path.join(far.f.profileDir, '2.mobileprovision'));
  await fs.writeFile(path.join(backup, '2.mobileprovision'), JSON.stringify(far.f.profiles[2]));
  const current = await far.renewer.renew(new AbortController().signal, { udid: IPAD, renewWithin: 3600 });
  assert.equal(current.state, 'current');
  assert.equal(far.xcode.length, 0);
  assert.equal((await fs.lstat(path.join(far.f.profileDir, '2.mobileprovision'))).isFile(), true);

  const near = await renewRig(t, async () => { throw new Error('xcodebuild must not run'); });
  await fs.writeFile(near.prefs, JSON.stringify({ IDEProvisioningTeamByIdentifier: { someone: [{ teamID: 'OTHERTEAM1' }] } }));
  const soon = await fs.mkdtemp(path.join(near.f.temp, '.twindesk-profile-backup-'));
  for (const [name, profile] of [['0.mobileprovision', near.f.profiles[0]], ['1.mobileprovision', near.f.profiles[1]], ['2.mobileprovision', near.f.profiles[2]]]) {
    await fs.rm(path.join(near.f.profileDir, name));
    await fs.writeFile(path.join(soon, name), JSON.stringify({
      ...profile, ExpirationDate: new Date((Math.floor(Date.now() / 1000) + 60) * 1000).toISOString(),
    }));
  }
  const account = await near.renewer.renew(new AbortController().signal, { udid: IPAD, renewWithin: 86400 });
  assert.equal(account.state, 'account');
  assert.equal(account.message, 'Sign in to Xcode › Settings › Accounts');
  assert.equal(near.xcode.length, 0);
  assert.equal((await fs.lstat(path.join(near.f.profileDir, '1.mobileprovision'))).isFile(), true);
});

test('a backup that also lists another device is kept when the replacement does not', async (t) => {
  const shared = await renewRig(t, async (rig) => {
    for (let i = 0; i < 3; i++) {
      await fs.writeFile(path.join(rig.f.profileDir, `${i}.mobileprovision`), JSON.stringify({
        ...rig.f.profiles[i], ProvisionedDevices: [IPAD],
        ExpirationDate: new Date((rig.f.ends + 6 * 86400) * 1000).toISOString(),
      }));
    }
    return { stdout: 'ok' };
  });
  for (let i = 0; i < 3; i++) {
    const profile = JSON.parse(await fs.readFile(path.join(shared.f.profileDir, `${i}.mobileprovision`), 'utf8'));
    profile.ProvisionedDevices = [IPAD, IPHONE];
    await fs.writeFile(path.join(shared.f.profileDir, `${i}.mobileprovision`), JSON.stringify(profile));
  }
  const result = await shared.renewer.renew(new AbortController().signal, { udid: IPAD });
  const names = await fs.readdir(shared.f.profileDir);
  const phone = new Map(shared.f.profiles.map((profile) => [profile.Entitlements['application-identifier'], 0]));
  for (const name of names) {
    if (!name.endsWith('.mobileprovision')) continue;
    const full = path.join(shared.f.profileDir, name);
    if (!(await fs.lstat(full)).isFile()) continue;
    const profile = JSON.parse(await fs.readFile(full, 'utf8'));
    const id = profile.Entitlements?.['application-identifier'];
    if (!phone.has(id) || !(profile.ProvisionedDevices || []).includes(IPHONE)) continue;
    const expires = Date.parse(profile.ExpirationDate) / 1000;
    const own = Date.parse(shared.f.profiles.find((saved) => saved.Entitlements['application-identifier'] === id).ExpirationDate) / 1000;
    if (expires === own) phone.set(id, phone.get(id) + 1);
  }
  assert.equal(result.state, 'current');
  assert.deepEqual([...phone.values()], [1, 1, 1], 'each TwinDesk bundle keeps its original phone coverage at that component’s own expiry');
  assert.deepEqual(await shared.leftovers(), []);
});

test('the page uses a named reason and skips a brace', async (t) => {
  const page = refreshPage(t, {
    bundled: () => true,
    install: async () => {
      throw Object.assign(new Error('fixture archive failure'), {
        code: 1, cmd: '/usr/bin/ditto archive out', stderr: '{\n"reason": "profiles missing"\n}\n',
      });
    },
  });
  await page.run();
  assert.match(page.sign.view.last.error.message, /profiles missing/);
  assert.equal(page.sign.view.last.error.message, 'ditto exited 1: profiles missing');

  const labeled = refreshPage(t, {
    bundled: () => true,
    install: async () => {
      throw Object.assign(new Error('fixture archive failure'), {
        code: 1,
        cmd: '/usr/bin/ditto archive out',
        stderr: JSON.stringify({ reason: 'Authorization: Bearer synthetic-token', message: 'profiles missing' }),
      });
    },
  });
  await labeled.run();
  assert.match(labeled.sign.view.last.error.message, /profiles missing/);
  assert.equal(/Bearer|synthetic-token/.test(labeled.sign.view.last.error.message), false);
});

test('a single page line that fills the budget is kept', async (t) => {
  const reason = 'profiles missing '.repeat(600).slice(0, 8192);
  assert.equal(reason.length, 8192);
  const page = refreshPage(t, {
    bundled: () => true,
    install: async () => {
      throw Object.assign(new Error('fixture archive failure'), {
        code: 1, cmd: '/usr/bin/ditto archive out', stderr: reason,
      });
    },
  });
  await page.run();
  assert.match(page.sign.view.last.error.message, /profiles missing/);
});

test('a provisioning failure reports stderr rather than stdout chatter', async (t) => {
  const r = await renewRig(t, async () => {
    throw Object.assign(new Error('fixture renewal failure'), {
      code: 65,
      stdout: 'CompileC fixture chatter that is not the error',
      stderr: 'error: No profiles for com.twindesk.ios were found',
    });
  });
  const result = await r.renewer.renew(new AbortController().signal, { udid: IPAD });
  assert.match(result.message, /No profiles/);
  assert.equal(result.message.includes('CompileC'), false);
});

test('profiles supplied during the final pre-attempt wait avoid a redundant build', async (t) => {
  const r = await renewRig(t, async () => { throw new Error('unused'); });
  let polls = 0;
  const guard = r.renew.create({
    exec: async (file, argv, opts) => {
      if (file === '/usr/bin/xcrun' && argv[0] === 'xcodebuild') throw new Error('unused');
      return r.f.exec(file, argv, opts);
    },
    processes: async () => (++polls === 2 ? ['/usr/bin/xcodebuild'] : []),
    prefs: r.prefs, tmp: r.tmp, profileDir: r.f.profileDir, waitMs: 1000, pollMs: 1,
    log: (line) => r.logs.push(line),
    sleep: async () => { await r.fresh(); },
  });
  const out = await guard.renew(new AbortController().signal, { udid: IPAD, renewWithin: 3 * 86400 });
  assert.equal(out.state, 'current');
  assert.ok(polls >= 2);
});

test('eligible set supplied during final wait keeps original filenames', async (t) => {
  const r = await renewRig(t, async () => { throw new Error('unexpected build'); });
  let polls = 0;
  const supplied = r.f.ends + 6 * 86400;
  const guard = r.renew.create({
    exec: async (file, args, options) => {
      if (args[0] === 'xcodebuild') throw new Error('unexpected build');
      return r.f.exec(file, args, options);
    },
    processes: async () => (++polls === 2 ? ['/usr/bin/xcodebuild'] : []),
    prefs: r.prefs, tmp: r.tmp, profileDir: r.f.profileDir, waitMs: 2000, pollMs: 1,
    log: (line) => r.logs.push(line),
    sleep: async () => {
      await Promise.all(r.f.profiles.map((p, i) => fs.writeFile(path.join(r.f.profileDir, `${i}.mobileprovision`),
        JSON.stringify({ ...p, ExpirationDate: new Date(supplied * 1000).toISOString() }))));
    },
  });
  const result = await create({ exec: r.f.exec, ipa: r.f.ipa, tmp: r.f.temp, profileDirs: [r.f.profileDir], renewer: guard })
    .install(target, new AbortController().signal, { force: true });
  const disk = await create({ exec: r.f.exec, ipa: r.f.ipa, tmp: r.f.temp, profileDirs: [r.f.profileDir] }).profileExpiry(IPAD);
  assert.equal(result.expires, supplied);
  assert.equal(disk, supplied);
  const body = JSON.parse(await fs.readFile(path.join(r.f.profileDir, '0.mobileprovision'), 'utf8'));
  assert.equal(Date.parse(body.ExpirationDate) / 1000, supplied);
});

test('an identity block keeps another device’s profile and restores this device’s original bytes', async (t) => {
  const blocked = await renewRig(t, async (rig) => {
    rig.f.valid += `\n  2) ${'B'.repeat(40)} "Apple Development: Test fixture (NEWCERT123)"`;
    await fs.writeFile(path.join(rig.f.profileDir, 'phone-only.mobileprovision'), JSON.stringify({
      ...rig.f.profiles[0], ProvisionedDevices: [IPHONE],
    }));
    await fs.writeFile(path.join(rig.f.profileDir, '0.mobileprovision'), JSON.stringify({
      ...rig.f.profiles[0],
      ExpirationDate: new Date((rig.f.ends + 9 * 86400) * 1000).toISOString(),
    }));
    return { stdout: 'ok' };
  });
  const stopped = await blocked.renewer.renew(new AbortController().signal, { udid: IPAD });
  assert.equal(stopped.identityCheckFailed, true);
  const phone = JSON.parse(await fs.readFile(path.join(blocked.f.profileDir, 'phone-only.mobileprovision'), 'utf8'));
  assert.deepEqual(phone.ProvisionedDevices, [IPHONE]);
  const held = (await fs.readdir(blocked.f.profileDir)).filter((name) => name.includes('twindesk-held'));
  assert.equal(held.length, 0);
  const witness = (await blocked.leftovers()).filter((name) => name.startsWith('.twindesk-profile-backup-'));
  assert.equal(witness.length, 1);
  const saved = JSON.parse(await fs.readFile(path.join(blocked.f.temp, witness[0], '0.mobileprovision'), 'utf8'));
  assert.equal(saved.ExpirationDate, blocked.f.profiles[0].ExpirationDate);
  const live = JSON.parse(await fs.readFile(path.join(blocked.f.profileDir, '0.mobileprovision'), 'utf8'));
  assert.notEqual(live.ExpirationDate, saved.ExpirationDate);
  const developer = create({ exec: blocked.f.exec, ipa: blocked.f.ipa, tmp: blocked.f.temp, profileDirs: [blocked.f.profileDir], renewer: blocked.renewer });
  assert.equal(await developer.profileExpiry(IPAD), blocked.f.ends);
  const again = await developer.install(target, new AbortController().signal, { force: true });
  assert.equal(again.expires, blocked.f.ends);
  assert.equal(blocked.xcode.length, 1);
});

test('a throwing identity log still reports the blocked identity', async (t) => {
  const blocked = await renewRig(t, async (rig) => {
    rig.f.valid += `\n  2) ${'C'.repeat(40)} "Apple Development: Test fixture (NEWCERT123)"`;
    return { stdout: 'ok' };
  });
  const quiet = blocked.renew.create({
    exec: blocked.exec, tmp: blocked.tmp, prefs: blocked.prefs, profileDir: blocked.f.profileDir,
    log: (line) => { if (/new Apple Development/.test(line)) throw new Error('log sink failed'); },
    processes: async () => [], sleep: async () => {}, now: Date.now, waitMs: 0, pollMs: 1, retryWaitMs: 0,
  });
  const stopped = await quiet.renew(new AbortController().signal, { udid: IPAD });
  assert.equal(stopped.identityCheckFailed, true);
});

test('a credential label does not replace the renewal cause', async (t) => {
  const r = await renewRig(t, async () => {
    throw Object.assign(new Error('fixture renewal failure'), {
      code: 65,
      stderr: 'Authorization: Bearer synthetic-token\nerror: No profiles for com.twindesk.ios were found',
    });
  });
  const result = await r.renewer.renew(new AbortController().signal, { udid: IPAD });
  assert.match(result.message, /No profiles for com\.twindesk\.ios were found/);
  assert.equal(/Bearer|synthetic-token/.test(result.message), false);
});

test('newer profiles beside a pending backup are not the cache', async (t) => {
  const r = await renewRig(t, async () => { throw new Error('xcodebuild must not run'); });
  const backup = await fs.mkdtemp(path.join(r.f.temp, '.twindesk-profile-backup-'));
  await fs.writeFile(path.join(backup, '.identity-baseline'), r.f.valid);
  for (const [i, profile] of r.f.profiles.entries()) {
    await fs.writeFile(path.join(backup, `${i}.mobileprovision`), JSON.stringify(profile));
    await fs.writeFile(path.join(r.f.profileDir, `fresh-${i}.mobileprovision`), JSON.stringify({
      ...profile, ExpirationDate: new Date((r.f.ends + 6 * 86400) * 1000).toISOString(),
    }));
  }
  const outcome = await r.renewer.renew(new AbortController().signal, { udid: IPAD, renewWithin: 3600 });
  assert.equal(outcome.state, 'current');
  assert.equal(r.xcode.length, 0);
  const developer = create({ exec: r.f.exec, ipa: r.f.ipa, tmp: r.f.temp, profileDirs: [r.f.profileDir], renewer: r.renewer });
  assert.equal(await developer.profileExpiry(IPAD), r.f.ends);
  assert.equal((await r.leftovers()).filter((name) => name.startsWith('.twindesk-profile-backup-')).length, 1);
});

test('an empty backup is not a healthy cache', async (t) => {
  const r = await renewRig(t, async (rig) => { await rig.fresh(); return { stdout: 'ok' }; });
  const backup = await fs.mkdtemp(path.join(r.f.temp, '.twindesk-profile-backup-'));
  await fs.writeFile(path.join(backup, '.identity-baseline'), r.f.valid);
  const outcome = await r.renewer.renew(new AbortController().signal, { udid: IPAD, renewWithin: 3600 });
  assert.equal(outcome.state, 'current');
  assert.equal(r.xcode.length, 1);
  assert.equal((await r.leftovers()).filter((name) => name.startsWith('.twindesk-profile-backup-')).length, 0);
});

test('the renewal lock is published as a symlink without a hard link', async (t) => {
  const fsSync = require('node:fs');
  t.mock.method(fsSync, 'linkSync', () => { throw Object.assign(new Error('no hard link'), { code: 'EPERM' }); });
  let seen = false;
  const r = await renewRig(t, async (rig) => {
    const lock = path.join(rig.f.temp, '.twindesk-profile-renew.lock');
    const st = await fs.lstat(lock);
    assert.equal(st.isSymbolicLink(), true);
    assert.equal((await fs.readFile(path.join(lock, 'pid'), 'utf8')).trim(), String(process.pid));
    seen = true;
    await rig.fresh();
    return { stdout: 'ok' };
  });
  const outcome = await r.renewer.renew(new AbortController().signal, { udid: IPAD });
  assert.equal(seen, true);
  assert.equal(outcome.state, 'current');
  await assert.rejects(fs.lstat(path.join(r.f.temp, '.twindesk-profile-renew.lock')), { code: 'ENOENT' });
});

test('recover without arguments keeps an occupied backup beside the current file', async (t) => {
  const r = await renewRig(t, async () => ({ stdout: 'ok' }));
  const backup = await fs.mkdtemp(path.join(r.f.temp, '.twindesk-profile-backup-'));
  const current = await fs.readFile(path.join(r.f.profileDir, '0.mobileprovision'), 'utf8');
  await fs.writeFile(path.join(backup, '0.mobileprovision'), JSON.stringify({ ...r.f.profiles[0], Name: 'kept-original' }));
  const ok = await r.renewer.recover();
  assert.equal(ok, true);
  assert.equal(await fs.readFile(path.join(r.f.profileDir, '0.mobileprovision'), 'utf8'), current);
  const names = await fs.readdir(r.f.profileDir);
  assert.ok(names.some((name) => name.includes('twindesk-kept') && name.endsWith('.mobileprovision')));
});

test('a snapshot that expires during renewal is not signed', async (t) => {
  const f = await fixture(t);
  const soon = Math.floor(Date.now() / 1000) + 1;
  await Promise.all(f.profiles.map((p, i) => fs.writeFile(path.join(f.profileDir, `${i}.mobileprovision`),
    JSON.stringify({ ...p, ExpirationDate: new Date(soon * 1000).toISOString() }))));
  const calls = [];
  const exec = async (file, args, options) => {
    calls.push(file);
    return f.exec(file, args, options);
  };
  const renewer = {
    async renew() {
      await new Promise((resolve) => setTimeout(resolve, 1500));
      return { state: 'failed', message: 'Xcode could not renew TwinDesk’s profiles (fixture guard reason)' };
    },
  };
  const developer = create({ exec, ipa: f.ipa, tmp: f.temp, profileDirs: [f.profileDir], renewer });
  await assert.rejects(developer.install(target, new AbortController().signal, { force: true }), (error) => {
    assert.match(error.message, /expired/);
    assert.match(error.message, /fixture guard reason/);
    assert.doesNotMatch(error.message, /needs to prepare TwinDesk/);
    return true;
  });
  assert.equal(calls.includes('/usr/bin/codesign'), false);
  assert.equal(calls.includes('/usr/bin/ditto'), false);
});
