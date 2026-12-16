// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/camshare.js: a click that comes while macOS is still asking for the camera wins. Asking
// to turn sharing on and then turning it off again before the question is answered must leave it
// off (and share nothing), not turn it on when the old question is finally allowed.
// Run: node shared/test/camshare-ask-race.js
'use strict';

const assert = require('assert');
const Module = require('module');
const { EventEmitter } = require('events');

const ipc = new EventEmitter();
class FakeWin extends EventEmitter {
  constructor() { super(); this.webContents = { send: () => {} }; }
  loadFile() {}
  isDestroyed() { return false; }
}
const load = Module._load;
Module._load = function (id, ...args) {
  if (id === 'electron') return { app: new EventEmitter(), BrowserWindow: FakeWin, ipcMain: ipc };
  return load.call(this, id, ...args);
};
const { CamShare } = require('../camshare.js');
const T = require('../protocol.js').T; // (the electron stub stays in place: the constructor requires it)

const deferred = () => { let resolve; const promise = new Promise((r) => (resolve = r)); return { promise, resolve }; };

(async () => {
  const link = new EventEmitter();
  link.status = { state: 'connected' };
  link.out = [];
  link.on = (t, fn) => EventEmitter.prototype.on.call(link, t, fn);
  link.send = (m) => link.out.push(m);
  link.connected = () => true;
  link.ble = () => false;
  link.closed = (fn) => EventEmitter.prototype.on.call(link, 'closed', fn);
  const cfg = { on: true, share: false };
  let saves = 0;
  const cam = new CamShare({ link, cfg: () => cfg, save: () => saves++, popup: () => {}, peerName: () => 'the other computer', onChange: () => {} });

  const ask = deferred();
  const first = cam.setShare(true, () => ask.promise);
  const second = cam.setShare(false);
  ask.resolve(true);
  await first;
  await second;
  assert.strictEqual(cfg.share, false, 'the later off click wins over the earlier on');
  assert.ok(!link.out.some((m) => m.t === T.CAM_POLICY && m.share === true), 'nothing said shared');
  assert.strictEqual(saves, 1, 'only the off click saved');

  // Alone, an allowed question still turns it on.
  await cam.setShare(true, async () => true);
  assert.strictEqual(cfg.share, true, 'on when nothing later overrides it');

  console.log('camshare-ask-race: passed');
})().catch((e) => { console.error(e); process.exit(1); });
