// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
'use strict';

const { component } = require('./appstart');
const { KEY, PKG, validComponent } = require('./app-window-ident');

const TYPES = Object.freeze({ managed: 'android.os.usertype.profile.MANAGED', clone: 'android.os.usertype.profile.CLONE' });
const POLICY = /SecurityException\b|not allowed|permission denial|requires? (?:the )?permission|\b(?:access|activity|launch|start|permission) denied\b|^\s*denied\b|no_debugging_features|debugging restrictions?/im;
const DUMP_ERROR = /\bDUMP (?:TIMEOUT|FAILED)\b/i;
const FREEFORM_MAKERS = /xiaomi|redmi|poco/i;
const MAX_ID = 2147483647;

const COMMANDS = Object.freeze({
  current: 'am get-current-user',
  users: 'dumpsys user',
  trust: 'dumpsys trust',
  resolve: 'cmd package resolve-activity --brief --user ${N} -a android.intent.action.MAIN -c android.intent.category.LAUNCHER ${pkg}',
  start: 'am start --user ${N} --display ${D}${mode} -n ${comp}',
});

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
    const body = out.slice(header.index + header[0].length, headers[index + 1]?.index);
    const types = [...fields[2].matchAll(/[ \t]type=(\S*)/g), ...body.matchAll(/^[ \t]*(?:Type:[ \t]*|type=)(\S*)/gm)];
    const type = types.length === 1 ? types[0][1] : undefined;
    const parent = parseCurrentUser(one(body, /^[ \t]*(?:parent[ \t]*[:=]|profileGroupId[ \t]*[:=]|Profile group ID:)([^\r\n]*)/gm));
    const state = one(body, /^[ \t]*State:([^\r\n]*)/gm)?.trim();
    const quietFlag = one(body, /^[ \t]*quietMode[ \t]*[:=]([^\r\n]*)/gm)?.trim();
    const denied = /\bno_debugging_features\b/i.test(body);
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
  const lines = out.split(/\r?\n/).filter((line) => {
    const id = /^\s*User (\d+)(?:[ \t]+\([^\r\n]*\))?:/.exec(line)?.[1] ??
      /^\s*User "[^"\r\n]*" \(id=(\d+)(?:, [^)]*)?\)(?: \(current\))?:/.exec(line)?.[1];
    return parseCurrentUser(id) === user;
  });
  if (lines.length !== 1) return null;
  const locked = one(lines[0], /\bdeviceLocked=([^\s,;]*)/g);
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
  if (target.denied) return { result: 'denied' };
  if (target.quiet === true) return { result: 'paused' };
  if (!target.running || !target.unlocked) return { result: 'locked' };
  if (target.quiet !== false) return { result: 'unsupported' };

  read = await run(shell, live, COMMANDS.trust, 5000, 'locked');
  if (read.result !== 'ok') return read;
  if (parseTrustLocked(read.out, target.id) !== false) return { result: 'locked' };
  return { result: 'ok', user: target.id, parent };
}

function validRequest(shell, key, kind, live) {
  return typeof shell === 'function' && typeof live === 'function' && typeof key === 'string' &&
    KEY.test(key) && typeof kind === 'string' && Object.hasOwn(TYPES, kind);
}

async function checkProfile({ shell, key, pkg, kind, comp, allowKinds, live }) {
  if (!validRequest(shell, key, kind, live) || !(allowKinds instanceof Set) || !allowKinds.has(kind) ||
      typeof pkg !== 'string' || pkg.length > 200 || !PKG.test(pkg) || !validComponent(comp, pkg)) return { result: 'unsupported' };
  const checked = await checkUser({ shell, key, kind, live });
  if (checked.result !== 'ok') return checked;
  const command = COMMANDS.resolve.replace('${N}', checked.user).replace('${pkg}', pkg);
  const read = await run(shell, live, command, 5000, 'denied');
  if (read.result !== 'ok') return read;
  const resolved = component(read.out, pkg);
  if (!resolved) return { result: 'gone' };
  const components = read.out.split(/\r?\n/).filter((line) => /^[\w.]+\/[\w.$]+$/.test(line.trim()));
  if (components.length !== 1 || resolved !== comp) return { result: 'unsupported' };
  return { ...checked, comp };
}

async function recheckProfile({ shell, key, kind, user, parent, live }) {
  if (!validRequest(shell, key, kind, live) || !validId(user, 1) || !validId(parent)) return { result: 'unsupported' };
  return checkUser({ shell, key, kind, live, expected: { user, parent } });
}

// Call only after recheckProfile on the same authenticated session and ADB route.
async function startAppAs({ shell, displayId, user, comp, maker, live }) {
  const pkg = typeof comp === 'string' ? comp.split('/')[0] : '';
  if (typeof shell !== 'function' || typeof live !== 'function' || !validId(user, 1) || !validId(displayId, 1) ||
      pkg.length > 200 || !PKG.test(pkg) || !validComponent(comp, pkg)) return 'failed';
  const xiaomi = typeof maker === 'string' && FREEFORM_MAKERS.test(maker);
  // A launcher class can contain a literal dollar sign. Quote it to prevent shell expansion.
  const arg = comp.includes('$') ? `'${comp}'` : comp;
  const command = COMMANDS.start.replace('${N}', user).replace('${D}', displayId)
    .replace('${mode}', xiaomi ? ' --windowingMode 1' : '').replace('${comp}', () => arg);
  const read = await run(shell, live, command, 8000, 'failed');
  if (read.result !== 'ok') return read.result;
  const started = /^Starting: Intent \{[^\r\n]*\bcmp=([^\s}]+)[^\r\n]*\}$/.exec(read.out.trim())?.[1];
  return started === comp ? 'ok' : 'failed';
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

module.exports = { checkProfile, recheckProfile, startAppAs, parseCurrentUser, parseUsers, parseTrustLocked, sentenceOf, TYPES, COMMANDS };
