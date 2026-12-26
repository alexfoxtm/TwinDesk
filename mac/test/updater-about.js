// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
'use strict';

const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { test } = require('node:test');
const { runInContext } = require('node:vm');
const { REPO, SCRIPTS, STATE, makeContext } = require('../../shared/test/mac-window-refresh.js');

test('About shows Up to date only after a check without an error', () => {
  const { context } = makeContext();
  for (const file of SCRIPTS) {
    runInContext(readFileSync(join(REPO, file), 'utf8'), context, { filename: file });
  }
  const body = context.document.createElement('div');
  const render = context.UI.tabs.find((tab) => tab.id === 'about').build(body);
  const row = body.querySelector('.row');
  const status = row.querySelector('.value');
  const checked = { checkedAt: 1700000000000, current: STATE.version };
  render({ ...STATE, updates: { ...checked, error: 'This release has no Mac download yet' } });
  assert.match(row.querySelector('.hint').textContent, /Couldn’t check: This release has no Mac download yet/);
  assert.equal(status.hidden, true);
  render({ ...STATE, updates: { ...checked, installError: 'Download failed' } });
  assert.equal(status.hidden, true);
  render({ ...STATE, updates: checked });
  assert.equal(status.hidden, false);
  assert.equal(status.textContent, 'Up to date');
});
