// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Mac update check must read the fork build as global and monotonic: a release whose build is
// not above the installed build is not an update, even when its marketing version is higher
// (3.3.5-1 over an installed 3.3.4-172), and marketing only orders equal builds.
//
// KNOWN DEFECT, owned by shared/updates.js (T7): compare() orders the marketing version before the
// fork build, so 3.3.5-1 is offered over 3.3.4-172 and over 3.3.4-168. The exact fix, at the top of
// compare() once both sides parse:
//
//   if (x.build !== null && y.build !== null && x.build !== y.build) return x.build > y.build ? 1 : -1;
//
// This fixture pins today's behavior with mocked GitHub answers (no network): it exits 0 while the
// defect reproduces, and goes red when the fix lands so the cases move to shared/test/updates.js.
'use strict';

const assert = require('node:assert/strict');
const { Updates, installedVersion } = require('../../shared/updates.js');

const settings = () => ({ updates: { auto: true, notified: '', skipped: '' } });
const answer = (tag) => async () => ({ ok: true, status: 200, json: async () => ({ tag_name: `v${tag}`, assets: [] }) });

async function offered(tag, installed) {
  const u = new Updates({
    current: installed, platform: 'mac', repo: 'alexfoxtm/TwinDesk',
    getSettings: settings, save: () => {}, notify: () => {}, fetch: answer(tag),
  });
  await u.check(true);
  assert.equal(u.status.latest, tag, `the release tag stays shown as published (${tag})`);
  return u.status.available;
}

(async () => {
  const b172 = installedVersion('3.3.4', '172');
  const b168 = installedVersion('3.3.4', '168');
  assert.equal(b172, '3.3.4-172');
  assert.equal(b168, '3.3.4-168');
  const cases = [
    // tag, installed, what the rule gives, does today's shared compare still disagree?
    ['3.3.5-1', b172, false, true, 'a lower global build is not an update despite higher marketing'],
    ['3.3.4-173', b172, true, false, 'the next build is an update'],
    ['3.3.5-1', b168, false, true, 'build 1 is not above 168'],
    ['3.3.5', b172, true, false, 'an upstream release without a fork build still compares by semver'],
    ['3.3.4', b172, false, false, 'the same marketing version without a build is not above the fork build'],
  ];
  for (const [tag, installed, rule, defect, why] of cases) {
    const got = await offered(tag, installed);
    const today = defect ? !rule : rule;
    assert.equal(got, today, defect && got !== today
      ? `The build-precedence fix landed in shared/updates.js (${why}); move this case to shared/test/updates.js and delete this fixture`
      : `${tag} over ${installed}: ${why}`);
    console.log(`${defect ? 'DEFECT' : 'ok    '} ${tag} over ${installed}: offered=${got} rule=${rule} — ${why}`);
  }
})();
