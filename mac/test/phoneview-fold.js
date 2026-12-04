// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
'use strict';

const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const Module = require('node:module');
const { test, after } = require('node:test');
const { T } = require('../../shared/protocol.js');

const work = { x: 0, y: 0, width: 1200, height: 1000 };
const app = Object.assign(new EventEmitter(), { getLocale: () => 'en' });
const screen = {
  getPrimaryDisplay: () => ({ workAreaSize: work, scaleFactor: 2 }),
  getDisplayMatching: () => ({ workArea: work }),
};
const electron = { app, screen, ipcMain: new EventEmitter() };
const realLoad = Module._load;
Module._load = function (name, ...args) {
  return name === 'electron' ? electron : realLoad.call(this, name, ...args);
};
const { PhoneViews } = require('../phoneview.js');
after(() => { Module._load = realLoad; });

function fixture() {
  const socket = { readyState: 1 };
  const peer = { os: 'android', authed: true, deviceId: 'fold', conn: socket };
  const server = Object.assign(new EventEmitter(), { current: peer });
  const bridge = Object.assign(new EventEmitter(), {
    serial: 'fixture-serial', _tellPhone() {}, _sound() {},
    sessionOpts: (_kind, opts) => opts,
  });
  const phone = Object.assign(new EventEmitter(), { infoId: peer.deviceId, info: { display: { w: 1080, h: 2424 } } });
  const settings = { phone: {} };
  const views = new PhoneViews({ bridge, phone, server, getSettings: () => settings });
  const bounds = { x: 10, y: 20, width: 400, height: 760 };
  const win = {
    isDestroyed: () => false, isFullScreen: () => false, isMaximized: () => false,
    getBounds: () => ({ ...bounds }), setBounds: (next) => Object.assign(bounds, next),
  };
  const resizes = [];
  const session = { serial: bridge.serial, closed: false, resizeDisplay: (...size) => resizes.push(size) };
  const view = {
    kind: 'app', win, session, size: { width: 800, height: 1440 }, stage: { w: 400, h: 720 },
    phoneAspect: 1080 / 2424, appPhoneOwner: { id: peer.deviceId, socket, serial: bridge.serial },
  };
  views.views.set(1, view);
  const info = (display, context = peer) => server.emit(`t:${T.PHONE_INFO}`, { display }, context);
  return { views, peer, bridge, phone, settings, bounds, session, view, resizes, info };
}

test('the current Galaxy app follows unfolding and starts wide on the inner display', () => {
  const f = fixture();
  f.view.stage = null;
  f.info({ w: 2076, h: 2152 });
  assert.deepEqual([f.bounds.width, f.bounds.height], [400, 760]);
  f.views._input(f.view, { t: 'resize', w: 800, h: 1440, cw: 400, ch: 720 });
  assert.deepEqual([f.bounds.width, f.bounds.height], [695, 760]);
  f.views._input(f.view, { t: 'resize', w: 1390, h: 1440, cw: 695, ch: 720 });
  assert.deepEqual(f.resizes, [[800, 1440], [1392, 1440]]);
  f.bounds.width = 650;
  f.views._input(f.view, { t: 'resize', w: 1300, h: 1440, cw: 650, ch: 720 });
  f.info({ w: 2152, h: 2076 });
  assert.equal(f.bounds.width, 650);
  f.info({ w: 1080, h: 2424 });
  assert.deepEqual([f.bounds.width, f.bounds.height], [321, 760]);
  f.phone.info.display = { w: 2076, h: 2152 };
  let opened;
  f.views._open = (options) => { opened = options; return {}; };
  f.views.openApp('example.fixture', 'Fixture app');
  assert.equal(opened.width, 799);
  assert.equal(opened.height, 860);
  assert.match(opened.opts.newDisplay, /^1600x1664\/320$/);
});

test('stale sockets, other phones, stopped streams and Auto-rotate off cannot reshape the app', () => {
  const f = fixture();
  const inner = { w: 2076, h: 2152 };
  f.info(inner, { ...f.peer, conn: { readyState: 1 } });
  f.info(inner, { ...f.peer, deviceId: 'other' });
  f.info(inner, { ...f.peer, authed: false });
  f.info({ w: 0, h: 2152 });
  f.settings.phone.autoRotate = false;
  f.info(inner);
  f.settings.phone.autoRotate = true;
  f.session.closed = true;
  f.info(inner);
  f.session.closed = false;
  f.bridge.serial = 'replacement-serial';
  f.info(inner);
  assert.deepEqual([f.bounds.width, f.bounds.height], [400, 760]);
});
