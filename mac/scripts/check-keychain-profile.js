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

function arrayValues(text, key) {
  const m = text.match(new RegExp(`<key>${key}</key>\\s*<array>([\\s\\S]*?)</array>`));
  if (!m) return [];
  return [...m[1].matchAll(/<string>([^<]+)<\/string>/g)].map((x) => x[1]);
}

function stringValue(text, key) {
  const m = text.match(new RegExp(`<key>${key}</key>\\s*<string>([^<]+)</string>`));
  return m ? m[1] : '';
}

// A profile for a wildcard App ID (<team>.*) covers every id and group under that team.
function covers(value, expected, team) {
  return value === expected || value === `${team}.*`;
}

function check(buf, team) {
  const text = Buffer.from(buf).toString('latin1');
  const appId = stringValue(text, 'application-identifier');
  const groups = arrayValues(text, 'keychain-access-groups');
  const helperId = `${team}.${HELPER_ID}`;
  const group = `${team}.${GROUP_ID}`;
  if (!team) return { ok: false, why: 'no team is known' };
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
