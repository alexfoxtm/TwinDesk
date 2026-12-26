// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Run: node shared/test/shared-ui3-perf.test.js
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { test } = require('node:test');
const { REPO, STATE, makeContext, pageFor } = require('./mac-window-refresh.js');

function mount(id) {
  let receive;
  const { context } = makeContext({ onHub: (fn) => { receive = fn; } });
  for (const file of ['shared/lang/en.js', 'shared/i18n.js', 'mac/i18n.js', 'shared/protocol.js', 'mac/control.js',
    'shared/ui-kinds.js', 'shared/ui-share-lists.js', 'shared/ui-hub.js', id === 'messages' ? 'shared/ui-messages.js' : 'shared/ui-rezume.js']) {
    vm.runInContext(fs.readFileSync(REPO + '/' + file, 'utf8'), context, { filename: file });
  }
  const { UI, document, I18n } = context;
  UI.state = { ...STATE, hub: { connected: true, messages: true, perm: { messages: { perm: 'ok' } } } };
  const tab = UI.tabs.find((x) => x.id === id);
  const { page, body } = pageFor(document, I18n, tab);
  document.body.append(page);
  page.hidden = false;
  const render = tab.build(body, page);
  render(UI.state);
  // Pin local noon so all four clock styles are exercised even near New Year.
  vm.runInContext(`
    const RealDate = Date;
    globalThis.Date = class extends RealDate {
      constructor(...a) { super(...(a.length ? a : [2026, 5, 15, 12])); }
    };
    globalThis.setups = 0;
    Intl.DateTimeFormat = new Proxy(Intl.DateTimeFormat, {
      construct(fn, args) { setups++; return Reflect.construct(fn, args); },
    });
  `, context);
  return { context, body, receive, render };
}

test('Messages shares each clock style within a paint and reads the next locale', () => {
  const { context, body, receive, render } = mount('messages');
  const dates = [15, 13, 3, -365].map((day) => new Date(2026, 5, day, 9, 5));
  const items = [...dates, ...dates, new Date(NaN)].map((d, i) => ({ id: String(i), at: +d, name: 'Chat ' + i }));
  for (const locale of ['en', 'de', 'he']) {
    context.I18n.locale = locale;
    context.setups = 0;
    receive({ t: 'sms.threads', items });
    const labels = [dates[0].toLocaleTimeString(locale, { hour: 'numeric', minute: '2-digit' }),
      dates[1].toLocaleDateString(locale, { weekday: 'short' }),
      dates[2].toLocaleDateString(locale, { day: 'numeric', month: 'short' }),
      dates[3].toLocaleDateString(locale, { day: 'numeric', month: 'short', year: 'numeric' })];
    assert.deepEqual(body.querySelectorAll('.hub-thread-time').map((n) => n.textContent), [...labels, ...labels, 'Invalid Date']);
    assert.equal(context.setups, 4);
  }
  receive({ t: 'sms.threads', items: [] });
  assert.equal(body.querySelectorAll('.hub-thread-time').length, 0);
  const chats = items.slice(0, 8).map((x) => ({ ...x, key: x.id, app: 'com.whatsapp', items: [] }));
  context.setups = 0;
  render({ ...context.UI.state, ui: { chats: true }, chats });
  assert.equal(body.querySelectorAll('.hub-thread-time').length, chats.length);
  assert.equal(context.setups, 4);
});

test('ReZume keeps the system date and a malformed row without formatting an unchanged list again', () => {
  const { context, body, render } = mount('rezume');
  const at = new Date(2026, 5, 15, 12).getTime();
  const windowApps = [{ app: 'one', sent: 1, last: at }, { app: 'two', found: NaN }, { app: 'three', found: at }];
  const state = { ...context.UI.state, rezume: { on: true, windows: true, windowApps } };
  context.I18n.locale = 'he';
  render(state);
  render(structuredClone(state));
  const date = new Date(at).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  const hints = body.querySelectorAll('.rezume-list .row').map((row) => row.hint.textContent);
  assert.equal(hints.length, 3);
  assert.ok(hints[0].includes(date) && hints[1].includes('Invalid Date') && hints[2].includes(date));
  assert.equal(context.setups, 1);
});
