// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Install-readiness matrix: for each artifact in an inventory, decide whether it may replace
// what is installed: eligible, ineligible or unknown, with the reason.
//
// A receipt is what we already hold read-only about an installed artifact: id, build, variant
// and sha. An inventory entry is a candidate artifact with the same fields, where sha may be
// 'unknown'. The rules:
//   - unknown is never eligible: a missing or unproven id, variant, build or sha is at best
//     unknown;
//   - a build that does not exceed the installed build is ineligible (mac/fork-install.sh
//     require_newer_fork_build refuses an equal or lower one);
//   - a different id or a different proven variant is ineligible;
//   - a matching id and variant, a higher build and a well-formed sha digest is eligible.
// A definite mismatch outranks a missing fact: a wrong id with an unknown sha is ineligible.
//
// The pinned receipts are the real installed facts in
// ~/orca/workspaces/twindesk-168/rollout/ROLLOUT-171-Mac-Galaxy.md (2026-12-13): the Mac app
// 169 (CDHash 73c6d3c2…, variant unprovable) and the Galaxy APK 100169 (build 169,
// twindesk-android-full.apk, sha256 f2ae6a5a…). Nothing is read from a device, and no artifact
// is built, signed or installed.
//
// Run with: node mac/test/install-readiness.js
//           node mac/test/install-readiness.js <inventory.json>
// The JSON form takes { receipts?: { name: receipt }, inventory: [{ receipt, name, id, build,
// variant, sha }] } and exits 1 unless every entry is eligible. No file: the built-in matrix,
// which also covers the ineligible and unknown outcomes.
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const UNKNOWN = 'unknown';
const DIGEST = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const STATUSES = ['eligible', 'ineligible', 'unknown'];

// Installed facts, read read-only from ROLLOUT-171-Mac-Galaxy.md: Mac installed app 3.3.4
// (169), CDHash 73c6d3c2…; Galaxy installed app versionCode 100169 (build 169), versionName
// 3.3.4, the full APK with sha256 f2ae6a5a….
const ROLLOUT_RECEIPTS = {
  mac: {
    id: 'io.github.alexfoxtm.twindesk',
    build: 169,
    // 3.3.4 has no variant suffix, and a .dmg cannot be read without mounting it.
    variant: UNKNOWN,
    sha: '73c6d3c26dec963359e010aa7c824406b38dffef',
    source: 'ROLLOUT-171-Mac-Galaxy.md: installed Mac app 169',
  },
  galaxy: {
    id: 'io.github.alexfoxtm.twindesk.android',
    build: 169,
    variant: 'full',
    sha: 'f2ae6a5a74866d726b0c6f327f1ab09b2ade49b499579612cd1597aff182741c',
    source: 'ROLLOUT-171-Mac-Galaxy.md: Galaxy installed APK versionCode 100169',
  },
};

function known(value) {
  return value !== undefined && value !== null && value !== '' && value !== UNKNOWN;
}

// Returns { status, reason } for one inventory entry against one installed receipt.
function decide(entry, receipt) {
  const reasons = [];
  const fail = (why) => reasons.push({ status: 'ineligible', why });
  const unproven = (why) => reasons.push({ status: 'unknown', why });

  if (!receipt || typeof receipt !== 'object') {
    unproven('no receipt for this artifact');
  } else {
    if (!known(entry.id)) unproven('entry id is unknown');
    else if (entry.id !== receipt.id) fail(`entry id ${entry.id} is not the installed ${receipt.id}`);

    if (!known(entry.variant)) unproven('entry variant is unknown');
    else if (!known(receipt.variant)) unproven(`the receipt cannot prove a variant (${receipt.variant})`);
    else if (entry.variant !== receipt.variant) {
      fail(`entry variant ${entry.variant} is not the installed ${receipt.variant}`);
    }

    if (!Number.isInteger(entry.build) || entry.build < 1) unproven('entry build is unknown');
    else if (!Number.isInteger(receipt.build)) unproven('the receipt build is unknown');
    else if (entry.build <= receipt.build) fail(`build ${entry.build} does not exceed the installed ${receipt.build}`);

    if (!known(entry.sha)) unproven('entry sha is unknown');
    else if (!DIGEST.test(entry.sha)) unproven(`entry sha is not a digest (${entry.sha})`);
  }

  const bad = reasons.find((reason) => reason.status === 'ineligible');
  if (bad) return { status: 'ineligible', reason: bad.why };
  if (reasons.length) return { status: 'unknown', reason: reasons.map((reason) => reason.why).join('; ') };
  return {
    status: 'eligible',
    reason: `build ${entry.build} exceeds the installed ${receipt.build}; id and variant match and the sha is a digest`,
  };
}

// One case per outcome, with the real receipts and synthetic inventory entries.
function matrix() {
  const { mac, galaxy } = ROLLOUT_RECEIPTS;
  const sha256 = 'a'.repeat(64);
  const cdhash = 'b'.repeat(40);
  const apk = (change) => ({ id: galaxy.id, build: 170, variant: 'full', sha: sha256, ...change });
  const app = (change) => ({ id: mac.id, build: 170, variant: 'standard', sha: cdhash, ...change });
  return [
    { name: 'galaxy 170 full', receipt: galaxy, entry: apk({}), expect: 'eligible' },
    { name: 'galaxy 171 full with an unknown sha', receipt: galaxy, entry: apk({ build: 171, sha: UNKNOWN }), expect: 'unknown' },
    { name: 'galaxy 168 full', receipt: galaxy, entry: apk({ build: 168 }), expect: 'ineligible' },
    { name: 'galaxy 169 full (equal)', receipt: galaxy, entry: apk({ build: 169 }), expect: 'ineligible' },
    { name: 'galaxy 170 standard', receipt: galaxy, entry: apk({ variant: 'standard' }), expect: 'ineligible' },
    { name: 'galaxy 170 with an unknown variant', receipt: galaxy, entry: apk({ variant: UNKNOWN }), expect: 'unknown' },
    { name: 'galaxy 170 labelled as the Mac app', receipt: galaxy, entry: apk({ id: mac.id }), expect: 'ineligible' },
    { name: 'galaxy 170 with an unknown id', receipt: galaxy, entry: apk({ id: UNKNOWN }), expect: 'unknown' },
    { name: 'galaxy 170 with a malformed sha', receipt: galaxy, entry: apk({ sha: 'f2ae6a5a' }), expect: 'unknown' },
    { name: 'galaxy with an unknown build', receipt: galaxy, entry: apk({ build: UNKNOWN }), expect: 'unknown' },
    { name: 'galaxy without a receipt', receipt: null, entry: apk({}), expect: 'unknown' },
    { name: 'mac 170 with a CDHash', receipt: mac, entry: app({}), expect: 'unknown' },
    { name: 'mac 168 with a CDHash', receipt: mac, entry: app({ build: 168 }), expect: 'ineligible' },
    { name: 'mac 170 with an unknown sha', receipt: mac, entry: app({ sha: UNKNOWN }), expect: 'unknown' },
    { name: 'mac 170 with an unknown id', receipt: mac, entry: app({ id: UNKNOWN }), expect: 'unknown' },
  ];
}

function run(cases) {
  const counts = { eligible: 0, ineligible: 0, unknown: 0 };
  for (const { name, entry, receipt, expect } of cases) {
    const result = decide(entry, receipt);
    assert.ok(STATUSES.includes(result.status), `${name}: ${result.status} is not an outcome`);
    assert.equal(result.status, expect, `${name}: expected ${expect}, got ${result.status} (${result.reason})`);
    if (!known(entry.sha)) assert.notEqual(result.status, 'eligible', `${name}: an unknown sha is never eligible`);
    counts[result.status] += 1;
    console.log(`install-readiness: ${name} -> ${result.status} (${result.reason})`);
  }
  console.log(`install-readiness: ${cases.length} cases, ${counts.eligible} eligible, ` +
    `${counts.ineligible} ineligible, ${counts.unknown} unknown; ok`);
}

// A real inventory gates: exit 0 only when every entry is eligible.
function check(file) {
  const input = JSON.parse(fs.readFileSync(file, 'utf8'));
  const receipts = input.receipts || ROLLOUT_RECEIPTS;
  if (!Array.isArray(input.inventory) || input.inventory.length === 0) {
    throw Error('inventory must be a non-empty array');
  }
  let ready = true;
  for (const item of input.inventory) {
    const { name, receipt: receiptName, ...entry } = item;
    const result = decide(entry, receiptName ? receipts[receiptName] : null);
    if (result.status !== 'eligible') ready = false;
    console.log(`install-readiness: ${name || entry.id || '(unnamed)'} -> ${result.status} (${result.reason})`);
  }
  return ready ? 0 : 1;
}

function main(argv) {
  if (argv.length > 1) {
    console.error('usage: node mac/test/install-readiness.js [inventory.json]');
    return 2;
  }
  if (argv.length === 0) {
    run(matrix());
    return 0;
  }
  try {
    return check(path.resolve(argv[0]));
  } catch (error) {
    console.error(`install-readiness: ${error.message}`);
    return 2;
  }
}

module.exports = { decide, ROLLOUT_RECEIPTS };

if (require.main === module) process.exitCode = main(process.argv.slice(2));
