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

// One exclusive lock, owned by this process. macOS open(O_EXLOCK|O_NONBLOCK) is released by the
// kernel when that fd closes, including when the process exits during initialization. The same
// gate file stays in place: unlinking it would let a waiter lock the old inode while another
// caller locked a new file. While the gate is held, a fully initialized legacy claim is published
// too, so a build that only knows that path sees a live owner. The claim is a symlink to a
// directory that already contains its pid; the canonical path is never an empty directory.
// A volume without flock uses that claim on its own. Old writers still use a real directory.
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

// A relative owned directory is the only symlink this publisher creates. Anything else at the
// lock path is left untouched, including a link whose target is absolute or nested.
function ownedLink(linkPath) {
  let target = '';
  try { target = fsSync.readlinkSync(linkPath); }
  catch { return ''; }
  if (!target || path.isAbsolute(target) || target.split(/[\\/]/).length !== 1) return '';
  const prefix = `${LEGACY_NAME}.owned-`;
  return target.startsWith(prefix) ? target : '';
}

function claimFrom(paths, st) {
  let pid = 0;
  let marked = false;
  try {
    pid = readLegacyPid(paths);
    marked = legacyMarked(paths);
  } catch (error) {
    return { kind: 'error', error };
  }
  const alive = !!(pid && processAlive(pid));
  const inode = { dev: st.dev, ino: st.ino, symlink: st.isSymbolicLink() };
  if (marked) return { kind: 'marked', pid, alive, ...inode };
  if (alive) return { kind: 'live', pid, ...inode };
  if (!st.isSymbolicLink() && !pid && Date.now() - st.mtimeMs < LEGACY_INIT_MS) {
    return { kind: 'live', pid: 0, initializing: true, ...inode };
  }
  return { kind: 'stale', pid, ...inode };
}

// The legacy path is what an older caller excludes on. A current claim is a symlink to a
// directory that already contains its pid. An older claim is a real directory: one with no pid
// yet may still be publishing, and only an old one is abandoned. A regular file, or a symlink
// this publisher did not create, is left untouched. Two old writers are a separate inherited
// case. Age uses the file clock, not the renewal deadline clock.
function legacyState(paths) {
  let st;
  try { st = fsSync.lstatSync(paths.legacy); }
  catch (error) {
    if (error.code === 'ENOENT') return { kind: 'absent' };
    return { kind: 'error', error };
  }
  if (st.isSymbolicLink()) {
    if (!ownedLink(paths.legacy)) {
      return { kind: 'error', error: Object.assign(new Error('renewal lock is not a directory'), { code: 'ENOTDIR' }) };
    }
    try {
      if (!fsSync.statSync(paths.legacy).isDirectory()) {
        return { kind: 'error', error: Object.assign(new Error('renewal lock is not a directory'), { code: 'ENOTDIR' }) };
      }
    } catch (error) {
      if (error.code === 'ENOENT') return { kind: 'stale', pid: 0, dev: st.dev, ino: st.ino, symlink: true };
      return { kind: 'error', error };
    }
    return claimFrom(paths, st);
  }
  if (!st.isDirectory()) return { kind: 'file' };
  return claimFrom(paths, st);
}

function legacyDisposition(state, gateHeldNow) {
  if (state.kind === 'absent') return 'clear';
  if (state.kind === 'file' || state.kind === 'error') return state.kind;
  if (state.kind === 'marked') return gateHeldNow || !state.alive ? 'stale' : 'live';
  if (state.kind === 'live') return 'live';
  return 'stale';
}

function sameLegacy(paths, expected) {
  let st;
  try { st = fsSync.lstatSync(paths.legacy); }
  catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
  if (st.isSymbolicLink()) return !ownedLink(paths.legacy) ? false : (!expected || (st.dev === expected.dev && st.ino === expected.ino));
  if (!st.isDirectory()) return false;
  return !expected || (st.dev === expected.dev && st.ino === expected.ino);
}

// The inode is checked again immediately before the delete. A directory that was replaced, or
// that published a live owner after the first look, stays.
function removeStaleLegacy(paths, expected, gateHeldNow) {
  if (!sameLegacy(paths, expected)) return;
  // A marked directory belongs to whoever held the kernel gate. Pass that evidence through:
  // a reused pid must not make the directory look live while this invocation holds the gate.
  // An unmarked directory is left alone unless it is already stale. Two old writers are a
  // separate inherited case and are not taken over here.
  if (legacyDisposition(legacyState(paths), gateHeldNow === true) !== 'stale') return;
  if (!sameLegacy(paths, expected)) return;
  let st;
  try { st = fsSync.lstatSync(paths.legacy); }
  catch (error) {
    if (error.code === 'ENOENT') return;
    throw error;
  }
  if (st.isSymbolicLink()) {
    const base = ownedLink(paths.legacy);
    fsSync.unlinkSync(paths.legacy);
    if (base) fsSync.rmSync(path.join(path.dirname(paths.legacy), base), { recursive: true, force: true });
  } else {
    fsSync.rmSync(paths.legacy, { recursive: true, force: true });
  }
  try { fsSync.unlinkSync(paths.hold); }
  catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
}

// The pid and owner are written before the canonical path exists. symlink does not replace an
// existing claim, so an older empty directory and a finished claim are both left in place.
function publishLegacy(paths, mode) {
  const parent = path.dirname(paths.legacy);
  const owned = fsSync.mkdtempSync(path.join(parent, `${LEGACY_NAME}.owned-`));
  const base = path.basename(owned);
  let published = false;
  try {
    fsSync.writeFileSync(path.join(owned, 'pid'), String(process.pid), { mode: 0o600 });
    if (mode === 'gate') fsSync.writeFileSync(path.join(owned, 'owner'), `${GATE_OWNER}\n`, { mode: 0o600 });
    fsSync.symlinkSync(base, paths.legacy);
    published = true;
    if (fsSync.readFileSync(path.join(paths.legacy, 'pid'), 'utf8').trim() !== String(process.pid)) {
      throw Object.assign(new Error('renewal lock exists'), { code: 'EEXIST' });
    }
  } catch (error) {
    if (published) {
      try { fsSync.unlinkSync(paths.legacy); } catch { /* the owned directory is removed next */ }
    }
    try { fsSync.rmSync(owned, { recursive: true, force: true }); } catch { /* the caller reports the original error */ }
    throw error;
  }
}

function stageOwned(name) {
  for (const prefix of [`${LEGACY_NAME}.stage-`, `${LEGACY_NAME}.owned-`]) {
    if (name.startsWith(prefix) && /^[A-Za-z0-9]{6}$/.test(name.slice(prefix.length))) return true;
  }
  return false;
}

// Abandoned stages from this publisher only. The suffix is the one mkdtemp generates, and the
// directory holds a pid (and maybe the gate owner) for a process that is gone. A live pid, an
// unexpected entry, or an owner this publisher did not write is left alone.
function reclaimStages(dir) {
  let names = [];
  try { names = fsSync.readdirSync(dir); } catch { return; }
  for (const name of names) {
    if (!stageOwned(name)) continue;
    const full = path.join(dir, name);
    try {
      const st = fsSync.lstatSync(full);
      if (st.isSymbolicLink() || !st.isDirectory()) continue;
      const entries = fsSync.readdirSync(full);
      if (!entries.length || entries.some((entry) => entry !== 'pid' && entry !== 'owner')) continue;
      if (!entries.includes('pid')) continue;
      const pid = pidOf(fsSync.readFileSync(path.join(full, 'pid'), 'utf8'));
      if (!pid || processAlive(pid)) continue;
      if (entries.includes('owner')) {
        const owner = fsSync.readFileSync(path.join(full, 'owner'), 'utf8').trim();
        if (owner !== GATE_OWNER) continue;
      }
      fsSync.rmSync(full, { recursive: true, force: true });
    } catch { /* the publish error is the one the caller reports */ }
  }
}

function releaseOwnedLegacy(paths, mode) {
  let st;
  try { st = fsSync.lstatSync(paths.legacy); }
  catch (error) {
    if (error.code === 'ENOENT') return;
    throw error;
  }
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
  if (st.isSymbolicLink()) {
    const base = ownedLink(paths.legacy);
    fsSync.unlinkSync(paths.legacy);
    if (base) fsSync.rmSync(path.join(path.dirname(paths.legacy), base), { recursive: true, force: true });
    return;
  }
  fsSync.rmSync(paths.legacy, { recursive: true, force: true });
}

// One later try, and only for the diagnostic that failed. Each simulator status is its own
// match: Code=0 does not authorize a retry and does not hide a later Code=2. A Metal search-path
// failure is read from that clause alone. Code=0, a path that resolved, and a later account
// failure are not a Metal failure.
// The failure has to belong to the Metal search-path operation. Dots inside a path stay in that
// operation. A comma starts another clause: a resolved or informational clause does not hide a
// later Metal failure, and it does not by itself authorize a retry. "without error" is not a
// failure. A sentence end is a period followed by whitespace, not ".app".
function metalOperationFailed(sentence) {
  const clauses = String(sentence || '').split(',');
  for (const clause of clauses) {
    if (!/metal toolchain/i.test(clause) || !/search[- ]?paths?/i.test(clause)) continue;
    if (/\bcode\s*=\s*[1-9]\d*\b/i.test(clause)) return true;
    if (/\bcode\s*=\s*0\b/i.test(clause)) continue;
    const examined = clause.replace(/\b(?:no|without|zero)\s+(?:an?\s+)?errors?\b/ig, ' ');
    const failure = /\b(?:error|fail(?:ed|ure|ing)?|unable|cannot|can't|could\s+not|(?:did\s+not|not)\s+resolv\w*|not\s+found)\b/i.test(examined);
    if (failure) return true;
  }
  return false;
}

function diagnosticSentences(line) {
  const sentences = [];
  let start = 0;
  for (let i = 0; i < line.length; i += 1) {
    const c = line[i];
    if (c === ';' || c === '\n' || (c === '.' && /\s/.test(line[i + 1] || ''))) {
      sentences.push(line.slice(start, i));
      start = i + 1;
    }
  }
  sentences.push(line.slice(start));
  return sentences;
}

function transientToolchain(output) {
  const text = String(output || '');
  const simulator = /IDESimulatorFoundation(?:\.\S*)?\s*DownloadsError\s+Code\s*=\s*(\d+)\b/gi;
  let match;
  while ((match = simulator.exec(text))) {
    if (Number(match[1]) === 2) return true;
  }
  return text.split(/\r?\n/).some((line) => diagnosticSentences(line).some((sentence) => metalOperationFailed(sentence)));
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
    // Referenced through settlement. The standalone installer has no other handle, and an
    // unreferenced wait lets Node exit during the retry or the lock pause.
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
      return { unreadable: true };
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
  async function scanDir(dir, udid, work, signal, quality) {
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
      if (facts?.unreadable) {
        if (quality) quality.complete = false;
        continue;
      }
      if (facts && facts.devices.includes(udid)) found.push({ name, file, ...facts });
    }
    return found;
  }

  async function scan(udid, work, signal) {
    return scanDir(profileDir, udid, work, signal);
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

  function installable(profile, at) {
    if (!profile?.certOk || !profile.certs?.includes(IDENTITY)) return false;
    if (!(profile.expires * 1000 > at) || profile.getTaskAllow !== true || !profile.platform?.includes('iOS')) return false;
    const appId = `${TEAM}.${profile.id}`;
    return profile.keychain.some((group) => group === appId || group === `${TEAM}.*`);
  }

  // Regular TwinDesk profiles in the directories the installer can see. Symlinks are not profiles.
  async function listedProfiles(dirs, work, signal) {
    const found = [];
    for (const dir of dirs) {
      let entries;
      try { entries = await fs.readdir(dir, { withFileTypes: true }); }
      catch (error) {
        if (error.code === 'ENOENT') continue;
        throw error;
      }
      for (const entry of entries) {
        if (!entry.isFile() || !entry.name.endsWith('.mobileprovision')) continue;
        signal.throwIfAborted();
        const file = path.join(dir, entry.name);
        const facts = await inspect(file, work, signal);
        if (facts && !facts.unreadable) found.push({ name: entry.name, file, ...facts });
      }
    }
    return found;
  }

  const DETAIL_CAP = 1024 * 1024;
  const SUMMARY_CAP = 64 * 1024;

  // UTF-8 bytes, not UTF-16 units. The walk stops before a second copy of the tail is built.
  function utf8Prefix(text, budget) {
    const source = String(text ?? '');
    let bytes = 0;
    let end = 0;
    while (end < source.length) {
      const code = source.charCodeAt(end);
      let units = 1;
      let width = 1;
      if (code >= 0x80 && code < 0x800) width = 2;
      else if (code >= 0xD800 && code <= 0xDBFF) {
        const next = source.charCodeAt(end + 1);
        if (next >= 0xDC00 && next <= 0xDFFF) { width = 4; units = 2; }
        else width = 3;
      } else if (code >= 0x800) width = 3;
      if (bytes + width > budget) break;
      bytes += width;
      end += units;
    }
    return { text: end === source.length ? source : source.slice(0, end), truncated: end < source.length };
  }

  function detailText(text) {
    const input = utf8Prefix(text, DETAIL_CAP);
    const clean = redact(input.text);
    const output = utf8Prefix(clean, DETAIL_CAP);
    if (!input.truncated && !output.truncated) return output.text;
    return `${output.text}\n[truncated]`;
  }

  const LABEL_ONLY = /^(?:(?:password|passwd|token|secret|authorization|credential|api[_-]?key|cookie)\b\s*[:=]?\s*)+$/i;

  // A short sanitized line for the page. A credential label, a mask, or punctuation is not a cause.
  function causeLine(text) {
    const clean = redact(utf8Prefix(text, SUMMARY_CAP).text);
    const cap = clean.length > 4096 ? clean.slice(0, 4096) : clean;
    for (const raw of cap.split(/\r?\n/)) {
      let a = 0;
      let b = raw.length;
      while (a < b && (raw[a] === ' ' || raw[a] === '\t')) a += 1;
      while (b > a && (raw[b - 1] === ' ' || raw[b - 1] === '\t')) b -= 1;
      const line = raw.slice(a, b);
      if (!line || line === '[redacted]' || line === '[private key]' || /^[\[\]{}"]+$/.test(line)) continue;
      const masked = /\[(?:redacted|private key)\]/.test(line);
      let visible = line.replace(/\[(?:redacted|private key)\]/g, '').trim();
      visible = visible.replace(/^[\s"'{},:[\]]+|[\s"'{},:[\]]+$/g, '').trim();
      if (!visible || LABEL_ONLY.test(visible)) continue;
      if (masked) {
        visible = visible.replace(/\b(?:password|passwd|token|secret|authorization|credential|api[_-]?key|cookie)\b\s*[:=]?\s*/gi, '');
        visible = visible.replace(/^[\s"'{},:[\]]+|[\s"'{},:[\]]+$/g, '').trim();
      }
      if (!visible || LABEL_ONLY.test(visible) || visible.length < 8) continue;
      return visible.slice(0, 180);
    }
    return '';
  }

  function withCause(outcome, stderr, message, stdout) {
    if (!outcome || outcome.state === 'current' || outcome.state === 'account' || outcome.state === 'managed' || outcome.state === 'unavailable' || outcome.message === NO_CERT) return outcome;
    if (outcome.identityCheckFailed === true || (Array.isArray(outcome.identities) && outcome.identities.length > 0)) return outcome;
    const reason = causeLine(stderr) || causeLine(message) || causeLine(stdout);
    if (!reason || String(outcome.message || '').includes(reason)) return outcome;
    return { ...outcome, message: `${outcome.message} (${reason})` };
  }

  async function backupDirs() {
    const parent = path.dirname(profileDir);
    let names = [];
    try { names = await fs.readdir(parent); } catch { return []; }
    return names.filter((entry) => entry.startsWith(BACKUP_PREFIX)).sort().map((entry) => path.join(parent, entry));
  }

  async function dropBackupIfEmpty(backup) {
    const left = await fs.readdir(backup).catch(() => null);
    if (!left) return;
    for (const name of left) {
      if (!name.endsWith('.mobileprovision')) continue;
      if (await isRegular(path.join(backup, name))) return;
    }
    await fs.rm(backup, { recursive: true, force: true }).catch(() => {});
  }

  // Free original names go back before temp, account, or the other profile directory is required.
  // An occupied name is left for the later comparison. An unreadable name stays occupied.
  async function restoreFreeNames(backup) {
    let names = [];
    try { names = await fs.readdir(backup); } catch (error) { if (error.code === 'ENOENT') return true; throw error; }
    let ok = true;
    for (const name of names.filter((entry) => entry.endsWith('.mobileprovision')).sort()) {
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
        await fs.lstat(target);
        continue;
      } catch (error) {
        if (error.code !== 'ENOENT') {
          ok = false;
          log(`could not restore ${name}: ${redact(error.code || error.message)}; kept in ${backup}`);
          continue;
        }
      }
      try {
        await fs.link(source, target);
        await fs.rm(source);
      } catch (error) {
        ok = false;
        log(`could not restore ${name}: ${redact(error.code || error.message)}; kept in ${backup}`);
      }
    }
    if (ok) await dropBackupIfEmpty(backup);
    return ok;
  }

  // Occupied names: identical bytes are one file. Anything else stays where it is, and the backup
  // is linked under a free eligible name. Coverage may drop a backup only when identity was
  // verified and another installable profile already covers every device at the same or a later
  // expiry. An unknown, unrelated, or unreadable occupant is never moved.
  async function restoreOccupied(backup, dirs, work, signal, allowCoverage) {
    let names = [];
    try { names = await fs.readdir(backup); } catch (error) { if (error.code === 'ENOENT') return true; throw error; }
    let present = null;
    if (allowCoverage) {
      try { present = await listedProfiles(dirs, work, signal); }
      catch (error) {
        signal.throwIfAborted();
        present = null;
      }
    }
    const at = now();
    let ok = true;
    for (const name of names.filter((entry) => entry.endsWith('.mobileprovision')).sort()) {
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
        let occupant = null;
        try { occupant = await fs.lstat(target); }
        catch (error) {
          if (error.code !== 'ENOENT') throw error;
        }
        let same = false;
        if (occupant) {
          try { same = await sameRegular(source, target); }
          catch (error) {
            signal.throwIfAborted();
            same = false;
          }
        }
        if (same) {
          await fs.rm(source);
          continue;
        }
        let covered = false;
        if (present) {
          try {
            const facts = await inspect(source, work, signal);
            covered = !!facts && !facts.unreadable && facts.devices.length > 0 && facts.devices.every((device) => present.some((profile) =>
              profile.id === facts.id && installable(profile, at) && profile.devices.includes(device) && profile.expires >= facts.expires));
          } catch (error) {
            signal.throwIfAborted();
            covered = false;
          }
        }
        if (covered) {
          await fs.rm(source);
          continue;
        }
        await fs.link(source, occupant ? await freeProvisionName(profileDir, name) : target);
        await fs.rm(source);
      } catch (error) {
        signal.throwIfAborted();
        ok = false;
        log(`could not restore ${name}: ${redact(error.code || error.message)}; kept in ${backup}`);
      }
    }
    if (ok) await dropBackupIfEmpty(backup);
    return ok;
  }

  // A pending attempt keeps its backup bytes. A missing original name is linked back; an occupied
  // name and every unrelated file stay where they are.
  async function retainOriginals(dir) {
    let names = [];
    try { names = await fs.readdir(dir); }
    catch (error) { if (error.code === 'ENOENT') return true; throw error; }
    for (const name of names.filter((entry) => entry.endsWith('.mobileprovision')).sort()) {
      const source = path.join(dir, name);
      let sourceStat;
      try { sourceStat = await fs.lstat(source); }
      catch (error) {
        if (error.code === 'ENOENT') continue;
        throw error;
      }
      if (!sourceStat.isFile()) continue;
      const target = path.join(profileDir, name);
      try {
        await fs.lstat(target);
        continue;
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
      }
      await fs.link(source, target);
    }
    return true;
  }

  async function restoreFree(signal) {
    let ok = true;
    for (const backup of await backupDirs()) {
      signal.throwIfAborted();
      ok = await restoreFreeNames(backup) && ok;
    }
    return ok;
  }

  async function restoreOccupiedBackups(dirs, work, signal, allowCoverage) {
    let ok = true;
    for (const backup of await backupDirs()) {
      signal.throwIfAborted();
      ok = await restoreOccupied(backup, dirs, work, signal, allowCoverage) && ok;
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

  async function renew(signal = new AbortController().signal, { udid, renewWithin, baselineExpiry, minExpiry } = {}) {
    const eligibleDirs = watched.dirs.slice();
    const xcodeDir = path.resolve(profileDir);
    signal.throwIfAborted();
    if (!UDID.test(udid || '')) return { state: 'failed', message: FAILED };
    udid = udid.toUpperCase();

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
    let gate = null;
    let legacyMode = '';
    let allowCoverage = false;
    let blockedResult = null;
    let identityVerified = false;
    let attemptStarted = false;
    const safeLog = (line) => {
      try { log(line); } catch { /* a diagnostic must not replace the renewal result or skip the gate */ }
    };
    const releaseAll = () => {
      const mode = legacyMode;
      legacyMode = '';
      const held = gate;
      gate = null;
      try {
        if (mode) releaseOwnedLegacy(paths, mode);
      } catch (error) {
        safeLog(`could not release the renewal lock: ${redact(error.code || error.message)}`);
      } finally {
        try { if (held) releaseRenewalGate(held); }
        catch (error) {
          safeLog(`could not release the renewal lock: ${redact(error.code || error.message)}`);
        }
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
          if (!unsupported) reclaimStages(path.dirname(paths.legacy));
          if (legacyDisposition(legacy, !unsupported) === 'stale') removeStaleLegacy(paths, legacy, !unsupported);
          legacyMode = unsupported ? 'legacy' : 'gate';
          publishLegacy(paths, legacyMode);
        } catch (error) {
          if (legacyMode) {
            try { releaseOwnedLegacy(paths, legacyMode); } catch { /* publish already removed a partial directory */ }
            legacyMode = '';
          }
          // A populated destination is the same contention as an existing directory. Release only
          // happens for a directory this invocation published; releaseOwnedLegacy checks the pid.
          if (error.code === 'EEXIST' || error.code === 'ENOTEMPTY') {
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
      const windowSec = Number(renewWithin);
      const askedBaseline = Number(baselineExpiry);
      const askedFloor = Number(minExpiry);
      const floor = Number.isFinite(askedFloor) && askedFloor > 0 ? askedFloor : 0;
      const beyond = (expiry) => windowSec > 0 && expiry > 0 && expiry * 1000 - now() > windowSec * 1000;
      let baseline = 0;
      const adoptFloor = (have) => {
        const asked = Number.isFinite(askedBaseline) && askedBaseline > 0 ? askedBaseline : 0;
        const observed = Number(have) > 0 ? Number(have) : 0;
        baseline = Math.max(baseline, observed, asked);
      };
      const meets = (expiry) => expiry > 0 && expiry >= baseline && (floor === 0 || expiry >= floor);
      let baselineIdentities = '';
      const pinOk = async () => {
        try { baselineIdentities = await identities(signal); }
        catch (error) {
          signal.throwIfAborted();
          return false;
        }
        return pinnedIdentity(baselineIdentities);
      };
      const guard = async (baselineList) => {
        let list;
        try { list = await identities(signal); }
        catch (error) {
          signal.throwIfAborted();
          const blocked = { state: 'failed', message: FAILED, identityCheckFailed: true };
          blockedResult = blocked;
          identityVerified = false;
          allowCoverage = false;
          safeLog(`could not read signing identities after renewal: ${redact(error.code || error.message)}`);
          return blocked;
        }
        const had = new Set(developmentIdentities(baselineList));
        const added = developmentIdentities(list).filter((sha) => !had.has(sha));
        if (!added.length) {
          identityVerified = true;
          return null;
        }
        const blocked = { state: 'failed', message: NEW_CERT, identities: added, identityCheckFailed: true };
        blockedResult = blocked;
        identityVerified = false;
        allowCoverage = false;
        safeLog(`new Apple Development identity after renewal: ${added.join(', ')} (not revoked)`);
        return blocked;
      };
      // A leftover backup is an unverified attempt, including one that moved nothing. A saved
      // identity list is the baseline from before that attempt. Live files newer than the backup
      // are not a cache hit. Original bytes stay in the backup until a later check passes.
      const measure = async (dirs) => {
        const scratch = await fs.mkdtemp(path.join(tmp, 'twindesk-ios-provision-'));
        try {
          const quality = { complete: true };
          const foundNow = [];
          let max = 0;
          let count = 0;
          for (const dir of dirs) {
            let names = [];
            try { names = await fs.readdir(dir); }
            catch { quality.complete = false; continue; }
            count += names.filter((name) => name.endsWith('.mobileprovision')).length;
            try { foundNow.push(...await scanDir(dir, udid, scratch, signal, quality)); }
            catch (error) {
              signal.throwIfAborted();
              quality.complete = false;
            }
          }
          for (const profile of foundNow) if (profile.expires > max) max = profile.expires;
          return { complete: quality.complete, expiry: quality.complete ? earliestUsable(foundNow, udid, now()) : 0, max, count };
        } finally {
          await fs.rm(scratch, { recursive: true, force: true }).catch(() => {});
        }
      };
      const readBaseline = async (dirs) => {
        for (const dir of dirs) {
          try { return await fs.readFile(path.join(dir, '.identity-baseline'), 'utf8'); }
          catch (error) { if (error.code !== 'ENOENT') return null; }
        }
        return null;
      };
      const preexisting = await backupDirs();
      let holdWitness = false;
      if (preexisting.length) {
        const saved = await readBaseline(preexisting);
        if (saved != null) {
          if (!await pinOk()) return { state: 'failed', message: NO_CERT };
          const had = new Set(developmentIdentities(saved));
          const added = developmentIdentities(baselineIdentities).filter((sha) => !had.has(sha));
          if (added.length) {
            identityVerified = false;
            allowCoverage = false;
            for (const dir of preexisting) {
              try { await retainOriginals(dir); } catch { /* the backup remains the witness */ }
            }
            const blocked = { state: 'failed', message: NEW_CERT, identities: added, identityCheckFailed: true };
            blockedResult = blocked;
            safeLog(`new Apple Development identity after renewal: ${added.join(', ')} (not revoked)`);
            return blocked;
          }
          // The saved list matches. Live files newer than this backup are still unverified output.
          const snap = await measure(preexisting);
          const live = await measure([profileDir]);
          const unverifiedOutput = (snap.max > 0 && live.max > snap.max) || (snap.count === 0 && live.count > 0);
          if (unverifiedOutput && snap.complete && beyond(snap.expiry)) {
            for (const dir of preexisting) {
              try { await retainOriginals(dir); } catch { /* the backup remains the witness */ }
            }
            safeLog('profiles are still valid beyond the renewal window');
            return { state: 'current', message: '' };
          }
          holdWitness = unverifiedOutput;
        }
      }
      if (!holdWitness) {
        if (!await restoreFree(signal)) return { state: 'failed', message: FAILED };
        if (!await restoreOccupiedBackups(eligibleDirs, null, signal, false)) return { state: 'failed', message: FAILED };
      }
      work = await fs.mkdtemp(path.join(tmp, 'twindesk-ios-provision-'));
      const scanQuality = { complete: true };
      const readSet = async () => {
        scanQuality.complete = true;
        const foundNow = [];
        for (const dir of eligibleDirs) {
          try { foundNow.push(...await scanDir(dir, udid, work, signal, scanQuality)); }
          catch (error) {
            signal.throwIfAborted();
            scanQuality.complete = false;
          }
        }
        return foundNow;
      };
      let found = await readSet();
      let have = scanQuality.complete ? earliestUsable(found, udid, now()) : 0;
      // A cache that is already valid, and that has no pending attempt, is signed from disk.
      if (!preexisting.length && beyond(have)) {
        safeLog('profiles are still valid beyond the renewal window');
        return { state: 'current', message: '' };
      }
      if (scanQuality.complete && !holdWitness) adoptFloor(have);
      const deadlineLive = () => !(waitMs > 0) || now() - started < waitMs;
      const rescanAdopt = async () => {
        try { found = await readSet(); }
        catch (error) {
          signal.throwIfAborted();
          scanQuality.complete = false;
          return 0;
        }
        if (!scanQuality.complete) return 0;
        const expiry = earliestUsable(found, udid, now());
        if (expiry > 0) adoptFloor(expiry);
        return expiry;
      };
      // above is null on the first attempt. A retry passes the last complete expiry, and only a
      // strictly higher complete set is a different one. An incomplete scan is not evidence.
      const qualifies = (expiry, above) => beyond(expiry) && meets(expiry) && (above == null || expiry > above);
      const acceptSet = async (above) => {
        if (holdWitness) return null;
        const expiry = await rescanAdopt();
        if (!qualifies(expiry, above)) return null;
        safeLog('profiles are still valid beyond the renewal window');
        return { state: 'current', message: '' };
      };
      if (preexisting.length && !holdWitness && beyond(have)) {
        safeLog('profiles are still valid beyond the renewal window');
        return { state: 'current', message: '' };
      }
      if (!await account(signal)) return { state: 'account', message: SIGN_IN };
      if (!await pinOk()) return { state: 'failed', message: NO_CERT };
      // A private copy: the app's own Resources stay untouched (and signed).
      await fs.cp(project, path.join(work, 'project'), { recursive: true, filter: (src) => !/(?:^|\/)(?:build|xcuserdata)(?:\/|$)/.test(path.relative(project, src)) });
      const argv = args(path.join(work, 'project'), udid);
      const commandLine = ['/usr/bin/xcrun', ...argv].join(' ');
      let displaced = false;
      const moveAside = async () => {
        // A pending snapshot stays the witness. Files moved for this launch go beside the work
        // copy so they are not added to that snapshot and are not a second cache.
        if (holdWitness) {
          const aside = path.join(work, 'aside');
          await fs.mkdir(aside, { recursive: true });
          const moving = found.filter((profile) => path.resolve(path.dirname(profile.file)) === xcodeDir);
          for (const profile of moving) {
            let dest = path.join(aside, profile.name);
            try { await fs.lstat(dest); dest = await freeProvisionName(aside, profile.name); }
            catch (error) { if (error.code !== 'ENOENT') throw error; }
            await fs.rename(profile.file, dest);
          }
          if (moving.length) safeLog(`moved aside ${moving.map((profile) => `${profile.id} ${profile.name}`).join(', ')}`);
          return;
        }
        if (!backup) {
          backup = await fs.mkdtemp(path.join(path.dirname(profileDir), BACKUP_PREFIX));
          if (baselineIdentities) {
            await fs.writeFile(path.join(backup, '.identity-baseline'), baselineIdentities, { flag: 'wx', mode: 0o600 }).catch((error) => {
              if (error.code !== 'EEXIST') throw error;
            });
          }
        }
        const moving = found.filter((profile) => path.resolve(path.dirname(profile.file)) === xcodeDir);
        if (!moving.length) return;
        for (const profile of moving) {
          let dest = path.join(backup, profile.name);
          try { await fs.lstat(dest); dest = await freeProvisionName(backup, profile.name); }
          catch (error) { if (error.code !== 'ENOENT') throw error; }
          await fs.rename(profile.file, dest);
        }
        safeLog(`moved aside ${moving.map((profile) => `${profile.id} ${profile.name}`).join(', ')}`);
      };
      const unwindMoved = async () => {
        if (holdWitness) {
          if (!displaced || attemptStarted) return;
          const aside = path.join(work, 'aside');
          let names = [];
          try { names = await fs.readdir(aside); } catch { displaced = false; return; }
          for (const name of names.filter((entry) => entry.endsWith('.mobileprovision'))) {
            const source = path.join(aside, name);
            const target = path.join(profileDir, name);
            try { await fs.lstat(target); continue; }
            catch (error) { if (error.code !== 'ENOENT') throw error; }
            await fs.rename(source, target);
          }
          displaced = false;
          return;
        }
        if (!backup || !displaced || attemptStarted) return;
        const cleanup = new AbortController();
        let restored = false;
        try { restored = await restoreOccupied(backup, eligibleDirs, work, cleanup.signal, false); }
        catch { restored = false; }
        if (restored) {
          displaced = false;
          backup = null;
        }
      };
      const execCommand = async () => {
        signal.throwIfAborted();
        identityVerified = false;
        attemptStarted = true;
        let stdout = '';
        let stderr = '';
        let message = '';
        let code = 0;
        try {
          const ran = await exec('/usr/bin/xcrun', argv, { signal, timeout: 300000, maxBuffer: 16 * 1024 * 1024 });
          stdout = String(ran.stdout || '');
          stderr = String(ran.stderr || '');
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
        const blocked = await guard(baselineIdentities);
        const failed = code !== 0 && code !== '0';
        if (failed) {
          const wroteStderr = stderr !== '';
          safeLog(`command: ${commandLine}; status: ${code}; ${wroteStderr ? 'stderr' : 'message'}: ${detailText(wroteStderr ? stderr : message)}`);
        }
        return { output, stdout, stderr, message, code, failed, blocked };
      };
      // Pin, then one idle observation. Profiles move only after idle, and the next idle
      // observation is the last awaited step before launch. A busy result unwinds first.
      const launchIfIdle = async (above) => {
        let told = false;
        let waited = false;
        let inventoryFailures = 0;
        for (;;) {
          signal.throwIfAborted();
          if (waited && !deadlineLive()) {
            await unwindMoved();
            safeLog('the renewal wait ended before a build could start');
            return await acceptSet(above) || { state: 'failed', message: FAILED };
          }
          if (!deadlineLive()) {
            await unwindMoved();
            return await acceptSet(above) || { state: 'failed', message: FAILED };
          }
          if (!await pinOk()) {
            await unwindMoved();
            return { state: 'failed', message: NO_CERT };
          }
          if (!deadlineLive()) {
            await unwindMoved();
            return await acceptSet(above) || { state: 'failed', message: FAILED };
          }
          let commands;
          try {
            commands = await processList(signal);
            inventoryFailures = 0;
          } catch (error) {
            signal.throwIfAborted();
            inventoryFailures += 1;
            const remaining = waitMs - (now() - started);
            if (inventoryFailures > 1 || !(remaining > 0)) {
              await unwindMoved();
              safeLog(`could not list processes before xcodebuild: ${redact(error.code || error.message)}`);
              return { state: 'failed', message: FAILED };
            }
            await unwindMoved();
            await sleep(Math.min(pollMs, remaining), signal);
            waited = true;
            continue;
          }
          signal.throwIfAborted();
          if (!deadlineLive()) {
            await unwindMoved();
            if (waited) safeLog('the renewal wait ended before a build could start');
            return await acceptSet(above) || { state: 'failed', message: FAILED };
          }
          if (commands.some((entry) => isXcodebuild(entry))) {
            if (displaced && attemptStarted && backup) {
              try { await retainOriginals(backup); } catch { /* the witness stays */ }
              displaced = false;
            } else {
              await unwindMoved();
            }
            const remaining = waitMs - (now() - started);
            if (!(remaining > 0)) {
              safeLog('another xcodebuild is still running');
              return await acceptSet(above) || { state: 'failed', message: FAILED };
            }
            if (!told) { safeLog('waiting for another xcodebuild'); told = true; }
            await sleep(Math.min(pollMs, remaining), signal);
            waited = true;
            const ready = await acceptSet(above);
            if (ready) return ready;
            continue;
          }
          if (!displaced) {
            found = await readSet();
            await moveAside();
            displaced = true;
            continue;
          }
          signal.throwIfAborted();
          if (!deadlineLive()) {
            await unwindMoved();
            return await acceptSet(above) || { state: 'failed', message: FAILED };
          }
          return null;
        }
      };
      let held = await launchIfIdle(null);
      if (held) return held;
      let captured = await execCommand();
      displaced = false;
      if (captured.blocked) return blockedResult;
      if (captured.failed && transientToolchain(captured.output)) {
        const observe = async () => {
          try {
            const scanned = await readSet();
            const complete = scanQuality.complete;
            const expiry = complete ? earliestUsable(scanned, udid, now()) : 0;
            if (complete && expiry > 0) adoptFloor(expiry);
            return { complete, expiry };
          } catch (error) {
            signal.throwIfAborted();
            return { complete: false, expiry: 0 };
          }
        };
        const seen = await observe();
        let pause = retryWaitMs;
        if (waitMs > 0) {
          const left = waitMs - (now() - started);
          if (!(left > 0)) return withCause(classify(captured.output, captured.code), captured.stderr, captured.message, captured.stdout);
          pause = Math.min(retryWaitMs, left);
        }
        await sleep(pause, signal);
        const after = await observe();
        if (seen.complete && after.complete && after.expiry > seen.expiry && beyond(after.expiry) && meets(after.expiry)) {
          safeLog('profiles are still valid beyond the renewal window');
          return { state: 'current', message: '' };
        }
        held = await launchIfIdle(seen.complete ? seen.expiry : Number.POSITIVE_INFINITY);
        if (held) return held.state === 'current' ? held : withCause(held, captured.stderr, captured.message, captured.stdout);
        safeLog('transient Metal toolchain or IDESimulatorFoundation download error; retrying once');
        captured = await execCommand();
        displaced = false;
        if (captured.blocked) return blockedResult;
      }
      const outcome = classify(captured.output, captured.code);
      if (outcome.state !== 'current') return withCause(outcome, captured.stderr, captured.message, captured.stdout);
      const fresh = await readSet();
      const replacement = scanQuality.complete ? earliestUsable(fresh, udid, now()) : 0;
      if (replacement > 0) adoptFloor(replacement);
      if (!meets(replacement)) {
        safeLog('the new profiles don’t meet the device, identity, platform, or expiry checks');
        return { state: 'failed', message: FAILED };
      }
      allowCoverage = true;
      const when = (id) => fresh.filter((profile) => profile.id === id && usable(profile, udid, now()))
        .reduce((max, profile) => Math.max(max, profile.expires), 0);
      safeLog(`renewed ${IDS.map((id) => `${id} until ${new Date(when(id) * 1000).toISOString()}`).join(', ')}`);
      return { state: 'current', message: '', built: true };
    } catch (error) {
      signal.throwIfAborted();
      if (blockedResult) return blockedResult;
      safeLog(`renewal stopped: ${redact(error.code || error.message)}`);
      return { state: 'failed', message: FAILED };
    } finally {
      try {
        const cleanup = new AbortController();
        const dirs = new Set(await backupDirs());
        if (backup) dirs.add(backup);
        let restored = true;
        try {
          for (const dir of dirs) {
            restored = (identityVerified
              ? await restoreOccupied(dir, eligibleDirs, work, cleanup.signal, allowCoverage)
              : await retainOriginals(dir)) && restored;
          }
        } catch { restored = false; }
        if (!restored && backup) safeLog(`profiles kept in ${backup}`);
        if (work) await fs.rm(work, { recursive: true, force: true }).catch(() => {});
      } finally {
        releaseAll();
      }
    }
  }

  async function recover(workDir, signal, dirs) {
    const active = signal && typeof signal.throwIfAborted === 'function' ? signal : new AbortController().signal;
    const directories = Array.isArray(dirs) && dirs.length ? dirs : watched.dirs.slice();
    const free = await restoreFree(active);
    // An interrupted backup is put back. Coverage cannot retire it, and a missing work directory
    // does not block the free-name restore: an occupied name keeps both files.
    return await restoreOccupiedBackups(directories, workDir || null, active, false) && free;
  }

  async function pendingAttempt() {
    return (await backupDirs()).length > 0;
  }

  return { account, renew, scan, recover, useProfileDirs, pendingAttempt };
}

module.exports = {
  create, args, classify, transientToolchain, developmentIdentities, tryRenewalGate, releaseRenewalGate,
  SIGN_IN, NO_CERT, NEW_CERT, FAILED, MANAGED, PROJECT, PROFILES, TEAM, IDENTITY, IDS,
};
