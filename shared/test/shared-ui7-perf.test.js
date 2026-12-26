// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Run: node --test shared/test/shared-ui7-perf.test.js
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const { test } = require('node:test');
const vm = require('node:vm');
const { REPO, STATE, makeContext, pageFor } = require('./mac-window-refresh.js');

function mount() {
  let receive;
  const { context, counters } = makeContext({ onHub: (fn) => { receive = fn; } });
  for (const file of ['shared/lang/en.js', 'shared/i18n.js', 'mac/i18n.js', 'shared/protocol.js', 'mac/control.js',
    'shared/ui-kinds.js', 'shared/ui-share-lists.js', 'shared/ui-hub.js', 'shared/ui-pfiles.js']) {
    vm.runInContext(fs.readFileSync(REPO + '/' + file, 'utf8'), context, { filename: file });
  }
  const { UI, document, I18n } = context;
  UI.state = { ...STATE, hub: { session: 1, connected: true, files: true, perm: { files: { perm: 'ok' } } } };
  const tab = UI.tabs.find((x) => x.id === 'pfiles');
  const { page, body } = pageFor(document, I18n, tab);
  document.body.append(page);
  page.hidden = false;
  const render = tab.build(body, page);
  const list = () => {
    render(UI.state);
    receive({ t: 'fs.list', items: ['A', 'B', 'C', 'D'].map((name) => ({ name, dir: false })) });
    return body.querySelectorAll('.hub-fs-row');
  };
  return { UI, document, counters, list };
}

const key = (row, k) => row.dispatchEvent({ type: 'keydown', key: k, preventDefault() {} });

test('Phone Files moves one tab stop and selects without rewriting unrelated rows', () => {
  const { document, counters, list } = mount();
  const rows = list();
  const checks = rows.map((r) => r.querySelector('.hub-fs-check'));
  const writes = [];
  // The synthetic DOM reflects tabIndex in attrs, outside its redundant-write counter.
  for (const node of [...rows, ...checks]) {
    node.attrs = new Proxy(node.attrs, {
      set(attrs, k, value) {
        if (k === 'tabindex' || k === 'aria-selected') writes.push([rows.indexOf(node), k, value]);
        return Reflect.set(attrs, k, value);
      },
    });
  }
  rows[0].focus();
  counters.on = true;
  key(rows[0], 'ArrowDown');
  rows[1].onclick({ target: rows[1].label });
  assert.deepEqual(writes, [[0, 'tabindex', '-1'], [1, 'tabindex', '0'], [1, 'aria-selected', 'true']]);
  assert.equal(counters.created, 0);
  assert.equal(counters.redundant.some((x) => x.what === 'checked'), false);
  assert.equal(document.activeElement, rows[1]);
  assert.deepEqual(checks.map((c) => c.checked), [false, true, false, false]);
  assert.equal(rows[1].classList.contains('chosen'), true);
  checks[3].focus();
  checks[3].dispatchEvent({ type: 'focus' });
  assert.deepEqual(rows.map((r) => r.tabIndex), [-1, -1, -1, 0]);
  assert.deepEqual(checks.map((c) => c.tabIndex), [-1, -1, -1, -1]);
});

test('Phone Files ignores retired controls when the next session lists the same names', () => {
  const { UI, document, list } = mount();
  const old = list();
  UI.state.hub.session++;
  const current = list();
  current[0].focus();
  key(current[0], 'End');
  old[1].querySelector('.hub-fs-check').dispatchEvent({ type: 'focus' });
  key(old[1], 'Home');
  old[1].onclick({ target: old[1].label });
  assert.equal(document.activeElement, current[3]);
  assert.deepEqual(current.map((r) => r.tabIndex), [-1, -1, -1, 0]);
  assert.ok(current.every((r) => r.getAttribute('aria-selected') === 'false'));
});
