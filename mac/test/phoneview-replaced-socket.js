// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The phone's active app, camera and dragged file change only from the live session's primary
// socket: a replaced session, or the fallback kept after a resume, changes nothing. A message
// with no socket still applies to the live context, and a test with no live session accepts a
// context that is not released.
// Run: node mac/test/phoneview-replaced-socket.js
'use strict';

const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const Module = require('node:module');
const { test, after } = require('node:test');

const ipcMain = new EventEmitter();
class Window extends EventEmitter {
  constructor(options) {
    super();
    this.options = options;
    this.webContents = new EventEmitter();
  }
  loadFile() {}
  isDestroyed() { return false; }
  isVisible() { return false; }
  show() {}
  focus() {}
  close() { this.emit('closed'); }
}
const app = Object.assign(new EventEmitter(), {
  getLocale: () => 'en',
  getPath: () => '/tmp',
});
const screen = { getPrimaryDisplay: () => ({ workAreaSize: { width: 1280, height: 900 } }) };
const nativeImage = {};
const realLoad = Module._load;
Module._load = function (name, ...args) {
  if (name === 'electron') return { app, screen, ipcMain, BrowserWindow: Window, nativeImage };
  return realLoad.call(this, name, ...args);
};
const { PhoneViews } = require('../phoneview.js');
const P = require('../../shared/protocol.js');
after(() => { Module._load = realLoad; });

// server.outbound names the session's primary socket, as the Mac peer does. `primary` is it,
// `fallback` is what a resume keeps as ctx.alt, and `replaced` is the context a takeover left.
function fixture() {
  const server = new EventEmitter();
  const primary = { readyState: 1 };
  const fallback = { readyState: 1 };
  const ctx = { ws: primary, alt: fallback, authed: true, released: false };
  server.current = ctx;
  server.outbound = (c) => (c === server.current ? c.ws : null);
  const bridge = Object.assign(new EventEmitter(), { sessionOpts: () => ({}), _tellPhone() {}, _sound() {} });
  const phone = new EventEmitter();
  const views = new PhoneViews({ server, bridge, phone, getSettings: () => ({ camera: { on: true } }) });
  const effects = { camera: [], drag: [] };
  views.openCamera = (opts) => effects.camera.push({ open: true, opts });
  views.close = (id) => effects.camera.push({ open: false, id });
  views.mirrorDrag.note = (m) => effects.drag.push(m);
  views.views.set(1, { id: 1, kind: 'camera', title: 'Camera' });
  const replaced = { ws: { readyState: 1 }, authed: true, released: false };
  const emit = (t, m, c = ctx, ws = undefined) => server.emit(`t:${t}`, m, c, ws);
  return { server, ctx, primary, fallback, replaced, views, effects, emit };
}

test('the active app changes only from the live primary socket', () => {
  const f = fixture();
  try {
    f.emit(P.T.PHONE_ACTIVE_APP, { pkg: 'com.example.one', multi: false }, f.replaced, f.replaced.ws);
    assert.equal(f.views.activeApp, '', 'a replaced socket changes nothing');
    f.emit(P.T.PHONE_ACTIVE_APP, { pkg: 'com.example.one', multi: false }, f.ctx, f.fallback);
    assert.equal(f.views.activeApp, '', 'the fallback socket changes nothing');
    assert.equal(f.views.a11y, false);

    f.emit(P.T.PHONE_ACTIVE_APP, { pkg: 'com.example.one', multi: false }, f.ctx, f.primary);
    assert.equal(f.views.activeApp, 'com.example.one', 'the live primary applies');
    assert.equal(f.views.multipleApps, false);
    assert.equal(f.views.a11y, true);

    f.views.activeApp = '';
    f.emit(P.T.PHONE_ACTIVE_APP, { pkg: 'com.example.two', multi: true }, f.ctx, undefined);
    assert.equal(f.views.activeApp, 'com.example.two', 'a message with no ws applies to the live context');
    assert.equal(f.views.multipleApps, true);

    f.server.current = null;
    f.views.activeApp = '';
    f.emit(P.T.PHONE_ACTIVE_APP, { pkg: 'com.example.three' }, { released: false }, undefined);
    assert.equal(f.views.activeApp, 'com.example.three', 'with no live session, an unreleased context applies');
    f.views.activeApp = '';
    f.emit(P.T.PHONE_ACTIVE_APP, { pkg: 'com.example.four' }, { released: true }, undefined);
    assert.equal(f.views.activeApp, '', 'with no live session, a released context changes nothing');
  } finally {
    f.views.closeAll();
  }
});

test('the camera opens and closes only from the live primary socket', () => {
  const f = fixture();
  try {
    f.emit(P.T.PHONE_CAMERA, { facing: 'front' }, f.replaced, f.replaced.ws);
    assert.deepEqual(f.effects.camera, [], 'a replaced socket changes nothing');
    f.emit(P.T.PHONE_CAMERA, { facing: 'front' }, f.ctx, f.fallback);
    assert.deepEqual(f.effects.camera, [], 'the fallback socket changes nothing');
    f.emit(P.T.PHONE_CAMERA, { open: false }, f.ctx, f.fallback);
    assert.deepEqual(f.effects.camera, [], 'the fallback socket closes nothing');

    f.emit(P.T.PHONE_CAMERA, { facing: 'front' }, f.ctx, f.primary);
    assert.deepEqual(f.effects.camera, [{ open: true, opts: { facing: 'front' } }], 'the live primary opens it');
    f.emit(P.T.PHONE_CAMERA, { open: false }, f.ctx, f.primary);
    assert.deepEqual(f.effects.camera, [{ open: true, opts: { facing: 'front' } }, { open: false, id: 1 }], 'the live primary closes it');

    f.effects.camera.length = 0;
    f.emit(P.T.PHONE_CAMERA, { facing: 'back' }, f.ctx, undefined);
    assert.deepEqual(f.effects.camera, [{ open: true, opts: { facing: 'back' } }], 'a message with no ws applies to the live context');

    f.effects.camera.length = 0;
    f.server.current = null;
    f.emit(P.T.PHONE_CAMERA, { facing: 'back' }, { released: false }, undefined);
    assert.equal(f.effects.camera.length, 1, 'with no live session, an unreleased context applies');
    f.emit(P.T.PHONE_CAMERA, { facing: 'back' }, { released: true }, undefined);
    assert.equal(f.effects.camera.length, 1, 'with no live session, a released context changes nothing');
  } finally {
    f.views.closeAll();
  }
});

test('a dragged file is noted only from the live primary socket', () => {
  const f = fixture();
  try {
    const m = { name: 'a.png', path: '/tmp/a.png' };
    f.emit(P.T.PHONE_DRAG_FILE, m, f.replaced, f.replaced.ws);
    assert.deepEqual(f.effects.drag, [], 'a replaced socket notes nothing');
    f.emit(P.T.PHONE_DRAG_FILE, m, f.ctx, f.fallback);
    assert.deepEqual(f.effects.drag, [], 'the fallback socket notes nothing');

    f.emit(P.T.PHONE_DRAG_FILE, m, f.ctx, f.primary);
    assert.deepEqual(f.effects.drag, [m], 'the live primary notes it');
    f.emit(P.T.PHONE_DRAG_FILE, m, f.ctx, undefined);
    assert.deepEqual(f.effects.drag, [m, m], 'a message with no ws applies to the live context');

    f.server.current = null;
    f.emit(P.T.PHONE_DRAG_FILE, m, { released: false }, undefined);
    assert.equal(f.effects.drag.length, 3, 'with no live session, an unreleased context applies');
    f.emit(P.T.PHONE_DRAG_FILE, m, { released: true }, undefined);
    assert.equal(f.effects.drag.length, 3, 'with no live session, a released context notes nothing');
  } finally {
    f.views.closeAll();
  }
});
