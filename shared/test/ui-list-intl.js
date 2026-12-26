// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Run: node shared/test/ui-list-intl.js
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { test } = require('node:test');
const { REPO, STATE, makeContext, pageFor } = require('./mac-window-refresh.js');

function mount(id, items) {
  let receive;
  const { context } = makeContext({
    onHub: (fn) => { receive = fn; },
    drop: () => ({ items, members: [], blocked: [] }),
  });
  for (const file of ['shared/lang/en.js', 'shared/i18n.js', 'mac/i18n.js', 'shared/protocol.js', 'mac/control.js',
    'shared/ui-kinds.js', 'shared/ui-share-lists.js', 'shared/ui-hub.js',
    'shared/ui-calls.js', 'shared/ui-pfiles.js', 'shared/ui-drop.js']) {
    vm.runInContext(fs.readFileSync(REPO + '/' + file, 'utf8'), context, { filename: file });
  }
  const { UI, document, I18n } = context;
  UI.state = { ...STATE, hub: { connected: true, files: true, calls: true, perm: { files: { perm: 'ok' }, calls: { perm: 'ok' } } } };
  const tab = UI.tabs.find((x) => x.id === id);
  const { page, body } = pageFor(document, I18n, tab);
  document.body.append(page);
  page.hidden = false;
  const render = tab.build(body, page);
  // Count both one-shot locale operations and explicit formatter construction in this VM only.
  vm.runInContext(`
    globalThis.setups = 0;
    for (const [obj, key] of [[String.prototype, 'localeCompare'], [Date.prototype, 'toLocaleTimeString'],
                             [Intl, 'Collator'], [Intl, 'DateTimeFormat']]) {
      obj[key] = new Proxy(obj[key], {
        apply(fn, self, args) { setups++; return Reflect.apply(fn, self, args); },
        construct(fn, args) { setups++; return Reflect.construct(fn, args); },
      });
    }
  `, context);
  return { context, body, render, receive };
}

test('Calls and Phone Files each sort with one collator and keep their own ordering', () => {
  const names = ['File 10', 'Élan', 'file 2', 'elan', 'Zoë', 'Áda', 'aDa', 'File 1', 'Zed', '李', 'Bravo', 'abc'];
  for (const id of ['calls', 'pfiles']) {
    const files = id === 'pfiles';
    const { context, body, render, receive } = mount(id);
    render(context.UI.state);
    const items = names.map((name, i) => ({ name, dir: i === 8, starred: i === 4, numbers: [{ n: String(i) }] }));
    const key = files ? 'dir' : 'starred';
    const expected = items.slice().sort((a, b) => b[key] - a[key] ||
      a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: files }));
    const message = { t: files ? 'fs.list' : 'contacts', items };
    receive(message);
    const control = files ? body.querySelector('.hub-fs-check') : body.querySelector('.hub-grow');
    control.focus();
    const label = control.getAttribute('aria-label');
    assert.ok(label);
    context.setups = 0;
    receive(structuredClone(message));
    const rows = body.querySelectorAll(files ? '.hub-fs-row' : '.hub-scroll .row');
    assert.deepEqual(rows.map((r) => r.label.textContent), expected.map((x) => x.name));
    assert.equal(context.setups, 1, id);
    assert.equal(context.document.activeElement.getAttribute('aria-label'), label);
    assert.ok(body.contains(context.document.activeElement));
  }
});

test('Drop shares one time formatter and still renders a malformed timestamp', async () => {
  const items = Array.from({ length: 20 }, (_, i) => ({ id: String(i), text: 'Test', at: i === 4 ? NaN : 1700000000000 + i * 60000 }));
  const { context, body, render } = mount('drop', items);
  const box = body.querySelector('.hub-compose');
  box.focus();
  render({ drop: { on: true, rev: 1 } });
  await new Promise(setImmediate);
  const times = body.querySelectorAll('.drop-time');
  assert.deepEqual(times.map((n) => n.textContent), items.map(({ at }) =>
    new Date(at).toLocaleTimeString(context.I18n.locale, { hour: 'numeric', minute: '2-digit' })));
  assert.equal(context.setups, 1);
  assert.equal(context.document.activeElement, box);
  assert.equal(box.getAttribute('aria-label'), 'Message');
});
