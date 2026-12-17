// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
'use strict';

const { execFile } = require('node:child_process');
const fs = require('node:fs/promises');
const { existsSync } = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { promisify } = require('node:util');
const { DEVELOPER_APP: APP } = require('../shared/iossign.js');
const { compare, parse } = require('../shared/updates.js');
const { profileUsability } = require('./ios-profile-usability.js');
const { decodeProfile, SKIPPED_UNREADABLE } = require('./ios-profile-facts.js');

const TEAM = '5H4D7574Z4';
const IDENTITY = '80F731EE19E02914C4634D57E8F7B1ADDDD63FD2';
const VERSION = /^\d+(?:\.\d+){0,3}$/;
const EXTENSIONS = [APP + '.broadcast', APP + '.share'];
const UDID = /^(?:[a-f0-9]{8}-[a-f0-9]{16}|[a-f0-9]{40})$/i;
const CORE_ID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
// The fork stages its own unsigned build (mac/scripts/stage-ios-ipa.sh) in the app's settings
// folder: <userData>/ios-developer/TwinDesk.ipa. A copy inside the app is only a legacy fallback.
const IPA = path.join(__dirname, 'ios-developer', 'TwinDesk.ipa');
const STORED = (userData) => path.join(userData, 'ios-developer', 'TwinDesk.ipa');
const NO_IPA = 'No TwinDesk iPad build stored yet';
const RENEW_FAILED = 'Xcode could not renew TwinDesk’s profiles';
const EXPIRED_NOT_RENEWED = 'TwinDesk’s profiles for this device have expired and Xcode could not renew them. Renew them in Xcode, then Refresh now';
const NONE_NOT_RENEWED = 'Xcode has no TwinDesk profiles for this device. Prepare them in Xcode, then Refresh now';

// A safe command failure: the known executable and operation, the exit, signal, or status, and one
// complete plain cause. An Authorization header, even with a prefix, stays withheld with its
// continuation. An HTTP header, a quoted key, an OpenStep assignment, and an XML or structured
// record are withheld whole, including braces that sit inside quotes. A control character is not a
// cause. Truncation or a clipped line keeps the command and status only.
const CAUSE_LIMIT = 250;

function structuredRecord(line) {
  return /^[{[]/.test(line) || /^["']/.test(line) || /^</.test(line)
    || /[{}[\]<>]/.test(line) || /:\s*[{[]/.test(line)
    || /["'][^"'\n]*["']\s*:/.test(line)
    || /(?:^|[\s{(])["']?[A-Za-z0-9_.$-]+["']?\s*=\s*[^;\n]*;/.test(line);
}

function credentialLine(line) {
  return /\b(authorization|bearer|basic|token|password|secret|credential|api[-_ ]?key)\b/i.test(line);
}

// A diagnostic prefix is a cause. Any other Name: value line is an HTTP header.
function httpHeader(line) {
  if (/^(?:[A-Za-z][\w.-]*:\s*)?(?:fatal error|error|warning|note)\b/i.test(line)) return false;
  return /^[A-Za-z][A-Za-z0-9-]*\s*:/.test(line);
}

function authorizationHeader(line) {
  return /(?:^|[\s:>_-])(?:proxy-)?authorization\s*:/i.test(line);
}

// A folded header, the scheme left on the next line, or the next piece of that same header.
function headerContinuation(raw, line) {
  if (/^\s/.test(raw) || !/\s/.test(line)) return true;
  return /^(?:bearer|negotiate|basic|digest|ntlm|token|oauth|anonymous|mutual)\b/i.test(line)
    || /^(?:realm|response|nonce|opaque|qop|algorithm|stale|username|uri|cnonce|nc)\b/i.test(line);
}

function plainCause(line) {
  if (/[\x00-\x1f\x7f]/.test(line)) return false;
  if (!/[A-Za-z]/.test(line) || !/\s/.test(line)) return false;
  if (structuredRecord(line) || credentialLine(line) || httpHeader(line)) return false;
  if (/^\//.test(line) || /^\s*at\s+\S/.test(line)) return false;
  if (/(?:^|\s)-(?:project|scheme|destination|derivedDataPath|allowProvisioningUpdates)\b/.test(line)) return false;
  if (/Unexpected token|SyntaxError|JSON\.parse|in JSON at position|Command failed:|no such file or directory/i.test(line)) return false;
  if (/^(?:Error:\s*)?(?:[A-Z][A-Z0-9_]{2,}:)/.test(line)) return false;
  if (/^node:/.test(line)) return false;
  return true;
}

// Braces, brackets, parentheses, and tags count only outside double quotes. A quote that stays
// open keeps the following lines inside the record, so a quoted "}}}" cannot close it.
function readStructure(line, state) {
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (state.quote) {
      if (state.escape) { state.escape = false; continue; }
      if (ch === '\\') { state.escape = true; continue; }
      if (ch === '"') state.quote = false;
      continue;
    }
    if (ch === '"') { state.quote = true; continue; }
    if (ch === '{' || ch === '[' || ch === '(') state.depth++;
    else if (ch === '}' || ch === ']' || ch === ')') state.depth = Math.max(0, state.depth - 1);
    else if (ch === '<') {
      const rest = line.slice(i);
      if (/^<\/plist\b/i.test(rest)) { state.xmlDoc = false; state.xml = Math.max(0, state.xml - 1); }
      else if (/^<\/[A-Za-z]/.test(rest)) state.xml = Math.max(0, state.xml - 1);
      else if (/^<\?xml\b/i.test(rest)) state.xmlDoc = true;
      else if (/^<plist\b/i.test(rest)) { state.xmlDoc = true; state.xml++; }
      else if (/^<[A-Za-z][^>]*\/>/.test(rest)) continue;
      else if (/^<[A-Za-z]/.test(rest)) state.xml++;
    }
  }
}

// Only the provisioning project needs a path exception. Reconstruct the reason from
// its fixed targets so neither a temporary path nor arbitrary Xcode detail is copied.
function missingProfileCause(line) {
  const diagnostic = line.replace(/^\/(?:[\w. -]+\/)*TwinDeskProvision\.xcodeproj: /, '');
  if (!diagnostic.startsWith("error: No profiles for '")) return '';
  for (const [target, id] of [['App', APP], ['Share', APP + '.share'], ['Broadcast', APP + '.broadcast']]) {
    const reason = `error: No profiles for '${id}' were found`;
    const suffix = ` (in target '${target}' from project 'TwinDeskProvision')`;
    const message = diagnostic.endsWith(suffix) ? diagnostic.slice(0, -suffix.length) : diagnostic;
    if (message === reason || message === `${reason}: Xcode couldn't find any iOS App Development provisioning profiles matching '${id}'.`) return reason;
  }
  return '';
}

function completeCause(text, truncated, max = CAUSE_LIMIT, provisioning = false) {
  if (truncated || typeof text !== 'string' || !text.trim() || max < 12) return '';
  const state = { depth: 0, xml: 0, xmlDoc: false, quote: false, escape: false, header: false };
  const candidates = [];
  for (const raw of text.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n')) {
    const line = raw.trim();
    if (!line) { state.header = false; continue; }
    const inside = state.depth > 0 || state.xml > 0 || state.xmlDoc || state.quote;
    readStructure(line, state);
    if (authorizationHeader(line) || httpHeader(line)) { state.header = true; continue; }
    if (state.header && headerContinuation(raw, line)) continue;
    state.header = false;
    if (inside) continue;
    if (provisioning && (line.startsWith('/') || line.includes("from project 'TwinDeskProvision'"))) {
      const reason = missingProfileCause(line);
      if (reason && reason.length <= max && plainCause(line.replace(/^\//, ''))) return reason;
      // Never echo a project path or an unverified profile ID. A target suffix alone
      // also occurs on ordinary build diagnostics, which use the normal filters below.
      if (line.includes('/') || /\bNo profiles for\b/i.test(line)) continue;
    }
    if (line.length > max || !plainCause(line)) continue;
    candidates.push(line);
  }
  return candidates.find((line) => /^(?:fatal error|error):\s+\S/.test(line))
    || candidates.find((line) => /^(?:warning|note):\s+\S/.test(line))
    || candidates.find((line) => !/:\s*$/.test(line))
    || '';
}

// plainCause permits embedded paths and identifiers. Only promote plain prose
// and the provisioning project's fixed target names over an otherwise safe banner.
function plainBuildError(line) {
  const prose = line.replace(/ \(in target '(?:App|Share|Broadcast)' from project 'TwinDeskProvision'\)$/, '')
    .replace(/(['"])(App|Share|Broadcast)\1/g, '$2')
    .replace(/\bdevelopment team(?=\.| in the Signing & Capabilities editor\.|$)/gi, 'development');
  return /^(?:fatal error|error): [A-Za-z][A-Za-z &]*(?:\. [A-Za-z][A-Za-z &]*)*\.?$/.test(prose)
    && !/\b(?:accounts?|apple ?id|apple development|users?|username|login|email|devices?|iPhone|iPad|udid|serial|profiles?)\b/i.test(prose)
    && !/\b(?:cookies?|session|myacinfo|keychain|passcode|teams?)\b/i.test(prose);
}

function commandFailure({ executable, operation, code, signal, stdout, stderr, truncated }) {
  const tool = path.basename(String(executable || 'command')).replace(/[^A-Za-z0-9._-]/g, '') || 'command';
  const action = String(operation || '').split(/[\s/]/).pop().replace(/[^A-Za-z0-9._-]/g, '');
  const command = action ? `${tool} ${action}` : tool;
  const knownSignal = typeof signal === 'string' && /^SIG[A-Z0-9]+$/.test(signal) ? signal : '';
  const status = knownSignal ? `signal ${knownSignal}` : (Number.isInteger(code) ? `exit ${code}` : (truncated ? 'truncated' : 'failed'));
  const head = `${command} failed (${status})`;
  if (truncated) return head;
  const max = CAUSE_LIMIT - head.length - 2;
  const provisioning = tool === 'xcodebuild' && action === 'build';
  let cause = completeCause(stderr, false, max, provisioning);
  if (!cause) cause = completeCause(stdout, false, max, provisioning);
  else if (provisioning && !/^(?:fatal error|error):/.test(cause)) {
    // Xcode can put the failure banner on stderr and the project error on stdout.
    const output = completeCause(stdout, false, max, true);
    const profile = missingProfileCause(output);
    if (profile) cause = profile;
    else if (cause === '** BUILD FAILED **' && plainBuildError(output)) cause = output;
  }
  const text = cause ? `${head}: ${cause}` : head;
  return text.length <= CAUSE_LIMIT ? text : head;
}

// The known executable and operation of a command, never its raw argv.
function commandLabel(file, args) {
  const list = Array.isArray(args) ? args.map((arg) => String(arg)) : [];
  const name = path.basename(String(file || ''));
  const known = (value, allowed) => allowed.includes(value) ? value : 'run';
  if (name === 'xcrun') {
    if (list[0] === 'devicectl') return { executable: 'devicectl', operation: known(list[1], ['list', 'device']) };
    if (list[0] === 'xcodebuild') return { executable: 'xcodebuild', operation: 'build' };
    return { executable: 'xcrun', operation: 'run' };
  }
  if (name === 'plutil') return { executable: 'plutil', operation: list[0] === '-extract' ? 'extract' : list[0] === '-convert' ? 'convert' : 'run' };
  if (name === 'security') return { executable: 'security', operation: known(list[0], ['find-identity', 'cms']) };
  if (name === 'codesign') return { executable: 'codesign', operation: list.includes('--sign') ? 'sign' : list.includes('--verify') ? 'verify' : 'run' };
  if (name === 'ditto') return { executable: 'ditto', operation: 'extract' };
  return { executable: name || 'command', operation: '' };
}

function pairedDevices(devices) {
  const paired = new Map();
  const ambiguous = new Set();
  const hardware = new Map();
  for (const d of Array.isArray(devices) ? devices : []) {
    const hw = d?.properties?.hardware || d?.hardwareProperties;
    const state = d?.properties?.state || d?.deviceProperties;
    const conn = d?.properties?.connection || d?.connectionProperties;
    if (hw?.reality === 'simulated' || d?.visibilityClass === 'simulators' || state?.visibilityClass === 'simulators') continue;
    const klass = hw?.deviceType;
    if (!UDID.test(hw?.udid) || !CORE_ID.test(d.identifier) || conn?.pairingState !== 'paired'
        || !['iPhone', 'iPad'].includes(klass)) continue;
    const udid = hw.udid.toUpperCase();
    const coreId = d.identifier.toUpperCase();
    const previousUdid = hardware.get(coreId);
    if (previousUdid && previousUdid !== udid) { ambiguous.add(udid); ambiguous.add(previousUdid); }
    hardware.set(coreId, udid);
    const prior = paired.get(udid);
    if (prior && (prior.coreId !== coreId || prior.klass !== klass)) {
      ambiguous.add(udid);
      continue;
    }
    // A paired LAN device can establish its tunnel on demand. "unavailable" has only cached facts.
    const tunnel = conn.state ?? conn.tunnelState;
    const available = tunnel == null || tunnel === 'connected' || tunnel === 'disconnected';
    const usb = !!prior?.usb || (available && conn.transportType === 'wired');
    const wifi = !!prior?.wifi || (available && conn.transportType === 'localNetwork');
    const status = state?.developerModeStatus;
    const variants = typeof status === 'string' ? [status] : Object.keys(status || {});
    const mode = variants.length === 1 ? variants[0] : '';
    const dm = available && (usb || wifi) ? (mode === 'enabled' ? 'on' : mode === 'disabled' ? 'off' : 'unknown') : 'unknown';
    paired.set(udid, {
      udid, coreId, klass,
      name: [prior?.name, String(state?.name || '').slice(0, 80)].filter(Boolean).sort()[0] || '',
      developerMode: prior && prior.developerMode !== dm ? 'unknown' : dm,
      usb, wifi, connection: usb ? 'usb' : wifi ? 'wifi' : tunnel === 'unavailable' ? 'offline' : 'unknown',
    });
  }
  return [...paired.values()].filter((d) => !ambiguous.has(d.udid));
}

function pinnedIdentity(list) {
  return list.split('\n').some((line) => {
    const match = /^\s*\d+\) ([A-F0-9]{40}) "Apple Development: .+ \(86RNYWFF97\)"\s*$/.exec(line);
    return match?.[1] === IDENTITY;
  });
}

function connectError(klass) {
  return Object.assign(new Error(klass === 'iPad' ? 'Connect or unlock the iPad' : 'Connect or unlock the iPhone'), { kind: 'device' });
}

function requireUnlocked(target, lock) {
  if (lock?.passcodeRequired !== false) throw connectError(target.klass);
}

function create({
  exec = promisify(execFile), ipa, ipas = ipa ? [ipa] : [IPA], tmp = os.tmpdir(), renewer = null,
  profileDirs = [
    path.join(os.homedir(), 'Library/Developer/Xcode/UserData/Provisioning Profiles'),
    path.join(os.homedir(), 'Library/MobileDevice/Provisioning Profiles'),
  ],
} = {}) {
  async function command(signal, file, args, timeout = 10000) {
    signal?.throwIfAborted();
    try {
      const { stdout } = await exec(file, args, { signal, timeout, maxBuffer: 4 * 1024 * 1024 });
      signal?.throwIfAborted();
      return stdout;
    } catch (error) {
      signal?.throwIfAborted();
      const { executable, operation } = commandLabel(file, args);
      error.command = commandFailure({
        executable, operation,
        code: typeof error?.code === 'number' ? error.code : null,
        signal: error?.signal,
        stdout: error?.stdout, stderr: error?.stderr,
        truncated: error?.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER',
      });
      throw error;
    }
  }

  async function core(signal, args, seconds = 8) {
    const stdout = await command(signal, '/usr/bin/xcrun',
      ['devicectl', ...args, '-q', '--timeout', String(seconds), '--json-output', '/dev/stdout'], (seconds + 2) * 1000);
    return JSON.parse(stdout).result;
  }

  async function list(signal) {
    const devices = (await core(signal, ['list', 'devices']))?.devices;
    if (!Array.isArray(devices)) throw new Error('Could not check paired devices');
    return pairedDevices(devices);
  }

  // passcodeRequired is false only when the device is unlocked.
  async function lockState(target, signal) {
    return core(signal, ['device', 'info', 'lockState', '--device', target.coreId]);
  }

  async function apps(target, signal, { requireUnique = false } = {}) {
    const result = await core(signal, ['device', 'info', 'apps', '--device', target.coreId,
      '--filter', `bundleIdentifier == "${APP}"`]);
    if (!Array.isArray(result?.apps)) throw new Error('Could not check the installed app');
    if (requireUnique && result.apps.length !== 1) return undefined;
    return result.apps.find((a) => a.bundleIdentifier === APP);
  }

  async function verifyTarget(selected, signal) {
    let devices;
    try { devices = await list(signal); } catch {
      signal.throwIfAborted();
      throw connectError(selected.klass);
    }
    const exact = devices.filter((d) => d.udid === selected.udid);
    if (exact.length !== 1 || exact[0].coreId !== selected.coreId) throw connectError(selected.klass);
    const target = exact[0];
    if (!target.usb && !target.wifi) throw connectError(target.klass);
    if (target.developerMode === 'off') throw new Error('Turn on Developer Mode on the selected device');
    try {
      requireUnlocked(target, await lockState(target, signal));
    } catch {
      signal.throwIfAborted();
      throw connectError(target.klass);
    }
    if (target.developerMode === 'unknown') {
      const refreshed = await list(signal).catch(() => { signal.throwIfAborted(); return []; });
      const again = refreshed.find((d) => d.udid === target.udid && d.coreId === target.coreId);
      if (again?.developerMode === 'off') throw new Error('Turn on Developer Mode on the selected device');
      if (again?.developerMode !== 'on') throw Object.assign(new Error('Could not confirm Developer Mode on the selected device'), { kind: 'device' });
    }
    return target;
  }

  async function extract(signal, plist, key, format = 'raw') {
    return (await command(signal, '/usr/bin/plutil', ['-extract', key, format, '-o', '-', plist])).trim();
  }

  async function profiles(work, udid, signal) {
    const chosen = new Map();
    let expired = false; // a profile that passed every check but has run out
    const plist = path.join(work, 'profile.plist');
    const snapshot = path.join(work, 'candidate.mobileprovision');
    const now = Date.now();
    for (const dir of profileDirs) {
      let files;
      try { files = await fs.readdir(dir, { withFileTypes: true }); } catch (error) {
        if (error.code === 'ENOENT') continue;
        throw error;
      }
      for (const file of files.sort((a, b) => a.name.localeCompare(b.name))) {
        signal.throwIfAborted();
        if (!file.isFile() || !file.name.endsWith('.mobileprovision')) continue;
        let raw;
        try { raw = await fs.readFile(path.join(dir, file.name)); } catch (error) {
          signal.throwIfAborted();
          // A vanished or inaccessible entry cannot be attributed to this app. Other I/O
          // failures must surface so a broken store is never mistaken for an empty one.
          if (!['ENOENT', 'EACCES', 'EPERM'].includes(error.code)) throw error;
          console.error(SKIPPED_UNREADABLE);
          continue;
        }
        await fs.writeFile(snapshot, raw);
        // The one decoder, shared with the renewal floor (mac/ios-profile-facts.js): another
        // app's or team's profile is null and skipped, and so is a profile security cannot decode
        // (it is not attributable; the note is the fixed diagnostic, with no path or profile bytes).
        // A malformed TwinDesk profile is a typed error here too, never a silent skip.
        const facts = await decodeProfile(snapshot, { plist, signal, team: TEAM, appIds: [APP, ...EXTENSIONS],
          run: (executable, argv) => command(signal, executable, argv),
          note: (message) => console.error(message) });
        if (!facts) continue;
        // The one usability rule, shared with the renewal floor (mac/ios-profile-usability.js).
        const verdict = profileUsability(facts, { team: TEAM, identity: IDENTITY, udid, appIds: [APP, ...EXTENSIONS], now });
        if (verdict.expired) { expired = true; continue; }
        if (!verdict.usable) continue;
        if ((chosen.get(facts.id)?.expires || 0) >= facts.expires) continue;
        chosen.set(facts.id, { raw, expires: facts.expires, entitlement: {
          'application-identifier': facts.appId,
          'com.apple.developer.team-identifier': TEAM,
          'keychain-access-groups': [facts.appId],
          'get-task-allow': true,
        } });
      }
    }
    if (chosen.size !== 1 + EXTENSIONS.length) {
      throw Object.assign(new Error(expired ? 'TwinDesk’s profiles for this device have expired' : 'Xcode needs to prepare TwinDesk for the selected device'), { expired });
    }
    return chosen;
  }

  // The first IPA that exists: the stored fork build, then the legacy copy inside the app.
  function source() {
    const file = ipas.find((f) => existsSync(f));
    return file ? { file, kind: ipas.indexOf(file) === 0 ? 'stored' : 'bundled' } : null;
  }

  async function inventory(work, signal, file) {
    await command(signal, '/usr/bin/ditto', ['-x', '-k', file, work], 60000);
    const top = await fs.readdir(work, { withFileTypes: true });
    if (top.length !== 1 || top[0].name !== 'Payload' || !top[0].isDirectory()) throw new Error('The stored TwinDesk app is invalid');
    const payload = path.join(work, 'Payload');
    const contents = await fs.readdir(payload, { withFileTypes: true });
    if (contents.length !== 1 || !contents[0].isDirectory() || contents[0].name !== 'TwinDesk.app') throw new Error('The stored TwinDesk app is invalid');
    const app = path.join(payload, contents[0].name);
    const plugins = path.join(app, 'PlugIns');
    const entries = await fs.readdir(plugins, { withFileTypes: true });
    if (entries.length !== EXTENSIONS.length || entries.some((e) => !e.isDirectory() || !e.name.endsWith('.appex'))) throw new Error('The bundled TwinDesk extensions are invalid');
    const targets = new Map();
    let version = '';
    let build = '';
    const componentBuilds = [];
    for (const bundle of [...entries.map((e) => path.join(plugins, e.name)), app]) {
      const info = path.join(bundle, 'Info.plist');
      const id = await extract(signal, info, 'CFBundleIdentifier');
      if (targets.has(id) || (bundle === app ? id !== APP : !EXTENSIONS.includes(id))) throw new Error('The bundled TwinDesk app IDs are invalid');
      const familyJson = await extract(signal, info, 'UIDeviceFamily', 'json');
      let families = null;
      try { families = JSON.parse(familyJson); } catch { signal.throwIfAborted(); }
      if (!Array.isArray(families) || !families.includes(1) || !families.includes(2)) throw new Error('The bundled TwinDesk app must support iPhone and iPad');
      targets.set(id, bundle);
      let componentBuild = '';
      try { componentBuild = await extract(signal, info, 'CFBundleVersion'); } catch { signal.throwIfAborted(); }
      componentBuilds.push(componentBuild);
      if (id === APP) {
        version = await extract(signal, info, 'CFBundleShortVersionString');
        build = componentBuild;
      }
    }
    if (!VERSION.test(version)) throw new Error('The stored TwinDesk app has no valid version');
    return { app, targets, version, build, componentBuilds };
  }

  async function checkVersion(target, signal, staged) {
    const installed = await apps(target, signal, { requireUnique: true }).catch(() => { signal.throwIfAborted(); });
    // compare treats unparseable versions as equal. Require numeric iOS versions and exact integers first.
    const validBuild = (value) => typeof value === 'string' && /^\d+$/.test(value) && Number.isSafeInteger(Number(value));
    if (typeof installed?.version !== 'string' || !VERSION.test(installed.version)
        || !parse(installed.version) || !parse(staged.version)
        || !validBuild(installed.bundleVersion) || !validBuild(staged.build)) {
      throw Object.assign(new Error('Could not confirm the TwinDesk versions and builds for automatic refresh'), { kind: 'version' });
    }
    const order = compare(staged.version, installed.version);
    if (order < 0 || (order === 0 && Number(staged.build) < Number(installed.bundleVersion))) {
      throw Object.assign(new Error('The stored TwinDesk build is older than the one on the device'), { kind: 'version' });
    }
  }

  // The IPA the next install would use, checked with the same inventory rules: {kind, version, file,
  // valid}. Remembered per file, size and time, so the page can show it without unpacking it again.
  let known = null;
  async function stored(signal = new AbortController().signal, includeComponents = false) {
    const src = source();
    if (!src) { known = null; return null; }
    const st = await fs.stat(src.file);
    const key = `${src.file}\0${st.size}\0${st.mtimeMs}`;
    const view = () => includeComponents && known.info.valid
      ? { ...known.info, componentBuilds: known.componentBuilds } : known.info;
    if (known?.key === key) return view();
    const work = await fs.mkdtemp(path.join(tmp, 'twindesk-ios-ipa-'));
    try {
      const { version, build, componentBuilds } = await inventory(work, signal, src.file);
      known = { key, componentBuilds, info: { kind: src.kind, version, build, file: src.file, valid: true } };
    } catch (error) {
      signal.throwIfAborted();
      known = { key, info: { kind: src.kind, version: '', file: src.file, valid: false, error: str(error.message) } };
    } finally {
      await fs.rm(work, { recursive: true, force: true });
    }
    return view();
  }

  function minimum(chosen) {
    return Math.min(...[APP, ...EXTENSIONS].map((id) => chosen.get(id).expires));
  }

  // profileExpiry(udid): the earliest expiry (seconds) of the app, share and broadcast profiles an
  // install for this exact device would choose (the same rules as install()); 0 when any of them is
  // missing, expired or invalid. Read only: no signing, Xcode, keychain or device. Remembered per
  // device and profile listing (names, sizes, times), so it decodes again only after a change.
  // Identical concurrent lookups share one decode. Each caller keeps its own cancellation, and the
  // shared decode stops only when its last caller has left. Shared work belongs to the device
  // generation its caller captured: a forget retires it, so no later lookup joins or remembers it.
  // In-flight work is kept per generation, so a lookup that registers late (after a forget) can
  // never replace, join or settle the fresh generation's decode.
  const expiryKnown = new Map();
  const expiryPending = new Map(); // generation token -> Map(device and listing -> entry)

  // Await shared work, but let each caller cancel only its own wait.
  async function cancellable(promise, signal) {
    signal.throwIfAborted();
    if (typeof signal.addEventListener !== 'function') return promise;
    let onAbort;
    const aborted = new Promise((_, reject) => {
      onAbort = () => reject(signal.reason ?? Object.assign(new Error('This operation was aborted'), { name: 'AbortError' }));
      signal.addEventListener('abort', onAbort, { once: true });
    });
    try {
      return await Promise.race([promise, aborted]);
    } finally {
      signal.removeEventListener('abort', onAbort);
    }
  }

  async function profileExpiry(udid, signal = new AbortController().signal) {
    if (typeof udid !== 'string' || !UDID.test(udid)) return 0;
    const exact = udid.toUpperCase();
    const token = expiryKnown.get(exact) || {};
    expiryKnown.set(exact, token);
    const stamps = [];
    for (const dir of profileDirs) {
      let files;
      try { files = await fs.readdir(dir, { withFileTypes: true }); } catch (error) {
        if (error.code === 'ENOENT') continue;
        return 0;
      }
      for (const file of files) {
        if (!file.isFile() || !file.name.endsWith('.mobileprovision')) continue;
        const st = await fs.stat(path.join(dir, file.name)).catch(() => null);
        if (st) stamps.push(`${dir}/${file.name}\0${st.size}\0${st.mtimeMs}`);
      }
    }
    signal.throwIfAborted();
    const key = stamps.sort().join('\n');
    const prior = expiryKnown.get(exact);
    if (prior?.key === key && (!prior.expires || prior.expires * 1000 > Date.now())) return prior.expires;
    signal.throwIfAborted();

    const pendingKey = `${exact}\0${key}`;
    // Work is filed under the generation this caller captured. A lookup that registers late, after
    // a forget, lands in the retired generation's own map: it cannot replace, join or settle the
    // fresh generation's decode, and its failure is never remembered as the fresh result.
    let waiting = expiryPending.get(token);
    if (!waiting) { waiting = new Map(); expiryPending.set(token, waiting); }
    // Remove this caller's entry, and the generation's map only while it is still the current
    // one: a decode that settles late (after its map was already retired) must never delete a
    // newer map another decode registered under the same token.
    const release = (entry) => {
      if (waiting.get(pendingKey) === entry) waiting.delete(pendingKey);
      if (!waiting.size && expiryPending.get(token) === waiting) expiryPending.delete(token);
    };
    let pending = waiting.get(pendingKey);
    if (!pending) {
      const controller = new AbortController();
      const entry = { token, controller, waiters: 0, settled: false };
      // A decode failure is 0 for every caller, as before. A setup or cleanup failure still
      // rejects, so the caller's own signal decides whether it is an abort or an error.
      entry.promise = (async () => {
        const work = await fs.mkdtemp(path.join(tmp, 'twindesk-ios-expiry-'));
        try {
          try { return { expires: minimum(await profiles(work, exact, controller.signal)) }; }
          catch { return { failed: true }; }
        } finally {
          await fs.rm(work, { recursive: true, force: true });
        }
      })();
      const settle = () => {
        entry.settled = true;
        release(entry);
      };
      entry.promise.then(settle, settle);
      entry.promise.catch(() => {}); // a decode nobody waits on any more must not go unhandled
      waiting.set(pendingKey, entry);
      pending = entry;
    }
    pending.waiters++;
    let expires = 0;
    try {
      const outcome = await cancellable(pending.promise, signal);
      // A shared decode can outlive the profiles it read. Whoever receives an expiry that has
      // already passed gets 0, never a stale date a caller could mistake for usable.
      if (!outcome.failed && outcome.expires * 1000 > Date.now()) expires = outcome.expires;
    } finally {
      pending.waiters--;
      if (!pending.waiters && !pending.settled) {
        release(pending);
        pending.controller.abort();
      }
    }
    signal.throwIfAborted();
    if (expiryKnown.get(exact) === token) Object.assign(token, { key, expires });
    return expires;
  }

  // renewWithin (seconds): profiles running out sooner are renewed through Xcode first (guarded,
  // mac/ios-provision-profiles.js; it also gets minExpiry, so a renewal never replaces a usable
  // profile with a shorter one); force: Refresh now always asks. onRenewal({state, message,
  // before, after}) hears the outcome; a blocked renewal still installs with valid cached profiles.
  async function install(selected, signal, { minExpiry = 0, requireNewer = false, keepNewerInstalled = false,
    renewWithin = 3 * 86400, force = false, recheckAccount = false, onRenewal } = {}) {
    if (!selected || !UDID.test(selected.udid) || !CORE_ID.test(selected.coreId)) throw connectError(selected?.klass);
    const src = source();
    if (!src) throw new Error(NO_IPA);
    const target = await verifyTarget(selected, signal);
    if (!pinnedIdentity(await command(signal, '/usr/bin/security', ['find-identity', '-v', '-p', 'codesigning']))) {
      throw new Error('The Mac’s TwinDesk signing certificate is unavailable');
    }
    const work = await fs.mkdtemp(path.join(tmp, 'twindesk-ios-developer-'));
    try {
      // An automatic refresh must sign the exact copy checked before renewal. A manual install
      // explicitly chooses the stored app and can still install it over a newer one.
      const unpack = () => inventory(path.join(work, 'ipa'), signal, src.file);
      const staged = keepNewerInstalled ? await unpack() : null;
      if (staged) await checkVersion(target, signal, staged);
      const scan = async () => {
        const dir = await fs.mkdtemp(path.join(work, 'profiles-'));
        try { return await profiles(dir, target.udid, signal); } finally { await fs.rm(dir, { recursive: true, force: true }); }
      };
      let selectedProfiles = null;
      let missing = null;
      try { selectedProfiles = await scan(); } catch (error) {
        signal.throwIfAborted();
        // A malformed TwinDesk profile is the decoder's typed error, not a missing set a
        // renewal could replace: it reaches the person instead of becoming "prepare in Xcode".
        if (error.kind === 'profile') throw error;
        missing = error;
      }
      const before = selectedProfiles ? minimum(selectedProfiles) : 0;
      let renewal = null;
      if (renewer && (force || !selectedProfiles || before * 1000 - Date.now() <= renewWithin * 1000)) {
        const cachedProfiles = selectedProfiles;
        let outcome;
        // Refresh now asks for a renewal; the lock may still skip it when the selected device's
        // profiles are valid past the configured window and at or above the receipt floor.
        // An outstanding account rejection still has to reach Xcode. A skip would report the
        // current profiles and clear that rejection without asking.
        if (force && !recheckAccount && typeof renewer.setCheck === 'function') {
          renewer.setCheck(signal, { validate: async () => {
            const selected = await scan();
            const now = Date.now();
            for (const id of [APP, ...EXTENSIONS]) {
              const p = selected.get(id);
              if (!p) return false;
              if (p.expires * 1000 <= now + renewWithin * 1000) return false;
              if (p.expires < minExpiry) return false;
            }
            return true;
          } });
          try {
            outcome = await renewer.renew(signal, { udid: target.udid, minExpiry });
          } catch {
            signal.throwIfAborted();
            outcome = { state: 'failed', message: RENEW_FAILED };
          } finally {
            renewer.clearCheck?.(signal);
          }
        } else {
          try { outcome = await renewer.renew(signal, { udid: target.udid, minExpiry }); } catch {
            signal.throwIfAborted();
            outcome = { state: 'failed', message: RENEW_FAILED };
          }
        }
        renewal = { ...outcome, before };
        signal.throwIfAborted();
        if (renewal.restoreFailed) {
          onRenewal?.({ ...renewal, after: 0 });
          throw Object.assign(new Error(renewal.message || RENEW_FAILED), { kind: 'xcode' });
        }
        const identityGuard = renewal.identityCheckFailed === true || !!renewal.identities?.length;
        if (identityGuard) {
          selectedProfiles = cachedProfiles;
        } else {
          try { selectedProfiles = await scan(); missing = null; } catch (error) {
            signal.throwIfAborted();
            if (error.kind === 'profile') throw error;
            missing = error;
            selectedProfiles = null;
          }
        }
        renewal.after = selectedProfiles ? minimum(selectedProfiles) : 0;
        if (!identityGuard && renewal.state === 'current' && renewal.after > before) renewal.state = 'renewed';
        // 'the current profiles stay in use' (managed) only holds while valid profiles remain.
        if (!identityGuard && !selectedProfiles && ['managed', 'failed'].includes(renewal.state)) renewal.message = missing?.expired ? EXPIRED_NOT_RENEWED : NONE_NOT_RENEWED;
        onRenewal?.(renewal);
      }
      if (!selectedProfiles) {
        if (renewal && renewal.state !== 'renewed' && renewal.message) throw Object.assign(new Error(renewal.message), { kind: 'xcode' });
        throw missing;
      }
      const components = [APP, ...EXTENSIONS].map((bundleId) => ({ bundleId, expires: selectedProfiles.get(bundleId).expires }));
      const expires = Math.min(...components.map((p) => p.expires));
      if (expires <= minExpiry && requireNewer) return null;
      if (expires < minExpiry) throw new Error('Xcode needs to prepare a newer copy of TwinDesk for the selected device');
      const { app, targets, version, build } = staged || await unpack();
      const ent = path.join(work, 'entitlements.plist');
      const requirement = `=anchor apple generic and certificate leaf = H"${IDENTITY}" and certificate leaf[subject.OU] = "${TEAM}"`;
      for (const [id, bundle] of targets) {
        const { raw, entitlement } = selectedProfiles.get(id);
        await fs.writeFile(path.join(bundle, 'embedded.mobileprovision'), raw, { flag: 'wx' });
        await fs.writeFile(ent, JSON.stringify(entitlement));
        await command(signal, '/usr/bin/plutil', ['-convert', 'xml1', ent]);
        await command(signal, '/usr/bin/codesign', ['--force', '--sign', IDENTITY, '--timestamp=none',
          '--generate-entitlement-der', '--entitlements', ent, bundle], 60000);
        await command(signal, '/usr/bin/codesign', ['--verify', '--deep', '--strict', '-R', requirement, bundle], 60000);
      }
      await verifyTarget(target, signal);
      if (staged) await checkVersion(target, signal, staged);
      if (expires * 1000 <= Date.now()) throw new Error('Xcode needs to prepare TwinDesk for the selected device');
      let result;
      try {
        result = await core(signal, ['device', 'install', 'app', '--device', target.coreId, app], 120);
      } catch {
        signal.throwIfAborted();
        throw new Error('The device didn’t install TwinDesk');
      }
      if (!Array.isArray(result?.installedApplications) || !result.installedApplications.some((entry) => entry?.bundleID === APP || entry?.bundleIdentifier === APP)) {
        throw new Error('The device did not confirm that it installed TwinDesk');
      }
      return { udid: target.udid, device: target.name || target.klass, team: TEAM, identity: IDENTITY, bundleId: APP, version, build, expires, components,
        ipa: src.kind, ...(renewal ? { renewal: { state: renewal.state, before: renewal.before, after: renewal.after } } : {}) };
    } finally {
      await fs.rm(work, { recursive: true, force: true });
    }
  }

  // bundled(): an IPA is there to install (stored, or the legacy copy in the app).
  return { bundled: () => !!source(), source, stored, storedInfo: () => known?.info || null, list, lockState, apps, profileExpiry,
    forget: (udid) => {
      const exact = udid.toUpperCase();
      expiryKnown.delete(exact);
      // An in-flight lookup is retired for new callers. Callers already waiting keep their result,
      // no part of it is remembered, and their decode is not cancelled under them.
      for (const [token, waiting] of expiryPending) {
        for (const pendingKey of waiting.keys()) {
          if (pendingKey.startsWith(`${exact}\0`)) waiting.delete(pendingKey);
        }
        if (!waiting.size) expiryPending.delete(token);
      }
    },
    accountStatus: renewer?.accountStatus, accountPrefsKey: renewer?.accountPrefsKey, watchAccount: renewer?.watchAccount, install };
}

function str(v, n = 250) { return typeof v === 'string' ? v.slice(0, n) : ''; }

const INSTALL_USAGE = 'Usage: node ios-developer-sign.js --install --device UDID [--ipa /absolute/TwinDesk.ipa]';

function usageError(message) {
  const error = new Error(`${message}\n${INSTALL_USAGE}`);
  error.exitCode = 2;
  return error;
}

// --device is one exact UDID. --ipa is one absolute path that exists; the default is the
// stored fork build. Both are checked before any device is listed.
function installArgs(argv) {
  let udid = '';
  let ipa = '';
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    if (flag !== '--device' && flag !== '--ipa') throw usageError(`Unknown argument: ${flag}`);
    const value = argv[++i];
    if (!value || value.startsWith('--')) throw usageError(`Missing value for ${flag}`);
    if (flag === '--device' ? udid !== '' : ipa !== '') throw usageError(`${flag} is given more than once`);
    if (flag === '--device') udid = value;
    else ipa = value;
  }
  if (!udid) throw usageError('--device is required');
  if (!UDID.test(udid)) throw usageError('--device must be the exact iPhone or iPad UDID');
  if (ipa && !path.isAbsolute(ipa)) throw usageError('--ipa must be an absolute path');
  if (ipa && !existsSync(ipa)) throw usageError(`No IPA at ${ipa}`);
  return { udid: udid.toUpperCase(), ipa };
}

// node mac/ios-developer-sign.js --install --device UDID [--ipa /absolute/TwinDesk.ipa]
// One listed device is installed with cached Xcode profiles. No renewer is passed, so a
// missing or expired profile fails without starting Xcode or an Apple account sign-in.
async function installCommand(argv, { signerFor = (ipa) => create(ipa ? { ipas: [ipa] } : {}), log = console.log } = {}) {
  const { udid, ipa } = installArgs(argv);
  const signer = signerFor(ipa);
  const signal = new AbortController().signal;
  const devices = await signer.list(signal);
  const matches = (Array.isArray(devices) ? devices : []).filter((d) => typeof d?.udid === 'string' && d.udid.toUpperCase() === udid);
  if (matches.length !== 1) {
    throw new Error(matches.length ? `More than one paired device matches ${udid}` : `No paired iPhone or iPad matches ${udid}`);
  }
  const device = matches[0];
  try {
    requireUnlocked(device, await signer.lockState(device, signal));
  } catch {
    signal.throwIfAborted();
    throw connectError(device.klass);
  }
  const receipt = await signer.install(device, signal);
  log(JSON.stringify(receipt));
  return receipt;
}

module.exports = { create, pairedDevices, pinnedIdentity, completeCause, commandFailure, commandLabel, installCommand, TEAM, IDENTITY, APP, IPA, STORED, NO_IPA };

// node mac/ios-developer-sign.js --verify FILE.ipa: the staging script's check, same inventory rules.
if (require.main === module) {
  if (process.argv[2] === '--install') {
    installCommand(process.argv.slice(3)).then(() => {}, (error) => {
      console.error(error.message);
      process.exitCode = Number.isInteger(error.exitCode) ? error.exitCode : 1;
    });
  } else {
    const expected = process.argv[5];
    if (process.argv[2] !== '--verify' || (process.argv.length !== 4 &&
        (process.argv.length !== 6 || process.argv[4] !== '--expect-build' || !/^[1-9]\d{0,3}$/.test(expected)))) {
      console.error('Usage: node ios-developer-sign.js --verify TwinDesk.ipa [--expect-build BUILD]');
      process.exitCode = 2;
    } else {
      create({ ipas: [path.resolve(process.argv[3])] }).stored(undefined, !!expected).then((info) => {
        if (!info?.valid) throw new Error(info?.error || 'The IPA is missing');
        if (expected && (info.componentBuilds.length !== 3 || info.componentBuilds.some((b) => b !== expected))) {
          throw new Error('Unexpected TwinDesk app or extension build');
        }
        console.log(JSON.stringify({ bundleId: APP, version: info.version }));
      }).catch((error) => { console.error(error.message); process.exitCode = 1; });
    }
  }
}
