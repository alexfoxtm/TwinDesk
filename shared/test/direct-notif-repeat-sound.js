// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Run with: node shared/test/direct-notif-repeat-sound.js
'use strict';

const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const Module = require('node:module');
const { test } = require('node:test');
const { T } = require('../protocol.js');

function fixture(modulePath) {
  const load = Module._load;
  let Notifs;
  try {
    Module._load = function (id, ...args) {
      if (id === 'electron') return {};
      return load.call(this, id, ...args);
    };
    Notifs = require(modulePath);
  } finally {
    Module._load = load;
  }

  const link = new EventEmitter();
  link.current = { deviceId: 'phone', os: 'android' };
  link.ws = {};
  link.outbound = () => link.ws;
  const sent = [];
  link.send = (message) => {
    sent.push({ socket: link.outbound(), message });
    return true;
  };
  const notifs = new Notifs({
    link,
    helper: new EventEmitter(),
    settings: { notifs: { receive: true, style: 'none' } },
    peerName: () => 'Phone',
    onChange: () => {},
  });
  const sounds = [];
  notifs.on('sound', () => sounds.push('sound'));
  return { link, notifs, sounds, sent };
}

const notification = { id: 's1', app: 'mail', title: 'Hello', body: 'world', at: 1000, sounded: true };

for (const [platform, modulePath] of [
  ['Windows', '../../windows/notifs.js'],
  ['Linux', '../../linux/notifs.js'],
]) {
  test(`${platform} Direct emits sound once for a repeated phone notification`, () => {
    const { link, sounds } = fixture(modulePath);
    link.emit(T.NOTIF, { ...notification }, link.ws);
    assert.equal(sounds.length, 1, 'the first delivery emits sound once');

    link.emit(T.NOTIF, { ...notification }, link.ws);
    assert.equal(sounds.length, 1, 'the identical delivery emits no additional sound');
  });

  test(`${platform} Direct refreshes Reply without repeating sound after a transport move`, () => {
    const { link, notifs, sounds, sent } = fixture(modulePath);
    const offer = { ...notification, reply: true, replyVersion: 'v1' };
    link.emit(T.NOTIF, { ...offer }, link.ws);
    const [original] = notifs.view().history;
    assert.equal(original.reply, true, 'Reply starts on the original socket');
    assert.ok(original.replySession);
    assert.equal(sounds.length, 1, 'the first delivery emits sound once');

    // The authenticated peer keeps its session and changes only its active socket.
    const replacement = {};
    link.ws = replacement;
    link.emit('transport');
    link.emit(T.NOTIF, { ...offer }, replacement);

    assert.equal(sounds.length, 1, 'the repeat on the replacement socket adds no sound');
    const history = notifs.view().history;
    assert.equal(history.length, 1, 'Recent still has one row for this notification');
    const [latest] = history;
    assert.equal(latest.reply, true, 'Reply is available on the replacement socket');
    assert.ok(latest.replySession);
    assert.notEqual(latest.replySession, original.replySession);
    assert.equal(notifs.reply(original.id, 'stale', original.from, original.replySession), false);
    assert.equal(notifs.reply(latest.id, 'fresh', latest.from, latest.replySession), true);
    assert.equal(sent.length, 1, 'only the fresh offer sends a reply');
    assert.equal(sent[0].socket, replacement, 'the reply goes through the replacement socket');
    assert.deepEqual(sent[0].message, {
      t: 'notif.reply', id: offer.id, text: 'fresh', replyVersion: offer.replyVersion,
    });
  });
}
