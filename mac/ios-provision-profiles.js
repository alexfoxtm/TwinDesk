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
const INCOMPLETE_MS = 2000; // a lock directory with no pid yet: the owner is still publishing it

// A quoted secret may contain escaped quotes. Stop at the matching quote, not the first one.
function consumeQuoted(text, start, quote) {
  let i = start + 1;
  while (i < text.length) {
    if (text[i] === '\\') { i += 2; continue; }
    if (text[i] === quote) return i + 1;
    if (text[i] === '\n') return i;
    i += 1;
  }
  return text.length;
}

function consumeSecretValue(text, start) {
  let i = start;
  while (i < text.length && /\s/.test(text[i])) i += 1;
  if (text[i] === '"') return consumeQuoted(text, i, '"');
  if (text[i] === "'") return consumeQuoted(text, i, "'");
  const bare = /\S+/.exec(text.slice(i));
  return i + (bare ? bare[0].length : 0);
}

// Whole authorization values, then complete password, token, secret and credential fields.
// Structured text is consumed before it is clipped or written.
function redact(text) {
  const s = String(text ?? '')
    .replace(/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g, '[private key]')
    .replace(/\b(authorization)(\s*[:=]\s*)[^\n]*/gi, '$1$2[redacted]');
  const key = /((?:["']?)[A-Za-z0-9_.-]*(?:password|passwd|token|secret|authorization|credential)[A-Za-z0-9_.-]*(?:["']?))(\s*[:=]\s*)/gi;
  let out = '';
  let last = 0;
  for (const match of s.matchAll(key)) {
    const valueAt = match.index + match[0].length;
    if (valueAt < last) continue;
    out += s.slice(last, valueAt);
    out += '[redacted]';
    last = consumeSecretValue(s, valueAt);
  }
  return out + s.slice(last);
}

// The detailed renewal record keeps the whole sanitized failure. Secrets are removed first.
function clip(text) {
  return redact(text).replace(/\s+$/g, '');
}

// One later try: a Metal toolchain search-path failure on the same line (with or without a
// numeric code), or IDESimulatorFoundation DownloadsError Code=2. A line that only says the
// search path resolved does not count, and neither does an ordinary provisioning failure.
function transientToolchain(output) {
  const text = String(output || '');
  if (/(?:Code\s*=\s*2\b|\berror\s+2\b)/i.test(text) && /IDESimulatorFoundation/i.test(text) && /DownloadsError/i.test(text)) return true;
  return text.split(/\r?\n/).some((line) => {
    if (!/metal toolchain/i.test(line) || !/search[- ]?paths?/i.test(line)) return false;
    if (/\b(resolv\w+|succeed\w+|success(?:ful(?:ly)?)?)\b/i.test(line) && !/\b(error|fail)\b/i.test(line)) return false;
    return /\b(error|fail(?:ed|ure)?)\b/i.test(line) || /code\s*=\s*\d+/i.test(line);
  });
}

function xcodeName(token) {
  return path.basename(token).replace(/\.exe$/i, '') === 'xcodebuild';
}

// The executable only. ps -o comm= is that name. A command= line is still accepted: an
// unquoted path may contain spaces (Xcode Beta.app) until the first argument. A later
// argument whose path ends in xcodebuild does not count, and a new absolute path is an argument.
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
    if (part.startsWith('-') || part.startsWith('/') || part.startsWith('\\') || /^[A-Za-z]:[\\/]/.test(part)) break;
    acc += ` ${part}`;
    if (xcodeName(acc)) return acc;
  }
  return parts[0];
}

function isXcodebuild(line) {
  return xcodeName(commandToken(line));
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

  // TwinDesk's profiles for the device in Xcode's folder: [{name, file, id, devices, certs, expires}].
  async function scan(udid, work, signal) {
    let names;
    try { names = await fs.readdir(profileDir); } catch (error) {
      if (error.code === 'ENOENT') return [];
      throw error;
    }
    const found = [];
    for (const name of names.filter((n) => n.endsWith('.mobileprovision')).sort()) {
      signal.throwIfAborted();
      const file = path.join(profileDir, name);
      const facts = await inspect(file, work, signal);
      if (facts && facts.devices.includes(udid)) found.push({ name, file, ...facts });
    }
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
  // place. A different file is parked aside and the backup is linked back. That success is
  // repeatable: the backup copy is removed, so the next recover does not hit the same collision.
  // A backup that still cannot be restored stays where it is.
  async function restore(backup) {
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

  // Backups left by an interrupted run go back first.
  async function recover() {
    let names = [];
    try { names = await fs.readdir(path.dirname(profileDir)); } catch { return true; }
    let ok = true;
    for (const name of names.filter((n) => n.startsWith(BACKUP_PREFIX))) ok = await restore(path.join(path.dirname(profileDir), name)) && ok;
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
    const listed = processes
      ? await processes(signal)
      : String(await run(signal, '/bin/ps', ['-ax', '-o', 'comm=']) || '').split('\n');
    return (Array.isArray(listed) ? listed : String(listed || '').split('\n')).map((line) => String(line).trim()).filter(Boolean);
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
      if (!commands.some(isXcodebuild)) return true;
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

  function classifyLock(state) {
    if (state.kind === 'incomplete' && Date.now() - state.mtimeMs >= INCOMPLETE_MS) return { kind: 'stale' };
    return state;
  }

  // mkdir is the claim. Pid and owner are published synchronously, before this function
  // yields, so a contender never observes a directory that does not yet name a live owner.
  // The awaited write repeats that same pid. A directory we did not finish publishing is
  // removed only when it is still ours.
  async function claim(lock) {
    await fs.mkdir(lock);
    const owner = `${process.pid}:${crypto.randomBytes(16).toString('hex')}`;
    const pidPath = path.join(lock, 'pid');
    const claimText = `${process.pid}\n`;
    try {
      fsSync.writeFileSync(pidPath, claimText, { flag: 'wx' });
      fsSync.writeFileSync(path.join(lock, 'owner'), `${owner}\n`, { flag: 'wx' });
      await fs.writeFile(pidPath, claimText, { flag: 'r+' });
      return owner;
    } catch (error) {
      await rollbackClaim(lock, owner);
      throw error;
    }
  }

  async function rollbackClaim(lock, owner) {
    try {
      const got = await fs.readFile(path.join(lock, 'owner'), 'utf8').catch((error) => {
        if (error.code === 'ENOENT') return '';
        throw error;
      });
      if (String(got).trim() && String(got).trim() !== owner) return;
      const pidRaw = await fs.readFile(path.join(lock, 'pid'), 'utf8').catch((error) => {
        if (error.code === 'ENOENT') return '';
        throw error;
      });
      const pid = Number(String(pidRaw).trim());
      if (pid && pid !== process.pid) return;
      const retired = `${lock}.rollback-${owner.slice(-12)}`;
      await fs.rename(lock, retired);
      await fs.rm(retired, { recursive: true, force: true });
    } catch { /* a later stale check can recover a directory we could not finish */ }
  }

  async function takeOver(lock) {
    const state = classifyLock(await readLock(lock));
    if (state.kind !== 'stale') return false;
    const retired = `${lock}.stale-${process.pid}-${crypto.randomBytes(4).toString('hex')}`;
    try {
      await fs.rename(lock, retired);
    } catch (error) {
      if (error.code === 'ENOENT') return true;
      return false;
    }
    // The rename can move a lock that a live owner published after we decided this one was
    // stale. Put that directory back. Only the stale claim we observed is deleted.
    const moved = classifyLock(await readLock(retired));
    if (moved.kind !== 'stale' || moved.pid !== state.pid) {
      try { await fs.rename(retired, lock); } catch { /* the path was claimed again; keep the displaced directory */ }
      return false;
    }
    await fs.rm(retired, { recursive: true, force: true }).catch(() => {});
    return true;
  }

  async function release(lock, owner) {
    if (!owner) return;
    try {
      const got = String(await fs.readFile(path.join(lock, 'owner'), 'utf8')).trim();
      if (got !== owner) return;
      const retired = `${lock}.released-${owner.slice(-12)}`;
      await fs.rename(lock, retired);
      await fs.rm(retired, { recursive: true, force: true });
    } catch (error) {
      if (error.code === 'ENOENT' || error.code === 'ENOTEMPTY') return;
      log(`could not release the renewal lock: ${redact(error.code || error.message)}`);
    }
  }

  async function renew(signal = new AbortController().signal, { udid, renewWithin, baselineExpiry, minExpiry } = {}) {
    signal.throwIfAborted();
    if (!UDID.test(udid || '')) return { state: 'failed', message: FAILED };
    udid = udid.toUpperCase();
    if (!await account(signal)) return { state: 'account', message: SIGN_IN };
    let before;
    try { before = await identities(signal); } catch { signal.throwIfAborted(); return { state: 'failed', message: NO_CERT }; }
    if (!pinnedIdentity(before)) return { state: 'failed', message: NO_CERT };

    // One renewal at a time on this Mac (the app and the CLI). The claim directory appears with
    // its pid and owner already written. A live owner is waited out and never deleted. A dead
    // pid, or an unpublished directory older than the publish window, can be taken over, and the
    // removed directory is checked again so a live owner published in that path is put back.
    // Every retry, including a missing lock after a collision, stops at the wait deadline. A
    // missing parent or another filesystem error fails once. A competing xcodebuild is waited
    // out too; it is not killed.
    const lock = path.join(path.dirname(profileDir), '.twindesk-profile-renew.lock');
    let work;
    let backup;
    let restoreNeeded = false;
    let owner = '';
    try {
      const started = now();
      let announced = false;
      for (;;) {
        signal.throwIfAborted();
        try {
          owner = await claim(lock);
          break;
        } catch (error) {
          signal.throwIfAborted();
          const collision = error.code === 'EEXIST' || error.code === 'ENOTEMPTY';
          if (!collision) {
            log(`could not create the renewal lock: ${redact(error.code || error.message)}`);
            return { state: 'failed', message: FAILED };
          }
          const state = classifyLock(await readLock(lock));
          if (state.kind === 'error') {
            log(`could not read the renewal lock: ${redact(state.error.code || state.error.message)}`);
            return { state: 'failed', message: FAILED };
          }
          if (state.kind === 'stale' && await takeOver(lock)) continue;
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
      if (!await recover()) return { state: 'failed', message: FAILED };
      work = await fs.mkdtemp(path.join(tmp, 'twindesk-ios-provision-'));
      // A private copy: the app's own Resources stay untouched (and signed).
      await fs.cp(project, path.join(work, 'project'), { recursive: true, filter: (src) => !/(?:^|\/)(?:build|xcuserdata)(?:\/|$)/.test(path.relative(project, src)) });
      const current = await scan(udid, work, signal);
      const have = earliestUsable(current, udid, now());
      const windowSec = Number(renewWithin);
      // The other owner may have finished while this one waited. Do not move a set that is already
      // valid beyond the same threshold the install used.
      if (windowSec > 0 && have && have * 1000 - now() > windowSec * 1000) {
        log('profiles are still valid beyond the renewal window');
        return { state: 'current', message: '' };
      }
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
        const suppliedHave = earliestUsable(await scan(udid, work, signal), udid, now());
        if (stillValid(suppliedHave)) return { supplied: true };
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
        log('profiles are still valid beyond the renewal window');
        return { state: 'current', message: '' };
      }
      if (blocked) return blocked;
      const { output, code } = captured;
      const outcome = classify(output, code);
      if (outcome.state !== 'current') return outcome;
      // Keep the previous set unless the replacement is complete: device, pinned certificate,
      // iOS, entitlements, unexpired, and not earlier than the set that was moved aside.
      // The installer also passes the complete set across both profile directories and the
      // receipt floor. A shorter replacement must not dispose of the backup.
      const fresh = await scan(udid, work, signal);
      const replacement = earliestUsable(fresh, udid, now());
      const previous = earliestUsable(current, udid, now());
      const askedBaseline = Number(baselineExpiry);
      const askedFloor = Number(minExpiry);
      const baseline = Math.max(previous, Number.isFinite(askedBaseline) && askedBaseline > 0 ? askedBaseline : 0);
      const floor = Number.isFinite(askedFloor) && askedFloor > 0 ? askedFloor : 0;
      const good = replacement > 0 && replacement >= baseline && (floor === 0 || replacement >= floor);
      if (!good) {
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

  return { account, renew, scan, recover };
}

module.exports = { create, args, classify, transientToolchain, developmentIdentities, SIGN_IN, NO_CERT, NEW_CERT, FAILED, MANAGED, PROJECT, PROFILES, TEAM, IDENTITY, IDS };
