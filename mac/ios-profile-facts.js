// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// One decoder for a .mobileprovision, shared by the installer's profile selection
// (mac/ios-developer-sign.js profiles()) and by the renewer's inspection and renewal floor
// (mac/ios-provision-profiles.js inspect()). Both read the same facts through it, so an identifiable
// malformed TwinDesk profile is the same typed error on both paths and neither can skip it silently.
// A profile security cannot decode is skipped on both, with the fixed diagnostic below.
//
// The decoded plist is written to `plist`. `run(file, argv)` returns stdout; the caller's runner
// keeps its own signal and timeout handling.
//
// A profile is TwinDesk's when its application-identifier is `${team}.${appIds[i]}`. Any other
// profile is skipped (null): another app's. A profile that claims a TwinDesk ID is validated
// below, and skipped too when its team identifiers name another team.
//
// For a TwinDesk profile the accepted shapes are:
//   Entitlements                          a dictionary, with
//     com.apple.developer.team-identifier    a non-blank string;
//     keychain-access-groups                an array of strings;
//     get-task-allow                        read as is: the usability rule accepts only true.
//   TeamIdentifier                        an array of non-blank strings.
//   Platform                              absent, or an array of strings.
//   ProvisionedDevices                    absent, or an array of flat UDID strings. Each entry is
//                                         checked with typeof, never String(): a nested [UDID]
//                                         would otherwise equal its UDID.
//   ExpirationDate                        a parseable date.
//   DeveloperCertificates                 DER certificate <data> entries.
//
// A profile security cannot decode is not attributable: it may belong to another app. decodeProfile
// returns null and calls `note` with SKIPPED_UNREADABLE. That sentence is fixed. It carries no
// path, file name, tool error, or profile bytes, and the caller logs it unchanged.
//
// Once the application-identifier names a TwinDesk bundle, anything else throws a typed error,
// {kind: 'profile', reason}, whose message is the clear reason: 'entitlements', 'team-identifier',
// 'keychain-access-groups', 'platform', 'non-string-device-entry', 'expiration' or 'certificates'.
'use strict';

const fs = require('node:fs/promises');

function profileError(reason, message) {
  return Object.assign(new Error(message), { kind: 'profile', reason });
}

const dictionary = (value) => !!value && typeof value === 'object' && !Array.isArray(value);
const strings = (value) => Array.isArray(value) && value.every((entry) => typeof entry === 'string');
const blank = (value) => value.trim() === '';

// No path, file name, or profile bytes: an unreadable profile is not yet known to be TwinDesk's.
const SKIPPED_UNREADABLE = 'Skipped an unreadable provisioning profile';

async function decodeProfile(file, { plist, run, signal, team, appIds, note }) {
  const check = () => signal?.throwIfAborted();
  let decoded;
  try {
    decoded = await run('/usr/bin/security', ['cms', '-D', '-i', file]);
  } catch {
    check();
    note?.(SKIPPED_UNREADABLE);
    return null;
  }
  await fs.writeFile(plist, decoded);
  const get = async (key, format = 'raw') => (await run('/usr/bin/plutil', ['-extract', key, format, '-o', '-', plist])).trim();

  let entitlements;
  try { entitlements = JSON.parse(await get('Entitlements', 'json')); } catch { check(); }
  if (!dictionary(entitlements)) throw profileError('entitlements', 'The signing profile has no readable entitlements');
  const appId = entitlements['application-identifier'];
  const id = typeof appId === 'string' ? appIds.find((bundle) => appId === `${team}.${bundle}`) : undefined;
  if (!id) return null;

  const teamIdentifier = entitlements['com.apple.developer.team-identifier'];
  if (typeof teamIdentifier !== 'string' || blank(teamIdentifier)) {
    throw profileError('team-identifier', 'The signing profile has no team identifier');
  }
  let teamIdentifiers;
  try { teamIdentifiers = JSON.parse(await get('TeamIdentifier', 'json')); } catch { check(); }
  if (!strings(teamIdentifiers) || !teamIdentifiers.length) {
    throw profileError('team-identifier', 'The signing profile’s TeamIdentifier is not a string array');
  }
  if (teamIdentifiers.some(blank)) {
    throw profileError('team-identifier', 'The signing profile’s TeamIdentifier has a blank entry');
  }
  if (teamIdentifier !== team || !teamIdentifiers.includes(team)) return null;

  const keychainAccessGroups = entitlements['keychain-access-groups'];
  if (!strings(keychainAccessGroups)) {
    throw profileError('keychain-access-groups', 'The signing profile’s keychain-access-groups is not a string array');
  }

  // An absent optional key is the documented default; a present one of the wrong shape throws.
  const optional = async (key, reason, message) => {
    let text;
    try { text = await get(key, 'json'); } catch { check(); return undefined; }
    try { return JSON.parse(text); } catch { throw profileError(reason, message); }
  };
  let platforms = await optional('Platform', 'platform', 'The signing profile’s Platform is not a string array');
  if (platforms === undefined) platforms = [];
  if (!strings(platforms)) throw profileError('platform', 'The signing profile’s Platform is not a string array');

  let devices = await optional('ProvisionedDevices', 'non-string-device-entry', 'The signing profile’s ProvisionedDevices is not an array of UDID strings');
  if (devices === undefined) devices = [];
  if (!Array.isArray(devices) || devices.some((entry) => typeof entry !== 'string')) {
    throw profileError('non-string-device-entry', 'The signing profile’s ProvisionedDevices is not an array of UDID strings');
  }

  let expiration;
  try { expiration = await get('ExpirationDate'); } catch { check(); }
  const expires = Math.floor(Date.parse(expiration) / 1000);
  if (!Number.isFinite(expires)) throw profileError('expiration', 'The signing profile has no expiration date');

  let certificateData;
  try { certificateData = await get('DeveloperCertificates', 'xml1'); } catch { check(); }
  const leaves = [...String(certificateData || '').matchAll(/<data>([^<]+)<\/data>/g)]
    .map((match) => Buffer.from(match[1].replace(/\s+/g, ''), 'base64'));
  if (!leaves.length) throw profileError('certificates', 'The signing profile has no certificates');

  return {
    id, appId, devices: devices.map((entry) => entry.toUpperCase()), platforms, leaves,
    getTaskAllow: entitlements['get-task-allow'], teamIdentifier, teamIdentifiers,
    keychainAccessGroups, expires,
  };
}

module.exports = { decodeProfile, profileError, SKIPPED_UNREADABLE };
