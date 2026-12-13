// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Galaxy viewer's Apps row on the Mac (docs/screen-mesh.md): a short list of real Mac apps
// taken from that viewer's own Deck catalog, and one-tap switching.
//
// Wire (shared/protocol.js SCREEN_APPS, SCREEN_APPS_RESULT, SCREEN_APP_ACTIVATE,
// SCREEN_APP_ACTIVATE_RESULT), JSON at the top level:
//   viewer -> Mac  screen.apps {request, session, viewGen}
//   Mac -> viewer  screen.apps.result {request, session, viewGen, ok, snapshot?, apps?, why?}
//   viewer -> Mac  screen.app.activate {request, session, viewGen, snapshot, handle}
//   Mac -> viewer  screen.app.activate.result {request, session, viewGen, ok}
// session is the capture session of the picture being shown and viewGen the viewed display's
// generation (both from Stream.viewedDisplay). A request that does not match the live pair is
// refused or dropped. Nothing here reads a live Mac on its own: the caller supplies the catalog
// and the one native activation, so every path is testable with fakes.
'use strict';

const crypto = require('crypto');
const P = require('./protocol.js');

const T = P.T;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const u32 = (v) => Number.isInteger(v) && v >= 0 && v <= 0xffffffff;
const sessionId = (v) => Number.isInteger(v) && v >= 1 && v <= 0xffffffff;

const LIMITS = {
  apps: 12, // rows in one answer
  iconBytes: 32 * 1024, // one PNG data URL, prefix included
  totalBytes: 384 * 1024, // the whole encoded answer
  pngSide: 128, // each PNG side, before decoding
  listMs: 5000, // one request's whole deadline
  snapshotMs: 10000, // a snapshot may be used this long after its answer
};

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
// apps, capped at LIMITS.apps. `catalog`:
//   {windows: [{bundle, wid, …}], minimized: [{bundle, wid, …}], front: wid,
//    apps: [{id, name, icon}], sets: [{items: [{key, name}]}]}
// Only a real bundle id that the Deck's own picker lists is eligible, so no window title, path,
// process id or editable tile label ever becomes an approval. Icons may become empty; names stay.
function project(catalog, limits = LIMITS) {
  const c = catalog || {};
  const picker = new Map();
  for (const a of (Array.isArray(c.apps) ? c.apps : []).slice(0, 400)) {
    if (!a || typeof a.id !== 'string' || !a.id || picker.has(a.id)) continue;
    const name = plainName(a.name);
    if (!name) continue;
    picker.set(a.id, { name, icon: typeof a.icon === 'string' ? a.icon : '' });
  }
  const front = Number(c.front) || 0;
  const seen = new Set();
  const order = []; // {key, running, front, min}
  const add = (w, min) => {
    const key = w && typeof w.bundle === 'string' ? w.bundle : '';
    if (!key || seen.has(key) || !picker.has(key)) return;
    seen.add(key);
    order.push({ key, running: true, front: !min && !!front && Number(w.wid) === front, min });
  };
  for (const w of Array.isArray(c.windows) ? c.windows : []) add(w, false);
  for (const w of Array.isArray(c.minimized) ? c.minimized : []) add(w, true);
  // The front app's row first (it may follow a window of another app in the window list).
  const running = [...order.filter((x) => x.front), ...order.filter((x) => !x.front)];
  // Dormant saved-set apps already offered to this Deck, intersected with the same picker.
  const dormant = [];
  const dormantSeen = new Set();
  for (const s of Array.isArray(c.sets) ? c.sets : []) {
    for (const it of Array.isArray(s && s.items) ? s.items : []) {
      const key = it && typeof it.key === 'string' ? it.key : '';
      if (!key || seen.has(key) || dormantSeen.has(key) || !picker.has(key)) continue;
      dormantSeen.add(key);
      dormant.push({ key, running: false, front: false });
    }
  }
  // Ordinary built-in defaults, only with space left after what this Deck already offers.
  const defaults = ['com.apple.Safari', 'com.apple.Notes', 'com.apple.TextEdit', 'com.apple.calculator']
    .filter((k) => picker.has(k) && !seen.has(k) && !dormantSeen.has(k))
    .map((key) => ({ key, running: false, front: false }));
  const reserved = Math.min(dormant.length, Math.floor(limits.apps / 2));
  const rows = [...running.slice(0, limits.apps - reserved), ...dormant, ...defaults]
    .slice(0, limits.apps)
    .map((x) => ({ key: x.key, name: picker.get(x.key).name, icon: picker.get(x.key).icon, running: x.running, front: x.running && x.front }));
  // One answer's byte budget: a row whose icon does not fit keeps its name and loses the icon.
  // The bare rows (no icons) are counted first, with a little room for the answer's own fields.
  let total = Buffer.byteLength(JSON.stringify(rows.map((r) => ({ ...r, icon: '' }))), 'utf8') + 512;
  for (const r of rows) {
    const bytes = r.icon ? Buffer.byteLength(r.icon, 'utf8') : 0;
    if (r.icon && png(r.icon, limits.iconBytes) && total + bytes <= limits.totalBytes) total += bytes;
    else r.icon = '';
  }
  return rows;
}

// One viewer's exchange: at most one listing and one activation at a time, one snapshot.
// `activate(key)` is the single native dispatch (Deck's openApp: a running app is activated,
// a dormant one opened). `now` is monotonic milliseconds (tests inject one).
class DeckApps {
  constructor({ activate, now = () => Date.now(), limits = LIMITS, onChange = () => {} } = {}) {
    this.activate = activate;
    this.now = now;
    this.limits = limits;
    this.onChange = onChange;
    this.generation = 0; // bumped whenever authority may have moved; a snapshot of another one is dead
    this.listing = null; // the request being answered
    this.activating = false;
    this.snapshot = null; // {id, generation, session, viewGen, deadline, rows: Map handle -> {key, running}}
  }

  // The viewer closed, the device was replaced, or a switch moved: nothing before carries on.
  drop() {
    this.generation++;
    this.listing = null;
    this.snapshot = null;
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
      const catalog = await ctx.catalog();
      if (!ctx.still() || this.generation !== gen || this.now() > deadline) return;
      if (ctx.session() !== session || ctx.viewGen() !== viewGen) return;
      const entries = project(catalog, this.limits);
      const rows = new Map();
      const apps = entries.map((e) => {
        const handle = uuid();
        rows.set(handle, { key: e.key, running: e.running });
        return { handle, name: e.name, icon: e.icon, running: e.running, front: e.front };
      });
      const snapshot = uuid();
      this.snapshot = { id: snapshot, generation: gen, session, viewGen, deadline: this.now() + this.limits.snapshotMs, rows };
      ctx.send({ t: T.SCREEN_APPS_RESULT, ...echo(req), ok: true, snapshot, apps });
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
    // One use: the snapshot goes before any await, whatever happens next.
    this.snapshot = null;
    if (!snap || snap.id !== req.snapshot || snap.generation !== this.generation ||
        snap.session !== req.session || snap.viewGen !== req.viewGen || this.now() > snap.deadline) return;
    const row = snap.rows.get(req.handle);
    if (!row) return;
    if (this.activating) return; // one activation at a time
    this.activating = true;
    const gen = this.generation;
    const deadline = this.now() + this.limits.listMs;
    const alive = () => ctx.still() && this.generation === gen && this.now() <= deadline &&
      ctx.session() === req.session && ctx.viewGen() === req.viewGen;
    try {
      const fresh = await ctx.fresh();
      if (!alive()) return;
      const still = project(fresh, this.limits).find((e) => e.key === row.key);
      // A running pick stays running (never a relaunch of a quit app); a dormant one stays eligible.
      if (!still || (row.running && !still.running) || (!row.running && !(await ctx.inPicker(row.key)))) {
        if (alive()) ctx.send(refusal(T.SCREEN_APP_ACTIVATE_RESULT, req));
        return;
      }
      if (!alive()) return;
      let ok = false;
      try { ok = (await this.activate(row.key)) !== false; } catch (_) { ok = false; }
      if (ok && alive()) ctx.send({ t: T.SCREEN_APP_ACTIVATE_RESULT, ...echo(req), ok: true });
      else if (!ok && alive()) ctx.send(refusal(T.SCREEN_APP_ACTIVATE_RESULT, req));
    } finally {
      this.activating = false;
    }
  }
}

module.exports = { LIMITS, DeckApps, project, parseApps, parseActivate, png, plainName, echo, refusal, isUuid, u32 };
