#!/usr/bin/env node
// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
//
// A benchmark, not part of the test run (it lives in mac/bench/, outside mac/test/, which
// CI runs):
//
//   node mac/bench/mirror-present-bench.js [--full] [--json] [--seed N] [--seconds N]
//                                          [--sha <commit>] [--trace <in.json>]
//                                          [--emit-trace <out.json>]
//
// What it compares: how a phone-mirror receiver schedules frames for presentation when
// frames arrive in bursts, on a 60 Hz and a 120 Hz display, under different receiver
// queue bounds. The receiver model follows this tree: a bounded queue measured in frames
// and bytes (android/app/src/main/java/com/twindesk/android/Mirror.kt and PeerScreen.kt use
// MAX_QUEUED = 3 MB, drop the newest frame while dropping and ask the encoder for a sync
// frame, and always keep an "important" keyframe). The schedulers are a FIFO queue (drop
// newest or oldest on overflow) and latest-wins (present the newest frame each vsync and
// discard the stale ones between).
//
// Scope: presentation scheduling, queue bounds and scheduler overhead only. It does not
// compare bitrate adaptation and makes no claim about it. TwinDesk adapts through WebRTC
// (SDP bitrate hints, maxBitrate/maxFramerate, degradationPreference 'maintain-framerate',
// and availableOutgoingBitrate in mac/capture.js), and AirBridge's macOS MirrorSource also
// cuts and raises its bitrate at runtime, so neither side is modelled as lacking ABR.
//
// All input is synthetic and local: a seeded two-state burst process over a capture clock,
// plus a fixed one-way delay with jitter and rare hiccups. There is no device, no socket,
// no build, and no change to the default renderer path. Every scheduling number is
// deterministic for a seed; only the CPU columns are measured, and they are
// machine-dependent.
'use strict';

const fs = require('node:fs');
const path = require('node:path');

const SEED = 20261220;
const SECONDS = 10;
const BITRATE_MBPS = 8;        // Mirror.kt's default bitrate = 8_000_000 bps
const BASE_DELAY_MS = 10;      // synthetic one-way transport delay
const JITTER_MS = 3;
const HICCUP_CHANCE = 0.01;    // a rare encoder/transport stall
const HICCUP_MS = 25;
const KEY_RTT_MS = 15;         // time from a sync request to the requested keyframe arriving
const REPEATS = 3;            // timing runs per scenario; deterministic fields must agree

// ---------------------------------------------------------------------------
// Deterministic helpers

function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function percentile(values, p) {
  if (!values.length) return 0;
  const ordered = [...values].sort((x, y) => x - y);
  return ordered[Math.min(ordered.length - 1, Math.floor((p / 100) * ordered.length))];
}

const round1 = (x) => Math.round(x * 10) / 10;
const round2 = (x) => Math.round(x * 100) / 100;
const round3 = (x) => Math.round(x * 1000) / 1000;

// ---------------------------------------------------------------------------
// Synthetic trace: a bursty capture process.
//
// Two states. A burst emits frames `within` ms apart (an encoder batching several frames
// back to back); an idle gap follows. The mean burst length sets the burstiness, and the
// mean idle gap is chosen so the long-run frame rate is exactly `fps`. A geometric burst
// length keeps the mean right while the actual bursts vary. Transport adds a fixed delay,
// uniform jitter and a rare hiccup; arrivals are then sorted, so jitter can reorder.

function makeTrace({ fps, seconds, seed, burst, bitrateMbps = BITRATE_MBPS }) {
  const rand = mulberry32(seed);
  const frames = [];
  const meanIA = 1000 / fps;
  const within = Math.min(2, meanIA * 0.5);
  const meanBurst = Math.max(1, burst);
  const meanIdle = Math.max(0, meanBurst * meanIA - (meanBurst - 1) * within);
  const frameBytes = (bitrateMbps * 1e6) / 8 / fps;
  const keyEvery = Math.max(1, Math.round(fps)); // about one keyframe per second
  const end = seconds * 1000;

  let capture = 0;
  let seq = 0;
  while (capture < end) {
    let length = 1;
    if (meanBurst > 1) length = 1 + Math.floor(Math.log(1 - rand()) / Math.log(1 - 1 / meanBurst));
    length = Math.min(length, 60);
    for (let i = 0; i < length && capture < end; i++) {
      const key = seq % keyEvery === 0;
      const size = Math.max(1, Math.round(frameBytes * (key ? 4 : 1) * (0.7 + rand() * 0.6)));
      let delay = BASE_DELAY_MS + (rand() * 2 - 1) * JITTER_MS;
      if (rand() < HICCUP_CHANCE) delay += HICCUP_MS;
      frames.push({ seq, key, size, tEncode: capture, tArrive: capture + Math.max(0, delay) });
      seq++;
      capture += within * (0.6 + rand() * 0.8);
    }
    capture += meanIdle * (0.5 + rand());
  }
  frames.sort((a, b) => a.tArrive - b.tArrive || a.seq - b.seq);
  return frames;
}

function loadTrace(file) {
  const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  const list = Array.isArray(raw) ? raw : raw.frames;
  if (!Array.isArray(list)) throw new Error(`${file}: expected a frames array`);
  return list
    .map((f, i) => ({
      seq: Number.isFinite(f.seq) ? f.seq : i,
      key: Boolean(f.key),
      size: Math.max(1, Math.round(Number(f.size) || 16000)),
      tEncode: Number(f.tEncode) || 0,
      tArrive: Number.isFinite(f.tArrive) ? f.tArrive : Number(f.tEncode) || 0,
    }))
    .sort((a, b) => a.tArrive - b.tArrive || a.seq - b.seq);
}

// ---------------------------------------------------------------------------
// The receiver simulation.
//
// One merged timeline of arrivals and vsyncs. Per arrival: enqueue unless the decoder is
// waiting for a keyframe, then enforce the bound. Per vsync: pick the frame to present,
// measure its age, and account for a repeat when nothing new is ready.
//
// A queued frame is decodable only while the reference chain is intact. Losing a frame
// (overflow, or a stale drop in latest-wins) breaks it, so `needKey` turns on and a sync
// frame is requested; the request arrives `KEY_RTT_MS` later, unless a natural keyframe
// gets there first and resets the chain when it is presented.

function simulate(cfg) {
  const {
    trace, refresh, boundFrames = null, boundBytes = null,
    scheduler = 'fifo', dropPolicy = 'newest', keyRttMs = KEY_RTT_MS,
  } = cfg;

  const vsyncMs = 1000 / refresh;
  const keySize = trace.length ? Math.max(1, Math.round(trace[0].size * 4)) : 60000;
  const lastArrival = trace.length ? trace[trace.length - 1].tArrive : 0;
  const end = lastArrival + 400;

  const queue = [];
  let queuedBytes = 0;
  let ai = 0;
  let vsync = 0;

  let needKey = false;
  let pendingKey = Infinity;

  let arrived = 0, presented = 0, overflow = 0, stale = 0, wasted = 0;
  let repeats = 0, idleVsync = 0, vsyncs = 0, keyRequests = 0, keyPresented = 0;
  let queuedMax = 0, queuedMaxBytes = 0, ops = 0;
  const latency = [];
  const vsyncUs = [];
  let last = null;

  const overBound = () =>
    (boundFrames != null && queue.length > boundFrames) ||
    (boundBytes != null && queuedBytes > boundBytes);

  const markHighWater = () => {
    if (queue.length > queuedMax) queuedMax = queue.length;
    if (queuedBytes > queuedMaxBytes) queuedMaxBytes = queuedBytes;
  };

  const requestKey = () => {
    needKey = true;
    if (pendingKey === Infinity) {
      keyRequests++;
      pendingKey = now + keyRttMs;
    }
  };

  // Evicting the oldest frame breaks the chain for everything queued after it, unless a
  // keyframe is still queued to reset it.
  const evictOldest = () => {
    const gone = queue.shift();
    queuedBytes -= gone.size;
    overflow++;
    ops++;
    if (!queue.some((f) => f.key)) requestKey();
  };

  const processArrival = (frame) => {
    arrived++;
    if (needKey && !frame.key) { wasted++; ops++; return; }
    queue.push(frame);
    queuedBytes += frame.size;
    ops++;
    if (overBound()) {
      if (dropPolicy === 'newest' && !frame.key) {
        queue.pop();
        queuedBytes -= frame.size;
        overflow++;
        ops++;
      } else {
        while (overBound() && queue.length) evictOldest();
      }
    }
    markHighWater();
  };

  let now = 0;
  while (vsync <= end) {
    // Every arrival before the next vsync, in order, including a requested keyframe.
    for (;;) {
      const base = ai < trace.length ? trace[ai].tArrive : Infinity;
      const next = Math.min(base, pendingKey);
      if (next > vsync) break;
      now = next;
      if (pendingKey <= base) {
        const at = pendingKey;
        pendingKey = Infinity;
        if (needKey) {
          processArrival({ seq: -1, key: true, size: keySize, tEncode: at - 2, tArrive: at, injected: true });
        }
      } else {
        processArrival(trace[ai++]);
      }
    }

    now = vsync;
    vsyncs++;
    const t0 = process.hrtime.bigint();
    let cand = null;

    if (scheduler === 'latest') {
      if (needKey) {
        // Wait for a keyframe: discard everything queued before the newest one, keep what
        // came after it (it can decode once the key is in), and present the key.
        let at = -1;
        for (let i = queue.length - 1; i >= 0; i--) if (queue[i].key) { at = i; break; }
        if (at >= 0) {
          for (let i = 0; i < at; i++) { queuedBytes -= queue[i].size; stale++; ops++; }
          queue.splice(0, at);
          cand = queue.shift();
          queuedBytes -= cand.size;
          ops++;
        } else {
          while (queue.length) { const gone = queue.shift(); queuedBytes -= gone.size; wasted++; ops++; }
        }
      } else if (queue.length) {
        // Dropping already-decoded frames at presentation is free for the reference
        // chain: the decoder consumed them in order. Only an eviction before decode
        // breaks the chain, so this requests no keyframe.
        cand = queue[queue.length - 1];
        while (queue.length > 1) {
          const gone = queue.shift();
          queuedBytes -= gone.size;
          stale++;
          ops++;
        }
        queue.pop();
        queuedBytes -= cand.size;
        ops++;
      }
    } else {
      while (queue.length) {
        const head = queue[0];
        if (needKey && !head.key) {
          queue.shift();
          queuedBytes -= head.size;
          wasted++;
          ops++;
          continue;
        }
        cand = queue.shift();
        queuedBytes -= cand.size;
        ops++;
        break;
      }
    }

    if (cand) {
      if (cand.key) {
        needKey = false;
        pendingKey = Infinity;
        keyPresented++;
      }
      presented++;
      latency.push(vsync - cand.tEncode);
      last = cand;
    } else if (last) {
      repeats++;
    } else {
      idleVsync++;
    }

    vsyncUs.push(Number(process.hrtime.bigint() - t0) / 1000);
    vsync += vsyncMs;
  }

  const left = queue.length;
  return {
    arrived, presented, overflow, stale, wasted, left,
    repeats, idleVsync, vsyncs, keyRequests, keyPresented,
    queuedMax, queuedMaxBytes, ops,
    latencyP50: round2(percentile(latency, 50)),
    latencyP95: round2(percentile(latency, 95)),
    latencyP99: round2(percentile(latency, 99)),
    latencyMax: round2(latency.length ? Math.max(...latency) : 0),
    repeatPct: round1(vsyncs ? (repeats / vsyncs) * 100 : 0),
    presentedPct: round1(vsyncs ? (presented / vsyncs) * 100 : 0),
    vsyncUsP50: round2(percentile(vsyncUs, 50)),
    vsyncUsP99: round2(percentile(vsyncUs, 99)),
    vsyncUsMax: round2(vsyncUs.length ? Math.max(...vsyncUs) : 0),
  };
}

// The deterministic part of a result, used to check that repeated runs agree.
const DETERMINISTIC = [
  'arrived', 'presented', 'overflow', 'stale', 'wasted', 'left', 'repeats',
  'idleVsync', 'vsyncs', 'keyRequests', 'keyPresented', 'queuedMax',
  'queuedMaxBytes', 'ops', 'latencyP50', 'latencyP95', 'latencyP99', 'latencyMax',
];

function measure(cfg) {
  let first = null;
  const cpuMs = [];
  const p99 = [];
  for (let i = 0; i < REPEATS; i++) {
    const t0 = process.hrtime.bigint();
    const result = simulate(cfg);
    cpuMs.push(Number(process.hrtime.bigint() - t0) / 1e6);
    p99.push(result.vsyncUsP99);
    if (first) {
      for (const key of DETERMINISTIC) {
        if (first[key] !== result[key]) {
          throw new Error(`non-deterministic ${key}: ${first[key]} vs ${result[key]}`);
        }
      }
    } else {
      first = result;
    }
  }
  const median = (a) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];
  return {
    ...first,
    cpuMs: round3(median(cpuMs)),
    cpuUsPerFrame: round3(first.presented ? (median(cpuMs) * 1000) / first.presented : 0),
    vsyncUsP99: round2(median(p99)),
  };
}

// ---------------------------------------------------------------------------
// Matrix and report

const BOUNDS = [
  { name: 'none', frames: null, bytes: null },
  { name: '16f', frames: 16, bytes: null },
  { name: '8f', frames: 8, bytes: null },
  { name: '4f', frames: 4, bytes: null },
  { name: '2f', frames: 2, bytes: null },
  { name: '128KB', frames: null, bytes: 128 * 1024 },
  { name: '3MB', frames: null, bytes: 3 * 1024 * 1024 },
];

const SCHEDULERS = [
  { name: 'fifo-n', scheduler: 'fifo', dropPolicy: 'newest' },
  { name: 'fifo-o', scheduler: 'fifo', dropPolicy: 'oldest' },
  { name: 'latest', scheduler: 'latest', dropPolicy: 'newest' },
];

function buildMatrix({ full, refresh, seconds, seed }) {
  const bursts = [1, 4];
  const bounds = full ? BOUNDS : BOUNDS.filter((b) => ['none', '4f', '2f', '128KB'].includes(b.name));
  const schedulers = SCHEDULERS;
  const sources = [60, 120];
  const displays = refresh ? [refresh] : [60, 120];
  const matrix = [];
  for (const disp of displays) {
    for (const src of sources) {
      for (const burst of bursts) {
        for (const bound of bounds) {
          for (const sched of schedulers) {
            matrix.push({ disp, src, burst, bound, sched, seconds, seed });
          }
        }
      }
    }
  }
  return matrix;
}

function scenarioName(row) {
  return `disp ${String(row.disp).padStart(3)} Hz · src ${String(row.src).padStart(3)} fps · burst ${row.burst} · bound ${row.bound.name.padEnd(4)} · ${row.sched.name}`;
}

function runRow(row, traceCache, external) {
  const key = `${row.src}/${row.burst}/${row.seconds}/${row.seed}/${BITRATE_MBPS}`;
  if (!external && !traceCache.has(key)) {
    traceCache.set(key, makeTrace({ fps: row.src, seconds: row.seconds, seed: row.seed, burst: row.burst }));
  }
  return measure({
    trace: external || traceCache.get(key),
    refresh: row.disp,
    boundFrames: row.bound.frames,
    boundBytes: row.bound.bytes,
    scheduler: row.sched.scheduler,
    dropPolicy: row.sched.dropPolicy,
  });
}

// Invariants every row must satisfy. Throws with the first broken one.
function checkRow(row, r) {
  const where = scenarioName(row);
  const accounted = r.presented + r.overflow + r.stale + r.wasted + r.left;
  if (accounted !== r.arrived) {
    throw new Error(`${where}: ${accounted} accounted != ${r.arrived} arrived`);
  }
  if (row.bound.frames != null && r.queuedMax > row.bound.frames) {
    throw new Error(`${where}: queue ${r.queuedMax} > frame bound ${row.bound.frames}`);
  }
  if (row.bound.bytes != null && r.queuedMaxBytes > row.bound.bytes) {
    throw new Error(`${where}: queue ${r.queuedMaxBytes} B > byte bound ${row.bound.bytes}`);
  }
  if (row.bound.frames == null && row.bound.bytes == null && r.overflow !== 0) {
    throw new Error(`${where}: unbounded queue overflowed ${r.overflow} times`);
  }
  if (r.presented > r.vsyncs) throw new Error(`${where}: presented more than vsyncs`);
  for (const k of ['latencyP50', 'latencyP95', 'latencyP99']) {
    if (!(r[k] >= 0)) throw new Error(`${where}: ${k} is ${r[k]}`);
  }
}

function printTable(rows, results) {
  const header = 'display  source  burst  bound   sched    pres%  lat p50  lat p99  max    repeat%  keyreq  hwq(hwB)      cpu us/f';
  console.log(header);
  console.log('-'.repeat(header.length));
  rows.forEach((row, i) => {
    const r = results[i];
    const hw = `${String(r.queuedMax).padStart(3)}f/${(r.queuedMaxBytes / 1024).toFixed(0).padStart(5)}K`;
    const line = [
      String(row.disp).padStart(4),
      String(row.src).padStart(6),
      String(row.burst).padStart(6),
      row.bound.name.padEnd(6),
      row.sched.name.padEnd(7),
      r.presentedPct.toFixed(1).padStart(6),
      r.latencyP50.toFixed(1).padStart(7),
      r.latencyP99.toFixed(1).padStart(8),
      r.latencyMax.toFixed(0).padStart(5),
      r.repeatPct.toFixed(1).padStart(7),
      String(r.keyRequests).padStart(7),
      hw.padStart(13),
      r.cpuUsPerFrame.toFixed(2).padStart(10),
    ].join(' ');
    console.log(line);
  });
}

function printHighlights(rows, results) {
  const find = (pred) => {
    const i = rows.findIndex(pred);
    return i < 0 ? null : results[i];
  };
  const lines = [];
  const base = (disp, bound, sched) => find((r) => r.disp === disp && r.src === 120 && r.burst === 4 && r.bound.name === bound && r.sched.name === sched);

  const f60 = base(60, '4f', 'fifo-n');
  const f120 = base(120, '4f', 'fifo-n');
  const l120 = base(120, '4f', 'latest');
  const n120 = base(120, 'none', 'latest');
  const b120 = base(120, '128KB', 'latest');

  if (f60 && f120) lines.push(`120 fps source, 4f FIFO bound: p99 latency ${f60.latencyP99} ms at 60 Hz vs ${f120.latencyP99} ms at 120 Hz; queue high-water ${f60.queuedMax}f vs ${f120.queuedMax}f`);
  if (f120 && l120) lines.push(`120 Hz display, 4f bound: FIFO p99 ${f120.latencyP99} ms / ${f120.keyRequests} key requests vs latest-wins ${l120.latencyP99} ms / ${l120.keyRequests}`);
  if (n120 && b120) lines.push(`120 Hz display, latest-wins: unbounded p99 ${n120.latencyP99} ms / hw ${n120.queuedMax}f vs 128KB bound p99 ${b120.latencyP99} ms / ${b120.overflow} overflow drops`);
  if (!lines.length) lines.push('(no highlight rows in this selection)');
  console.log('\nHighlights (synthetic, seed ' + SEED + '):');
  for (const line of lines) console.log('  - ' + line);
}

function parseArgs(argv) {
  const out = { full: false, json: false, seed: SEED, seconds: SECONDS, sha: null, trace: null, emitTrace: null, refresh: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--full') out.full = true;
    else if (a === '--json') out.json = true;
    else if (a === '--seed') out.seed = Number(argv[++i]) || SEED;
    else if (a === '--seconds') out.seconds = Math.max(1, Number(argv[++i]) || SECONDS);
    else if (a === '--sha') out.sha = argv[++i] || null;
    else if (a === '--trace') out.trace = argv[++i];
    else if (a === '--emit-trace') out.emitTrace = argv[++i];
    else if (a === '--refresh') out.refresh = Number(argv[++i]) || null;
    else if (a === '--help' || a === '-h') { out.help = true; }
    else throw new Error(`unknown argument: ${a}`);
  }
  return out;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log('usage: node mac/bench/mirror-present-bench.js [--full] [--json] [--seed N] [--seconds N] [--refresh 60|120] [--sha <commit>] [--trace <in.json>] [--emit-trace <out.json>]');
    return;
  }

  // An external trace replaces the generated one; it is still local and synthetic.
  let external = null;
  if (args.trace) {
    external = loadTrace(args.trace);
    if (args.emitTrace) throw new Error('--trace and --emit-trace are exclusive');
  }

  if (args.emitTrace) {
    const trace = makeTrace({ fps: 120, seconds: args.seconds, seed: args.seed, burst: 4 });
    fs.mkdirSync(path.dirname(path.resolve(args.emitTrace)), { recursive: true });
    fs.writeFileSync(args.emitTrace, JSON.stringify({ synthetic: true, seed: args.seed, fps: 120, burst: 4, frames: trace }, null, 1));
    console.log(`wrote ${trace.length} synthetic frames to ${args.emitTrace}`);
    return;
  }

  const rows = buildMatrix(args);
  const traceCache = new Map();
  const results = [];
  const t0 = process.hrtime.bigint();
  for (const row of rows) {
    const r = runRow(row, traceCache, external);
    checkRow(row, r);
    results.push(r);
  }
  const wallMs = Number(process.hrtime.bigint() - t0) / 1e6;

  if (args.json) {
    console.log(JSON.stringify({
      synthetic: true,
      sha: args.sha,
      seed: args.seed,
      seconds: args.seconds,
      bitrateMbps: BITRATE_MBPS,
      note: 'Scheduling metrics are deterministic for the seed; cpu columns are measured and machine-dependent. Presentation scheduling only, no ABR comparison.',
      wallMs: round1(wallMs),
      rows: rows.map((row, i) => ({
        displayHz: row.disp,
        sourceFps: row.src,
        burst: row.burst,
        bound: row.bound.name,
        boundFrames: row.bound.frames,
        boundBytes: row.bound.bytes,
        scheduler: row.sched.name,
        ...results[i],
      })),
    }, null, 1));
    return;
  }

  console.log('mirror-present-bench — synthetic phone-mirror presentation scheduling');
  console.log(`seed ${args.seed} · ${args.seconds} s per trace · ${BITRATE_MBPS} Mbps source · ${REPEATS} timing runs, median`);
  console.log(`base ${args.sha || '(not given; pass --sha)'} · ${rows.length} scenarios · wall ${round1(wallMs)} ms`);
  console.log('All rows are synthetic (seeded burst process, local). No device, network, build or renderer change.');
  console.log('');
  printTable(rows, results);
  printHighlights(rows, results);
  console.log('\nself-checks: conservation, queue bounds, unbounded overflow, vsync order, determinism across timing runs: ok');
}

main();
