// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The update page (shared/ui-updater-modal.js) with synthetic release objects: the version it
// names is the release's own, the version it says you have is the installed one, and neither is
// made up when the metadata lacks it. Release notes are formatted by the page's own parser:
// a long body stays whole, an empty or missing one says so, and HTML is shown as text.
// No DOM library, no Electron, no network: a fake document runs the real page script.
'use strict';

const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { runInNewContext } = require('node:vm');
const { join } = require('node:path');

function el(tag) {
  return {
    tag, className: '', hidden: false, disabled: false, title: '', textContent: '', innerHTML: '',
    attrs: {}, children: [],
    setAttribute(k, v) { this.attrs[k] = v; },
    append(...items) { this.children.push(...items); },
    insertBefore(node, before) {
      const i = this.children.indexOf(before);
      this.children.splice(i < 0 ? this.children.length : i, 0, node);
    },
    focus() {},
    get firstElementChild() { return this.children[0] || null; },
  };
}

const content = el('main');
const body = el('body');
const document = {
  readyState: 'complete',
  body,
  createElement: (tag) => el(tag),
  getElementById: (id) => (id === 'content' ? content : null),
  addEventListener() {},
};
const window = { addEventListener() {} };

runInNewContext(readFileSync(join(__dirname, '..', 'ui-updater-modal.js'), 'utf8'), { window, document });
const modal = window.UpdaterModal;
assert.ok(modal, 'the page script publishes its modal');
const refs = () => document.body.children[0]._refs;

// A release that names its version and has notes: both versions are the real ones, apart.
modal.show({
  latest: '3.3.4-172', current: '3.3.4-168',
  releaseNotes: '## What changed\n- Cursor portals by @alex in #204',
});
let r = refs();
assert.equal(r.pillNew.textContent, 'v3.3.4-172', 'the release keeps its own version and build');
assert.equal(r.pillCur.textContent, 'Current: v3.3.4-168', 'the installed version and build are their own fact');
assert.equal(r.pillCur.hidden, false);
assert.equal(r.title.textContent, 'TwinDesk 3.3.4-172 is available');
assert.match(r.notesBox.innerHTML, /<h4 class="updater-heading">What changed<\/h4>/);
assert.match(r.notesBox.innerHTML, /<span class="updater-issue">#204<\/span>/);

// No version named: no version is invented (no v, no 0), and no installed one is shown.
modal.show({ releaseNotes: '' });
r = refs();
assert.equal(r.pillNew.textContent, 'New Version', 'a nameless release says so instead of a made-up version');
assert.equal(r.pillCur.textContent, '', 'nothing is claimed about the installed version');
assert.equal(r.pillCur.hidden, true);
for (const shown of [r.title.textContent, r.pillNew.textContent]) assert.doesNotMatch(shown, /v?undefined|v?null|v?0\b|NaN/);

// Release notes: a long body stays whole, an empty or missing one says so, HTML is text.
const long = '## Changes\n' + Array.from({ length: 80 }, (_, i) => `- item ${i} by @u in #${i}`).join('\n');
modal.show({ latest: '3.3.5-1', current: '3.3.4-168', releaseNotes: long });
const longHtml = refs().notesBox.innerHTML;
assert.equal((longHtml.match(/<li>/g) || []).length, 80, 'every line of a long body is rendered');

for (const releaseNotes of ['', '   \n ', undefined, null]) {
  modal.show({ latest: '3.3.5-1', releaseNotes });
  assert.match(refs().notesBox.innerHTML, /No release notes provided for this version\./, String(releaseNotes));
}

const dirty = '<img src=x onerror=alert(1)><script>alert(2)</script> **bold**';
modal.show({ latest: '3.3.5-1', releaseNotes: dirty });
const safe = refs().notesBox.innerHTML;
assert.ok(!safe.includes('<img'), 'no element comes from the notes');
assert.ok(!safe.includes('<script'), 'no script comes from the notes');
assert.ok(safe.includes('&lt;img') && safe.includes('&lt;script&gt;'), 'the HTML is shown as text');
assert.ok(safe.includes('<strong>bold</strong>'), 'markdown is still formatted');

console.log('ui-updater-modal: synthetic releases render their own versions and notes');
