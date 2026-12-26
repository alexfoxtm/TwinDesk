// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Run with node --test mac/test/mac-ui-pages-perf.test.js
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const vm = require('node:vm');
const { REPO, STATE, makeContext, pageFor } = require('../../shared/test/mac-window-refresh.js');

function build(id, api) {
  const { context, counters } = makeContext(api);
  for (const file of ['shared/lang/en', 'shared/i18n', 'mac/i18n', 'shared/protocol', 'mac/control',
    'shared/ui-kinds', 'shared/ui-look', 'shared/ui-share-lists', 'shared/ui-feed', 'shared/ui-history',
    'mac/ui-clipboard', 'mac/ui-notifs']) {
    vm.runInContext(fs.readFileSync(path.join(REPO, file + '.js'), 'utf8'), context, { filename: file });
  }
  const { UI, I18n, document } = context;
  const def = UI.tabs.find((tab) => tab.id === id);
  const { page, body } = pageFor(document, I18n, def);
  const render = def.build(body, page);
  const state = structuredClone(STATE);
  return { UI, I18n, document, body, counters, state, push() { UI.state = structuredClone(state); render(UI.state); } };
}

test('Recent sorts translated recipients once per row and moves just the two tab stops', () => {
  const { UI, I18n, document, body, counters, state, push } = build('clipboard');
  const history = state.clipboard.history = Array.from({ length: 100 }, (_, i) => ({
    historyId: i + 1, at: 1700000000000 - i, text: String(i), dir: 'out', to: ['Åsa', 'Mac ' + (i * 17 % 41)],
  }));
  push();
  const label = UI.clipRecipientLabel;
  let calls = 0;
  UI.clipRecipientLabel = (...args) => { calls++; return label(...args); };
  body.querySelector('.clip-sort').onclick();
  assert.ok(calls <= history.length);
  const rows = body.querySelectorAll('.clip-row');
  const expected = history.slice().sort((a, b) => label(a).localeCompare(label(b), I18n.locale));
  assert.deepEqual(rows.map((r) => r.dataset.clipRow), expected.map((h) => String(h.historyId)));
  const table = body.querySelector('.clip-table');
  table.onkeydown({ key: 'Home' });
  counters.on = true;
  table.onkeydown({ key: 'ArrowDown' });
  counters.on = false;
  assert.equal(counters.redundant.length, 0);
  assert.equal(document.activeElement, rows[1]);
  assert.equal(rows[1].getAttribute('aria-selected'), 'true');
  assert.equal(rows[0].getAttribute('tabindex'), '-1');

  // Removing the selection must promote the surviving first row even when it was reused.
  state.clipboard.history = history.filter((h) => h !== expected[1]);
  push();
  const remaining = body.querySelectorAll('.clip-row');
  assert.equal(remaining[0], rows[0]);
  assert.deepEqual(remaining.filter((r) => r.getAttribute('tabindex') === '0'), [rows[0]]);
  assert.deepEqual(remaining.filter((r) => r.getAttribute('aria-selected') === 'true'), [rows[0]]);
});

test('muting keeps the focused app switch, and a changed list remaps names and actions', () => {
  let sent;
  const { state, body, document, counters, push } = build('notifications', { muteNotifApp: (v) => { sent = v; } });
  state.notifs.apps = [{ app: 'a', appName: 'Mail' }, { app: 'b', appName: 'Calendar' }];
  const appSwitch = (name) => body.querySelectorAll('.switch').find((el) => el.getAttribute('aria-label') === 'Send ' + name);
  push();
  const mail = appSwitch('Mail');
  mail.focus();
  state.notifs.muted = ['a'];
  counters.on = true;
  push();
  counters.on = false;
  assert.equal(counters.created, 0);
  assert.equal(appSwitch('Mail'), mail);
  assert.equal(document.activeElement, mail);
  assert.equal(mail.checked, false);
  assert.equal(appSwitch('Calendar').checked, true);
  state.notifs.apps.reverse();
  state.notifs.apps[1].appName = 'Mail {me}';
  push();
  const renamed = appSwitch('Mail {me}');
  assert.equal(renamed.checked, false);
  renamed.checked = true;
  renamed.onchange();
  assert.equal(sent.app, 'a');
  assert.equal(sent.muted, false);
});
