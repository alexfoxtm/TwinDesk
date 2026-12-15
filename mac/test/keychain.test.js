// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// mac/keychain.js and mac/dp-keychain.js with fake backings: no keychain is read or written.
// Run: node mac/test/keychain.test.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const K = require('../keychain.js');
const DP = require('../dp-keychain.js');

function fakeDp(options = {}) {
  const items = new Map();
  const calls = { get: 0, set: 0, remove: 0 };
  const names = [];
  return {
    calls, items, names,
    get(name) {
      calls.get++; names.push(name); K.ownItem(name);
      if (options.fail === 'get') throw new Error('the data protection keychain said no');
      return items.get(name) ?? null;
    },
    set(name, data) {
      calls.set++; names.push(name); K.ownItem(name);
      if (options.fail === 'set') throw new Error('the data protection keychain said no');
      // corrupt: store something else, to prove a value is only kept after it reads back
      items.set(name, options.corrupt ? Buffer.alloc(data.length, 7) : Buffer.from(data));
    },
    remove(name) { calls.remove++; names.push(name); items.delete(name); },
  };
}

function fakeSafeStorage(options = {}) {
  const calls = { encrypt: 0, decrypt: 0 };
  return {
    calls,
    isEncryptionAvailable: () => options.available !== false,
    encryptString(text) { calls.encrypt++; return Buffer.from('sealed:' + text, 'utf8'); },
    decryptString(data) {
      calls.decrypt++;
      if (options.fail) throw new Error('the login keychain denied access');
      const text = Buffer.from(data).toString('utf8');
      if (!text.startsWith('sealed:')) throw new Error('not a value it made');
      return text.slice('sealed:'.length);
    },
  };
}

// 1. The allowlist is the whole keychain surface, and only its own entries: a name that is
// merely inherited from Object.prototype is not an item this app owns.
assert.equal(K.ownItem('secrets').service, 'io.github.alexfoxtm.twindesk.secrets');
assert.equal(K.ownItem('secrets').account, 'master-v2');
for (const name of ['AlexfoxtmTwinDesk Safe Storage', 'io.github.alexfoxtm.twindesk.google-messages', '', null,
  'constructor', 'toString', 'hasOwnProperty', '__proto__']) {
  assert.throws(() => K.ownItem(name), /not a TwinDesk keychain item/);
}

// 2. With the data protection item, values go there and the login keychain is untouched.
{
  const dp = fakeDp();
  const ss = fakeSafeStorage();
  const store = K.createStore({ dp, safeStorage: ss });
  const value = store.seal('a secret');
  assert.ok(value.startsWith(K.PREFIX), 'sealed under the data protection item');
  assert.equal(store.unseal(value), 'a secret');
  assert.equal(ss.calls.encrypt + ss.calls.decrypt, 0, 'safeStorage was not asked');
  assert.equal(dp.calls.set, 1, 'one master key made');
  assert.deepEqual(dp.names, ['secrets', 'secrets', 'secrets'], 'only this app’s own item is named');
  assert.equal(dp.items.get('secrets').length, K.MASTER_BYTES);
  assert.notEqual(store.seal('a secret'), value, 'each value gets its own IV');
  assert.equal(dp.calls.set, 1, 'the master key is reused this session');
  assert.equal(store.usesDataProtection(), true);
}

// 3. A data protection failure falls back to the login keychain, once, and drops no value.
{
  const dp = fakeDp({ fail: 'set' });
  const ss = fakeSafeStorage();
  const store = K.createStore({ dp, safeStorage: ss });
  const first = store.seal('kept');
  assert.ok(first.startsWith('enc:'), 'the legacy backing took over');
  assert.equal(store.unseal(first), 'kept');
  store.seal('again');
  assert.equal(dp.calls.set, 1, 'no retry after the failure');
  assert.equal(ss.calls.encrypt, 2);
}

// 4. No data protection item: the legacy value still opens; a plain fallback only when given.
{
  const ss = fakeSafeStorage();
  const store = K.createStore({ safeStorage: ss });
  assert.equal(store.unseal(store.seal('legacy')), 'legacy');
  assert.equal(store.usesDataProtection(), false);

  const plain = {
    seal: (text) => 'plain:' + text,
    owns: (value) => value.startsWith('plain:'),
    unseal: (value) => value.slice('plain:'.length),
  };
  const withFallback = K.createStore({ fallback: plain });
  assert.equal(withFallback.seal('typed'), 'plain:typed');
  assert.equal(withFallback.unseal('plain:typed'), 'typed');
  assert.throws(() => K.createStore({}).seal('nowhere'), /no keychain/);
  assert.throws(() => K.createStore({}).unseal('plain:typed'), /not a TwinDesk sealed value/);
}

// 5. A value of unknown shape is refused without asking either keychain: it may be another app's.
{
  const dp = fakeDp();
  const ss = fakeSafeStorage();
  const store = K.createStore({ dp, safeStorage: ss });
  for (const value of ['not ours', 'ZWxzZXdoZXJl', 'v1:abc']) {
    assert.throws(() => store.unseal(value), /not a TwinDesk sealed value/);
  }
  assert.equal(store.unseal(Buffer.from('x')), '', 'not a string: no keychain is asked');
  assert.equal(dp.calls.get + dp.calls.set + ss.calls.decrypt, 0);
  assert.equal(store.unseal(''), '');
  assert.equal(store.unseal(''), '');
}

// 6. Re-sealing is silent: it succeeds only when the new value reads back, and gives the old one back otherwise.
{
  const ss = fakeSafeStorage();
  const legacy = 'enc:' + Buffer.from('sealed:old').toString('base64');
  const good = K.createStore({ dp: fakeDp(), safeStorage: ss });
  const migrated = good.reseal(legacy);
  assert.ok(migrated.startsWith(K.PREFIX));
  assert.equal(good.unseal(migrated), 'old');

  const corrupt = K.createStore({ dp: fakeDp({ corrupt: true }), safeStorage: ss });
  assert.equal(corrupt.reseal(legacy), null, 'not kept when it does not read back');
  assert.equal(corrupt.reseal(good.seal('x')), null, 'already migrated');
  assert.equal(K.createStore({ safeStorage: ss }).reseal(legacy), null, 'no data protection item');
  assert.equal(good.reseal(null), null);
}

// 7. A saved master key of the wrong length is refused, never truncated into use.
{
  const dp = fakeDp();
  dp.items.set('secrets', Buffer.alloc(16, 1));
  const store = K.createStore({ dp });
  assert.throws(() => store.seal('x'), /no keychain/);
  assert.equal(dp.items.get('secrets').length, 16, 'the bad key was not overwritten');
  assert.equal(store.usesDataProtection(), false);
}

// 8. The envelope is authenticated.
{
  const store = K.createStore({ dp: fakeDp() });
  const value = store.seal('tamper me');
  const raw = Buffer.from(value.slice(K.PREFIX.length), 'base64');
  raw[raw.length - 1] ^= 1;
  assert.throws(() => store.unseal(K.PREFIX + raw.toString('base64')));
}

// 9. The helper bridge: argv carries no secret, the allowlist runs before any process, and
// the only non-zero answer that is not a failure is "no such item".
{
  const calls = [];
  const run = (cmd, args, options) => {
    calls.push({ cmd, args, input: options.input });
    return { status: 0, stdout: Buffer.from('from helper'), error: null };
  };
  const bridge = DP.create({ helper: '/fake/twindesk-keychain', run });
  assert.deepEqual(bridge.get('secrets'), Buffer.from('from helper'));
  assert.equal(calls[0].cmd, '/fake/twindesk-keychain');
  assert.deepEqual(calls[0].args, ['get', 'io.github.alexfoxtm.twindesk.secrets', 'master-v2']);
  bridge.set('secrets', Buffer.from('s3cret'));
  assert.equal(calls[1].args.includes('s3cret'), false, 'the secret is not in argv');
  assert.equal(calls[1].input.toString(), 's3cret');
  bridge.remove('secrets');
  assert.deepEqual(calls[2].args, ['delete', 'io.github.alexfoxtm.twindesk.secrets', 'master-v2']);
  for (const name of ['google-messages', 'constructor', 'toString', '__proto__']) {
    assert.throws(() => bridge.get(name), /not a TwinDesk keychain item/);
  }
  assert.equal(calls.length, 3, 'a refused name starts no process');
  const none = DP.create({ helper: '/x', run: () => ({ status: 3, stdout: Buffer.alloc(0) }) });
  assert.equal(none.get('secrets'), null);
  const bad = DP.create({ helper: '/x', run: () => ({ status: 2, stdout: Buffer.alloc(0) }) });
  assert.throws(() => bad.get('secrets'), /failed/);
  const gone = DP.create({ helper: '/x', run: () => ({ error: new Error('spawn failed') }) });
  assert.throws(() => gone.get('secrets'), /spawn failed/);
  assert.throws(() => DP.create({}), /helper path/);
}

// 10. The native half is the data protection keychain, names the same item, and never asks
// for an access group or the file keychain.
{
  const swift = fs.readFileSync(path.join(__dirname, '..', '..', 'mac-helper', 'Sources', 'twindesk-keychain', 'main.swift'), 'utf8');
  assert.match(swift, /kSecUseDataProtectionKeychain/);
  assert.match(swift, /io\.github\.alexfoxtm\.twindesk\.secrets/);
  assert.match(swift, /master-v2/);
  assert.doesNotMatch(swift, /kSecAttrAccessGroup|SecKeychain|kSecUseDataProtectionKeychain as String\] = false/);
}

// 11. The helper is signed with its own keychain entitlements carrying the app's group only when
// MAC_KEYCHAIN_PROFILE authorizes it: a restricted entitlement without a matching profile gets
// the process killed at launch, so the group must never be unconditional on the team. The profile
// is checked, the helper ships app-like with the profile embedded, and without one it keeps the
// app's ordinary entitlements (which grant no keychain group) and the store falls back.
{
  const build = fs.readFileSync(path.join(__dirname, '..', 'build-app.sh'), 'utf8');
  assert.match(build, /KEYCHAIN_HELPER_BARE="\$APP\/Contents\/Resources\/app\/mac-helper\/\.build\/release\/twindesk-keychain"/);
  assert.match(build, /if \[ -n "\$\{MAC_KEYCHAIN_PROFILE:-\}" \]/);
  // The profile is staged once, checked as that copy, and embedded as that same copy.
  assert.match(build, /KEYCHAIN_PROFILE="\$WORK\/keychain\.provisionprofile"/);
  assert.match(build, /cp "\$MAC_KEYCHAIN_PROFILE" "\$KEYCHAIN_PROFILE"/);
  assert.match(build, /node scripts\/check-keychain-profile\.js "\$KEYCHAIN_PROFILE" "\$TEAM"/);
  assert.match(build, /<key>keychain-access-groups<\/key><array><string>\$TEAM\.io\.github\.alexfoxtm\.twindesk<\/string><\/array>/);
  assert.match(build, /cp "\$KEYCHAIN_PROFILE" "\$KEYCHAIN_BUNDLE\/Contents\/embedded\.provisionprofile"/);
  assert.match(build, /codesign[^\n]*--entitlements "\$KEYCHAIN_ENTITLEMENTS" "\$KEYCHAIN_BUNDLE"/);
  // One identity for every Mach-O, checked after the bundle's signature verifies.
  const verified = build.indexOf('codesign --verify --deep --strict "$APP"');
  const sweep = build.indexOf('node scripts/check-signatures.js "$APP"');
  assert.ok(verified >= 0 && sweep > verified, 'the identity sweep runs after codesign verifies the bundle');
  const app = fs.readFileSync(path.join(__dirname, '..', 'entitlements.plist'), 'utf8');
  assert.doesNotMatch(app, /keychain-access-groups/);
}

// 12. The profile check reads the CMS-signed plist Apple ships with the platform's own tools:
// security unpacks the envelope, python3 parses it strictly. Only direct entries of the
// top-level Entitlements dictionary count, only the macOS application-identifier spelling
// (TN3125) is read, and every malformed or ambiguous profile is refused.
{
  const { execFileSync, spawnSync } = require('child_process');
  const os = require('os');
  const { check } = require('../scripts/check-keychain-profile.js');
  const TEAM = 'FIXTURE123'; // ten uppercase alphanumerics, as Apple writes a team id
  const OTHER = 'OTHERTEAM1';
  const HELPER = `${TEAM}.io.github.alexfoxtm.twindesk.keychain`;
  const GROUP = `${TEAM}.io.github.alexfoxtm.twindesk`;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'twindesk-profile-'));
  try {
    const key = path.join(dir, 'key.pem');
    const cert = path.join(dir, 'cert.pem');
    execFileSync('/usr/bin/openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes',
      '-keyout', key, '-out', cert, '-days', '1', '-subj', '/CN=TwinDesk profile fixture'], { stdio: 'ignore' });
    let serial = 0;
    // A real CMS envelope, like Apple's: openssl signs the plist and security cms -D unwraps it.
    // The signer is an ephemeral self-signed certificate, so no Apple key is involved.
    const envelope = (plist) => {
      const input = path.join(dir, `in-${serial}.plist`);
      const out = path.join(dir, `profile-${serial++}.provisionprofile`);
      fs.writeFileSync(input, plist);
      execFileSync('/usr/bin/openssl', ['cms', '-sign', '-nodetach', '-outform', 'DER',
        '-in', input, '-signer', cert, '-inkey', key, '-out', out], { stdio: 'ignore' });
      return out;
    };
    const file = (text) => {
      const out = path.join(dir, `raw-${serial++}.plist`);
      fs.writeFileSync(out, text);
      return out;
    };
    const ent = (...entries) => `<key>Entitlements</key><dict>${entries.join('')}</dict>`;
    const appId = (value = HELPER) => `<key>com.apple.application-identifier</key><string>${value}</string>`;
    const teamId = (value = TEAM) => `<key>com.apple.developer.team-identifier</key><string>${value}</string>`;
    const groups = (value = GROUP) => `<key>keychain-access-groups</key><array><string>${value}</string></array>`;
    const profile = (body, extra = '') => `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
${extra}${body}
</dict></plist>`;
    // The rest of a real profile: values the check must never print.
    const realFields = `<key>UUID</key><string>fixture-uuid</string>
<key>CreationDate</key><date>2026-12-14T00:00:00Z</date>
<key>DeveloperCertificates</key><array><data>MIIBAA==</data></array>
<key>ProvisionedDevices</key><array><string>00008110-SECRET-DEVICE</string></array>`;

    // A granting profile passes, a wildcard too; a team that is not Apple's shape never does.
    const valid = envelope(profile(ent(appId(), teamId(), groups()), realFields));
    assert.equal(check(valid, TEAM).ok, true);
    assert.equal(check(envelope(profile(ent(appId(`${TEAM}.*`), teamId(), groups(`${TEAM}.*`)))), TEAM).ok, true);
    assert.equal(check(valid, 'FIXTURETEAM').ok, false, 'eleven characters is not a team id');
    assert.equal(check(valid, '').ok, false, 'no team, no check');

    // Every adversarial shape grants nothing: each one is a whole profile, refused as a whole.
    const refused = (label, profilePath) => assert.equal(check(profilePath, TEAM).ok, false, label);
    // The real root grants nothing; a comment holds a complete granting plist.
    const smuggledText = profile('<key>Entitlements</key><dict/>',
      `<!-- <plist version="1.0"><dict>${ent(appId(), groups())}</dict></plist> -->`);
    refused('a <plist> inside a comment', envelope(smuggledText));
    refused('raw un-enveloped XML', file(profile(ent(appId(), groups()))));
    refused('an empty Entitlements', envelope(profile(ent())));
    refused('no Entitlements', envelope(profile('<key>Unrelated</key><dict/>')));
    refused('a non-dictionary Entitlements', envelope(profile('<key>Entitlements</key><string>yes</string>')));
    refused('a grant nested in Entitlements',
      envelope(profile(`<key>Entitlements</key><dict><key>Unrelated</key><dict>${appId()}${groups()}</dict></dict>`)));
    refused('a duplicate top-level Entitlements',
      envelope(profile(`<key>Entitlements</key><dict/><key>Entitlements</key><dict>${appId()}${groups()}</dict>`)));
    refused('a duplicate key inside Entitlements',
      envelope(profile(ent(groups(GROUP), appId(), groups(`${TEAM}.other`)))));
    refused('only the iOS unprefixed identifier',
      envelope(profile(ent(`<key>application-identifier</key><string>${HELPER}</string>`, groups()))));
    refused('another team',
      envelope(profile(ent(appId(`${OTHER}.io.github.alexfoxtm.twindesk.keychain`), groups(`${OTHER}.io.github.alexfoxtm.twindesk`)))));
    refused('another bundle id', envelope(profile(ent(appId(`${TEAM}.io.github.alexfoxtm.twindesk.other`), groups()))));
    refused('another group', envelope(profile(ent(appId(), groups(`${TEAM}.io.github.alexfoxtm.twindesk.other`)))));
    refused('the group without the bundle id', envelope(profile(ent(appId(), groups(TEAM)))));
    refused('another team identifier', envelope(profile(ent(appId(), teamId(OTHER), groups()))));
    // The team identifier is required, not merely compared when present: each of these granted
    // the id and group and used to pass because the comparison was skipped for an empty value.
    refused('a missing team identifier', envelope(profile(ent(appId(), groups()))));
    refused('an empty team identifier', envelope(profile(ent(appId(), teamId(''), groups()))));
    refused('a non-string team identifier',
      envelope(profile(ent(appId(), '<key>com.apple.developer.team-identifier</key><integer>1234567890</integer>', groups()))));
    refused('a missing profile', path.join(dir, 'absent.provisionprofile'));
    refused('a corrupt profile', file('not a profile at all'));

    // A refused profile that carries the rest of a real one prints none of it, in the library
    // or on the command line.
    const denied = envelope(profile(ent(appId(`${OTHER}.io.github.alexfoxtm.twindesk.keychain`)), realFields));
    assert.doesNotMatch(check(denied, TEAM).why, /SECRET-DEVICE|00008110/);
    const cli = spawnSync(process.execPath,
      [path.join(__dirname, '..', 'scripts', 'check-keychain-profile.js'), denied, TEAM], { encoding: 'utf8' });
    assert.equal(cli.status, 1);
    assert.doesNotMatch(`${cli.stdout}${cli.stderr}`, /SECRET-DEVICE|00008110/);

    // Mutant check: the hand-rolled extraction the strict parse replaced finds the first
    // "<plist" anywhere and reads the granting keys from the text around it. The
    // comment-smuggled fixture is built to make exactly that fail (it accepts a grant in a
    // comment), which is why the strict parse is the one that ships.
    const granted = (app, group) => (app === HELPER || app === `${TEAM}.*`)
      && (group === GROUP || group === `${TEAM}.*`);
    const handRolled = (text) => {
      const at = text.indexOf('<plist');
      const body = at < 0 ? text : text.slice(at);
      const app = (body.match(/<key>(?:com\.apple\.)?application-identifier<\/key>\s*<string>([^<]+)<\/string>/) || [])[1] || '';
      const group = (body.match(/<key>keychain-access-groups<\/key>\s*<array>[\s\S]*?<string>([^<]+)<\/string>/) || [])[1] || '';
      return granted(app, group);
    };
    assert.equal(handRolled(smuggledText), true, 'the hand-rolled extraction fails this fixture: it accepts it');
    assert.equal(check(envelope(smuggledText), TEAM).ok, false, 'the strict parse refuses it');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

// 13. A transient helper failure on a read is not a reason to rotate the master key: nothing is
// written, the saved item stays, and a new value goes to the login keychain instead.
{
  const dp = fakeDp({ fail: 'get' });
  const saved = Buffer.alloc(K.MASTER_BYTES, 9);
  dp.items.set('secrets', saved);
  const ss = fakeSafeStorage();
  const helper = DP.create({ helper: '/x', run: () => ({ status: 2, stdout: Buffer.alloc(0) }) });
  assert.throws(() => helper.get('secrets'), /failed/);
  const store = K.createStore({ dp, safeStorage: ss });
  assert.equal(store.usesDataProtection(), false);
  assert.equal(dp.calls.set, 0, 'a failed read did not rotate the key');
  assert.deepEqual(dp.items.get('secrets'), saved, 'the existing item is intact');
  assert.ok(store.seal('a secret').startsWith('enc:'), 'seal falls back to the login keychain');
  assert.equal(dp.calls.set, 0, 'the fallback did not touch the data protection item');
}

console.log('keychain: ok');
