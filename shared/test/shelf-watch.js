// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/shelf-watch.js: File Shelf shake-to-open. The helper is told to watch only while the
// setting is on, is told once per change, and a shelfShake event opens the shelf under the pointer
// with rounded coordinates. The Windows DIP conversion is not taken on this Mac (darwin).
'use strict';

const assert = require('assert');
const { shelfWatch } = require('../shelf-watch.js');

function fakeHelper() {
  const calls = [];
  const listeners = { ready: [], event: [] };
  let failNext = false;
  return {
    calls,
    listeners,
    failNext() { failNext = true; },
    on(event, fn) { listeners[event].push(fn); },
    send(name, msg) {
      if (failNext) { failNext = false; throw new Error('helper gone'); }
      calls.push({ name, msg });
    },
    emit(event, ...args) { for (const fn of listeners[event]) fn(...args); },
  };
}

const sent = (helper) => helper.calls.map((c) => c.msg.on);

// off is sent once, and the same value again is not sent
{
  const helper = fakeHelper();
  const w = shelfWatch({ helper, on: () => false, open: () => { throw new Error('opened while off'); } });
  w.apply();
  assert.deepStrictEqual(helper.calls, [{ name: 'shelfWatch', msg: { on: false } }]);
  w.apply();
  assert.strictEqual(helper.calls.length, 1, 'a second apply with the same value sends nothing');
}

// on is sent, and a helper given as a function returning one works too
{
  const helper = fakeHelper();
  const w = shelfWatch({ helper: () => helper, on: () => true, open: () => {} });
  w.apply();
  assert.deepStrictEqual(helper.calls, [{ name: 'shelfWatch', msg: { on: true } }]);
}

// turning the setting off after on tells the helper to stop, and the same value again is not sent
{
  const helper = fakeHelper();
  let want = true;
  const w = shelfWatch({ helper, on: () => want, open: () => {} });
  w.apply();
  want = false;
  w.apply();
  w.apply();
  assert.deepStrictEqual(sent(helper), [true, false], 'off after on is sent once');
}

// a shake opens at the rounded coordinates, and a non-numeric one is 0
{
  const helper = fakeHelper();
  const opened = [];
  const w = shelfWatch({ helper, on: () => true, open: (at) => opened.push(at) });
  w.apply();
  helper.emit('event', 'shelfShake', { x: 10.4, y: -3.6 });
  assert.deepStrictEqual(opened, [{ x: 10, y: -4 }]);
  helper.emit('event', 'shelfShake', { x: 'left', y: undefined });
  assert.deepStrictEqual(opened, [{ x: 10, y: -4 }, { x: 0, y: 0 }], 'a non-numeric coordinate is 0');
}

// a shake while off does not open
{
  const helper = fakeHelper();
  let opens = 0;
  const w = shelfWatch({ helper, on: () => false, open: () => { opens++; } });
  w.apply();
  helper.emit('event', 'shelfShake', { x: 1, y: 2 });
  assert.strictEqual(opens, 0);
}

// another event does not open
{
  const helper = fakeHelper();
  let opens = 0;
  const w = shelfWatch({ helper, on: () => true, open: () => { opens++; } });
  w.apply();
  helper.emit('event', 'shelfDrop', { x: 1, y: 2 });
  assert.strictEqual(opens, 0);
}

// a ready helper starts watched-off, so the same want is sent again after ready
{
  const helper = fakeHelper();
  const w = shelfWatch({ helper, on: () => true, open: () => {} });
  w.apply();
  assert.deepStrictEqual(sent(helper), [true]);
  helper.emit('ready');
  assert.deepStrictEqual(sent(helper), [true, true], 'ready forgets the sent value');
  w.apply();
  assert.deepStrictEqual(sent(helper), [true, true], 'and the same want is not sent twice');
}

// a send that throws stays inside apply, and the next apply sends again
{
  const helper = fakeHelper();
  const w = shelfWatch({ helper, on: () => true, open: () => {} });
  helper.failNext();
  w.apply();
  assert.strictEqual(helper.calls.length, 0);
  w.apply();
  assert.deepStrictEqual(helper.calls, [{ name: 'shelfWatch', msg: { on: true } }]);
}

// no helper: no throw, no open
{
  let opens = 0;
  const w = shelfWatch({ on: () => true, open: () => { opens++; } });
  w.apply();
  w.apply();
  assert.strictEqual(opens, 0);
}

// the same helper is wired once
{
  const helper = fakeHelper();
  const w = shelfWatch({ helper, on: () => true, open: () => {} });
  w.apply();
  w.apply();
  assert.strictEqual(helper.listeners.ready.length, 1);
  assert.strictEqual(helper.listeners.event.length, 1);
}

console.log('shelf-watch: ok');
