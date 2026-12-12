// TwinDesk — GPL-3.0, see LICENSE.
// node shared/test/mobile-clipboard-history.js
// Check the filtered row bindings here. The native history fixtures exercise Entry.clipCopyable.
'use strict';

const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const test = require('node:test');

function rowSource(file, pattern) {
  const source = readFileSync(path.join(__dirname, '../..', file), 'utf8');
  const row = source.match(pattern);
  assert.ok(row, 'expected a History row from the filtered list');
  assert.match(row[2], /^\s*(?:let|val) copyable = clip && e\.clipCopyable\s*$/m);
  return row[2].replace(/\s+/g, ' ');
}

test('iOS History offers a button and hint only for complete copies', () => {
  const row = rowSource('ios/TwinDesk/UI/HistoryView.swift', /^( *)ForEach\(list\) \{ e in([\s\S]*?)^\1\}/m);
  assert.ok(row.includes('Text(e.text)'));
  assert.match(row, /if copyable \{ Button \{ core\.clip\.write\(e\.text\) \} label: \{ row[^{}]*\}[^{}]*\} else \{ row \}/, 'copy button or plain preview');
  assert.ok(row.includes('ago(e.at) + (copyable ? tr(" · tap to copy") : "")'), 'copy hint');
});

test('Android History offers a click and hint only for complete copies', () => {
  const row = rowSource('android/app/src/main/java/com/twindesk/android/HistoryView.kt',
    /^( *)itemsIndexed\(list, .*?\) \{ i, e ->([\s\S]*?)^\1\}/m);
  assert.ok(row.includes('Text(e.text.replace('));
  assert.ok(row.includes('.then(if (copyable) Modifier.clickable { core.clip.copyAgain(Clip.Item(e.dir, e.text)) } else Modifier)'), 'copy click or plain preview');
  assert.ok(row.includes('ago(e.at) + (if (copyable) tr(" · tap to copy") else "")'), 'copy hint');
});
