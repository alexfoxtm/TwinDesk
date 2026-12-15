#!/usr/bin/env node
// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Fail closed when MAC_KEYCHAIN_PROFILE does not authorize the helper's keychain group: macOS
// kills code that claims a restricted entitlement without a matching profile, so the build must
// not sign the helper with the group on a profile that does not grant it.
// Reads only the Entitlements dictionary. Does not print the profile and does not use Keychain.
'use strict';

const fs = require('fs');

// The helper's app-like bundle id and the access group its entitlements name: the app's own
// group, so the item survives a helper id change.
const HELPER_ID = 'io.github.alexfoxtm.twindesk.keychain';
const GROUP_ID = 'io.github.alexfoxtm.twindesk';

// The profile plist, read as the tree it is.
//
// A grant counts only where Apple puts it: as a direct entry of the top-level Entitlements
// dictionary. A text search cannot tell that dictionary from an unrelated one, or a direct
// entry from a nested one, so the plist is tokenized and walked. This understands the subset
// Apple writes (dict, array, string, key, and the scalar types as opaque text); anything it
// does not understand ends the parse, and an unreadable profile grants nothing.

function emptyDict() {
  return Object.create(null); // no prototype names: only keys the profile actually wrote
}

function skipSpace(text, pos) {
  while (pos < text.length && /\s/.test(text[pos])) pos += 1;
  return pos;
}

// The next real tag. Comments, the XML declaration and a DOCTYPE are skipped, never read.
function readTag(text, pos) {
  for (;;) {
    pos = skipSpace(text, pos);
    if (text[pos] !== '<') return null;
    if (text.startsWith('<!--', pos)) {
      const end = text.indexOf('-->', pos + 4);
      if (end < 0) return null;
      pos = end + 3;
      continue;
    }
    if (text[pos + 1] === '!' || text[pos + 1] === '?') {
      const end = text.indexOf('>', pos);
      if (end < 0) return null;
      pos = end + 1;
      continue;
    }
    const end = text.indexOf('>', pos);
    if (end < 0) return null;
    const raw = text.slice(pos + 1, end).trim();
    const closing = raw.startsWith('/');
    const body = (closing ? raw.slice(1) : raw).trim();
    const selfClosing = body.endsWith('/');
    const name = (selfClosing ? body.slice(0, -1) : body).trim().split(/\s/)[0];
    return { name, closing, selfClosing, end: end + 1 };
  }
}

function decode(text) {
  return text.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|amp|lt|gt|quot|apos);/g, (whole, entity) => {
    const named = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }[entity];
    if (named) return named;
    const code = entity[1] === 'x' ? parseInt(entity.slice(2), 16) : parseInt(entity.slice(1), 10);
    return code <= 0x10ffff ? String.fromCodePoint(code) : whole;
  });
}

function readText(text, pos, name) {
  const close = `</${name}>`;
  const at = text.indexOf(close, pos);
  if (at < 0) return null;
  return { value: decode(text.slice(pos, at)), end: at + close.length };
}

function readValue(text, pos) {
  const tag = readTag(text, pos);
  if (!tag || tag.closing) return null;
  if (tag.selfClosing) {
    const value = tag.name === 'dict' ? emptyDict() : tag.name === 'array' ? [] : '';
    return { value, end: tag.end };
  }
  if (tag.name === 'dict') return readDict(text, tag.end);
  if (tag.name === 'array') return readArray(text, tag.end);
  return readText(text, tag.end, tag.name);
}

function readDict(text, pos) {
  const value = emptyDict();
  for (;;) {
    const tag = readTag(text, pos);
    if (!tag) return null;
    pos = tag.end;
    if (tag.closing) return tag.name === 'dict' ? { value, end: pos } : null;
    if (tag.name !== 'key' || tag.selfClosing) return null;
    const key = readText(text, pos, 'key');
    if (!key) return null;
    pos = key.end;
    // A plist dictionary has one value per key; a duplicate is malformed and refused, so a
    // second Entitlements entry can never override an empty first one.
    if (Object.prototype.hasOwnProperty.call(value, key.value)) return null;
    const item = readValue(text, pos);
    if (!item) return null;
    pos = item.end;
    value[key.value] = item.value;
  }
}

function readArray(text, pos) {
  const value = [];
  for (;;) {
    const tag = readTag(text, pos);
    if (!tag) return null;
    if (tag.closing) return tag.name === 'array' ? { value, end: tag.end } : null;
    const item = readValue(text, pos);
    if (!item) return null;
    value.push(item.value);
    pos = item.end;
  }
}

// The root value of the embedded plist; the CMS wrapper around it is ignored.
function parsePlist(text) {
  const at = text.indexOf('<plist');
  if (at < 0) return null;
  const tag = readTag(text, at);
  if (!tag || tag.closing || tag.selfClosing || tag.name !== 'plist') return null;
  return readValue(text, tag.end);
}

// The top-level Entitlements dictionary, or null. Only a non-empty dictionary can grant: an
// empty one, a missing one, or a value of another type authorizes nothing.
function entitlements(text) {
  const root = parsePlist(text);
  if (!root || typeof root.value !== 'object' || root.value === null || Array.isArray(root.value)) return null;
  const ent = root.value.Entitlements;
  if (typeof ent !== 'object' || ent === null || Array.isArray(ent)) return null;
  if (Object.keys(ent).length === 0) return null;
  return ent;
}

// A direct entry only: an own key of the parsed dictionary, never a prototype name.
function entry(ent, key) {
  return Object.prototype.hasOwnProperty.call(ent, key) ? ent[key] : undefined;
}

function arrayValues(ent, key) {
  const value = entry(ent, key);
  return Array.isArray(value) ? value.filter((x) => typeof x === 'string') : [];
}

function stringValue(ent, key) {
  const value = entry(ent, key);
  return typeof value === 'string' ? value : '';
}

// Apple spells a macOS profile's application identifier with the com.apple. prefix (TN3125).
// check-provision-profile.js also reads the unprefixed spelling, so prefer the macOS one and
// fall back to it; a key Apple does not define is never read.
function applicationIdentifier(ent) {
  return stringValue(ent, 'com.apple.application-identifier') || stringValue(ent, 'application-identifier');
}

// A profile for a wildcard App ID (<team>.*) covers every id and group under that team.
function covers(value, expected, team) {
  return value === expected || value === `${team}.*`;
}

function check(buf, team) {
  const text = Buffer.from(buf).toString('latin1');
  const ent = entitlements(text);
  const helperId = `${team}.${HELPER_ID}`;
  const group = `${team}.${GROUP_ID}`;
  if (!team) return { ok: false, why: 'no team is known' };
  if (!ent) return { ok: false, why: `has no Entitlements for ${helperId}` };
  const appId = applicationIdentifier(ent);
  const groups = arrayValues(ent, 'keychain-access-groups');
  if (!appId) return { ok: false, why: `has no application-identifier for ${helperId}` };
  if (!covers(appId, helperId, team)) return { ok: false, why: `is for ${appId}, not ${helperId}` };
  if (!groups.some((g) => covers(g, group, team))) {
    return { ok: false, why: `grants no ${group} keychain access group` };
  }
  return { ok: true };
}

function main(argv) {
  const file = argv[2];
  const team = argv[3];
  if (!file || !team) {
    process.stderr.write('error: MAC_KEYCHAIN_PROFILE needs a profile file and the team id\n');
    process.exit(1);
  }
  let buf;
  try {
    buf = fs.readFileSync(file);
  } catch (_) {
    process.stderr.write('error: MAC_KEYCHAIN_PROFILE was supplied but could not be read. Refusing to use it.\n');
    process.exit(1);
  }
  const result = check(buf, team);
  if (!result.ok) {
    process.stderr.write(`error: MAC_KEYCHAIN_PROFILE ${result.why}. Refusing to sign the helper with a keychain group.\n`);
    process.exit(1);
  }
}

if (require.main === module) main(process.argv);

module.exports = { check, covers, HELPER_ID, GROUP_ID };
