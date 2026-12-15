// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
'use strict';

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter, once } = require('node:events');
const { test } = require('node:test');
const { create, pairedDevices, pinnedIdentity, completeCause, commandFailure, commandLabel, TEAM, IDENTITY, APP } = require('../ios-developer-sign.js');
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
  const f = { temp };
  t.after(async () => {
    f.service?.close();
    while (f.service?.scanTask) await f.service.scanTask;
    await fs.rm(temp, { force: true, recursive: true });
  });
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
  Object.assign(f, { valid, devices: [device], profiles, ends, calls, profileDir, ipa });
  f.exec = async (file, args, options) => {
    options.signal?.throwIfAborted();
    calls.push([file, ...args]);
    let stdout = '';
    if (file === '/usr/bin/xcrun') {
      let result;
      const action = args.slice(1, 4).join(' ');
      if (action.startsWith('list devices')) result = { devices: f.devices };
      else if (action === 'device info lockState') result = { passcodeRequired: !!f.locked };
      else if (action === 'device info apps') result = { apps: f.apps?.() || [] };
      else if (action === 'device install app') result = { installedApplications: [{ bundleID: APP }] };
      else assert.fail(action);
      if (!action.startsWith('list devices')) assert.equal(args[args.indexOf('--device') + 1], CORE);
      stdout = JSON.stringify({ result });
    } else if (file === '/usr/bin/security') {
      // A profile the fixture marks unreadable fails cms the way a foreign file security cannot decode does.
      if (args[0] === 'cms' && await f.unreadableCms?.(args.at(-1))) {
        throw Object.assign(new Error('cms fixture'), { code: 1 });
      }
      stdout = args[0] === 'find-identity' ? f.valid : await fs.readFile(args.at(-1), 'utf8');
    } else if (file === '/usr/bin/osascript') {
      assert.equal(args[2], path.resolve(__dirname, '../xcode-account.js'));
      if (process.platform === 'darwin') {
        // Only the account reader sees native execution, with disposable bytes on stdin.
        const command = require('node:util').promisify(require('node:child_process').execFile)(file, args, options);
        command.child.stdin.on('error', () => {});
        command.child.stdin.end(options.input);
        return command;
      }
      // JSON stand-in for the service suite on hosts without macOS Foundation.
      const root = JSON.parse(options.input);
      const dict = (value) => value && typeof value === 'object' && !Array.isArray(value);
      const mapping = root?.IDEProvisioningTeamByIdentifier;
      stdout = 'unknown';
      if (dict(root) && mapping === undefined) stdout = 'absent';
      if (dict(root) && dict(mapping)) {
        const lists = Object.values(mapping);
        if (lists.some((list) => Array.isArray(list) && list.some((r) => r?.teamID === TEAM))) stdout = 'present';
        else if (lists.every((list) => Array.isArray(list) && list.every((r) =>
          typeof r?.teamID === 'string' && /^[A-Z0-9]{10}$/.test(r.teamID)))) stdout = 'absent';
      }
    } else if (file === '/usr/bin/plutil' && args[0] === '-extract') {
      const plist = JSON.parse(await fs.readFile(args.at(-1), 'utf8'));
      if (!(args[1] in plist)) throw Error('missing plist key');
      stdout = args[2] === 'json' ? JSON.stringify(plist[args[1]]) : plist[args[1]];
    } else if (file === '/usr/bin/ditto') {
      const app = path.join(args.at(-1), 'Payload', 'TwinDesk.app');
      const bundles = [app, path.join(app, 'PlugIns', 'Broadcast.appex'), path.join(app, 'PlugIns', 'Share.appex')];
      for (const [i, bundle] of bundles.entries()) {
        await fs.mkdir(bundle, { recursive: true });
        await fs.writeFile(path.join(bundle, 'Info.plist'), JSON.stringify({
          CFBundleIdentifier: f.ipaIds?.[i] ?? ids[i], CFBundleShortVersionString: f.version ?? '3.2.1', ...(f.build ? { CFBundleVersion: f.build } : {}), UIDeviceFamily: [1, 2],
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
  assert.deepEqual(ipad, { udid: IPAD, coreId: CORE, muxUdid: IPAD.toLowerCase(), klass: 'iPad', name: 'Test Tablet', usb: true, wifi: true, connection: 'wifi', developerMode: 'on' });
  const signal = new AbortController().signal;
  const receipt = await f.developer.install(ipad, signal);
  assert.equal(receipt.expires, f.ends);
  assert.equal(receipt.team, TEAM);
  assert.equal(receipt.identity, IDENTITY);
  assert.equal(receipt.bundleId, 'io.github.alexfoxtm.twindesk.ios');
  assert.deepEqual(receipt.components.map(c => c.bundleId), ids);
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
  f.service = service;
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
  assert.deepEqual(opts, { minExpiry: receipt.expires, requireNewer: true, keepNewerInstalled: true, renewWithin: 3 * 86400, force: false });
  assert.equal(typeof onRenewal, 'function');
  await next();
  service._auto();
  assert.equal(schedule.length, 1, 'bounded retry even when Xcode had no newer profile');
  assert.equal(service.view.devices.find((d) => d.udid === IPAD).expires, f.ends);
  await service.installDeveloper(IPAD);
  assert.equal(schedule.at(-1).d.udid, IPAD, 'manual actions target the managed row regardless of focus');
  link.current = { os: 'ios', deviceId: 'paired-session', authed: true };
  link.emit(T.SET, { on: false });
  assert.equal(cfg.on, true, 'the legacy wire cannot change developer mode');
});

test('unpaired, locked, wrong certificate or wrong profile cannot start installation', async (t) => {
  const f = await fixture(t);
  const signal = new AbortController().signal;
  const raw = (status) => ({ identifier: CORE, properties: {
    hardware: { ...device.hardwareProperties, reality: 'physical' },
    connection: { pairingState: 'paired', transportType: 'localNetwork', state: 'disconnected' },
    state: { developerModeStatus: status },
  } });
  for (const status of [undefined, { unknown: {} }, 'unrecognized']) {
    f.devices = [raw(status)];
    assert.equal((await f.developer.list())[0].developerMode, 'unknown');
    await assert.rejects(f.developer.install(target, signal), /Could not confirm Developer Mode/);
  }
  f.devices = [raw({ disabled: {} })];
  await assert.rejects(f.developer.install(target, signal), /Turn on Developer Mode/);
  f.devices = [raw({ enabled: { mode: 1 } })];
  assert.equal((await f.developer.list())[0].connection, 'wifi', 'dormant LAN tunnel is reachable');
  f.devices[0].properties.connection.state = 'unavailable';
  assert.equal((await f.developer.list())[0].developerMode, 'unknown');
  assert.equal((await f.developer.list())[0].connection, 'offline');
  f.devices[0].visibilityClass = 'simulators';
  assert.deepEqual(await f.developer.list(), []);
  f.devices = [device];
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
  f.service = service;
  service.devices = [{ ...target }, { udid: IPHONE, coreId: 'other' }];
  cfg.on = true;
  const started = service.installDeveloper(IPAD);
  service.removeDeveloper(IPAD);
  finish();
  assert.equal(await started, null);
  assert.deepEqual(cfg.localInstalls, {}, 'late result cannot report a removed install');
  assert.deepEqual(calls, [IPAD]);
  service.close();
});

for (const mode of ['developer', 'apple']) test(`a sole discovered device respects ${mode} membership and session ownership`, async (t) => {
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

  const link = Object.assign(new EventEmitter(), { current: { os: 'ios', deviceId: 'old-phone', authed: true }, send() {} });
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

  assert.equal(sign.view.udid, mode === 'apple' ? IPAD : IPHONE, 'developer focus persists offline');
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
    assert.deepEqual(installs, [], 'a discovered device needs explicit opt-in');
    sign.addDeveloper(IPAD);
    await sign.installDeveloper(IPAD);
    assert.deepEqual(installs, [IPAD]);
    sign.focusDeveloper(IPHONE);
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
  const link = Object.assign(new EventEmitter(), { current: { os: 'ios', deviceId: 'bound', authed: true, name: 'My iPhone' }, send: (m) => messages.push(m) });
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
  f.build = '96';
  await fs.writeFile(stored, 'fork');
  assert.deepEqual(developer.source(), { file: stored, kind: 'stored' });
  assert.deepEqual(await developer.stored(), { kind: 'stored', version: '3.2.1', build: '96', file: stored, valid: true });
  assert.deepEqual(developer.storedInfo(), { kind: 'stored', version: '3.2.1', build: '96', file: stored, valid: true });
  const from = f.calls.length;
  const receipt = await developer.install(target, new AbortController().signal);
  assert.equal(receipt.ipa, 'stored');
  assert.equal(receipt.build, '96');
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
    return { state: outcome.state, message: outcome.message || '' };
  } };
}

test('profile-only renewal runs within cfg.days or on Refresh now and never blocks valid cached profiles', async (t) => {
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
  assert.deepEqual(renewer.calls, [{ udid: IPAD, minExpiry: 0 }], 'exactly the selected paired device and the receipt floor');
  assert.equal(receipt.expires, f.ends, 'blocked renewal keeps the valid cached profiles');
  assert.deepEqual(receipt.renewal, { state: 'managed', before: f.ends, after: f.ends });
  assert.equal(heard[0].message, 'renew in Xcode');
  // Outside cfg.days: no renewal for an automatic run; Refresh now (force) always asks Xcode.
  ({ renewer, developer } = make({ state: 'current' }));
  receipt = await developer.install(target, signal, { renewWithin: 3600 });
  assert.deepEqual(renewer.calls, []);
  assert.equal(receipt.renewal, undefined);
  await developer.install(target, signal, { renewWithin: 3600, force: true });
  assert.equal(renewer.calls.length, 1);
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

test('a legacy or unidentified receipt cannot establish a fork install or set its renewal floor', async (t) => {
  const f = await fixture(t);
  f.version = '3.3.4';
  f.build = '159';
  const original = 'com.twindesk.ios';
  const stale = { bundleId: original, version: f.version, build: f.build, expires: f.ends };
  let cfg = { on: false, mode: 'developer', localDevice: IPAD, localInstalls: { [IPAD]: stale } };
  const sign = f.service = new IosSign({ link: new EventEmitter(), developer: f.developer, cfg: () => cfg,
    setCfg: (patch) => { cfg = { ...cfg, ...patch }; } });
  cfg.on = true;
  sign.devices = [target];
  for (const bundleId of [original, undefined]) {
    cfg.localInstalls[IPAD] = { ...stale, bundleId };
    assert.equal(sign.view.devices[0].installed, false);
    sign._auto();
    assert.equal(sign.devJob, undefined);
  }
  cfg.localInstalls[IPAD] = { ...stale, expires: f.ends + 86400 * 7 };
  f.apps = () => [{ bundleIdentifier: APP, version: f.version, bundleVersion: f.build }];
  await sign._look();
  assert.equal((await sign.devJob.promise).bundleId, APP, 'matching version and build cannot preserve an original receipt');
  assert.equal(cfg.localInstalls[IPAD].expires, f.ends);
  assert.ok(f.calls.filter(c => c[4] === 'apps').every(c => c.includes(`bundleIdentifier == "${APP}"`)));
});

test('automatic developer refresh refuses a stale IPA after receipt loss and honors a joined manual request', async (t) => {
  const f = await fixture(t);
  f.version = '3.3.4';
  f.build = '124';
  f.apps = () => [{ bundleIdentifier: APP, version: f.version, bundleVersion: '155' }];
  let renewals = 0;
  const developer = create({ exec: f.exec, ipa: f.ipa, tmp: f.temp, profileDirs: [f.profileDir],
    renewer: { async renew() { renewals++; return { state: 'failed' }; } } });
  let cfg = { on: false, mode: 'developer', localDevice: IPAD, auto: true,
    localInstalls: { [IPAD]: { bundleId: APP, version: f.version, build: f.build, expires: f.ends } } };
  const sign = new IosSign({ link: new EventEmitter(), developer, cfg: () => cfg,
    setCfg: (x) => { cfg = { ...cfg, ...x }; } });
  f.service = sign;
  cfg.on = true;
  await sign._look();
  sign._look = () => {};
  assert.equal(cfg.localInstalls[IPAD], undefined, 'the scan dropped the stale receipt');
  assert.equal(await sign.devJob.promise, null);
  assert.equal(renewals, 0);
  assert.equal(f.calls.some((c) => c.includes('install') || c.includes('/usr/bin/codesign')), false);
  assert.equal(cfg.localInstalls[IPAD], undefined);
  assert.match(sign.view.devices[0].result.error.message, /older/);

  // An older receipt without a build survives the scan. It cannot vouch for the device.
  const legacy = { bundleId: APP, version: f.version, expires: f.ends - 1 };
  cfg.localInstalls = { [IPAD]: legacy };
  sign.tried.clear();
  sign._auto();
  assert.equal(await sign.devJob.promise, null);
  assert.equal(cfg.localInstalls[IPAD], legacy);
  assert.equal(renewals, 0);

  sign.tried.clear();
  sign._auto();
  const joined = sign.installDeveloper(IPAD);
  assert.equal(joined, sign.devJob.promise);
  assert.equal((await joined).build, '124');
  assert.equal(renewals, 1);
  assert.equal(f.calls.filter((c) => c.includes('install')).length, 1);
});

test('automatic developer refresh compares one unpacked copy to fresh device versions before renewal and install', async (t) => {
  const f = await fixture(t);
  const signal = new AbortController().signal;
  const automatic = { requireNewer: true, keepNewerInstalled: true };
  const installed = { bundleIdentifier: APP, version: '3.3.4', bundleVersion: '155' };
  let renewals = 0;
  const developer = create({ exec: f.exec, ipas: [f.ipa + '.missing', f.ipa], tmp: f.temp, profileDirs: [f.profileDir],
    renewer: { async renew() { renewals++; f.build = '1'; return { state: 'current' }; } } });
  f.version = '3.3.4';
  f.build = '155';
  f.ipaIds = ids.map(id => id.replace(APP, 'com.twindesk.ios'));
  f.apps = () => [installed];
  await assert.rejects(developer.install(target, signal, automatic), /app IDs are invalid/);
  f.ipaIds = ids;
  for (const app of [null, { ...installed, bundleIdentifier: 'com.twindesk.ios' }, { ...installed, bundleVersion: undefined }, { ...installed, bundleVersion: '155x' },
    { ...installed, version: '3.3.4-beta' }, { ...installed, version: '3.10', bundleVersion: '1' },
    { ...installed, version: '9007199254740992' }]) {
    f.apps = () => app ? [app] : [];
    await assert.rejects(developer.install(target, signal, automatic), /older|could not confirm/i);
  }
  f.apps = () => { throw Error('private fixture detail'); };
  await assert.rejects(developer.install(target, signal, automatic), /could not confirm/i);
  f.apps = () => [installed, { ...installed, bundleVersion: '156' }];
  await assert.rejects(developer.install(target, signal, automatic), /could not confirm/i);
  const controller = new AbortController();
  f.apps = () => { controller.abort(); return [installed]; };
  await assert.rejects(developer.install(target, controller.signal, automatic), { name: 'AbortError' });
  f.apps = () => [installed];
  for (const build of ['', '155.1', '99']) {
    f.build = build;
    await assert.rejects(developer.install(target, signal, automatic), /older|could not confirm/i);
  }
  assert.equal(renewals, 0);
  assert.equal(f.calls.some((c) => c.includes('install') || c.includes('/usr/bin/codesign')), false);

  f.build = '156';
  f.apps = () => [{ ...installed, bundleVersion: renewals ? '157' : '155' }];
  await assert.rejects(developer.install(target, signal, automatic), /older/);
  assert.equal(renewals, 1);
  assert.equal(f.calls.some((c) => c.includes('install')), false);

  f.apps = () => [installed];
  for (const [version, build] of [['3.3.4', '155'], ['3.3.4.0', '1000'], ['3.10', '1']]) {
    f.calls.length = 0;
    f.version = version;
    f.build = build;
    const receipt = await developer.install(target, signal, automatic);
    assert.equal(receipt.build, build, 'renewal cannot swap in a different IPA');
    assert.equal(f.calls.filter((c) => c.includes('/usr/bin/ditto')).length, 1);
    assert.equal(f.calls.filter((c) => c[4] === 'apps').length, 2);
    assert.deepEqual(f.calls.slice(-3).map((c) => c[4]), ['lockState', 'apps', 'app']);
  }
  f.build = '';
  assert.equal((await f.developer.install(target, signal)).build, '', 'manual install still permits a missing build');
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
    localInstalls: { [IPAD]: { bundleId: APP, expires: at(4) }, [other]: { bundleId: APP, expires: at(3.5) } } };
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
  assert.equal(sign.renewals.get(other).udid, other);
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
  // A manual refresh always asks Xcode for the row’s device.
  await sign.installDeveloper(IPAD);
  assert.equal(installs.at(-1).force, true);
  assert.equal(installs.at(-1).requireNewer, false);
  assert.equal(installs.at(-1).keepNewerInstalled, false);
  await sign.installDeveloper(other);
  assert.equal(installs.at(-1).udid, other, 'manual install uses its row');
  // A batch joining a conditional automatic job must still refresh if that job skips.
  const attempts = [];
  let finishAuto;
  developer.install = async (d, s, opts) => {
    attempts.push([d.udid, opts.force, opts.requireNewer, opts.keepNewerInstalled]);
    if (opts.requireNewer) return new Promise((resolve) => { finishAuto = resolve; });
    return { udid: d.udid, expires: at(7) };
  };
  const auto = sign.installDeveloper(IPAD, true);
  const batch = sign.refreshAllDeveloper();
  assert.equal(sign.installDeveloper(IPAD), auto);
  finishAuto(null);
  await batch;
  assert.deepEqual(attempts, [[IPAD, false, true, true], [IPAD, true, false, false], [other, true, false, false]]);
  assert.deepEqual(sign.view.batch.map((i) => i.status), ['done', 'done']);
  // A canceled run cannot report its renewal.
  sign.renewals.clear();
  developer.install = (d, s, opts) => new Promise((resolve) => s.addEventListener('abort', () => { opts.onRenewal({ state: 'account', message: 'late' }); resolve(null); }));
  const started = sign.installDeveloper(IPAD);
  sign.stop();
  await started;
  assert.equal(sign.view.renewal, null);
  assert.deepEqual(sign.view.stored, { kind: 'stored', version: '3.2.1', build: '', valid: true });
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
  const result = await createRenewer({ exec, tmp, project: path.join(tmp, 'missing-project'), prefs, profileDir: f.profileDir, log: () => {} })
    .renew(undefined, { udid: IPAD });
  assert.equal(result.state, 'failed');
  assert.ok(!calls.includes('/usr/bin/xcrun'));
  assert.deepEqual(await fs.readdir(tmp), []);
  assert.ok(!(await fs.readdir(f.temp)).some((n) => n.startsWith('.twindesk-')), 'no backup or lock left');
});

// A stand-in Mac for the renewer: Xcode's profile folder, prefs and identities, and an xcodebuild
// whose behavior each case chooses.
async function renewRig(t, xcodebuild) {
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
  const r = { f, renew, tmp, prefs, unrelated, xcode: [], logs: [], kept: [] };
  r.fresh = (patch = {}) => Promise.all(f.profiles.map((p, i) => fs.writeFile(path.join(f.profileDir, `fresh-${i}.mobileprovision`),
    JSON.stringify({ ...p, ExpirationDate: new Date((f.ends + 6 * 86400) * 1000).toISOString(), ...patch }))));
  r.exec = async (file, args, options) => {
    if (r.identityInventoryError && file === '/usr/bin/security' && args[0] === 'find-identity') throw r.identityInventoryError;
    if (file === '/usr/bin/xcrun' && args[0] === 'xcodebuild') {
      r.xcode.push(args);
      options.signal?.throwIfAborted();
      // Xcode sees no TwinDesk profiles for the device: they were moved aside.
      const names = await fs.readdir(f.profileDir);
      assert.deepEqual(names.sort(), [...Object.keys(unrelated), ...r.kept].sort(),
        'the device’s TwinDesk profiles are moved aside and every other profile stays');
      return xcodebuild(r, args, options);
    }
    return f.exec(file, args, options);
  };
  r.renewer = r.renew.create({ exec: r.exec, tmp, prefs, profileDir: f.profileDir, log: (l) => r.logs.push(l) });
  r.names = async () => (await fs.readdir(f.profileDir)).sort();
  r.leftovers = async () => (await fs.readdir(f.temp)).filter((n) => n.startsWith('.twindesk-'));
  r.original = ['0.mobileprovision', '1.mobileprovision', '2.mobileprovision', ...Object.keys(unrelated)].sort();
  return r;
}

test('native team evidence uses unique dictionary paths in every supported format', { skip: process.platform !== 'darwin' }, async (t) => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'ios-account-'));
  t.after(() => fs.rm(tmp, { recursive: true, force: true }));
  const prefs = path.join(tmp, 'fixture.plist');
  const { account } = require('../ios-provision-profiles.js').create({ prefs });
  const { execFileSync } = require('node:child_process');
  const key = 'IDEProvisioningTeamByIdentifier';
  const mapping = (accounts) => ({ [key]: accounts });
  const pinned = { teamID: TEAM }, other = { teamID: 'OTHERTEAM1' };
  function openStep(value) {
    if (typeof value === 'string') return JSON.stringify(value);
    if (Array.isArray(value)) return '(' + value.map(openStep).join(',') + ')';
    return '{' + Object.entries(value).map(([k, v]) => JSON.stringify(k) + '=' + openStep(v) + ';').join('') + '}';
  }
  function encode(value, format) {
    if (format === 'openstep') return Buffer.from(openStep(value));
    const json = JSON.stringify(value);
    if (format === 'json') return Buffer.from(json);
    return execFileSync('/usr/bin/plutil', ['-convert', format, '-o', '-', '-'], { input: json });
  }
  // Serialize distinct equal-length keys first. Change only the alias bytes, even in the
  // binary object table, so no dictionary writer can silently deduplicate the fixture.
  for (const [name, wrap, yes, no, expected] of [
    [key, (v) => v, { me: [pinned] }, {}, null],
    ['account', mapping, [pinned], [other], null],
    ['teamID', (v) => mapping({ me: [v] }), TEAM, other.teamID, null],
    ['teamID', (v) => mapping({ me: [v, pinned] }), TEAM, other.teamID, true],
    ['opaque', (v) => ({ ...v, ...mapping({ incomplete: [{}], me: [pinned] }) }), 'a', 'b', true],
  ]) {
    const alias = 'Z' + name.slice(1);
    for (const [first, last] of [[yes, no], [no, yes]]) {
      const value = wrap({ [name]: first, [alias]: last });
      for (const format of ['json', 'openstep', 'xml1', 'binary1']) {
        const raw = encode(value, format);
        const at = raw.indexOf(alias);
        assert.ok(at >= 0 && raw.lastIndexOf(alias) === at);
        raw.write(name, at, 'ascii');
        execFileSync('/usr/bin/plutil', ['-convert', 'xml1', '-o', '-', '-'], { input: raw, stdio: ['pipe', 'ignore', 'pipe'] });
        await fs.writeFile(prefs, raw);
        assert.equal(await account(), expected, format + ' ' + name);
      }
    }
  }
});

test('a portal rejection survives preference writes and failed retries until account recovery or target renewal', async (t) => {
  let accepted = false;
  const rig = await renewRig(t, async (r) => {
    if (accepted) { await r.fresh(); return { stdout: 'ok' }; }
    // Xcode can write preferences during the failed attempt, before it reports the rejection.
    if (r.xcode.length === 1) await fs.appendFile(r.prefs, ' ');
    throw Object.assign(Error('xcodebuild failed'), { code: 65, stderr: 'Check that the accounts have valid credentials' });
  });
  const { f } = rig;
  await Promise.all(f.profiles.map((_, i) => fs.unlink(path.join(f.profileDir, i + '.mobileprovision'))));
  const developer = create({ exec: rig.exec, ipa: f.ipa, tmp: f.temp, profileDirs: [f.profileDir], renewer: rig.renewer });
  let cfg = { mode: 'developer', localDevice: IPAD, on: false, auto: false };
  const sign = new IosSign({ developer, link: new EventEmitter(), cfg: () => cfg, setCfg: (p) => { cfg = { ...cfg, ...p }; }, watchMs: 20 });
  f.service = sign;
  cfg.on = true;
  const settle = async () => { while (sign.scanTask) await sign.scanTask; };
  const rejected = () => {
    const view = sign.view;
    assert.equal(view.accountStatus, 'ready');
    assert.equal(view.accountWarning, rig.renew.SIGN_IN);
    assert.equal(view.renewal.state, 'account');
    assert.equal(view.last.error.kind, 'xcode');
    assert.equal(view.last.error.message, rig.renew.SIGN_IN);
    assert.equal(view.devices.find((d) => d.udid === IPAD).result, view.last);
  };
  const initial = await fs.readFile(rig.prefs);
  await fs.writeFile(rig.prefs, '<plist><dict>');
  await sign.look();
  assert.equal(await sign.installDeveloper(IPAD), null);
  await settle();
  const retry = sign.view.last;
  assert.equal(sign.view.accountStatus, 'unknown');
  assert.equal(sign.view.accountWarning, null);
  assert.equal(sign.view.renewal.state, 'unavailable');
  assert.match(retry.error.message, /Try again/);
  await fs.writeFile(rig.prefs, initial);
  sign.wake(); await settle();
  assert.equal(sign.view.accountStatus, 'ready');
  assert.equal(sign.view.accountWarning, null);
  assert.equal(sign.view.devices.find((d) => d.udid === IPAD).result, retry);
  assert.equal(rig.xcode.length, 0);

  assert.equal(await sign.installDeveloper(IPAD), null);
  await settle();
  rejected();
  const original = sign.view.last;
  sign.wake(); await settle(); rejected();
  sign.setWindowVisible(true); sign.setTabWatching(true); sign.watchTimer.ref();
  await settle();
  await new Promise((resolve) => sign.once('change', resolve)); // real open-pane poll
  rejected();
  sign.setTabWatching(false);
  const replacement = rig.prefs + '.new';
  await fs.copyFile(rig.prefs, replacement);
  await fs.rename(replacement, rig.prefs); // even identical contents can be atomically replaced
  sign.wake(); await settle();
  rejected();
  const readyPrefs = JSON.parse(await fs.readFile(rig.prefs, 'utf8'));
  readyPrefs.DVTTextShowLineNumbers = true;
  await fs.writeFile(rig.prefs, JSON.stringify(readyPrefs));
  sign.wake(); await settle(); rejected();
  assert.equal(sign.view.last, original);
  assert.equal(rig.xcode.length, 1);

  const originalBytes = await fs.readFile(rig.prefs);
  // The actual preferences watcher must see both snapshots without a foreground poll or wake.
  sign.watchMs = 600_000;
  sign.setTabWatching(true); sign.watchTimer.ref();
  await settle();
  const mappingKey = 'IDEProvisioningTeamByIdentifier';
  const conflict = Buffer.from(`<plist><dict><key>${mappingKey}</key><dict><key>me</key><array><dict>
    <key>teamID</key><string>${TEAM}</string></dict></array></dict><key>${mappingKey}</key><dict/></dict></plist>`);
  const watched = [Buffer.from(' \n\t'), ...(process.platform === 'darwin' ? [conflict] : [])];
  for (const [bytes, status] of watched.flatMap((bytes) => [[bytes, 'unknown'], [originalBytes, 'ready']])) {
    const changed = once(sign, 'change', { signal: AbortSignal.timeout(8000) });
    await fs.writeFile(rig.prefs, bytes);
    await changed; await settle();
    assert.equal(sign.view.accountStatus, status);
    assert.equal(sign.view.accountWarning, rig.renew.SIGN_IN);
    assert.equal(sign.view.last, original);
    assert.equal(sign.view.devices.find((d) => d.udid === IPAD).result, original);
    assert.equal(rig.xcode.length, 1);
  }
  sign.setTabWatching(false);

  const preferences = (teams) => ({ IDEProvisioningTeamByIdentifier: teams });
  const other = { teamID: 'OTHERTEAM1' };
  const pinned = { teamID: TEAM };
  let recoveryBytes = originalBytes;
  const nativeCases = [];
  if (process.platform === 'darwin') {
    const date = '<date>2026-12-01T00:00:00Z</date>', data = '<data>AQID</data>';
    const record = (id) => `<dict><key>teamID</key><string>${id}</string><key>updated</key>${date}<key>opaque</key>${data}</dict>`;
    const xml = (accounts) => Buffer.from(`<plist version="1.0"><dict><key>IDEProvisioningTeamByIdentifier</key><dict>${accounts}</dict></dict></plist>`);
    const accounts = (id) => `<key>sibling</key>${data}<key>account</key><array>${date}${record(id)}</array>`;
    const match = xml(accounts(TEAM));
    const binary = (input) => require('node:child_process').execFileSync('/usr/bin/plutil',
      ['-convert', 'binary1', '-o', '-', '-'], { input });
    const ambiguous = xml(accounts(other.teamID));
    const absent = xml(`<key>account</key><array>${record(other.teamID)}</array>`);
    for (const encode of [(input) => input, binary]) {
      nativeCases.push([encode(match), 'ready'], [encode(ambiguous), 'unknown']);
      await fs.writeFile(rig.prefs, encode(absent));
      assert.equal(await rig.renewer.accountStatus(), 'signedOut');
    }
    const openStep = `{ IDEProvisioningTeamByIdentifier = { account = ({ teamID = "${TEAM}"; }); }; }`;
    nativeCases.push([Buffer.from('/* Xcode */ ' + openStep), 'ready'], [Buffer.from(openStep, 'utf16le'), 'ready']);
    const largeField = '<key>unrelated</key><data>' + Buffer.alloc(8 * 1024 * 1024).toString('base64') + '</data>';
    const large = (document) => Buffer.from(document.toString().replace('<dict>', '<dict>' + largeField));
    recoveryBytes = large(match);
    for (const document of [absent, xml(''), Buffer.from('<plist><dict></dict></plist>')]) {
      await fs.writeFile(rig.prefs, large(document));
      assert.equal(await rig.renewer.accountStatus(), 'signedOut');
    }
    nativeCases.push([recoveryBytes, 'ready']);
  }
  for (const [prefs, status] of [
    [Buffer.alloc(0), 'unknown'],
    [Buffer.from('/*'), 'unknown'],
    [Buffer.from('{} /*'), 'unknown'],
    [Buffer.concat([Buffer.from('\uFEFF<plist><dict/></plist>', 'utf16le'), Buffer.of(0x78)]), 'unknown'],
    [Buffer.concat([Buffer.from('{"key":1}', 'utf16le'), Buffer.of(0x78)]), 'unknown'],
    [Buffer.from('<plist version="1.0"><dict/></plist><plist><dict>'), 'unknown'],
    [Buffer.from('<?xml version="1.0" encoding="ISO-2022-JP"?><plist><dict/></plist>\x1b'), 'unknown'],
    [Buffer.from('<plist><dict>'), 'unknown'],
    ...nativeCases,
    ['invalid root', 'unknown'],
    [[], 'unknown'],
    [[preferences({ account: [pinned] })], 'unknown'],
    [preferences([]), 'unknown'],
    [preferences({ account: pinned }), 'unknown'],
    [preferences({ account: [{}] }), 'unknown'],
    [preferences({ account: [other], partial: {} }), 'unknown'],
    [preferences({ account: [other, { teamID: 123 }] }), 'unknown'],
    [preferences({ account: [{ teamID: ' ' }] }), 'unknown'],
    [preferences({ account: [{ teamID: '5H4D7574' }] }), 'unknown'],
    [preferences({ partial: {}, account: [other, pinned] }), 'ready'],
    [preferences({ account: [pinned, {}] }), 'ready'],
  ]) {
    await fs.writeFile(rig.prefs, Buffer.isBuffer(prefs) ? prefs : JSON.stringify(prefs));
    sign.wake(); await settle();
    assert.equal(sign.view.accountStatus, status);
    assert.equal(sign.view.accountWarning, rig.renew.SIGN_IN);
    assert.equal(sign.view.last, original);
    assert.equal(sign.view.devices.find((d) => d.udid === IPAD).result, original);
    await fs.writeFile(rig.prefs, originalBytes);
    sign.wake(); await settle(); rejected();
    assert.equal(sign.view.last, original);
    assert.equal(rig.xcode.length, 1);
  }
  for (const prefs of [preferences({}), preferences({ empty: [], account: [other] })]) {
    await fs.writeFile(rig.prefs, JSON.stringify(prefs));
    assert.equal(await rig.renewer.accountStatus(), 'signedOut');
  }
  await fs.writeFile(rig.prefs, originalBytes);

  await fs.writeFile(rig.prefs, '<plist><dict>');
  assert.equal(await sign.installDeveloper(IPAD), null);
  await settle();
  assert.match(sign.view.last.error.message, /Try again/);
  assert.equal(sign.view.accountWarning, rig.renew.SIGN_IN);
  assert.equal(rig.xcode.length, 1);
  await fs.writeFile(rig.prefs, originalBytes);

  const lock = path.join(f.temp, '.twindesk-profile-renew.lock');
  await fs.mkdir(lock);
  await fs.writeFile(path.join(lock, 'pid'), String(process.pid));
  assert.equal(await sign.installDeveloper(IPAD), null);
  await settle();
  const blocked = sign.view.last;
  assert.equal(rig.xcode.length, 1, 'the busy retry never reached the portal');
  assert.equal(sign.view.accountWarning, rig.renew.SIGN_IN);
  assert.equal(sign.view.renewal.state, 'failed');
  assert.match(blocked.error.message, /no TwinDesk profiles for this device/i);
  assert.equal(sign.view.devices[0].result, blocked);

  await fs.writeFile(rig.prefs, '{}');
  sign.wake(); await settle();
  assert.equal(sign.view.accountStatus, 'signedOut');
  if (process.platform === 'darwin') {
    await fs.writeFile(rig.prefs, conflict);
    sign.wake(); await settle();
    assert.equal(sign.view.accountStatus, 'unknown');
    assert.equal(sign.view.accountWarning, rig.renew.SIGN_IN);
    assert.equal(sign.view.last, blocked);
  }
  f.valid = '';
  await fs.writeFile(rig.prefs, recoveryBytes);
  sign.wake(); await settle();
  assert.equal(sign.view.accountStatus, 'noIdentity');
  assert.equal(sign.view.accountWarning, rig.renew.SIGN_IN);
  assert.equal(sign.view.last, blocked);
  f.valid = valid;
  sign.wake(); await settle();
  assert.equal(sign.view.accountStatus, 'ready');
  assert.equal(sign.view.accountWarning, null);
  assert.equal(sign.view.renewal.state, 'failed');
  assert.equal(sign.view.last, blocked, 'account recovery preserves the newer retry error');
  assert.equal(rig.xcode.length, 1);
  await fs.rm(lock, { recursive: true });

  assert.equal(await sign.installDeveloper(IPAD), null);
  await settle(); rejected();
  await fs.mkdir(lock);
  await fs.writeFile(path.join(lock, 'pid'), String(process.pid));
  // Another writer supplies valid profiles between the two scans of our locally blocked retry.
  const renew = rig.renewer.renew;
  const arrival = t.mock.method(rig.renewer, 'renew', async (...args) => {
    const outcome = await renew(...args);
    assert.equal(outcome.state, 'failed');
    await rig.fresh();
    return outcome;
  });
  const cached = await sign.installDeveloper(IPAD);
  arrival.mock.restore();
  assert.ok(cached.renewal.after > cached.renewal.before);
  assert.equal(cached.renewal.state, 'failed');
  await settle();
  assert.equal(sign.view.accountWarning, rig.renew.SIGN_IN);
  assert.equal(sign.view.renewal.state, 'failed');
  assert.equal(rig.xcode.length, 2);
  await fs.rm(lock, { recursive: true });

  const fallback = await sign.installDeveloper(IPAD);
  assert.equal(fallback.renewal.state, 'account');
  await settle();
  assert.equal(sign.view.accountWarning, rig.renew.SIGN_IN, 'installing cached profiles cannot clear the rejection');
  f.locked = true;
  assert.equal(await sign.installDeveloper(IPAD), null);
  await settle();
  assert.equal(sign.view.last.error.kind, 'device');
  assert.equal(sign.view.accountWarning, rig.renew.SIGN_IN);
  f.locked = false;
  accepted = true;
  const recovered = await sign.installDeveloper(IPAD);
  await settle();
  assert.equal(recovered.renewal.state, 'current');
  assert.equal(sign.view.accountWarning, null);
  assert.equal(rig.xcode.length, 4);
});

test('post-build identity inventory failure permits only a validated profile snapshot', async (t) => {
  for (const cached of [false, true]) {
    const rig = await renewRig(t, async (r) => {
      r.identityInventoryError = new Error('fixture identity inventory unavailable');
      return { stdout: 'ok' };
    });
    if (!cached) {
      await Promise.all(rig.f.profiles.map((_, i) => fs.unlink(path.join(rig.f.profileDir, `${i}.mobileprovision`))));
    }
    const renewer = {
      async renew(signal, options) {
        const result = await rig.renewer.renew(signal, options);
        await rig.fresh();
        return result;
      },
    };
    const developer = create({ exec: rig.f.exec, ipa: rig.f.ipa, tmp: rig.f.temp, profileDirs: [rig.f.profileDir], renewer });
    const install = developer.install(target, new AbortController().signal, { renewWithin: 10 * 86400 });
    if (cached) {
      const receipt = await install;
      assert.equal(receipt.renewal.state, 'failed');
      assert.equal(receipt.expires, rig.f.ends);
    } else {
      await assert.rejects(install, { kind: 'xcode' });
      assert.ok(!rig.f.calls.some((call) => call[0] === '/usr/bin/codesign' || call[3] === 'install'));
    }
    assert.equal(rig.xcode.length, 1);
  }
});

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
    failure: async () => { throw Object.assign(new Error('Command failed'), { code: 65, stdout: 'error: No profiles for io.github.alexfoxtm.twindesk.ios' }); },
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
      const developer = create({ exec: r.f.exec, ipa: r.f.ipa, tmp: r.f.temp, profileDirs: [r.f.profileDir],
        renewer: { renew: async () => { await r.fresh({ ExpirationDate: '2090-01-01' }); return result; } } });
      const receipt = await developer.install(target, new AbortController().signal, { force: true });
      assert.equal(receipt.renewal.state, 'failed');
      assert.equal(receipt.expires, r.f.ends + 6 * 86400, 'only profiles validated before this attempt are used');
      assert.match(result.message, /Xcode created a new certificate/);
      assert.deepEqual(result.identities, [NEW]);
      assert.ok(r.logs.some((l) => l.includes(NEW) && /not revoked/.test(l)));
      assert.ok(!r.f.calls.some((c) => c.includes('delete-identity') || c.includes('delete-certificate')), 'nothing revoked or deleted');
    }
    if (!xcodebuild) assert.equal(r.xcode.length, 0, name);
    const names = await r.names();
    for (const old of r.original) assert.ok(names.includes(old), `${name}: ${old} restored`);
    assert.deepEqual(await r.leftovers(), [], name);
  }

  for (const success of [true, false]) {
    const rig = await renewRig(t, async ({ f }) => {
      for (const [i, profile] of f.profiles.entries()) {
        // Xcode uses the old filename for a new profile covering only the requested iPad.
        await fs.writeFile(path.join(f.profileDir, i + '.mobileprovision'), JSON.stringify(profile));
      }
      if (!success) throw new Error('fixture build failed');
      return { stdout: '' };
    });
    const originals = rig.f.profiles.map((p) => JSON.stringify({ ...p, ProvisionedDevices: [IPAD, IPHONE] }));
    for (const [i, data] of originals.entries()) await fs.writeFile(path.join(rig.f.profileDir, i + '.mobileprovision'), data);
    const outcome = await rig.renewer.renew(new AbortController().signal, { udid: IPAD });
    assert.equal(outcome.state, success ? 'current' : 'failed');
    assert.equal(await rig.f.developer.profileExpiry(IPHONE), rig.f.ends);
    const remaining = await Promise.all((await rig.names()).map((n) => fs.readFile(path.join(rig.f.profileDir, n), 'utf8')));
    for (const data of originals) assert.ok(remaining.includes(data), 'original shared signed bytes survive same-name replacement');
    assert.deepEqual(await rig.leftovers(), []);
  }

  // Abort during xcodebuild: rejects, and the profiles are back.
  const controller = new AbortController();
  const r = await renewRig(t, (rig, args, options) => new Promise((resolve, reject) => {
    options.signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
    controller.abort();
  }));
  await assert.rejects(r.renewer.renew(controller.signal, { udid: IPAD }), { name: 'AbortError' });
  assert.deepEqual(await r.names(), r.original);
  assert.deepEqual(await r.leftovers(), []);
});

test('a renewal that would replace usable profiles with earlier ones keeps the existing set', async (t) => {
  const earlier = await renewRig(t, async (rig) => {
    await rig.fresh({ ExpirationDate: new Date((rig.f.ends - 600) * 1000).toISOString() });
    return { stdout: 'ok' };
  });
  const same = await create({ exec: earlier.f.exec, ipa: earlier.f.ipa, tmp: earlier.f.temp, profileDirs: [earlier.f.profileDir], renewer: earlier.renewer })
    .install(target, new AbortController().signal, { minExpiry: earlier.f.ends, force: true });
  // The replacement expires before the profiles already in use: it is refused, not installed.
  assert.equal(same.expires, earlier.f.ends);
  assert.equal(same.renewal.state, 'failed');
  // The refused set did not cost the usable profiles: each original is still in its folder.
  const names = await earlier.names();
  for (const old of earlier.original) assert.ok(names.includes(old), old);
  assert.deepEqual(await earlier.leftovers(), []);
});

test('a profile the installer would not use does not raise the renewal floor over a usable one', async (t) => {
  const write = (dir, name, p) => fs.writeFile(path.join(dir, name), JSON.stringify(p));
  // A valid replacement that outlives the usable profiles but not the unusable one.
  const replaceAt = async (rig) => {
    for (const [i, p] of rig.f.profiles.entries()) {
      await write(rig.f.profileDir, `fresh-${i}.mobileprovision`,
        { ...p, ExpirationDate: new Date((rig.f.ends + 600) * 1000).toISOString() });
    }
    return { stdout: 'ok' };
  };
  // TwinDesk's profile for this device, one shape per rule the installer applies and the floor
  // must apply too: an excluded certificate, a non-development profile, a foreign keychain group,
  // or a profile for another platform.
  const shapes = {
    'an unrelated certificate': (p) => ({ ...p, DeveloperCertificates: '<array><data>YQ==</data></array>' }),
    'get-task-allow false': (p) => ({ ...p, Entitlements: { ...p.Entitlements, 'get-task-allow': false } }),
    'a missing keychain group': (p) => ({ ...p, Entitlements: { ...p.Entitlements, 'keychain-access-groups': ['OTHER.*'] } }),
    'a non-iOS platform': (p) => ({ ...p, Platform: ['macOS'] }),
  };
  const unusable = (p, expires, shape) => ({
    ...shapes[shape](p),
    ExpirationDate: new Date(expires * 1000).toISOString(),
  });

  for (const shape of Object.keys(shapes)) {
    // Usable profiles at T, an unusable same-device profile at T+1200, the replacement at T+600.
    let r = await renewRig(t, replaceAt);
    await write(r.f.profileDir, 'unusable.mobileprovision', unusable(r.f.profiles[0], r.f.ends + 1200, shape));
    assert.equal((await r.renewer.renew(new AbortController().signal, { udid: IPAD })).state, 'current',
      shape + ': the replacement is longer than every usable profile, so it is accepted');
    assert.deepEqual(await r.names(), [...Object.keys(r.unrelated), 'fresh-0.mobileprovision', 'fresh-1.mobileprovision', 'fresh-2.mobileprovision'].sort(), shape);
    assert.deepEqual(await r.leftovers(), [], shape);

    // Only the unusable set exists: it raises no floor at all, so the valid replacement is accepted.
    r = await renewRig(t, replaceAt);
    for (const [i, p] of r.f.profiles.entries()) {
      await fs.rm(path.join(r.f.profileDir, i + '.mobileprovision'));
      await write(r.f.profileDir, `unusable-${i}.mobileprovision`, unusable(p, r.f.ends + 1200, shape));
    }
    assert.equal((await r.renewer.renew(new AbortController().signal, { udid: IPAD })).state, 'current', shape + ': no usable profile raises no floor');
    assert.deepEqual(await r.leftovers(), [], shape);
  }
});

test('an unusable longer replacement cannot mask a shorter usable profile and drop its backup', async (t) => {
  // After Xcode: each bundle has a usable profile that expires sooner than the one in use, and an
  // unusable profile (get-task-allow off) that expires later. The floor must compare the newest
  // profile the installer would use. Accepting the long unusable one would delete the single-device
  // backup of the longer usable profile.
  const r = await renewRig(t, async (rig) => {
    for (const [i, p] of rig.f.profiles.entries()) {
      await fs.writeFile(path.join(rig.f.profileDir, `fresh-${i}.mobileprovision`), JSON.stringify({
        ...p, ExpirationDate: new Date((rig.f.ends - 600) * 1000).toISOString(),
      }));
      await fs.writeFile(path.join(rig.f.profileDir, `long-unusable-${i}.mobileprovision`), JSON.stringify({
        ...p,
        Entitlements: { ...p.Entitlements, 'get-task-allow': false },
        ExpirationDate: new Date((rig.f.ends + 86400) * 1000).toISOString(),
      }));
    }
    return { stdout: 'ok' };
  });
  const originals = {};
  for (const name of ['0.mobileprovision', '1.mobileprovision', '2.mobileprovision']) {
    originals[name] = await fs.readFile(path.join(r.f.profileDir, name), 'utf8');
  }
  const outcome = await r.renewer.renew(new AbortController().signal, { udid: IPAD });
  assert.equal(r.xcode.length, 1);
  assert.equal(outcome.state, 'failed');
  for (const [name, body] of Object.entries(originals)) {
    assert.equal(await fs.readFile(path.join(r.f.profileDir, name), 'utf8'), body, name);
  }
  assert.deepEqual(await r.leftovers(), []);
});


test('a malformed TwinDesk profile is one typed error for the installer and the renewal floor', async (t) => {
  // The documented shapes only (mac/ios-profile-facts.js): a nested device entry is never
  // stringified, keychain-access-groups is a string array, and both team fields must exist
  // and be non-blank.
  const malformed = {
    'a nested device entry': { reason: 'non-string-device-entry', patch: (p) => ({ ...p, ProvisionedDevices: [[IPAD]] }) },
    'a bare keychain group': { reason: 'keychain-access-groups',
      patch: (p) => ({ ...p, Entitlements: { ...p.Entitlements, 'keychain-access-groups': `${TEAM}.*` } }) },
    'a missing TeamIdentifier': { reason: 'team-identifier', patch: ({ TeamIdentifier, ...p }) => p },
    'a missing entitlement team identifier': { reason: 'team-identifier', patch: (p) => {
      const { 'com.apple.developer.team-identifier': _, ...entitlements } = p.Entitlements;
      return { ...p, Entitlements: entitlements };
    } },
    'a blank TeamIdentifier entry': { reason: 'team-identifier', patch: (p) => ({ ...p, TeamIdentifier: [''] }) },
    'a whitespace TeamIdentifier entry': { reason: 'team-identifier', patch: (p) => ({ ...p, TeamIdentifier: ['   '] }) },
    'a blank TeamIdentifier entry beside the real team': { reason: 'team-identifier',
      patch: (p) => ({ ...p, TeamIdentifier: ['', TEAM] }) },
    'an empty TeamIdentifier': { reason: 'team-identifier', patch: (p) => ({ ...p, TeamIdentifier: [] }) },
    'a blank entitlement team identifier': { reason: 'team-identifier', patch: (p) =>
      ({ ...p, Entitlements: { ...p.Entitlements, 'com.apple.developer.team-identifier': '  ' } }) },
  };
  for (const [name, { reason, patch }] of Object.entries(malformed)) {
    // Installer selection: the typed error, never a silent skip, and nothing signed or installed.
    const f = await fixture(t);
    const own = JSON.parse(await fs.readFile(path.join(f.profileDir, '0.mobileprovision'), 'utf8'));
    await fs.writeFile(path.join(f.profileDir, 'malformed.mobileprovision'), JSON.stringify(patch(own)));
    const before = f.calls.length;
    await assert.rejects(f.developer.install(target, new AbortController().signal), (error) => {
      assert.equal(error.kind, 'profile', name);
      assert.equal(error.reason, reason, name);
      assert.ok(error.message, name);
      return true;
    });
    assert.ok(!f.calls.slice(before).some((call) => call[0] === '/usr/bin/codesign' || call[3] === 'install'), name);

    // Floor and inspection: the same typed error aborts the renewal before any backup or
    // xcodebuild, and its clear message is the one logged.
    const r = await renewRig(t, () => assert.fail('xcodebuild must not run on malformed facts'));
    const another = JSON.parse(await fs.readFile(path.join(r.f.profileDir, '0.mobileprovision'), 'utf8'));
    await fs.writeFile(path.join(r.f.profileDir, 'malformed.mobileprovision'), JSON.stringify(patch(another)));
    const logs = r.logs;
    await assert.rejects(r.renewer.renew(new AbortController().signal, { udid: IPAD }), (error) => {
      assert.equal(error.kind, 'profile', name);
      assert.equal(error.reason, reason, name);
      assert.ok(logs.some((line) => line.includes(error.message)), `${name}: ${error.message} is logged`);
      return true;
    });
    assert.equal(r.xcode.length, 0, name);
    assert.deepEqual(await r.names(), [...r.original, 'malformed.mobileprovision'].sort(), `${name}: nothing moved`);
    assert.deepEqual(await r.leftovers(), [], name);
  }

  // A well-formed profile of another app or team is still skipped, not an error.
  const f = await fixture(t);
  const own = JSON.parse(await fs.readFile(path.join(f.profileDir, '0.mobileprovision'), 'utf8'));
  await fs.writeFile(path.join(f.profileDir, 'foreign.mobileprovision'), JSON.stringify({
    ...own, Entitlements: { ...own.Entitlements, 'application-identifier': 'OTHERTEAM1.com.example.other' },
  }));
  await fs.writeFile(path.join(f.profileDir, 'foreign-team.mobileprovision'), JSON.stringify({
    ...own, Entitlements: { ...own.Entitlements, 'com.apple.developer.team-identifier': 'OTHERTEAM1' },
  }));
  assert.ok(await f.developer.install(target, new AbortController().signal));
});

test('an unreadable unrelated profile in a mixed store is skipped before it can be attributed', async (t) => {
  // ffdab699 skipped a profile security could not decode. It is not attributable, so it must not
  // become a typed rejection of the TwinDesk profiles beside it. The diagnostic is a fixed sentence:
  // no path, file name, or profile bytes.
  const { SKIPPED_UNREADABLE } = require('../ios-profile-facts.js');
  const token = 'PROFILETOKEN7c2e';
  const diagnostics = [];
  t.mock.method(console, 'error', (...args) => {
    diagnostics.push(args.map((part) => String(part)).join(' '));
  });
  const privateLine = (line) => line.includes(token) || line.includes('/') || line !== SKIPPED_UNREADABLE;

  const f = await fixture(t);
  const unreadable = path.join(f.profileDir, `${token}.mobileprovision`);
  await fs.writeFile(unreadable, `not-a-profile ${token}`);
  const denied = path.join(f.profileDir, `${token}-denied.mobileprovision`);
  await fs.writeFile(denied, token);
  const read = fs.readFile;
  t.mock.method(fs, 'readFile', async (file, ...args) => {
    if (file === denied) throw Object.assign(new Error(token), { code: 'EACCES' });
    return read(file, ...args);
  });
  f.unreadableCms = async (file) => (await fs.readFile(file, 'utf8')).includes(token);
  const receipt = await f.developer.install(target, new AbortController().signal);
  assert.equal(receipt.expires, f.ends);
  assert.ok(f.calls.some((call) => call[0] === '/usr/bin/codesign'));
  assert.equal(diagnostics.filter((line) => line === SKIPPED_UNREADABLE).length, 2);
  assert.ok(diagnostics.filter((line) => line.includes('unreadable') || line.includes('Skipped') || line.includes(token)).every((line) => !privateLine(line)));

  const r = await renewRig(t, async (rig) => {
    await rig.fresh();
    return { stdout: 'ok' };
  });
  const foreign = path.join(r.f.profileDir, `${token}.mobileprovision`);
  const foreignBytes = `not-a-profile ${token}`;
  await fs.writeFile(foreign, foreignBytes);
  r.f.unreadableCms = async (file) => (await fs.readFile(file, 'utf8')).includes(token);
  r.kept = [`${token}.mobileprovision`];
  const outcome = await r.renewer.renew(new AbortController().signal, { udid: IPAD });
  assert.equal(outcome.state, 'current');
  assert.equal(r.xcode.length, 1);
  assert.equal(await fs.readFile(foreign, 'utf8'), foreignBytes);
  assert.ok(r.logs.includes(SKIPPED_UNREADABLE));
  assert.ok(r.logs.every((line) => !line.includes(token) && !line.includes(foreign)));
  assert.ok(r.logs.filter((line) => line === SKIPPED_UNREADABLE).every((line) => !line.includes('/')));
});


test('a backup that cannot be restored is kept and recovered by the next run; one renewal at a time', async (t) => {
  const fsp = require('node:fs/promises');
  const r = await renewRig(t, async () => { throw Object.assign(new Error('Command failed'), { code: 65 }); });
  const link = t.mock.method(fsp, 'link', async () => { throw Object.assign(new Error('EIO'), { code: 'EIO' }); });
  const failure = await r.renewer.renew(new AbortController().signal, { udid: IPAD });
  assert.ok(failure.restoreFailed && failure.state === 'failed');
  const guarded = create({ exec: r.f.exec, ipa: r.f.ipa, tmp: r.f.temp, profileDirs: [r.f.profileDir], renewer: { renew: async () => failure } });
  await assert.rejects(guarded.install(target, new AbortController().signal, { force: true }), { kind: 'xcode' });
  assert.ok(!r.f.calls.some((c) => c[0] === '/usr/bin/codesign' || c[3] === 'install'));
  const kept = (await r.leftovers()).filter((n) => n.startsWith('.twindesk-profile-backup-'));
  assert.equal(kept.length, 1, 'the backup is preserved');
  assert.equal((await fs.readdir(path.join(r.f.temp, kept[0]))).length, 4);
  assert.ok(r.logs.some((l) => /kept in/.test(l)));
  link.mock.restore();
  // The next run puts them back first (then Xcode fails again and they are restored again).
  assert.equal((await r.renewer.renew(new AbortController().signal, { udid: IPAD })).state, 'failed');
  assert.deepEqual(await r.names(), r.original);
  assert.deepEqual(await r.leftovers(), []);

  // A live lock: no run. A lock left by a dead process: taken over.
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
  const reads = decodes();
  f.developer.forget(IPHONE);
  await f.developer.profileExpiry(IPAD);
  assert.equal(decodes(), reads, 'forgetting another device preserves the cached profile facts');
  f.developer.forget(IPAD.toLowerCase());
  await f.developer.profileExpiry(IPAD);
  assert.equal(decodes(), reads + 3, 'forgetting this device invalidates just its cached facts');
});

// A decode gate: cms calls after `after` completed ones wait until release(), so a test can act
// while a lookup is in flight. `reached` resolves when the first call is held.
function decodeGate(f, after = 0) {
  let seen = 0;
  let release;
  let reached;
  const blocked = new Promise((resolve) => { release = resolve; });
  const held = new Promise((resolve) => { reached = resolve; });
  const base = f.exec;
  return {
    reached: held,
    release: () => release(),
    exec: async (file, args, options) => {
      if (file === '/usr/bin/security' && args[0] === 'cms') {
        seen++;
        if (seen > after) { reached(); await blocked; }
      }
      options?.signal?.throwIfAborted();
      return base(file, args, options);
    },
  };
}

test('profileExpiry: concurrent lookups for the same device decode each profile once', async (t) => {
  const f = await fixture(t);
  const decodes = () => f.calls.filter((c) => c[0] === '/usr/bin/security' && c[1] === 'cms').length;
  const [ipad, spelled] = await Promise.all([
    f.developer.profileExpiry(IPAD),
    f.developer.profileExpiry(IPAD.toLowerCase()),
  ]);
  assert.equal(ipad, f.ends);
  assert.equal(spelled, f.ends, 'the same exact device in another spelling shares the lookup');
  assert.equal(decodes(), 3, 'one decode per profile, not one set per caller');
  assert.equal(await f.developer.profileExpiry(IPAD), f.ends);
  assert.equal(decodes(), 3, 'the shared result is remembered');
});

test('profileExpiry: concurrent lookups for different devices do not share work', async (t) => {
  const f = await fixture(t);
  const decodes = () => f.calls.filter((c) => c[0] === '/usr/bin/security' && c[1] === 'cms').length;
  const [ipad, iphone] = await Promise.all([
    f.developer.profileExpiry(IPAD),
    f.developer.profileExpiry(IPHONE),
  ]);
  assert.equal(ipad, f.ends);
  assert.equal(iphone, 0, 'the iPhone has no profiles of its own');
  assert.equal(decodes(), 6, 'each exact device keeps its own lookup');
});

test('profileExpiry: aborting one caller cancels only that wait, not the shared decode', async (t) => {
  const f = await fixture(t);
  const gate = decodeGate(f, 1);
  const developer = create({ exec: gate.exec, ipa: f.ipa, tmp: f.temp, profileDirs: [f.profileDir] });
  const decodes = () => f.calls.filter((c) => c[0] === '/usr/bin/security' && c[1] === 'cms').length;
  const first = new AbortController();
  const second = new AbortController();
  const aborted = developer.profileExpiry(IPAD, first.signal);
  const kept = developer.profileExpiry(IPAD, second.signal);
  await gate.reached;
  first.abort();
  gate.release();
  await assert.rejects(aborted, { name: 'AbortError' });
  assert.equal(await kept, f.ends, 'the other caller still gets the exact device result');
  assert.equal(decodes(), 3, 'the shared decode finished once, not restarted');
});

test('profileExpiry: forgetting a device during a lookup starts a fresh one and remembers only that', async (t) => {
  const f = await fixture(t);
  const gate = decodeGate(f);
  const developer = create({ exec: gate.exec, ipa: f.ipa, tmp: f.temp, profileDirs: [f.profileDir] });
  const decodes = () => f.calls.filter((c) => c[0] === '/usr/bin/security' && c[1] === 'cms').length;
  const first = developer.profileExpiry(IPAD);
  await gate.reached;
  developer.forget(IPAD);
  const second = developer.profileExpiry(IPAD);
  gate.release();
  assert.equal(await first, f.ends);
  assert.equal(await second, f.ends);
  assert.equal(decodes(), 6, 'the invalidated lookup did not serve the fresh one');
  assert.equal(await developer.profileExpiry(IPAD), f.ends);
  assert.equal(decodes(), 6, 'the fresh result is the remembered one');
});

// Resolves once a second lookup of one directory has statted every profile. The first lookup's
// three stats happen before its decode starts, so the sixth stat is the second lookup's last one;
// after it that lookup reaches the in-flight join without another await.
function afterSecondLookupStats(t) {
  const realStat = fs.stat;
  let stats = 0;
  let done;
  const reached = new Promise((resolve) => { done = resolve; });
  t.mock.method(fs, 'stat', async (...args) => {
    const value = await realStat(...args);
    if (++stats === 6) done();
    return value;
  });
  return reached;
}

test('profileExpiry: a forget before registration keeps the next lookup from joining or remembering the old decode', async (t) => {
  const f = await fixture(t);
  let cms = 0;
  let releaseCms;
  let cmsReached;
  const cmsHeld = new Promise((resolve) => { releaseCms = resolve; });
  const atCms = new Promise((resolve) => { cmsReached = resolve; });
  const exec = async (file, args, options) => {
    if (file === '/usr/bin/security' && args[0] === 'cms') {
      cms++;
      if (cms === 1) { cmsReached(); await cmsHeld; throw Object.assign(new Error('transient cms failure'), { code: 1 }); }
    }
    return f.exec(file, args, options);
  };
  const secondStatted = afterSecondLookupStats(t);
  const developer = create({ exec, ipa: f.ipa, tmp: f.temp, profileDirs: [f.profileDir] });
  const first = developer.profileExpiry(IPAD);
  developer.forget(IPAD); // while the first lookup is suspended in readdir, before it registers
  await atCms;
  const second = developer.profileExpiry(IPAD);
  await secondStatted;
  await next(); // let the second lookup take (or miss) the in-flight entry before it can settle
  releaseCms();
  assert.equal(await first, 0, 'the forgotten lookup keeps its own transient failure');
  assert.equal(await second, f.ends, 'the next lookup neither joined nor remembered it');
  assert.equal(await developer.profileExpiry(IPAD), f.ends, 'the failure cached no zero for the device');
  assert.equal(cms, 6, 'one failed set for the old lookup and one full set for the fresh one');
});

test('profileExpiry: a lookup that registers after forget cannot replace the fresh decode, and a stale failure is never remembered', async (t) => {
  const f = await fixture(t);
  let decodes = 0;
  const realMkdtemp = fs.mkdtemp;
  t.mock.method(fs, 'mkdtemp', (...args) => { decodes++; return realMkdtemp(...args); });
  let cms = 0;
  let releaseFresh;
  let freshReached;
  const freshHeld = new Promise((resolve) => { releaseFresh = resolve; });
  const atFresh = new Promise((resolve) => { freshReached = resolve; });
  let fresh = false;
  const exec = async (file, args, options) => {
    if (file === '/usr/bin/security' && args[0] === 'cms') {
      cms++;
      if (cms === 1) { freshReached(); await freshHeld; }
      else if (!fresh) throw Object.assign(new Error('transient cms failure'), { code: 1 });
    }
    return f.exec(file, args, options);
  };
  // A's first listing is held, so a forget can land before A registers its in-flight entry.
  const realReaddir = fs.readdir;
  let listings = 0;
  let releaseA;
  let aReached;
  const aHeld = new Promise((resolve) => { releaseA = resolve; });
  const atA = new Promise((resolve) => { aReached = resolve; });
  t.mock.method(fs, 'readdir', async (...args) => {
    if (++listings === 1) { aReached(); await aHeld; }
    return realReaddir(...args);
  });
  // The ninth stat is C's last, after B's three and A's three.
  const realStat = fs.stat;
  let stats = 0;
  let ninth;
  const atNinth = new Promise((resolve) => { ninth = resolve; });
  t.mock.method(fs, 'stat', async (...args) => {
    const value = await realStat(...args);
    if (++stats === 9) ninth();
    return value;
  });
  const developer = create({ exec, ipa: f.ipa, tmp: f.temp, profileDirs: [f.profileDir] });
  const a = developer.profileExpiry(IPAD);
  await atA;
  developer.forget(IPAD); // while A is suspended in readdir, before it registers
  const b = developer.profileExpiry(IPAD); // the fresh generation's decode
  await atFresh; // B has registered and is held
  releaseA(); // A now registers under the retired generation
  assert.equal(await a, 0, 'the retired lookup keeps its own transient failure');
  const c = developer.profileExpiry(IPAD);
  await atNinth; // C has read the listing and is about to choose a decode
  await next();
  const started = decodes;
  fresh = true;
  releaseFresh();
  assert.equal(started, 2, 'C joined the fresh decode instead of starting a third');
  assert.equal(await b, f.ends);
  assert.equal(await c, f.ends, 'the fresh decode’s result is not poisoned by a stale failure');
  assert.equal(await developer.profileExpiry(IPAD), f.ends, 'the fresh result is remembered');
});

test('profileExpiry: a decode that settles after its map was retired leaves the newer decode in place', async (t) => {
  const f = await fixture(t);
  let decodes = 0;
  const realMkdtemp = fs.mkdtemp;
  t.mock.method(fs, 'mkdtemp', (...args) => { decodes++; return realMkdtemp(...args); });
  let cms = 0;
  let releaseA, reachedA, releaseB, reachedB;
  const aHeld = new Promise((resolve) => { releaseA = resolve; });
  const atA = new Promise((resolve) => { reachedA = resolve; });
  const bHeld = new Promise((resolve) => { releaseB = resolve; });
  const atB = new Promise((resolve) => { reachedB = resolve; });
  const exec = async (file, args, options) => {
    if (file === '/usr/bin/security' && args[0] === 'cms') {
      cms++;
      if (cms === 1) { reachedA(); await aHeld; }
      else if (cms === 2) { reachedB(); await bHeld; }
    }
    return f.exec(file, args, options);
  };
  // Hold A's expiry cleanup: A's abort removes its entry at once, but its decode settles only
  // after this cleanup, so the settle lands once B has already registered a new map.
  let releaseCleanup, reachedCleanup, cleaned;
  const cleanupHeld = new Promise((resolve) => { releaseCleanup = resolve; });
  const atCleanup = new Promise((resolve) => { reachedCleanup = resolve; });
  const atCleaned = new Promise((resolve) => { cleaned = resolve; });
  const realRm = fs.rm;
  t.mock.method(fs, 'rm', async (target, options) => {
    if (String(target).includes('twindesk-ios-expiry-')) {
      reachedCleanup();
      await cleanupHeld;
      const result = await realRm(target, options);
      cleaned();
      return result;
    }
    return realRm(target, options);
  });
  // The ninth stat is C's last, so after it C reaches its join decision without another await.
  const realStat = fs.stat;
  let stats = 0;
  let ninth;
  const atNinth = new Promise((resolve) => { ninth = resolve; });
  t.mock.method(fs, 'stat', async (...args) => {
    const value = await realStat(...args);
    if (++stats === 9) ninth();
    return value;
  });
  const developer = create({ exec, ipa: f.ipa, tmp: f.temp, profileDirs: [f.profileDir] });
  const abort = new AbortController();
  const a = developer.profileExpiry(IPAD, abort.signal);
  const aRejected = assert.rejects(a, { name: 'AbortError' });
  await atA;
  abort.abort(); // A is the only waiter: its entry goes now, its decode keeps running
  releaseA();
  await atCleanup;
  const b = developer.profileExpiry(IPAD); // the same generation, a fresh map
  await atB;
  releaseCleanup(); // A settles now, after B registered
  await atCleaned;
  await next(); // A's settle has run
  const c = developer.profileExpiry(IPAD);
  await atNinth;
  await next();
  assert.equal(decodes, 2, 'C joined B instead of starting a third decode');
  releaseB();
  await aRejected;
  assert.equal(await b, f.ends);
  assert.equal(await c, f.ends, 'B’s one decode serves C too');
  assert.equal(await developer.profileExpiry(IPAD), f.ends);
  assert.equal(decodes, 2, 'the shared result is remembered');
});

test('profileExpiry: a shared decode that crosses the profile expiry returns zero, never a past date', async (t) => {
  const f = await fixture(t);
  let clock = Date.now();
  t.mock.method(Date, 'now', () => clock);
  const gate = decodeGate(f, 1);
  const secondStatted = afterSecondLookupStats(t);
  const developer = create({ exec: gate.exec, ipa: f.ipa, tmp: f.temp, profileDirs: [f.profileDir] });
  const first = developer.profileExpiry(IPAD);
  await gate.reached;
  clock = (f.ends + 1) * 1000; // the timestamp the one shared decode will return has now passed
  const late = developer.profileExpiry(IPAD);
  await secondStatted;
  await next(); // let the late lookup join the shared decode before it can settle
  gate.release();
  assert.equal(await first, 0, 'the shared timestamp had already passed when it arrived');
  assert.equal(await late, 0, 'a late caller is never handed an expired timestamp');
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
  assert.deepEqual({ ...installs[0], onRenewal: undefined }, { udid: IPAD, minExpiry: 0, requireNewer: true, keepNewerInstalled: true, renewWithin: 3 * 86400, force: false, onRenewal: undefined });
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

  // Guards: mode, auto, the individual switch and explicit membership.
  for (const [patch, why] of [[{ auto: false }, 'auto off'], [{ deviceAuto: { [IPAD]: false } }, 'paused for this device'],
    [{ mode: 'apple' }, 'Apple ID mode'], [{ localDevices: {}, localDevice: IPHONE }, 'not managed']]) {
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
  cfg = { ...cfg, localInstalls: { [IPAD]: { bundleId: APP, expires: expiry + 30 * 86400 } } };
  assert.equal(await fires(), 0, 'a later receipt wins over the cached profiles');
  assert.equal(lines.at(-1), `[ios-developer] automatic refresh armed for ${IPAD} from install receipt: `
    + 'profiles until 2027-01-02T11:43:35.000Z, due 2026-12-30T11:43:35.000Z (3 days before), retry every 6 h');
  cfg = { ...cfg, localInstalls: { [IPAD]: { bundleId: APP, expires: expiry - 86400, version: '3.2.1' } } };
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
  let cfg = { on: true, mode: 'developer', localDevice: IPAD, auto: true, localInstalls: { [IPAD]: { bundleId: APP, expires: expiry, version: '3.2.1' } } };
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

test('managed roster through the host: live status, independent batch results and target-only removal', async (t) => {
  const host = require('../../shared/iossign-host.js');
  const rig = await renewRig(t, () => assert.fail('a status check cannot run Xcode'));
  const { f } = rig;
  const OFFLINE = '00008112-CCCCCCCCCCCCCCCC';
  const FREE = '00008113-DDDDDDDDDDDDDDDD';
  let paired = [target, { ...target, udid: IPHONE, coreId: 'phone', name: 'Fixture phone', connection: 'usb' },
    { ...target, udid: FREE, coreId: 'available', developerMode: 'off' }];
  const receipt = (udid) => ({ udid, bundleId: APP, version: '3.3.0', build: '96', expires: f.ends });
  const initial = { on: false, mode: 'developer', localDevice: IPAD, auto: false,
    localInstalls: { [IPAD]: receipt(IPAD), [OFFLINE]: receipt(OFFLINE) }, deviceAuto: { [IPAD]: true, [IPHONE]: false },
    appleDevice: IPHONE, alone: IPHONE, device: { peer: IPHONE }, keptFacts: { [IPHONE]: { signedIn: true } }, keptHash: { [IPHONE]: 'fixture' } };
  const settings = path.join(f.temp, 'ios-signing.json');
  await fs.writeFile(settings, JSON.stringify(initial));
  const cache = path.join(f.temp, 'ios-ipas', IPHONE);
  await fs.mkdir(cache, { recursive: true });
  const preserved = [path.join(cache, 'TwinDesk.ipa'), path.join(f.temp, 'ios-signing.bin')];
  for (const file of preserved) await fs.writeFile(file, 'fixture');
  const protectedFiles = [...preserved, f.ipa, ...f.profiles.map((_, i) => path.join(f.profileDir, i + '.mobileprovision'))];
  const snapshot = () => Promise.all(protectedFiles.map((file) => fs.readFile(file)));
  const bytes = await snapshot();
  const power = new EventEmitter();
  const win = Object.assign(new EventEmitter(), { visible: true, webContents: new EventEmitter(), isMinimized: () => false,
    isDestroyed: () => false, isVisible() { return this.visible; } });
  let listFails = false, appsFail = false, build = '96', accountChange, passes = 0;
  let observedPrefs;
  const changedPrefs = new Promise((resolve) => { observedPrefs = resolve; });
  const jobs = [];
  const developer = { ...f.developer, list: async () => { passes++; if (listFails) throw Error('fixture unavailable'); return paired; },
    apps: async () => { if (appsFail) throw Error('fixture locked'); return { bundleIdentifier: APP, version: '3.3.0', bundleVersion: build }; },
    install: (d, signal, options) => new Promise((resolve, reject) => jobs.push({ udid: d.udid, signal, options, resolve, reject })),
    accountStatus: rig.renewer.accountStatus, watchAccount: (changed) => {
      accountChange = changed;
      const stop = rig.renewer.watchAccount(() => { observedPrefs(); changed(); });
      return () => { stop(); accountChange = null; };
    } };
  const sign = host.create({ app: { getPath: () => f.temp }, link: new EventEmitter(), developer, powerMonitor: power, onChange() {},
    safeStorage: { isEncryptionAvailable: () => assert.fail('Developer Mode opened the vault') } });
  // Even on a checkout with a built helper, inventory and device operations stay in the fixture.
  sign._once = async () => null;
  sign.watchMs = 30;
  f.service = sign;
  const settle = async () => { await next(); while (sign.scanTask) await sign.scanTask; };
  const row = (id) => sign.view.devices.find((d) => d.udid === id);
  const dialog = (response) => ({ showMessageBox: async (owner, options) => {
    assert.equal(owner, win); assert.equal(options.cancelId, 0); assert.equal(options.defaultId, 0);
    return { response };
  } });
  host.watchWindow(sign, win);
  sign.set({ on: true });
  await settle();
  assert.equal(row(OFFLINE).connection, 'offline');
  assert.equal(row(OFFLINE).developerMode, 'unknown');
  assert.equal(row(OFFLINE).appState, 'unknown');
  assert.equal(row(OFFLINE).recordedBuild, '96');
  assert.equal(row(FREE).managed, false);
  assert.equal(row(FREE).developerMode, 'off');
  assert.equal(row(IPAD).installedBuild, '96');
  assert.equal(sign.view.devices.length, 4);
  host.act(sign, null, { a: 'addDeveloper', udid: IPHONE });
  await settle();
  assert.deepEqual(sign.cfg().localInstalls[IPAD], initial.localInstalls[IPAD]);
  assert.equal(sign.cfg().deviceAuto[IPAD], true);
  await host.act(sign, dialog(0), { a: 'removeDeveloper', udid: IPHONE }, win);
  assert.equal(row(IPHONE).managed, true);

  // Two managed targets. Focus is independent of the ongoing job, and a duplicate shares its promise.
  sign.removeDeveloper(OFFLINE);
  await settle();
  const batch = sign.refreshAllDeveloper();
  assert.equal(sign.refreshAllDeveloper(), batch, 'Refresh All reuses the active batch');
  const duplicate = sign.installDeveloper(IPHONE);
  assert.equal(duplicate, sign.installDeveloper(IPHONE));
  host.act(sign, null, { a: 'focusDeveloper', udid: IPHONE });
  assert.deepEqual(jobs.map((j) => j.udid), [IPAD]);
  assert.ok(!jobs[0].signal.aborted && row(IPHONE).queued);
  const warning = require('../ios-provision-profiles.js').SIGN_IN;
  await fs.writeFile(rig.prefs, '{}'); // Xcode can remove the team key on sign-out.
  jobs[0].options.onRenewal({ state: 'account', message: warning });
  jobs[0].reject(Object.assign(Error(warning), { kind: 'xcode' }));
  await next();
  assert.deepEqual(jobs.map((j) => j.udid), [IPAD, IPHONE]);
  jobs[1].resolve(receipt(IPHONE));
  await batch; await duplicate; await settle();
  assert.deepEqual(sign.view.batch.map((i) => i.status), ['failed', 'done']);
  assert.equal(row(IPAD).result.error.message, warning);
  assert.equal(sign.view.accountStatus, 'signedOut');
  assert.deepEqual(sign.cfg().localInstalls[IPHONE], receipt(IPHONE));
  host.act(sign, null, { a: 'watch', on: true }); await settle();
  assert.ok(sign.watchTimer && accountChange);
  // Let watchFile establish its initial stat for the synthetic preferences file.
  await new Promise((r) => setTimeout(r, 30));
  await fs.writeFile(rig.prefs, JSON.stringify({ IDEProvisioningTeamByIdentifier: { example: [{ teamID: TEAM }] } }));
  f.valid = '';
  accountChange(); await settle();
  assert.equal(sign.view.accountStatus, 'noIdentity');
  assert.equal(row(IPAD).result.error.message, warning);
  f.valid = valid;
  accountChange(); await settle();
  const timeout = AbortSignal.timeout(5000);
  sign.watchTimer.ref();
  await Promise.race([changedPrefs, new Promise((_, reject) => timeout.addEventListener('abort', () => reject(timeout.reason), { once: true }))]);
  await settle();
  assert.equal(sign.view.accountStatus, 'ready');
  assert.equal(sign.renewals.has(IPAD), false);
  assert.equal(row(IPAD).result, undefined);
  assert.deepEqual(row(IPHONE).result.done, receipt(IPHONE));

  listFails = true; power.emit('resume'); await settle();
  assert.ok(sign.view.devices.every((d) => d.managed && d.connection === 'unknown' && d.developerMode === 'unknown' && d.appState === 'unknown'));
  listFails = false; appsFail = true; win.emit('focus'); await settle();
  assert.equal(row(IPAD).recordedBuild, '96');
  assert.equal(row(IPAD).appState, 'unknown');
  appsFail = false; build = '97';
  paired = paired.map((d) => d.udid === IPHONE ? { ...d, developerMode: 'unknown' } : d);
  power.emit('unlock-screen'); await settle();
  assert.equal(row(IPAD).installedBuild, '97');
  assert.equal(row(IPAD).recordedExpiry, 0, 'confirmed build change retires its stale receipt');
  assert.equal(row(IPHONE).developerMode, 'unknown');
  paired = paired.map((d) => d.udid === IPHONE ? { ...d, developerMode: 'on' } : d);
  // A timer tick without a button press updates status.
  await new Promise((resolve) => sign.once('change', resolve));
  assert.equal(row(IPHONE).developerMode, 'on');
  win.visible = false; win.emit('hide'); assert.equal(sign.watchTimer, null); assert.equal(accountChange, null);
  const hiddenPasses = passes;
  await new Promise((r) => setTimeout(r, 75));
  assert.equal(passes, hiddenPasses);
  win.visible = true; win.emit('restore'); await settle(); assert.ok(sign.watchTimer);
  win.visible = false; win.emit('minimize'); assert.equal(sign.watchTimer, null);
  win.visible = true; win.emit('show'); await settle(); assert.ok(sign.watchTimer);
  host.act(sign, null, { a: 'watch', on: false }); assert.equal(sign.watchTimer, null);
  host.act(sign, null, { a: 'watch', on: true }); await settle();
  const ipadBefore = { ...row(IPAD) };
  await host.act(sign, dialog(1), { a: 'removeDeveloper', udid: IPHONE }, win); await settle();
  assert.equal(row(IPHONE).managed, false);
  assert.equal(sign.cfg().localInstalls[IPHONE], undefined);
  assert.equal(sign.results.has('true:' + IPHONE), false);
  assert.equal(sign.tried.has('developer ' + IPHONE), false);
  for (const field of ['appleDevice', 'alone', 'device', 'keptFacts', 'keptHash', 'deviceAuto']) assert.deepEqual(sign.cfg()[field], initial[field]);
  assert.deepEqual(await snapshot(), bytes);
  assert.deepEqual(row(IPAD), ipadBefore);
  host.act(sign, null, { a: 'addDeveloper', udid: IPHONE }); await settle();
  assert.equal(row(IPHONE).managed, true);
  assert.equal(row(IPHONE).recordedExpiry, 0);
  assert.equal(sign.cfg().localInstalls[IPHONE], undefined);
  sign.set({ on: false }); await settle(); assert.equal(sign.watchTimer, null);
  sign.close();
  assert.equal(power.listenerCount('resume') + power.listenerCount('unlock-screen'), 0);
  assert.equal(sign.timer, null);
});

test('late inventory, active jobs and queued work cannot cross removal, re-add or replacement', async (t) => {
  const phone = { ...target, udid: IPHONE, coreId: 'phone', connection: 'usb' };
  let paired = [target, phone];
  const pending = [];
  let pendingApps, waitForApps, pendingExpiry;
  const forgets = [];
  const developer = { bundled: () => true, list: async () => paired, forget: (id) => forgets.push(id),
    apps: async (d) => {
      if (waitForApps && d.udid === IPAD) return new Promise((resolve) => { pendingApps = resolve; });
      return { bundleIdentifier: APP, version: '2' };
    },
    profileExpiry: async (id) => id === IPAD && pendingExpiry === true
      ? new Promise((resolve) => { pendingExpiry = resolve; }) : 0,
    install: (d, signal, options) => new Promise((resolve) => pending.push({ id: d.udid, signal, resolve, options })) };
  let cfg = { mode: 'developer', on: false, auto: false, localDevice: IPAD };
  const sign = new IosSign({ developer, link: new EventEmitter(), cfg: () => cfg, setCfg: (patch) => { cfg = { ...cfg, ...patch }; } });
  t.after(() => sign.close());
  cfg.on = true;
  const settle = async () => { await next(); while (sign.scanTask) await sign.scanTask; };
  await sign.look(); sign.addDeveloper(IPHONE); await settle();
  const receipt = (id) => ({ udid: id, version: '2', bundleId: APP, expires: Math.floor(Date.now() / 1000) + 864000 });
  const row = (id) => sign.view.devices.find((d) => d.udid === id);
  waitForApps = true;
  const scan = sign.look(); await next(); assert.equal(typeof pendingApps, 'function');
  sign.removeDeveloper(IPAD); sign.addDeveloper(IPAD);
  waitForApps = false; pendingApps({ bundleIdentifier: APP, version: 'old' }); await scan; await settle();
  assert.equal(row(IPAD).installedVersion, '2');
  pendingExpiry = true; const old = sign.look(); await next(); assert.equal(typeof pendingExpiry, 'function');
  sign.removeDeveloper(IPAD); sign.addDeveloper(IPAD); pendingExpiry(receipt(IPAD).expires); await old; await settle();
  assert.equal(sign.localArm[IPAD], undefined);

  const first = sign.installDeveloper(IPAD);
  const queued = sign.installDeveloper(IPHONE);
  sign.removeDeveloper(IPHONE); assert.equal(await queued, null);
  assert.equal(pending[0].signal.aborted, false);
  sign.addDeveloper(IPHONE); await settle();
  const second = sign.installDeveloper(IPHONE);
  sign.removeDeveloper(IPAD); sign.addDeveloper(IPAD);
  assert.equal(pending[0].signal.aborted, true);
  pending[0].options.onRenewal({ state: 'account', message: 'late' });
  pending[0].resolve(receipt(IPAD)); assert.equal(await first, null); await next();
  assert.deepEqual(pending.map((j) => j.id), [IPAD, IPHONE]);
  assert.equal(cfg.localInstalls[IPAD], undefined); assert.equal(row(IPAD).result, undefined);
  assert.equal(sign.renewals.has(IPAD), false);
  pending[1].resolve(receipt(IPHONE)); await second; await settle();
  assert.deepEqual(cfg.localInstalls[IPHONE], receipt(IPHONE));

  const replaced = sign.installDeveloper(IPAD);
  const staleQueue = sign.installDeveloper(IPHONE);
  paired = paired.map((d) => ({ ...d, coreId: d.coreId + '-new' }));
  await sign.look(); assert.equal(pending[2].signal.aborted, true);
  assert.equal(await staleQueue, null);
  pending[2].resolve(receipt(IPAD)); assert.equal(await replaced, null); await settle();
  assert.equal(cfg.localInstalls[IPAD], undefined);
  assert.deepEqual(pending.map((j) => j.id), [IPAD, IPHONE, IPAD]);
  assert.ok(forgets.includes(IPAD) && forgets.includes(IPHONE));
});

test('a command failure keeps one plain cause and withholds credentials, records, and truncation', () => {
  const secret = 'SECRETTOKEN-do-not-leak';
  const cause = 'error: No profiles for io.github.alexfoxtm.twindesk.ios';
  const pathCause = "error: Build input file cannot be found: '/Users/alex/App.swift'.";
  assert.deepEqual(commandLabel('/usr/bin/xcrun', ['devicectl', 'device', 'install', 'app', '--device', 'ID', '/tmp/PlugIns/Broadcast.appex']),
    { executable: 'devicectl', operation: 'device' });
  assert.deepEqual(commandLabel('/usr/bin/xcrun', [`/tmp/${secret}`, '--token', secret]), { executable: 'xcrun', operation: 'run' });
  assert.deepEqual(commandLabel('/usr/bin/codesign', ['--force', '--sign', IDENTITY, `/tmp/${secret}.appex`]), { executable: 'codesign', operation: 'sign' });
  assert.deepEqual(commandLabel('/usr/bin/security', ['cms', '-D', '-i', `/tmp/${secret}`]), { executable: 'security', operation: 'cms' });
  assert.equal(JSON.stringify(commandLabel('/usr/bin/xcrun', ['xcodebuild', '-project', `/tmp/${secret}`])).includes(secret), false);

  const header = `Authorization: Bearer ${secret}\n  ${secret}\n`;
  const structured = `xcodebuild: {"token":"${secret}","detail":"hidden"}\n"quoted":"${secret}"\n{\n  "message": "hidden"\n}\n`;
  const parser = `SyntaxError: Unexpected end of JSON input\nError: ENOENT: no such file or directory, open '/tmp/${secret}'\nCommand line invocation:\n    /usr/bin/xcodebuild -project /tmp/${secret}.appex\n`;
  assert.equal(completeCause(`${header}${structured}${parser}${cause}\n`, false), cause);
  assert.equal(completeCause(pathCause, false), pathCause);
  assert.equal(completeCause(`error: ${'word '.repeat(80)}`, false), '');
  assert.equal(completeCause(`${cause}\n${secret}`, true), '');

  const safe = commandFailure({
    executable: '/usr/bin/xcodebuild', operation: 'build', code: 65, signal: null,
    stderr: `${header}${structured}${parser}`, stdout: `${pathCause}\nignored second line`,
  });
  assert.equal(safe, `xcodebuild build failed (exit 65): ${pathCause}`);
  assert.equal(safe.includes(secret), false);
  assert.equal(commandFailure({
    executable: 'xcodebuild', operation: 'build', code: null, signal: 'SIGTERM',
    stderr: cause, stdout: '',
  }), `xcodebuild build failed (signal SIGTERM): ${cause}`);
  const truncated = commandFailure({
    executable: 'devicectl', operation: 'device', code: null, signal: '',
    stdout: `Authorization: Bearer ${secret}\n${cause}`, stderr: secret, truncated: true,
  });
  assert.equal(truncated, 'devicectl device failed (truncated)');
  const clipped = commandFailure({
    executable: 'xcodebuild', operation: 'build', code: 65,
    stderr: `error: ${'a'.repeat(300)}`, stdout: '',
  });
  assert.equal(clipped, 'xcodebuild build failed (exit 65)');

  const spaced = 'DAWTKNV2 a1b2c3d4e5f6';
  const withheld = (text) => {
    const line = completeCause(text, false);
    assert.equal(line.includes(spaced), false, text);
    assert.equal(line.includes('Authorization'), false, text);
    return line;
  };
  assert.equal(withheld(`Proxy-Authorization: Digest\n  realm="Apple", response="${spaced}"\n`), '');
  assert.equal(withheld(`xcodebuild: Authorization: Bearer\n  ${spaced}\n`), '');
  assert.equal(withheld(`Authorization:\nNegotiate ${spaced}\n`), '');
  assert.equal(withheld(`Authorization:\nBearer part1\n  ${spaced}\n`), '');
  assert.equal(withheld(`<dict>\n  <key>Session</key>\n  <string>\n    ${spaced}\n  </string>\n</dict>\n`), '');
  assert.equal(withheld(`xcodebuild: <plist version="1.0">\n  <string>${spaced}</string>\n</plist>\n`), '');
  assert.equal(withheld(`xcodebuild: "myacinfo": "${spaced}"\n`), '');
  assert.equal(withheld(`kept "session" = "${spaced}";\n`), '');
  assert.equal(withheld(`(\n  "myacinfo" = "${spaced}";\n  ${spaced}\n)\n`), '');
  assert.equal(withheld(`Cookie: myacinfo=${spaced}; Path=/\n`), '');
  assert.equal(withheld(`{"a": "}}}",\n${spaced} more words\n`), '');
  assert.equal(withheld(`{"a": "}}\n${spaced} more words\n}"\n`), '');
  assert.equal(withheld('\u001b[31merror: colored cause\u001b[0m'), '');
  assert.equal(withheld('error: bad\tcause'), '');
  assert.equal(completeCause(`error: fine cause\rAuthorization: Bearer ${spaced}`, false), 'error: fine cause');
  assert.equal(completeCause(`Authorization: Bearer ${spaced}\r\n  ${spaced}\r\n${cause}`, false), cause);
  assert.equal(completeCause('error: missing symbol (TwinDesk)', false), 'error: missing symbol (TwinDesk)');
  assert.equal(completeCause(`{"a": "}}}",\n${spaced} more words\n}\n${cause}`, false), cause);
});

test('Xcode renewal keeps a known missing profile ahead of the build banner in either stream', () => {
  const build = { executable: 'xcodebuild', operation: 'build', code: 65 };
  const banner = '** BUILD FAILED **';
  const project = `/Users/fixture/${'long folder/'.repeat(20)}TwinDeskProvision.xcodeproj`;
  for (const [target, id] of [['App', APP], ['Share', APP + '.share'], ['Broadcast', APP + '.broadcast']]) {
    const reason = `error: No profiles for '${id}' were found`;
    const suffix = ` (in target '${target}' from project 'TwinDeskProvision')`;
    const detail = `: Xcode couldn't find any iOS App Development provisioning profiles matching '${id}'.`;
    const expected = `xcodebuild build failed (exit 65): ${reason}`;
    assert.equal(commandFailure({ ...build, stdout: `${project}: ${reason}${suffix}\n${banner}` }), expected);
    assert.equal(commandFailure({ ...build, stdout: `${project}: ${reason}`, stderr: banner }), expected);
    assert.equal(commandFailure({ ...build, stderr: reason + suffix, stdout: banner }), expected);
    assert.equal(commandFailure({ ...build, stdout: `${project}: ${reason}${detail}${suffix}`, stderr: banner }), expected);
  }
});

test('Xcode renewal keeps ordinary pathless target errors and warnings on either stream', () => {
  const build = { executable: 'xcodebuild', operation: 'build', code: 65 };
  const suffix = " (in target 'App' from project 'TwinDeskProvision')";
  for (const line of [
    "error: Signing for 'App' requires a development team." + suffix,
    'warning: The iOS deployment target is set to 9.0' + suffix,
  ]) {
    const expected = 'xcodebuild build failed (exit 65): ' + line;
    assert.equal(commandFailure({ ...build, stdout: line }), expected);
    assert.equal(commandFailure({ ...build, stderr: line }), expected);
  }
});

test('Xcode renewal prefers a plain stdout error only over the exact build banner', () => {
  const build = { executable: 'xcodebuild', operation: 'build', code: 65, stderr: '** BUILD FAILED **' };
  const head = 'xcodebuild build failed (exit 65): ';
  const signing = "error: Signing for 'App' requires a development team. (in target 'App' from project 'TwinDeskProvision')";
  const fatal = 'fatal error: could not build module';
  for (const stdout of [signing, fatal]) {
    assert.equal(commandFailure({ ...build, stdout }), head + stdout);
  }
  for (const stderr of ['warning: deployment target deprecated', 'error: compilation failed', '** BUILD FAILED ** extra']) {
    assert.equal(commandFailure({ ...build, stderr, stdout: fatal }), head + stderr);
  }
  assert.equal(commandFailure({ ...build, executable: 'codesign', operation: 'sign', stdout: fatal }),
    'codesign sign failed (exit 65): ' + build.stderr);
  for (const stdout of [
    'warning: signing failed', 'error: Cannot open /tmp/private', 'error: Contact private@example.invalid',
    "error: No Account for Team 'ABCDE12345'.", 'error: Account Alice unavailable', 'error: Device Test Tablet unavailable',
    `error: Cannot find ${IPAD}`, 'error: token rejected', "error: No profiles for 'org.private.app' were found",
    `Authorization: Bearer\n  ${fatal}`, `{\n${signing}\n}`, `<dict>\n${fatal}\n</dict>`,
  ]) assert.equal(commandFailure({ ...build, stdout }), head + build.stderr);
  assert.equal(commandFailure({ ...build, stdout: fatal, truncated: true }), 'xcodebuild build failed (exit 65)');
});

test('Xcode renewal withholds untrusted, embedded and incomplete project diagnostics', () => {
  const build = { executable: 'xcodebuild', operation: 'build', code: 65 };
  const head = 'xcodebuild build failed (exit 65)';
  const line = `/tmp/TwinDeskProvision.xcodeproj: error: No profiles for '${APP}' were found`;
  for (const stdout of [
    line.replace('TwinDeskProvision', 'Other'), line.replace(APP, 'private@example.invalid'),
    line + " (in target 'Share' from project 'TwinDeskProvision')",
    line + ': private@example.invalid', line.replace('/tmp/', '/token/'),
    "error: No profiles for 'private@example.invalid' were found (in target 'App' from project 'TwinDeskProvision')",
    `error: No profiles for '${APP}' were found (in target 'Share' from project 'TwinDeskProvision')`,
    "error: Cannot open '/tmp/TwinDeskProvision.xcodeproj' (in target 'App' from project 'TwinDeskProvision')",
    `Authorization: Bearer\n  ${line}`, `{\n${line}\n}`, `<dict>\n${line}\n</dict>`,
  ]) assert.equal(commandFailure({ ...build, stdout }), head);
  assert.equal(commandFailure({ ...build, stdout: line, truncated: true }), head);
  assert.equal(commandFailure({ ...build, stderr: '** BUILD FAILED **', stdout: 'ordinary build output' }),
    head + ': ** BUILD FAILED **');
  assert.equal(commandFailure({ executable: 'codesign', operation: 'sign', code: 1, stderr: line }),
    'codesign sign failed (exit 1)');
});

test('Refresh now skips xcodebuild only inside the recorded check', async (t) => {
  const now = Date.parse('2026-06-01T00:00:00Z');
  t.mock.method(Date, 'now', () => now);
  const r = await renewRig(t, async () => {
    throw Object.assign(new Error('Command failed'), { code: 65, stdout: 'error: No profiles for io.github.alexfoxtm.twindesk.ios' });
  });
  const window = 3 * 86400;
  const later = Math.floor(now / 1000) + 30 * 86400;
  const boundary = Math.floor(now / 1000) + window;
  const writeExpiry = (seconds) => Promise.all(r.f.profiles.map((p, i) => fs.writeFile(
    path.join(r.f.profileDir, `${i}.mobileprovision`),
    JSON.stringify({ ...p, ExpirationDate: new Date(seconds * 1000).toISOString() }))));
  const developer = create({ exec: r.exec, ipa: r.f.ipa, tmp: r.f.temp, profileDirs: [r.f.profileDir], renewer: r.renewer });
  const install = (opts) => developer.install(target, new AbortController().signal, { force: true, renewWithin: window, ...opts });

  await writeExpiry(later);
  let receipt = await install({ minExpiry: later });
  assert.equal(r.xcode.length, 0, 'valid past the window and at the receipt floor');
  assert.equal(receipt.expires, later);
  assert.equal(receipt.renewal.state, 'current');
  assert.ok(!r.logs.some((line) => /backed up|xcodebuild/.test(line)));

  await writeExpiry(boundary);
  await install({ minExpiry: 0 });
  assert.equal(r.xcode.length, 1, 'exactly the configured window still renews');

  await writeExpiry(boundary + 1);
  receipt = await install({ minExpiry: boundary + 1 });
  assert.equal(r.xcode.length, 1, 'one second past the window skips');
  assert.equal(receipt.renewal.state, 'current');

  await assert.rejects(install({ minExpiry: boundary + 2 }), /newer copy/);
  assert.equal(r.xcode.length, 2, 'below the receipt floor still renews');

  await fs.rm(path.join(r.f.profileDir, '2.mobileprovision'));
  await assert.rejects(install({ minExpiry: 0 }));
  assert.equal(r.xcode.length, 3, 'a missing profile continues the renewal');

  const signal = new AbortController().signal;
  await r.renewer.renew(signal, { udid: IPAD });
  assert.equal(r.xcode.length, 4, 'direct renew() has no recorded check');
  r.renewer.setCheck(signal, { validate() { return false; } });
  await r.renewer.renew(signal, { udid: IPAD });
  assert.equal(r.xcode.length, 5, 'a failed check continues');
  r.renewer.clearCheck(signal);
  r.renewer.setCheck(signal, { validate() { throw new Error('unreadable'); } });
  await r.renewer.renew(signal, { udid: IPAD });
  assert.equal(r.xcode.length, 6, 'a thrown check continues');
  const controller = new AbortController();
  r.renewer.setCheck(controller.signal, { validate() { controller.abort(); return true; } });
  await assert.rejects(r.renewer.renew(controller.signal, { udid: IPAD }), { name: 'AbortError' });
  assert.equal(r.xcode.length, 6, 'abort during the check does not build');
  r.renewer.setCheck(signal, { validate() { return true; } });
  assert.equal((await r.renewer.renew(signal, { udid: IPAD })).state, 'current');
  assert.equal(r.xcode.length, 6, 'a passing check does not build');
});

test('cached profiles still name the failed command and a later command is separate', async (t) => {
  const secret = 'SECRETTOKEN-do-not-leak';
  const cause = 'error: No profiles for io.github.alexfoxtm.twindesk.ios';
  const signature = 'error: the signature is invalid';
  const r = await renewRig(t, async () => {
    throw Object.assign(new Error(`Command failed: /usr/bin/xcrun xcodebuild -project /tmp/Broadcast.appex ${secret}`), {
      code: 65,
      stderr: `Authorization: Bearer ${secret}\n  ${secret}\nxcodebuild: {"token":"${secret}"}\nSyntaxError: Unexpected end of JSON input\n`,
      stdout: cause,
    });
  });
  const lines = [];
  const exec = async (file, args, options) => {
    if (file === '/usr/bin/codesign' && args.includes('--sign')) {
      throw Object.assign(new Error(`Command failed: ${args.join(' ')}`), {
        code: 1,
        stderr: `Authorization: Bearer ${secret}\n  ${secret}\n${signature}`,
      });
    }
    return r.exec(file, args, options);
  };
  const developer = create({ exec, ipa: r.f.ipa, tmp: r.f.temp, profileDirs: [r.f.profileDir], renewer: r.renewer });
  let cfg = { mode: 'developer', localDevice: IPAD, on: false, auto: false };
  const sign = new IosSign({ developer, link: new EventEmitter(), log: (line) => lines.push(line), cfg: () => cfg, setCfg: (patch) => { cfg = { ...cfg, ...patch }; }, watchMs: 20 });
  r.f.service = sign;
  cfg.on = true;
  const settle = async () => { while (sign.scanTask) await sign.scanTask; };
  await sign.look();
  assert.equal(await sign.installDeveloper(IPAD), null);
  await settle();
  const xcode = `xcodebuild build failed (exit 65): ${cause}`;
  const codesign = `codesign sign failed (exit 1): ${signature}`;
  assert.equal(sign.view.renewal.command, xcode);
  assert.equal(sign.view.renewal.message, r.renew.FAILED);
  assert.equal(sign.view.last.error.message, codesign);
  const logged = lines.join('\n');
  assert.equal(lines.filter((line) => line.includes(xcode)).length, 1);
  assert.equal(lines.filter((line) => line.includes(codesign)).length, 1);
  assert.equal(logged.includes(secret), false);
  assert.equal(logged.includes('Authorization'), false);
  assert.equal(logged.includes('.appex'), false);
  assert.equal(logged.includes('SyntaxError'), false);
  assert.equal(r.logs.some((line) => line === xcode), true);
  assert.equal(r.logs.some((line) => line.includes(secret)), false);

  const again = [];
  const repeated = 'xcodebuild build failed (exit 65): error: No profiles for io.github.alexfoxtm.twindesk.ios';
  const bare = { bundled: () => true, list: async () => [target], async install(device, signal, opts) {
    opts.onRenewal({ state: 'failed', message: r.renew.FAILED, command: repeated });
    throw Object.assign(new Error(`ENOENT: /tmp/${secret}`), { code: 'ENOENT', command: repeated });
  } };
  let bareCfg = { mode: 'developer', localDevice: IPAD, on: true, auto: false };
  const bareSign = new IosSign({ developer: bare, link: new EventEmitter(), log: (line) => again.push(line), cfg: () => bareCfg, setCfg: (patch) => { bareCfg = { ...bareCfg, ...patch }; }, watchMs: 20 });
  t.after(() => bareSign.close());
  await bareSign.look();
  assert.equal(await bareSign.installDeveloper(IPAD), null);
  assert.equal(again.filter((line) => line.includes(repeated)).length, 1, 'the same failure is not logged twice');
  assert.equal(again.join('\n').includes(secret), false);
  bare.install = async () => { throw Object.assign(new Error(`ENOENT: /tmp/${secret}`), { code: 'ENOENT' }); };
  again.length = 0;
  assert.equal(await bareSign.installDeveloper(IPAD), null);
  assert.equal(bareSign.view.last.error.message, 'Could not prepare or install TwinDesk');
  assert.equal(again.join('\n').includes(secret), false);
});

test('a max-buffer signing failure publishes the tool and status only', async (t) => {
  const f = await fixture(t);
  const secret = 'SECRETTOKEN-do-not-leak';
  const exec = async (file, args, options) => {
    if (file === '/usr/bin/security' && args[0] === 'find-identity') {
      throw Object.assign(new Error(`Command failed: ${args.join(' ')} ${secret}`), {
        code: 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER',
        stdout: `Authorization: Bearer ${secret}\nerror: ${secret}`,
        stderr: secret,
      });
    }
    return f.exec(file, args, options);
  };
  const developer = create({ exec, ipa: f.ipa, tmp: f.temp, profileDirs: [f.profileDir] });
  await assert.rejects(developer.install(target, new AbortController().signal), (error) => {
    assert.equal(error.command, 'security find-identity failed (truncated)');
    return true;
  });
});

test('a signal-terminated codesign failure shows the redacted command only', async (t) => {
  const f = await fixture(t);
  const secret = 'SECRETTOKEN-do-not-leak';
  const argv = `/usr/bin/codesign --force --sign ${IDENTITY} --entitlements /tmp/${secret}.appex`;
  const exec = async (file, args, options) => {
    if (file === '/usr/bin/codesign' && args.includes('--sign')) {
      throw Object.assign(new Error(`Command failed: ${argv}\nAuthorization: Bearer ${secret}`), {
        code: null,
        signal: 'SIGTERM',
        stderr: `Authorization: Bearer ${secret}\n  ${secret}`,
      });
    }
    return f.exec(file, args, options);
  };
  const developer = create({ exec, ipa: f.ipa, tmp: f.temp, profileDirs: [f.profileDir] });
  const lines = [];
  let cfg = { mode: 'developer', localDevice: IPAD, on: false, auto: false };
  const sign = new IosSign({
    developer, link: new EventEmitter(), log: (line) => lines.push(line),
    cfg: () => cfg, setCfg: (patch) => { cfg = { ...cfg, ...patch }; }, watchMs: 20,
  });
  f.service = sign;
  cfg.on = true;
  const settle = async () => { while (sign.scanTask) await sign.scanTask; };
  await sign.look();
  assert.equal(await sign.installDeveloper(IPAD), null);
  await settle();
  const message = sign.view.last.error.message;
  const logged = lines.join('\n');
  assert.equal(message, 'codesign sign failed (signal SIGTERM)');
  assert.equal(logged.includes(message), true);
  for (const leaked of [argv, 'Authorization: Bearer', secret, '.appex', 'Command failed:']) {
    assert.equal(message.includes(leaked), false, leaked);
    assert.equal(logged.includes(leaked), false, leaked);
  }
});

test('a bad device-family inventory uses the product sentence', async (t) => {
  const f = await fixture(t);
  const sentence = 'The bundled TwinDesk app must support iPhone and iPad';
  const secret = 'SECRETTOKEN-do-not-leak';
  const cases = [
    `not-json {"Authorization":"Bearer ${secret}"}`,
    '{"not":"an array"}',
    'null',
    '"1 and 2"',
  ];
  for (const stdout of cases) {
    const exec = async (file, args, options) => {
      if (file === '/usr/bin/plutil' && args[1] === 'UIDeviceFamily') return { stdout };
      return f.exec(file, args, options);
    };
    const developer = create({ exec, ipa: f.ipa, tmp: f.temp, profileDirs: [f.profileDir] });
    const info = await developer.stored();
    assert.equal(info.valid, false, stdout);
    assert.equal(info.error, sentence, stdout);
  }

  const lines = [];
  const exec = async (file, args, options) => {
    if (file === '/usr/bin/plutil' && args[1] === 'UIDeviceFamily') return { stdout: `not-json {"Authorization":"Bearer ${secret}"}` };
    return f.exec(file, args, options);
  };
  const developer = create({ exec, ipa: f.ipa, tmp: f.temp, profileDirs: [f.profileDir] });
  let cfg = { mode: 'developer', localDevice: IPAD, on: false, auto: false };
  const sign = new IosSign({
    developer, link: new EventEmitter(), log: (line) => lines.push(line),
    cfg: () => cfg, setCfg: (patch) => { cfg = { ...cfg, ...patch }; }, watchMs: 20,
  });
  f.service = sign;
  cfg.on = true;
  const settle = async () => { while (sign.scanTask) await sign.scanTask; };
  await sign.look();
  assert.equal(await sign.installDeveloper(IPAD), null);
  await settle();
  const logged = lines.join('\n');
  assert.equal(sign.view.last.error.message, sentence);
  assert.equal(logged.includes(sentence), true);
  assert.equal(logged.includes(secret), false);
  assert.equal(logged.includes('Authorization'), false);
  assert.equal(logged.includes('Unexpected'), false);
});
