// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// What the Mac app does with no device connected, the window closed and every feature off: the
// repeating timers counted over 60 simulated seconds, and the work their runs do (processes
// started, files read, sockets opened). It loads the real main-process modules with made-up
// storage and a fake clock. It counts work, NOT battery or CPU time.
//   Run: node mac/dev/idle-work.js
//   Another tree: IDLE_ROOT=/path/to/checkout node mac/dev/idle-work.js
//   Longer: IDLE_SECONDS=300 node mac/dev/idle-work.js
'use strict';

const path = require('path');
const fs = require('fs');
const net = require('net');
const cp = require('child_process');
const { EventEmitter } = require('events');

const ROOT = path.resolve(process.env.IDLE_ROOT || path.join(__dirname, '..', '..'));
const SECONDS = Math.max(1, Number(process.env.IDLE_SECONDS) || 60);
const realSetImmediate = setImmediate;
const realNow = Date.now;

// ---- the fake clock: the modules schedule on these globals ----
let now = 1710000000000;
let seq = 0;
const timers = new Map();
global.setInterval = (fn, ms) => {
  const id = ++seq;
  const every = Math.max(1, Math.round(ms) || 1);
  timers.set(id, { fn, every, at: now + every, repeat: true });
  return id;
};
global.setTimeout = (fn, ms, ...args) => {
  const id = ++seq;
  const wait = Math.max(1, Math.round(ms) || 1);
  timers.set(id, { fn: () => fn(...args), every: wait, at: now + wait, repeat: false });
  return id;
};
global.clearInterval = global.clearTimeout = (id) => { timers.delete(id); };
Date.now = () => now;

const counts = { runs: {}, processes: 0, files: 0, sockets: 0, throws: [] };
let label = '';

// Runs everything due at this instant, in due order.
function fireDue() {
  for (let n = 0; n < 100000; n++) {
    let first = null;
    for (const [id, t] of timers) if (t.at <= now && (!first || t.at < first[1].at)) first = [id, t];
    if (!first) return;
    const [id, t] = first;
    if (t.repeat) t.at += t.every;
    else timers.delete(id);
    counts.runs[label] = (counts.runs[label] || 0) + 1;
    try { t.fn(); } catch (e) { counts.throws.push(`${label}: ${e && e.message}`); }
  }
}

async function advance(ms) {
  for (let i = 0; i < ms; i++) {
    now += 1;
    fireDue();
    if (i % 250 === 0) await new Promise((r) => realSetImmediate(r)); // promise continuations, as a real turn would
  }
  await new Promise((r) => realSetImmediate(r));
}

// ---- what the runs do ----
function instrument() {
  const saved = { execFile: cp.execFile, connect: net.connect, readFileSync: fs.readFileSync, statSync: fs.statSync, readdirSync: fs.readdirSync };
  cp.execFile = (file, args, opts, cb) => {
    counts.processes++;
    const done = typeof opts === 'function' ? opts : cb;
    realSetImmediate(() => done && done(null, '', ''));
    return { on() {}, kill() {} };
  };
  net.connect = () => {
    counts.sockets++;
    const s = new EventEmitter();
    Object.assign(s, { destroy() {}, write: () => true, end() {}, setTimeout() {} });
    process.nextTick(() => s.emit('error', new Error('ECONNREFUSED')));
    return s;
  };
  for (const f of ['readFileSync', 'statSync', 'readdirSync']) fs[f] = (...a) => { counts.files++; return saved[f](...a); };
  return () => {
    cp.execFile = saved.execFile;
    net.connect = saved.connect;
    for (const f of ['readFileSync', 'statSync', 'readdirSync']) fs[f] = saved[f];
  };
}

// ---- the modules ----
function settingsObj() {
  return {
    kvm: { pcSide: 'right', mouse: true, keyboard: true, driveOther: true, beDriven: true, linked: true, linkedBy: {}, resistancePx: 120, speed: 1, reverseScroll: false, gestures: true, hotkeySwitch: false, portalsOn: false },
    keys: { swapCtrlCmd: true, hotkey: 'AltRight', lockKeys: [] },
    phone: {}, layout: null, audio: {}, terminal: { allowPc: false }, clipboard: { enabled: true, send: true, receive: true },
  };
}

const SCENARIOS = [
  {
    name: 'mesh-kvm at home',
    load: () => require(path.join(ROOT, 'mac/mesh/kvm.js')),
    make: ({ Kvm }) => {
      const bus = new EventEmitter();
      bus.onPeer = () => {};
      const hub = Object.assign(new EventEmitter(), { bus, sessions: new Map(), selectedId: null, device: { id: 'me', name: 'This Mac' }, setBusy() {}, setInputPeer() {} });
      const helper = Object.assign(new EventEmitter(), { running: false, send() {}, request: () => Promise.resolve({}) });
      const drop = Object.assign(new EventEmitter(), { dragIn: {} });
      const settings = settingsObj();
      return new Kvm({ hub, layoutSync: {}, helper, getSettings: () => settings, clipboard: {}, input: {}, drop, fileSend: new EventEmitter() });
    },
  },
  {
    name: 'terminal, no device, feature off',
    load: () => require(path.join(ROOT, 'mac/terminal.js')),
    make: ({ Terminal }) => {
      const server = Object.assign(new EventEmitter(), { current: null, send() {} });
      return new Terminal(server, () => settingsObj());
    },
  },
  {
    name: 'mesh clip queue, no device',
    load: () => require(path.join(ROOT, 'shared/clipqueue.js')),
    make: ({ MeshClipQueue }) => {
      const clip = {
        cfg: { enabled: true, send: true, receive: true, queue: true, maxKB: 256 },
        bus: { connectedIds: () => [], send: () => true },
        lastSync: { received: null }, onChange() {},
        _readText: async () => '', _remember() {}, clipboard: { writeText() {} },
      };
      return new MeshClipQueue(clip);
    },
  },
  {
    name: 'wired (USB) poll, no phone',
    load: () => ({ usbadb: require(path.join(ROOT, 'shared/usbadb.js')), ...require(path.join(ROOT, 'mac/wired.js')) }),
    make: ({ usbadb, Wired }) => {
      const helper = Object.assign(new EventEmitter(), { proc: null, request: () => Promise.resolve({ present: false }) });
      usbadb.watch(helper);
      helper.emit('ready'); // the helper watches USB: no ioreg except the 30 s check
      const adb = Object.assign(new EventEmitter(), { available: true, devices: async () => [], track: null });
      const raw = Object.assign(new EventEmitter(), { current: null, https: {}, netemIceFor: () => null });
      return new Wired({ adb, raw, peer: new EventEmitter(), getId: () => 'me', getName: () => 'This Mac' });
    },
  },
];

(async () => {
  const out = [];
  for (const s of SCENARIOS) {
    timers.clear();
    label = s.name;
    const restore = instrument(); // before the load: a module may keep the function it requires
    const mod = s.load();
    const p0 = counts.processes, f0 = counts.files, k0 = counts.sockets, r0 = counts.runs[label] || 0;
    s.make(mod);
    await advance(SECONDS * 1000);
    restore();
    out.push({ name: s.name, timerRuns: (counts.runs[label] || 0) - r0, processes: counts.processes - p0, files: counts.files - f0, sockets: counts.sockets - k0 });
  }
  Date.now = realNow;
  console.log(`idle work, ${SECONDS} simulated seconds (root ${ROOT})`);
  console.log('scenario                          timer runs  processes  files  sockets');
  for (const r of out) console.log(`${r.name.padEnd(34)}${String(r.timerRuns).padStart(9)}${String(r.processes).padStart(11)}${String(r.files).padStart(7)}${String(r.sockets).padStart(9)}`);
  console.log('runs counts each repeating timer\'s fires; processes/files/sockets count what they did. Not battery or CPU time.');
  if (counts.throws.length) {
    console.log('throws:');
    for (const t of counts.throws.slice(0, 10)) console.log('  ' + t);
  }
})();
