// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Run: node --test shared/test/shared-ui5-perf.test.js
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const { test } = require('node:test');
const vm = require('node:vm');
const { REPO, STATE, makeContext, pageFor } = require('./mac-window-refresh.js');

function mount(id) {
  const { context, counters } = makeContext();
  for (const file of ['shared/lang/en.js', 'shared/i18n.js', 'mac/i18n.js', 'shared/protocol.js', 'mac/control.js',
    'shared/ui-kinds.js', 'shared/ui-device-parts.js', 'shared/ui-hub.js', 'shared/ui-web.js']) {
    vm.runInContext(fs.readFileSync(REPO + '/' + file, 'utf8'), context, { filename: file });
  }
  const { UI, document, I18n } = context;
  UI.webDev = 'tablet';
  const tab = UI.tabs.find((x) => x.id === id);
  const { body, page } = pageFor(document, I18n, tab);
  document.body.append(page);
  page.hidden = false;
  const render = tab.build(body, page);
  const push = (device) => {
    UI.state = { ...STATE, web: { devices: [{ id: UI.webDev, name: 'Tablet', online: true, ...device }] } };
    render(UI.state);
  };
  return { context, counters, body, push };
}

test('Web Overview keeps facts and shortcut icons on latency updates while editing the name', () => {
  const { context, counters, body, push } = mount('wd-overview');
  push({ ip: '192.0.2.1', rtt: 7 });
  const name = body.querySelector('.web-name');
  name.focus();
  name.value = 'Draft';
  counters.on = true;
  push({ ip: '192.0.2.1', rtt: 9 });
  assert.equal(counters.created, 0);
  assert.match(body.querySelector('.hero-status').textContent, /9 ms/);
  const hasDrop = () => body.querySelectorAll('.dv-tile').some((n) => n.dataset.tile === 'p.wd-drop');
  assert.ok(hasDrop());
  context.UI.tabs.find((x) => x.id === 'wd-drop').navHidden = true;
  push({ ip: '192.0.2.2', online: false });
  assert.ok(!hasDrop());
  assert.deepEqual(body.querySelectorAll('.dv-facts dd').map((n) => n.textContent), ['192.0.2.2', 'Offline', 'Off']);
  assert.equal(context.document.activeElement, name);
  assert.equal(name.value, 'Draft');
});

test('Web Drop shares day formatting only within a repaint and keeps malformed dates', () => {
  const { context, body, push } = mount('wd-drop');
  vm.runInContext(`
    Intl.DateTimeFormat = class extends Intl.DateTimeFormat {
      constructor(...args) { super(...args); globalThis.formats++; }
    };
  `, context);
  const dates = [1, 2, 3].map((day) => new Date(2020, 3, day, 12));
  for (const [i, locale] of ['en', 'de', 'he', 'he'].entries()) {
    context.I18n.locale = locale;
    context.formats = 0;
    const chat = dates.map((d, i) => ({ id: String(i), at: +d }));
    push({ chat: [...chat, { id: 'bad-' + i, at: NaN }] });
    const labels = dates.map((d) => d.toLocaleDateString(locale, { day: 'numeric', month: 'short', year: 'numeric' }));
    assert.deepEqual(body.querySelectorAll('.hub-day').map((n) => n.textContent), [...labels, 'Invalid Date']);
    assert.equal(context.formats, 1);
  }
});
