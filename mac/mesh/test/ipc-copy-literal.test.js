// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Activity's notification/call copy (copyLiteral) is defined once and is never a quiet copy:
// it drops a pending one-time-code copy before it writes, and it refuses anything but a
// non-empty string of at most 256 KiB when there is a clipboard to write to.
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { EventEmitter } = require('events');
const Module = require('module');
const Otp = require('../../../shared/otp.js');

let clipboard = null;
const ipcMain = new EventEmitter();
ipcMain.setMaxListeners(0);
ipcMain.handle = () => {};
const load = Module._load;
Module._load = function (name) {
  if (name === 'electron') return { ipcMain, clipboard };
  return load.apply(this, arguments);
};

// A fresh ipc.js per clipboard, so the module's clipboard binding is the one under test.
function actionsFor(clip) {
  clipboard = clip;
  delete require.cache[require.resolve('../ipc.js')];
  const { setupIpc } = require('../ipc.js');
  return setupIpc({ state: { connect: {}, permissions: {} }, server: new EventEmitter() });
}

function recordingClipboard() {
  return {
    writes: [],
    quietAtWrite: [],
    writeText(text) {
      this.writes.push(text);
      this.quietAtWrite.push(Otp.isQuiet('482913'));
    },
  };
}

// A quiet one-time-code copy with no real timers (its expiry is not what this tests).
function quietCode(cb) {
  Otp.invalidateQuietCopy();
  const timer = { unref() {} };
  assert.strictEqual(Otp.quietCopy('482913', { clipboard: cb, setTimeout: () => timer, clearTimeout: () => {} }), true);
  assert.strictEqual(Otp.isQuiet('482913'), true);
}

function oneDefinition() {
  const src = fs.readFileSync(path.join(__dirname, '..', 'ipc.js'), 'utf8');
  assert.strictEqual((src.match(/copyLiteral\(text\) \{/g) || []).length, 1, 'copyLiteral is defined once');
}

function writesOnlyAValidLiteral() {
  const cb = recordingClipboard();
  const actions = actionsFor(cb);
  for (const bad of ['', 123, null, undefined, {}, ['x'], Buffer.from('x'), true]) actions.copyLiteral(bad);
  actions.copyLiteral('a'.repeat(256 * 1024 + 1));
  assert.deepStrictEqual(cb.writes, [], 'empty, non-string and over-256 KiB text write nothing');
  actions.copyLiteral('a'.repeat(256 * 1024));
  actions.copyLiteral('hello');
  assert.deepStrictEqual(cb.writes.map((text) => text.length), [256 * 1024, 5], 'the cap itself and a short string are copied');
}

function aMissingClipboardWritesNothing() {
  const actions = actionsFor(null);
  assert.doesNotThrow(() => actions.copyLiteral('hello'));
}

function aLiteralCopyIsNeverQuiet() {
  const cb = recordingClipboard();
  const actions = actionsFor(cb);
  quietCode(cb);
  actions.copyLiteral('another notification');
  assert.deepStrictEqual(cb.writes, ['482913', 'another notification']);
  assert.deepStrictEqual(cb.quietAtWrite, [true, false], 'the quiet code is dropped before the literal write');
  assert.strictEqual(Otp.isQuiet('482913'), false, 'and stays dropped');
}

function copyTextStillDropsQuiet() {
  const cb = recordingClipboard();
  const actions = actionsFor(cb);
  quietCode(cb);
  actions.copyText('short text');
  assert.deepStrictEqual(cb.writes, ['482913', 'short text']);
  assert.deepStrictEqual(cb.quietAtWrite, [true, false]);
  assert.strictEqual(Otp.isQuiet('482913'), false);
}

try {
  oneDefinition();
  writesOnlyAValidLiteral();
  aMissingClipboardWritesNothing();
  aLiteralCopyIsNeverQuiet();
  copyTextStillDropsQuiet();
  console.log('ipc-copy-literal: ok');
} finally {
  Otp.invalidateQuietCopy();
  Module._load = load;
}
