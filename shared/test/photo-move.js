// TwinDesk — GPL-3.0, see LICENSE.
// node shared/test/photo-move.js
'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const path = require('node:path');
const { PhoneHub } = require('../phonehub.js');
const { T, OS } = require('../protocol.js');

const ids = ['i11', 'i22', 'i33'];
const hash = 'a'.repeat(64);
const flush = () => new Promise((resolve) => setImmediate(resolve));

// The argument of every `new PhoneHub({ … })` in a source file, braces balanced.
function phoneHubConfigs(source) {
  const found = [];
  const marker = 'new PhoneHub({';
  for (let at = source.indexOf(marker); at >= 0; at = source.indexOf(marker, at + 1)) {
    let depth = 0, end = at + marker.length - 1;
    for (; end < source.length; end++) {
      if (source[end] === '{') depth++;
      else if (source[end] === '}' && --depth === 0) break;
    }
    found.push(source.slice(at, end + 1));
  }
  return found;
}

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

test('the production Mac hubs never enable Move while Save and Trash stay available', () => {
  // Both Mac entry points build the hub without Move, and keep Save As.
  const root = path.join(__dirname, '..', '..');
  for (const file of ['mac/main.js', 'mac/mesh/main.js']) {
    const configs = phoneHubConfigs(fs.readFileSync(path.join(root, file), 'utf8'));
    assert.equal(configs.length, 1, `${file} builds one phone hub`);
    assert.doesNotMatch(configs[0], /\bmovePhotos\b/, `${file} must not enable Photo Move`);
    assert.match(configs[0], /\bsavePhotoAs\s*:/, `${file} keeps Save As`);
  }

  // A hub built that way advertises no Move, and Save and Trash still work.
  const sent = [];
  const ctx = { os: OS.ANDROID, name: 'Phone', authed: true, deviceId: 'phone', ws: { readyState: 1 } };
  const server = Object.assign(new EventEmitter(), {
    current: ctx, outbound: () => ctx.ws,
    sendNow: (m) => { sent.push(m); return true; },
    sendToClient: (m) => sent.push(m),
  });
  const hub = new PhoneHub({ server, getSettings: () => ({ hub: { media: true } }), save() {}, savePhotoAs: () => true });
  server.emit('client', ctx);
  server.emit('t:' + T.HUB_STATE, { t: T.HUB_STATE, media: { perm: 'ok', remove: true, trash: true, saveAs: true } }, ctx, ctx.ws);
  const policy = sent.find((m) => m.t === T.HUB_POLICY);
  assert.ok(policy, 'the hub says what it offers');
  assert.equal('photoMove' in policy, false, 'the Mac never offers Move');
  assert.equal('photoMoveKey' in hub.view, false, 'the Photos page gets no Move control');
  assert.equal(hub.act({ do: 'move', a: 'start', key: '', phone: { deviceId: ctx.deviceId, session: hub.phoneSession }, ids: ['i1'] }), false);
  assert.equal(sent.some((m) => m.t === T.MEDIA_MOVE), false);
  assert.ok(hub.view.photoSaveKey, 'Save As keeps its route');
  assert.equal(hub.view.perm.media.trash, true, 'Trash keeps its permission');
  sent.length = 0;
  assert.equal(hub.ask({ t: T.MEDIA_DELETE, ids: ['i1'], action: 'trash', phone: { deviceId: ctx.deviceId, session: hub.phoneSession } }), true);
  assert.deepEqual(sent.at(-1), { t: T.MEDIA_DELETE, ids: ['i1'], action: 'trash' });
  hub.stopped();
});
