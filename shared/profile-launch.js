// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
'use strict';

const { makeIdent, validComponent } = require('./app-window-ident');

const TYPES = Object.freeze({ managed: 'android.os.usertype.profile.MANAGED', clone: 'android.os.usertype.profile.CLONE' });
const POLICY = /SecurityException\b|not allowed|permission denial|requires? (?:the )?permission|\b(?:access|activity|launch|start|permission) denied\b|^\s*denied\b|no_debugging_features|debugging restrictions?/im;
const DUMP_ERROR = /\bDUMP (?:TIMEOUT|FAILED)\b/i;
const FREEFORM_MAKERS = /xiaomi|redmi|poco/i;
const MAX_ID = 2147483647;
const RESOLVE_METADATA = /^priority=-?\d+ (?:match=0x[\da-f]+|preferredOrder=-?\d+ match=0x[\da-f]+ specificIndex=-?\d+ isDefault=(?:true|false))$/;
// Issued preflights carry private evidence and are consumed before the first launch await.
const pending = new WeakMap();

const COMMANDS = Object.freeze({
  current: 'am get-current-user',
  users: 'dumpsys user',
  trust: 'dumpsys trust',
  resolve: 'cmd package resolve-activity --brief --user ${N} -a android.intent.action.MAIN -c android.intent.category.LAUNCHER ${pkg}',
  start: 'am start --user ${N} --display ${D}${mode} -n ${comp}',
  activities: 'dumpsys activity activities ${pkg}',
});
const PLACE_MS = 6000;
const PLACE_POLL_MS = 275;
const PLACE_READ_MS = 5000;
const ACCESS_MAX = 8;
// A resumed/top record is the foreground witness. Its presence must agree with the target.
const FOREGROUND = /\b(mResumedActivity|topResumedActivity|mFocusedApp|ResumedActivity|mFocusedActivity)\s*[=:]/;
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function validId(id, min = 0) {
  return Number.isInteger(id) && id >= min && id <= MAX_ID;
}

function parseCurrentUser(out) {
  if (typeof out !== 'string') return null;
  const text = out.trim();
  const id = Number(text);
  return /^(0|[1-9]\d*)$/.test(text) && validId(id) ? id : null;
}

function one(text, pattern) {
  const matches = [...text.matchAll(pattern)];
  return matches.length === 1 ? matches[0][1] : undefined;
}

// Take only lines nested under this header, without borrowing a following section.
function nestedLines(lines, indent) {
  const end = lines.findIndex((line) => line.trim() && line.search(/\S/) <= indent);
  return end === -1 ? lines : lines.slice(0, end);
}

function parsePolicy(lines) {
  const fields = lines.filter((line) => line.trim());
  const indent = fields.reduce((min, line) => Math.min(min, line.search(/\S/)), Infinity);
  const sections = fields.flatMap((line, index) =>
    line.search(/\S/) === indent && line.trimStart().startsWith('Effective restrictions:') ? [index] : []);
  if (sections.length !== 1 || fields[sections[0]].trim() !== 'Effective restrictions:') return null;
  const restrictions = nestedLines(fields.slice(sections[0] + 1), indent).map((line) => line.trim());
  if (restrictions.length === 1 && restrictions[0] === 'none') return false;
  if (!restrictions.length || restrictions.some((row) => !/^(?:no|allow|ensure)_[a-z0-9_]+$/.test(row))) return null;
  return restrictions.includes('no_debugging_features');
}

// The dump has no stable public grammar. A missing or ambiguous field cannot authorize launch.
function parseUsers(out) {
  if (typeof out !== 'string' || DUMP_ERROR.test(out)) return null;
  const headers = [...out.matchAll(/^[ \t]*UserInfo\{[^\r\n]*$/gm)];
  if (!headers.length) return null;
  const users = [];
  const ids = new Set();
  for (const [index, header] of headers.entries()) {
    const fields = /^\s*UserInfo\{(\d+):[^\r\n]*:[\da-fA-F]+\}([ \t].*)?$/.exec(header[0]);
    const id = parseCurrentUser(fields?.[1]);
    const serial = one(fields?.[2] || '', /[ \t]serialNo=(\S*)/g);
    if (id === null || ids.has(id) || serial === undefined || !/^(0|[1-9]\d*)$/.test(serial)) return null;
    ids.add(id);
    const lines = nestedLines(out.slice(header.index + header[0].length, headers[index + 1]?.index).split(/\r?\n/),
      header[0].search(/\S/));
    const body = lines.join('\n');
    const types = [...fields[2].matchAll(/[ \t]type=(\S*)/g), ...body.matchAll(/^[ \t]*(?:Type:[ \t]*|type=)(\S*)/gm)];
    const type = types.length === 1 ? types[0][1] : undefined;
    const parent = parseCurrentUser(one(body, /^[ \t]*(?:parent[ \t]*[:=]|profileGroupId[ \t]*[:=]|Profile group ID:)([^\r\n]*)/gm));
    const state = one(body, /^[ \t]*State:([^\r\n]*)/gm)?.trim();
    const quietFlag = one(body, /^[ \t]*quietMode[ \t]*[:=]([^\r\n]*)/gm)?.trim();
    const denied = parsePolicy(lines);
    users.push({
      id, serial, type, parent, denied,
      running: state?.startsWith('RUNNING_') === true,
      unlocked: state === 'RUNNING_UNLOCKED',
      quiet: quietFlag === 'true' ? true : quietFlag === 'false' ? false : null,
    });
  }
  return users;
}

function parseTrustLocked(out, user) {
  if (typeof out !== 'string' || DUMP_ERROR.test(out) || !validId(user, 1)) return null;
  const status = out.split(/\r?\n/).map((line) =>
    /^[ \t]*User (\d+)(?:[ \t]+\([^()]*\))?:(.*)$/.exec(line) ??
    /^[ \t]*User "[^"]*" \(id=(\d+)(?:, [^()]*)?\)(?: \(current\))?:(.*)$/.exec(line)
  ).filter((fields) => parseCurrentUser(fields?.[1]) === user);
  if (status.length !== 1) return null;
  const locked = one(status[0][2], /(?:^|[ \t,;])deviceLocked=([^\s,;]*)/g);
  return locked === '0' ? false : locked === '1' ? true : null;
}

async function run(shell, live, command, timeout, failure) {
  if (!live()) return { result: 'stale' };
  let reply;
  try {
    reply = await shell(command, { timeout });
  } catch (_) {
    return { result: live() ? failure : 'stale' };
  }
  if (!live()) return { result: 'stale' };
  const err = reply?.err || '';
  const out = reply?.out || '';
  if (typeof out !== 'string' || typeof err !== 'string') return { result: failure };
  if (POLICY.test(err) || (command !== COMMANDS.users && POLICY.test(out))) return { result: 'denied' };
  if (reply?.code !== 0 || err.trim()) return { result: failure };
  return { result: 'ok', out };
}

async function checkUser({ shell, key, kind, live, expected }) {
  let read = await run(shell, live, COMMANDS.current, 5000, 'unsupported');
  if (read.result !== 'ok') return read;
  const parent = parseCurrentUser(read.out);
  if (parent === null) return { result: 'unsupported' };
  if (expected && parent !== expected.parent) return { result: 'stale' };

  read = await run(shell, live, COMMANDS.users, 5000, 'unsupported');
  if (read.result !== 'ok') return read;
  const matches = parseUsers(read.out)?.filter((row) => row.serial === key);
  if (matches?.length !== 1) return { result: 'unsupported' };
  const target = matches[0];
  if (expected && target.id !== expected.user) return { result: 'stale' };
  if (target.id === parent || target.id === 0 || target.parent !== parent || target.type !== TYPES[kind]) return { result: 'unsupported' };
  if (target.denied === null) return { result: 'unsupported' };
  if (target.denied) return { result: 'denied' };
  if (target.quiet === true) return { result: 'paused' };
  if (!target.running || !target.unlocked) return { result: 'locked' };
  if (target.quiet !== false) return { result: 'unsupported' };

  read = await run(shell, live, COMMANDS.trust, 5000, 'locked');
  if (read.result !== 'ok') return read;
  if (parseTrustLocked(read.out, target.id) !== false) return { result: 'locked' };
  return { result: 'ok', user: target.id, parent };
}

async function checkApp({ shell, ident, kind, comp, live }, expected) {
  const checked = await checkUser({ shell, key: ident.profile, kind, live, expected });
  if (checked.result !== 'ok') return checked;
  const command = COMMANDS.resolve.replace('${N}', checked.user).replace('${pkg}', ident.pkg);
  const read = await run(shell, live, command, 5000, 'failed');
  if (read.result !== 'ok') return read;
  const lines = read.out.trim().split(/\r?\n/).map((line) => line.trim());
  if (lines[0] === '' || lines[0] === 'No activity found') return { result: lines.length === 1 ? 'gone' : 'unsupported' };
  if (lines.length === 2 && RESOLVE_METADATA.test(lines[0])) lines.shift();
  if (lines.length !== 1 || lines[0] !== comp) return { result: 'unsupported' };
  return checked;
}

async function checkProfile({ shell, ident: input, kind, comp, allowKinds, live, posterUser = null }) {
  const ident = makeIdent(input);
  if (!ident?.profile || typeof shell !== 'function' || typeof live !== 'function' ||
      typeof kind !== 'string' || !Object.hasOwn(TYPES, kind) || !(allowKinds instanceof Set) ||
      !allowKinds.has(kind) || !validComponent(comp, ident.pkg)) return { result: 'unsupported' };
  const request = { shell, ident, kind, comp, live: () => allowKinds.has(kind) && live(ident, kind, comp) === true };
  const checked = await checkApp(request);
  if (checked.result !== 'ok') return checked;
  if (posterUser !== null && posterUser !== checked.user) return { result: 'unsupported' };
  if (!request.live()) return { result: 'stale' };
  const preflight = Object.freeze({ result: 'ok', ident, kind, comp });
  pending.set(preflight, { request, expected: checked });
  return preflight;
}

// Consume one preflight on its original route. The caller supplies the display on that route.
async function startAppAs({ preflight, displayId, maker, live = () => true }) {
  const plan = pending.get(preflight);
  if (!plan || !validId(displayId, 1)) return 'failed';
  pending.delete(preflight);
  const { expected } = plan;
  const request = { ...plan.request, live: () => live() === true && plan.request.live() };
  const checked = await checkApp(request, expected);
  if (checked.result !== 'ok') return checked.result;
  const { shell, comp } = request;
  const xiaomi = typeof maker === 'string' && FREEFORM_MAKERS.test(maker);
  // A launcher class can contain a literal dollar sign. Quote it to prevent shell expansion.
  const arg = comp.includes('$') ? `'${comp}'` : comp;
  const command = COMMANDS.start.replace('${N}', checked.user).replace('${D}', displayId)
    .replace('${mode}', xiaomi ? ' --windowingMode 1' : '').replace('${comp}', () => arg);
  const read = await run(shell, request.live, command, 8000, 'failed');
  if (read.result !== 'ok') return read.result;
  const started = /^Starting: Intent \{[^\r\n]*\bcmp=([^\s}]+)[^\r\n]*\}$/.exec(read.out.trim())?.[1];
  return started === comp ? 'ok' : 'failed';
}

// The activity dump is Android's text inventory, not a stable public grammar. Only a record that
// names the exact component inside the session display's block, for the checked user, counts.
function displayBlocks(out) {
  const blocks = [];
  let block = null;
  for (const line of out.split(/\r?\n/)) {
    const header = /^[ \t]*Display #(\d+)\b/.exec(line);
    if (header) {
      blocks.push(block = { id: Number(header[1]), indent: line.search(/\S/), lines: [] });
    } else if (block && line.trim()) {
      // A root summary can repeat the foreground of a different display. Some dumps put
      // the foreground field itself flush with the display header.
      if (/^\s*RootWindowContainer\b/.test(line) ||
          (line.search(/\S/) <= block.indent && !FOREGROUND.test(line) &&
           !line.includes('ActivityRecord{') && !inactiveRecord(line))) block = null;
      else block.lines.push(line);
    }
  }
  return blocks;
}

function componentNames(comp, pkg) {
  const names = [comp];
  if (comp.startsWith(`${pkg}/.`)) names.push(`${pkg}/${pkg}.${comp.slice(pkg.length + 2)}`);
  return names;
}

// The identity fields must be inside a single complete record. Keep the record id so a
// separate history entry can contradict the foreground, regardless of their order.
function activityRecord(line) {
  const match = /\bActivityRecord\{(\w+)\s+u(0|[1-9]\d*)\s+([\w.]+\/[\w.$]+)\s+t(\d+)(?:\s+[^{}]*)?\}/.exec(line);
  if (!match || /[{}]/.test(line.replace(match[0], ''))) return null;
  const fields = line.split(/[\s{}(),;]+/);
  if (fields.filter((field) => /^u\d+$/.test(field)).length !== 1 ||
      fields.filter((field) => /^[\w.]+\/[\w.$]+$/.test(field)).length !== 1 ||
      fields.filter((field) => /^t\d+$/.test(field)).length !== 1) return null;
  return {
    record: { id: match[1], user: Number(match[2]), component: match[3], task: match[4] },
    prefix: line.slice(0, match.index), text: match[0],
  };
}

function inactiveRecord(line) {
  return /\bm?state\s*[=:]\s*(?!RESUMED\b)\w+/i.test(line) ||
    /\b(?:m|is)?(?:visible|nowVisible|visibleRequested|clientVisible|reportedVisible)\s*[=:]\s*(?:false|0)\b/i.test(line) ||
    /\b(?:m|is)?(?:finishing|hidden|stopped|appStopped|destroyed|forceHidden|hiddenRequested)\s*[=:]\s*(?:true|1)\b/i.test(line) ||
    /\bt\d+\s+f\b/.test(line);
}

function placedOnDisplay(out, { displayId, user, comp, pkg }) {
  if (typeof out !== 'string' || DUMP_ERROR.test(out) || !validId(displayId, 1) || !validId(user, 1) || !validComponent(comp, pkg)) return false;
  const blocks = displayBlocks(out).filter((block) => block.id === displayId);
  if (blocks.length !== 1) return false;
  const names = componentNames(comp, pkg);
  const records = new Map();
  let current = null;
  let foreground = null;
  let resumed = false;
  for (const line of blocks[0].lines) {
    let details = line;
    const focus = FOREGROUND.exec(line);
    if (focus && (!/^\s*\*?\s*$/.test(line.slice(0, focus.index)) ||
        !line.slice(focus.index + focus[0].length).trimStart().startsWith('ActivityRecord{'))) return false;
    if (line.includes('ActivityRecord{')) {
      const parsed = activityRecord(line);
      if (!parsed) return false;
      const { record, prefix, text } = parsed;
      const target = names.includes(record.component);
      if (target && record.user !== user) return false;
      let entry = records.get(record.id);
      if (!entry) {
        entry = { ...record, target, inactive: false };
        records.set(record.id, entry);
      } else if (entry.user !== record.user || entry.task !== record.task ||
          (entry.component !== record.component && !(entry.target && target))) return false;
      // A field such as resultTo identifies another activity but doesn't start its history.
      // Only flags inside the braces describe that reference. Surrounding fields stay with the owner.
      if (inactiveRecord(text)) entry.inactive = true;
      details = line.replace(text, ' ');
      if (focus || /^\s*(?:\*\s*)?(?:Hist\s+#\d+:\s*)?$/.test(prefix)) current = entry;
      else if (!/(?:^|\s)\w+\s*[=:]\s*$/.test(prefix)) return false;
      if (focus) {
        if (!target || (foreground && foreground !== current)) return false;
        foreground = current;
        if (focus[1].endsWith('ResumedActivity')) resumed = true;
      }
    }
    // Details often follow the record on separate lines. An unrelated older activity
    // may be stopped even while this one is resumed.
    if (inactiveRecord(details)) {
      if (!current) return false;
      current.inactive = true;
    }
  }
  return resumed && !foreground.inactive;
}

// The availability filter: one entry per profile the bound route proves eligible right now.
// A single read of each system report covers every profile, so the work is bounded. Unreadable
// or contradictory evidence excludes a row; it never authorizes one. null means not verified.
async function readProfileAccess({ shell, live = () => true }) {
  if (typeof shell !== 'function' || typeof live !== 'function') return null;
  let read = await run(shell, live, COMMANDS.current, PLACE_READ_MS, 'unsupported');
  if (read.result !== 'ok') return null;
  const parent = parseCurrentUser(read.out);
  if (parent === null) return null;
  read = await run(shell, live, COMMANDS.users, PLACE_READ_MS, 'unsupported');
  if (read.result !== 'ok') return null;
  const rows = parseUsers(read.out);
  if (!rows) return null;
  read = await run(shell, live, COMMANDS.trust, PLACE_READ_MS, 'locked');
  if (read.result !== 'ok') return null;
  const serials = new Map();
  for (const row of rows) serials.set(row.serial, (serials.get(row.serial) || 0) + 1);
  const eligible = rows.filter((row) => row.id !== parent && row.id !== 0 && row.parent === parent &&
    (row.type === TYPES.managed || row.type === TYPES.clone) && row.running && row.unlocked &&
    row.quiet === false && row.denied === false && serials.get(row.serial) === 1 &&
    parseTrustLocked(read.out, row.id) === false);
  return Object.freeze(eligible.sort((a, b) => a.id - b.id).slice(0, ACCESS_MAX).map((row) => Object.freeze({
    key: row.serial, kind: row.type === TYPES.managed ? 'managed' : 'clone',
  })));
}

// After the one-shot launch, prove the exact app and Android user are on the display this scrcpy
// session created before the caller reveals frames or enables input. The display id comes from the
// session's own server log, and the user from the same checked profile mapping as the launch.
async function verifyPlaced({ ident: input, kind, comp, displayId, shell, live = () => true, waitMs = PLACE_MS }) {
  const ident = makeIdent(input);
  if (!ident?.profile || typeof shell !== 'function' || typeof live !== 'function' ||
      typeof kind !== 'string' || !Object.hasOwn(TYPES, kind) || !validId(displayId, 1) ||
      !Number.isFinite(waitMs) || waitMs < 0 || !validComponent(comp, ident.pkg)) return 'unsupported';
  const checked = await checkApp({ shell, ident, kind, comp, live });
  if (checked.result !== 'ok') return checked.result;
  const command = COMMANDS.activities.replace('${pkg}', ident.pkg);
  const deadline = Date.now() + waitMs;
  while (live()) {
    const left = deadline - Date.now();
    if (left <= 0) break;
    // Bound the read by the time left, and judge its answer only if it returned in time.
    const read = await run(shell, live, command, Math.min(PLACE_READ_MS, left), 'failed');
    if (read.result !== 'ok') return read.result;
    if (Date.now() >= deadline) break;
    if (placedOnDisplay(read.out, { displayId, user: checked.user, comp, pkg: ident.pkg })) return 'ok';
    const rest = deadline - Date.now();
    if (rest <= 0) break;
    await pause(Math.min(PLACE_POLL_MS, rest));
  }
  return live() ? 'failed' : 'stale';
}

function sentenceOf(result) {
  switch (result) {
    case 'paused': return 'Work apps are paused on the phone.';
    case 'locked': return 'Unlock work apps on the phone to open this app.';
    case 'denied': return "The phone's work policy doesn't allow opening this app from a computer.";
    case 'unsupported': case 'gone': case 'failed': return "This phone can't open this kind of app in a window.";
    default: return '';
  }
}

module.exports = { checkProfile, startAppAs, verifyPlaced, readProfileAccess, placedOnDisplay, parseCurrentUser, parseUsers, parseTrustLocked, sentenceOf, TYPES, COMMANDS };
