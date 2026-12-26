// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Galaxy viewer's Apps row on the Mac (docs/screen-mesh.md): a short list of real Mac apps
// taken from that viewer's own Deck catalog, and one-tap switching.
//
// Wire (shared/protocol.js SCREEN_APPS, SCREEN_APPS_RESULT, SCREEN_APP_ACTIVATE,
// SCREEN_APP_ACTIVATE_RESULT), JSON at the top level:
//   viewer -> Mac  screen.apps {request, session, viewGen}
//   Mac -> viewer  screen.apps.result {request, session, viewGen, ok, snapshot?, apps?}
//   viewer -> Mac  screen.app.activate {request, session, viewGen, snapshot, handle}
//   Mac -> viewer  screen.app.activate.result {request, session, viewGen, ok}
// session is the capture session of the picture being shown and viewGen the viewed display's
// generation (both from Stream.viewedDisplay). A request that does not match the live pair is
// refused or dropped. Nothing here reads a live Mac on its own: the caller supplies the catalog
// and the one native activation, so every path is testable with fakes.
'use strict';

const crypto = require('crypto');
const { performance } = require('perf_hooks');
const P = require('./protocol.js');

const T = P.T;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const u32 = (v) => Number.isInteger(v) && v >= 0 && v <= 0xffffffff;
const sessionId = (v) => Number.isInteger(v) && v >= 1 && v <= 0xffffffff;
// Monotonic milliseconds: a clock change never extends or revives a request.
const monotonic = () => performance.now();

const LIMITS = {
  apps: 12, // rows in one answer
  iconBytes: 32 * 1024, // one PNG data URL, prefix included
  totalBytes: 384 * 1024, // the whole encoded answer
  pngSide: 128, // each PNG side, before decoding
  listMs: 5000, // one request's whole deadline
  snapshotMs: 10000, // a snapshot may be used this long after its answer
};

// Deck's own caps for the Apps row's source (shared/deck.js): 60 window groups, 60 known apps.
const GROUPS = 60;
// One helper read in flight, and one its deadline abandoned but the helper has not returned yet.
// A dropped or expired request never piles up more than this.
const READS = 2;

const uuid = () => crypto.randomUUID();

function isUuid(v) {
  return typeof v === 'string' && UUID.test(v);
}

// Exactly these own fields, each of the right type. Anything else is not a request.
function only(m, names) {
  if (!m || typeof m !== 'object' || Array.isArray(m)) return false;
  const own = Object.keys(m).filter((k) => k !== 't');
  return own.length === names.length && names.every((n) => own.includes(n));
}

// {request, session, viewGen} or null.
function parseBase(m) {
  if (!m || typeof m !== 'object' || Array.isArray(m)) return null;
  if (!isUuid(m.request) || !sessionId(m.session) || !u32(m.viewGen)) return null;
  return { request: m.request, session: m.session, viewGen: m.viewGen };
}

// screen.apps: the same three fields only.
function parseApps(m) {
  if (!m || m.t !== T.SCREEN_APPS) return null;
  if (!only(m, ['request', 'session', 'viewGen'])) return null;
  return parseBase(m);
}

// screen.app.activate: the three fields plus snapshot and handle, each once.
function parseActivate(m) {
  if (!m || m.t !== T.SCREEN_APP_ACTIVATE) return null;
  if (!only(m, ['request', 'session', 'viewGen', 'snapshot', 'handle'])) return null;
  const b = parseBase(m);
  if (!b) return null;
  if (!isUuid(m.snapshot) || !isUuid(m.handle)) return null;
  return { ...b, snapshot: m.snapshot, handle: m.handle };
}

const echo = (m) => ({ request: m.request, session: m.session, viewGen: m.viewGen });
const refusal = (type, m) => ({ t: type, ...echo(m), ok: false });

// A PNG data URL within the bounds, or null: the prefix, a 1..128 px PNG on each side and at
// most 32 KiB. Checked before anything decodes it.
function png(dataUrl, limit = LIMITS.iconBytes, maxSide = LIMITS.pngSide) {
  if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/png;base64,')) return null;
  if (Buffer.byteLength(dataUrl, 'utf8') > limit) return null;
  let bytes;
  try { bytes = Buffer.from(dataUrl.slice('data:image/png;base64,'.length), 'base64'); } catch (_) { return null; }
  // The base64 is the bytes' own and nothing else (a stray character must not decode to the same).
  if (!bytes.length || bytes.toString('base64') !== dataUrl.slice('data:image/png;base64,'.length)) return null;
  if (bytes.length < 24 || bytes.readUInt32BE(0) !== 0x89504e47 || bytes.readUInt32BE(4) !== 0x0d0a1a0a) return null;
  if (bytes.toString('latin1', 12, 16) !== 'IHDR') return null;
  const w = bytes.readUInt32BE(16), h = bytes.readUInt32BE(20);
  if (w < 1 || h < 1 || w > maxSide || h > maxSide) return null;
  return { bytes: bytes.length, width: w, height: h };
}

// The name a row may show: a plain display name, 1..80 UTF-16 units, no controls.
function plainName(v) {
  if (typeof v !== 'string') return '';
  const s = v.replace(/[\u0000-\u001f\u007f]/g, ' ').trim();
  return s ? s.slice(0, 80) : '';
}

// The catalog rows for one surface, front first, then visible, minimized and dormant saved-set
// or plain-tile apps, capped at LIMITS.apps. `catalog`:
//   {windows: [{bundle, wid, pid, …}], minimized: [{bundle, wid, pid, …}], front: wid,
//    apps: [{id, name, icon}], sets: [{items: [{key, name}]}], tiles: [appId]}
// Only a real bundle id that the Deck's own picker lists is eligible, so no window title, path,
// process id or editable tile label ever becomes an approval. A running row keeps the process id
// of its own window witness (never on the wire): activating it must name the same process again.
function selectRows(catalog, limits) {
  const c = catalog || {};
  const picker = new Map();
  for (const a of (Array.isArray(c.apps) ? c.apps : []).slice(0, 400)) {
    if (!a || typeof a.id !== 'string' || !a.id || picker.has(a.id)) continue;
    const name = plainName(a.name);
    if (!name) continue;
    picker.set(a.id, { name, icon: typeof a.icon === 'string' ? a.icon : '' });
  }
  const front = Number(c.front) || 0;
  // The same groups Deck's window space builds, in its order and under its own 60-group cap.
  // The front mark is per app: a later window of an app still makes that app the front one.
  const groups = new Map();
  const add = (w, min) => {
    const key = w && typeof w.bundle === 'string' ? w.bundle : '';
    if (!key) return;
    let g = groups.get(key);
    if (!g) { g = { key, pid: 0, front: false }; groups.set(key, g); }
    if (!min && front && Number(w.wid) === front) g.front = true;
    const pid = Number(w && w.pid);
    if (!g.pid && Number.isInteger(pid) && pid > 0) g.pid = pid;
  };
  for (const w of Array.isArray(c.windows) ? c.windows : []) add(w, false);
  for (const w of Array.isArray(c.minimized) ? c.minimized : []) add(w, true);
  const order = [...groups.values()].slice(0, GROUPS).filter((g) => picker.has(g.key)).map((g) => ({ ...g, running: true }));
  const running = [...order.filter((g) => g.front), ...order.filter((g) => !g.front)];
  const seen = new Set(groups.keys());
  // Dormant saved-set apps and plain app tiles already offered to this Deck, by picker identity
  // (a tile's own label is not authority), under Deck's own 60-known cap.
  const dormant = [];
  const dormantSeen = new Set();
  const offer = (key) => {
    if (dormant.length >= GROUPS || typeof key !== 'string' || !key) return;
    if (seen.has(key) || dormantSeen.has(key) || !picker.has(key)) return;
    dormantSeen.add(key);
    dormant.push({ key, running: false, front: false, pid: 0 });
  };
  // Deck counts its distinct, non-running saved entries before looking up their icons.
  // A removed app still occupies its place in those first 60.
  const known = new Set();
  for (const s of Array.isArray(c.sets) ? c.sets : []) {
    for (const it of Array.isArray(s && s.items) ? s.items : []) {
      const key = it?.key;
      if (known.size < GROUPS && typeof key === 'string' && key && !seen.has(key)) known.add(key);
    }
  }
  for (const key of known) offer(key);
  for (const key of Array.isArray(c.tiles) ? c.tiles.slice(0, 400) : []) offer(key);
  // Ordinary built-in defaults, only with space left after what this Deck already offers.
  const defaults = ['com.apple.Safari', 'com.apple.Notes', 'com.apple.TextEdit', 'com.apple.calculator']
    .filter((k) => picker.has(k) && !seen.has(k) && !dormantSeen.has(k))
    .map((key) => ({ key, running: false, front: false, pid: 0 }));
  const reserved = Math.min(dormant.length, Math.floor(limits.apps / 2));
  return [...running.slice(0, limits.apps - reserved), ...dormant, ...defaults]
    .slice(0, limits.apps)
    .map((x) => ({ key: x.key, name: picker.get(x.key).name, icon: picker.get(x.key).icon, running: x.running, front: x.running && x.front, pid: x.running ? x.pid : 0 }));
}

function project(catalog, limits = LIMITS) {
  const out = selectRows(catalog, limits);
  // Only a listing sends icons. Activation rechecks the same rows without decoding them.
  for (const r of out) if (r.icon && !png(r.icon, limits.iconBytes, limits.pngSide)) r.icon = '';
  return out;
}

// The whole encoded answer within the total budget: icons go from the end, never a row or name.
function fit(answer, entries, limits) {
  // Start with empty icons. Validated PNG URLs are ASCII with no JSON escapes,
  // so their lengths are the exact extra wire bytes. Keep the longest prefix.
  let bytes = Buffer.byteLength(JSON.stringify(answer), 'utf8');
  for (let i = 0; i < entries.length; i++) {
    bytes += entries[i].icon.length;
    if (bytes > limits.totalBytes) break;
    answer.apps[i].icon = entries[i].icon;
  }
}

// One viewer's exchange: at most one listing and one activation at a time, one snapshot.
// `activate(key, runningPid)` is the single native dispatch: a running row's own positive
// process id, or null for a dormant one. `now` is monotonic milliseconds (tests inject one).
class DeckApps {
  constructor({ activate, now = monotonic, limits = LIMITS, onChange = () => {} } = {}) {
    this.activate = activate;
    this.now = now;
    this.limits = limits;
    this.onChange = onChange;
    this.generation = 0; // bumped whenever authority may have moved; a snapshot of another one is dead
    this.listing = null; // the request being answered
    this.activating = false;
    this.reads = 0; // helper reads still outstanding, including ones their request abandoned
    this.snapshot = null; // {id, generation, session, viewGen, deadline, still, rows: Map handle -> {key, running, pid}}
  }

  // The viewer closed, the device was replaced, or a switch moved: nothing before carries on.
  drop() {
    this.generation++;
    this.listing = null;
    this.snapshot = null;
  }

  // One helper read under the request deadline. A read that runs past it is abandoned (the
  // helper's own timeout ends it) and only counts against READS until it returns.
  _read(fn, deadline) {
    if (this.reads >= READS) return Promise.reject(new Error('busy'));
    this.reads++;
    const read = Promise.resolve().then(fn);
    const done = () => { this.reads--; };
    read.then(done, done);
    return this._until(read, deadline);
  }

  // Discard late replies, including a native acknowledgement that outlives this tap.
  _until(work, deadline) {
    let timer;
    const late = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('deadline')), Math.max(0, deadline - this.now()));
      if (timer && typeof timer.unref === 'function') timer.unref();
    });
    return Promise.race([work, late]).finally(() => clearTimeout(timer));
  }

  // ctx: {still() -> Boolean, catalog() -> Promise<catalog>, send(msg), session(), viewGen()}
  async list(m, ctx) {
    const req = parseApps(m);
    if (!req) return; // not a well-formed ask: no answer
    if (!ctx || !ctx.still()) return;
    const session = ctx.session(), viewGen = ctx.viewGen();
    if (!session || !u32(viewGen) || req.session !== session || req.viewGen !== viewGen) return; // not this view
    if (this.listing) return; // one at a time; no pileup
    const gen = this.generation;
    this.listing = req;
    const deadline = this.now() + this.limits.listMs;
    try {
      const catalog = await this._read(() => this.generation === gen && ctx.still() ? ctx.catalog() : null, deadline);
      if (!catalog || !ctx.still() || this.generation !== gen || this.now() >= deadline) return;
      if (ctx.session() !== session || ctx.viewGen() !== viewGen) return;
      const entries = project(catalog, this.limits);
      const rows = new Map();
      const apps = entries.map((e) => {
        const handle = uuid();
        rows.set(handle, { key: e.key, running: e.running, pid: e.pid });
        return { handle, name: e.name, icon: '', running: e.running, front: e.front };
      });
      const snapshot = uuid();
      this.snapshot = { id: snapshot, generation: gen, session, viewGen, deadline: this.now() + this.limits.snapshotMs, still: () => ctx.still(), rows };
      const answer = { t: T.SCREEN_APPS_RESULT, ...echo(req), ok: true, snapshot, apps };
      fit(answer, entries, this.limits);
      ctx.send(answer);
    } catch (_) {
      // A read that failed or ran past its deadline answers nothing.
    } finally {
      if (this.listing === req) this.listing = null;
    }
  }

  // ctx: like list, plus fresh() -> Promise<catalog> and inPicker(key) -> Promise<Boolean>.
  async activateRow(m, ctx) {
    const req = parseActivate(m);
    if (!req) return;
    if (!ctx || !ctx.still()) return;
    if (req.session !== ctx.session() || req.viewGen !== ctx.viewGen()) return;
    const snap = this.snapshot;
    if (!snap || snap.id !== req.snapshot || snap.generation !== this.generation ||
        snap.session !== req.session || snap.viewGen !== req.viewGen || this.now() >= snap.deadline) return;
    const row = snap.rows.get(req.handle);
    if (!row) return;
    // Consume only this snapshot. A late tap must leave a newer listing usable.
    this.snapshot = null;
    if (this.activating) return; // one activation at a time
    // The listing's own guard still holds for this snapshot, not just the tap's context.
    const listed = () => typeof snap.still !== 'function' || snap.still();
    if (!listed()) return;
    this.activating = true;
    const gen = this.generation;
    const deadline = Math.min(snap.deadline, this.now() + this.limits.listMs);
    const alive = () => ctx.still() && listed() && this.generation === gen &&
      this.now() < deadline &&
      ctx.session() === req.session && ctx.viewGen() === req.viewGen;
    try {
      let fresh = null;
      try { fresh = await this._read(() => alive() ? ctx.fresh() : null, deadline); } catch (_) { fresh = null; }
      if (!alive()) return;
      if (!fresh) { ctx.send(refusal(T.SCREEN_APP_ACTIVATE_RESULT, req)); return; }
      const still = selectRows(fresh, this.limits).find((e) => e.key === row.key);
      if (!still) { ctx.send(refusal(T.SCREEN_APP_ACTIVATE_RESULT, req)); return; }
      if (row.running) {
        // Only the very process the listing witnessed: never a relaunch, never a replacement.
        if (!still.running || !(row.pid > 0) || still.pid !== row.pid) {
          ctx.send(refusal(T.SCREEN_APP_ACTIVATE_RESULT, req));
          return;
        }
      } else if (!(await ctx.inPicker(row.key))) {
        if (alive()) ctx.send(refusal(T.SCREEN_APP_ACTIVATE_RESULT, req));
        return;
      }
      if (!alive()) return; // the deadline or authority moved while rechecking: no switch
      let ok = false;
      try {
        const action = this.activate(row.key, row.running ? row.pid : null);
        ok = (await this._until(action, deadline)) !== false;
      } catch (_) { ok = false; }
      if (ok && alive()) ctx.send({ t: T.SCREEN_APP_ACTIVATE_RESULT, ...echo(req), ok: true });
      else if (!ok && alive()) ctx.send(refusal(T.SCREEN_APP_ACTIVATE_RESULT, req));
    } finally {
      this.activating = false;
    }
  }
}

module.exports = { LIMITS, DeckApps, project, parseApps, parseActivate, png, plainName, echo, refusal, isUuid, u32 };
