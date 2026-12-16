#!/usr/bin/env node
// Fixtures for tools/build/mac-upgrade-continuity.js.
//
// Two layers, both synthetic:
//   - unit: a fake spawn stands in for codesign and plutil and records every argv;
//   - command: real synthetic .app directories with stub codesign and plutil on PATH.
// Nothing is signed, installed, notarized or opened, and no real key, certificate,
// profile or device is used. A path containing a space and a semicolon proves the
// tools are called with an argv array: no shell runs, so nothing is executed from it.
// A numeric relative folder proves both app paths are resolved to absolute paths
// before any check: codesign reads a leading number as a process id.
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { Refusal, FORK_APP_ID, FORK_TEAM_ID, diagnose } = require('./mac-upgrade-continuity.js');

const SCRIPT = path.join(__dirname, 'mac-upgrade-continuity.js');
const SOURCE = fs.readFileSync(SCRIPT, 'utf8');

function makeApp(dir, bundleId = FORK_APP_ID) {
  fs.mkdirSync(path.join(dir, 'Contents'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'Contents', 'Info.plist'),
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    `<plist version="1.0"><dict><key>CFBundleIdentifier</key><string>${bundleId}</string></dict></plist>\n`);
}

// ---- unit: fake spawn -------------------------------------------------------------------

function fixture(overrides = {}) {
  return {
    bundleId: FORK_APP_ID,
    identifier: FORK_APP_ID,
    team: FORK_TEAM_ID,
    signature: '',
    verify: 0,
    requirement: 'req-old',
    satisfies: new Set(),
    ...overrides,
  };
}

function world(apps, { missing = new Set() } = {}) {
  const calls = [];
  const spawn = (file, args) => {
    calls.push({ file, args: [...args] });
    if (missing.has(file)) return { error: Object.assign(new Error('missing'), { code: 'ENOENT' }) };
    if (file === 'plutil') {
      const plist = args[args.length - 1];
      const app = path.dirname(path.dirname(plist));
      const entry = apps[app];
      if (!entry) return { status: 1, stdout: '', stderr: '' };
      return { status: 0, stdout: `${entry.bundleId}\n`, stderr: '' };
    }
    if (file !== 'codesign') return { status: 1, stdout: '', stderr: '' };
    const app = args[args.length - 1];
    const entry = apps[app];
    if (!entry) return { status: 1, stdout: '', stderr: '' };
    if (args[0] === '--display' && args.includes('--verbose=4')) {
      return {
        status: 0,
        stdout: '',
        stderr: `Identifier=${entry.identifier}\nTeamIdentifier=${entry.team}\n` +
          (entry.signature ? `Signature=${entry.signature}\n` : ''),
      };
    }
    if (args[0] === '--display' && args.includes('--requirements')) {
      return {
        status: 0,
        stdout: entry.requirement === null ? '' : `designated => ${entry.requirement}\n`,
        stderr: '',
      };
    }
    if (args[0] === '--verify' && args.includes('--deep')) {
      return { status: entry.verify, stdout: '', stderr: '' };
    }
    if (args[0] === '--verify' && args.includes('--test-requirement')) {
      const file = args[args.indexOf('--test-requirement') + 1];
      const requirement = fs.readFileSync(file, 'utf8').trim();
      calls[calls.length - 1].requirement = requirement;
      return { status: entry.satisfies.has(requirement) ? 0 : 1, stdout: '', stderr: '' };
    }
    return { status: 1, stdout: '', stderr: '' };
  };
  return { spawn, calls };
}

function accepts(label, apps, oldApp, newApp, options) {
  const { spawn, calls } = world(apps, options);
  const report = diagnose({ oldApp, newApp, spawn });
  assert.equal(report.old.id, FORK_APP_ID, label);
  assert.equal(report.new.team, FORK_TEAM_ID, label);
  return calls;
}

function refuses(label, apps, oldApp, newApp, expected, options) {
  const { spawn } = world(apps, options);
  assert.throws(
    () => diagnose({ oldApp, newApp, spawn }),
    (error) => error instanceof Refusal && expected.test(error.message),
    `${label}: ${expected}`,
  );
}

function unit(work) {
  const oldApp = path.join(work, 'old.app');
  const newApp = path.join(work, 'new.app');
  makeApp(oldApp);
  makeApp(newApp);

  const reqOld = 'identifier "io.github.alexfoxtm.twindesk" and anchor apple generic';
  const reqNew = reqOld + ' and certificate leaf[subject.OU] = "5H4D7574Z4"';
  const both = () => new Set([reqOld, reqNew]);
  const good = () => ({
    [oldApp]: fixture({ requirement: reqOld, satisfies: both() }),
    [newApp]: fixture({ requirement: reqNew, satisfies: both() }),
  });

  const calls = accepts('two fork apps whose designated requirements are mutually satisfied', good(), oldApp, newApp);
  assert.ok(calls.every((call) => typeof call.file === 'string' && Array.isArray(call.args)),
    'every tool call is an executable plus an argv array');
  assert.ok(calls.every((call) => call.args.filter((arg) => arg.endsWith('.app')).every((arg) => path.isAbsolute(arg))),
    'every app path handed to a tool is absolute');
  assert.ok(calls.some((call) => call.file === 'codesign' && call.args.includes('--deep')),
    'the signature is verified');
  assert.ok(calls.filter((call) => call.args.includes('--test-requirement')).length === 2,
    'both directions of the designated requirement are tested');

  const upstream = good();
  upstream[oldApp] = { ...upstream[oldApp], bundleId: 'org.macshare.mac' };
  refuses('an upstream bundle identifier', upstream, oldApp, newApp, /not the fork app/);

  const wrongIdentifier = good();
  wrongIdentifier[newApp] = { ...wrongIdentifier[newApp], identifier: 'io.github.alexfoxtm.twindesk.helper' };
  refuses('a signature identifier that is not the bundle identifier', wrongIdentifier, oldApp, newApp,
    /does not match bundle identifier/);

  const noTeam = good();
  noTeam[oldApp] = { ...noTeam[oldApp], team: 'not set' };
  refuses('a signature with no team', noTeam, oldApp, newApp, /signature has no team/);

  const wrongTeam = good();
  wrongTeam[newApp] = { ...wrongTeam[newApp], team: 'AAAAAAAAAA' };
  refuses('a different signing team', wrongTeam, oldApp, newApp, /signed by team AAAAAAAAAA, expected 5H4D7574Z4/);

  const adhoc = good();
  adhoc[oldApp] = { ...adhoc[oldApp], signature: 'adhoc' };
  refuses('an ad-hoc signature', adhoc, oldApp, newApp, /ad-hoc signature/);

  const broken = good();
  broken[newApp] = { ...broken[newApp], verify: 1 };
  refuses('a signature that does not verify', broken, oldApp, newApp, /codesign --verify failed with exit 1/);

  const noRequirement = good();
  noRequirement[oldApp] = { ...noRequirement[oldApp], requirement: null };
  refuses('no designated requirement', noRequirement, oldApp, newApp, /no single designated requirement/);

  const emptyRequirement = good();
  emptyRequirement[newApp] = { ...emptyRequirement[newApp], requirement: '' };
  refuses('an empty designated requirement', emptyRequirement, oldApp, newApp, /designated requirement is empty/);

  const oldDoesNotSatisfyNew = good();
  oldDoesNotSatisfyNew[oldApp] = { ...oldDoesNotSatisfyNew[oldApp], satisfies: new Set([reqOld]) };
  refuses('the old app does not satisfy the new requirement', oldDoesNotSatisfyNew, oldApp, newApp,
    /--test-requirement failed with exit 1/);

  const newDoesNotSatisfyOld = good();
  newDoesNotSatisfyOld[newApp] = { ...newDoesNotSatisfyOld[newApp], satisfies: new Set([reqNew]) };
  refuses('the new app does not satisfy the old requirement', newDoesNotSatisfyOld, oldApp, newApp,
    /--test-requirement failed with exit 1/);

  refuses('codesign is missing', good(), oldApp, newApp, /codesign could not be run \(ENOENT\)/,
    { missing: new Set(['codesign']) });

  // The diagnostic is written with spawnSync(file, argv): no shell, and no shell string.
  assert.doesNotMatch(SOURCE, /shell:\s*true/);
  assert.doesNotMatch(SOURCE, /\bexecSync\s*\(/);
  assert.match(SOURCE, /spawnSync\(file, args/);
}

// ---- unit: a numeric relative folder is resolved before codesign sees it ----------------

function numericRelative(work) {
  // codesign reads a leading number as a process id, so "168/TwinDesk Fork.app"
  // must never reach it as a relative path.
  const previous = process.cwd();
  process.chdir(work);
  try {
    const oldRel = path.join('168', 'TwinDesk Fork.app');
    const newRel = path.join('169', 'TwinDesk Fork.app');
    const oldAbs = path.resolve(oldRel);
    const newAbs = path.resolve(newRel);
    makeApp(oldAbs);
    makeApp(newAbs);

    const reqOld = 'identifier "io.github.alexfoxtm.twindesk"';
    const reqNew = reqOld + ' and anchor apple generic';
    const both = new Set([reqOld, reqNew]);
    const { spawn, calls } = world({
      [oldAbs]: fixture({ requirement: reqOld, satisfies: both }),
      [newAbs]: fixture({ requirement: reqNew, satisfies: both }),
    });

    const report = diagnose({ oldApp: oldRel, newApp: newRel, spawn });
    assert.equal(report.oldApp, oldAbs);
    assert.equal(report.newApp, newAbs);
    assert.ok(calls.every((call) => call.args.filter((arg) => arg.endsWith('.app')).every((arg) => path.isAbsolute(arg))),
      'no tool receives a relative app path');
    assert.ok(calls.every((call) => !call.args.includes(oldRel) && !call.args.includes(newRel)),
      'the numeric relative folder is never passed through');
    assert.ok(calls.some((call) => call.file === 'codesign' && call.args.length === 3 &&
      call.args[0] === '--display' && call.args[1] === '--verbose=4' && call.args[2] === oldAbs),
    'codesign argv is --display --verbose=4 and the resolved absolute app path');
  } finally {
    process.chdir(previous);
  }
}

// ---- command: synthetic bundles and stub tools ------------------------------------------

function stubs(work) {
  const dir = path.join(work, 'stubs');
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, 'plutil'), `#!/bin/sh
# argv: -extract CFBundleIdentifier raw -o - <plist>
[ "$1 $2 $3 $4 $5" = "-extract CFBundleIdentifier raw -o -" ] || exit 1
[ -f "$6" ] || exit 1
tr -d '\\n' < "$6" | sed -n 's:.*<key>CFBundleIdentifier</key><string>\\([^<]*\\)</string>.*:\\1:p'
`);
  fs.writeFileSync(path.join(dir, 'codesign'), `#!/bin/sh
{
  printf '%s\\n' CALL
  for a in "$@"; do printf '%s\\n' "$a"; done
} >> "$CODESIGN_LOG"
case "$1" in
  --display)
    if [ "$2" = '--verbose=4' ]; then
      printf 'Identifier=%s\\n' "\${SIG_ID:-io.github.alexfoxtm.twindesk}"
      printf 'TeamIdentifier=%s\\n' "\${SIG_TEAM:-5H4D7574Z4}"
      [ -z "\${SIG_ADHOC:-}" ] || printf 'Signature=adhoc\\n'
      exit 0
    fi
    if [ "$2" = '--requirements' ]; then
      case "\${4##*/}" in
        old*) printf 'designated => %s\\n' "\${REQ_OLD:-req-old}" ;;
        new*) printf 'designated => %s\\n' "\${REQ_NEW:-req-new}" ;;
        *) exit 1 ;;
      esac
      exit 0
    fi
    exit 1
    ;;
  --verify)
    if [ "$2" = '--deep' ]; then exit "\${VERIFY_STATUS:-0}"; fi
    if [ "$2" = '--test-requirement' ]; then
      requirement=$(cat "$3")
      case "\${4##*/}" in old*) side=old ;; new*) side=new ;; *) exit 1 ;; esac
      if [ "$side" = old ] && [ "$requirement" = "\${REQ_NEW:-req-new}" ]; then exit "\${OLD_SATISFIES_NEW:-0}"; fi
      if [ "$side" = new ] && [ "$requirement" = "\${REQ_OLD:-req-old}" ]; then exit "\${NEW_SATISFIES_OLD:-0}"; fi
      exit 1
    fi
    exit 1
    ;;
esac
exit 1
`);
  fs.chmodSync(path.join(dir, 'plutil'), 0o755);
  fs.chmodSync(path.join(dir, 'codesign'), 0o755);
  return dir;
}

function loggedCalls(log) {
  if (!fs.existsSync(log)) return [];
  const calls = [];
  let current = null;
  for (const line of fs.readFileSync(log, 'utf8').split('\n')) {
    if (line === 'CALL') { current = []; calls.push(current); }
    else if (current && line !== '') current.push(line);
  }
  return calls;
}

function command(work) {
  // A space and a semicolon: a shell string would split this path and run "touch".
  const oldApp = path.join(work, 'old app; touch pwned.app');
  const newApp = path.join(work, 'new app');
  makeApp(oldApp);
  makeApp(newApp);
  const stubDir = stubs(work);
  const log = path.join(work, 'codesign.log');

  const cli = (args, env = {}) => {
    fs.rmSync(log, { force: true });
    const result = spawnSync(process.execPath, [SCRIPT, ...args], {
      encoding: 'utf8',
      cwd: work,
      env: { ...process.env, PATH: `${stubDir}:${process.env.PATH}`, CODESIGN_LOG: log, ...env },
    });
    return { ...result, calls: loggedCalls(log) };
  };

  const pass = cli([oldApp, newApp]);
  assert.equal(pass.status, 0, pass.stderr);
  assert.match(pass.stdout, /mac-upgrade-continuity OK/);
  assert.equal(fs.existsSync(path.join(work, 'pwned.app')), false, 'the path ran no shell command');
  assert.ok(pass.calls.some((call) => call.includes(oldApp)),
    'the app path with a space and a semicolon stays one argv element');
  assert.ok(pass.calls.every((call) => call.includes(oldApp) || call.includes(newApp)),
    'codesign receives an app path as its own argument');

  const wrongTeam = cli([oldApp, newApp], { SIG_TEAM: 'AAAAAAAAAA' });
  assert.equal(wrongTeam.status, 1);
  assert.match(wrongTeam.stderr, /signed by team AAAAAAAAAA, expected 5H4D7574Z4/);

  const broken = cli([oldApp, newApp], { VERIFY_STATUS: '1' });
  assert.equal(broken.status, 1);
  assert.match(broken.stderr, /codesign --verify failed with exit 1/);

  const cross = cli([oldApp, newApp], { OLD_SATISFIES_NEW: '1' });
  assert.equal(cross.status, 1);
  assert.match(cross.stderr, /--test-requirement failed with exit 1/);
}

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'twindesk-upgrade-continuity-test.'));
try {
  unit(work);
  numericRelative(work);
  command(work);
  console.log('mac upgrade continuity: ok');
} finally {
  fs.rmSync(work, { recursive: true, force: true });
}
