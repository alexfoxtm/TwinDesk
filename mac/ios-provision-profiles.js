// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Renewal of TwinDesk's three development profiles through Xcode (developer mode,
// mac/ios-developer-sign.js). A free Personal Team only has Xcode-managed profiles, which only
// automatic signing renews. xcodebuild -help: "-allowProvisioningUpdates … For automatically signed
// targets, xcodebuild will create and update profiles, app IDs, and certificates." So each run is
// guarded so that only the three profiles change:
//   - the project (mac/ios-provision) has three empty targets with TwinDesk's existing bundle IDs
//     and no capabilities or entitlements, for team 5H4D7574Z4 only;
//   - the destination is the selected, already registered device; never
//     -allowProvisioningDeviceRegistration, never Apple ID mode or an account endpoint;
//   - before: the pinned certificate 80F731EE… (Apple Development, 86RNYWFF97) must be a valid
//     signing identity on this Mac (certificate and private key), or nothing runs;
//   - after: a new Apple Development identity fails the renewal and is reported, never revoked;
//   - Xcode reuses a valid profile, so the selected device's current TwinDesk profiles (exactly
//     these three IDs and team, in Xcode's UserData folder) are moved aside to a backup first. On
//     failure or abort they are moved back; on success the new profiles must list the device and
//     the pinned certificate, or the old ones are moved back. A backup that can't be restored is
//     kept, and recovered by the next run.
'use strict';

const { execFile } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const fsSync = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { promisify } = require('node:util');
const { pinnedIdentity, TEAM, IDENTITY, APP } = require('./ios-developer-sign.js');
const { redactDiagnostics: redact } = require('../shared/redact-diagnostics.js');

const IDS = [APP, APP + '.share', APP + '.broadcast'];
const UDID = /^(?:[a-f0-9]{8}-[a-f0-9]{16}|[a-f0-9]{40})$/i;
const PROJECT = path.join(__dirname, 'ios-provision');
const XCODE_PREFS = path.join(os.homedir(), 'Library/Preferences/com.apple.dt.Xcode.plist');
const PROFILES = path.join(os.homedir(), 'Library/Developer/Xcode/UserData/Provisioning Profiles');
const BACKUP_PREFIX = '.twindesk-profile-backup-';
const SIGN_IN = 'Sign in to Xcode › Settings › Accounts';
const NO_CERT = 'The Mac’s TwinDesk signing certificate is unavailable';
const NEW_CERT = 'Xcode created a new certificate. TwinDesk didn’t use or revoke it; check Xcode › Settings › Accounts';
const FAILED = 'Xcode could not renew TwinDesk’s profiles';
const MANAGED = 'Xcode manages TwinDesk’s profiles for this team. Renew them in Xcode; the current profiles stay in use until then';

// The exact, only xcodebuild command (work: a private copy of the project).
function args(work, udid) {
  return ['xcodebuild', '-project', path.join(work, 'TwinDeskProvision.xcodeproj'), '-scheme', 'App',
    '-configuration', 'Debug', '-destination', `id=${udid}`,
    '-derivedDataPath', path.join(work, 'build'), '-allowProvisioningUpdates',
    'CODE_SIGN_STYLE=Automatic', `DEVELOPMENT_TEAM=${TEAM}`, 'build'];
}

const WAIT_MS = 300000; // another TwinDesk renewal or xcodebuild; then the cached profiles are used
const POLL_MS = 2000;
const RETRY_MS = 3000; // one pause after a transient Metal toolchain or simulator download error

// The detailed renewal record keeps the whole sanitized failure. Secrets are removed first,
// with the same sanitizer the signing page and log use.
function clip(text) {
  return redact(text).replace(/\s+$/g, '');
}

// The hold file is the cross-process claim. link() publishes it with its owner already written,
// so a contender either sees that owner or does not see the file. The directory is only the
// pid record tests and a crashed owner can be recognized by; it is never the exclusion itself.
function holdPath(lock) {
  return `${lock}.hold`;
}

function pidOf(text) {
  const pid = Number(String(text || '').trim().split(':')[0]);
  return Number.isInteger(pid) && pid > 0 ? pid : 0;
}

function processAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === 'EPERM';
  }
}

function publishHold(hold, owner) {
  const tmp = `${hold}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  fsSync.writeFileSync(tmp, `${owner}\n`, { flag: 'wx', mode: 0o600 });
  try {
    fsSync.linkSync(tmp, hold);
  } finally {
    try { fsSync.unlinkSync(tmp); } catch { /* the publish already finished or the file was never linked */ }
  }
}

function holdState(hold) {
  let raw;
  try { raw = fsSync.readFileSync(hold, 'utf8'); } catch (error) {
    if (error.code === 'ENOENT') return { kind: 'absent' };
    return { kind: 'error', error };
  }
  const pid = pidOf(raw);
  if (!pid) return { kind: 'stale' };
  return processAlive(pid) ? { kind: 'live', pid } : { kind: 'stale', pid };
}

function rollbackHold(hold, owner) {
  try {
    if (fsSync.readFileSync(hold, 'utf8').trim() !== owner) return;
    fsSync.unlinkSync(hold);
  } catch { /* already gone */ }
}

function holdOwned(hold, owner) {
  let fd;
  try {
    fd = fsSync.openSync(hold, 'r');
    const got = fsSync.readFileSync(fd, 'utf8').trim();
    const openStat = fsSync.fstatSync(fd);
    if (got !== owner) return false;
    const current = fsSync.statSync(hold);
    return current.ino === openStat.ino && String(current.dev) === String(openStat.dev);
  } catch {
    return false;
  } finally {
    if (fd !== undefined) { try { fsSync.closeSync(fd); } catch { /* closed */ } }
  }
}

// Rename the hold aside, and delete it only when that renamed inode is still ours.
// A different owner's file is moved back.
function releaseHold(hold, owner) {
  if (!holdOwned(hold, owner)) return false;
  const grave = `${hold}.released-${owner.slice(-12)}`;
  let fd;
  try {
    fd = fsSync.openSync(hold, 'r');
    const openStat = fsSync.fstatSync(fd);
    fsSync.renameSync(hold, grave);
    const graveStat = fsSync.statSync(grave);
    const body = fsSync.readFileSync(grave, 'utf8').trim();
    if (graveStat.ino !== openStat.ino || String(graveStat.dev) !== String(openStat.dev) || body !== owner) {
      try { fsSync.renameSync(grave, hold); } catch { /* the path belongs to the replacement owner */ }
      return false;
    }
    fsSync.unlinkSync(grave);
    return true;
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  } finally {
    if (fd !== undefined) { try { fsSync.closeSync(fd); } catch { /* closed */ } }
  }
}

function takeOverHold(hold) {
  const state = holdState(hold);
  if (state.kind === 'absent') return true;
  if (state.kind !== 'stale') return false;
  const grave = `${hold}.stale-${process.pid}-${crypto.randomBytes(3).toString('hex')}`;
  try { fsSync.renameSync(hold, grave); } catch { return false; }
  let dead = false;
  try {
    const pid = pidOf(fsSync.readFileSync(grave, 'utf8'));
    dead = !pid || !processAlive(pid);
  } catch { dead = false; }
  if (!dead) {
    try { fsSync.renameSync(grave, hold); } catch { /* the live owner published a new file */ }
    return false;
  }
  try { fsSync.unlinkSync(grave); } catch { /* already removed */ }
  return true;
}

// One later try, and only for the diagnostic that failed. A simulator download's domain,
// status and phrase have to share a line; Code=2 on a different line does not borrow them.
// "Unable to resolve" is a failure. Code=0, and a line that only says the path resolved, are not.
function transientToolchain(output) {
  return String(output || '').split(/\r?\n/).some((line) => {
    if (/IDESimulatorFoundation/i.test(line) && /DownloadsError/i.test(line) && /(?:\bCode\s*=\s*2\b|\berror\s+2\b)/i.test(line)) return true;
    if (!/metal toolchain/i.test(line) || !/search[- ]?paths?/i.test(line)) return false;
    if (/\bcode\s*=\s*0\b/i.test(line)) return false;
    const failure = /\b(?:error|fail(?:ed|ure|ing)?|unable|cannot|can't|could\s+not|(?:did\s+not|not)\s+resolv\w*)\b/i.test(line);
    if (/\b(?:resolv\w+|succeed\w+|success(?:ful(?:ly)?)?)\b/i.test(line) && !failure) return false;
    return failure || /\bcode\s*=\s*[1-9]\d*\b/i.test(line);
  });
}

function xcodeName(token) {
  return path.basename(token).replace(/\.exe$/i, '') === 'xcodebuild';
}

// "Xcode - Release Candidate.app" is one path: the word after the hyphen is not a flag, and a
// later component still contains ".app". A real flag or a new absolute path ends the executable.
function hyphenContinuesPath(parts, index) {
  if (parts[index] !== '-') return false;
  const next = parts[index + 1] || '';
  if (!next || next.startsWith('-') || next.startsWith('/') || next.startsWith('\\') || /^[A-Za-z]:[\\/]/.test(next)) return false;
  return parts.slice(index + 1).some((part) => part.includes('.app') || part.includes('.exe'));
}

// An injected command line, which may have arguments. ps -o comm= is not parsed here: that field
// is the executable alone, spaces included, and its basename is compared whole.
function commandToken(line) {
  const text = String(line || '').trim();
  if (!text) return '';
  if (text[0] === '"' || text[0] === "'") {
    const end = text.indexOf(text[0], 1);
    return (end > 1 ? text.slice(1, end) : text.slice(1)).trim();
  }
  const parts = text.split(/\s+/);
  if (xcodeName(parts[0])) return parts[0];
  let acc = parts[0];
  for (let i = 1; i < parts.length; i++) {
    const part = parts[i];
    if (!hyphenContinuesPath(parts, i) && (part.startsWith('-') || part.startsWith('/') || part.startsWith('\\') || /^[A-Za-z]:[\\/]/.test(part))) {
      return xcodeName(acc) ? acc : parts[0];
    }
    acc += ` ${part}`;
    if (xcodeName(acc)) return acc;
  }
  return xcodeName(acc) ? acc : parts[0];
}

function isXcodebuild(entry) {
  if (!entry || typeof entry === 'string') return xcodeName(commandToken(entry));
  if (!entry.commandLine) return xcodeName(entry.line);
  return xcodeName(commandToken(entry.line));
}

function delay(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(Object.assign(new Error('The operation was aborted'), { name: 'AbortError' }));
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      reject(Object.assign(new Error('The operation was aborted'), { name: 'AbortError' }));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    if (typeof timer.unref === 'function') timer.unref();
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

// What xcodebuild said, in one of: current | account | managed | unavailable | failed.
function classify(output, code) {
  const text = String(output || '');
  if (/No Accounts?\b|No account for team|Accounts settings|accounts have valid credentials|not signed in/i.test(text)) return { state: 'account', message: SIGN_IN };
  if (/is Xcode managed, but signing settings require a manually managed profile/.test(text)) return { state: 'managed', message: MANAGED };
  if (/unable to find utility "xcodebuild"|requires Xcode|active developer directory .* is a command line tools instance/i.test(text)) return { state: 'unavailable', message: 'Install Xcode to renew TwinDesk’s profiles' };
  if (code === 0) return { state: 'current', message: '' };
  return { state: 'failed', message: FAILED };
}

// Apple Development identities (SHA-1) in `security find-identity -v -p codesigning` output.
function developmentIdentities(list) {
  return [...String(list).matchAll(/^\s*\d+\) ([A-F0-9]{40}) "Apple Development: [^"]*"\s*$/gm)].map((m) => m[1]).sort();
}

function create({
  exec = promisify(execFile), tmp = os.tmpdir(), project = PROJECT, prefs = XCODE_PREFS, profileDir = PROFILES,
  log = (line) => console.error(`ios-provision: ${line}`),
  processes = null, sleep = delay, now = Date.now, waitMs = WAIT_MS, pollMs = POLL_MS, retryWaitMs = RETRY_MS,
} = {}) {
  const run = async (signal, file, argv, timeout = 15000) => (await exec(file, argv, { signal, timeout, maxBuffer: 16 * 1024 * 1024 })).stdout;

  // Whether Xcode lists the pinned team for a signed-in account. Only team IDs are looked at; no
  // account names or credentials leave this function.
  async function account(signal) {
    try {
      const byAccount = JSON.parse(await run(signal, '/usr/bin/plutil', ['-extract', 'IDEProvisioningTeamByIdentifier', 'json', '-o', '-', prefs]));
      return Object.values(byAccount || {}).some((teams) => Array.isArray(teams) && teams.some((t) => t?.teamID === TEAM));
    } catch {
      signal?.throwIfAborted();
      return false;
    }
  }

  async function identities(signal) {
    return run(signal, '/usr/bin/security', ['find-identity', '-v', '-p', 'codesigning']);
  }

  // One profile's facts, or null when it isn't one of TwinDesk's for this team.
  async function inspect(file, work, signal) {
    try {
      const plist = path.join(work, 'inspect.plist');
      await fs.writeFile(plist, await run(signal, '/usr/bin/security', ['cms', '-D', '-i', file]));
      const get = async (key, format = 'raw') => (await run(signal, '/usr/bin/plutil', ['-extract', key, format, '-o', '-', plist])).trim();
      const ent = JSON.parse(await get('Entitlements', 'json'));
      const id = IDS.find((bundle) => ent['application-identifier'] === `${TEAM}.${bundle}`);
      const team = JSON.parse(await get('TeamIdentifier', 'json'));
      if (!id || ent['com.apple.developer.team-identifier'] !== TEAM || !Array.isArray(team) || !team.includes(TEAM)) return null;
      let devices = [];
      try { devices = JSON.parse(await get('ProvisionedDevices', 'json')); } catch { signal.throwIfAborted(); }
      let platform = [];
      try { platform = JSON.parse(await get('Platform', 'json')); } catch { signal.throwIfAborted(); }
      const ders = [...(await get('DeveloperCertificates', 'xml1')).matchAll(/<data>([^<]+)<\/data>/g)]
        .map((m) => Buffer.from(m[1].replace(/\s+/g, ''), 'base64'));
      const certs = ders.map((der) => crypto.createHash('sha1').update(der).digest('hex').toUpperCase());
      const leaf = ders.find((der, index) => certs[index] === IDENTITY);
      let certOk = false;
      if (leaf) {
        try {
          const cert = new crypto.X509Certificate(leaf);
          const at = now();
          certOk = cert.subject.split('\n').includes(`OU=${TEAM}`) && Date.parse(cert.validFrom) <= at && at < Date.parse(cert.validTo);
        } catch { signal.throwIfAborted(); }
      }
      return { id, devices: Array.isArray(devices) ? devices.map((d) => String(d).toUpperCase()) : [], certs,
        platform: Array.isArray(platform) ? platform : [], getTaskAllow: ent['get-task-allow'] === true,
        keychain: Array.isArray(ent['keychain-access-groups']) ? ent['keychain-access-groups'].map(String) : [], certOk,
        expires: Math.floor(Date.parse(await get('ExpirationDate')) / 1000) || 0 };
    } catch {
      signal.throwIfAborted();
      return null;
    }
  }

  // The installer can name every directory it accepts. The Xcode folder stays first.
  // The list is copied at the start of renew, before the lock wait.
  const watched = { dirs: [profileDir] };
  function useProfileDirs(dirs) {
    const next = [];
    const seen = new Set();
    const add = (dir) => {
      if (typeof dir !== 'string' || !dir) return;
      const resolved = path.resolve(dir);
      if (seen.has(resolved)) return;
      seen.add(resolved);
      next.push(dir);
    };
    add(profileDir);
    for (const dir of Array.isArray(dirs) ? dirs : []) add(dir);
    watched.dirs = next;
  }

  // TwinDesk's profiles for the device in one folder: [{name, file, id, devices, certs, expires}].
  // The installer accepts a regular file only. A symlink, including one in the second directory,
  // is not a profile it can select, so it cannot complete a set or justify deleting a backup.
  async function scanDir(dir, udid, work, signal) {
    let entries;
    try { entries = await fs.readdir(dir, { withFileTypes: true }); } catch (error) {
      if (error.code === 'ENOENT') return [];
      throw error;
    }
    const names = entries.filter((entry) => entry.isFile() && entry.name.endsWith('.mobileprovision')).map((entry) => entry.name).sort();
    const found = [];
    for (const name of names) {
      signal.throwIfAborted();
      const file = path.join(dir, name);
      const facts = await inspect(file, work, signal);
      if (facts && facts.devices.includes(udid)) found.push({ name, file, ...facts });
    }
    return found;
  }

  async function scan(udid, work, signal) {
    return scanDir(profileDir, udid, work, signal);
  }

  async function scanEligible(dirs, udid, work, signal) {
    const found = [];
    for (const dir of dirs) found.push(...await scanDir(dir, udid, work, signal));
    return found;
  }

  async function sameContent(left, right) {
    try {
      const [a, b] = await Promise.all([fs.readFile(left), fs.readFile(right)]);
      return a.equals(b);
    } catch {
      return false;
    }
  }

  // The occupant is kept outside the backup. A later recover must not treat it as another copy
  // of the profile, and deleting a finished backup must not delete it.
  async function parkConflict(target, name) {
    const dir = path.join(path.dirname(profileDir), '.twindesk-profile-conflict');
    await fs.mkdir(dir, { recursive: true });
    const parked = path.join(dir, `${name}.${crypto.randomBytes(4).toString('hex')}`);
    await fs.rename(target, parked);
    return parked;
  }

  // Moves each backed-up profile back. A same-name file that is already the backup is left in
  // place. When replace is set, a different file is parked aside and the backup is linked back.
  // Otherwise the file already on disk stays, and only a missing name is filled in. A backup
  // that still cannot be restored stays where it is.
  async function restore(backup, { replace = true } = {}) {
    let names = [];
    try { names = await fs.readdir(backup); } catch (error) { if (error.code === 'ENOENT') return true; throw error; }
    let ok = true;
    for (const name of names.filter((n) => n.endsWith('.mobileprovision'))) {
      const source = path.join(backup, name);
      const target = path.join(profileDir, name);
      try {
        await fs.link(source, target); // never replaces an existing file
        await fs.rm(source);
      } catch (error) {
        if (error.code !== 'EEXIST') {
          ok = false;
          log(`could not restore ${name}: ${redact(error.code || error.message)}; kept in ${backup}`);
          continue;
        }
        if (await sameContent(source, target)) {
          await fs.rm(source).catch(() => {});
          continue;
        }
        if (!replace) {
          await fs.rm(source).catch(() => { ok = false; });
          continue;
        }
        try {
          const parked = await parkConflict(target, name);
          await fs.link(source, target);
          await fs.rm(source);
          log(`kept the existing ${name} separately at ${parked}`);
        } catch (swapError) {
          ok = false;
          log(`could not restore ${name} over the existing file: ${redact(swapError.code || swapError.message)}; kept in ${backup}`);
        }
      }
    }
    if (ok) await fs.rm(backup, { recursive: true, force: true }).catch(() => {});
    return ok;
  }

  // Interrupted backups are compared with the active files in every supported directory before
  // any name is parked. The complete set with the later minimum expiry stays on disk.
  async function recover(udid, work, signal, dirs) {
    const parent = path.dirname(profileDir);
    let names = [];
    try { names = await fs.readdir(parent); } catch { return true; }
    const backups = names.filter((name) => name.startsWith(BACKUP_PREFIX)).sort();
    if (!backups.length) return true;
    let active = await scanEligible(dirs, udid, work, signal);
    for (const name of backups) {
      signal.throwIfAborted();
      const backup = path.join(parent, name);
      const backed = await scanDir(backup, udid, work, signal);
      const activeExpiry = earliestUsable(active, udid, now());
      const backupExpiry = earliestUsable(backed, udid, now());
      if (activeExpiry > 0 && backupExpiry <= activeExpiry) {
        await fs.rm(backup, { recursive: true, force: true });
        continue;
      }
      if (!await restore(backup, { replace: backupExpiry > activeExpiry })) return false;
      active = await scanEligible(dirs, udid, work, signal);
    }
    return true;
  }

  function usable(profile, udid, at) {
    if (!profile?.certOk || !profile.devices.includes(udid) || !profile.certs.includes(IDENTITY)) return false;
    if (!(profile.expires * 1000 > at) || profile.getTaskAllow !== true || !profile.platform.includes('iOS')) return false;
    const appId = `${TEAM}.${profile.id}`;
    return profile.keychain.some((group) => group === appId || group === `${TEAM}.*`);
  }

  // Earliest expiry of a complete, installer-acceptable set; 0 when any target is missing or unfit.
  function earliestUsable(found, udid, at) {
    let earliest = Infinity;
    for (const id of IDS) {
      const best = found.filter((profile) => profile.id === id && usable(profile, udid, at))
        .reduce((max, profile) => Math.max(max, profile.expires), 0);
      if (!best) return 0;
      earliest = Math.min(earliest, best);
    }
    return Number.isFinite(earliest) ? earliest : 0;
  }

  async function processList(signal) {
    if (!processes) {
      const stdout = String(await run(signal, '/bin/ps', ['-ax', '-o', 'comm=']) || '');
      return stdout.split('\n').map((line) => line.trim()).filter(Boolean).map((line) => ({ line, commandLine: false }));
    }
    const listed = await processes(signal);
    return (Array.isArray(listed) ? listed : String(listed || '').split('\n'))
      .map((line) => String(line).trim()).filter(Boolean)
      .map((line) => ({ line, commandLine: true }));
  }

  // True when no xcodebuild is running. An inventory failure is not "idle": wait out the budget,
  // then refuse to launch. The executable field is matched, so a tool whose argument ends in
  // xcodebuild does not count.
  async function clearToBuild(signal, budgetStart) {
    let told = false;
    for (;;) {
      signal.throwIfAborted();
      let commands;
      try {
        commands = await processList(signal);
      } catch (error) {
        signal.throwIfAborted();
        if (now() - budgetStart >= waitMs) {
          log(`could not list processes before xcodebuild: ${redact(error.code || error.message)}`);
          return false;
        }
        await sleep(pollMs, signal);
        continue;
      }
      if (!commands.some((entry) => isXcodebuild(entry))) return true;
      if (now() - budgetStart >= waitMs) {
        log('another xcodebuild is still running');
        return false;
      }
      if (!told) { log('waiting for another xcodebuild'); told = true; }
      await sleep(pollMs, signal);
    }
  }

  async function readLock(lock) {
    let dirStat;
    try { dirStat = await fs.lstat(lock); } catch (error) {
      if (error.code === 'ENOENT') return { kind: 'absent' };
      return { kind: 'error', error };
    }
    // stat would follow a dangling symlink and report the lock absent, then the next mkdir
    // retries forever. A symlink is not a lock directory.
    if (dirStat.isSymbolicLink() || !dirStat.isDirectory()) {
      return { kind: 'error', error: Object.assign(new Error('renewal lock is not a directory'), { code: 'ENOTDIR' }) };
    }
    let pidRaw;
    try { pidRaw = await fs.readFile(path.join(lock, 'pid'), 'utf8'); } catch (error) {
      if (error.code === 'ENOENT') return { kind: 'incomplete', mtimeMs: dirStat.mtimeMs };
      return { kind: 'error', error };
    }
    const pid = Number(String(pidRaw).trim());
    if (!Number.isInteger(pid) || pid <= 0) return { kind: 'incomplete', mtimeMs: dirStat.mtimeMs };
    try {
      process.kill(pid, 0);
      return { kind: 'live', pid };
    } catch (error) {
      if (error.code === 'EPERM') return { kind: 'live', pid };
      if (error.code === 'ESRCH') return { kind: 'stale', pid };
      return { kind: 'error', error };
    }
  }

  function heldError() {
    return Object.assign(new Error('renewal lock is held'), { code: 'EEXIST', held: true });
  }

  // The hold file appears with its owner in one link(), before mkdir yields. A delayed mkdir
  // callback still owns the claim. The directory is removed again only when this attempt created
  // it and it still names us.
  async function claim(lock) {
    const owner = `${process.pid}:${crypto.randomBytes(16).toString('hex')}`;
    const hold = holdPath(lock);
    let published = false;
    try {
      publishHold(hold, owner);
      published = true;
    } catch (error) {
      if (error.code === 'EEXIST') {
        if (holdState(hold).kind === 'live' || !takeOverHold(hold)) throw heldError();
        publishHold(hold, owner);
        published = true;
      } else if (error.code !== 'ENOENT') {
        throw error;
      }
    }
    let created = false;
    try {
      await fs.mkdir(lock);
      created = true;
      fsSync.writeFileSync(path.join(lock, 'pid'), `${process.pid}\n`, { flag: 'wx' });
      fsSync.writeFileSync(path.join(lock, 'owner'), `${owner}\n`, { flag: 'wx' });
      return owner;
    } catch (error) {
      if (published) rollbackHold(hold, owner);
      if (created) rollbackDirectory(lock, owner);
      throw error;
    }
  }

  function rollbackDirectory(lock, owner) {
    try {
      const got = fsSync.readFileSync(path.join(lock, 'owner'), 'utf8').trim();
      if (got && got !== owner) return;
    } catch (error) {
      if (error.code !== 'ENOENT') return;
    }
    try {
      const pid = Number(fsSync.readFileSync(path.join(lock, 'pid'), 'utf8').trim());
      if (pid && pid !== process.pid) return;
    } catch (error) {
      if (error.code !== 'ENOENT') return;
    }
    const retired = `${lock}.rollback-${owner.slice(-12)}`;
    try {
      fsSync.renameSync(lock, retired);
      fsSync.rmSync(retired, { recursive: true, force: true });
    } catch { /* a later stale check can recover a directory we could not finish */ }
  }

  // Move a dead owner's directory aside and put it back unless it is still that same dead pid.
  // A live hold, or a pid that is no longer the one we observed, is never deleted. ENOENT is not
  // success: someone else already took the path.
  async function takeOver(lock) {
    if (holdState(holdPath(lock)).kind === 'live') return false;
    const observed = await readLock(lock);
    if (observed.kind !== 'stale' || !observed.pid) return false;
    const retired = `${lock}.stale-${process.pid}-${crypto.randomBytes(4).toString('hex')}`;
    try {
      await fs.rename(lock, retired);
    } catch {
      return false;
    }
    const moved = await readLock(retired);
    if (moved.kind === 'stale' && moved.pid === observed.pid && holdState(holdPath(lock)).kind !== 'live') {
      await fs.rm(retired, { recursive: true, force: true }).catch(() => {});
      return true;
    }
    try { await fs.rename(retired, lock); } catch { /* the live owner is back at the lock path */ }
    return false;
  }

  async function release(lock, owner) {
    if (!owner) return;
    const hold = holdPath(lock);
    try {
      if (!holdOwned(hold, owner)) return;
      let dirOwner = '';
      try { dirOwner = fsSync.readFileSync(path.join(lock, 'owner'), 'utf8').trim(); } catch (error) {
        if (error.code !== 'ENOENT') throw error;
      }
      if (dirOwner === owner) {
        const retired = `${lock}.released-${owner.slice(-12)}`;
        fsSync.renameSync(lock, retired);
        let after = '';
        try { after = fsSync.readFileSync(path.join(retired, 'owner'), 'utf8').trim(); } catch { after = ''; }
        if (after !== owner) {
          try { fsSync.renameSync(retired, lock); } catch { /* the replacement owner keeps the path */ }
        } else {
          fsSync.rmSync(retired, { recursive: true, force: true });
        }
      }
      releaseHold(hold, owner);
    } catch (error) {
      if (error.code === 'ENOENT' || error.code === 'ENOTEMPTY') return;
      log(`could not release the renewal lock: ${redact(error.code || error.message)}`);
    }
  }

  async function renew(signal = new AbortController().signal, { udid, renewWithin, baselineExpiry, minExpiry } = {}) {
    const eligibleDirs = watched.dirs.slice();
    const xcodeDir = path.resolve(profileDir);
    signal.throwIfAborted();
    if (!UDID.test(udid || '')) return { state: 'failed', message: FAILED };
    udid = udid.toUpperCase();
    if (!await account(signal)) return { state: 'account', message: SIGN_IN };
    let before;
    try { before = await identities(signal); } catch { signal.throwIfAborted(); return { state: 'failed', message: NO_CERT }; }
    if (!pinnedIdentity(before)) return { state: 'failed', message: NO_CERT };

    // One renewal at a time on this Mac (the app and the CLI). Ownership is the hold file:
    // it appears only once its owner is written, and release deletes that same inode. A live
    // hold is waited out and its directory is never removed. A dead pid can be taken over once;
    // every further stale attempt stops at the wait deadline before another cleanup. A missing
    // parent or another filesystem error fails once. A competing xcodebuild is waited out too;
    // it is not killed.
    const lock = path.join(path.dirname(profileDir), '.twindesk-profile-renew.lock');
    let work;
    let backup;
    let restoreNeeded = false;
    let owner = '';
    try {
      const started = now();
      let announced = false;
      let staleTakes = 0;
      for (;;) {
        signal.throwIfAborted();
        try {
          owner = await claim(lock);
          break;
        } catch (error) {
          signal.throwIfAborted();
          const collision = error.held || error.code === 'EEXIST' || error.code === 'ENOTEMPTY';
          if (!collision) {
            log(`could not create the renewal lock: ${redact(error.code || error.message)}`);
            return { state: 'failed', message: FAILED };
          }
          if (error.held || holdState(holdPath(lock)).kind === 'live') {
            if (now() - started >= waitMs) {
              log('another renewal is running');
              return { state: 'failed', message: FAILED };
            }
            if (!announced) { log('waiting for the other renewal'); announced = true; }
            await sleep(pollMs, signal);
            continue;
          }
          const state = await readLock(lock);
          if (state.kind === 'error') {
            log(`could not read the renewal lock: ${redact(state.error.code || state.error.message)}`);
            return { state: 'failed', message: FAILED };
          }
          if (state.kind === 'stale') {
            if (staleTakes > 0 && now() - started >= waitMs) {
              log('could not create the renewal lock');
              return { state: 'failed', message: FAILED };
            }
            staleTakes += 1;
            if (await takeOver(lock)) continue;
          }
          if (now() - started >= waitMs) {
            log(state.kind === 'live' || state.kind === 'incomplete' ? 'another renewal is running' : 'could not create the renewal lock');
            return { state: 'failed', message: FAILED };
          }
          if (!announced) { log('waiting for the other renewal'); announced = true; }
          await sleep(pollMs, signal);
        }
      }
      const buildStart = now();
      if (!await clearToBuild(signal, buildStart)) return { state: 'failed', message: FAILED };
      work = await fs.mkdtemp(path.join(tmp, 'twindesk-ios-provision-'));
      // A private copy: the app's own Resources stay untouched (and signed).
      await fs.cp(project, path.join(work, 'project'), { recursive: true, filter: (src) => !/(?:^|\/)(?:build|xcuserdata)(?:\/|$)/.test(path.relative(project, src)) });
      if (!await recover(udid, work, signal, eligibleDirs)) return { state: 'failed', message: FAILED };
      // Both supported directories, under the lock, before anything is moved. A set split
      // across them is one floor: a later replacement may not be shorter.
      const combined = await scanEligible(eligibleDirs, udid, work, signal);
      const have = earliestUsable(combined, udid, now());
      const windowSec = Number(renewWithin);
      const askedBaseline = Number(baselineExpiry);
      const askedFloor = Number(minExpiry);
      const baseline = Math.max(have, Number.isFinite(askedBaseline) && askedBaseline > 0 ? askedBaseline : 0);
      const floor = Number.isFinite(askedFloor) && askedFloor > 0 ? askedFloor : 0;
      const meetsFloor = (expiry) => expiry > 0 && expiry >= baseline && (floor === 0 || expiry >= floor);
      // The other owner may have finished while this one waited. Do not move a set that is already
      // valid beyond the same threshold the install used.
      if (windowSec > 0 && have && have * 1000 - now() > windowSec * 1000) {
        log('profiles are still valid beyond the renewal window');
        return { state: 'current', message: '' };
      }
      const current = combined.filter((profile) => path.resolve(path.dirname(profile.file)) === xcodeDir);
      backup = await fs.mkdtemp(path.join(path.dirname(profileDir), BACKUP_PREFIX));
      restoreNeeded = true;
      for (const p of current) await fs.rename(p.file, path.join(backup, p.name)); // same volume: atomic
      if (current.length) log(`moved aside ${current.map((p) => `${p.id} ${p.name}`).join(', ')}`);

      const argv = args(path.join(work, 'project'), udid);
      const commandLine = ['/usr/bin/xcrun', ...argv].join(' ');
      const stillValid = (expiry) => windowSec > 0 && expiry && expiry * 1000 - now() > windowSec * 1000;
      const capture = async () => {
        if (!await clearToBuild(signal, buildStart)) return null;
        // The last wait is the one just above. A competitor may have supplied a valid set
        // during it, after the cache was checked and moved aside.
        const suppliedHave = earliestUsable(await scanEligible(eligibleDirs, udid, work, signal), udid, now());
        if (stillValid(suppliedHave) && meetsFloor(suppliedHave)) return { supplied: true, expiry: suppliedHave };
        let stdout = '';
        let stderr = '';
        let message = '';
        let code = 0;
        try {
          const r = await exec('/usr/bin/xcrun', argv, { signal, timeout: 300000, maxBuffer: 16 * 1024 * 1024 });
          stdout = String(r.stdout || '');
          stderr = String(r.stderr || '');
        } catch (error) {
          signal.throwIfAborted();
          stdout = String(error.stdout || '');
          stderr = String(error.stderr || '');
          message = String(error.message || '');
          if (error.code != null && error.code !== '') code = error.code;
          else if (error.signal) code = error.signal;
          else code = 1;
        }
        const output = `${stdout}\n${stderr}\n${message}`;
        if (code !== 0 && code !== '0') {
          const wroteStderr = stderr !== '';
          log(`command: ${redact(commandLine)}; status: ${code}; ${wroteStderr ? 'stderr' : 'message'}: ${clip(wroteStderr ? stderr : message)}`);
        }
        return { output, code };
      };
      const guard = async () => {
        let list;
        try { list = await identities(signal); } catch (error) {
          signal.throwIfAborted();
          log(`could not read signing identities after renewal: ${redact(error.code || error.message)}`);
          return { state: 'failed', message: FAILED };
        }
        const had = new Set(developmentIdentities(before));
        const added = developmentIdentities(list).filter((sha) => !had.has(sha));
        if (!added.length) return null;
        log(`new Apple Development identity after renewal: ${added.join(', ')} (not revoked)`);
        return { state: 'failed', message: NEW_CERT, identities: added };
      };
      let captured = await capture();
      if (!captured) return { state: 'failed', message: FAILED };
      let blocked = captured.supplied ? null : await guard();
      const failedCode = (code) => code !== 0 && code !== '0';
      if (!captured.supplied && !blocked && failedCode(captured.code) && transientToolchain(captured.output)) {
        log('transient Metal toolchain or IDESimulatorFoundation download error; retrying once');
        await sleep(retryWaitMs, signal);
        const again = await capture();
        if (again) {
          captured = again;
          blocked = again.supplied ? null : await guard();
        }
      }
      if (captured.supplied) {
        // The competitor's files are already the directory contents. Drop the backup before
        // returning, or the failure rollback puts the shorter set back on top of them.
        restoreNeeded = false;
        if (backup) await fs.rm(backup, { recursive: true, force: true });
        log('profiles are still valid beyond the renewal window');
        return { state: 'current', message: '' };
      }
      if (blocked) return blocked;
      const { output, code } = captured;
      const outcome = classify(output, code);
      if (outcome.state !== 'current') return outcome;
      // Keep the previous set unless the replacement is complete: device, pinned certificate,
      // iOS, entitlements, unexpired, and not earlier than the combined floor.
      const fresh = await scanEligible(eligibleDirs, udid, work, signal);
      const replacement = earliestUsable(fresh, udid, now());
      if (!meetsFloor(replacement)) {
        log('the new profiles don’t meet the device, identity, platform, or expiry checks');
        return { state: 'failed', message: FAILED };
      }
      restoreNeeded = false;
      await fs.rm(backup, { recursive: true, force: true }).catch(() => {});
      log(`renewed ${IDS.map((id) => `${id} until ${new Date(Math.max(...fresh.filter((p) => p.id === id).map((p) => p.expires)) * 1000).toISOString()}`).join(', ')}`);
      return { state: 'current', message: '' };
    } catch (error) {
      signal.throwIfAborted();
      log(`renewal stopped: ${redact(error.code || error.message)}`);
      return { state: 'failed', message: FAILED };
    } finally {
      if (restoreNeeded && backup && !await restore(backup).catch(() => false)) log(`profiles kept in ${backup}`);
      if (work) await fs.rm(work, { recursive: true, force: true }).catch(() => {});
      await release(lock, owner);
    }
  }

  return { account, renew, scan, recover, useProfileDirs };
}

module.exports = { create, args, classify, transientToolchain, developmentIdentities, SIGN_IN, NO_CERT, NEW_CERT, FAILED, MANAGED, PROJECT, PROFILES, TEAM, IDENTITY, IDS };
