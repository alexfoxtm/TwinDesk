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
  assert.match(build, /node scripts\/check-keychain-profile\.js "\$MAC_KEYCHAIN_PROFILE" "\$TEAM"/);
  assert.match(build, /<key>keychain-access-groups<\/key><array><string>\$TEAM\.io\.github\.alexfoxtm\.twindesk<\/string><\/array>/);
  assert.match(build, /cp "\$MAC_KEYCHAIN_PROFILE" "\$KEYCHAIN_BUNDLE\/Contents\/embedded\.provisionprofile"/);
  assert.match(build, /codesign[^\n]*--entitlements "\$KEYCHAIN_ENTITLEMENTS" "\$KEYCHAIN_BUNDLE"/);
  const app = fs.readFileSync(path.join(__dirname, '..', 'entitlements.plist'), 'utf8');
  assert.doesNotMatch(app, /keychain-access-groups/);
}

// 12. The profile check reads only direct entries of the top-level Entitlements dictionary: a
// grant anywhere else grants nothing. A macOS profile carries com.apple.application-identifier
// (TN3125); the unprefixed iOS spelling is read only as a fallback, as check-provision-profile.js
// does; a key Apple does not define grants nothing.
{
  const { check } = require('../scripts/check-keychain-profile.js');
  const TEAM = 'FIXTURETEAM';
  const HELPER = `${TEAM}.io.github.alexfoxtm.twindesk.keychain`;
  const GROUP = `${TEAM}.io.github.alexfoxtm.twindesk`;
  const profile = (key, appId, group = GROUP) => Buffer.from(
    '<plist><dict><key>Entitlements</key><dict>' +
    `<key>${key}</key><string>${appId}</string>` +
    `<key>keychain-access-groups</key><array><string>${group}</string></array>` +
    '</dict></dict></plist>');
  assert.equal(check(profile('com.apple.application-identifier', HELPER), TEAM).ok, true);
  assert.equal(check(profile('com.apple.application-identifier', `${TEAM}.*`, `${TEAM}.*`), TEAM).ok, true);
  assert.equal(check(profile('application-identifier', HELPER), TEAM).ok, true, 'the iOS spelling is the fallback');
  assert.equal(check(profile('apple-application-identifier', HELPER), TEAM).ok, false, 'a key Apple does not define');
  assert.equal(check(profile('application-identifier', HELPER, `${GROUP}.other`), TEAM).ok, false);
  const both = Buffer.from('<plist><dict><key>Entitlements</key><dict>' +
    `<key>application-identifier</key><string>${HELPER}</string>` +
    `<key>com.apple.application-identifier</key><string>${GROUP}.other</string>` +
    `<key>keychain-access-groups</key><array><string>${GROUP}</string></array>` +
    '</dict></dict></plist>');
  assert.equal(check(both, TEAM).ok, false, 'the macOS key wins over the unprefixed one');
  const outside = Buffer.from(`<plist><dict><key>application-identifier</key><string>${HELPER}</string>` +
    `<key>Entitlements</key><dict><key>keychain-access-groups</key><array><string>${GROUP}</string></array></dict></dict></plist>`);
  assert.equal(check(outside, TEAM).ok, false, 'an id outside Entitlements grants nothing');

  // A grant counts only as a direct entry of the top-level Entitlements dict. These are the
  // fail-open shapes a text search accepts: matching values in a dictionary after an empty
  // Entitlements, or nested inside it. Each grants nothing.
  const grants = `<key>com.apple.application-identifier</key><string>${HELPER}</string>` +
    `<key>keychain-access-groups</key><array><string>${GROUP}</string></array>`;
  const emptyThenUnrelated = (empty) => Buffer.from(
    `<plist><dict><key>Entitlements</key>${empty}<key>Unrelated</key><dict>${grants}</dict></dict></plist>`);
  assert.equal(check(emptyThenUnrelated('<dict/>'), TEAM).ok, false,
    'an empty Entitlements followed by a matching unrelated dict grants nothing');
  assert.equal(check(emptyThenUnrelated('<dict></dict>'), TEAM).ok, false,
    'the same with an explicit empty pair');
  const nested = Buffer.from(
    `<plist><dict><key>Entitlements</key><dict><key>Unrelated</key><dict>${grants}</dict></dict></dict></plist>`);
  assert.equal(check(nested, TEAM).ok, false, 'a grant nested inside Entitlements is not a direct entry');
  const nestedArray = Buffer.from(
    `<plist><dict><key>Entitlements</key><dict><key>Unrelated</key><array><dict>${grants}</dict></array></dict></dict></plist>`);
  assert.equal(check(nestedArray, TEAM).ok, false, 'a grant inside an array is not a direct entry');
  const duplicate = Buffer.from(
    `<plist><dict><key>Entitlements</key><dict/><key>Entitlements</key><dict>${grants}</dict></dict></plist>`);
  assert.equal(check(duplicate, TEAM).ok, false, 'a duplicate Entitlements key is refused, not last-wins');
  const after = Buffer.from(
    `<plist><dict><key>Unrelated</key><dict>${grants}</dict><key>Entitlements</key><dict>${grants}</dict></dict></plist>`);
  assert.equal(check(after, TEAM).ok, true, 'only the Entitlements entry counts, wherever it is');
}

console.log('keychain: ok');
