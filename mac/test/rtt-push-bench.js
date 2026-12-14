// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A benchmark, not part of the test run: the 1 Hz ping push on the main loop.
//   node mac/test/rtt-push-bench.js [seconds]
//
// Before: every ping rebuilt the state and sent it, so the main process cloned the whole
// state (Electron's IPC structured clone, faked here with structuredClone) and the window
// rendered a page (faked with the O(n) signatures a page rebuild makes). After: the ping
// numbers alone go (mac/rtt-send.js) and only the texts showing them are repainted.
//
// The input latency proxy is the real pointer sum shared/kvm-moves.js: a pointer move is
// added at the start of each push, so it waits for the push to finish before its send runs
// on the next turn of the loop. That wait is the worst case a pointer feels, and it is
// measured, not estimated. The state is synthetic (a phone-connected window with long
// lists, message threads and app icons), so absolute numbers are a proxy; the before/after
// difference is what this shows. Each phase runs several times and the median is printed,
// since one run's tail is mostly garbage collection.
'use strict';

const { RttSend } = require('../rtt-send.js');
const { KvmMoves } = require('../../shared/kvm-moves.js');

const now = () => performance.now();
const args = process.argv.slice(2);
const SECONDS = Math.max(2, Number(args.find((a) => /^\d+$/.test(a))) || 4);
const RUNS = 5;

function makeState() {
  const icon = 'data:image/png;base64,' + 'A'.repeat(4096);
  const text = 'A notification or message body, the kind the window shows in a list. '.repeat(3);
  return {
    macName: 'Alex’s MacBook Pro', macId: 'mac-1', fp: 'f'.repeat(64),
    addresses: ['192.168.1.5'], discovery: { on: true, error: null }, found: [],
    pairing: null, paired: Array.from({ length: 12 }, (_, i) => ({ id: `dev-${i}`, name: `Device ${i}`, pairedAt: 1700000000000 + i, lastSeen: 1700000000000 + i })),
    client: { id: 'phone-1', name: 'Pixel', os: 'android', role: 'guest', address: '192.168.1.9', rttMs: 12, transport: 'ip' },
    input: { where: 'home', message: '', tapError: null },
    phone: { connected: { id: 'phone-1', name: 'Pixel', os: 'android', rttMs: 12 }, nearby: [], info: { battery: 80, charging: false }, apps: Array.from({ length: 80 }, (_, i) => ({ id: `pkg.${i}`, name: `App ${i}`, icon })) },
    messages: Array.from({ length: 240 }, (_, i) => ({ id: `m-${i}`, thread: `t-${i % 40}`, text, at: 1700000000000 + i, from: i % 2 ? 'phone' : 'mac' })),
    notifs: { history: Array.from({ length: 120 }, (_, i) => ({ id: `n-${i}`, app: `App ${i % 20}`, title: `Title ${i}`, text, at: 1700000000000 + i })) },
    files: { received: Array.from({ length: 200 }, (_, i) => ({ id: `f-${i}`, name: `file-${i}.jpg`, size: 100000 + i, at: 1700000000000 + i })), send: [] },
    clipboard: { enabled: true, history: Array.from({ length: 150 }, (_, i) => ({ dir: i % 2 ? 'in' : 'out', at: 1700000000000 + i, size: 200, text })) },
    apps: { windows: Array.from({ length: 40 }, (_, i) => ({ wid: i, id: `pkg.${i}`, title: `Window ${i}`, live: true })) },
    sharing: { on: true, displays: [{ id: 1, label: 'Color LCD', width: 1728, height: 1117, pixelWidth: 3456, pixelHeight: 2234 }], targetId: 1 },
    stream: { status: 'live', width: 1728, height: 1117, fps: 60, mbps: 12, codec: 'h264', decoder: 'videotoolbox (hw)' },
    settings: Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`key${i}`, { on: true, value: `value ${i}`, list: [1, 2, 3] }])),
    look: { accent: '#3b82f6', dark: true },
  };
}

// The renderer work one state push does beyond updating values: the O(n) page signatures
// (e.g. every message serialized) and a walk of every top-level view.
function render(s) {
  let n = 0;
  for (const k of Object.keys(s)) {
    const v = s[k];
    if (v && typeof v === 'object') n += JSON.stringify(v).length;
  }
  return n;
}

const pct = (a, p) => {
  if (!a.length) return 0;
  const v = [...a].sort((x, y) => x - y);
  return v[Math.min(v.length - 1, Math.floor((p / 100) * v.length))];
};
const median = (a) => pct(a, 50);
const mean = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0);

async function phase(mode, state) {
  const waits = [];
  const workMs = [];
  let pendingAt = 0;
  const probe = new KvmMoves({ send: () => waits.push(now() - pendingAt) });
  let fulls = 0;
  let patches = 0;
  const rtt = new RttSend(() => { patches++; });
  const t0 = now();
  let n = 0;
  const work = () => {
    pendingAt = now();
    probe.add(1, 0); // a pointer move arriving in the push's turn: it goes on the next one
    const a = now();
    if (mode === 'before') {
      render(structuredClone(state)); // the IPC clone then the page render
      fulls++;
    } else {
      rtt.push(10 + (n++ % 40), null); // a ping that changed
    }
    workMs.push(now() - a);
  };
  work(); // the first second's push, so N seconds hold N pushes
  const tick = setInterval(work, 1000);
  await new Promise((r) => setTimeout(r, SECONDS * 1000));
  clearInterval(tick);
  await new Promise((r) => setImmediate(r));
  const seconds = (now() - t0) / 1000;
  return { mode, fulls: fulls / seconds, patches: patches / seconds, p50: pct(waits, 50), p99: pct(waits, 99), max: Math.max(0, ...waits), workP99: pct(workMs, 99) };
}

(async () => {
  const state = makeState();
  const kb = Math.round(JSON.stringify(state).length / 1024);
  const runs = { before: [], after: [] };
  for (let i = 0; i < RUNS; i++) {
    runs.before.push(await phase('before', state));
    runs.after.push(await phase('after', state));
  }
  console.log(`rtt-push-bench: ${RUNS} × ${SECONDS} s per phase, state ~${kb} KB, median of the runs`);
  console.log('mode    full pushes/s  rtt patches/s  push p99 (ms)  pointer wait p50 / p99 / max (ms)');
  for (const mode of ['before', 'after']) {
    const r = runs[mode];
    console.log(`${mode.padEnd(7)} ${mean(r.map((x) => x.fulls)).toFixed(2).padStart(14)} ${mean(r.map((x) => x.patches)).toFixed(2).padStart(14)} ${median(r.map((x) => x.workP99)).toFixed(2).padStart(14)}   ${median(r.map((x) => x.p50)).toFixed(2)} / ${median(r.map((x) => x.p99)).toFixed(2)} / ${median(r.map((x) => x.max)).toFixed(2)}`);
  }
})();
