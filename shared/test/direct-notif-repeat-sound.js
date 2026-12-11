// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Run with: node shared/test/direct-notif-repeat-sound.js
'use strict';

const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const Module = require('node:module');
const { test } = require('node:test');
const { T } = require('../protocol.js');

for (const [platform, modulePath] of [
  ['Windows', '../../windows/notifs.js'],
  ['Linux', '../../linux/notifs.js'],
]) {
  test(`${platform} Direct emits sound once for a repeated phone notification`, () => {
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

    const socket = {};
    const link = new EventEmitter();
    link.current = { deviceId: 'phone', os: 'android' };
    link.outbound = () => socket;
    const notifs = new Notifs({
      link,
      helper: new EventEmitter(),
      settings: { notifs: { receive: true, style: 'none' } },
      peerName: () => 'Phone',
      onChange: () => {},
    });
    let sounds = 0;
    notifs.on('sound', () => sounds++);

    const notification = { id: 's1', app: 'mail', title: 'Hello', body: 'world', at: 1000, sounded: true };
    link.emit(T.NOTIF, { ...notification }, socket);
    assert.equal(sounds, 1, 'the first delivery emits sound once');

    link.emit(T.NOTIF, { ...notification }, socket);
    assert.equal(sounds, 1, 'the identical delivery emits no additional sound');
  });
}
