// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Signing TwinDesk for iPhone and iPad with the person's own Apple ID, and installing it (opt in;
// Mac, PC and Linux). The work is the signing helper's (ios-signer/: Apple's sign-in, the
// certificate, the signature, the install through the device's cable or Wi-Fi sync); this runs it
// and carries its conversation to whoever answers:
//
//   the iPhone  (the usual way). Its app keeps the signing state in its Keychain: Apple's
//               developer session (good for about a year, in place of the password), the
//               certificate's key and the anisette identity. For a refresh it seals them for the
//               helper (ios/TwinDesk/Core/Signer.swift), so this app, whose console goes to a log
//               file, only passes boxes along and never sees them. Any paired computer can do the
//               refresh, and none keeps a thing.
//   this window (the first install, or an app that expired and can't answer). The Apple ID and its
//               password are typed here, go to the helper's stdin and are gone when it ends; the
//               state it made is handed to the iPhone the next time its app is connected.
//   a kept copy (cfg.keep, on unless switched off; only while the feature is on). This computer keeps the state
//               too, sealed by the system (vault), and refreshes without the iPhone's app: closed,
//               locked or expired. Never the password.
//
// Messages (shared/protocol.js): sign.state (what the iPhone holds), sign.info (what this side
// shows it), sign.start → sign.key → sign.box (a sealed run), sign.ev (the helper's events),
// sign.want (time to refresh), sign.keep (the state, to keep), sign.stop.
//
// Refresh all (here, or sign.start {all} from the iPhone): one run for every app on the device, as
// AltStore does it. One sign-in, every app's new profiles asked of Apple at once and installed in one
// go; only an app that must be signed again is, TwinDesk last; what Apple's limits don't allow yet
// (no app ID left this week, a free Apple ID's 3 apps) is skipped. Each app's progress: sign.ev {ev: 'item'}.
//
// Expired (view.expired): apps on the device whose profile has run out don't open, TwinDesk among
// them, and an expired TwinDesk can't ask for its own refresh. The page then offers one button at
// its top, Refresh all with the saved session (this device's or another's of the same Apple ID), or
// an Apple ID typed there (revive). The iPhone is asked only when that session is the device being
// signed, so a USB selection left on another device is not asked and is not queued for it. A desktop
// notification says so once when it's TwinDesk.
//
// Updates: the latest release is looked up (every 6 hours while this is on). When the TwinDesk on the
// device is older, Update TwinDesk (here, or on the iPhone: sign.start {update}) signs and installs
// the release's IPA, downloaded fresh, in place of the refresh's kept copy; the app's data stays.
// cfg.update: do that by itself (the same ways as a refresh: the kept copy, or the iPhone's app).
//
// link: on(type | 'welcome' | 'closed', fn), send(msg), current (the session's ctx: os, id, name).
// near: {list() → [{id, name, os}], invite(id)}: devices linked over Bluetooth (blepipe.js BleHost),
// for an iPhone that isn't in a session: an invite wakes TwinDesk there, which comes back (Ble.swift).
// bins: where the helper may be (the first that exists). usbSerials(): UDIDs on a cable whose app
// is on this session (shared/iosnet.js). cfg()/setCfg(patch): {auto, days, keep, device: {phoneId: udid},
// apps: {udid: [app]} (the last look at each device's apps, so a restart still lists them)}.
// vault: {load() → string, save(string)} sealed by the system, or null where it can't.
// Events: 'change' (this.view).
'use strict';

const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { EventEmitter } = require('events');

const T = {
  STATE: 'sign.state', INFO: 'sign.info', START: 'sign.start', KEY: 'sign.key', BOX: 'sign.box',
  EV: 'sign.ev', WANT: 'sign.want', KEEP: 'sign.keep', STOP: 'sign.stop', SET: 'sign.set',
};
const ORIGINAL_APP = /^com\.twindesk\.ios(?:\.|$)/;
const TWINDESK = /^io\.github\.alexfoxtm\.twindesk\.ios\.[A-Z0-9]{6,20}$/; // as signed: its bundle id and the team's
const TWINDESK_IPA = 'TwinDesk.ipa'; // TwinDesk's own IPA in the kept IPAs (cacheDir)
const DEVELOPER_APP = 'io.github.alexfoxtm.twindesk.ios'; // developer mode's TwinDesk, as CoreDevice lists it
const LOOK_MS = 30 * 60 * 1000; // how often the devices and their apps are looked at
const RETRY_HOURS = [1, 3, 6, 12, 24]; // an automatic refresh isn't tried again sooner (cfg.retry)
const SESSION_MARGIN_MS = 24 * 60 * 60 * 1000; // a kept session this close to its end needs the password (the helper's rule)
const INVITE_MS = 60 * 1000; // an iPhone near over Bluetooth is invited at most this often for a refresh
const DEVICE_WAIT_MS = 30 * 1000; // a refresh the iPhone asked for waits this long for the system to see it
const MAX_LINE = 256 * 1024;
const MAX_STATE = 64 * 1024;
const MAX_IPA = 4 * 1024 * 1024 * 1024;
const RELEASE_API = 'https://api.github.com/repos/alexfoxtm/TwinDesk/releases/latest';
const RELEASE_MS = 6 * 60 * 60 * 1000;
const { compare } = require('./updates.js');
const DEVICE_UDID = /^(?:[a-f0-9]{8}-[a-f0-9]{16}|[a-f0-9]{40})$/i;
// A release tag as the phone names it: 3.3.5, 3.3.5-169 or v3.3.5-169 (one leading v, no other punctuation).
const UPDATE_TAG = /^v?\d{1,4}(?:\.\d{1,4}){1,3}(?:-[0-9A-Za-z][0-9A-Za-z.-]{0,40})?$/;
const UPDATE_TOKEN = /^[a-f0-9]{16,64}$/; // an opaque target or one-shot request string
const str = (v, n = 200) => (typeof v === 'string' ? v.slice(0, n) : '');
// A tag without its one leading v ('' when it isn't a release tag).
const tagOf = (v) => { const s = str(v, 60); return UPDATE_TAG.test(s) ? s.replace(/^v/, '') : ''; };
// The same release: the full label, after at most one leading v. A build is part of it: 3.3.5 and
// 3.3.5-169 are different releases, and a marketing-only release still matches itself.
const sameRelease = (a, b) => {
  const x = tagOf(a), y = tagOf(b);
  return !!x && x === y;
};
const samePolicy = (a, b) => !!a && !!b && a.on === b.on && a.auto === b.auto && a.update === b.update
  && a.ask === b.ask && a.deviceAuto === b.deviceAuto;
const storedView = (info) => (info ? { kind: info.kind === 'bundled' ? 'bundled' : 'stored', version: str(info.version, 40), build: str(info.build, 40), valid: info.valid === true } : null);
const b64 = (v, n) => (typeof v === 'string' && v.length <= n && /^[A-Za-z0-9+/]+=*$/.test(v) ? v : '');

// The canonical UDID joins the two inventories; usbmuxd's original spelling is used on its wire.
function mergeDevices(mux, core) {
  const devices = new Map();
  const classes = ['iPhone', 'iPad'];
  for (const d of [...mux.map((d) => ({ ...d, muxUdid: d?.udid, wifi: !!d?.ip })), ...core]) {
    if (!DEVICE_UDID.test(d?.udid)) continue;
    const udid = d.udid.toUpperCase();
    const old = devices.get(udid) || {};
    devices.set(udid, {
      udid, muxUdid: old.muxUdid || d.muxUdid, coreId: old.coreId || d.coreId,
      name: str(d.coreId ? d.name || old.name : old.name || d.name, 80),
      klass: (classes.includes(d.klass) && d.klass) || old.klass || '',
      developerMode: d.developerMode || 'unknown', connection: d.connection || (d.usb ? 'usb' : d.wifi ? 'wifi' : 'unknown'),
      usb: !!(old.usb || d.usb), wifi: !!(old.wifi || d.wifi),
    });
  }
  return [...devices.values()].sort((a, b) => a.udid.localeCompare(b.udid))
    .map((d) => ({ ...d, name: d.name || d.klass || 'iPhone or iPad' }));
}

// A state as the helper gives it: short strings by name, nothing else.
// The apps kept in the settings, as they were looked at (anything else in there is dropped).
function cleanApps(saved) {
  const out = {};
  if (!saved || typeof saved !== 'object') return out;
  for (const [udid, list] of Object.entries(saved).slice(-5)) {
    if (!/^[0-9A-Fa-f-]{20,64}$/.test(udid) || !Array.isArray(list)) continue;
    out[udid] = list.slice(0, 50).filter((x) => x && typeof x.bundleId === 'string').map((x) => ({
      bundleId: str(x.bundleId), name: str(x.name, 100), version: str(x.version, 40), team: str(x.team, 20), teamName: str(x.teamName, 100),
      expires: Number(x.expires) || 0, twindesk: TWINDESK.test(x.bundleId),
    }));
  }
  return out;
}

function cleanState(o) {
  if (!o || typeof o !== 'object' || Array.isArray(o)) return null;
  const out = {};
  let size = 0;
  for (const [k, v] of Object.entries(o)) {
    if (typeof v !== 'string' || k.length > 200) return null;
    size += k.length + v.length;
    out[k] = v;
  }
  return size && size <= MAX_STATE ? out : null;
}

// What a state says without giving anything away: whose it is and how long its session lasts.
function stateFacts(state) {
  const until = Number(state && state.xcode_token_expiry) || 0;
  return { email: str(state && state.email, 200), until, signedIn: !!(state && state.xcode_token && until > Date.now()) };
}

class IosSign extends EventEmitter {
  // seed: a state made outside the app (ios-signer/try.sh), handed to the iPhone's app like one made here.
  // cacheDir: where the IPAs installed from here are kept (cfg.cache, on), so each can be signed again.
  constructor({ link, near, bins, usbSerials, cfg, setCfg, vault, seed, cacheDir, developer, log, watchMs = 10000 }) {
    super();
    Object.assign(this, { link, near: near || null, usbSerials: usbSerials || (() => []), cfg, setCfg, vault: vault || null, cacheDir: cacheDir || '' });
    this.developer = developer || null;
    this.log = typeof log === 'function' ? log : (line) => console.log(line); // the app's log file; no secrets
    this.localArm = {}; // udid -> {expires, coreId}: no receipt yet, TwinDesk seen installed, cached profiles' end
    this.armFloor = {}; // udid -> {expires, coreId}: the earliest cached profiles' end it was armed with (kept in memory only)
    this.armLogged = {}; // udid -> the arming last logged, so a scan doesn't log it again
    this.watchMs = watchMs;
    this.localApps = {};
    this.devEpoch = new Map();
    this.renewals = new Map();
    this.accountWarnings = new Map(); // UDID -> local evidence and the error belonging to that rejection
    this.devQueue = [];
    this.devBatch = [];
    this.devListError = true;
    this.results = new Map(); // mode and UDID -> last result
    this.bin = (bins || []).find((b) => { try { return fs.statSync(b).isFile(); } catch { return false; } }) || '';
    this.info = null; // the helper's {anyIpa, anisette, version}
    this.devices = []; // [{udid, name, usb}]
    this.apps = cleanApps(this.cfg().on === true ? this.cfg().apps : null); // udid -> [{bundleId, name, version, team, teamName, expires, twindesk}], as last looked at
    this.phone = null; // sign.state: {signedIn, email, until, auto, updateV}
    this.run = null; // {from: 'phone'|'here'|'kept', udid, step, percent, need, error, done, proc}
    this.last = null; // how the last run ended: {error} | {done}
    this.pending = null; // {udid, state}: made here, for the iPhone's app when it's connected
    this.tried = new Map(); // udid -> when an automatic refresh last started
    this._kept = null; // udid -> state, read from the vault the first time it's needed (kept)
    this.switched = false; // on/off was just changed here: said to the iPhone once (sign.info)
    this.queued = null; // a refresh asked for while the iPhone was only near: {now, app}, sent once it connects
    this.invitedAt = 0;
    this.ipa = ''; // an IPA chosen in this window for the next run (builds that install other apps)
    this.seed = cleanState(seed);
    this.stopped = false;
    this.latest = ''; // TwinDesk's latest release ('' not known yet)
    this.latestAt = 0;
    // One live automatic or explicit update promise: the session, physical target and binding
    // lifetime it was made for, the version it promised, and the policy in force then.
    this.binding = { key: '', target: '', lifetime: 0, token: '' };
    this.grant = null; // {request, target, version, now, policy, lifetime}

    link.on('welcome', () => {
      this.phone = null;
      this._syncBinding();
      if (this.run?.from === 'phone' && this.run.owner !== this._ownerId())
        this._end({ kind: 'gone', message: 'The device disconnected' });
      this._look();
    });
    link.on('closed', () => {
      this.phone = null;
      this.phoneStart = null;
      this._dropBinding();
      if (this.run && this.run.from === 'phone') this._end({ kind: 'gone', message: 'The iPhone disconnected' });
      this.emit('change');
    });
    const on = (t, fn) => link.on(t, (m) => !this._local() && this._ios() && m && typeof m === 'object' && fn(m));
    on(T.STATE, (m) => {
      this.phone = { signedIn: m.signedIn === true, email: str(m.email), until: Number(m.until) || 0, auto: m.auto !== false, expires: Number(m.expires) || 0, updateV: m.updateV === 1 ? 1 : 0 };
      // The phone withdrew automation (even off/on) or its session: an automatic promise is
      // acquiescence, so it retires here and is not revived by the next state. An explicit now
      // promise is the person's own action and stays.
      if (this.grant && !this.grant.now && (!this.phone.auto || !this.phone.signedIn)) this.grant = null;
      this._handOver();
      if (this.queued && this.phone.signedIn && (!this.developer || this._udid({ session: true }) === this.queued.udid)) { this._want(this.queued); this.queued = null; }
      this._remember(this._udid()); // its TwinDesk's date can tell which device it is
      this._tellPhone();
      this._auto();
      this.emit('change');
    });
    on(T.START, (m) => this._phoneStart(m));
    // Switched on or off in the iPhone's app (after its own warning): the same here, so the two agree.
    on(T.SET, (m) => { if (m && typeof m.on === 'boolean') this.set({ on: m.on }, { fromPhone: true }); });
    on(T.BOX, (m) => {
      const r = this.run;
      if (!r || r.from !== 'phone' || r.owner !== this._ownerId() || !r.proc) return;
      const box = b64(m.box, MAX_LINE);
      if (!box) return;
      const pub = b64(m.pub, 64);
      this._write(pub ? { pub, box } : { box });
    });
    on(T.KEEP, (m) => {
      // The iPhone's copy of the state, for this computer to keep: only when that was switched on here.
      const state = cleanState(m.state);
      const udid = this._udid({ session: true });
      if (!state || !udid || !this._keep()) return;
      this._putKept(udid, state);
      this.emit('change');
    });
    on(T.STOP, () => {
      this.phoneStart = null;
      this.grant = null; // a cancellation retires the promise
      if (this.run?.from === 'phone' && this.run.owner === this._ownerId()) this.stop();
    });

    // Off: the helper isn't run at all (not even to ask what it can do). On: it is, now and then.
    if (this.cfg().on === true) this._boot();
  }

  _boot() {
    if (this.stopped || !this.cfg().on || (!this.bin && !this.developer)) return;
    if (this.bin && !this.booted) {
      this.booted = true;
      this._once({ op: 'info' }).then((v) => {
        // An older helper can still download the original app when its cache misses.
        if (v?.ev === 'info' && v.twindeskId === DEVELOPER_APP) this.info = { anyIpa: v.anyIpa === true, anisette: str(v.anisette), version: str(v.version, 20), updatePin: v.updatePin === 1 ? 1 : 0 };
        else this.booted = false; // tried again when switched on again
        this._changed();
        this._look();
      });
    }
    if (this.developer) this._look();
    this._release();
    if (!this.timer) {
      this.timer = setInterval(() => this._look(), LOOK_MS);
      if (this.timer.unref) this.timer.unref();
    }
  }

  // The latest release's version, for Update TwinDesk (looked up at most every 6 hours).
  async _release(force = false) {
    if (this._local() || this.cfg().on !== true || this.releasing || (!force && Date.now() - this.latestAt < RELEASE_MS)) return;
    this.releasing = true;
    try {
      let f = (url, o) => fetch(url, o);
      try { const { net } = require('electron'); if (net && net.fetch) f = (url, o) => net.fetch(url, o); } catch {}
      const res = await f(`${RELEASE_API}?_=${Date.now()}`, { headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'TwinDesk' }, cache: 'no-store', signal: AbortSignal.timeout(15000) });
      if (res.ok) {
        const r = await res.json();
        const v = String(r.tag_name || '').replace(/^v/i, '');
        if (/^\d+(\.\d+)*/.test(v)) { this.latest = v.slice(0, 40); this.latestAt = Date.now(); }
      }
    } catch {} finally {
      this.releasing = false;
    }
    this._changed();
    this._auto();
  }

  // TwinDesk on this device, when a newer release is out: {version, latest}; null otherwise.
  _update(udid) {
    const app = (this.apps[udid] || []).find((a) => a.twindesk);
    return app && this.latest && app.version && compare(this.latest, app.version) > 0 ? { bundleId: app.bundleId, version: app.version, latest: this.latest } : null;
  }

  _local() {
    const c = this.cfg();
    return !!this.developer && (c.mode === 'developer' || (c.mode === undefined
      && c.on === undefined && this.developer.bundled()));
  }

  _ios() { return !!(this.link.current && this.link.current.os === 'ios'); }

  // This computer's copies, from the vault (sealed by the system: the Keychain on a Mac). Read only
  // with Keep a copy on, so the system isn't asked for the vault at all otherwise.
  get kept() {
    if (!this._kept) this._kept = this._keep() ? this._loadKept() : {};
    return this._kept;
  }

  set kept(v) { this._kept = v; }

  // What the window and the timers need about a kept copy (the Apple ID, how long the session lasts)
  // is kept in the plain settings, so the vault itself (a Keychain prompt on a Mac) is only opened
  // when a refresh actually uses the copy, or a new one is stored.
  _factsOf(udid, { exact = false } = {}) {
    if (!udid || !this._keep()) return null;
    const all = this.cfg().keptFacts;
    if (all && typeof all === 'object') return all[udid] || all[this._wireUdid(udid)] ||
      all[Object.keys(all).find((u) => u.toUpperCase() === udid)] || null;
    if (this._kept) return this._kept[udid] ? stateFacts(this._kept[udid]) : null;
    if (exact) return null;
    // Kept before these facts were: there is a copy when the vault file is there.
    return this.vault && this.vault.exists && this.vault.exists() ? { signedIn: true, email: '', until: 0 } : null;
  }

  _hasKept(udid) { return !!this._factsOf(udid); }

  // A state to keep: the vault is written only when it changed (the iPhone sends its copy each time).
  _putKept(udid, state) {
    const h = crypto.createHash('sha256').update(JSON.stringify(state)).digest('hex');
    if ((this.cfg().keptHash || {})[udid] === h) return;
    this.kept[udid] = state;
    this._saveKept();
  }

  // Keep a copy: on by default, but only ever while TwinDesk iPhone is on and there is a vault.
  _keep() {
    const c = this.cfg();
    return !this._local() && c.on === true && c.keep !== false && this._vaultOk();
  }

  // A vault this computer can use. vault.possible may ask the system (Linux: the login keyring), so
  // it is read only while TwinDesk iPhone is on.
  _vaultOk() { return !!this.vault && this.vault.possible !== false; }

  // iPhones linked over Bluetooth (paired with this computer, not in a session here).
  _near() {
    try {
      const cur = this.link.current;
      return ((this.near && this.near.list()) || []).filter((d) => d && d.os === 'ios' && !(cur && cur.id === d.id)).map((d) => ({ id: str(d.id, 64), name: str(d.name, 80) }));
    } catch {
      return [];
    }
  }

  _invite(list = this._near()) {
    if (!this.near || Date.now() - this.invitedAt < INVITE_MS) return false;
    if (!list.length) return false;
    this.invitedAt = Date.now();
    for (const d of list) { try { this.near.invite(d.id); } catch {} }
    return true;
  }

  // The iPhone's app is asked for a refresh: now (Refresh now here), or by itself (cfg.how: 'ask'
  // shows a notification there to tap; 'self' refreshes while it's unlocked, else the notification).
  _want({ now = false, app = '', expires = 0, update = '', all = false } = {}) {
    const c = this.cfg();
    const m = { t: T.WANT, ask: c.how === 'ask', name: '' };
    if (now) m.now = true;
    if (all) m.all = true; // Refresh all
    if (update) {
      if (this.phone && this.phone.updateV === 1) {
        // A peer that understands pinned updates: never send it a legacy update.
        if (!this.info || this.info.updatePin !== 1 || !this._owner()) return;
        const g = this._grant(update, now);
        m.update = update; m.name = 'TwinDesk';
        m.updateV = 1; m.updateTarget = g.token; m.updateRequest = g.request;
      } else if (this.grant) {
        return; // promised to that peer: a transient loss of its flag never downgrades the request
      } else {
        m.update = update; m.name = 'TwinDesk';
      }
    }
    if (app) {
      m.app = app;
      const a = Object.values(this.apps).flat().find((x) => x.bundleId === app);
      if (a) m.name = a.name;
    }
    if (expires) m.expires = expires;
    this.link.send(m);
  }

  // Receipts predate the fork ID. Even a matching version and build can belong to the original.
  _receipt(udid) {
    const receipt = this.cfg().localInstalls?.[udid];
    return receipt?.bundleId === DEVELOPER_APP ? receipt : undefined;
  }

  _roster() {
    const c = this.cfg();
    if (c.localDevices) return c.localDevices;
    const roster = {};
    for (const id of [...Object.keys(c.localInstalls || {}), c.localDevice]) {
      if (!DEVICE_UDID.test(id) || (id !== c.localDevice && !this._receipt(id))) continue;
      const udid = id.toUpperCase();
      roster[udid] = { udid, name: this._receipt(id)?.device || '', klass: '', coreId: '', addedAt: 0 };
    }
    return roster;
  }

  addDeveloper(udid) {
    const d = this.devices.find((d) => d.udid === udid && d.coreId);
    const roster = this._roster();
    if (!DEVICE_UDID.test(udid) || !this._local() || !this.cfg().on || !d || roster[udid]) return;
    this.devEpoch.set(udid, (this.devEpoch.get(udid) || 0) + 1);
    this.setCfg({ localDevices: { ...roster, [udid]: { udid, name: d.name, klass: d.klass, coreId: d.coreId, addedAt: Date.now() } }, localDevice: udid });
    this._refreshRoster();
  }

  focusDeveloper(udid) {
    if (!DEVICE_UDID.test(udid) || !this._local() || !this.cfg().on || !this._roster()[udid]) return;
    this.setCfg({ localDevice: udid });
    this._changed();
  }

  _forgetDeveloperWork(udid) {
    this.devEpoch.set(udid, (this.devEpoch.get(udid) || 0) + 1);
    if (this.run?.from === 'developer' && this.run.udid === udid) this.run.controller.abort();
    this.devQueue = this.devQueue.filter((job) => {
      if (job.udid !== udid) return true;
      job.resolve(null);
      return false;
    });
    for (const state of [this.localApps, this.localArm, this.armFloor, this.armLogged]) delete state[udid];
    const item = this.devBatch.find((i) => i.udid === udid);
    if (item) item.status = 'removed';
    this.results.delete(`true:${udid}`);
    this.renewals.delete(udid);
    this.accountWarnings.delete(udid);
    this.tried.delete(`developer ${udid}`);
    if (this.last?.from === 'developer' && this.last.udid === udid) this.last = null;
    this.developer.forget?.(udid);
  }

  removeDeveloper(udid, epoch) {
    const c = this.cfg();
    const roster = { ...this._roster() };
    if (!DEVICE_UDID.test(udid) || !this._local() || !c.on || !roster[udid] || (epoch != null && epoch !== (this.devEpoch.get(udid) || 0))) return;
    delete roster[udid];
    const receipts = { ...c.localInstalls };
    delete receipts[udid];
    const patch = { localDevices: roster, localInstalls: receipts };
    if (str(c.localDevice).toUpperCase() === udid) patch.localDevice = Object.keys(roster)[0] || '';
    const apple = [c.appleDevice, c.alone, ...Object.values(c.device || {}), ...Object.keys(c.keptFacts || {}), ...Object.keys(c.keptHash || {})];
    if (c.deviceAuto && !apple.some((id) => str(id).toUpperCase() === udid)) {
      patch.deviceAuto = { ...c.deviceAuto };
      delete patch.deviceAuto[udid];
    }
    this.setCfg(patch);
    this._forgetDeveloperWork(udid);
    this._refreshRoster();
  }

  _refreshRoster() {
    if (this.scanTask) { this.rescan = true; this.scan?.abort(); }
    else this._look();
    this._changed();
  }

  setTabWatching(on) { this.tabWatching = on; this._watch(); }
  setWindowVisible(on) { this.windowVisible = on; this._watch(); }

  wake() {
    if (!this._local() || !this.cfg().on || this.stopped || this.run) return;
    if (this.scanTask) this.rescan = true;
    else this._look();
  }

  _watch() {
    if (this.tabWatching && this.windowVisible && this.cfg().on && this._local() && !this.stopped) {
      if (this.watchTimer) return;
      this.watchTimer = setInterval(() => this.watchNow(), this.watchMs);
      this.watchTimer.unref();
      this.unwatchAccount = this.developer.watchAccount?.(() => this.watchNow(true));
      this.watchNow();
    } else {
      clearInterval(this.watchTimer);
      this.watchTimer = null;
      this.unwatchAccount?.();
      this.unwatchAccount = null;
    }
  }

  watchNow(changed = false) {
    if (!this.watchTimer || this.run) return;
    if (this.scanTask) {
      if (changed) this.rescan = true;
    } else this._look();
  }

  _developerRows() {
    const roster = this._roster();
    const rows = new Map(this.devices.filter((d) => d.coreId).map((d) => [d.udid, d]));
    for (const record of Object.values(roster)) {
      if (!rows.has(record.udid)) rows.set(record.udid, { ...record, coreId: '', developerMode: 'unknown',
        connection: this.devListError ? 'unknown' : 'offline' });
    }
    return [...rows.values()].map((d) => {
      const id = d.udid;
      const receipt = this._receipt(id);
      const app = this.localApps[id];
      const reachable = d.connection === 'usb' || d.connection === 'wifi';
      const current = reachable && app;
      return { ...d, name: d.name || d.klass || id, managed: !!roster[id], epoch: this.devEpoch.get(id) || 0,
        appState: current?.state || 'unknown', installedVersion: current?.version || '', installedBuild: current?.build || '',
        recordedVersion: receipt?.version || '', recordedBuild: receipt?.build || '', recordedExpiry: receipt?.expires || 0,
        expires: receipt?.expires || (reachable && this.localArm[id]?.expires) || 0, installed: current?.state === 'installed' || !!receipt,
        queued: this.devQueue.some((j) => j.udid === id), refreshing: this.run?.udid === id && !this.run.controller?.signal.aborted,
        result: this.results.get(`true:${id}`), auto: this.cfg().deviceAuto?.[id] !== false };
    });
  }

  // ---- what the pages show ----

  get view() {
    const c = this.cfg();
    const udid = this._udid();
    const r = this.run;
    const local = this._local();
    const bound = this._boundUdid();
    const ipa = this._chosenIpa(udid);
    // Once per view: the clock can cross the session margin between two reads, and the page must
    // show one account and one device, not a mix (or read .email off a later null).
    const saved = local ? null : this._saved(udid);
    const devices = local ? this._developerRows() : this.devices.map((d) => {
      const result = this.results.get(`${local}:${d.udid}`);
      const install = (this.apps[d.udid] || []).find((a) => a.twindesk);
      return { ...d, expires: install?.expires || 0, installed: !!install,
        refreshing: r?.udid === d.udid, result, auto: (c.deviceAuto || {})[d.udid] !== false };
    });
    return {
      mode: local ? 'developer' : 'apple', developer: !!this.developer, bundled: !!this.developer?.bundled(),
      appleReady: !!this.info,
      // available: this build has the helper (known without running it); ready: it answered.
      on: c.on === true, available: !!(this.bin || this.developer), ready: local ? !!this.developer?.bundled() : !!this.info, anyIpa: !local && !!(this.info && this.info.anyIpa), anisette: this.info ? this.info.anisette : '',
      auto: c.auto !== false, days: c.days || 3, how: c.how === 'ask' ? 'ask' : 'self', which: c.which === 'twindesk' ? 'twindesk' : 'all',
      retry: RETRY_HOURS.includes(c.retry) ? c.retry : 6, retries: RETRY_HOURS,
      keep: !local && c.keep !== false && (c.on === true ? this._vaultOk() : !!this.vault), canKeep: !local && (c.on === true ? this._vaultOk() : !!this.vault), cache: c.cache !== false,
      devices, udid, near: !local && c.on === true ? this._near() : [],
      session: !local && this._ios() ? {
        id: this._owner()?.deviceId || '', deviceId: this._owner()?.deviceId || '', name: str(this.link.current.name, 80),
        udid: this._udid({ session: true }), boundUdid: bound, auto: c.deviceAuto?.[bound] !== false,
      } : null,
      apps: (local ? [] : (udid && this.apps[udid]) || []).map((a) => ({ ...a, cached: !!this._cached(a.bundleId, udid) })),
      phone: !this.developer || udid === this._udid({ session: true }) ? this.phone : null,
      kept: this._factsOf(udid, { exact: !!this.developer }),
      saved: saved ? { udid: saved.udid, email: saved.email, other: saved.udid !== udid } : null,
      pending: !local && !!(this.pending && this.pending.udid === udid),
      ids: local ? null : this.ids || null, twindeskIpa: !local && !!this._twindeskIpa(udid),
      update: this._update(udid), latest: this.latest, autoUpdate: c.update === true,
      expired: !local && c.on === true ? this._expired(udid) : null,
      ipa: ipa ? path.basename(ipa) : '',
      run: r ? { from: r.from, step: r.step, percent: r.percent, need: r.need, seen: r.seen.slice(), note: r.note || '', ipa: r.ipa ? path.basename(r.ipa) : '', items: r.items ? r.items.map(x => ({ ...x })) : null } : null,
      last: this.developer ? this.results.get(`${local}:${udid}`) || (!this.last?.udid ? this.last : null) : this.last,
      // Developer mode: the stored TwinDesk build (kind 'stored' | 'bundled', its checked version) and
      // the selected device's last Xcode profile renewal.
      stored: local ? storedView(this.developer.storedInfo?.()) : null,
      renewal: local ? this.renewals.get(udid) || null : null,
      accountWarning: local ? this.accountWarnings.get(udid)?.message || null : null,
      accountStatus: local ? this.accountStatus || 'unknown' : null,
      batch: local ? this.devBatch : [],
    };
  }

  // The live authenticated owner of this link, or null: a context that crossed the device
  // boundary with a device id and a live authentication. Mesh hands a fresh view object each
  // read, so only these fields are compared, never the object.
  _owner() {
    const c = this.link.current;
    if (!c || c.authed !== true || c.released === true) return null;
    const deviceId = str(c.deviceId, 64);
    if (!deviceId) return null;
    return { deviceId, pair: str(c.pairId, 200), socket: c.ws || c.conn || null };
  }

  _boundUdid(peer = this._owner()?.deviceId || '') {
    return peer ? str((this.cfg().device || {})[peer], 64).toUpperCase() : '';
  }

  // ---- the update promise ----
  // A want for TwinDesk's release is bound to the authenticated owner (its device and pairing
  // lifetime), the physical target and one binding lifetime. Any rebind (also A-B-A), identity
  // change or replacement connection, feature off, Stop or cancellation starts a new lifetime, so
  // an answer to the old want can no longer start an install.

  _syncBinding() {
    const o = this._owner();
    const target = o ? this._boundUdid(o.deviceId) : '';
    const key = o ? `${o.deviceId}|${o.pair}|${target}` : '';
    // A replacement connection for the same device and pairing is still a new owner.
    const replaced = !!(o && o.socket && this.binding.socket && o.socket !== this.binding.socket);
    if (key === this.binding.key && !replaced) {
      if (o && o.socket) this.binding.socket = o.socket; // the first view that names the connection
      return;
    }
    this.binding = { key, target, lifetime: this.binding.lifetime + 1, token: '', socket: o ? o.socket : null };
    this.grant = null;
  }

  // The live owner's identity for a run: the binding lifetime it was started under.
  _ownerId() {
    this._syncBinding();
    return this.binding.key ? `${this.binding.key}#${this.binding.lifetime}` : '';
  }

  _dropBinding() {
    this.binding = { key: '', target: '', lifetime: this.binding.lifetime + 1, token: '', socket: null };
    this.grant = null;
  }

  // The opaque target for this binding lifetime (stable for it, no physical identifier in it).
  // No authenticated owner, no target: nothing can be promised.
  _updateTarget() {
    this._syncBinding();
    if (!this.binding.key) return '';
    if (!this.binding.token) this.binding.token = crypto.randomBytes(12).toString('hex');
    return this.binding.token;
  }

  _policy() {
    const c = this.cfg();
    const bound = this._owner() ? this._boundUdid() : '';
    const seen = this._ios() ? this._udid({ session: true }) : '';
    const on = (u) => !u || (c.deviceAuto || {})[u] !== false;
    return { on: c.on === true, auto: c.auto !== false, update: c.update === true, ask: c.how === 'ask',
      deviceAuto: on(bound) && on(seen) };
  }

  // Automatic updates are permitted now: the feature, the global switch, the update setting and this device.
  _autoUpdate() {
    const p = this._policy();
    return p.on && p.auto && p.update && p.deviceAuto;
  }

  // True while the promise still belongs to this binding and, for an automatic one, its policy holds.
  // An explicit now promise survives unrelated automation changes, but not a rebind or the feature off.
  _grantOk(g) {
    if (!g || this.cfg().on !== true) return false;
    if (g.lifetime !== this.binding.lifetime || g.target !== this.binding.target) return false;
    return g.now || samePolicy(g.policy, this._policy());
  }

  _syncGrants() {
    this._syncBinding();
    if (this.grant && !this._grantOk(this.grant)) this.grant = null;
  }

  // The promise for this want: the same one while the binding, version, now flag and policy are
  // unchanged (so an unchanged echo keeps its strings), else a fresh one-shot request.
  _grant(version, now) {
    const token = this._updateTarget();
    const policy = this._policy();
    const g = this.grant;
    if (g && g.token === token && g.target === this.binding.target && g.lifetime === this.binding.lifetime
        && g.version === version && g.now === now && samePolicy(g.policy, policy)) return g;
    this.grant = { request: crypto.randomBytes(18).toString('hex'), token, target: this.binding.target, udid: this._udid({ session: true }), version, now, policy, lifetime: this.binding.lifetime };
    return this.grant;
  }

  // What the phone's update start may do: {tag} ('' for a legacy start) or {error}. Present fields
  // are checked strictly; a negotiated answer may never fall back to a plain refresh.
  _pin(m, udid) {
    const has = (k) => m[k] !== undefined;
    const bad = (message, kind = 'other') => ({ error: { kind, message } });
    if (has('updateV') && m.updateV !== 1) return bad('This computer doesn’t understand that TwinDesk update');
    if (has('updateTarget') && (typeof m.updateTarget !== 'string' || !UPDATE_TOKEN.test(m.updateTarget))) return bad('That TwinDesk update request is malformed');
    if (has('updateRequest') && (typeof m.updateRequest !== 'string' || !UPDATE_TOKEN.test(m.updateRequest))) return bad('That TwinDesk update request is malformed');
    if (has('updateTag') && !tagOf(m.updateTag)) return bad('That TwinDesk release name is malformed');
    const negotiated = has('updateV') || has('updateTarget') || has('updateRequest') || has('updateTag');
    // A legacy start (no new field) is a plain update only when no promise is outstanding.
    if (!negotiated) return this.grant ? bad('That TwinDesk update request expired') : { tag: '' };
    if (!has('updateTarget') || m.updateTarget !== this._updateTarget()) return bad('Link this TwinDesk session to the iPhone or iPad on the Mac', 'device');
    const g = this.grant;
    if (g && g.udid && udid && g.udid !== udid) return bad('Link this TwinDesk session to the iPhone or iPad on the Mac', 'device');
    if (has('updateRequest') && (!g || g.request !== m.updateRequest || !this._grantOk(g))) return bad('That TwinDesk update request expired');
    if (!has('updateTag')) return has('updateRequest') || has('updateV') ? bad('That TwinDesk update request has no release') : { tag: '' };
    const tag = tagOf(m.updateTag);
    // The request's promised release and the release this computer knows now must both be the one
    // the phone confirmed: a promise for a release since superseded cannot start either.
    const promised = has('updateRequest') && g ? g.version : '';
    if ((promised && !sameRelease(tag, promised)) || (this.latest && !sameRelease(tag, this.latest))) return bad('That TwinDesk release changed');
    if (!this.info || this.info.updatePin !== 1) return bad('This computer can’t install that TwinDesk release');
    return { tag: str(m.updateTag, 60) }; // the exact tag, its v included when the phone named one
  }

  // The picker may suggest the sole eligible device. Apple ID sessions always use their exact binding.
  _udid({ session = false } = {}) {
    const c = this.cfg();
    const local = this._local();
    if (local) {
      if (session) return '';
      const roster = this._roster();
      const focus = str(c.localDevice).toUpperCase();
      return roster[focus] ? focus : Object.keys(roster)[0] || '';
    }
    const have = new Set(this.devices.filter((d) => !this.developer || d.muxUdid).map((d) => d.udid));
    const bound = this._boundUdid();
    // An explicit pick is the only target: when that enrolled device is absent, no other device
    // is selected silently (not a wired one, not the single remaining one) and the page asks
    // again. The expiry match is a suggestion for the picker, and only when nothing is bound.
    if (!this.developer && bound) return have.has(bound) ? bound : '';
    if (!this.developer) {
      const mine = this._byPhone(have);
      if (mine) return mine;
    }
    if (this.developer && session) return have.has(bound) ? bound : '';
    const picked = this.developer ? c.appleDevice || bound || c.alone : this._ios() ? bound : c.alone;
    const exact = str(picked, 64).toUpperCase();
    if (!this.developer) {
      const wired = this.usbSerials().map((u) => u.toUpperCase()).find((u) => have.has(u));
      if (wired) return wired;
    }
    if (have.has(exact)) return exact;
    return have.size === 1 ? [...have][0] : '';
  }

  // The apps last seen on each device, kept for the next start (the 5 last looked at).
  _saveApps() {
    const keep = Object.fromEntries(Object.entries(this.apps).slice(-5));
    if (JSON.stringify(keep) !== JSON.stringify(this.cfg().apps || {})) this.setCfg({ apps: keep });
  }

  // The connected iPhone's own device among those seen: the one whose TwinDesk runs out when the
  // iPhone's own profile does (sign.state's expires), when exactly one does ('' otherwise).
  _byPhone(have) {
    const exp = this._ios() && this.phone ? this.phone.expires : 0;
    if (!exp) return '';
    const hits = [...have].filter((u) => (this.apps[u] || []).some((a) => a.twindesk && Math.abs(a.expires - exp) < 120));
    return hits.length === 1 ? hits[0] : '';
  }

  // The device found for the connected iPhone is kept as its own, so its apps are listed there
  // even while this computer doesn't see it (sign.info) and a later look starts from it. Only a
  // live owner (an authenticated, unreleased pairing) is remembered: a forgotten one keeps no
  // binding. An explicit binding is never replaced: it is the person's choice, not a guess.
  _remember(udid) {
    const owner = this._owner();
    if (!udid || !this._ios() || !owner || (this.cfg().device || {})[owner.deviceId]) return;
    this.setCfg({ device: { ...(this.cfg().device || {}), [owner.deviceId]: udid } });
  }

  _wireUdid(udid) { return this.devices.find((d) => d.udid === udid)?.muxUdid || udid; }

  // Older Mac caches have no record of the device that supplied the IPA.
  _cacheDirectory(udid) {
    if (!this.cacheDir || !this.developer) return this.cacheDir;
    return DEVICE_UDID.test(udid) ? path.join(this.cacheDir, udid) : '';
  }

  // The IPA kept for an app, by its bundle id as installed ('' none).
  _cached(bundleId, udid) {
    const dir = this._cacheDirectory(udid);
    if (!dir || ORIGINAL_APP.test(bundleId) || !/^[A-Za-z0-9.-]{1,200}$/.test(bundleId || '')) return '';
    const f = path.join(dir, `${bundleId}.ipa`);
    try { return fs.statSync(f).isFile() ? f : ''; } catch { return ''; }
  }

  // After an install: the IPA it came from is kept (or, TwinDesk's own release installed, its older copy goes).
  _cache(r, done) {
    const dir = this._cacheDirectory(r.udid);
    if (!dir || !/^[A-Za-z0-9.-]{1,200}$/.test(done.bundleId || '')) return;
    // A TwinDesk build installed from a file becomes the TwinDesk this computer refreshes with.
    const to = path.join(dir, TWINDESK.test(done.bundleId) ? TWINDESK_IPA : `${done.bundleId}.ipa`);
    try {
      if (!r.ipa) return; // TwinDesk from the kept copy, or downloaded and kept by the helper
      if (this.cfg().cache === false || path.resolve(r.ipa) === to) return;
      fs.mkdirSync(dir, { recursive: true });
      fs.copyFileSync(r.ipa, to);
    } catch {}
  }

  _tellPhone() {
    if (!this._ios()) return;
    if (this._local()) {
      this.link.send({ t: T.INFO, on: false, available: false });
      return;
    }
    const v = this.view;
    const udid = this._udid({ session: true });
    // Not seen right now: the apps as last looked at on the device that is this iPhone.
    const cur = this.link.current;
    const peer = cur && (cur.deviceId || cur.id);
    const known = v.udid || (peer ? (this.cfg().device || {})[peer] || '' : '');
    const apps = known === v.udid ? v.apps : (this.apps[known] || []).map((a) => ({ ...a, cached: !!this._cached(a.bundleId, known) }));
    // A Mac whose helper downloads one exact release can negotiate a pinned update. The target is
    // opaque and stable for this binding; the permission fields are the effective ones now.
    const update = this.info && this.info.updatePin === 1
      ? { updateV: 1, updateTarget: this._updateTarget(), updateAuto: this._autoUpdate(), updateAsk: this._policy().ask }
      : {};
    this.link.send({
      // Available once switched on here: the device is looked for when a refresh starts (it may be
      // seen over Wi-Fi only then). seen: the system sees it now (cable or Wi-Fi sync).
      // on: switched on here (the iPhone's app follows it); switched: just now, by the person here
      // (only then does an iPhone that is on follow it off).
      on: v.on, switched: this.switched,
      t: T.INFO, available: v.on && v.ready, seen: !!udid, anyIpa: v.anyIpa, anisette: v.anisette, keep: v.on && v.keep && (!this.developer || !!udid), days: v.days,
      apps, busy: !!v.run, latest: v.latest, autoUpdate: v.autoUpdate,
      ...update,
    });
  }

  _changed() {
    this._tellPhone();
    this.switched = false;
    this.emit('change');
  }

  // ---- the helper ----

  // One question, one answer (info, devices, apps).
  async _once(req) {
    const all = await this._lines(req);
    return all.length ? all[all.length - 1] : null;
  }

  // Every line a short request answers with (appids: the state, then the list).
  _lines(req) {
    return new Promise((resolve) => {
      let out = '';
      let p;
      try { p = spawn(this.bin, [], { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true }); } catch { return resolve([]); }
      const timer = setTimeout(() => p.kill(), 30000);
      p.stdout.on('data', (d) => { if (out.length < 4 * 1024 * 1024) out += d; });
      p.on('error', () => resolve([]));
      p.on('close', () => {
        clearTimeout(timer);
        resolve(out.split('\n').map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter((x) => x && typeof x === 'object'));
      });
      p.stdin.on('error', () => {});
      p.stdin.end(`${JSON.stringify(req)}\n`);
    });
  }

  // The Apple ID's app IDs, read with this computer's copy of the session (nothing is changed at Apple).
  async listIds() {
    if (this._local()) return;
    const udid = this._udid();
    const state = this._hasKept(udid) ? this.kept[udid] : null;
    if (!this.info || this.idsBusy) return;
    if (!state) { this.ids = { error: 'View app IDs needs the developer session stored on this computer' }; return this._changed(); }
    this.idsBusy = true;
    this.ids = { loading: true };
    this._changed();
    try {
      const out = await this._lines({ op: 'appids', state });
      if (this._local() || this._udid() !== udid || this.cfg().on !== true) return;
      const st = out.find((x) => x.ev === 'state');
      if (st && cleanState(st.state) && this._keep()) this._putKept(udid, cleanState(st.state));
      const v = out[out.length - 1] || {};
      this.ids = v.ev === 'appids' ? {
        at: Date.now(), team: str(v.team, 20), teamName: str(v.teamName, 100),
        max: Number.isFinite(v.max) ? v.max : null, available: Number.isFinite(v.available) ? v.available : null,
        list: (Array.isArray(v.ids) ? v.ids : []).slice(0, 200).map((a) => ({ id: str(a.id, 200), name: str(a.name, 100), expires: Number(a.expires) || 0 })),
      } : { error: str(v.message, 300) || 'Apple didn’t answer' };
    } finally {
      this.idsBusy = false;
    }
    this._changed();
  }

  // TwinDesk's own IPA as this computer keeps it (Store IPAs on): the last release downloaded, or a
  // build installed from a file. The helper checks it is TwinDesk before using it.
  _twindeskIpa(udid) {
    const dir = this._cacheDirectory(udid);
    if (!dir || this.cfg().cache === false) return '';
    const f = path.join(dir, TWINDESK_IPA);
    try { if (fs.statSync(f).isFile()) return f; } catch {}
    return this._cached(((this.apps[udid] || []).find((a) => a.twindesk) || {}).bundleId, udid);
  }

  // A refresh of an app that is on the device: the helper installs Apple's new profiles only, and
  // signs and installs the app again only when that can't be done (AltStore refreshes the same way).
  _refreshOnly(req, udid, bundleId) {
    const apps = this.apps[udid] || [];
    const app = bundleId ? apps.find((a) => a.bundleId === bundleId) : apps.find((a) => a.twindesk);
    if (app) req.profile_only = app.bundleId;
    return req;
  }

  // Refresh all: every app on the device in one run (the helper's refresh_all). TwinDesk's IPA is the
  // kept copy or the release; another app's is its kept IPA, needed only if it must be signed again.
  // Without other-IPA installs in this build, TwinDesk is the only app.
  _all(req, udid) {
    const anyIpa = !!(this.info && this.info.anyIpa);
    req.refresh_all = (this.apps[udid] || []).filter((a) => a.twindesk || anyIpa).map((a) => {
      const one = { bundle: a.bundleId };
      if (a.twindesk) one.twindesk = true;
      else if (this._cached(a.bundleId, udid)) one.ipa = this._cached(a.bundleId, udid);
      return one;
    });
    this._twinDesk(req, udid);
    return req;
  }

  // A run that installs TwinDesk itself: from the kept copy, else downloaded and then kept.
  // fresh (an update, or a kept copy older than the TwinDesk on the device would be): the latest
  // release is downloaded, and kept in place of the old copy.
  _twinDesk(req, udid, fresh = false, tag = '') {
    const kept = fresh || this._update(udid) ? '' : this._twindeskIpa(udid);
    if (kept) req.twindesk_ipa = kept;
    else {
      const dir = this._cacheDirectory(udid);
      if (dir && this.cfg().cache !== false) req.save_ipa = path.join(dir, TWINDESK_IPA);
    }
    // A pinned update names the release the phone confirmed: the helper downloads that exact tag.
    if (tag && this.info && this.info.updatePin === 1) req.update_tag = tag;
    return req;
  }

  // The helper and CoreDevice can report the same hardware over different transports.
  _look() {
    if (!this.scanTask) this.scanTask = this._scan().finally(() => {
      this.scanTask = null;
      if (this.rescan) { this.rescan = false; this._look(); }
    });
    return this.scanTask;
  }

  _clearAccountWarning(id) {
    const warning = this.accountWarnings.get(id);
    if (!warning) return;
    this.accountWarnings.delete(id);
    if (this.renewals.get(id)?.state === 'account') this.renewals.delete(id);
    const key = `true:${id}`;
    if (warning.error && this.results.get(key)?.error === warning.error) this.results.delete(key);
  }

  async _scan() {
    if ((!this.bin && !this.developer) || this.stopped) return;
    if (this.cfg().on !== true) { // off: nothing is looked at, and the apps last seen are forgotten
      this.accountStatus = 'unknown'; this.devListError = true; this.devices = []; this.apps = {}; this.localApps = {}; this.localArm = {}; this.armFloor = {};
      if (this.cfg().apps) this.setCfg({ apps: undefined });
      return this._changed();
    }
    const controller = new AbortController();
    this.scan = controller;
    const { signal } = controller;
    const local = this._local();
    if (!local) { this.localArm = {}; this.armFloor = {}; }
    this._release();
    try {
      const before = this._udid();
      const pendingAccounts = new Map(this.accountWarnings);
      const prefsKey = local && pendingAccounts.size ? this.developer.accountPrefsKey?.() : null;
      const [mux, core, , accountStatus] = await Promise.all([
        this.bin && !local ? this._once({ op: 'devices' }) : null,
        this.developer ? this.developer.list(signal).catch(() => null) : [],
        local && this.developer.stored ? this.developer.stored(signal).catch(() => null) : null,
        local ? this.developer.accountStatus?.(signal).catch(() => 'unknown') : null,
      ]);
      if (signal.aborted) return;
      if (local) this.accountStatus = accountStatus || 'unknown';
      // A plist rewrite invalidates an in-flight read. Only the pinned team's sign-out and return to ready count as recovery.
      if (local && pendingAccounts.size && prefsKey === this.developer.accountPrefsKey?.()) {
        for (const [id, warning] of pendingAccounts) {
          if (this.accountWarnings.get(id) !== warning) continue;
          if (accountStatus === 'signedOut') warning.sawSignedOut = true;
          if (accountStatus === 'ready' && warning.sawSignedOut && this.run?.udid !== id) this._clearAccountWarning(id);
        }
      }
      this.devListError = !Array.isArray(core);
      this.devices = mergeDevices(Array.isArray(mux?.devices) ? mux.devices : [], core || []);
      if (!local) this.devices = this.devices.slice(0, 20);
      if (local) this._recordDevices();
      const udid = this._udid();
      if (this.developer && before !== udid) this.ids = null;
      if (!local && udid && (!this.developer || udid === this._udid({ session: true })) && this.seed && !this.pending) { this.pending = { udid, state: this.seed }; this.seed = null; this._handOver(); }
      // The apps on the device this session is with; with an iPhone connected and more than one
      // device seen, on each (at most 5), so its TwinDesk tells which one it is (_byPhone).
      const devices = this.developer ? this.devices
        : this._ios() && this.devices.length > 1 ? this.devices.slice(0, 5)
        : this.devices.filter((d) => d.udid === udid);
      for (let i = 0; i < devices.length && !signal.aborted; i += 4) {
        await Promise.all(devices.slice(i, i + 4).map(async (d) => {
          if (local) {
            if (!this._roster()[d.udid] || !d.coreId || !['wifi', 'usb'].includes(d.connection) || this.run?.udid === d.udid) return;
            const epoch = this.devEpoch.get(d.udid);
            const checked = this.cfg().localInstalls?.[d.udid];
            const current = () => !signal.aborted && this.devEpoch.get(d.udid) === epoch
              && this.run?.udid !== d.udid && this.cfg().localInstalls?.[d.udid] === checked;
            try {
              const app = await this.developer.apps(d, signal);
              if (!current()) return;
              const installed = app?.bundleIdentifier === DEVELOPER_APP ? app : null;
              const version = str(installed?.version, 40);
              const build = str(installed?.bundleVersion, 40);
              this.localApps[d.udid] = { state: installed ? 'installed' : 'missing', version, build };
              if (checked && (checked.bundleId !== DEVELOPER_APP || !installed || (version && checked.version && version !== checked.version) || (build && checked.build && build !== checked.build))) {
                const receipts = { ...this.cfg().localInstalls };
                delete receipts[d.udid];
                this.setCfg({ localInstalls: receipts });
                if (this.results.get(`true:${d.udid}`)?.done) this.results.delete(`true:${d.udid}`);
              }
              await this._arm(d, installed, signal);
            } catch {
              if (current()) { delete this.localApps[d.udid]; delete this.localArm[d.udid]; }
            }
            return;
          }
          if (!d.muxUdid) return;
          const a = await this._once({ op: 'apps', udid: d.muxUdid });
          if (signal.aborted || !Array.isArray(a?.apps)) return;
          // A retired copy must not re-enter Refresh all as an ordinary cached app.
          this.apps[d.udid] = (cleanApps({ [d.udid]: a.apps.filter((x) => x && typeof x.bundleId === 'string' && !ORIGINAL_APP.test(x.bundleId)) })[d.udid] || [])
            .sort((p, q) => p.expires - q.expires);
        }));
      }
      if (!local) {
        this._saveApps();
        this._remember(this._udid());
      }
    } finally {
      this.scan = null;
    }
    if (signal.aborted) return;
    this._changed();
    this._auto();
    this._sayExpired();
  }

  _recordDevices() {
    const c = this.cfg();
    const roster = { ...this._roster() };
    let changed = !c.localDevices && Object.keys(roster).length > 0;
    for (const [id, old] of Object.entries(roster)) {
      const d = this.devices.find((d) => d.udid === id);
      if (!d?.coreId || !['usb', 'wifi'].includes(d.connection)) {
        delete this.localApps[id];
        delete this.localArm[id];
      }
      if (!d?.coreId) continue;
      if (old.coreId && old.coreId !== d.coreId) this._forgetDeveloperWork(id);
      if (old.name !== d.name || old.klass !== d.klass || old.coreId !== d.coreId) {
        roster[id] = { ...old, name: d.name, klass: d.klass, coreId: d.coreId };
        changed = true;
      }
    }
    if (changed) this.setCfg({ localDevices: roster });
  }

  // No receipt yet (TwinDesk installed some other way, or by an earlier build): a managed device,
  // with the fork just seen on it, is refreshed on the schedule of the profiles an install
  // would use (developer.profileExpiry). Never written to localInstalls: only an install made here is.
  async _arm(d, installed, signal) {
    const epoch = this.devEpoch.get(d.udid);
    const here = !!installed && installed.bundleIdentifier === DEVELOPER_APP;
    let armed = null;
    if (here && !this._receipt(d.udid) && d.coreId
        && this._roster()[d.udid] && typeof this.developer.profileExpiry === 'function') {
      const expires = await this.developer.profileExpiry(d.udid, signal).catch(() => 0);
      if (signal.aborted || epoch !== this.devEpoch.get(d.udid) || this.run?.udid === d.udid || this._receipt(d.udid)) return;
      if (Number.isInteger(expires) && expires * 1000 > Date.now()) armed = { expires, coreId: d.coreId };
    }
    // The schedule follows the earliest profiles this device was armed with: profiles renewed without
    // an install made here (a refresh that failed after its renewal) never move it later.
    if (!here || this._receipt(d.udid) || this.armFloor[d.udid]?.coreId !== d.coreId) delete this.armFloor[d.udid];
    if (!armed) { delete this.localArm[d.udid]; return; }
    const since = Math.min(armed.expires, this.armFloor[d.udid]?.expires || armed.expires);
    this.armFloor[d.udid] = { expires: since, coreId: d.coreId };
    this.localArm[d.udid] = { ...armed, since };
  }

  // The armed fallback for this device, while it still holds: no receipt, the same paired device,
  // still managed, still seen installed, profiles not yet run out.
  _armed(udid) {
    const a = this.localArm[udid];
    const d = this.devices.find((x) => x.udid === udid);
    if (!a || this._receipt(udid) || this.localApps[udid]?.state !== 'installed' || !d?.coreId || d.coreId !== a.coreId
        || !this._roster()[udid] || !(a.expires * 1000 > Date.now())) return null;
    return a;
  }

  _write(obj) {
    const p = this.run && this.run.proc;
    if (p && p.stdin.writable) p.stdin.write(`${JSON.stringify(obj)}\n`);
  }

  // A signing run: the request's first line in, its events out to onEvent until it ends.
  _start(run, req) {
    this.last = null;
    this.run = { step: 'start', percent: 0, need: null, seen: [], ipa: req.ipa || '', ...run };
    if (req.refresh_all) {
      const names = new Map((this.apps[run.udid] || []).map((a) => [a.bundleId, a]));
      this.run.items = req.refresh_all.map((a) => ({ bundleId: a.bundle, name: (names.get(a.bundle) || {}).name || a.bundle, twindesk: !!a.twindesk, status: 'wait' }));
    }
    const r = this.run;
    let buf = '';
    let p;
    try { p = spawn(this.bin, [], { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true }); } catch { return this._end({ kind: 'other', message: 'The signing helper didn’t start' }); }
    r.proc = p;
    p.stdin.on('error', () => {});
    p.on('error', () => { if (this.run === r) this._end({ kind: 'other', message: 'The signing helper didn’t start' }); });
    p.stdout.on('data', (d) => {
      buf += d;
      if (buf.length > MAX_LINE * 2) return p.kill();
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i);
        buf = buf.slice(i + 1);
        let ev = null;
        try { ev = JSON.parse(line); } catch { continue; }
        if (ev && typeof ev.ev === 'string' && this.run === r) this._event(r, ev);
      }
    });
    p.on('close', () => { if (this.run === r) this._end(r.failed || (r.finished ? null : { kind: 'other', message: 'The signing helper stopped' }), r.finished); });
    p.stdin.write(`${JSON.stringify({ ...req, udid: this._wireUdid(req.udid) })}\n`);
    this._changed();
  }

  _event(r, ev) {
    const toPhone = r.from === 'phone';
    if (toPhone && r.owner !== this._ownerId()) return this._end({ kind: 'gone', message: 'The device disconnected' });
    switch (ev.ev) {
      case 'key': if (toPhone) this.link.send({ t: T.KEY, pub: b64(ev.pub, 64) }); return;
      case 'step': r.step = str(ev.step, 20); r.percent = 0; r.need = null; if (!r.seen.includes(r.step)) r.seen.push(r.step); break;
      case 'progress': {
        const step = str(ev.step, 20) || 'install';
        if (step !== r.step) { r.step = step; r.need = null; if (!r.seen.includes(step)) r.seen.push(step); }
        r.percent = Math.max(0, Math.min(100, Number(ev.percent) || 0));
        break;
      }
      case 'need2fa':
        r.need = { what: 'code', sms: ev.sms === true, error: str(ev.error), numbers: Array.isArray(ev.numbers) ? ev.numbers.slice(0, 10).map((n) => ({ id: Number(n.id) || 0, number: str(n.number, 40) })) : [] };
        break;
      case 'needcert':
        // Any of them may be revoked, when the person picks it: another tool's only after a warning.
        r.need = { what: 'cert', certs: Array.isArray(ev.certs) ? ev.certs.slice(0, 20).map((c) => ({ serial: str(c.serial, 80), name: str(c.name, 100), machine: str(c.machine, 100), expires: Number(c.expires) || 0, ours: c.ours === true || c.machine === 'TwinDesk' })) : [] };
        break;
      case 'state':
        if (toPhone) break; // sealed: the iPhone's to open
        this._gotState(r.udid, cleanState(ev.state));
        return;
      case 'note': r.note = str(ev.message, 300); this._changed(); return; // said on this page only
      case 'item': {
        // One app of a Refresh all: profile (asked of Apple), sign, done, skip or failed.
        const it = r.items && r.items.find((x) => x.bundleId === str(ev.bundleId));
        const status = str(ev.status, 10);
        if (!it || !['profile', 'sign', 'done', 'skip', 'failed'].includes(status)) return;
        Object.assign(it, { status, expires: Number(ev.expires) || 0, kind: str(ev.kind, 20), message: str(ev.message, 300), detail: str(ev.detail, 300), until: Number(ev.until) || 0, profileOnly: ev.profileOnly === true });
        if (status === 'done' || status === 'skip' || status === 'failed') this.tried.set(`${r.udid} ${it.bundleId}`, Date.now());
        if (toPhone) this.link.send({ t: T.EV, ev: 'item', bundleId: it.bundleId, name: it.name, status, expires: it.expires, kind: it.kind, message: it.message, until: it.until });
        this._changed();
        return;
      }
      case 'done': r.finished = { expires: Number(ev.expires) || 0, bundleId: str(ev.bundleId), device: str(ev.device, 80), profileOnly: ev.profileOnly === true };
        if (ev.all === true) Object.assign(r.finished, { all: true, done: Number(ev.done) || 0, skipped: Number(ev.skipped) || 0, failed: Number(ev.failed) || 0 });
        break;
      case 'error': r.failed = { kind: str(ev.kind, 20) || 'other', code: Number.isFinite(ev.code) ? ev.code : null, message: str(ev.message, 300), detail: str(ev.detail, 300) }; break;
      default: return;
    }
    // The iPhone gets the events as they are (its sealed state among them), cut to what it shows.
    if (toPhone) {
      const out = { t: T.EV, ev: ev.ev };
      if (ev.ev === 'state') out.box = b64(ev.box, MAX_LINE);
      else if (ev.ev === 'need2fa' || ev.ev === 'needcert') Object.assign(out, r.need);
      else if (ev.ev === 'done') Object.assign(out, r.finished);
      else if (ev.ev === 'error') Object.assign(out, r.failed);
      else Object.assign(out, { step: r.step, percent: r.percent });
      this.link.send(out);
    }
    // The helper's last word (its state came before it): the run is over, whatever it does next.
    if (r.finished || r.failed) return this._end(r.failed, r.finished);
    this._changed();
  }

  // A state made by a run answered here: for the iPhone's app (now, or when it connects) and, when
  // this computer keeps a copy, the vault.
  _gotState(udid, state) {
    if (!state || !udid) return;
    this.pending = { udid, state };
    if (this._keep()) this._putKept(udid, state);
    this._handOver();
  }

  _handOver() {
    if (!this.pending || !this._ios() || this._udid({ session: true }) !== this.pending.udid) return;
    this.link.send({ t: T.KEEP, state: this.pending.state });
    this.pending = null;
    this.emit('handed');
  }

  _end(failed, done) {
    const r = this.run;
    if (!r) return;
    this.run = null;
    if (r.proc && r.proc.exitCode === null) r.proc.kill();
    if (!failed && done && r.from !== 'developer') {
      this._cache(r, done);
      const app = (this.apps[r.udid] || []).find((a) => a.bundleId === done.bundleId);
      if (app && done.expires) app.expires = done.expires;
      // The device this iPhone's app is on, for the next time it isn't on its cable.
      const cur = this._owner();
      if (r.from === 'phone' && cur && r.owner === this._ownerId() && this._ios() && r.udid) this.setCfg({ device: { ...(this.cfg().device || {}), [cur.deviceId]: r.udid } });
    }
    this.last = failed ? { error: failed, from: r.from } : { done: done || {}, from: r.from, at: Date.now() };
    if (r.from === 'developer' && done) this.last.refreshed = r.wasInstalled;
    if (r.items) this.last.items = r.items;
    if (this.developer) {
      this.last.udid = r.udid;
      this.results.set(`${r.from === 'developer'}:${r.udid}`, this.last);
    }
    if (failed && r.from === 'phone' && failed.kind === 'gone') this.last = null;
    this._changed();
    if (r.from !== 'developer') this._look();
  }

  // ---- runs ----

  _ipa(ipa) {
    // An IPA the person picked: a file of theirs ending in .ipa, as it is on disk.
    try {
      let p = String(ipa.path || '');
      if (p.startsWith('~')) p = path.join(os.homedir(), p.slice(1));
      const real = fs.realpathSync(path.resolve(p));
      const st = fs.statSync(real);
      const home = fs.realpathSync(os.homedir());
      if (!/\.ipa$/i.test(real) || !st.isFile() || st.size > MAX_IPA) return '';
      if (ipa.fromPhone && (!real.startsWith(home + path.sep) || (ipa.size && st.size !== ipa.size))) return '';
      return real;
    } catch {
      return '';
    }
  }

  _ready(reply, udid = this._udid()) {
    const no = (message, kind = 'other') => { reply({ kind, message }); return ''; };
    if (this._local() || !this.info) return no('The signing helper isn’t in this build');
    if (this.cfg().on !== true) return no('TwinDesk iPhone is off on this computer');
    if (this.run) return no('A refresh is already running', 'busy');
    if (!udid) return no(this.devices.length ? 'Choose which iPhone this is on the computer' : 'This computer doesn’t see the iPhone: connect its cable once and tap Trust', 'device');
    return udid;
  }

  // The iPhone asks for a refresh (or an install of a file it sent): sealed from here on.
  // The iPhone just came to the front for it (a notification tapped): the system may see it over
  // Wi-Fi only a moment later, so it's looked for a while first.
  async _phoneStart(m) {
    const owner = this._ownerId();
    const request = this.phoneStart = {};
    const fail = (e) => { if (this._ownerId() === owner) this.link.send({ t: T.EV, ev: 'error', ...e }); };
    const until = Date.now() + DEVICE_WAIT_MS;
    const udidForPhone = () => this._udid({ session: true });
    if (this.developer && !(this.cfg().device || {})[this._owner()?.deviceId]) {
      this.phoneStart = null;
      return fail({ kind: 'device', message: 'Link this TwinDesk session to the iPhone or iPad on the Mac' });
    }
    while (this.info && this.cfg().on === true && !this.run && !udidForPhone()
        && this.phoneStart === request && this._ownerId() === owner && !this._local() && Date.now() < until) {
      this.link.send({ t: T.EV, ev: 'step', step: 'find', percent: 0 });
      await this._look();
      if (!udidForPhone()) await new Promise((res) => setTimeout(res, 4000));
    }
    if (this.phoneStart !== request || this._ownerId() !== owner || this._local()) return;
    this.phoneStart = null;
    const udid = this._ready(fail, udidForPhone());
    if (!udid) return;
    // Recheck after the wait: the binding and the policy may have moved while the device was looked for.
    const pin = m.update === true && !m.app && !m.ipa ? this._pin(m, udid) : null;
    if (pin?.error) return fail(pin.error);
    if (pin && m.updateRequest !== undefined) this.grant = null; // one-shot: the request is used up
    const req = { op: 'install', sealed: true, udid };
    if (m.fresh === true) req.new_cert = true; // Start over, from the iPhone: TwinDesk's certificate revoked, a new one made
    // An app installed from here before, by its kept IPA; TwinDesk itself too when its IPA is kept
    // (a build installed from a file stays that build), else TwinDesk's latest release.
    const again = m.app ? this._cached(str(m.app), udid) : '';
    if (m.all === true) this._all(req, udid);
    else if (m.update === true && !m.app && !m.ipa) this._twinDesk(req, udid, true, pin?.tag || ''); // Update TwinDesk: the release, signed and installed
    else if (!m.app && !m.ipa) { this._twinDesk(req, udid); this._refreshOnly(req, udid); }
    else if (again && this.info.anyIpa) { req.ipa = again; this._refreshOnly(req, udid, str(m.app)); }
    else if (m.app && this.info.anyIpa && (this.apps[udid] || []).some((a) => a.bundleId === str(m.app))) { req.no_ipa = true; this._refreshOnly(req, udid, str(m.app)); }
    else if (m.app) return fail({ kind: 'other', message: 'That app isn’t on the device' });
    else if (m.ipa) {
      if (!this.info.anyIpa) return fail({ kind: 'other', message: 'This computer’s TwinDesk only installs TwinDesk' });
      req.ipa = this._ipa({ path: str(m.ipa.path, 1000), size: Number(m.ipa.size) || 0, fromPhone: true });
      if (!req.ipa) return fail({ kind: 'other', message: 'That file isn’t on the computer yet' });
    }
    this._start({ from: 'phone', udid, owner }, req);
  }

  // Typed in this window: {email, password}. Nothing of it is kept.
  signIn({ email, password, udid: expected }) {
    if (this.developer && expected !== this._udid()) return;
    const udid = this._ready((e) => { this.last = { error: e, from: 'here' }; this.emit('change'); });
    if (!udid) return;
    const req = { op: 'install', udid, email: str(email, 200), password: str(password, 500) };
    const known = (this.pending && this.pending.udid === udid && this.pending.state) || (this._hasKept(udid) ? this.kept[udid] : null);
    if (known) req.state = known; // the same certificate and identity as before
    const ipa = this._chosenIpa(udid);
    if (ipa) req.ipa = ipa;
    else this._twinDesk(req, udid);
    this.ipa = '';
    this._start({ from: 'here', udid }, req);
  }

  // A saved session to install with instead of the password: this device's kept copy, else one this
  // computer keeps for another device (the same Apple ID registers this one too). {udid, email} or null.
  // Only one the helper will take without a password: ios-signer/src/main.rs uses a kept session
  // only with more than a day left, so one nearer its end is not offered (a typed password still is).
  // No expiry known: offered, and the helper decides from the state.
  _saved(udid) {
    if (!udid || !this._keep()) return null;
    const ok = (f) => !!(f && f.signedIn && (!f.until || f.until > Date.now() + SESSION_MARGIN_MS));
    const own = this._factsOf(udid);
    if (ok(own)) return { udid, email: own.email || '' };
    const all = this.cfg().keptFacts;
    if (!all || typeof all !== 'object') return null;
    // The card was shown while this device's own signed-in copy was usable, and it crossed the
    // margin before the click: another device's copy may stand in only for the same Apple ID.
    // Never another account, and never when either identity is unknown: that would sign this
    // device with an account the person did not choose.
    const account = (f) => str(f && f.email, 200).trim().toLowerCase();
    const owner = own && own.signedIn ? account(own) : null;
    const other = Object.keys(all).find((u) => u !== udid && ok(all[u])
      && (owner === null || (!!owner && account(all[u]) === owner)));
    return other ? { udid: other, email: str(all[other].email, 200) } : null;
  }

  // The saved session for a click, resolved once against what the page showed
  // ({for, udid, email}): {saved, stale, phone}. The page's binding is the only thing a click may
  // act on: with none, no saved copy is chosen and only the phone path the page showed is left.
  // A binding for another target, a missing or expired current copy, or a changed account is
  // stale and refused. Two known identities must be equal (trimmed, case-insensitive) even on
  // the same device; two unknown ones match only on the same device.
  _savedFor(udid, shown) {
    const now = this._saved(udid);
    if (!shown || typeof shown !== 'object') return { saved: null, stale: false, phone: true };
    const same = (v) => str(v, 64).toUpperCase();
    if (!udid || same(shown.for) !== same(udid)) return { saved: null, stale: true, phone: false };
    if (!now) return { saved: null, stale: true, phone: false };
    const account = (v) => str(v, 200).trim().toLowerCase();
    const was = account(shown.email);
    const is = account(now.email);
    if (was && is) return was === is ? { saved: now, stale: false, phone: false } : { saved: null, stale: true, phone: false };
    if (!was && !is && now.udid === same(shown.udid)) return { saved: now, stale: false, phone: false };
    return { saved: null, stale: true, phone: false };
  }

  // Install (Install, Reinstall, an IPA chosen here) with the saved session: no Apple ID or password
  // typed. The state it makes is this device's, kept and handed to its app as a sign-in's is.
  installSaved({ saved: shown } = {}) {
    const udid = this._ready((e) => { this.last = { error: e, from: 'here' }; this.emit('change'); });
    if (!udid) return;
    const { saved: s, stale } = this._savedFor(udid, shown);
    const state = s && this.kept[s.udid];
    if (!state) {
      this.last = { error: { kind: 'auth', message: stale
        ? 'No saved session for the Apple ID shown: it expired or changed. Check it and try again'
        : 'No saved session: sign in with your Apple ID and password' }, from: 'here' };
      return this.emit('change');
    }
    const req = { op: 'install', udid, state };
    if (this.ipa) req.ipa = this.ipa;
    else this._twinDesk(req, udid);
    this.ipa = '';
    this._start({ from: 'here', udid }, req);
  }

  // With this computer's kept copy, no iPhone app needed.
  refreshKept({ update = false, target, automatic = false, app = '' } = {}) {
    const udid = this._ready((e) => { this.last = { error: e, from: 'kept' }; this.emit('change'); }, target);
    if (!udid) return;
    if (!this.kept[udid]) return;
    if (!this.cfg().keptFacts) this._saveFacts(); // a copy kept before the facts were
    const req = { op: 'install', udid, state: this.kept[udid] };
    if (update) {
      this._twinDesk(req, udid, true);
      this._start({ from: 'kept', udid, update: true, automatic }, req);
      return;
    }
    if (app) {
      const file = this._cached(app, udid);
      if (file) req.ipa = file;
      else req.no_ipa = true;
      this._refreshOnly(req, udid, app);
    } else if (!automatic && this._chosenIpa(udid)) {
      req.ipa = this._chosenIpa(udid);
      this.ipa = '';
    } else {
      this._twinDesk(req, udid);
      this._refreshOnly(req, udid);
    }
    this._start({ from: 'kept', udid, automatic }, req);
  }

  refreshAllDeveloper() {
    if (!this._local() || !this.cfg().on || this.stopped) return;
    if (this.batchTask) return this.batchTask;
    this.devBatch = Object.values(this._roster()).map(({ udid, name }) => ({ udid, name: name || udid, status: 'wait',
      installed: !!this._receipt(udid) || this.localApps[udid]?.state === 'installed' }));
    this.batchTask = Promise.all(this.devBatch.map((item) => this.installDeveloper(item.udid, false, item)))
      .finally(() => { this.batchTask = null; });
    return this.batchTask;
  }

  installDeveloper(udid, automatic = false, batchItem = null) {
    if (!DEVICE_UDID.test(udid) || !this._local() || !this.cfg().on || this.stopped || !this._roster()[udid]) return Promise.resolve(null);
    if (!automatic && !batchItem && !this.batchTask) this.devBatch = [];
    const epoch = this.devEpoch.get(udid);
    const prior = [this.devJob, ...this.devQueue].find((job) => job && job.udid === udid && job.epoch === epoch);
    if (prior) {
      if (batchItem) {
        prior.batchItem = batchItem;
        if (prior === this.devJob) batchItem.status = 'running';
      }
      if (!automatic) prior.automatic = false;
      return prior.promise;
    }
    const job = { udid, automatic, epoch, batchItem };
    job.promise = new Promise((resolve) => { job.resolve = resolve; });
    this.devQueue.push(job);
    this._drainDeveloper();
    this._changed();
    return job.promise;
  }

  async _drainDeveloper() {
    if (this.devJob) return;
    while (this.devQueue.length) {
      const job = this.devQueue.shift();
      this.devJob = job;
      if (job.batchItem) job.batchItem.status = 'running';
      let done = null;
      try {
        done = await this._installDeveloper(job);
      } finally {
        if (job.batchItem?.status === 'running') job.batchItem.status = done ? 'done' : 'failed';
        this.devJob = null;
        job.resolve(done);
      }
    }
    this._changed();
    if (this.scanTask) this.rescan = true;
    this._look();
    this._auto();
  }

  async _installDeveloper(job) {
    const { udid, automatic, epoch } = job;
    const c = this.cfg();
    if (!this._local() || !c.on || this.stopped || !this._roster()[udid] || epoch !== this.devEpoch.get(udid)) return null;
    const selected = this.devices.find((d) => d.udid === udid);
    const previous = this._receipt(udid);
    const armed = automatic && !previous ? this._armed(udid) : null;
    if (automatic && (!(previous || armed) || c.auto === false || c.deviceAuto?.[udid] === false)) return null;
    this.tried.set(`developer ${udid}`, Date.now());
    const controller = new AbortController();
    const r = { from: 'developer', udid, automatic, step: 'start', seen: [], percent: 0, controller,
      wasInstalled: !!previous || this.localApps[udid]?.state === 'installed' };
    const note = (what) => {
      if (r.automatic) this.log(`[ios-developer] automatic refresh for ${udid} (${previous ? 'install receipt' : 'cached profiles'}): ${what}`);
      else this.log(`[ios-developer] refresh for ${udid}: ${what}`);
    };
    let loggedFailure = '';
    // The same failure rethrown is logged once. A different command is logged as well.
    const noteFailure = (what) => {
      if (!what || what === loggedFailure || (loggedFailure && what.endsWith(loggedFailure))) return;
      loggedFailure = what;
      note(what);
    };
    note('started');
    this.scan?.abort(); // discard pre-install app and profile observations
    this.run = r;
    if (!this.accountWarnings.has(udid)) this.results.delete(`true:${udid}`);
    this._changed();
    try {
      if (!selected?.coreId || ['unknown', 'offline'].includes(selected.connection)) {
        throw Object.assign(new Error('Device is unavailable'), { kind: 'device' });
      }
      const accountRecheck = () => (this.accountWarnings.has(udid) ? { recheckAccount: true } : {});
      const options = {
        minExpiry: previous?.expires || 0, requireNewer: automatic, keepNewerInstalled: automatic,
        // Profiles are renewed (profile-only) when they run out within cfg.days, and always on Refresh now.
        renewWithin: (Number.isInteger(c.days) && c.days >= 1 && c.days <= 6 ? c.days : 3) * 86400, force: !automatic,
        ...accountRecheck(),
        onRenewal: (renewal) => {
          if (this.run !== r || controller.signal.aborted) return;
          const notice = { udid, state: str(renewal?.state, 20), message: str(renewal?.message, 250), command: str(renewal?.command, 250), at: Date.now() };
          if (notice.state === 'account') {
            const prior = this.accountWarnings.get(udid);
            r.accountWarning = { message: notice.message,
              error: prior?.message === notice.message ? prior.error : null };
            this.accountWarnings.set(udid, r.accountWarning);
          } else if (notice.state === 'current' || notice.state === 'renewed') this._clearAccountWarning(udid);
          this.renewals.set(udid, notice);
          this._changed();
          if (notice.command) noteFailure(notice.command);
        },
      };
      let done, refusal;
      try {
        done = await this.developer.install(selected, controller.signal, options);
      } catch (error) {
        if (!automatic || job.automatic || error.kind !== 'version') throw error;
        refusal = error.message;
      }
      // A joined manual request can still install when only an automatic check blocked the attempt.
      if (!done && automatic && !job.automatic) {
        controller.signal.throwIfAborted();
        note(refusal ? `skipped, ${refusal}` : 'skipped, no newer profiles');
        r.automatic = false;
        r.accountWarning = null;
        const again = { ...options, requireNewer: false, keepNewerInstalled: false, force: true, ...accountRecheck() };
        if (!this.accountWarnings.has(udid)) delete again.recheckAccount;
        done = await this.developer.install(selected, controller.signal, again);
      }
      controller.signal.throwIfAborted();
      if (!done) {
        note('skipped, no newer profiles');
        this.run = null;
        this._changed();
        return null;
      }
      this.setCfg({ localDevices: this._roster(), localInstalls: { ...this.cfg().localInstalls, [udid]: done } });
      this.localApps[udid] = { state: 'installed', version: done.version, build: done.build };
      delete this.localArm[udid];
      delete this.armFloor[udid];
      note(`installed, profiles until ${new Date(done.expires * 1000).toISOString()}`);
      this._end(null, done);
      return done;
    } catch (error) {
      if (epoch !== this.devEpoch.get(udid) || !this._roster()[udid] || !this._local() || !this.cfg().on || this.stopped) {
        if (this.run === r) this.run = null;
        return null;
      }
      const failed = controller.signal.aborted ? { kind: 'stopped', message: 'Stopped' }
        : { kind: error.kind || 'other', message: error.kind === 'device' ? str(error.message, 250)
          : (error.command || (!error.code ? str(error.message, 250) : 'Could not prepare or install TwinDesk')) };
      noteFailure(`failed: ${failed.message}`);
      if (r.accountWarning && failed.kind === 'xcode' && failed.message === r.accountWarning.message) r.accountWarning.error = failed;
      this._end(failed);
      return null;
    }
  }

  // Refresh now, whichever way there is: the kept copy, or the iPhone's app.
  refresh(expected) {
    const udid = this._udid();
    if (this.developer && expected !== udid) return;
    if (this._local()) return;
    if (this._hasKept(udid)) return this.refreshKept();
    if (this._ios() && (!this.developer || (udid && udid === this._udid({ session: true }))) && this.phone && this.phone.signedIn && !this._chosenIpa(udid)) return this._want({ now: true });
    // The iPhone is only near over Bluetooth: it's invited, and asked once it's back.
    const near = this._near().filter((d) => !this.developer || (udid && this._boundUdid(d.id) === udid));
    if (!this._ios() && near.length) {
      this.queued = { now: true, udid };
      this.invitedAt = 0;
      this._invite(near);
      this.last = { info: 'Waking TwinDesk on the iPhone over Bluetooth…' };
      this.emit('change');
    }
  }

  // Refresh all: this computer's copy of the session, or the iPhone's app (asked now; it starts the
  // run with sign.start {all}). Only near over Bluetooth: invited, and asked once it's back.
  refreshAll(expected, automatic = false) {
    const udid = this._udid();
    if (this.developer && (!udid || expected !== udid)) return;
    if (this._local() || this.run || !this.info) return;
    if (this._hasKept(udid)) {
      if (!this._ready((e) => { this.last = { error: e, from: 'kept' }; this.emit('change'); })) return;
      if (!this.cfg().keptFacts) this._saveFacts();
      const state = this.kept[udid];
      if (!state) return;
      this._start({ from: 'kept', udid, all: true, automatic }, this._all({ op: 'install', udid, state }, udid));
      return;
    }
    if (this._ios() && this.phone && this.phone.signedIn &&
      (!this.developer || udid === this._udid({ session: true }))) return this._want({ now: true, all: true });
    if (!this._ios() && this._near().length) {
      this.queued = { now: true, all: true };
      this.invitedAt = 0;
      this._invite();
      this.last = { info: 'Waking TwinDesk on the iPhone over Bluetooth…' };
      this.emit('change');
    }
  }

  // Expired apps signed again, all in one run (Refresh all): with the saved session, an Apple ID and
  // password typed here, or the iPhone's own App refresh when TwinDesk there still runs. udid: the
  // device the page showed, picked first when several are seen.
  revive({ udid, email, password, saved: shown } = {}) {
    if (this.run || !this.info) return;
    const asked = typeof udid === 'string' ? udid : '';
    if (asked && asked !== this._udid() && this.devices.some((d) => d.udid === asked)) this.set({ udid: asked });
    const fail = (e) => { this.last = { error: e, from: 'here' }; this.emit('change'); };
    const u = this._ready(fail);
    if (!u) return;
    // The device whose card was shown is the only one signed: if it left meanwhile, _ready can
    // resolve another device, and that one is refused (as refreshAll refuses a device not shown).
    if (asked && u !== asked) return fail({ kind: 'device', message: 'That iPhone or iPad is no longer connected: plug it in and try again' });
    const req = this._all({ op: 'install', udid: u }, u);
    if (!req.refresh_all.length) return fail({ kind: 'other', message: 'There’s nothing to refresh on the device' });
    for (const a of req.refresh_all) this.tried.set(`${u} ${a.bundle}`, Date.now());
    if (typeof email === 'string' && email.trim() && typeof password === 'string' && password) {
      Object.assign(req, { email: str(email.trim(), 200), password: str(password, 500) });
      const known = (this.pending && this.pending.udid === u && this.pending.state) || (this._hasKept(u) ? this.kept[u] : null);
      if (known) req.state = known; // the same certificate and identity as before
      return this._start({ from: 'here', udid: u, all: true }, req);
    }
    const { saved: s, stale, phone } = this._savedFor(u, shown);
    const state = s && this.kept[s.udid];
    if (state) {
      req.state = state;
      return this._start({ from: 'kept', udid: u, all: true }, req);
    }
    // What the card showed is no longer what a saved install would use: refuse, rather than sign
    // with another account or quietly take another path.
    if (stale) return fail({ kind: 'auth', message: 'No saved session for the Apple ID shown: it expired or changed. Check it and try again' });
    // The iPhone's app refreshes only the device this session is bound to. A USB selection that
    // stays on another device must not ask the live session, and must not queue it: a later state
    // from that session would refresh the wrong device. refreshAll uses the same check. With no
    // developer split there is one device, so the session check is not required. The phone path
    // is taken only when the page showed it (no saved binding), never after a saved choice.
    if (phone && this._ios() && this.phone && this.phone.signedIn) {
      if (!this.developer || u === this._udid({ session: true })) return this._want({ now: true, all: true });
      return;
    }
    fail({ kind: 'auth', message: 'No saved session: sign in with your Apple ID and password' });
  }

  // Expired apps on a device: the one this session is with (or picked) when it has any; else, as last
  // looked at, a device whose TwinDesk has expired (seen: the system sees it now). null: none.
  _expired(udid) {
    const now = Date.now() / 1000;
    const out = (u) => (this.apps[u] || []).filter((a) => a.expires && a.expires <= now).map((a) => ({ bundleId: a.bundleId, name: a.name, expires: a.expires, twindesk: a.twindesk }));
    const name = (u) => (this.devices.find((d) => d.udid === u) || {}).name || '';
    if (udid) {
      const list = out(udid);
      return list.length ? { udid, name: name(udid), seen: true, apps: list } : null;
    }
    const u = Object.keys(this.apps).reverse().find((k) => out(k).some((a) => a.twindesk));
    return u ? { udid: u, name: name(u), seen: this.devices.some((d) => d.udid === u), apps: out(u) } : null;
  }

  // TwinDesk has expired on a device and nothing here started its refresh: 'expired' {udid, name,
  // seen}, once for each device's expiry (cfg.told, a map per device), for a desktop notification.
  _sayExpired() {
    if (this._local() || this.run || this.cfg().on !== true) return;
    const x = this._expired(this._udid());
    const td = x && x.apps.find((a) => a.twindesk);
    if (!td) return;
    // Per device, so one device expiring doesn't hide another's. An older saved string (one
    // device's last, "udid expires") is read as that device's entry.
    const saved = this.cfg().told;
    const told = saved && typeof saved === 'object' ? saved
      : typeof saved === 'string' && saved ? { [saved.split(' ')[0]]: saved } : {};
    const key = `${x.udid} ${td.expires}`;
    if (told[x.udid] === key) return;
    this.setCfg({ told: { ...told, [x.udid]: key } });
    this.emit('expired', { udid: x.udid, name: x.name, seen: x.seen });
  }

  // Update TwinDesk on the device to the latest release: this computer's copy, or the iPhone's app.
  updateTwinDesk(expected) {
    const udid = this._udid();
    if (this.developer && expected !== udid) return;
    if (this._local() || this.run || !this.info || !this._update(udid)) return;
    this.tried.set(`${udid} update`, Date.now());
    if ((this._factsOf(udid) || {}).signedIn) return this.refreshKept({ update: true });
    if (this._ios() && (!this.developer || udid === this._udid({ session: true })) && this.phone && this.phone.signedIn) this._want({ now: true, update: this.latest });
  }

  // One app again, from its kept IPA: with this computer's copy of the session, or by asking the iPhone.
  // Without its IPA too: a refresh installs Apple's new profiles only, and the IPA is needed only
  // when the app has to be signed again (the helper says so then).
  refreshApp(bundleId, expected) {
    const udid = this._udid();
    if (this.developer && expected !== udid) return;
    if (this._local() || !udid || this.run || !this.info || !this.info.anyIpa || !(this.apps[udid] || []).some((a) => a.bundleId === bundleId)) return;
    this.tried.set(`${udid} ${bundleId}`, Date.now());
    if ((this._factsOf(udid) || {}).signedIn) return this.refreshKept({ app: bundleId });
    if (this._ios() && (!this.developer || udid === this._udid({ session: true })) && this.phone && this.phone.signedIn) this._want({ now: true, app: bundleId });
  }

  // An IPA chosen in this window ('' none): the next run typed here, or with the kept copy, installs it.
  _chosenIpa(udid) {
    return !this.developer || (udid && udid === this.ipaDevice) ? this.ipa : '';
  }

  setIpa(file, udid = this._udid()) {
    if (this.developer && (!udid || udid !== this._udid())) return;
    this.ipaDevice = udid;
    this.ipa = !this._local() && file && this.info && this.info.anyIpa ? this._ipa({ path: file }) : '';
    this.emit('change');
  }

  // One action from the window: {a: 'look' | 'set' | 'signin' | 'installSaved' | 'refresh' | 'all' | 'revive' | 'answer' | 'stop' | 'ipa', …}.
  act(o) {
    if (!o || typeof o !== 'object') return;
    if (o.a === 'watch') this.setTabWatching(o.on === true);
    else if (o.a === 'addDeveloper') this.addDeveloper(o.udid);
    else if (o.a === 'focusDeveloper') this.focusDeveloper(o.udid);
    else if (o.a === 'refreshAllDeveloper') this.refreshAllDeveloper();
    else if (o.a === 'look') this.look();
    else if (o.a === 'set') this.set(o);
    else if (o.a === 'signin') this.signIn(o);
    else if (o.a === 'installSaved' && !this._local()) this.installSaved(o);
    else if (o.a === 'refresh' && !this._local()) this.refresh(o.udid);
    else if (o.a === 'all') this.refreshAll(o.udid);
    else if (o.a === 'revive' && !this._local()) this.revive(o);
    else if (o.a === 'installDeveloper') this.installDeveloper(str(o.udid));
    else if (o.a === 'update') this.updateTwinDesk(o.udid);
    else if (o.a === 'release') this._release(true);
    else if (o.a === 'answer') this.answer(o);
    else if (o.a === 'stop') this.stop();
    else if (o.a === 'ipa') this.setIpa('');
    else if (o.a === 'app') this.refreshApp(str(o.bundleId), o.udid);
    else if (o.a === 'appids') this.listIds();
  }

  // An answer typed here to a run answered here: {code} | {sms} | {devices} | {resend} | {revoke: [serial]} | {abort}.
  answer(a) {
    const r = this.run;
    if (!r || r.from === 'phone' || !r.need || !a || typeof a !== 'object') return;
    const out = {};
    if (typeof a.code === 'string') out.code = a.code.replace(/\D/g, '').slice(0, 8);
    else if (Number.isInteger(a.sms)) out.sms = a.sms;
    else if (a.devices === true) out.devices = true;
    else if (a.resend === true) out.resend = true;
    else if (Array.isArray(a.revoke)) out.revoke = a.revoke.filter((s) => r.need.certs && r.need.certs.some((c) => c.serial === s)); // another tool's only after its warning (the window's dialog)
    else out.abort = true;
    r.need = null;
    this._write(out);
    this.emit('change');
  }

  stop() {
    this.grant = null; // Stop retires the promise at once
    for (const job of this.devQueue.splice(0)) {
      this.tried.set(`developer ${job.udid}`, Date.now());
      job.resolve(null);
    }
    for (const item of this.devBatch) if (['wait', 'running'].includes(item.status)) item.status = 'stopped';
    if (this.run?.controller) this.run.controller.abort();
    else if (this.run) this._end({ kind: 'stopped', message: 'Stopped' });
    this.queued = null;
    this.phoneStart = null;
  }

  // Time for it? An app runs out within cfg.days (TwinDesk, and with cfg.which 'all' every app here):
  // this computer's copy does it, or the iPhone's app is asked (it decides: its own switch, cfg.how,
  // and only while it's unlocked). With cfg.which 'all' and other apps installable, one due app
  // refreshes them all, as AltStore does: one sign-in, every app's new profile. Not in a session but
  // near over Bluetooth: invited, and asked once it's back.
  _auto() {
    const c = this.cfg();
    if (c.on !== true || c.auto === false || this.run || this.stopped) return;
    const soon = (expires) => expires && expires * 1000 - Date.now() <= (c.days || 3) * 86400000;
    const again = (RETRY_HOURS.includes(c.retry) ? c.retry : 6) * 3600 * 1000;
    const rested = (key) => Date.now() - (this.tried.get(key) || 0) >= again;
    if (this._local()) {
      if (!this.developer.bundled() || this.developer.storedInfo?.()?.valid === false) return;
      // A receipt of an install made here comes first; without one, the armed cached profiles.
      const expiresOf = (u) => this._receipt(u)?.expires || this._armed(u)?.since || 0;
      // What is armed is logged once per device, source and schedule (again after a restart).
      const days = c.days || 3;
      const hours = again / 3600000;
      const iso = (seconds) => new Date(seconds * 1000).toISOString();
      for (const d of this.devices) {
        if (!this._roster()[d.udid] || !d.coreId || c.deviceAuto?.[d.udid] === false) continue;
        const receipt = this._receipt(d.udid);
        const a = receipt ? null : this._armed(d.udid);
        const expires = receipt ? receipt.expires : a?.expires;
        if (!Number.isInteger(expires) || expires <= 0) continue;
        const since = receipt ? expires : a.since;
        const key = `${receipt ? 'receipt' : 'profiles'} ${expires} ${since} ${days} ${hours}`;
        if (this.armLogged[d.udid] === key) continue;
        this.armLogged[d.udid] = key;
        this.log(`[ios-developer] automatic refresh armed for ${d.udid} from ${receipt ? 'install receipt' : 'cached profiles (no install receipt)'}: `
          + `profiles until ${iso(expires)}, due ${iso(since - days * 86400)} (${days} days before`
          + `${since < expires ? ` ${iso(since)}, the profiles seen before a renewal that was not installed` : ''}), retry every ${hours} h`);
      }
      const due = this.devices.filter((d) => this._roster()[d.udid] && d.coreId && !['unknown', 'offline'].includes(d.connection) && c.deviceAuto?.[d.udid] !== false
        && soon(expiresOf(d.udid)) && rested(`developer ${d.udid}`))
        .sort((a, b) => expiresOf(a.udid) - expiresOf(b.udid))[0];
      if (due) this.installDeveloper(due.udid, true);
      return;
    }
    if (!this.info) return;
    const selected = this._udid();
    const udid = this.developer && c.deviceAuto?.[selected] === false ? '' : selected;
    const bound = this._boundUdid();
    const sessionUdid = this._udid({ session: true });
    const canAskPhone = this._ios() && this.phone?.signedIn && this.phone.auto
      && (!this.developer || (bound && c.deviceAuto?.[bound] !== false));
    const viaPhone = canAskPhone && (!this.developer || udid === sessionUdid);
    const hasCopy = (u) => !!this._factsOf(u, { exact: !!this.developer })?.signedIn;
    const every = c.which !== 'twindesk' && this.info.anyIpa; // every app here, not only TwinDesk
    const dueApp = (u) => (this.apps[u] || []).find((a) => soon(a.expires) && rested(`${u} ${a.bundleId}`)
      && (a.twindesk || (c.which !== 'twindesk' && this._cached(a.bundleId, u))));
    if (this.developer) {
      for (const d of this.devices) {
        if (!d.muxUdid || d.udid === selected || c.deviceAuto?.[d.udid] === false || !hasCopy(d.udid)) continue;
        const update = c.update === true && this._update(d.udid) && rested(`${d.udid} update`);
        const due = dueApp(d.udid);
        if (!update && (!due || (!due.twindesk && !this.info.anyIpa))) continue;
        this.tried.set(update ? `${d.udid} update` : `${d.udid} ${due.bundleId}`, Date.now());
        return this.refreshKept({
          update, target: d.udid, automatic: true, app: !update && !due.twindesk ? due.bundleId : '',
        });
      }
    }
    // Update TwinDesk by itself (cfg.update): before any refresh, as installing the release refreshes it too.
    const viaCopy = hasCopy(udid);
    if (c.update === true && this._update(udid) && rested(`${udid} update`) && (viaCopy || viaPhone)) {
      this.tried.set(`${udid} update`, Date.now());
      if (viaCopy) return this.refreshKept({ update: true, automatic: true });
      return this._want({ update: this.latest });
    }
    // The authenticated device may become visible over Wi-Fi after receiving the request.
    if (canAskPhone && !(this.developer ? sessionUdid : udid) && soon(this.phone.expires)) {
      const key = `phone ${this._owner()?.deviceId || ''}`;
      if (rested(key)) {
        this.tried.set(key, Date.now());
        return this._want({ expires: this.phone.expires, all: every }); // the iPhone knows its own apps
      }
    }
    const dues = (this.apps[udid] || []).filter(a => soon(a.expires) && rested(`${udid} ${a.bundleId}`)
      && (a.twindesk || every));
    const due = dues[0];
    // One due, others here: one Refresh all run, so every app gets its new profile together.
    if (every && due && (this.apps[udid] || []).length > 1 && (viaCopy || viaPhone)) {
      for (const app of this.apps[udid]) this.tried.set(`${udid} ${app.bundleId}`, Date.now());
      if (viaCopy) return this.refreshAll(udid, true);
      return this._want({ all: true, expires: due.expires });
    }
    if (!due && !this._ios()) {
      const twinDue = (apps) => apps.some((a) => a.twindesk && soon(a.expires));
      if (this.developer) this._invite(this._near().filter((d) => {
        const u = this._boundUdid(d.id);
        return u && c.deviceAuto?.[u] !== false && twinDue(this.apps[u] || []);
      }));
      else if (Object.values(this.apps).some(twinDue)) this._invite();
    }
    if (!due || (!viaPhone && !viaCopy)) return;
    if (!due.twindesk && this.info.anyIpa) {
      this.tried.set(`${udid} ${due.bundleId}`, Date.now());
      if (viaCopy) return this.refreshKept({ automatic: true, app: due.bundleId });
      return this._want({ app: due.bundleId, expires: due.expires });
    }
    if (!due.twindesk) return;
    this.tried.set(`${udid} ${due.bundleId}`, Date.now());
    if (viaCopy) return this.refreshKept({ automatic: true });
    this._want({ expires: due.expires });
  }

  // ---- settings ----

  set(o, { fromPhone = false } = {}) {
    if (!o || typeof o !== 'object') return;
    const patch = {};
    if (typeof o.on === 'boolean') {
      patch.on = o.on;
      if (!fromPhone && o.on !== (this.cfg().on === true)) this.switched = true;
      if (o.on) setImmediate(() => this._boot());
      if (!o.on && !this._local()) { this._kept = {}; this._saveKept(); this.pending = null; this.queued = null; } // off: nothing of it stays here (the Keep a copy setting does)
    }
    if (typeof o.auto === 'boolean') patch.auto = o.auto;
    if (this.developer && ['apple', 'developer'].includes(o.mode)) {
      patch.mode = o.mode;
      if ((o.mode === 'developer') !== this._local()) {
        patch.on = false; // Each signing mode is enabled independently.
        this.switched = false;
      }
    } else if (this.developer && o.on === true && this.cfg().mode === undefined) {
      patch.mode = this._local() ? 'developer' : 'apple';
    }
    if (typeof o.update === 'boolean') patch.update = o.update;
    if (Number.isInteger(o.days) && o.days >= 1 && o.days <= 6) patch.days = o.days;
    if (o.how === 'ask' || o.how === 'self') patch.how = o.how;
    if (o.which === 'all' || o.which === 'twindesk') patch.which = o.which;
    if (RETRY_HOURS.includes(o.retry)) { patch.retry = o.retry; this.tried.clear(); }
    if (typeof o.cache === 'boolean') {
      patch.cache = o.cache;
      if (!o.cache && this.cacheDir) { try { fs.rmSync(this.cacheDir, { recursive: true, force: true }); } catch {} } // switched off: the kept IPAs go
    }
    if (!this._local() && typeof o.keep === 'boolean' && (this._vaultOk() || !o.keep)) {
      patch.keep = o.keep;
      if (!o.keep) { this._kept = {}; this._saveKept(); } // switched off: this computer's copies go
    }
    const selected = this.devices.find((d) => d.udid === o.udid);
    if (this.developer && typeof o.deviceAuto === 'boolean') {
      if (this._local() ? this._roster()[o.udid] : selected?.muxUdid || (o.udid && o.udid === this._boundUdid())) {
        patch.deviceAuto = { ...this.cfg().deviceAuto, [o.udid]: o.deviceAuto };
      }
    } else if (selected) {
      const cur = this._owner();
      if (this._local()) {
        if (this._roster()[o.udid]) patch.localDevice = selected.udid;
      } else if (selected.muxUdid || !this.developer) {
        if (this.developer) patch.appleDevice = selected.udid;
        if (cur && this._ios() && (!this.developer || (o.bind === true && o.session === cur.deviceId)))
          patch.device = { ...(this.cfg().device || {}), [cur.deviceId]: selected.udid };
        else patch.alone = selected.udid;
      }
    }
    const local = this._local();
    const prior = this._udid();
    const priorSession = this._udid({ session: true });
    this.setCfg(patch);
    // A rebind, an identity change or a policy withdrawal retires the outstanding update promise.
    this._syncGrants();
    if (this.developer && prior !== this._udid()) {
      this.ipa = '';
      this.ids = null;
    }
    if (local !== this._local()) {
      this.phone = null;
      this.pending = null;
      this.ipa = '';
      this.queued = null;
      this.last = null;
    }
    if (patch.on === false || local !== this._local() || (!local && prior !== this._udid())
        || priorSession !== this._udid({ session: true })) this.stop();
    else if (this.run?.automatic && (patch.auto === false || patch.deviceAuto?.[this.run.udid] === false)) {
      if (this.run.from === 'developer') this.run.controller.abort();
      else this.stop();
    }
    if ((patch.on === false || local !== this._local() || (!local && prior !== this._udid())) && this.scan) {
      this.rescan = true;
      this.scan.abort();
    }
    this._watch();
    if (patch.on === false) { clearInterval(this.timer); this.timer = null; }
    if ((patch.keep || patch.on) && this._keep() && this._ios()) this._tellPhone(); // the iPhone sends its copy
    this._look();
    this._changed();
  }

  look() { return this._look(); }

  _loadKept() {
    try {
      const o = JSON.parse((this.vault && this.vault.load()) || '{}');
      const out = {};
      for (const [k, v] of Object.entries(o)) { const s = cleanState(v); if (s) out[k.toUpperCase()] = s; }
      return out;
    } catch {
      return {};
    }
  }

  _saveFacts() {
    const kept = this._kept || {};
    const facts = {};
    const hash = {};
    for (const [u, st] of Object.entries(kept)) {
      facts[u] = stateFacts(st);
      hash[u] = crypto.createHash('sha256').update(JSON.stringify(st)).digest('hex');
    }
    this.setCfg({ keptFacts: facts, keptHash: hash });
  }

  _saveKept() {
    if (!this.vault) return;
    const kept = this._kept || {};
    this._saveFacts();
    this.vault.save(Object.keys(kept).length ? JSON.stringify(kept) : '');
  }

  close() {
    this.stopped = true;
    this.emit('close');
    this._watch();
    clearInterval(this.timer);
    this.scan?.abort();
    this.stop();
  }
}

module.exports = { DEVELOPER_APP, IosSign, T, cleanState, stateFacts, mergeDevices };
