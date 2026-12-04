// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
'use strict';

const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { runInNewContext } = require('node:vm');
const { join } = require('node:path');

function el(tag, props, children) {
  return {
    tag, value: '', textContent: '', ...props, children: children || [],
    setAttribute() {},
    append(...items) { this.children.push(...items); },
  };
}

(async () => {
  const clipboard = [];
  const UI = {
    el,
    select(choices) { return { el: el('select', { value: choices[0].value }) }; },
    row(label) { return el('div', { label }); },
    card(title, rows) { return el('article', { title }, rows); },
    button(text, click) { return el('button', { text, click }); },
    api: { copyLiteral: (draft) => clipboard.push(draft) },
  };
  runInNewContext(readFileSync(join(__dirname, '../ui-feedback.js'), 'utf8'), {
    UI, I18n: { t: (text, fields = {}) => text.replace('{version}', fields.version || '') },
  });
  const feedback = UI.feedback();
  const [group] = feedback.card.children;
  const [, , message, label, preview, actions] = group.children;
  const [include] = label.children;
  const [copy] = actions.children;

  assert.equal(copy.disabled, true);
  await copy.click();
  assert.deepEqual(clipboard, []);

  feedback.render({ about: { app: { version: '3.3.2', arch: 'arm64' }, pc: { host: 'private-host', os: 'macOS' } } });
  message.value = 'The window is covered.';
  message.oninput();
  await copy.click();
  assert.deepEqual(clipboard, ['Bug\n\nThe window is covered.']);
  include.checked = true;
  include.onchange();
  assert.equal(preview.hidden, false);
  await copy.click();
  assert.equal(clipboard.at(-1), 'Bug\n\nThe window is covered.\n\nVersion 3.3.2\nmacOS\narm64');

  console.log('feedback: local drafts and opt-in metadata passed');
})().catch((error) => { console.error(error); process.exitCode = 1; });
