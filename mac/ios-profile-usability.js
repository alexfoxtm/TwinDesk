// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The one rule for a provisioning profile the installer may use. The installer
// (mac/ios-developer-sign.js profiles()) selects with it, and the renewer
// (mac/ios-provision-profiles.js) floors a renewal with the same predicate, so the two cannot
// disagree about which existing profile a replacement has to outlive.
'use strict';

const crypto = require('node:crypto');

function certificateSha1(der) {
  return crypto.createHash('sha1').update(der).digest('hex').toUpperCase();
}

// facts: the values decoded from one .mobileprovision:
//   id (the TwinDesk bundle ID appId matched, or null), appId, getTaskAllow, teamIdentifier,
//   teamIdentifiers, platforms, devices, leaves (DER certificates), keychainAccessGroups, expires.
// opts: { team, identity, udid, appIds, now }.
// Returns { usable, expired }. expired is true only when every other check passed and the
// expiration is the sole failure, so the installer can still say "expired" rather than "prepare".
function profileUsability(facts, { team, identity, udid, appIds, now = Date.now() }) {
  const no = { usable: false, expired: false };
  if (!facts.id || !appIds.includes(facts.id)) return no;
  if (facts.getTaskAllow !== true) return no;
  if (facts.teamIdentifier !== team) return no;
  if (!Array.isArray(facts.teamIdentifiers) || !facts.teamIdentifiers.includes(team)) return no;
  if (!Array.isArray(facts.platforms) || !facts.platforms.includes('iOS')) return no;
  if (!Array.isArray(facts.devices) || !facts.devices.some((d) => typeof d === 'string' && d.toUpperCase() === udid)) return no;
  const leaf = (facts.leaves || []).find((der) => certificateSha1(der) === identity);
  if (!leaf) return no;
  const cert = new crypto.X509Certificate(leaf);
  if (!cert.subject.split('\n').includes(`OU=${team}`)) return no;
  if (!(Date.parse(cert.validFrom) <= now && now < Date.parse(cert.validTo))) return no;
  if (!facts.keychainAccessGroups?.some((group) => group === facts.appId || group === `${team}.*`)) return no;
  if (!(facts.expires * 1000 > now)) return { usable: false, expired: true };
  return { usable: true, expired: false };
}

module.exports = { profileUsability, certificateSha1 };
