// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// mac/context-menu.js: right-click in a text field gives the standard edit menu, with Electron's
// own enabled flags; a selection outside a field can still be copied; nothing else pops up.
// Run: node --test mac/test/context-menu.test.js
'use strict';

const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { test } = require('node:test');
const { attach, items } = require('../context-menu.js');

const flags = (over = {}) => ({
  canUndo: true, canRedo: true, canCut: true, canCopy: true, canPaste: true, canDelete: true, canSelectAll: true, ...over,
});
const roles = (template) => template.filter((i) => i.role).map((i) => i.role);

test('an editable field gets undo, redo, cut, copy, paste, delete and select all', () => {
  assert.deepEqual(roles(items({ isEditable: true, editFlags: flags() })),
    ['undo', 'redo', 'cut', 'copy', 'paste', 'pasteAndMatchStyle', 'delete', 'selectAll']);
});

test('an edit action Electron says cannot run is disabled', () => {
  const template = items({ isEditable: true, editFlags: flags({ canPaste: false, canUndo: false }) });
  assert.equal(template.find((i) => i.role === 'paste').enabled, false);
  assert.equal(template.find((i) => i.role === 'pasteAndMatchStyle').enabled, false);
  assert.equal(template.find((i) => i.role === 'undo').enabled, false);
  assert.equal(template.find((i) => i.role === 'copy').enabled, true);
});

test('a selection outside a field offers Copy only', () => {
  assert.deepEqual(roles(items({ isEditable: false, selectionText: 'some words', editFlags: flags() })), ['copy']);
  assert.deepEqual(items({ isEditable: false, selectionText: '   ', editFlags: flags() }), []);
  assert.deepEqual(items({ isEditable: false, editFlags: flags() }), []);
});

test('attach pops the menu only when there is something in it', () => {
  const webContents = new EventEmitter();
  let shown = null;
  const Menu = { buildFromTemplate: (template) => ({ popup: () => { shown = template; } }) };
  attach(webContents, { Menu });
  webContents.emit('context-menu', {}, { isEditable: false, editFlags: flags() });
  assert.equal(shown, null, 'a right-click with nothing to offer opens nothing');
  webContents.emit('context-menu', {}, { isEditable: true, editFlags: flags() });
  assert.deepEqual(roles(shown), ['undo', 'redo', 'cut', 'copy', 'paste', 'pasteAndMatchStyle', 'delete', 'selectAll']);
});
