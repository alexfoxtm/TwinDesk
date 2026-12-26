// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Mac fork updater when the chosen release has no Mac file (#220): the release is named but
// not offered, the reason is in the status, and it is logged; Download opens the release page
// instead of doing nothing. Synthetic release answers only: no network, download or install.
'use strict';

const assert = require('assert');
const { Updates } = require('../updates.js');

const TAG = 'v3.3.4-203';
const DMG = (tag) => ({
  name: 'TwinDesk-Fork-3.3.4-arm64.dmg',
  size: 1,
  browser_download_url: `https://github.com/alexfoxtm/TwinDesk/releases/download/${tag}/TwinDesk-Fork-3.3.4-arm64.dmg`,
});

function updater(assets, { current = '3.3.4-202', logs = [], opened = [] } = {}) {
  const settings = { updates: { auto: true, notified: '', skipped: '', install: false } };
  const self = { kind: 'mac', fits: (d) => /\.dmg$/i.test(d.name), markStarted: () => {} };
  return new Updates({
    current, platform: 'mac', arch: 'arm64', repo: 'alexfoxtm/TwinDesk',
    getSettings: () => settings, save: () => {}, notify: () => {}, selfUpdate: self,
    openUrl: (url) => opened.push(url),
    log: (...a) => logs.push(a.join(' ')),
    fetch: async () => ({
      ok: true,
      status: 200,
      json: async () => [{
        tag_name: TAG,
        html_url: `https://github.com/alexfoxtm/TwinDesk/releases/tag/${TAG}`,
        assets,
      }],
    }),
  });
}

(async () => {
  // No Mac asset: no offer and no prompt, the reason in the status and the log. The old path set
  // available and left the button doing nothing.
  const logs = [];
  const opened = [];
  const empty = updater([], { logs, opened });
  await empty.check(true);
  assert.strictEqual(empty.status.latest, '3.3.4-203', 'the release is still named');
  assert.strictEqual(empty.status.available, false, 'an empty release is not an offer');
  assert.strictEqual(empty.status.download, null, 'there is nothing to download');
  assert.strictEqual(empty.status.promptUpdate, false, 'no prompt for a release with no file');
  assert.match(empty.status.error, /no Mac download/, 'the reason is shown');
  assert(logs.some((l) => /no Mac download/.test(l)), 'the skip is logged');
  assert.strictEqual(empty.cfg.notified, '', 'nothing is announced');
  // Download is not a dead end: the release page is opened.
  await empty.open();
  assert.deepStrictEqual(opened, ['https://github.com/alexfoxtm/TwinDesk/releases/tag/v3.3.4-203']);

  // The same release with its dmg is offered, and the install path is reachable.
  const ok = updater([DMG(TAG)], { logs, opened });
  await ok.check(true);
  assert.strictEqual(ok.status.available, true);
  assert.strictEqual(ok.status.error, '');
  assert(ok.status.download, 'the dmg is the download');
  assert.strictEqual(ok._installable(), true);

  // A rejected browser launch reaches the same view as About. Retrying succeeds,
  // and a late rejection from the fallback can't undo that success.
  ok.self.fits = () => false;
  let rejectFirst;
  ok.openUrl = () => new Promise((_, reject) => { rejectFirst = reject; });
  const first = ok.open();
  const refresh = ok.check(true);
  let rejectCurrent;
  ok.openUrl = () => new Promise((_, reject) => { rejectCurrent = reject; });
  const current = ok.openDownload();
  await refresh;
  const changes = [];
  ok.onChange = () => changes.push(ok.view.installError);
  rejectCurrent(new Error('private launch details'));
  await current;
  const failure = ok.view.installError;
  assert.match(failure, /open the browser/i);
  assert.strictEqual(ok.view.stage, '');
  assert(logs.some((line) => line.includes(failure)));
  assert(![...logs, ...changes].some((line) => line.includes('private launch details')));

  ok.openUrl = async (url) => { opened.push(url); };
  await ok.open();
  assert.strictEqual(opened.at(-1), DMG(TAG).browser_download_url);
  rejectFirst(new Error('late failure'));
  await first;
  assert.strictEqual(ok.view.installError, '');
  assert.deepStrictEqual(changes, [failure, ''], 'only the failure and retry publish state');

  assert.strictEqual(ok.view.installErrorSeq, 1, 'a stale rejection does not count as a failure');
  ok.openUrl = async () => { throw new Error(); };
  await ok.openDownload();
  assert.strictEqual(ok.view.installError, failure);
  assert.strictEqual(ok.view.installErrorSeq, 2);

  ok._fail('Previous installer error');
  const next = 'v3.3.4-204';
  ok.fetch = async () => ({ ok: true, json: async () => [{ tag_name: next, assets: [DMG(next)] }] });
  await ok.check(true);
  assert.equal(ok.view.latest, '3.3.4-204');
  assert.equal(ok.view.installError, '', 'a different release starts without the old error');

  console.log('updates-missing-asset: missing Mac files and browser failures are reported, retry works');
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
