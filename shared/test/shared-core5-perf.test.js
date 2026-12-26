// TwinDesk — GPL-3.0, see LICENSE.
'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { matchesContactName } = require('../contact-search.js');
const { Chats } = require('../chats.js');
const { ImageIn } = require('../clipimage.js');
const { CLIP_IMAGE_PART_BYTES } = require('../protocol.js');

test('pinyin initials keep unmapped code points and full matches start at syllable boundaries', () => {
  const name = '王 🍍 小明';
  assert.ok(matchesContactName(name, 'W 🍍 XM'));
  assert.ok(matchesContactName(name, '🍍 xiao mi'));
  assert.ok(!matchesContactName(name, 'iao mi'));
  assert.ok(!matchesContactName(name, 'wxm'));
});

test('match requests keep stable ties at the cap and refresh after expiry', () => {
  const sent = [], socket = {};
  const link = { current: { deviceId: 'p' }, on() {}, send: (m) => sent.push(m) };
  const chats = new Chats({ dir: __dirname, link, want: () => true, socket: () => socket });
  chats.sessionUp = true;
  chats.sync();
  sent.length = 0;
  let saves = 0;
  chats._save = () => { saves++; };
  const at = Date.now();
  const note = (n) => ({ id: n.toString(16).padStart(64, '0'), at, match: 'f'.repeat(64), text: 'private' });
  const first = Array.from({ length: 119 }, (_, i) => note(i));
  const second = [{ at: 'unknown' }, note(119), { at }, note(120)];
  chats.phones.p = {
    a: { app: 'com.google.android.apps.messaging', items: first },
    b: { app: 'com.samsung.android.messaging', items: second },
    c: { app: 'com.whatsapp', items: [{ ...note(121), at: at + 1 }] },
  };
  const wire = (rows) => rows.map(({ id, at, match }) => ({ id, at, match }));
  chats._requestMatches();
  chats._expire();
  chats._requestMatches();
  assert.deepEqual(sent, [{ t: 'chat.match', ref: '1', items: wire([...first, second[1]]) }]);
  assert.equal(saves, 0);
  second[1].at = 1;
  second[2] = null;
  chats._expire();
  chats._requestMatches();
  assert.deepEqual(chats.phones.p.b.items, [{ at: 'unknown' }, second[3]]);
  assert.deepEqual(sent[1], { t: 'chat.match', ref: '2', items: wire([...first, second[3]]) });
  assert.equal(saves, 1);
});

test('a single clipboard part checks length and signature and consumes the header once', () => {
  const input = new ImageIn();
  const png = Buffer.alloc(CLIP_IMAGE_PART_BYTES, 7);
  png.write('89504e470d0a1a0a', 'hex');
  const header = { id: 'pic', bytes: png.length, parts: 1, w: 320, h: 240, shot: true, ts: 42, o: 'p' };
  const part = (b) => ({ id: 'pic', i: 0, data: b.toString('base64') });
  for (const invalid of [png.subarray(0, -1), Buffer.alloc(png.length)]) {
    input.header(header);
    assert.equal(input.part(part(invalid)), null);
    assert.equal(input.part(part(png)), null);
  }
  input.header(header);
  assert.deepEqual(input.part(part(png)), { id: 'pic', png, w: 320, h: 240, shot: true, ts: 42, o: 'p' });
  assert.equal(input.part(part(png)), null);
});
