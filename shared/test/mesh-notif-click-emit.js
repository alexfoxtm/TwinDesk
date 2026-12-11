// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Run with: node shared/test/mesh-notif-click-emit.js
'use strict';

const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const Module = require('node:module');
const { test, after } = require('node:test');
const P = require('../protocol.js');
const { Mesh } = require('../mesh.js');

const load = Module._load;
Module._load = function (id, ...args) {
  return id === 'electron' ? {} : load.call(this, id, ...args);
};
after(() => { Module._load = load; });

const WindowsNotifs = require('../../windows/mesh/notifs.js');
const LinuxNotifs = require('../../linux/mesh/notifs.js');

for (const [platform, Notifs] of [['Windows', WindowsNotifs], ['Linux', LinuxNotifs]]) {
  test(`${platform} Mesh toast click passes the posting app and origin`, () => {
    const originId = 'posting-phone';
    const relayId = 'relay-desk';
    const mesh = new Mesh({ selfId: 'receiving-desk' });
    mesh.addPeer({ id: relayId, mesh: true, send: () => true });
    const bus = new EventEmitter();
    bus.onPeer = () => {};
    const shown = [];
    class Notification extends EventEmitter {
      static isSupported() { return true; }
      show() { shown.push(this); }
    }

    const clicks = [];
    new Notifs({
      bus, mesh, Notification,
      helper: new EventEmitter(),
      settings: { notifs: { receive: true, style: 'system' } },
      onChange() {},
      onClick: (payload) => clicks.push(payload),
    });

    const app = 'com.example.calls';
    const appName = 'Example Calls';
    // No buttons or one-time code, so Linux also shows the Electron notification.
    bus.emit(P.T.NOTIF, {
      t: P.T.NOTIF, id: 'fixture-notif', app, appName, title: 'Missed call',
      o: originId, s: 1, d: [relayId], h: 1,
    }, relayId);

    assert.equal(shown.length, 1, 'one native toast is shown');
    assert.deepEqual(clicks, [], 'showing the toast does not call onClick');
    shown[0].emit('click');
    assert.deepEqual(clicks, [{ app, appName, originId }], 'the click reports the posting device');
  });
}
