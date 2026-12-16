#!/usr/bin/env node
// TwinDesk Mac upgrade signing continuity diagnostic. Read-only.
//
// macOS ties keychain items, TCC grants and other per-app records to a code
// requirement, not to a file path or a version. An upgrade keeps that access
// only when the new app satisfies the requirement stored for the old one, and
// the old app satisfies the new one's (mutual satisfaction). Apple TN3127,
// "Inside Code Signing: Requirements", describes the designated requirement
// and how a requirement is evaluated.
//
// Usage:
//   node tools/build/mac-upgrade-continuity.js <old.app> <new.app> [--team TEAMID]
//
// It opens the two app bundles already on disk and runs codesign and plutil in
// read-only mode. It signs nothing, installs nothing, changes no bundle, key,
// certificate, profile, keychain or device, and writes only temporary
// requirement files that it removes before exiting.
//
// For each app it requires:
//   - CFBundleIdentifier exactly io.github.alexfoxtm.twindesk;
//   - a signature whose Identifier is that same bundle identifier;
//   - a non-ad-hoc signature with TeamIdentifier TEAMID (default 5H4D7574Z4);
//   - codesign --verify --deep --strict success;
//   - one non-empty designated requirement.
// It then requires each app to satisfy the other's designated requirement.
//
// codesign and plutil are always given as an executable plus an argv array,
// never a shell string. Both app paths are resolved to absolute paths before
// any check, because codesign reads a leading number as a process id and would
// take a relative "168/TwinDesk Fork.app" for process 168. Any missing tool,
// non-zero exit, unreadable field or empty requirement is a refusal (exit 1),
// so an unreadable app never passes.
'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const FORK_APP_ID = 'io.github.alexfoxtm.twindesk';
const FORK_TEAM_ID = '5H4D7574Z4';
const PREFIX = 'mac-upgrade-continuity';
const MAX_OUTPUT = 8 * 1024 * 1024;

class Refusal extends Error {}

function refuse(message) {
  throw new Refusal(message);
}

// argv only: file and args stay separate, and no shell is involved.
function defaultSpawn(file, args) {
  const result = spawnSync(file, args, {
    encoding: 'utf8',
    maxBuffer: MAX_OUTPUT,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  if (result.error) return { error: result.error, status: null, stdout: '', stderr: '' };
  return {
    status: result.status,
    signal: result.signal,
    stdout: result.stdout || '',
    stderr: result.stderr || '',
  };
}

function run(spawn, file, args, action = args[0]) {
  const result = spawn(file, args);
  if (result.error) refuse(`${file} could not be run (${result.error.code || 'error'})`);
  if (result.signal) refuse(`${file} was killed by ${result.signal}`);
  if (result.status !== 0) refuse(`${file} ${action} failed with exit ${result.status}`);
  return result;
}

function bundleIdentifier(spawn, app) {
  const plist = path.join(app, 'Contents', 'Info.plist');
  if (!fs.existsSync(plist)) refuse(`${app}: no Contents/Info.plist`);
  const result = run(spawn, 'plutil', ['-extract', 'CFBundleIdentifier', 'raw', '-o', '-', plist]);
  const id = result.stdout.trim();
  if (!id) refuse(`${app}: Info.plist has no CFBundleIdentifier`);
  return id;
}

function signatureFields(spawn, app) {
  // codesign writes the fields below to stderr.
  const result = run(spawn, 'codesign', ['--display', '--verbose=4', app]);
  const lines = `${result.stdout}\n${result.stderr}`.split(/\r?\n/);
  const values = (name) => lines
    .filter((line) => line.startsWith(`${name}=`))
    .map((line) => line.slice(name.length + 1));
  const identifier = values('Identifier');
  const team = values('TeamIdentifier');
  const signature = values('Signature');
  if (identifier.length !== 1 || !identifier[0]) refuse(`${app}: codesign display has no single Identifier`);
  if (team.length !== 1 || !team[0]) refuse(`${app}: codesign display has no single TeamIdentifier`);
  if (signature.length > 1) refuse(`${app}: codesign display has more than one Signature`);
  return { identifier: identifier[0], team: team[0], signature: signature[0] || '' };
}

function designatedRequirement(spawn, app) {
  // codesign -d -r- writes "designated => ..." to stdout.
  const result = run(spawn, 'codesign', ['--display', '--requirements', '-', app]);
  const lines = result.stdout.split(/\r?\n/);
  const found = [];
  for (let i = 0; i < lines.length; i++) {
    const match = /^designated => (.*)$/.exec(lines[i]);
    if (!match) continue;
    let requirement = match[1].trim();
    for (let j = i + 1; j < lines.length && /^\s+\S/.test(lines[j]); j++) {
      requirement += ` ${lines[j].trim()}`;
    }
    found.push(requirement);
  }
  if (found.length !== 1) refuse(`${app}: codesign display has no single designated requirement`);
  if (!found[0]) refuse(`${app}: designated requirement is empty`);
  return found[0];
}

function checkApp(spawn, app, team) {
  if (!fs.existsSync(app)) refuse(`${app}: not found`);
  if (!fs.statSync(app).isDirectory()) refuse(`${app}: not an app bundle`);

  const id = bundleIdentifier(spawn, app);
  if (id !== FORK_APP_ID) {
    refuse(`${app}: bundle identifier ${JSON.stringify(id)} is not the fork app ${FORK_APP_ID}`);
  }

  const signature = signatureFields(spawn, app);
  if (signature.signature === 'adhoc') {
    refuse(`${app}: ad-hoc signature; keychain and permission continuity need a real identity`);
  }
  if (signature.team === 'not set') refuse(`${app}: signature has no team`);
  if (signature.team !== team) refuse(`${app}: signed by team ${signature.team}, expected ${team}`);
  if (signature.identifier !== id) {
    refuse(`${app}: signature identifier ${JSON.stringify(signature.identifier)} does not match bundle identifier ${JSON.stringify(id)}`);
  }

  run(spawn, 'codesign', ['--verify', '--deep', '--strict', app]);
  return { id, team: signature.team, requirement: designatedRequirement(spawn, app) };
}

function mutuallySatisfied(spawn, oldApp, newApp, oldRequirement, newRequirement) {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'twindesk-upgrade-continuity.'));
  try {
    const oldFile = path.join(work, 'old.requirement');
    const newFile = path.join(work, 'new.requirement');
    fs.writeFileSync(oldFile, `${oldRequirement}\n`, { mode: 0o600 });
    fs.writeFileSync(newFile, `${newRequirement}\n`, { mode: 0o600 });
    // The old app must satisfy the new app's requirement, and the reverse.
    run(spawn, 'codesign', ['--verify', '--test-requirement', newFile, oldApp], '--test-requirement');
    run(spawn, 'codesign', ['--verify', '--test-requirement', oldFile, newApp], '--test-requirement');
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}

function diagnose({ oldApp, newApp, team = FORK_TEAM_ID, spawn = defaultSpawn } = {}) {
  if (!oldApp || !newApp) refuse('usage: mac-upgrade-continuity.js <old.app> <new.app> [--team TEAMID]');
  if (!/^[A-Z0-9]{10}$/.test(team)) refuse(`invalid team identifier: ${JSON.stringify(team)}`);
  // Resolve once, before any check: codesign reads a leading number as a
  // process id, so a relative "168/TwinDesk Fork.app" would be process 168.
  const oldPath = path.resolve(oldApp);
  const newPath = path.resolve(newApp);
  const old = checkApp(spawn, oldPath, team);
  const fresh = checkApp(spawn, newPath, team);
  mutuallySatisfied(spawn, oldPath, newPath, old.requirement, fresh.requirement);
  return { old, new: fresh, oldApp: oldPath, newApp: newPath };
}

function parseArgs(argv) {
  const apps = [];
  let team = FORK_TEAM_ID;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--team') {
      if (i + 1 >= argv.length) refuse('--team needs a value');
      team = argv[++i];
    } else if (argv[i].startsWith('--')) {
      refuse(`unknown option: ${argv[i]}`);
    } else {
      apps.push(argv[i]);
    }
  }
  if (apps.length !== 2) refuse('usage: mac-upgrade-continuity.js <old.app> <new.app> [--team TEAMID]');
  return { oldApp: apps[0], newApp: apps[1], team };
}

if (require.main === module) {
  try {
    const options = parseArgs(process.argv.slice(2));
    const report = diagnose(options);
    process.stdout.write(`${PREFIX} OK: ${report.oldApp} -> ${report.newApp}\n`);
    process.stdout.write(`  old: ${report.old.id} team ${report.old.team}\n`);
    process.stdout.write(`  new: ${report.new.id} team ${report.new.team}\n`);
    process.stdout.write('  designated requirements are mutually satisfied\n');
  } catch (error) {
    process.stderr.write(`${PREFIX}: ${error.message}\n`);
    process.exitCode = 1;
  }
}

module.exports = { Refusal, FORK_APP_ID, FORK_TEAM_ID, diagnose, parseArgs };
