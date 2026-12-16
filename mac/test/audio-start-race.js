// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// mac/audio.js: a switch turned off while a start is still pending wins. The pending start must
// not open the microphone (send-start) after the stop, must not leave the capture acquired, and
// must not bring back a "sending" state when the capture then fails. The same for the other
// computer's sound: an offer still loading its window starts nothing once Receive is off.
// Run: node mac/test/audio-start-race.js
'use strict';

const assert = require('assert');
const Module = require('module');
const { EventEmitter } = require('events');

const wins = [];
let loadGate = null; // a promise the next window's loadFile waits on
class FakeWin extends EventEmitter {
  constructor() {
    super();
    this.sent = [];
    this.dead = false;
    this.webContents = Object.assign(new EventEmitter(), { send: (ch, m) => this.sent.push([ch, m]) });
    wins.push(this);
  }
  loadFile() { return loadGate || Promise.resolve(); }
  isDestroyed() { return this.dead; }
  destroy() { this.dead = true; this.emit('closed'); }
}
const ipc = new EventEmitter();
const load = Module._load;
Module._load = function (id, ...args) {
  if (id === 'electron') return { BrowserWindow: FakeWin, ipcMain: ipc };
  return load.call(this, id, ...args);
};
const { Audio } = require('../audio.js');
Module._load = load;

const tick = () => new Promise((r) => setImmediate(r));
const deferred = () => { let resolve; const promise = new Promise((r) => (resolve = r)); return { promise, resolve }; };

function fixture() {
  const server = new EventEmitter();
  server.current = { deviceId: 'peer', ice: null };
  server.out = [];
  server.sendToClient = (m) => server.out.push(m);
  const stream = new EventEmitter();
  stream.audio = { on: false };
  const released = [];
  const acquire = deferred();
  const hub = { error: 'no capture', released, acquire: () => acquire.promise, release: (n) => released.push(n), applyMute: () => {} };
  const settings = { audio: { send: true, receive: true, muteLocal: false, volume: 1, routes: {} } };
  const a = new Audio({ server, hub, stream, getSettings: () => settings });
  return { a, server, settings, acquire, released };
}

(async () => {
  // This Mac's sound: the person turns Send off while the capture is starting.
  {
    const { a, server, settings, acquire, released } = fixture();
    server.emit('client');
    server.emit('t:audio.policy', { accept: true }, server.current);
    await tick(); // the window loaded, the capture is pending
    settings.audio.send = false;
    a.applySettings();
    const win = wins[wins.length - 1];
    assert.ok(win.sent.some(([ch]) => ch === 'send-stop'), 'the stop went out while it started');
    acquire.resolve(true);
    await tick();
    assert.ok(!win.sent.some(([ch]) => ch === 'send-start'), 'no microphone after the switch went off');
    assert.deepStrictEqual(released, ['audio'], 'the capture it took is released');
    clearTimeout(a.dropTimer);
  }

  // The capture then fails: the abandoned start does not come back as an error "sending".
  {
    const { a, server, settings, acquire } = fixture();
    server.emit('client');
    server.emit('t:audio.policy', { accept: true }, server.current);
    await tick();
    settings.audio.send = false;
    a.applySettings();
    acquire.resolve(false);
    await tick();
    assert.strictEqual(a.sending, null, 'no sending state for an abandoned start');
    clearTimeout(a.dropTimer);
  }

  // The other computer's sound: Receive goes off while the window for its offer is loading.
  {
    const gate = deferred();
    loadGate = gate.promise;
    const { a, server, settings } = fixture();
    settings.audio.send = false;
    server.emit('client');
    server.emit('t:audio.offer', { dir: 'w2m', session: 7, sdp: 'x' }, server.current);
    settings.audio.receive = false;
    a.applySettings();
    const win = wins[wins.length - 1];
    gate.resolve();
    loadGate = null;
    await tick();
    assert.ok(!win.sent.some(([ch]) => ch === 'recv'), 'nothing plays after Receive went off');
    assert.strictEqual(a.receiving, null);
    clearTimeout(a.dropTimer);
  }

  console.log('audio-start-race: passed');
})().catch((e) => { console.error(e); process.exit(1); });
