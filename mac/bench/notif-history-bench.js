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

function harness() {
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
    + '\n' + fs.readFileSync(path.join(ROOT, 'shared/ui-timeline.js'), 'utf8'), sandbox, { filename: 'shared/ui-timeline.js' });
  const page = { isConnected: true, hidden: false, offsetParent: {} };
  const body = el('div');
  const render = UI.tabs[0].build(body, page);
  return { render };
}

// Long multi-device state: several devices' notifications, plus the other kinds Activity lists.
function makeState() {
  const devices = ['phone-pixel', 'phone-galaxy', 'ipad-mini', 'macbook', 'linux-desk'];
  const text = 'A notification body, the kind the window shows in a long list. '.repeat(2).trim();
  const notifs = [];
  for (let i = 0; i < 300; i++) {
    const app = ['Messages', 'Mail', 'Slack', 'WhatsApp', 'Signal'][i % 5];
    notifs.push({
      id: `notif-${i}`, at: 1700000000000 - i * 30000,
      from: devices[i % devices.length], on: devices[i % devices.length],
      app, appName: app, title: `${app} title ${i}`, body: text,
      copySession: i % 3 ? `session-${i}` : undefined,
    });
  }
  const clipboard = [];
  for (let i = 0; i < 180; i++) clipboard.push({ at: 1700000000000 - i * 20000, historyId: 1000 + i, dir: i % 2 ? 'in' : 'out', text: `Clip ${i} ${text}` });
  const files = { recent: [], sent: [] };
  for (let i = 0; i < 80; i++) files.recent.push({ name: `file-${i}.jpg`, path: `/tmp/file-${i}.jpg`, at: 1700000000000 - i * 40000, ok: true });
  const calls = [];
  for (let i = 0; i < 40; i++) calls.push({ id: `call-${i}`, number: `+1555000${i}`, name: `Caller ${i}`, type: i % 2 ? 'missed' : 'out', at: 1700000000000 - i * 50000 });
  return { history: { save: false }, notifs: { history: notifs }, clipboard: { history: clipboard }, files, calls, hub: { calls: true } };
}

function run({ advanceClock }) {
  nodesMade = 0;
  listWrites = 0;
  rowsBuilt = 0;
  const realNow = Date.now;
  let now = 1700000000000 + 4000000;
  Date.now = () => now; // the frozen run keeps it: only the bucket's own repaint should move it
  try {
    const { render } = harness();
    const s = makeState();
    render(s); // first paint
    const startNodes = nodesMade;
    const startWrites = listWrites;
    const startRows = rowsBuilt;
    let ms = 0;
    for (let i = 0; i < PUSHES; i++) {
      if (advanceClock) now += STEP_MS;
      // What the window really gets: a fresh structured clone of the state on every push.
      const push = structuredClone(s);
      const t0 = process.hrtime.bigint();
      render(push);
      ms += Number(process.hrtime.bigint() - t0) / 1e6;
    }
    return { ms, writes: listWrites - startWrites, rows: rowsBuilt - startRows, nodes: nodesMade - startNodes };
  } finally {
    Date.now = realNow;
  }
}

const fmt = (r) => `${r.ms.toFixed(1)} ms · ${r.writes} list rebuilds (${r.rows} rows) · ${r.nodes} nodes created`;
// Several runs: a single run's ms swings with the JIT and GC; the rebuild and node counts do not.
function median(runs) {
  const ms = runs.map((r) => r.ms).sort((a, b) => a - b);
  const r = runs[0];
  return { ms: ms[Math.floor(ms.length / 2)], writes: r.writes, rows: r.rows, nodes: r.nodes };
}
const REPS = Math.max(1, Number(process.env.BENCH_REPS) || 5);
const rep = (opts) => median(Array.from({ length: REPS }, () => run(opts)));
const advancing = rep({ advanceClock: true });
const frozen = rep({ advanceClock: false });
console.log(`${PUSHES} unchanged pushes (${PER_SECOND}/s for ${SECONDS}s), 600 multi-device items, 400 shown, median of ${REPS}:`);
console.log(`  clock advancing (the real 15 s bucket):  ${fmt(advancing)}`);
console.log(`  clock frozen:                            ${fmt(frozen)}`);
