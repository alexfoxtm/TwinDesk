// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// mac/audio.js: a switch turned off while a start is still pending wins. The pending start must
// not open the microphone (send-start) after the stop, must not leave the capture acquired, and
// must not bring back a "sending" state when the capture then fails. The same for the other
// computer's sound: an offer still loading its window starts nothing once Receive is off.
// Both directions share one window: while its page loads nothing is sent to it, whoever asked first,
// and a candidate waits for the start of its own direction.
// A send whose connection or capture failed starts again by itself, 2 s to 30 s later; a session that
// moved to another path starts again at once. Send off, or the session gone, ends the wait. A sound
// window whose page did not load counts as a failed start too, and an offer waiting for it is let go.
// Run: node mac/test/audio-start-race.js
'use strict';

const assert = require('assert');
const Module = require('module');
const { EventEmitter } = require('events');

const wins = [];
let loadGate = null; // a promise the next window's loadFile waits on
let failLoads = 0; // this many next loadFile calls reject
class FakeWin extends EventEmitter {
  constructor() {
    super();
    this.sent = [];
    this.dead = false;
    this.webContents = Object.assign(new EventEmitter(), { send: (ch, m) => this.sent.push([ch, m]) });
    wins.push(this);
  }
  loadFile() {
    const gate = loadGate || Promise.resolve();
    return failLoads > 0 ? (failLoads--, gate.then(() => { throw new Error('load failed'); })) : gate;
  }
  isDestroyed() { return this.dead; }
  destroy() { this.dead = true; this.emit('closed'); }
}
const ipc = new EventEmitter();
ipc.setMaxListeners(0); // one Audio per fixture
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

  // Sending opens the window; an offer and its candidate come while the page still loads.
  {
    const gate = deferred();
    loadGate = gate.promise;
    const { a, server, acquire } = fixture();
    server.emit('client');
    server.emit('t:audio.policy', { accept: true }, server.current);
    const win = wins[wins.length - 1];
    const candidate = (n, session = 9) => ({ t: 'audio.ice', dir: 'w2m', session, candidate: n });
    server.emit('t:audio.offer', { dir: 'w2m', session: 8, sdp: 'old' }, server.current);
    server.emit('t:audio.ice', candidate('old', 8), server.current);
    server.emit('t:audio.offer', { dir: 'w2m', session: 9, sdp: 'x' }, server.current);
    server.emit('t:audio.ice', candidate('a'), server.current);
    await tick();
    assert.deepStrictEqual(win.sent, [], 'nothing goes to a page that has no listeners yet');
    assert.strictEqual(wins[wins.length - 1], win, 'one window for both directions');
    gate.resolve();
    loadGate = null;
    await tick();
    server.emit('t:audio.ice', candidate('b'), server.current);
    const recv = win.sent.filter(([ch]) => ch === 'recv' || ch === 'remote');
    assert.deepStrictEqual(recv.map(([ch, m]) => [ch, m.session, m.sdp || m.candidate]),
      [['recv', 9, 'x'], ['remote', 9, 'a'], ['remote', 9, 'b']], 'the start first, then its candidates in order');
    acquire.resolve(true);
    await tick();
    assert.ok(win.sent.some(([ch]) => ch === 'send-start'), 'and this Mac sends');
    clearTimeout(a.dropTimer);
  }

  // A page that could not load is not kept: the next start makes a new window.
  {
    const gate = deferred();
    loadGate = gate.promise.then(() => { throw new Error('load failed'); });
    const { a } = fixture();
    const first = a._ensureWin();
    const win = wins[wins.length - 1];
    gate.resolve();
    await assert.rejects(first, /load failed/);
    loadGate = null;
    await a._ensureWin();
    assert.notStrictEqual(wins[wins.length - 1], win);
    assert.strictEqual(win.dead, true);
    clearTimeout(a.dropTimer);
  }

  // Sending again after a failure, on mock timers.
  const { mock } = require('node:test');
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const sending = async (over = {}) => {
      const f = fixture();
      Object.assign(f.server.current, { transport: 'ip', address: '10.0.0.2' }, over);
      f.server.emit('client');
      f.server.emit('t:audio.policy', { accept: true }, f.server.current);
      await tick();
      f.win = wins[wins.length - 1];
      f.starts = () => f.win.sent.filter(([ch]) => ch === 'send-start').map(([, m]) => m.session);
      f.state = (session, status) => ipc.emit('audio:state', { sender: f.win.webContents }, { dir: 'm2w', session, status });
      f.wait = async (ms) => { mock.timers.tick(ms); await tick(); };
      return f;
    };
    const live = async (over) => {
      const f = await sending(over);
      f.acquire.resolve(true);
      await tick();
      f.state(1, 'connected');
      assert.deepStrictEqual(f.starts(), [1]);
      return f;
    };

    // The connection fails: a new session after 2 s, then 4 s; a live one starts the waits over.
    {
      const { a, server, starts, state, wait, released } = await live();
      server.out.length = 0;
      state(1, 'failed');
      assert.strictEqual(a.sending, null, 'the dead session is stopped');
      assert.deepStrictEqual(released, ['audio']);
      assert.deepStrictEqual(server.out.filter((m) => m.t === 'audio.stop'), [{ t: 'audio.stop', dir: 'm2w' }]);
      a.stream.emit('change');
      await tick();
      await wait(1999);
      assert.deepStrictEqual(starts(), [1], 'not before the wait, whatever else evaluates');
      await wait(1);
      assert.deepStrictEqual(starts(), [1, 2], 'started again by itself');
      state(2, 'failed');
      await wait(2000);
      assert.deepStrictEqual(starts(), [1, 2]);
      await wait(2000);
      assert.deepStrictEqual(starts(), [1, 2, 3], 'the second wait is longer');
      state(3, 'connected');
      state(3, 'error: x');
      await wait(2000);
      assert.deepStrictEqual(starts(), [1, 2, 3, 4], 'after a live session the first wait again');
      state(3, 'failed');
      assert.strictEqual(a.sending.session, 4, 'a late state of an older session does nothing');
    }

    // Send goes off during the wait; then on again: at once.
    {
      const { a, settings, starts, state, wait } = await live();
      state(1, 'failed');
      settings.audio.send = false;
      a.applySettings();
      await tick();
      await wait(60000);
      assert.deepStrictEqual(starts(), [1], 'Send off ends the wait');
      settings.audio.send = true;
      a.applySettings();
      await tick();
      assert.strictEqual(a.sending.session, 2, 'on again: no wait');
    }

    // The session goes during the wait.
    {
      const { a, server, starts, state, wait } = await live();
      state(1, 'failed');
      server.current = null;
      server.emit('closed');
      await wait(60000);
      assert.deepStrictEqual(starts(), [1]);
      assert.strictEqual(a.sending, null);
    }

    // The capture fails, and works the next time.
    {
      const { a, starts, acquire, wait } = await sending();
      acquire.resolve(false);
      await tick();
      assert.strictEqual(a.sending, null);
      a.hub.acquire = async () => true;
      await wait(2000);
      assert.deepStrictEqual(starts(), [2]);
    }

    // The sound window's page does not load: the start is tried again in a new window.
    const unhandled = [];
    const onUnhandled = (e) => unhandled.push(e);
    process.on('unhandledRejection', onUnhandled);
    try {
      {
        failLoads = 1;
        const { a, acquire, win, wait } = await sending();
        acquire.resolve(true);
        await tick();
        assert.deepStrictEqual(unhandled, [], 'the failed load is caught');
        assert.strictEqual(a.sending, null, 'not left starting');
        assert.strictEqual(win.dead, true);
        await wait(1999);
        assert.strictEqual(wins[wins.length - 1], win, 'not before the wait');
        await wait(1);
        const next = wins[wins.length - 1];
        assert.notStrictEqual(next, win, 'a new window');
        assert.deepStrictEqual(next.sent.filter(([ch]) => ch === 'send-start').map(([, m]) => m.session), [2]);
      }
      { // Send off during the wait.
        failLoads = 1;
        const { a, settings, win, wait } = await sending();
        settings.audio.send = false;
        a.applySettings();
        await wait(60000);
        assert.strictEqual(wins[wins.length - 1], win, 'Send off ends the wait');
        assert.strictEqual(a.sending, null);
      }
      { // Send off while it still loads: the failure that comes then schedules nothing.
        const gate = deferred();
        loadGate = gate.promise;
        failLoads = 1;
        const { a, settings, win, wait } = await sending();
        settings.audio.send = false;
        a.applySettings();
        gate.resolve();
        loadGate = null;
        await tick();
        await wait(60000);
        assert.strictEqual(wins[wins.length - 1], win);
        assert.strictEqual(a.retryTimer, null);
      }
      { // An offer waiting for that page: let go; the next offer plays in a new window.
        failLoads = 1;
        const { a, server, settings } = fixture();
        settings.audio.send = false;
        server.emit('client');
        server.emit('t:audio.offer', { dir: 'w2m', session: 7, sdp: 'x' }, server.current);
        await tick();
        assert.strictEqual(a.receiving, null, 'not left connecting');
        server.emit('t:audio.offer', { dir: 'w2m', session: 8, sdp: 'y' }, server.current);
        await tick();
        assert.ok(wins[wins.length - 1].sent.some(([ch, m]) => ch === 'recv' && m.session === 8));
      }
      await tick();
      assert.deepStrictEqual(unhandled, []);
    } finally {
      process.off('unhandledRejection', onUnhandled);
    }

    // The session moves to another path: a new start at once; a fallback socket that went does nothing.
    {
      const { server, starts, state, wait } = await live({ transport: 'ble', address: 'ble' });
      server.emit('transport', server.current);
      await tick();
      assert.deepStrictEqual(starts(), [1], 'the same path');
      Object.assign(server.current, { transport: 'ip', address: '10.0.0.2' });
      server.emit('transport', server.current);
      await tick();
      assert.deepStrictEqual(starts(), [1, 2], 'moved: a new session');
      server.current.address = '10.0.0.3';
      server.emit('transport', server.current);
      await tick();
      assert.deepStrictEqual(starts(), [1, 2, 3], 'another address too');
      state(3, 'failed'); // while it waits, a new path is worth trying now
      server.current.address = '10.0.0.4';
      server.emit('transport', server.current);
      await tick();
      assert.deepStrictEqual(starts(), [1, 2, 3, 4]);
      await wait(60000);
      assert.deepStrictEqual(starts(), [1, 2, 3, 4], 'the wait it replaced does not start another');
    }
  } finally {
    mock.timers.reset();
  }

  console.log('audio-start-race: passed');
})().catch((e) => { console.error(e); process.exit(1); });
