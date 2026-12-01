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
//
// The lock is the base directory plus a pid file. Inherited, and left unchanged: two callers that
// both observe a dead or missing pid, or a caller that removes that directory by path after a
// successor has created it, can overlap or remove the successor. That legacy/legacy defect is not
// given a new lock namespace.
'use strict';

const { execFile } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { promisify } = require('node:util');
const { pinnedIdentity, TEAM, IDENTITY, APP } = require('./ios-developer-sign.js');
const { redactDiagnostics } = require('../shared/redact-diagnostics.js');

const IDS = [APP, APP + '.share', APP + '.broadcast'];
const UDID = /^(?:[a-f0-9]{8}-[a-f0-9]{16}|[a-f0-9]{40})$/i;
const PROJECT = path.join(__dirname, 'ios-provision');
const XCODE_PREFS = path.join(os.homedir(), 'Library/Preferences/com.apple.dt.Xcode.plist');
const PROFILES = path.join(os.homedir(), 'Library/Developer/Xcode/UserData/Provisioning Profiles');
const BACKUP_PREFIX = '.twindesk-profile-backup-';
const LOCK_NAME = '.twindesk-profile-renew.lock';
const SIGN_IN = 'Sign in to Xcode › Settings › Accounts';
const NO_CERT = 'The Mac’s TwinDesk signing certificate is unavailable';
const NEW_CERT = 'Xcode created a new certificate. TwinDesk didn’t use or revoke it; check Xcode › Settings › Accounts';
const FAILED = 'Xcode could not renew TwinDesk’s profiles';
const MANAGED = 'Xcode manages TwinDesk’s profiles for this team. Renew them in Xcode; the current profiles stay in use until then';
const WAIT_MS = 300000;
const POLL_MS = 2000;
const RETRY_MS = 3000;
const DETAIL_CAP = 1024 * 1024;

function args(work, udid) {
  return ['xcodebuild', '-project', path.join(work, 'TwinDeskProvision.xcodeproj'), '-scheme', 'App',
    '-configuration', 'Debug', '-destination', `id=${udid}`,
    '-derivedDataPath', path.join(work, 'build'), '-allowProvisioningUpdates',
    'CODE_SIGN_STYLE=Automatic', `DEVELOPMENT_TEAM=${TEAM}`, 'build'];
}

function classify(output, code) {
  const text = String(output || '');
  if (/No Accounts?\b|No account for team|Accounts settings|accounts have valid credentials|not signed in/i.test(text)) return { state: 'account', message: SIGN_IN };
  if (/is Xcode managed, but signing settings require a manually managed profile/.test(text)) return { state: 'managed', message: MANAGED };
  if (/unable to find utility "xcodebuild"|requires Xcode|active developer directory .* is a command line tools instance/i.test(text)) return { state: 'unavailable', message: 'Install Xcode to renew TwinDesk’s profiles' };
  if (code === 0) return { state: 'current', message: '' };
  return { state: 'failed', message: FAILED };
}

function developmentIdentities(list) {
  return [...String(list).matchAll(/^\s*\d+\) ([A-F0-9]{40}) "Apple Development: [^"]*"\s*$/gm)].map((m) => m[1]).sort();
}

function xcodeName(token) {
  return path.basename(String(token || '')) === 'xcodebuild';
}

function hyphenContinuesPath(parts, index) {
  if (parts[index] !== '-') return false;
  const next = parts[index + 1] || '';
  if (!next || next.startsWith('-') || next.startsWith('/') || next.startsWith('\\') || /^[A-Za-z]:[\\/]/.test(next)) return false;
  return parts.slice(index + 1).some((part) => part.includes('.app') || part.includes('.exe'));
}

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

function isXcodebuild(entry, comm) {
  if (comm) return xcodeName(String(entry || '').trim());
  if (entry && typeof entry === 'object') {
    const line = entry.line || entry.command || '';
    if (!entry.commandLine) return xcodeName(String(line).trim());
    return xcodeName(commandToken(line));
  }
  return xcodeName(commandToken(entry));
}

function metalOperationFailed(sentence) {
  const clauses = String(sentence || '').split(',');
  for (const clause of clauses) {
    if (!/metal toolchain/i.test(clause) || !/search[- ]?paths?/i.test(clause)) continue;
    if (/\bcode\s*=\s*[1-9]\d*\b/i.test(clause)) return true;
    if (/\bcode\s*=\s*0\b/i.test(clause)) continue;
    const examined = clause.replace(/\b(?:no|without|zero)\s+(?:an?\s+)?errors?\b/ig, ' ');
    if (/\b(?:error|fail(?:ed|ure|ing)?|unable|cannot|can't|could\s+not|(?:did\s+not|not)\s+resolv\w*|not\s+found)\b/i.test(examined)) return true;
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
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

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
  return end === source.length ? source : source.slice(0, end);
}

function create({
  exec = promisify(execFile), tmp = os.tmpdir(), project = PROJECT, prefs = XCODE_PREFS, profileDir = PROFILES,
  log = (line) => console.error(`ios-provision: ${line}`),
  processes = null, sleep = delay, now = Date.now, waitMs = WAIT_MS, pollMs = POLL_MS, retryWaitMs = RETRY_MS,
} = {}) {
  const run = async (signal, file, argv, timeout = 15000) => (await exec(file, argv, { signal, timeout, maxBuffer: 16 * 1024 * 1024 })).stdout;
  const redact = (text) => redactDiagnostics(text == null ? '' : String(text));
  const safeLog = (line) => { try { log(line); } catch { /* a log sink cannot change the result */ } };
  const parentDir = () => path.dirname(profileDir);
  const lockPath = () => path.join(parentDir(), LOCK_NAME);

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
      const certs = [...(await get('DeveloperCertificates', 'xml1')).matchAll(/<data>([^<]+)<\/data>/g)]
        .map((m) => crypto.createHash('sha1').update(Buffer.from(m[1].replace(/\s+/g, ''), 'base64')).digest('hex').toUpperCase());
      return { id, devices: Array.isArray(devices) ? devices.map((d) => String(d).toUpperCase()) : [], certs,
        expires: Math.floor(Date.parse(await get('ExpirationDate')) / 1000) || 0 };
    } catch {
      signal.throwIfAborted();
      return null;
    }
  }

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
      let st;
      try { st = await fs.lstat(file); } catch { continue; }
      if (!st.isFile()) continue;
      const facts = await inspect(file, work, signal);
      if (facts && facts.devices.includes(udid)) found.push({ name, file, ...facts });
    }
    return found;
  }

  async function backupDirs() {
    let names = [];
    try { names = await fs.readdir(parentDir()); } catch { return []; }
    return names.filter((name) => name.startsWith(BACKUP_PREFIX)).map((name) => path.join(parentDir(), name));
  }

  async function directoryHasProfiles(dir) {
    const names = await fs.readdir(dir).catch(() => []);
    return names.some((name) => name.endsWith('.mobileprovision'));
  }

  function blockedIdentity(message, identitiesAdded) {
    const result = { state: 'failed', message, identityCheckFailed: true };
    if (identitiesAdded) result.identities = identitiesAdded;
    return result;
  }

  // A regular file already at the live name stays. The backup file stays with it. A symlink is
  // not that file: the backup bytes are copied beside it and the link is left alone.
  async function restore(backup) {
    let names = [];
    try { names = await fs.readdir(backup); } catch (error) {
      if (error.code === 'ENOENT') return true;
      throw error;
    }
    let ok = true;
    for (const name of names.filter((n) => n.endsWith('.mobileprovision'))) {
      const target = path.join(profileDir, name);
      const src = path.join(backup, name);
      let existing = null;
      try { existing = await fs.lstat(target); } catch (error) {
        if (error.code !== 'ENOENT') {
          ok = false;
          safeLog(`could not restore ${name}: ${redact(error.code || error.message)}; kept in ${backup}`);
          continue;
        }
      }
      if (existing?.isFile()) { ok = false; continue; }
      try {
        const dest = existing ? await freeName(profileDir, name) : target;
        if (existing) await fs.copyFile(src, dest);
        else await fs.link(src, dest);
        await fs.rm(src);
      } catch (error) {
        if (error.code === 'EEXIST') { ok = false; continue; }
        ok = false;
        safeLog(`could not restore ${name}: ${redact(error.code || error.message)}; kept in ${backup}`);
      }
    }
    if (ok) await fs.rm(backup, { recursive: true, force: true }).catch(() => {});
    return ok;
  }

  async function freeName(dir, name) {
    const stem = name.replace(/\.mobileprovision$/, '');
    for (let i = 0; i < 100; i += 1) {
      const candidate = path.join(dir, `${stem}.twindesk-kept${i ? `-${i}` : ''}.mobileprovision`);
      try { await fs.lstat(candidate); } catch (error) {
        if (error.code === 'ENOENT') return candidate;
        throw error;
      }
    }
    const error = new Error('no free profile name');
    error.code = 'EEXIST';
    throw error;
  }

  async function recoverOwned() {
    let ok = true;
    for (const dir of await backupDirs()) ok = await restore(dir) && ok;
    return ok;
  }

  async function pidAlive(lock) {
    try {
      const pid = Number(await fs.readFile(path.join(lock, 'pid'), 'utf8'));
      if (!Number.isInteger(pid) || pid <= 0) return false;
      process.kill(pid, 0);
      return true;
    } catch (error) {
      return error.code === 'EPERM';
    }
  }

  // Takes the base lock. A live pid is waited out until the deadline. A dead or missing pid is
  // the base takeover. The path-based release in the caller is the inherited legacy/legacy race.
  async function acquire(signal, started) {
    const lock = lockPath();
    let announced = false;
    for (;;) {
      signal.throwIfAborted();
      try {
        await fs.mkdir(lock);
        await fs.writeFile(path.join(lock, 'pid'), String(process.pid));
        return lock;
      } catch (error) {
        if (error.code !== 'EEXIST') return null;
      }
      if (!await pidAlive(lock)) {
        await fs.rm(lock, { recursive: true, force: true });
        continue;
      }
      const left = waitMs - (now() - started);
      if (!(left > 0)) return null;
      if (!announced) { safeLog('waiting for the other renewal'); announced = true; }
      await sleep(Math.min(pollMs, left), signal);
      if (now() - started >= waitMs) return null;
    }
  }

  async function processList(signal) {
    if (typeof processes === 'function') return { entries: await processes(signal), comm: false };
    const stdout = await run(signal, '/bin/ps', ['-axo', 'comm=']);
    return { entries: String(stdout || '').split(/\r?\n/), comm: true };
  }

  function usableProfile(found, id) {
    return found.filter((profile) => profile.id === id && profile.certs.includes(IDENTITY)).sort((a, b) => b.expires - a.expires)[0];
  }

  function outsideWindow(found, windowSec) {
    if (!(windowSec > 0)) return false;
    return IDS.every((id) => {
      const newest = usableProfile(found, id);
      return newest && newest.expires * 1000 - now() > windowSec * 1000;
    });
  }

  async function cacheOutside(udid, work, signal, windowSec) {
    if (await backupDirs().then((dirs) => dirs.length > 0)) return false;
    try { return outsideWindow(await scan(udid, work, signal), windowSec); } catch (error) {
      signal.throwIfAborted();
      return false;
    }
  }

  const LABEL_ONLY = /^(?:(?:password|passwd|token|secret|authorization|credential|api[_-]?key|cookie|bearer)\b\s*[:=]?\s*)+$/i;
  function substantive(line) {
    const text = String(line || '').trim();
    if (!text || text === '[redacted]' || text === '[private key]' || /^[\[\]{}"']+$/.test(text)) return '';
    let visible = text.replace(/\[(?:redacted|private key)\]/g, ' ').replace(/\s+/g, ' ').trim();
    visible = visible.replace(/^[\s"'{},:[\]]+|[\s"'{},:[\]]+$/g, '').trim();
    if (!visible || LABEL_ONLY.test(visible)) return '';
    if (text !== visible) {
      visible = visible.replace(/\b(?:password|passwd|token|secret|authorization|credential|api[_-]?key|cookie|bearer)\b\s*[:=]?\s*/gi, '').trim();
      visible = visible.replace(/^[\s"'{},:[\]]+|[\s"'{},:[\]]+$/g, '').trim();
    }
    if (!visible || LABEL_ONLY.test(visible)) return '';
    return visible.slice(0, 180);
  }

  function causeLine(text) {
    const lines = redact(utf8Prefix(text, 8192)).split(/\r?\n/).map(substantive).filter(Boolean);
    return lines.find((line) => /\berror\b|\bcould not\b|\bfailed\b|\bmissing\b|\bunavailable\b|\bno profiles\b/i.test(line)) || lines[0] || '';
  }

  function withCause(outcome, stderr, message) {
    if (!outcome || outcome.state === 'current' || outcome.state === 'account' || outcome.state === 'managed' || outcome.state === 'unavailable') return outcome;
    if (outcome.identityCheckFailed || outcome.message === NO_CERT || outcome.message === NEW_CERT) return outcome;
    const reason = causeLine(stderr) || (stderr ? '' : causeLine(message));
    return reason ? { ...outcome, message: reason } : outcome;
  }

  function detailText(text) {
    const source = String(text ?? '');
    const input = utf8Prefix(source, DETAIL_CAP);
    const clean = redact(input);
    const output = utf8Prefix(clean, DETAIL_CAP);
    return input.length < source.length || output.length < clean.length ? `${output}\n[truncated]` : output;
  }

  async function retainUncovered(backup, work, signal) {
    const present = [];
    for (const entry of await fs.readdir(profileDir, { withFileTypes: true }).catch(() => [])) {
      if (!entry.isFile() || !entry.name.endsWith('.mobileprovision')) continue;
      const facts = await inspect(path.join(profileDir, entry.name), work, signal);
      if (facts) present.push(facts);
    }
    const names = (await fs.readdir(backup).catch(() => [])).filter((name) => name.endsWith('.mobileprovision'));
    for (const name of names) {
      const facts = await inspect(path.join(backup, name), work, signal);
      if (!facts) continue;
      const covered = facts.devices.every((device) => present.some((profile) => profile.id === facts.id
        && profile.certs.includes(IDENTITY) && profile.devices.includes(device) && profile.expires >= facts.expires));
      if (covered) continue;
      await fs.copyFile(path.join(backup, name), await freeName(profileDir, name));
    }
  }

  async function renew(signal = new AbortController().signal, { udid, renewWithin = 0 } = {}) {
    signal.throwIfAborted();
    if (!UDID.test(udid || '')) return { state: 'failed', message: FAILED };
    udid = udid.toUpperCase();
    const windowSec = Number(renewWithin) > 0 ? Number(renewWithin) : 0;
    const started = now();
    let lock = null;
    let work = null;
    let backup = null;
    let restoreNeeded = false;
    let heldResult = null;
    try {
      work = await fs.mkdtemp(path.join(tmp, 'twindesk-ios-provision-'));
      const dirs = await backupDirs();
      let emptyAttempt = false;
      for (const dir of dirs) if (!await directoryHasProfiles(dir)) emptyAttempt = true;
      if (dirs.length) {
        lock = await acquire(signal, started);
        if (!lock) return { state: 'failed', message: FAILED };
        if (!await recoverOwned()) return { state: 'failed', message: FAILED };
      }
      if (!emptyAttempt && await cacheOutside(udid, work, signal, windowSec)) return { state: 'current', message: '', built: false };
      if (!await account(signal)) return { state: 'account', message: SIGN_IN };
      let pinned;
      try { pinned = await identities(signal); } catch { signal.throwIfAborted(); return { state: 'failed', message: NO_CERT }; }
      if (!pinnedIdentity(pinned)) return { state: 'failed', message: NO_CERT };
      if (!lock) {
        lock = await acquire(signal, started);
        if (!lock) return { state: 'failed', message: FAILED };
      }
      // A cache that arrived while this call waited is used. An empty interrupted attempt is not.
      if (!emptyAttempt && await cacheOutside(udid, work, signal, windowSec)) return { state: 'current', message: '', built: false };
      await fs.cp(project, path.join(work, 'project'), { recursive: true, filter: (src) => !/(?:^|\/)(?:build|xcuserdata)(?:\/|$)/.test(path.relative(project, src)) });

      const commandLine = ['/usr/bin/xcrun', ...args(path.join(work, 'project'), udid)].join(' ');
      let toldBusy = false;
      let waited = false;
      let listFailures = 0;
      let idleSeen = 0;

      const launchGate = async (allowCache) => {
        for (;;) {
          signal.throwIfAborted();
          if (waited && now() - started >= waitMs) {
            safeLog('the renewal wait ended before a build could start');
            return 'deadline';
          }
          let listed;
          try {
            listed = await processList(signal);
            listFailures = 0;
          } catch (error) {
            signal.throwIfAborted();
            listFailures += 1;
            const left = waitMs - (now() - started);
            if (listFailures > 1 || !(left > 0)) {
              safeLog(`could not list processes before xcodebuild: ${redact(error.code || error.message)}`);
              return 'blind';
            }
            await sleep(Math.min(pollMs, left), signal);
            waited = true;
            continue;
          }
          if (waited && now() - started >= waitMs) {
            safeLog('the renewal wait ended before a build could start');
            return 'deadline';
          }
          const busy = listed.entries.some((entry) => isXcodebuild(entry, listed.comm));
          if (busy) {
            idleSeen = 0;
            const left = waitMs - (now() - started);
            if (!(left > 0)) {
              safeLog('another xcodebuild is still running');
              return 'busy';
            }
            if (!toldBusy) { safeLog('waiting for another xcodebuild'); toldBusy = true; }
            await sleep(Math.min(pollMs, left), signal);
            waited = true;
            if (allowCache && !emptyAttempt && await cacheOutside(udid, work, signal, windowSec)) return 'cache';
            continue;
          }
          idleSeen += 1;
          if (idleSeen < 2) continue;
          if (allowCache && !emptyAttempt && await cacheOutside(udid, work, signal, windowSec)) return 'cache';
          return 'go';
        }
      };

      const runOnce = async (allowCache) => {
        const gate = await launchGate(allowCache);
        if (gate === 'cache') return { stop: { state: 'current', message: '', built: false } };
        if (gate !== 'go') return { stop: { state: 'failed', message: FAILED } };
        let beforeList;
        try { beforeList = await identities(signal); } catch {
          signal.throwIfAborted();
          return { stop: blockedIdentity(FAILED) };
        }
        if (!pinnedIdentity(beforeList)) return { stop: { state: 'failed', message: NO_CERT } };
        const current = await scan(udid, work, signal);
        if (!backup || !restoreNeeded) backup = await fs.mkdtemp(path.join(parentDir(), BACKUP_PREFIX));
        restoreNeeded = true;
        for (const profile of current) await fs.rename(profile.file, path.join(backup, profile.name));
        if (current.length) safeLog(`moved aside ${current.map((profile) => `${profile.id} ${profile.name}`).join(', ')}`);
        // The deadline and the busy check are read again after that log, at the dispatch itself.
        if (waited && now() - started >= waitMs) {
          safeLog('the renewal wait ended before a build could start');
          return { stop: { state: 'failed', message: FAILED } };
        }
        let lastList;
        try { lastList = await processList(signal); } catch (error) {
          signal.throwIfAborted();
          safeLog(`could not list processes before xcodebuild: ${redact(error.code || error.message)}`);
          return { stop: { state: 'failed', message: FAILED } };
        }
        if (lastList.entries.some((entry) => isXcodebuild(entry, lastList.comm))) {
          safeLog('another xcodebuild is still running');
          return { stop: { state: 'failed', message: FAILED } };
        }
        let stdout = '';
        let stderr = '';
        let message = '';
        let code = 0;
        try {
          const ran = await exec('/usr/bin/xcrun', args(path.join(work, 'project'), udid), { signal, timeout: 300000, maxBuffer: 16 * 1024 * 1024 });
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
          const wroteStderr = stderr !== '';
          safeLog(`command: ${commandLine}; status: ${code}; ${wroteStderr ? 'stderr' : 'message'}: ${detailText(wroteStderr ? stderr : message)}`);
        }
        let afterList;
        try { afterList = await identities(signal); } catch {
          signal.throwIfAborted();
          return { stop: blockedIdentity(FAILED) };
        }
        const added = developmentIdentities(afterList).filter((sha) => !developmentIdentities(beforeList).includes(sha));
        if (added.length) {
          const result = blockedIdentity(NEW_CERT, added);
          try { log(`new Apple Development identity after renewal: ${added.join(', ')} (not revoked)`); } catch { /* result already stored */ }
          return { stop: result };
        }
        const failed = code !== 0 && code !== '0';
        return { output: `${stdout}\n${stderr}\n${message}`, stdout, stderr, message, code, failed };
      };

      let captured = await runOnce(true);
      if (captured.stop) {
        if (captured.stop.identityCheckFailed || captured.stop.state !== 'current') heldResult = captured.stop;
        else return captured.stop;
      } else if (captured.failed && transientToolchain(captured.output)) {
        if (restoreNeeded && backup) {
          const restored = await restore(backup).catch(() => false);
          if (restored) { restoreNeeded = false; backup = null; }
        }
        const left = waitMs - (now() - started);
        if (waitMs > 0 && !(left > 0)) return withCause(classify(captured.output, captured.code), captured.stderr, captured.message);
        const beforePause = emptyAttempt ? false : await cacheOutside(udid, work, signal, windowSec);
        await sleep(waitMs > 0 ? Math.min(retryWaitMs, left) : retryWaitMs, signal);
        if (waitMs > 0 && now() - started >= waitMs) return withCause(classify(captured.output, captured.code), captured.stderr, captured.message);
        if (!beforePause && !emptyAttempt && await cacheOutside(udid, work, signal, windowSec)) return { state: 'current', message: '', built: false };
        safeLog('transient Metal toolchain or IDESimulatorFoundation download error; retrying once');
        if (waitMs > 0 && now() - started >= waitMs) return withCause(classify(captured.output, captured.code), captured.stderr, captured.message);
        captured = await runOnce(false);
        if (captured.stop) {
          if (captured.stop.identityCheckFailed || captured.stop.state !== 'current') heldResult = captured.stop;
          else return captured.stop;
        }
      }
      if (heldResult) return heldResult;
      if (captured.stop) return captured.stop;
      const outcome = classify(captured.output, captured.code);
      if (outcome.state !== 'current') return withCause(outcome, captured.stderr, captured.message);
      const fresh = await scan(udid, work, signal);
      const good = IDS.every((id) => {
        const newest = usableProfile(fresh, id);
        return newest && newest.expires * 1000 > now();
      });
      if (!good) {
        safeLog('the new profiles don’t list the device and the pinned certificate');
        return { state: 'failed', message: FAILED };
      }
      await retainUncovered(backup, work, signal);
      await fs.rm(backup, { recursive: true, force: true }).catch(() => {});
      restoreNeeded = false;
      backup = null;
      safeLog(`renewed ${IDS.map((id) => `${id} until ${new Date(usableProfile(fresh, id).expires * 1000).toISOString()}`).join(', ')}`);
      return { state: 'current', message: '', built: true };
    } catch (error) {
      signal.throwIfAborted();
      if (heldResult) return heldResult;
      safeLog(`renewal stopped: ${redact(error.code || error.message)}`);
      return { state: 'failed', message: FAILED };
    } finally {
      if (restoreNeeded && backup && !await restore(backup).catch(() => false)) safeLog(`profiles kept in ${backup}`);
      if (work) await fs.rm(work, { recursive: true, force: true }).catch(() => {});
      if (lock) await fs.rm(lock, { recursive: true, force: true }).catch(() => {});
    }
  }

  async function recover() {
    const signal = new AbortController().signal;
    const lock = await acquire(signal, now());
    if (!lock) return false;
    try { return await recoverOwned(); } finally {
      await fs.rm(lock, { recursive: true, force: true }).catch(() => {});
    }
  }

  async function pendingAttempt() {
    return (await backupDirs()).length > 0;
  }

  return { account, renew, scan, recover, pendingAttempt };
}

module.exports = {
  create, args, classify, transientToolchain, developmentIdentities,
  SIGN_IN, NO_CERT, NEW_CERT, FAILED, MANAGED, PROJECT, PROFILES, TEAM, IDENTITY, IDS,
};
