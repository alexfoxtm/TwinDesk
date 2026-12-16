// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// fclip.key is the other computer's copy/paste shortcut: only the live session's primary socket
// may copy or paste here. A replaced socket, or a resumed session's fallback, must do nothing.
'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('events');
const Module = require('module');

// fclip.js (and drop.js) require electron at load; none of it runs without a live session.
const realLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === 'electron') return { globalShortcut: { register: () => true, unregister() {} } };
  return realLoad.call(this, request, parent, isMain);
};
const { FileClip } = require('../fclip.js');
const P = require('../../shared/protocol.js');

const T = P.T;

test('a replaced socket’s fclip.key copies and pastes nothing', () => {
  const server = new EventEmitter();
  server.current = null;
  const drop = new EventEmitter();
  const clip = new FileClip({ server, helper: {}, fileSend: {}, drop, getSettings: () => ({ files: {} }) });
  const calls = [];
  clip.copy = () => calls.push('copy');
  clip.paste = () => calls.push('paste');
  const key = (action, ctx, ws) => server.emit(`t:${T.FCLIP_KEY}`, { action }, ctx, ws);

  const first = { ws: {}, deviceId: 'first' };
  const second = { ws: {}, deviceId: 'second' };
  server.current = first;
  key('copy', first, first.ws);
  key('paste', first, first.ws);
  assert.deepEqual(calls, ['copy', 'paste'], 'the live session’s own socket acts');
  calls.length = 0;

  server.current = second;
  key('copy', first, first.ws);
  key('paste', first, first.ws);
  assert.deepEqual(calls, [], 'a replaced socket copies and pastes nothing');

  key('copy', second);
  assert.deepEqual(calls, ['copy'], 'a message with no ws still applies for the live context');
  calls.length = 0;

  key('paste', second, { alt: true });
  assert.deepEqual(calls, [], 'the resumed session’s fallback socket does nothing');

  key('paste', second, second.ws);
  assert.deepEqual(calls, ['paste'], 'the newer session’s own socket acts');
  calls.length = 0;

  server.current = null;
  key('copy', { released: false });
  assert.deepEqual(calls, ['copy'], 'with no live session an unreleased context still acts');
  calls.length = 0;

  key('paste', { released: true });
  assert.deepEqual(calls, [], 'a released context does not');
});
