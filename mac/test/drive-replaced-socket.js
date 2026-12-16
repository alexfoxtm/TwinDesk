// TwinDesk Drive: mac/main.js svc.loadDrive's adapter.on hands a Drive message to the Drive
// host only from the live session's primary socket. A newer client replaces the old session,
// and a resumed session keeps its old socket as a fallback: neither delivers. Messages the
// app delivers itself carry no ws and are still decided by the live context.
// The one callback is sliced out of main.js: no Electron and no main.js is loaded.
// Run: node mac/test/drive-replaced-socket.js
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { EventEmitter } = require('node:events');

const main = fs.readFileSync(path.join(__dirname, '../main.js'), 'utf8');

function adapter() {
  const load = main.indexOf('svc.loadDrive = () =>');
  const start = main.indexOf('on: (t, fn) => peer.on(', load);
  const end = main.indexOf('onUp: (fn)', start);
  assert.ok(load > 0 && start > load && end > start, 'the Drive adapter on callback');
  const peer = new EventEmitter();
  const delivered = [];
  const { on } = vm.runInNewContext(`({ ${main.slice(start, end)} })`, { peer });
  on('drive.list', (m) => delivered.push(m));
  return { peer, delivered, post: (m, ctx, ws) => peer.emit('t:drive.list', m, ctx, ws) };
}

// A newer client replaced the old session: the old context's socket delivers nothing.
{
  const f = adapter();
  const live = { deviceId: 'phone', ws: {} };
  const replaced = { deviceId: 'phone', ws: {}, released: true };
  f.peer.current = live;
  f.post({ n: 1 }, replaced, replaced.ws);
  assert.deepEqual(f.delivered, [], 'a replaced socket delivers nothing');
}

// The live primary socket delivers, with or without a ws ...
{
  const f = adapter();
  const live = { deviceId: 'phone', ws: {} };
  f.peer.current = live;
  f.post({ n: 2 }, live, live.ws);
  assert.deepEqual(f.delivered, [{ n: 2 }], 'the live primary delivers');
  f.post({ n: 3 }, live);
  assert.deepEqual(f.delivered, [{ n: 2 }, { n: 3 }], 'a message with no ws for the live context still delivers');
}

// ... and a resumed session's fallback socket (the same context, the old ws) delivers nothing.
{
  const f = adapter();
  const live = { deviceId: 'phone', ws: {} };
  f.peer.current = live;
  f.post({ n: 4 }, live, {});
  assert.deepEqual(f.delivered, [], 'the fallback socket delivers nothing');
}

// With no tracked session, an unreleased context may act; a released one may not.
{
  const f = adapter();
  f.post({ n: 5 }, { released: false });
  assert.deepEqual(f.delivered, [{ n: 5 }], 'with no current session an unreleased context delivers');
  f.post({ n: 6 }, { released: true });
  assert.deepEqual(f.delivered, [{ n: 5 }], 'a released context delivers nothing');
}

console.log('mac Drive replaced-socket delivery ok');
