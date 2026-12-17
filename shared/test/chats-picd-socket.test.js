// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/chats.js: chat.picd (how a picture went) is recorded with no socket carried at all, or
// from the live session socket only. A carried ws from another socket, or any carried ws while
// there is no live socket, changes nothing. Direct mode and Multi-device.
// Run with: node shared/test/chats-picd-socket.test.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Chats } = require('../chats.js');

const JPEG = 'data:image/jpeg;base64,/9j/4AAQSkZJRg==';

// Direct mode: link.on(type, fn), the socket is this.socket().
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-chats-picd-'));
  const on = {};
  const sent = [];
  const live = {};
  let socket = live;
  const link = { on: (ev, fn) => (on[ev] = fn), send: (m) => sent.push(m), current: { deviceId: 'phone1' } };
  const c = new Chats({ link, dir, want: () => true, socket: () => socket });
  on.welcome();
  on['chat.conv']({
    key: 'p1', app: 'com.whatsapp', appName: 'WhatsApp', name: 'Ana', id: 'k1', reply: true, pic: true,
    items: [{ at: Date.now() - 1000, from: 'Ana', text: 'Hi' }],
  });
  const row = () => c.view()[0];
  const picture = (text) => {
    const before = sent.length;
    assert.strictEqual(c.reply(row().key, text, JPEG), true, 'the picture is offered');
    return sent.slice(before).find((m) => m.t === 'chat.pic').ref;
  };
  const state = (ref) => row().items.find((x) => x.ref === ref).pic;

  const noSocket = picture('no socket');
  on['chat.picd']({ ref: noSocket, ok: true, opened: false });
  assert.strictEqual(state(noSocket), 'sent', 'a missing ws still records the picture');

  const fromLive = picture('live');
  on['chat.picd']({ ref: fromLive, ok: true, opened: true }, live);
  assert.strictEqual(state(fromLive), 'opened', 'the live socket records the picture');

  const fromOther = picture('other');
  on['chat.picd']({ ref: fromOther, ok: true, opened: false }, {});
  assert.strictEqual(state(fromOther), 'sending', 'another socket cannot record the picture');

  const carried = picture('carried');
  socket = null;
  on['chat.picd']({ ref: carried, ok: true, opened: false }, live);
  assert.strictEqual(state(carried), 'sending', 'a carried ws is dropped when live is null');

  c.stop();
  fs.rmSync(dir, { recursive: true, force: true });
}

// Multi-device: bus.on(type, (m, id, source, ws) => ...), exact(id, source, ws).
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-chats-picd-mesh-'));
  const handlers = {};
  const out = [];
  const connected = new Set(['phoneA']);
  const bus = {
    on: (t, fn) => (handlers[t] = fn),
    onPeer: () => {},
    send: (id, m) => connected.has(id) && out.push([id, m]) > 0,
    connectedIds: () => [...connected],
  };
  let mws = {};
  const firstLive = mws;
  const m = new Chats({
    mesh: { bus, isPhone: (id) => id === 'phoneA' }, who: () => 'phoneA', dir, want: () => true,
    socket: () => mws,
  });
  handlers['chat.conv']({
    key: 'm1', app: 'com.whatsapp', appName: 'WhatsApp', name: 'Ana', id: 'k2', reply: true, pic: true,
    items: [{ at: Date.now() - 1000, from: 'Ana', text: 'Hi' }],
  }, 'phoneA');
  const row = () => m.view()[0];
  const picture = (text) => {
    const before = out.length;
    assert.strictEqual(m.reply(row().key, text, JPEG), true, 'the picture is offered');
    return out.slice(before).find(([, msg]) => msg.t === 'chat.pic')[1].ref;
  };
  const state = (ref) => row().items.find((x) => x.ref === ref).pic;

  const noSocket = picture('no socket');
  handlers['chat.picd']({ ref: noSocket, ok: true, opened: false }, 'phoneA');
  assert.strictEqual(state(noSocket), 'sent', 'a missing ws still records the picture');

  const fromLive = picture('live');
  handlers['chat.picd']({ ref: fromLive, ok: true, opened: true }, 'phoneA', null, firstLive);
  assert.strictEqual(state(fromLive), 'opened', 'the live socket records the picture');

  const fromOther = picture('other');
  handlers['chat.picd']({ ref: fromOther, ok: true, opened: false }, 'phoneA', null, {});
  assert.strictEqual(state(fromOther), 'sending', 'another socket cannot record the picture');

  const carried = picture('carried');
  mws = null;
  handlers['chat.picd']({ ref: carried, ok: true, opened: false }, 'phoneA', null, firstLive);
  assert.strictEqual(state(carried), 'sending', 'a carried ws is dropped when live is null');

  m.stop();
  fs.rmSync(dir, { recursive: true, force: true });
}

console.log('chats picd socket ok');
