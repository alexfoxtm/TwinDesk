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
  return redact(text);
}

// One exclusive lock, owned by this process. macOS open(O_EXLOCK|O_NONBLOCK) is released by the
// kernel when that fd closes, including when the process exits during initialization. The same
// gate file stays in place: unlinking it would let a waiter lock the old inode while another
// caller locked a new file. While the gate is held, the legacy directory is published too, so a
// build that only knows that directory sees a live owner. A volume without flock uses the legacy
// directory on its own.
const GATE_NAME = '.twindesk-profile-renew.lock.gate';
const LEGACY_NAME = '.twindesk-profile-renew.lock';
const GATE_OWNER = 'gate';
const LEGACY_INIT_MS = 5000;
const O_EXLOCK = 0x20; // <sys/fcntl.h> on macOS; Node does not publish it

function gateFlags() {
  return fs.constants.O_CREAT | fs.constants.O_RDWR | fs.constants.O_NONBLOCK | O_EXLOCK;
}

function renewalPaths(profileDir) {
  const legacy = path.join(path.dirname(profileDir), LEGACY_NAME);
  return { legacy, gate: path.join(path.dirname(profileDir), GATE_NAME), hold: `${legacy}.hold` };
}

function gateHeld(error) {
  return error && (error.code === 'EAGAIN' || error.code === 'EWOULDBLOCK');
}

function unsupportedLock(error) {
  return error && (error.code === 'ENOTSUP' || error.code === 'EOPNOTSUPP' || error.code === 'ENOTTY');
}

function tryRenewalGate(profileDir) {
  const file = renewalPaths(profileDir).gate;
  if (process.platform !== 'darwin') return { unsupported: true, file };
  try {
    return { fd: fsSync.openSync(file, gateFlags(), 0o600), file };
  } catch (error) {
    if (gateHeld(error)) return null;
    if (unsupportedLock(error)) return { unsupported: true, file };
    throw error;
  }
}

function releaseRenewalGate(gate) {
  if (!gate || gate.fd == null) return;
  const fd = gate.fd;
  gate.fd = null;
  try { fsSync.closeSync(fd); } catch { /* already closed */ }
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

function readLegacyPid(paths) {
  try { return pidOf(fsSync.readFileSync(path.join(paths.legacy, 'pid'), 'utf8')); }
  catch (error) {
    if (error.code === 'ENOENT') return 0;
    throw error;
  }
}

function legacyMarked(paths) {
  try { return fsSync.readFileSync(path.join(paths.legacy, 'owner'), 'utf8').trim() === GATE_OWNER; }
  catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
}

// The legacy directory is what an older caller excludes on. A marked directory belongs to a gate
// owner. An unmarked directory with no pid yet may still be publishing it; only an old one is
// abandoned. A regular file at the path is left untouched. Age uses the file clock, not the
// renewal deadline clock.
function legacyState(paths) {
  let st;
  try { st = fsSync.lstatSync(paths.legacy); }
  catch (error) {
    if (error.code === 'ENOENT') return { kind: 'absent' };
    return { kind: 'error', error };
  }
  if (st.isSymbolicLink()) {
    return { kind: 'error', error: Object.assign(new Error('renewal lock is not a directory'), { code: 'ENOTDIR' }) };
  }
  if (!st.isDirectory()) return { kind: 'file' };
  let pid = 0;
  let marked = false;
  try {
    pid = readLegacyPid(paths);
    marked = legacyMarked(paths);
  } catch (error) {
    return { kind: 'error', error };
  }
  const alive = !!(pid && processAlive(pid));
  if (marked) return { kind: 'marked', pid, alive };
  if (alive) return { kind: 'live', pid };
  if (!pid && Date.now() - st.mtimeMs < LEGACY_INIT_MS) return { kind: 'live', pid: 0, initializing: true };
  return { kind: 'stale', pid };
}

function legacyDisposition(state, gateHeldNow) {
  if (state.kind === 'absent') return 'clear';
  if (state.kind === 'file' || state.kind === 'error') return state.kind;
  if (state.kind === 'marked') return gateHeldNow || !state.alive ? 'stale' : 'live';
  if (state.kind === 'live') return 'live';
  return 'stale';
}

function removeStaleLegacy(paths) {
  let st;
  try { st = fsSync.lstatSync(paths.legacy); }
  catch (error) {
    if (error.code === 'ENOENT') return;
    throw error;
  }
  if (st.isSymbolicLink() || !st.isDirectory()) return;
  fsSync.rmSync(paths.legacy, { recursive: true, force: true });
  try { fsSync.unlinkSync(paths.hold); }
  catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
}

function publishLegacy(paths, mode) {
  fsSync.mkdirSync(paths.legacy);
  try {
    fsSync.writeFileSync(path.join(paths.legacy, 'pid'), String(process.pid));
    if (mode === 'gate') fsSync.writeFileSync(path.join(paths.legacy, 'owner'), `${GATE_OWNER}\n`);
  } catch (error) {
    try { fsSync.rmSync(paths.legacy, { recursive: true, force: true }); } catch { /* the caller reports the original error */ }
    throw error;
  }
}

function releaseOwnedLegacy(paths, mode) {
  let pid = '';
  try { pid = fsSync.readFileSync(path.join(paths.legacy, 'pid'), 'utf8').trim(); }
  catch (error) {
    if (error.code === 'ENOENT') return;
    throw error;
  }
  if (pid !== String(process.pid)) return;
  let owner = '';
  try { owner = fsSync.readFileSync(path.join(paths.legacy, 'owner'), 'utf8').trim(); }
  catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  if (mode === 'gate' && owner !== GATE_OWNER) return;
  if (mode === 'legacy' && owner !== '') return;
  fsSync.rmSync(paths.legacy, { recursive: true, force: true });
}

// One later try, and only for the diagnostic that failed. A simulator download's domain,
// status and phrase have to share a line; Code=2 on a different line does not borrow them.
// "Unable to resolve" is a failure. Code=0, and a line that only says the path resolved, are not.
function transientToolchain(output) {
  return String(output || '').split(/\r?\n/).some((line) => {
    const simulator = /IDESimulatorFoundation(?:\.\S*)?\s*DownloadsError\s+Code\s*=\s*(\d+)\b/i.exec(line);
    if (simulator) return Number(simulator[1]) === 2;
    if (!/metal toolchain/i.test(line) || !/search[- ]?paths?/i.test(line)) return false;
    if (/\bcode\s*=\s*0\b/i.test(line)) return false;
    const failure = /\b(?:error|fail(?:ed|ure|ing)?|unable|cannot|can't|could\s+not|(?:did\s+not|not)\s+resolv\w*)\b/i.test(line);
    if (/\b(?:resolv\w+|succeed\w+|success(?:ful(?:ly)?)?)\b/i.test(line) && !failure) return false;
    return failure || /\bcode\s*=\s*[1-9]\d*\b/i.test(line);
  });
}

function xcodeName(token) {
  return path.basename(token) === 'xcodebuild';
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

  async function isRegular(file) {
    try { return (await fs.lstat(file)).isFile(); }
    catch (error) {
      if (error.code === 'ENOENT') return false;
      throw error;
    }
  }

  // Same bytes count only when both paths are regular files. A symlink, even to those bytes,
  // is not the profile the installer can select and must not cause the regular copy to be deleted.
  async function sameRegular(left, right) {
    if (!await isRegular(left) || !await isRegular(right)) return false;
    const [a, b] = await Promise.all([fs.readFile(left), fs.readFile(right)]);
    return a.equals(b);
  }

  async function freeProvisionName(dir, name) {
    const ext = '.mobileprovision';
    const stem = name.endsWith(ext) ? name.slice(0, -ext.length) : name;
    for (let i = 1; i < 10000; i++) {
      const candidate = path.join(dir, `${stem}.twindesk-kept-${i}${ext}`);
      try { await fs.lstat(candidate); }
      catch (error) {
        if (error.code === 'ENOENT') return candidate;
        throw error;
      }
    }
    throw Object.assign(new Error('could not place the backed-up profile'), { code: 'EEXIST' });
  }

  // A failed attempt parks the file it wrote and puts the backup back at the original name.
  // The parked file is outside every directory the installer scans.
  async function parkConflict(target, name) {
    const dir = path.join(path.dirname(profileDir), '.twindesk-profile-conflict');
    await fs.mkdir(dir, { recursive: true });
    const parked = path.join(dir, `${name}.${crypto.randomBytes(4).toString('hex')}`);
    await fs.rename(target, parked);
    return parked;
  }

  // Moves each regular backed-up profile back. An identical regular file is a duplicate.
  // Without replace, a different file or a symlink keeps its name and the backup is linked
  // beside it, so another device's profile and a noncolliding split file are not deleted.
  // With replace, the name is given back to the backup. A backup that cannot be restored stays.
  async function restore(backup, { replace = true } = {}) {
    let names = [];
    try { names = await fs.readdir(backup); } catch (error) { if (error.code === 'ENOENT') return true; throw error; }
    let ok = true;
    for (const name of names.filter((n) => n.endsWith('.mobileprovision'))) {
      const source = path.join(backup, name);
      let sourceStat;
      try { sourceStat = await fs.lstat(source); }
      catch (error) {
        if (error.code === 'ENOENT') continue;
        ok = false;
        log(`could not restore ${name}: ${redact(error.code || error.message)}; kept in ${backup}`);
        continue;
      }
      if (!sourceStat.isFile()) continue;
      const target = path.join(profileDir, name);
      try {
        let occupied = true;
        try { await fs.lstat(target); }
        catch (error) {
          if (error.code !== 'ENOENT') throw error;
          occupied = false;
        }
        if (!occupied) {
          await fs.link(source, target);
          await fs.rm(source);
          continue;
        }
        if (await sameRegular(source, target)) {
          await fs.rm(source);
          continue;
        }
        if (!replace) {
          await fs.link(source, await freeProvisionName(profileDir, name));
          await fs.rm(source);
          continue;
        }
        const parked = await parkConflict(target, name);
        await fs.link(source, target);
        await fs.rm(source);
        log(`kept the existing ${name} separately at ${parked}`);
      } catch (error) {
        ok = false;
        log(`could not restore ${name}: ${redact(error.code || error.message)}; kept in ${backup}`);
      }
    }
    if (ok) {
      const left = await fs.readdir(backup).catch(() => null);
      let pending = false;
      for (const name of left || []) {
        if (!name.endsWith('.mobileprovision')) continue;
        if (await isRegular(path.join(backup, name))) pending = true;
      }
      if (left && !pending) await fs.rm(backup, { recursive: true, force: true }).catch(() => {});
    }
    return ok;
  }

  // Every interrupted backup is restored. Nothing is deleted because this device's score is
  // lower, or because the backup only covers another device. A colliding name stays, and the
  // backup is linked beside it. The installer chooses the latest valid profile per bundle id.
  async function recover(_udid, _work, signal) {
    const parent = path.dirname(profileDir);
    let names = [];
    try { names = await fs.readdir(parent); } catch { return true; }
    let ok = true;
    for (const name of names.filter((entry) => entry.startsWith(BACKUP_PREFIX)).sort()) {
      signal.throwIfAborted();
      ok = await restore(path.join(parent, name), { replace: false }) && ok;
    }
    return ok;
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

  // True when no xcodebuild is running. The executable basename is matched exactly, so a
  // different program whose name only begins with xcodebuild does not count. One inventory
  // failure is retried; a second is reported and does not use up the wait. After any wait,
  // a deadline that has passed does not launch, even if the list is then idle.
  async function clearToBuild(signal, budgetStart) {
    let told = false;
    let inventoryFailures = 0;
    let waited = false;
    const past = () => now() - budgetStart >= waitMs;
    for (;;) {
      signal.throwIfAborted();
      if (waited && past()) {
        log('the renewal wait ended before a build could start');
        return false;
      }
      let commands;
      try {
        commands = await processList(signal);
      } catch (error) {
        signal.throwIfAborted();
        inventoryFailures += 1;
        const detail = redact(error.code || error.message);
        const remaining = waitMs - (now() - budgetStart);
        if (inventoryFailures > 1 || !(remaining > 0)) {
          log(`could not list processes before xcodebuild: ${detail}`);
          return false;
        }
        await sleep(Math.min(pollMs, remaining), signal);
        waited = true;
        continue;
      }
      if (waited && past()) {
        log('the renewal wait ended before a build could start');
        return false;
      }
      if (!commands.some((entry) => isXcodebuild(entry))) return true;
      const remaining = waitMs - (now() - budgetStart);
      if (!(remaining > 0)) {
        log('another xcodebuild is still running');
        return false;
      }
      if (!told) { log('waiting for another xcodebuild'); told = true; }
      await sleep(Math.min(pollMs, remaining), signal);
      waited = true;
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

    // One renewal at a time on this Mac (the app and the CLI). The OS lock is released when this
    // process closes it or exits, including a crash before any pid is written. The legacy
    // directory is published for that whole hold and removed on the way out. A live legacy pid
    // is waited out and its directory is never removed. A directory that has not published a pid
    // is left alone until it is older than the init window. The deadline is checked before every
    // later acquire, and each sleep stops at the time still left. A missing parent or another
    // filesystem error fails once. A competing xcodebuild is waited out only when a build is
    // still required; it is not killed, and it is not started after the deadline.
    const paths = renewalPaths(profileDir);
    let work;
    let backup;
    let restoreNeeded = false;
    let gate = null;
    let legacyMode = '';
    let buildStart = 0;
    const releaseAll = () => {
      if (legacyMode) {
        const mode = legacyMode;
        legacyMode = '';
        try { releaseOwnedLegacy(paths, mode); }
        catch (error) {
          log(`could not release the renewal lock: ${redact(error.code || error.message)}`);
        }
      }
      if (!gate) return;
      const held = gate;
      gate = null;
      try { releaseRenewalGate(held); }
      catch (error) {
        log(`could not release the renewal lock: ${redact(error.code || error.message)}`);
      }
    };
    try {
      const started = now();
      let announced = false;
      let waited = false;
      const past = () => now() - started >= waitMs;
      const busyResult = () => {
        log('another renewal is running');
        return { state: 'failed', message: FAILED };
      };
      const pauseForOwner = async () => {
        const remaining = waitMs - (now() - started);
        if (!(remaining > 0)) return false;
        if (!announced) { log('waiting for the other renewal'); announced = true; }
        await sleep(Math.min(pollMs, remaining), signal);
        waited = true;
        return true;
      };
      for (;;) {
        signal.throwIfAborted();
        if (waited && past()) return busyResult();
        let opened = null;
        try {
          opened = tryRenewalGate(profileDir);
        } catch (error) {
          signal.throwIfAborted();
          log(`could not create the renewal lock: ${redact(error.code || error.message)}`);
          return { state: 'failed', message: FAILED };
        }
        const unsupported = !!(opened && opened.unsupported);
        if (!opened) {
          if (!await pauseForOwner()) return busyResult();
          continue;
        }
        if (!unsupported) gate = opened;
        const legacy = legacyState(paths);
        if (legacy.kind === 'error') {
          log(`could not read the renewal lock: ${redact(legacy.error.code || legacy.error.message)}`);
          return { state: 'failed', message: FAILED };
        }
        if (legacy.kind === 'file') {
          log('could not create the renewal lock: EEXIST');
          return { state: 'failed', message: FAILED };
        }
        if (legacyDisposition(legacy, !unsupported) === 'live') {
          if (gate) {
            const held = gate;
            gate = null;
            try { releaseRenewalGate(held); } catch { /* the next attempt opens it again */ }
          }
          if (!await pauseForOwner()) return busyResult();
          continue;
        }
        try {
          if (legacyDisposition(legacy, !unsupported) === 'stale') removeStaleLegacy(paths);
          legacyMode = unsupported ? 'legacy' : 'gate';
          publishLegacy(paths, legacyMode);
        } catch (error) {
          if (legacyMode) {
            try { releaseOwnedLegacy(paths, legacyMode); } catch { /* publish already removed a partial directory */ }
            legacyMode = '';
          }
          if (error.code === 'EEXIST') {
            if (gate) {
              const held = gate;
              gate = null;
              try { releaseRenewalGate(held); } catch { /* retried below */ }
            }
            if (!await pauseForOwner()) return busyResult();
            continue;
          }
          log(`could not create the renewal lock: ${redact(error.code || error.message)}`);
          return { state: 'failed', message: FAILED };
        }
        break;
      }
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
      // A cache that is already valid is signed from disk. It does not wait on xcodebuild or
      // on a process list, and it does not launch one.
      if (windowSec > 0 && have && have * 1000 - now() > windowSec * 1000) {
        log('profiles are still valid beyond the renewal window');
        return { state: 'current', message: '' };
      }
      buildStart = now();
      if (!await clearToBuild(signal, buildStart)) return { state: 'failed', message: FAILED };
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
        // The competitor's files stay where they are. Put back any backed-up profile whose
        // name is free, and keep a different file beside the new one, so another device's
        // coverage is not deleted and the newer set is not replaced.
        if (backup && !await restore(backup, { replace: false })) log(`profiles kept in ${backup}`);
        restoreNeeded = false;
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
      releaseAll();
    }
  }

  return { account, renew, scan, recover, useProfileDirs };
}

module.exports = {
  create, args, classify, transientToolchain, developmentIdentities, tryRenewalGate, releaseRenewalGate,
  SIGN_IN, NO_CERT, NEW_CERT, FAILED, MANAGED, PROJECT, PROFILES, TEAM, IDENTITY, IDS,
};
