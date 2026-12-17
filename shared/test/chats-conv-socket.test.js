// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/chats.js: on the mesh bus, a chat app's chat.conv is kept for the phone that sent it even
// while another phone is shown, but only with no socket carried or that phone's own live socket. A
// texting app's projection still needs the shown phone's exact socket.
// Run with: node --test shared/test/chats-conv-socket.test.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Chats } = require('../chats.js');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-chats-conv-socket-'));
const handlers = {};
const out = [];
const connected = new Set(['phoneA', 'phoneB']);
const sockets = { phoneA: { phone: 'A' }, phoneB: { phone: 'B' } };
const bus = {
  on: (t, fn) => (handlers[t] = fn),
  onPeer: () => {},
  send: (id, m) => connected.has(id) && out.push([id, m]) > 0,
  connectedIds: () => [...connected],
  replySocket: (id) => sockets[id] || null,
};
const phones = new Set(['phoneA', 'phoneB']);
let shown = 'phoneA';
const chats = new Chats({
  mesh: { bus, isPhone: (id) => phones.has(id) }, who: () => shown, dir, want: () => true,
  socket: () => sockets.phoneA,
});

const conv = (key, text) => ({
  key, app: 'com.viber.voip', appName: 'Viber', name: 'Ann',
  items: [{ at: Date.now() - 1000, from: 'Ann', text }],
});
const messages = (app, key, id) => ({
  key, app, source: 'messaging', name: 'Fixture',
  items: [{ at: Date.now() - 1000, id, text: 'text' }],
});

// Phone B sends while the Messages page shows phone A.
handlers['chat.conv'](conv('no-socket', 'no socket'), 'phoneB');
handlers['chat.conv'](conv('own-socket', 'own socket'), 'phoneB', null, sockets.phoneB);
handlers['chat.conv'](conv('other-socket', 'other socket'), 'phoneB', null, { phone: 'other' });
handlers['chat.conv'](messages('com.google.android.apps.messaging', 'google', 'a'.repeat(64)), 'phoneB', null, sockets.phoneB);
handlers['chat.conv'](messages('com.samsung.android.messaging', 'samsung', 'b'.repeat(64)), 'phoneB', null, sockets.phoneB);

assert.deepStrictEqual(chats.view(), [], 'A shows nothing of B');
shown = 'phoneB';
assert.deepStrictEqual(chats.view().map((c) => c.key).sort(), ['com.viber.voip|no-socket', 'com.viber.voip|own-socket'],
  "B keeps its own chat apps with no socket or its own socket, never another socket's, and no texting app's projection");

chats.stop();
fs.rmSync(dir, { recursive: true, force: true });
console.log('chats conv socket ok');
