// TwinDesk — GPL-3.0, see LICENSE.
// node shared/test/photo-move.js
'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { PhoneHub } = require('../phonehub.js');
const { T, OS } = require('../protocol.js');

const ids = ['i11', 'i22', 'i33'];
const hash = 'a'.repeat(64);
const flush = () => new Promise((resolve) => setImmediate(resolve));

function fixture() {
  const sent = [], events = [], waiting = [];
  const sock = () => ({ readyState: 1 });
  const ctx = { os: OS.ANDROID, name: 'Phone', authed: true, deviceId: 'phone', ws: sock() };
  const server = Object.assign(new EventEmitter(), {
    current: ctx, outbound: () => ctx.ws,
    sendNow: (m) => { sent.push(m); return true; },
    sendToClient: (m) => sent.push(m),
  });
  const drop = {
    photoMoveDestination: () => ({ dir: '/fixture' }), reservePhotoMove: () => true,
    releasePhotoMove() {}, rememberPhotoMove() {}, recheckPhotoMove: async () => {},
    fetchMoveItem: (_op, _batch, send) => new Promise((resolve) => { send(); waiting.push(resolve); }),
  };
  const hub = new PhoneHub({ server, getSettings: () => ({ hub: { media: true } }), save() {},
    savePhotoAs: () => true, movePhotos: drop });
  const receive = (m, source = ctx.ws) => server.emit('t:' + m.t, m, ctx, source);
  hub.on('data', (m) => events.push(m));
  server.emit('client', ctx);
  const capability = () => receive({ t: T.HUB_STATE, media: { perm: 'partial', saveAs: true, trash: true, move: true } });
  const moveMessages = (a) => sent.filter((m) => m.t === T.MEDIA_MOVE && m.a === a);
  const act = (a, fields = {}) => hub.act({ do: 'move', a, phone: { deviceId: 'phone', session: hub.phoneSession },
    key: hub.view.photoMoveKey, op: events.at(-1)?.op, ...fields });
  return { server, ctx, hub, receive, capability, moveMessages, act, events,
    finish: async (copy) => { waiting.shift()(copy); await flush(); },
    replaceRoute: () => { ctx.ws = sock(); server.emit('transport', ctx); },
  };
}

test('Direct Move copies the frozen selection before showing the two-press Trash action', async () => {
  const s = fixture();
  assert.equal(s.act('start', { ids }), false);
  s.capability();
  const picked = [...ids];
  assert.equal(s.act('start', { ids: picked }), true);
  picked.pop();
  for (const [i, id] of ids.entries()) {
    const gets = s.moveMessages('get');
    assert.equal(gets.length, i + 1);
    assert.equal(gets.at(-1).id, id);
    assert.deepEqual(gets.at(-1).ids, ids);
    assert.equal(s.moveMessages('trash').length, 0);
    await s.finish({ size: i + 1, sha256: hash });
  }
  assert.equal(new Set(s.moveMessages('get').map((m) => m.batch)).size, 3);
  assert.equal(s.events.at(-1).state, 'verified');
  assert.equal(s.act('trash'), true);
  assert.equal(s.events.at(-1).state, 'armed');
  assert.equal(s.moveMessages('trash').length, 0);
  assert.equal(s.act('trash'), true);
  assert.equal(s.act('trash'), false);
  await flush();
  const [trash] = s.moveMessages('trash');
  assert.equal(s.moveMessages('trash').length, 1);
  assert.deepEqual(trash.items, ids.map((id, i) => ({ id, size: i + 1, sha256: hash })));
  s.receive({ t: T.MEDIA_MOVE, a: 'trash', op: trash.op, ok: true, confirm: 3 }, { readyState: 1 });
  assert.equal(s.events.at(-1).state, 'checking');
  s.receive({ t: T.MEDIA_MOVE, a: 'trash', op: trash.op, ok: true, confirm: 3 });
  assert.equal(s.events.at(-1).state, 'waiting');
  s.receive({ t: T.MEDIA_MOVE, a: 'trash', op: trash.op, ok: true, trashed: 3 });
  assert.equal(s.events.at(-1).state, 'done');
});

test('one unverified copy blocks the entire Trash request and a new route cannot retry the old operation', async () => {
  const s = fixture();
  s.capability();
  assert.equal(s.act('start', { ids: ['i11', 'v22'] }), false);
  assert.equal(s.act('start', { ids }), true);
  await s.finish({ size: 1, sha256: hash });
  await s.finish(null);
  await s.finish({ size: 3, sha256: hash });
  assert.equal(s.events.at(-1).state, 'partial');
  assert.equal(s.events.at(-1).done, 2);
  assert.equal(s.act('trash'), false);
  const key = s.hub.view.photoMoveKey;
  s.replaceRoute();
  assert.equal(s.events.at(-1).state, 'stale');
  s.capability();
  assert.notEqual(s.hub.view.photoMoveKey, key);
  assert.equal(s.act('retry'), false);
  assert.equal(s.act('trash'), false);
  assert.equal(s.moveMessages('get').length, 3);
  assert.deepEqual(s.moveMessages('trash'), []);
});
