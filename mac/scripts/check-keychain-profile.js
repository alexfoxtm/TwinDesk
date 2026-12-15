#!/usr/bin/env node
// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Fail closed when MAC_KEYCHAIN_PROFILE does not authorize the helper's keychain group: macOS
// kills code that claims a restricted entitlement without a matching profile, so the build must
// not sign the helper with the group on a profile that does not grant it.
// Reads only the Entitlements strings. Does not print the profile and does not use Keychain.
'use strict';

const fs = require('fs');

// The helper's app-like bundle id and the access group its entitlements name: the app's own
// group, so the item survives a helper id change.
const HELPER_ID = 'io.github.alexfoxtm.twindesk.keychain';
const GROUP_ID = 'io.github.alexfoxtm.twindesk';

// The key names contain dots, which a regex would match as any character.
function escape(key) {
  return key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function arrayValues(text, key) {
  const m = text.match(new RegExp(`<key>${escape(key)}</key>\\s*<array>([\\s\\S]*?)</array>`));
  if (!m) return [];
  return [...m[1].matchAll(/<string>([^<]+)<\/string>/g)].map((x) => x[1]);
}

function stringValue(text, key) {
  const m = text.match(new RegExp(`<key>${escape(key)}</key>\\s*<string>([^<]+)</string>`));
  return m ? m[1] : '';
}

// The Entitlements dictionary, and nothing outside it: that is the only place Apple puts the
// application identifier and the keychain groups. Match the balanced dict after the key so a
// string elsewhere in the plist is never read.
function entitlements(text) {
  const at = text.indexOf('<key>Entitlements</key>');
  if (at < 0) return '';
  const start = text.indexOf('<dict>', at);
  if (start < 0) return '';
  let depth = 0;
  for (const m of text.slice(start).matchAll(/<dict>|<\/dict>/g)) {
    depth += m[0] === '<dict>' ? 1 : -1;
    if (depth === 0) return text.slice(start, start + m.index + m[0].length);
  }
  return '';
}

// Apple spells a macOS profile's application identifier with the com.apple. prefix (TN3125).
// check-provision-profile.js also reads the unprefixed spelling, so prefer the macOS one and
// fall back to it; a key Apple does not define is never read.
function applicationIdentifier(text) {
  return stringValue(text, 'com.apple.application-identifier') || stringValue(text, 'application-identifier');
}

// A profile for a wildcard App ID (<team>.*) covers every id and group under that team.
function covers(value, expected, team) {
  return value === expected || value === `${team}.*`;
}

function check(buf, team) {
  const text = Buffer.from(buf).toString('latin1');
  const ent = entitlements(text);
  const appId = applicationIdentifier(ent);
  const groups = arrayValues(ent, 'keychain-access-groups');
  const helperId = `${team}.${HELPER_ID}`;
  const group = `${team}.${GROUP_ID}`;
  if (!team) return { ok: false, why: 'no team is known' };
  if (!ent) return { ok: false, why: `has no Entitlements for ${helperId}` };
  if (!appId) return { ok: false, why: `has no application-identifier for ${helperId}` };
  if (!covers(appId, helperId, team)) return { ok: false, why: `is for ${appId}, not ${helperId}` };
  if (!groups.some((g) => covers(g, group, team))) {
    return { ok: false, why: `grants no ${group} keychain access group` };
  }
  return { ok: true };
}

function main(argv) {
  const file = argv[2];
  const team = argv[3];
  if (!file || !team) {
    process.stderr.write('error: MAC_KEYCHAIN_PROFILE needs a profile file and the team id\n');
    process.exit(1);
  }
  let buf;
  try {
    buf = fs.readFileSync(file);
  } catch (_) {
    process.stderr.write('error: MAC_KEYCHAIN_PROFILE was supplied but could not be read. Refusing to use it.\n');
    process.exit(1);
  }
  const result = check(buf, team);
  if (!result.ok) {
    process.stderr.write(`error: MAC_KEYCHAIN_PROFILE ${result.why}. Refusing to sign the helper with a keychain group.\n`);
    process.exit(1);
  }
}

if (require.main === module) main(process.argv);

module.exports = { check, covers, HELPER_ID, GROUP_ID };
