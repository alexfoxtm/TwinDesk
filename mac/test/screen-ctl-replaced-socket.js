// The SCREEN_CTL listener runs only for the live session's primary socket. A replaced
// socket, or the fallback once it is no longer the primary, must not turn sharing off or
// on, or switch Mirror/Extend. The listener is sliced out of mac/main.js so this test
// needs neither Electron nor a booted app.
// Run: node mac/test/screen-ctl-replaced-socket.js
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { EventEmitter } = require('node:events');
const { test } = require('node:test');

const main = fs.readFileSync(path.join(__dirname, '../main.js'), 'utf8');
const T = 'screen.ctl';

function loadListener() {
  const marker = 'peer.on(`t:${P.T.SCREEN_CTL}`';
  const start = main.indexOf(marker);
  assert.ok(start > 0, 'the SCREEN_CTL listener is in mac/main.js');
  const end = main.indexOf('\n  });', start);
  assert.ok(end > start, 'the SCREEN_CTL listener is one block');
  const src = main.slice(start, end + '\n  });'.length);
  const peer = new EventEmitter();
  peer.current = null;
  const calls = [];
  vm.runInNewContext(src, { peer, P: { T: { SCREEN_CTL: T } }, onScreenCtl: (m) => calls.push(m) });
  return { peer, calls };
}

const ctl = (n) => ({ t: T, n });
const seen = (calls) => calls.map((m) => m.n);

test('the live session on its primary socket drives sharing', () => {
  const { peer, calls } = loadListener();
  const primary = {};
  const live = { ws: primary };
  peer.current = live;
  peer.emit(`t:${T}`, ctl(1), live, primary);
  assert.deepEqual(seen(calls), [1], 'the primary socket is heard');
});

test('the live session with no ws on the message still drives sharing', () => {
  const { peer, calls } = loadListener();
  const live = { ws: {} };
  peer.current = live;
  peer.emit(`t:${T}`, ctl(2), live);
  assert.deepEqual(seen(calls), [2], 'a message with no ws is not a replaced socket');
});

test('a replaced socket does not drive sharing', () => {
  const { peer, calls } = loadListener();
  const primary = {};
  const replaced = {};
  const live = { ws: primary, alt: replaced };
  peer.current = live;
  peer.emit(`t:${T}`, ctl(3), live, replaced);
  assert.deepEqual(seen(calls), [], 'the session moved off that socket');
});

test('a fallback that is no longer the live primary does not drive sharing', () => {
  const { peer, calls } = loadListener();
  const primary = {};
  const fallback = {};
  const live = { ws: primary, alt: fallback };
  peer.current = live;
  peer.emit(`t:${T}`, ctl(4), live, fallback);
  assert.deepEqual(seen(calls), [], 'the fallback is not the primary');
});

test('the fallback drives sharing once it becomes the primary', () => {
  const { peer, calls } = loadListener();
  const fallback = {};
  const live = { ws: fallback, alt: null };
  peer.current = live;
  peer.emit(`t:${T}`, ctl(5), live, fallback);
  assert.deepEqual(seen(calls), [5], 'the promoted socket is the live session');
});

test('another context does not drive the live session', () => {
  const { peer, calls } = loadListener();
  const live = { ws: {} };
  peer.current = live;
  peer.emit(`t:${T}`, ctl(6), { ws: {} }, {});
  assert.deepEqual(seen(calls), [], 'only the current context');
});

test('with no live session a context that is not released is accepted', () => {
  const { peer, calls } = loadListener();
  peer.current = null;
  peer.emit(`t:${T}`, ctl(7), { released: false });
  assert.deepEqual(seen(calls), [7]);
});

test('with no live session a released context is not accepted', () => {
  const { peer, calls } = loadListener();
  peer.current = null;
  peer.emit(`t:${T}`, ctl(8), { released: true });
  assert.deepEqual(seen(calls), [], 'a released session is gone');
});
