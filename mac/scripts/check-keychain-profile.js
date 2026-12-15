#!/usr/bin/env node
// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Fail closed when MAC_KEYCHAIN_PROFILE does not authorize the helper's keychain group: macOS
// kills code that claims a restricted entitlement without a matching profile, so the build must
// not sign the helper with the group on a profile that does not grant it.
// Reads only the Entitlements dictionary. Does not print the profile and does not use Keychain.
'use strict';

const { spawnSync } = require('child_process');

// The helper's app-like bundle id and the access group its entitlements name: the app's own
// group, so the item survives a helper id change.
const HELPER_ID = 'io.github.alexfoxtm.twindesk.keychain';
const GROUP_ID = 'io.github.alexfoxtm.twindesk';
const TEAM_ID = /^[A-Z0-9]{10}$/;
const MAX_OUT = 8 * 1024 * 1024;

// The plist is read by the platform's own parser, strictly: a real plist is a tree, and a
// duplicate key is malformed (a second Entitlements entry must never override an empty first
// one). Only the three fields the check needs leave this process; the rest of the profile,
// such as ProvisionedDevices, is never printed. The Entitlements dictionary is the direct
// top-level one, and only the macOS application-identifier spelling (TN3125) is read: the
// iOS-only unprefixed key grants nothing here.
const PY_STRICT_PLIST = String.raw`
import json, plistlib, sys

class StrictDict(dict):
    def __setitem__(self, key, value):
        if key in self:
            raise ValueError('duplicate key')
        super().__setitem__(key, value)

root = plistlib.loads(sys.stdin.buffer.read(), fmt=plistlib.FMT_XML, dict_type=StrictDict)
if not isinstance(root, dict):
    raise SystemExit('the profile root is not a dictionary')
ent = root.get('Entitlements')
if not isinstance(ent, dict):
    raise SystemExit('the profile has no Entitlements dictionary')

def text(key):
    value = ent.get(key)
    return value if isinstance(value, str) else ''

# The team identifier is never coerced: a missing or non-string value is null, so the check
# cannot mistake it for an empty string and skip the comparison.
team = ent.get('com.apple.developer.team-identifier')
groups = ent.get('keychain-access-groups')
json.dump({
    'appId': text('com.apple.application-identifier'),
    'teamId': team if isinstance(team, str) else None,
    'groups': [g for g in groups if isinstance(g, str)] if isinstance(groups, list) else [],
}, sys.stdout)
`;

// The profile's Entitlements fields, or null when the CMS envelope or the plist inside it cannot
// be read. security only unpacks the signature; python3 enforces the plist structure. Both
// failures are silent: a payload that will not parse may still hold something not ours.
function readProfile(file) {
  const cms = spawnSync('/usr/bin/security', ['cms', '-D', '-i', file], { maxBuffer: MAX_OUT });
  if (cms.error || cms.status !== 0 || !cms.stdout) return null;
  const parsed = spawnSync('/usr/bin/python3', ['-c', PY_STRICT_PLIST], {
    input: cms.stdout, maxBuffer: MAX_OUT,
  });
  if (parsed.error || parsed.status !== 0 || !parsed.stdout) return null;
  try {
    return JSON.parse(String(parsed.stdout));
  } catch (_) {
    return null;
  }
}

// A profile for a wildcard App ID (<team>.*) covers every id and group under that team.
function covers(team, value, expected) {
  return value === expected || value === `${team}.*`;
}

function check(file, team) {
  if (typeof team !== 'string' || !TEAM_ID.test(team)) return { ok: false, why: 'has no team id' };
  const profile = readProfile(file);
  if (!profile) return { ok: false, why: 'is not a provisioning profile that can be read' };
  // The profile's own team identifier must be present, Apple-shaped and the expected team
  // before any grant is compared: an absent, empty or non-string value grants nothing.
  if (typeof profile.teamId !== 'string' || !TEAM_ID.test(profile.teamId) || profile.teamId !== team) {
    return { ok: false, why: `has no com.apple.developer.team-identifier for team ${team}` };
  }
  const helperId = `${team}.${HELPER_ID}`;
  const group = `${team}.${GROUP_ID}`;
  // Never echo what the profile says: only what was expected.
  if (!profile.appId) return { ok: false, why: `has no com.apple.application-identifier for ${helperId}` };
  if (!covers(team, profile.appId, helperId)) return { ok: false, why: `is not for ${helperId}` };
  if (!profile.groups.some((g) => covers(team, g, group))) {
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
  const result = check(file, team);
  if (!result.ok) {
    process.stderr.write(`error: MAC_KEYCHAIN_PROFILE ${result.why}. Refusing to sign the helper with a keychain group.\n`);
    process.exit(1);
  }
}

if (require.main === module) main(process.argv);

module.exports = { check, covers, readProfile, HELPER_ID, GROUP_ID };
