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
//   - rows built (replaceChildren of the list) and DOM nodes created,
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
const VARIANTS = String(process.env.BENCH_UI || REPO_UI).split(',')
  .map((p) => p.trim()).filter(Boolean)
  .map((p) => ({ file: path.isAbsolute(p) ? p : path.resolve(ROOT, p) }))
  .map((v) => ({ ...v, label: path.basename(path.dirname(v.file)) + '/' + path.basename(v.file) }));
const JSON_OUT = !!process.env.BENCH_JSON;

let nodesMade = 0;
let listWrites = 0;
let rowsBuilt = 0;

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
    if (this.tag === 'div' && this.className === 'history tl-list') rowsBuilt++;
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
    let ms = 0;
    const cpu0 = process.cpuUsage();
    for (let i = 0; i < PUSHES; i++) {
      if (advanceClock) now += STEP_MS;
      // What the window really gets: a fresh structured clone of the state on every push.
      const push = structuredClone(s);
      const t0 = process.hrtime.bigint();
      render(push);
      ms += Number(process.hrtime.bigint() - t0) / 1e6;
    }
    const cpu = process.cpuUsage(cpu0);
    return { ms, cpuMs: (cpu.user + cpu.system) / 1000, writes: listWrites - startWrites, rows: rowsBuilt - startRows, nodes: nodesMade - startNodes };
  } finally {
    Date.now = realNow;
  }
}

const fmt = (r) => `${r.ms.toFixed(1)} ms wall · ${r.cpuMs.toFixed(1)} ms CPU · ${r.writes} list rebuilds (${r.rows} rows) · ${r.nodes} nodes created`;
// Several runs: a single run's ms swings with the JIT and GC; the rebuild and node counts do not.
// CPU time is reported beside wall time because a loaded machine stretches wall time, not CPU.
function median(runs) {
  const pick = (k) => { const v = runs.map((r) => r[k]).sort((a, b) => a - b); return v[Math.floor(v.length / 2)]; };
  const r = runs[0];
  return { ms: pick('ms'), cpuMs: pick('cpuMs'), writes: r.writes, rows: r.rows, nodes: r.nodes };
}
const REPS = Math.max(1, Number(process.env.BENCH_REPS) || 5);
const MODES = [{ name: 'advancing', advanceClock: true }, { name: 'frozen', advanceClock: false }];
// Interleave every render and mode inside each round, rotating the order, so machine drift and
// the JIT warm-up land on all variants alike instead of on whichever ran first.
const samples = new Map();
for (const v of VARIANTS) for (const m of MODES) samples.set(v.label + ' ' + m.name, []);
for (let r = 0; r < REPS; r++) {
  const rot = (arr, k) => arr.map((_, i) => arr[(i + k) % arr.length]);
  const variants = rot(VARIANTS, r);
  const modes = rot(MODES, r);
  for (const m of modes) for (const v of variants) samples.get(v.label + ' ' + m.name).push(run({ advanceClock: m.advanceClock, uiFile: v.file }));
}
if (JSON_OUT) {
  for (const v of VARIANTS) for (const m of MODES) {
    const runs = samples.get(v.label + ' ' + m.name);
    const stat = (k) => { const a = runs.map((r) => r[k]).sort((x, y) => x - y); return { median: a[Math.floor(a.length / 2)], min: a[0], max: a[a.length - 1] }; };
    const wall = stat('ms'), cpu = stat('cpuMs');
    console.log(JSON.stringify({ variant: v.label, mode: m.name, pushes: PUSHES, notifs: NOTIFS, total: TOTAL, reps: REPS,
      ms: wall.median, perPush: wall.median / PUSHES, min: wall.min, max: wall.max,
      cpuMs: cpu.median, cpuPerPush: cpu.median / PUSHES, cpuMin: cpu.min, cpuMax: cpu.max,
      writes: runs[0].writes, rows: runs[0].rows, nodes: runs[0].nodes }));
  }
} else {
  console.log(`${PUSHES} unchanged pushes (${PER_SECOND}/s for ${SECONDS}s), ${NOTIFS} notifications of ${TOTAL} items, ${Math.min(TOTAL, 400)} shown, median of ${REPS} interleaved rounds:`);
  for (const m of MODES) {
    console.log(`  clock ${m.name}:`);
    for (const v of VARIANTS) {
      const runs = samples.get(v.label + ' ' + m.name);
      const range = (k) => { const a = runs.map((r) => r[k]).sort((x, y) => x - y); return `${a[0].toFixed(1)}–${a[a.length - 1].toFixed(1)}`; };
      const med = median(runs);
      console.log(`    ${v.label.padEnd(28)} ${fmt(med)} · ${(med.ms / PUSHES).toFixed(3)} ms/push · wall range ${range('ms')} · CPU range ${range('cpuMs')}`);
    }
  }
}
