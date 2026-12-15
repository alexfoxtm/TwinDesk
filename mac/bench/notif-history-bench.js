// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A benchmark, not part of the test run: the Activity page (shared/ui-timeline.js), where
// the Mac lists notification history beside clipboard, files and calls.
//   node mac/bench/notif-history-bench.js [pushed-per-second] [seconds]
//
// Synthetic long multi-device history: hundreds of notifications from several devices,
// and the matching clipboard/file/call rows, all already in the window's state. Nothing here
// reads real notifications, the OS database, or a device.
//
// Per unchanged state push it measures what paint() repeats:
//   - normalization (TL.build over the whole state) and filtering (counts + filter),
//   - list rebuilds (replaceChildren) with their rows, individual row replacements
//     (replaceChild), and DOM nodes created,
//   - the time in the push (a fake DOM: node creation is cheaper than Chromium's, so the
//     node count is the honest part and the ms is a lower bound).
// It runs the same pushes once with the clock advancing (the real 15 s bucket) and once
// frozen, so the repeated work that only the clock causes is visible.
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '../..');
const PER_SECOND = Math.max(1, Number(process.argv[2]) || 10);
const SECONDS = Math.max(1, Number(process.argv[3]) || 90);
const PUSHES = PER_SECOND * SECONDS;
const STEP_MS = 1000 / PER_SECOND;

// Repeatable comparison mode. Each variable has a default that reproduces the long history
// above; the small state is 50 notifications and 350 items in all.
//   BENCH_UI=base/ui-timeline.js,sync/ui-timeline.js   interleave these renders (repo-relative or absolute)
//   BENCH_NOTIFS=50 BENCH_TOTAL=350                    the synthetic state's size
//   BENCH_REPS=5                                       rounds; every round runs each mode and render once
//   BENCH_JSON=1                                       machine-readable output, one object per line
const num = (v, d) => (Number.isFinite(Number(v)) && v !== '' && v != null ? Math.max(1, Math.floor(Number(v))) : d);
const NOTIFS = num(process.env.BENCH_NOTIFS, 300);
const TOTAL = Math.max(NOTIFS, num(process.env.BENCH_TOTAL, 600));
const REPO_UI = path.join(ROOT, 'shared/ui-timeline.js');
// One entry per unique full path: a path listed twice is one variant, and two renders that share
// a basename (two shared/ui-timeline.js) stay separate groups instead of overwriting each other.
const FILES = [...new Set(String(process.env.BENCH_UI || REPO_UI).split(',')
  .map((p) => p.trim()).filter(Boolean)
  .map((p) => path.resolve(ROOT, p)))];
// Display only: the shortest trailing path segments that are unique among the variants.
const labelOf = (file, i) => {
  const parts = file.split(path.sep);
  let n = 2;
  while (n < parts.length && FILES.some((g, j) => j !== i && g.split(path.sep).slice(-n).join(path.sep) === parts.slice(-n).join(path.sep))) n++;
  return parts.slice(-n).join(path.sep);
};
const VARIANTS = FILES.map((file, i) => ({ file, label: labelOf(file, i) }));
const JSON_OUT = !!process.env.BENCH_JSON;

let nodesMade = 0;
let listWrites = 0; // replaceChildren on the list: a full rebuild
let rowsBuilt = 0; // rows written by such a rebuild
let rowsReplaced = 0; // replaceChild on the list: one row replaced in place

class El {
  constructor(tag, props = {}, children = []) {
    nodesMade++;
    this.tag = tag;
    this.children = [];
    this.attrs = {};
    this.hidden = false;
    this.disabled = false;
    this._text = '';
    this.className = '';
    this.classList = { toggle: () => {}, add: () => {}, remove: () => {}, contains: () => false };
    for (const [k, v] of Object.entries(props || {})) {
      if (k === 'class') this.className = v;
      else if (k === 'text') this.textContent = v;
      else if (k === 'attrs') for (const [a, av] of Object.entries(v)) this.attrs[a] = String(av);
      else this[k] = v;
    }
    this.append(...[].concat(children || []));
  }
  set textContent(v) { this._text = v == null ? '' : String(v); this.children = []; }
  get textContent() { return this._text + this.children.map((c) => (typeof c === 'string' ? c : c.textContent)).join(''); }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  append(...items) { for (const c of items) if (c != null && c !== false) this.children.push(c); }
  replaceChild(next, old) {
    const i = this.children.indexOf(old);
    if (i < 0) return old;
    this.children[i] = next;
    if (this.tag === 'div' && this.className === 'history tl-list') rowsReplaced++;
    return old;
  }
  replaceChildren(...items) {
    if (this.tag === 'div' && this.className === 'history tl-list') {
      listWrites++;
      rowsBuilt += items.filter((c) => c != null && c !== false).length;
    }
    this.children = items.filter((c) => c != null && c !== false);
  }
  addEventListener() {}
  focus() {}
}

const el = (tag, props, children) => new El(tag, props, children);

function harness(uiFile) {
  const UI = {
    el, state: null, tabs: [],
    tab(v) { UI.tabs.push(v); },
    icon: () => el('svg'),
    card(_t, rows) { return el('div', {}, rows); },
    button(label, onClick, cls) { const b = el('button', { class: cls || '', text: label }); b.onclick = onClick; return b; },
    ago: (ts) => 'ago ' + Math.round((Date.now() - ts) / 1000),
  };
  const I18n = { t: (s, v) => (v && v.count != null ? String(s).replace('{count}', v.count) : s) };
  const sandbox = { UI, I18n, window: {}, navigator: { platform: 'MacIntel' }, Date, JSON, Math, console };
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'shared/timeline.js'), 'utf8')
    + '\n' + fs.readFileSync(uiFile, 'utf8'), sandbox, { filename: uiFile });
  const page = { isConnected: true, hidden: false, offsetParent: {} };
  const body = el('div');
  const render = UI.tabs[0].build(body, page);
  return { render };
}

// Long multi-device state: several devices' notifications, plus the other kinds Activity lists.
// The non-notification rows keep the bench's 180/80/40 split, scaled to fill TOTAL - NOTIFS.
function makeState() {
  const devices = ['phone-pixel', 'phone-galaxy', 'ipad-mini', 'macbook', 'linux-desk'];
  const text = 'A notification body, the kind the window shows in a long list. '.repeat(2).trim();
  const other = Math.max(0, TOTAL - NOTIFS);
  const clipCount = Math.round(other * 0.6);
  const fileCount = Math.round(other * (80 / 300));
  const callCount = other - clipCount - fileCount;
  const notifs = [];
  for (let i = 0; i < NOTIFS; i++) {
    const app = ['Messages', 'Mail', 'Slack', 'WhatsApp', 'Signal'][i % 5];
    notifs.push({
      id: `notif-${i}`, at: 1700000000000 - i * 30000,
      from: devices[i % devices.length], on: devices[i % devices.length],
      app, appName: app, title: `${app} title ${i}`, body: text,
      copySession: i % 3 ? `session-${i}` : undefined,
    });
  }
  const clipboard = [];
  for (let i = 0; i < clipCount; i++) clipboard.push({ at: 1700000000000 - i * 20000, historyId: 1000 + i, dir: i % 2 ? 'in' : 'out', text: `Clip ${i} ${text}` });
  const files = { recent: [], sent: [] };
  for (let i = 0; i < fileCount; i++) files.recent.push({ name: `file-${i}.jpg`, path: `/tmp/file-${i}.jpg`, at: 1700000000000 - i * 40000, ok: true });
  const calls = [];
  for (let i = 0; i < callCount; i++) calls.push({ id: `call-${i}`, number: `+1555000${i}`, name: `Caller ${i}`, type: i % 2 ? 'missed' : 'out', at: 1700000000000 - i * 50000 });
  return { history: { save: false }, notifs: { history: notifs }, clipboard: { history: clipboard }, files, calls, hub: { calls: true } };
}

function run({ advanceClock, uiFile }) {
  nodesMade = 0;
  listWrites = 0;
  rowsBuilt = 0;
  rowsReplaced = 0;
  const realNow = Date.now;
  let now = 1700000000000 + 4000000;
  Date.now = () => now; // the frozen run keeps it: only the bucket's own repaint should move it
  try {
    const { render } = harness(uiFile);
    const s = makeState();
    render(s); // first paint
    const startNodes = nodesMade;
    const startWrites = listWrites;
    const startRows = rowsBuilt;
    const startReplaced = rowsReplaced;
    let ms = 0;
    let cloneUs = 0;
    const cpu0 = process.cpuUsage();
    for (let i = 0; i < PUSHES; i++) {
      if (advanceClock) now += STEP_MS;
      // What the window really gets: a fresh structured clone of the state on every push.
      const c0 = process.cpuUsage();
      const push = structuredClone(s);
      const c1 = process.cpuUsage(c0);
      cloneUs += c1.user + c1.system;
      const t0 = process.hrtime.bigint();
      render(push);
      ms += Number(process.hrtime.bigint() - t0) / 1e6;
    }
    const cpu = process.cpuUsage(cpu0);
    const cpuUs = cpu.user + cpu.system;
    // ms is wall around render only. cpuMs is the whole push loop, the clone included;
    // renderCpuMs is that minus the cloned intervals, so the two are never confused.
    return {
      ms,
      cpuMs: cpuUs / 1000,
      renderCpuMs: (cpuUs - cloneUs) / 1000,
      cloneCpuMs: cloneUs / 1000,
      writes: listWrites - startWrites,
      rows: rowsBuilt - startRows,
      replaced: rowsReplaced - startReplaced,
      nodes: nodesMade - startNodes,
    };
  } finally {
    Date.now = realNow;
  }
}

const fmt = (r) => `${r.ms.toFixed(1)} ms wall (render) · ${r.cpuMs.toFixed(1)} ms CPU push (${r.renderCpuMs.toFixed(1)} render + ${r.cloneCpuMs.toFixed(1)} clone) · ${r.writes} list rebuilds (${r.rows} rows) · ${r.replaced} row replacements · ${r.nodes} nodes created`;
// Several runs: a single run's ms swings with the JIT and GC; the rebuild and node counts do not.
// CPU time is reported beside wall time because a loaded machine stretches wall time, not CPU.
const pick = (runs, k) => { const v = runs.map((r) => r[k]).sort((a, b) => a - b); return v[Math.floor(v.length / 2)]; };
// Every field, the counters included, is its own median: one early run's counts must not
// stand for the group when the reps disagree (countsStable says whether they did).
function median(runs) {
  return { ms: pick(runs, 'ms'), cpuMs: pick(runs, 'cpuMs'), renderCpuMs: pick(runs, 'renderCpuMs'), cloneCpuMs: pick(runs, 'cloneCpuMs'),
    writes: pick(runs, 'writes'), rows: pick(runs, 'rows'), replaced: pick(runs, 'replaced'), nodes: pick(runs, 'nodes') };
}
const REPS = Math.max(1, Number(process.env.BENCH_REPS) || 5);
const MODES = [{ name: 'advancing', advanceClock: true }, { name: 'frozen', advanceClock: false }];
// Interleave every render and mode inside each round, rotating the order, so machine drift and
// the JIT warm-up land on all variants alike instead of on whichever ran first.
// Groups are keyed by the full path, never by the display label: one label for two files would
// merge their runs, and with BENCH_REPS=1 each group would silently lose half its samples.
const groupKey = (v, m) => v.file + '\0' + m.name;
const samples = new Map();
for (const v of VARIANTS) for (const m of MODES) samples.set(groupKey(v, m), []);
for (let r = 0; r < REPS; r++) {
  const rot = (arr, k) => arr.map((_, i) => arr[(i + k) % arr.length]);
  const variants = rot(VARIANTS, r);
  const modes = rot(MODES, r);
  for (const m of modes) for (const v of variants) samples.get(groupKey(v, m)).push(run({ advanceClock: m.advanceClock, uiFile: v.file }));
}
if (JSON_OUT) {
  for (const v of VARIANTS) for (const m of MODES) {
    const runs = samples.get(groupKey(v, m));
    const stat = (k) => { const a = runs.map((r) => r[k]).sort((x, y) => x - y); return { median: a[Math.floor(a.length / 2)], min: a[0], max: a[a.length - 1] }; };
    const wall = stat('ms'), cpu = stat('cpuMs'), renderCpu = stat('renderCpuMs'), cloneCpu = stat('cloneCpuMs');
    const stable = ['writes', 'rows', 'replaced', 'nodes'].every((k) => runs.every((r) => r[k] === runs[0][k]));
    console.log(JSON.stringify({ file: v.file, variant: v.label, mode: m.name, pushes: PUSHES, notifs: NOTIFS, total: TOTAL, reps: REPS,
      ms: wall.median, perPush: wall.median / PUSHES, min: wall.min, max: wall.max,
      cpuMs: cpu.median, cpuPerPush: cpu.median / PUSHES, cpuMin: cpu.min, cpuMax: cpu.max,
      renderCpuMs: renderCpu.median, cloneCpuMs: cloneCpu.median,
      writes: pick(runs, 'writes'), rows: pick(runs, 'rows'), replaced: pick(runs, 'replaced'), nodes: pick(runs, 'nodes'), countsStable: stable }));
  }
} else {
  console.log(`${PUSHES} unchanged pushes (${PER_SECOND}/s for ${SECONDS}s), ${NOTIFS} notifications of ${TOTAL} items, ${Math.min(TOTAL, 400)} shown, median of ${REPS} interleaved rounds:`);
  for (const m of MODES) {
    console.log(`  clock ${m.name}:`);
    for (const v of VARIANTS) {
      const runs = samples.get(groupKey(v, m));
      const range = (k) => { const a = runs.map((r) => r[k]).sort((x, y) => x - y); return `${a[0].toFixed(1)}–${a[a.length - 1].toFixed(1)}`; };
      const med = median(runs);
      console.log(`    ${v.label.padEnd(28)} ${fmt(med)} · ${(med.ms / PUSHES).toFixed(3)} ms/push · wall range ${range('ms')} · push CPU range ${range('cpuMs')} · render CPU range ${range('renderCpuMs')}`);
    }
  }
}
