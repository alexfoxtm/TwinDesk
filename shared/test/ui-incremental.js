// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Run: node shared/test/ui-incremental.js
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { REPO, SCRIPTS, STATE, makeContext, pageFor } = require('./mac-window-refresh.js');

const cancelled = [];
const { context, counters } = makeContext({ lsCancel: (id) => cancelled.push(id) });
for (const file of SCRIPTS) vm.runInContext(fs.readFileSync(path.join(REPO, file), 'utf8'), context, { filename: file });
const { UI, document } = context;
UI.state = structuredClone(STATE);
vm.runInContext(`
  let sorts = 0;
  const sort = Array.prototype.sort;
  Array.prototype.sort = function (...args) { sorts++; return sort.apply(this, args); };
`, context);
const sortCount = () => vm.runInContext('sorts', context);

// A progress push must leave both a live action and another transfer's editor attached.
{
  const lan = UI.localsend();
  document.body.append(...lan.els);
  const list = lan.els[1].querySelector('.history');
  const transfers = [
    { id: 'a', dir: 'in', state: 'running', files: 1, total: 100, done: 0 },
    { id: 'b', dir: 'out', state: 'failed', error: 'pin', pin: true, files: 1, total: 100, done: 0, at: Date.now() },
  ];
  const update = () => lan.update({ localsend: { ...STATE.localsend, transfers: structuredClone(transfers) } });
  update();
  const cancel = list.querySelector('button');
  const editor = list.querySelector('input');
  editor.focus();
  counters.on = true;
  for (let i = 1; i <= 20; i++) { transfers[0].done = i; update(); }
  counters.on = false;
  assert.equal(counters.created, 0);
  assert.ok(cancel.isConnected && editor.isConnected && document.activeElement === editor);
  assert.equal(editor.getAttribute('aria-label'), 'PIN');
  assert.match(list.querySelector('.hist-preview').textContent, /20 %/);
  cancel.onclick();
  assert.deepEqual(cancelled, ['a']);
  Object.assign(transfers[0], { state: 'done', saved: ['file'] });
  transfers.pop();
  update();
  assert.ok(!editor.isConnected && !cancel.isConnected);
  assert.equal(list.querySelector('button').textContent, 'Show');
}

// Notification bodies change frequently, but the ordered, named app controls need not.
{
  const card = UI.notifShowCard();
  document.body.append(card.el);
  const history = [{ app: 'b', appName: 'Beta' }, { app: 'a', appName: 'Alpha' }];
  const update = () => card.update({ notifs: { receive: true, history: structuredClone(history) } });
  update();
  const groups = () => card.el.querySelectorAll('.seg').slice(-2);
  const first = groups()[0];
  const before = sortCount();
  for (let i = 0; i < 20; i++) { history[0].body = String(i); update(); }
  assert.equal(sortCount(), before);
  history.reverse();
  update();
  assert.ok(first === groups()[0], 'a change in history order alone keeps the sorted controls');
  history[0].appName = 'Zulu';
  update();
  assert.deepEqual(groups().map((g) => g.getAttribute('aria-label')), ['Beta', 'Zulu']);
}

// Changing selection does not change day membership. A new page does.
{
  const def = UI.tabs.find((d) => d.id === 'media');
  const { page, body } = pageFor(document, context.I18n, def);
  document.body.append(page);
  const phone = { deviceId: 'fixture', session: 1 };
  UI.state.hub = { ...phone, connected: true, media: true, perm: { media: { perm: 'ok' } } };
  const handlers = new Map();
  UI.hubOn = (type, fn) => handlers.set(type, fn);
  def.build(body, page)(UI.state);
  const load = (id, day, before, next) => handlers.get('media.list')({
    kind: 'all', before, next, more: !!next, phone, items: [{ id, name: id, at: new Date(2026, 0, day, 12).getTime() }],
  });
  load('one', 2, '', 'more');
  body.querySelectorAll('button').find((b) => b.textContent === 'Select').onclick();
  const tile = body.querySelector('.hub-tile');
  const before = sortCount();
  for (let i = 0; i < 20; i++) tile.onclick();
  assert.equal(sortCount(), before);
  load('two', 1, 'more', '');
  assert.equal(body.querySelector('.hub-media-day-select').children.length, 2);
}
console.log('Shared UI incremental updates passed');
