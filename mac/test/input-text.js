// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A viewer's in.text on a Mac host: mac/input.js hands the characters the soft keyboard typed to the
// helper as they are, so Cyrillic, CJK and accented Latin reach the Mac instead of being dropped.
// Offline: a stub helper records the injections.
// Run with: node mac/test/input-text.js
'use strict';

const assert = require('assert');
const { EventEmitter } = require('events');
const { Input } = require('../input.js');

const BOUNDS = { x: 0, y: 0, width: 1512, height: 982 };

function fixture(swapKeys = false) {
  const server = new EventEmitter();
  const sends = [];
  const helper = { send(name, args) { sends.push([name, args]); } };
  const displays = { target: () => ({ bounds: BOUNDS }) };
  new Input(server, helper, displays, { enabled: () => true, swapKeys: () => swapKeys });
  const send = (msg) => server.emit(`t:${msg.t}`, msg, { deviceId: 'ipad', os: 'ios', authed: true, ws: {} });
  const events = () => sends.map(([name, args]) => { assert.strictEqual(name, 'input'); assert.deepStrictEqual(args.bounds, BOUNDS); return args.ev; });
  return { send, events };
}

// Cyrillic, CJK, accented Latin, Hebrew and an emoji reach the helper exactly as typed.
{
  const f = fixture();
  const texts = ['Привет', '中文', 'café', 'שלום', '한국어', '😀'];
  for (const text of texts) f.send({ t: 'in.text', text });
  assert.deepStrictEqual(f.events(), texts.map((text) => ({ t: 'in.text', text })));
}

// The Ctrl/Cmd swap is for key codes only: text goes as it is.
{
  const f = fixture(true);
  f.send({ t: 'in.text', text: 'ж' });
  assert.deepStrictEqual(f.events(), [{ t: 'in.text', text: 'ж' }]);
}

// Junk, empty and over-long text is dropped, never injected.
for (const text of [undefined, null, '', 42, {}, ['ж'], 'x'.repeat(65)]) {
  const f = fixture();
  f.send({ t: 'in.text', text });
  assert.deepStrictEqual(f.events(), [], String(text));
}

// The limit is the helper's 64 characters: exactly 64 UTF-16 units still go.
{
  const f = fixture();
  const text = '中'.repeat(64);
  f.send({ t: 'in.text', text });
  assert.deepStrictEqual(f.events(), [{ t: 'in.text', text }]);
}

console.log('mac text input ok');
