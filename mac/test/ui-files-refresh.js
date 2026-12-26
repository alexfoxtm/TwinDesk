// TwinDesk — GPL-3.0, see LICENSE.
// Run: node mac/test/ui-files-refresh.js
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { REPO, STATE, makeContext, pageFor } = require('../../shared/test/mac-window-refresh');

const shown = [];
const { context, counters } = makeContext({ revealDrop: (i) => shown.push(i) });
for (const file of ['shared/lang/en.js', 'shared/i18n.js', 'mac/i18n.js', 'shared/protocol.js',
  'mac/control.js', 'shared/ui-look.js', 'mac/ui-files.js']) {
  vm.runInContext(fs.readFileSync(path.join(REPO, file), 'utf8'), context, { filename: file });
}
const { UI, I18n, document } = context;
const def = UI.tabs.find((d) => d.id === 'files');
const { body } = pageFor(document, I18n, def);
const render = def.build(body);
const state = structuredClone(STATE);
const push = () => {
  UI.state = structuredClone(state);
  render(UI.state);
};
const now = 1800000000000;
context.now = now;
vm.runInContext('Date.now = () => now', context);
const f = state.files;
f.receiving = [{ name: '{name}.txt', got: 10, size: 100 }];
f.outBatches = ['a', 'b'].map((id) => ({ id, name: 'copy', items: 1, left: 1, sent: 0, bytes: 1000, canPause: true }));
f.recent = [{ name: 'item', path: '/Users/test/item', ok: true, at: now }];
push();

// A new percentage beside unchanged Pause buttons and a clock tick need no new elements.
const note = body.querySelector('.note');
const pause = () => body.querySelectorAll('.btn').filter((b) => b.dataset.pauseBatch);
const show = () => body.querySelector('.hist-item').querySelector('.btn');
const button = show();
button.focus();
const t = I18n.t;
let ordinals = 0;
I18n.t = (key, vars) => {
  if (key === ' ({index} of {count})') ordinals++;
  return t(key, vars);
};
counters.on = true;
context.now += 15000;
f.receiving[0].got = 20;
f.outBatches[0].sent++;
push();
assert.equal(counters.created, 0);
assert.equal(ordinals, 0);
assert.match(note.textContent, /\{name\}\.txt +20%/);
assert.match(body.querySelector('.hist-text').textContent, /15 s ago/);
assert.ok(show() === button && document.activeElement === button);
assert.equal(pause()[1].getAttribute('aria-label'), 'Pause: Sending copy (2 of 2)');

// Equal lengths and timestamps must not hide a changed control, destination or action.
f.outBatches[0].canPause = false;
f.recent[0].path = '/Users/test/other/item';
push();
assert.deepEqual(pause().map((b) => b.dataset.pauseBatch), ['b']);
assert.equal(pause()[0].getAttribute('aria-label'), 'Pause: Sending copy');
assert.match(body.querySelector('.hist-text').textContent, /~\/other\/item/);
assert.ok(document.activeElement === show());
f.recent.unshift({ ...f.recent[0], name: 'other' });
push();
document.activeElement.onclick();
assert.deepEqual(shown, [1]);
f.outBatches = [];
f.receiving = [];
f.recent = [];
push();
assert.equal(body.querySelector('.note'), null);
assert.equal(body.querySelector('.hist-item'), null);
assert.equal(pause().length, 0);
console.log('ui-files-refresh: progress, Pause labels and Recent focus OK');
