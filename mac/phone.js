// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The phone as the peer: which paired phones are nearby (the sidebar tile), connecting one on
// purpose (it takes the session from the computer), letting it go, and what it tells about
// itself (phone.info, adb.state, phone.apps). The screen, input and app windows go through the
// adb bridge (phone-bridge.js), which this hub starts while a phone is connected.
//
// Events: 'change' — this.view changed.
'use strict';

const { EventEmitter } = require('events');
const { randomUUID } = require('crypto');
const P = require('../shared/protocol.js');
const { ingressOf } = require('../shared/hub-route.js');
const { acceptProfiles, acceptProfileAccess, sameProfileAccess, accessCovers, findProfileApp, identLive, makeIdent } = require('../shared/app-window-ident.js');
const { readProfileAccess } = require('../shared/profile-launch.js');

const T = P.T;
const CONNECT_WAIT_MS = 8000; // an invited phone that doesn't say hello by then isn't coming
const str = (v, n = 200) => (typeof v === 'string' ? v.slice(0, n) : '');
const APPS_IDLE_MS = 4000;
const APPS_DEADLINE_MS = 14000;
const APPS_REPLY_MS = 8000;
const APPS_RETRY_MS = 1000;
const APPS_ATTEMPTS = 3;
const PROFILE_CHECK_MS = 30000; // one bounded availability recheck while a catalog is live
const PROFILE_EVIDENCE_MS = 90000; // access no longer renewed by a check is retired
const isPhone = (ctx) => !!ctx && P.isPhoneOs(ctx.os);
// A routed message can explicitly name no authorized ingress. Its primary socket is not evidence.
const socketOf = (ctx) => ctx && Object.hasOwn(ctx, 'conn') ? ctx.conn : ctx?.ws;
const appVersion = (version) => typeof version === 'string' && /^[a-f0-9]{64}$/.test(version);
const isProfileRevision = (value) => typeof value === 'string' && value.length === 32 && /^[a-f0-9]+$/.test(value);
const logId = (id) => typeof id === 'string' && /^[a-z0-9_.-]{1,64}$/i.test(id) ? id : '-';
const logRequestId = (id) => typeof id === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id) ? id : '-';
const clearAppTimers = (session) => {
  if (!session) return;
  clearTimeout(session.timer);
  clearTimeout(session.deadline);
  clearTimeout(session.replyTimer);
};

class Phone extends EventEmitter {
  constructor({ server, raw, discovery, pairing, profileInventory = false }) {
    super();
    Object.assign(this, { server, raw, discovery, pairing, profileInventory });
    this.info = null; // phone.info
    this.infoId = null;
    this.adb = null; // adb.state
    this.apps = []; // phone.apps
    this.appsDeviceId = null; // the phone whose current session listed this.apps (the grid and App info check it)
    this.appsCache = null; // shown again only after the same authenticated pairing returns
    this.appsSession = null;
    this.profileApps = null;
    this.profileAccess = null; // the last verified availability filter for this Apps session
    this._accessRevision = null; // the consent revision that filter was verified for
    this._accessSerial = null; // the bound ADB serial that filter was verified on
    this._accessExpires = 0; // the filter is evidence only until a bounded check renews it
    this._accessToken = 0; // a newer check, a retirement or a session end cancels older checks
    this._profileTimer = null; // the next bounded recheck
    this._profileExpiry = null; // the hard retirement when no check renews the evidence
    this._accessCheck = null; // the one availability read in flight for a revision and route
    this._bridgeKey = '';
    this._onBridgeChange = () => this._bridgeChanged();
    this.assets = 0; // bumps when the wallpaper or the app list changed (the window fetches them: assetsView)
    this.connecting = null; // {id, name, timer}
    this.message = '';
    this._bridge = null; // set by services.js
    this.wired = null; // wired.js: phones on a USB cable

    server.on('client', (ctx) => {
      this._syncApps();
      if (!isPhone(ctx)) return this._reset();
      if (ctx.os === P.OS.IOS && this.infoId && this.infoId !== ctx.deviceId) this._reset();
      this._doneConnecting('');
      this.emit('change');
    });
    server.on('closed', () => {
      this._syncApps();
      if (isPhone(server.current)) return;
      this._reset();
    });
    server.on('transport', () => { this._syncApps(); this._revalidateProfileAccess(); });
    server.route?.onState?.(() => { this._syncApps(); this._revalidateProfileAccess(); }); // includes same-transport socket replacements
    const on = (t, fn) => server.on(`t:${t}`, (m, ctx, ws, bytes) => isPhone(ctx) && fn(m, ctx, ws, bytes));
    on(T.PHONE_INFO, (m, ctx, ws) => {
      if (ctx.os === P.OS.IOS && (this.server.route
        ? !ctx.conn || ctx.deviceId !== this.server.current?.deviceId
        : ctx !== this.server.current)) return;
      this.infoId = ctx.deviceId;
      const colors = Array.isArray(m.colors) ? m.colors.filter((c) => /^#[0-9a-f]{6}$/i.test(c)).slice(0, 3) : [];
      const wallpaper = typeof m.wallpaper === 'string' && /^data:image\/(jpeg|png|webp);base64,/.test(m.wallpaper) && m.wallpaper.length < 400000 ? m.wallpaper : (this.info && this.info.wallpaper) || '';
      const prev = this.info;
      const display = m.display && Number.isInteger(m.display.w) && Number.isInteger(m.display.h)
        ? { w: m.display.w, h: m.display.h, rot: m.display.rot | 0, dpi: m.display.dpi | 0, id: Number.isInteger(m.display.id) && m.display.id >= 0 ? m.display.id : 0 } : null;
      this.info = {
        model: str(m.model, 80), maker: str(m.maker, 40), release: str(m.release, 20), sdk: m.sdk | 0,
        battery: Number.isFinite(m.battery) ? Math.max(0, Math.min(100, Math.round(m.battery))) : null,
        charging: !!m.charging, colors, wallpaper, display, platform: str(m.platform, 10),
        // This app's version and what it can do without wireless debugging (shared/phonemodes.js caps): an older app sends neither.
        app: str(m.app, 40), caps: Array.isArray(m.caps) ? m.caps.filter((c) => typeof c === 'string').slice(0, 50).map((c) => c.slice(0, 40)) : [],
      };
      const s = this.profileInventory && this._appsFor(ctx, ws);
      if (s && s.pair && s.requireRequestId && !s.route) {
        const revision = Number.isInteger(m.sdk) && m.sdk >= 35 && this.info.caps.includes('apps.profiles') &&
          isProfileRevision(m.profileRevision) ? m.profileRevision : null;
        if (revision !== s.profileRevision) {
          s.profileRevision = revision;
          // Keep the first paired request on its original frame gate and deadline.
          if (!(s.status === 'loading' && s.deferred && !s.requested)) this._beginApps(s, false);
          // A fresh grant re-evaluates which profiles this bound route can vouch for.
          this._revalidateProfileAccess();
        }
      }
      if (wallpaper !== ((prev && prev.wallpaper) || '')) this.assets++;
      this.emit('info', this.info);
      this.emit('change');
    });
    on(T.ADB_STATE, (m) => {
      // full: the build with notification access; net: on a Wi-Fi network, without which Android keeps
      // wireless debugging off. Older apps said neither (they all had notification access).
      this.adb = { devOptions: !!m.devOptions, wifi: !!m.wifi, canEnable: !!m.canEnable, address: str(m.address, 64),
        full: m.full !== false, port: Number(m.port) | 0, net: m.net !== false, keepWirelessTls: m.keepWirelessTls === true };
      this.emit('adb', this.adb);
      this.emit('change');
    });
    on(T.SCREEN_POLICY, (m, ctx, ws) => {
      const s = this._appsFor(ctx, ws);
      if (!s?.deferred || s.requested || s.status !== 'loading') return;
      s.waitingForFrame = m.accept === true;
      clearTimeout(s.timer);
      if (m.accept !== true) this._idleApps(s);
    });
    on(T.PHONE_APPS_READY, (_m, ctx, ws) => {
      const s = this._appsFor(ctx, ws);
      if (!s?.waitingForFrame) return;
      s.waitingForFrame = false;
      this._requestApps(s);
    });
    server.on(`t:${T.PHONE_APPS}`, (m, ctx, ws, bytes) => {
      const reject = (reason) => console.warn(`[phone-apps] reply rejected reason=${reason} requestId=${logRequestId(m.requestId)} device=${logId(ctx?.deviceId)}`);
      const reason = this._appsRejection(ctx, ws);
      if (reason) return reject(reason);
      const s = this.appsSession;
      if (s.status !== 'loading') return reject('inventory-not-loading');
      if (s.requested && !s.requestId) return reject('no-queued-request');
      if (m.requestId !== undefined || s.requireRequestId) {
        if (m.requestId === undefined) return reject('missing-request-id');
        if (!s.requestId || m.requestId !== s.requestId) return reject('request-id-mismatch');
      } else if (!s.requested && (!s.allowUnsolicited || (ws || ctx.ingress) !== s.owner)) return reject('unsolicited');
      const hasApps = Array.isArray(m.apps);
      const unchanged = !s.requestedProfileRevision && s.pair && this.appsCache?.pair === s.pair &&
        appVersion(m.version) && this.appsCache.version === m.version;
      if (!hasApps && !unchanged) return reject('missing-inventory');
      clearAppTimers(s);
      s.waitingForFrame = false;
      s.allowUnsolicited = false;
      s.status = 'ready';
      this.appsDeviceId = s.id;
      if (hasApps) {
        this.apps = m.apps.slice(0, 2000).filter((a) => a && typeof a.id === 'string' && /^[\w.]{1,200}$/.test(a.id)).map((a) => ({
          id: a.id, name: str(a.name, 100) || a.id,
          icon: typeof a.icon === 'string' && a.icon.startsWith('data:image/png;base64,') && a.icon.length < 60000 ? a.icon : '',
        })).sort((a, b) => a.name.localeCompare(b.name));
        this.appsCache = s.pair && appVersion(m.version)
          ? { pair: s.pair, version: s.requestedProfileRevision ? undefined : m.version, apps: this.apps } : null;
      }
      if (s.profileRevision && s.requestedProfileRevision === s.profileRevision &&
          m.profileRevision === s.profileRevision && Array.isArray(m.profiles)) {
        // A reply may publish profile details only for the exact live route, revision and
        // verified set its request carried. The personal apps above are accepted regardless.
        const admission = this._profileAdmission(s);
        const requested = s.requestedAccess;
        if (admission && requested !== null) {
          const profiles = acceptProfiles(m.profiles).filter((row) =>
            row.state !== 'ready' || (accessCovers(requested, [row]) && accessCovers(admission.access, [row])));
          for (const profile of profiles) {
            for (const app of profile.apps) Object.freeze(app);
            Object.freeze(profile.apps);
            Object.freeze(profile);
          }
          if (profiles.length) this.profileApps = Object.freeze({ device: s.id, pair: s.pair, revision: s.profileRevision,
            requestId: s.requestId, access: requested, profiles: Object.freeze(profiles) });
        }
      }
      // A version-only confirmation of the cached catalog publishes eligibility too.
      this.assets++;
      console.log(`[phone-apps] received bytes=${bytes ?? Buffer.byteLength(JSON.stringify(m))} accepted=true requestId=${logRequestId(m.requestId)} device=${logId(s.id)} epoch=${s.epoch ?? '-'}`);
      this.emit('change');
    });
  }

  _endApps() {
    if (!this.appsSession) return;
    const s = this.appsSession;
    if (s.status === 'loading') console.info(`[phone-apps] inventory cancelled reason=route-changed requestId=${logRequestId(s.requestId)} device=${logId(s.id)} epoch=${s.epoch ?? '-'}`);
    clearAppTimers(s);
    this.appsSession = null;
    this.profileApps = null;
    this.profileAccess = null;
    this._accessRevision = null;
    this._accessSerial = null;
    this._accessExpires = 0;
    this._accessCheck = null;
    this._clearProfileTimers();
    this._accessToken++; // stop checks that belonged to the retired catalog
    this.appsDeviceId = null;
    this.apps = [];
    this.assets++;
  }

  _appsConnection() {
    const c = this.server.current;
    if (c?.os !== P.OS.ANDROID || c.authed !== true || c.released) return null;
    const route = this.server.route?.session;
    const owner = this.server.outbound ? this.server.outbound(c) : socketOf(c);
    const auth = route?.ctx || (route ? route.link : c);
    if (!auth || auth.released || !this._openAppSocket(owner)) return null;
    return { owner, auth, route, id: c.deviceId, epoch: route?.outboundEpoch };
  }

  _openAppSocket(ws) {
    return ws && ws.readyState === (ws.OPEN ?? 1) && !ws.detached && !ws.released;
  }

  _liveApps(s, c = this._appsConnection()) {
    return !!s && s === this.appsSession && !!c && c.owner === s.owner && c.auth === s.auth &&
      c.route === s.route && c.id === s.id && c.epoch === s.epoch && c.auth.appsPair === s.pair;
  }

  // The accepted catalog is still the live one for this authenticated Apps pairing, and the
  // verified availability that admitted it still covers every row it exposes.
  profileLive(inventory = this.profileApps) {
    const s = this.appsSession;
    const admission = this._profileAdmission(s);
    return !!this.profileInventory && !!inventory && inventory === this.profileApps && !!admission &&
      inventory.revision === admission.revision && accessCovers(admission.access, inventory.profiles) &&
      this._liveApps(s);
  }

  get bridge() { return this._bridge; }
  set bridge(value) {
    if (this._bridge === value) return;
    if (this._bridge && typeof this._bridge.off === 'function') this._bridge.off('change', this._onBridgeChange);
    this._bridge = value;
    this._bridgeKey = '';
    if (value && typeof value.on === 'function') value.on('change', this._onBridgeChange);
    this._revalidateProfileAccess();
  }

  _bridgeChanged() {
    const bridge = this._bridge;
    const key = bridge ? `${bridge.state ?? ''}\0${bridge.serial ?? ''}\0${bridge._epoch ?? ''}` : '';
    if (key === this._bridgeKey) return;
    this._bridgeKey = key;
    this._revalidateProfileAccess();
  }

  // The Direct Apps session's own bound ADB route: never a manual serial or another connection.
  _profileAccessRoute() {
    const c = this._appsConnection();
    if (!c || c.route) return null;
    const route = this._bridge?.captureProfileRoute?.(this.server.current);
    return route && typeof route.adb?.shell === 'function' && route.live() === true ? route : null;
  }

  // The one generation-bound admission: an Apps session, its consent revision, the exact bound
  // Direct route and unexpired verified access all have to agree before any profile is exposed.
  _profileAdmission(s = this.appsSession) {
    if (!this.profileInventory || !s || !s.profileRevision || !this._liveApps(s)) return null;
    if (this._accessRevision !== s.profileRevision || this.profileAccess === null) return null;
    if (!(this._accessExpires > Date.now())) return null;
    const route = this._profileAccessRoute();
    if (!route || route.serial !== this._accessSerial) return null;
    return Object.freeze({ revision: s.profileRevision, access: this.profileAccess });
  }

  // Rebuild the availability filter on route readiness, a resumed transport, a retry, a fresh
  // revision or the bounded ongoing check. Missing or ambiguous evidence retires an earlier
  // filter; it never keeps one alive.
  _revalidateProfileAccess() {
    if (!this.profileInventory) return;
    const s = this.appsSession;
    if (!s || !s.profileRevision || !this._liveApps(s)) {
      this._accessToken++;
      this._accessCheck = null;
      return this._setProfileAccess(null);
    }
    const route = this._profileAccessRoute();
    if (!route) {
      this._accessToken++;
      this._accessCheck = null;
      return this._setProfileAccess(null);
    }
    const revision = s.profileRevision;
    const serial = route.serial;
    // One bounded read per revision and route: repeated readiness events coalesce.
    if (this._accessCheck?.revision === revision && this._accessCheck.serial === serial) return;
    const token = ++this._accessToken;
    this._accessCheck = { revision, serial, token };
    const live = () => token === this._accessToken && this._liveApps(s) && s.profileRevision === revision && route.live();
    const shell = (command, options) => route.adb.shell(route.serial, command, options);
    readProfileAccess({ shell, live }).then((access) => {
      if (this._accessCheck?.token === token) this._accessCheck = null;
      if (!live()) return;
      // A null answer is no evidence: it must not leave an older revision bound to the filter.
      this._accessRevision = access === null ? null : revision;
      this._accessSerial = access === null ? null : serial;
      this._setProfileAccess(access);
    }, () => { if (this._accessCheck?.token === token) this._accessCheck = null; });
  }

  _setProfileAccess(next) {
    const value = next === null ? null : acceptProfileAccess(next);
    if (value === null) {
      this._accessExpires = 0;
      this._clearProfileTimers();
    } else {
      this._accessExpires = Date.now() + PROFILE_EVIDENCE_MS;
    }
    if (sameProfileAccess(this.profileAccess, value)) {
      this._armProfileTimers();
      this._maybeRequestProfiles();
      return;
    }
    const previous = this.profileAccess;
    this.profileAccess = value;
    if (value === null) {
      this._accessRevision = null;
      this._accessSerial = null;
    }
    const inventory = this.profileApps;
    const lost = previous !== null && inventory !== null && !accessCovers(value, inventory.profiles);
    if (lost) this.retireProfileCatalog(inventory);
    else this.emit('change');
    this._armProfileTimers();
    this._maybeRequestProfiles();
  }

  // One fresh profile request when the last one did not carry this exact verified set and
  // revision. A deferred first request keeps its frame gate; an unchanged set starts nothing.
  _maybeRequestProfiles(s = this.appsSession) {
    if (this.profileAccess === null || !this._liveApps(s)) return;
    if (s.requestedProfileRevision === s.profileRevision && sameProfileAccess(this.profileAccess, s.requestedAccess)) return;
    if (s.status === 'loading' && s.deferred && !s.requested) return;
    this._beginApps(s, false);
  }

  _armProfileTimers() {
    this._clearProfileTimers();
    if (this.profileAccess === null) return;
    const left = Math.max(0, this._accessExpires - Date.now());
    this._profileTimer = setTimeout(() => { this._profileTimer = null; this._profileCheck(); }, Math.min(PROFILE_CHECK_MS, left));
    this._profileTimer.unref?.();
    this._profileExpiry = setTimeout(() => { this._profileExpiry = null; this._expireProfileAccess(); }, left + 1);
    this._profileExpiry.unref?.();
  }

  _clearProfileTimers() {
    clearTimeout(this._profileTimer);
    clearTimeout(this._profileExpiry);
    this._profileTimer = null;
    this._profileExpiry = null;
  }

  _profileCheck() {
    if (this.profileAccess === null) return;
    if (!(this._accessExpires > Date.now())) return this._expireProfileAccess();
    this._revalidateProfileAccess();
  }

  _expireProfileAccess() {
    if (this.profileAccess !== null && !(this._accessExpires > Date.now())) this._setProfileAccess(null);
  }

  // The one public retirement: only the exact current catalog, whose pending checks stop here.
  // The filter that admitted it must be verified again before another catalog can use it.
  retireProfileCatalog(inventory = this.profileApps) {
    if (!this.profileInventory || !inventory || inventory !== this.profileApps) return false;
    this.profileApps = null;
    this._accessToken++;
    this._accessRevision = null;
    this.assets++;
    this.emit('change');
    return true;
  }

  // A fresh snapshot is a new authority even if it has the same rows.
  profileApp(inventory, ident, expected) {
    const s = this.appsSession;
    if (!this.profileLive(inventory) || !ident?.profile || !identLive(ident, s.auth)) return null;
    return findProfileApp(inventory, ident, expected);
  }

  profileRequest(inventory, pkg, profile, posterUser = null) {
    if (!inventory || typeof profile !== 'string') return null;
    const ident = makeIdent({ device: inventory.device, pair: inventory.pair, profile, pkg });
    const app = this.profileApp(inventory, ident);
    if (!app) return null;
    const kind = inventory.profiles.find((row) => row.key === profile).kind;
    return Object.freeze({ inventory, ident, kind, comp: app.comp, posterUser });
  }

  // A toast can use only the catalog that authorized its explicit origin at posting time.
  profileNotification(message, origin, posterUser, ctx, ws) {
    const s = this._appsFor(ctx, ws);
    const inventory = this.profileApps;
    if (origin.kind !== 'profile' || !s || s.route || !inventory || message.profileRevision !== inventory.revision) return null;
    return this.profileRequest(inventory, message.app, origin.key, posterUser);
  }

  _syncApps() {
    const c = this._appsConnection();
    const previous = this.appsSession;
    if (this._liveApps(previous, c) || (!c && !previous)) return;
    this._endApps();
    if (c) {
      const pair = c.auth.appsPair;
      if (this.appsCache?.pair !== pair) this.appsCache = null;
      this.apps = this.appsCache?.apps || [];
      this.assets++;
      const previousOwner = previous?.auth === c.auth && previous.requested && previous.status !== 'ready' ? previous.owner : null;
      const s = this.appsSession = { ...c, pair, requireRequestId: c.auth.appsRequestId === true,
        allowUnsolicited: c.auth !== previous?.auth, previousOwner, profileRevision: null };
      this._beginApps(s, !!pair);
    }
    this.emit('change');
  }

  _appsFor(ctx, ws) {
    return this._appsRejection(ctx, ws) ? null : this.appsSession;
  }

  _appsRejection(ctx, ws) {
    const s = this.appsSession;
    if (!ctx || ctx.os !== P.OS.ANDROID || ctx.authed !== true || ctx.released) return 'unauthorized-device';
    if (!s) return 'no-inventory-session';
    if (ctx.deviceId !== s.id) return 'wrong-device';
    if (!this._liveApps(s)) return 'stale-session';
    const source = ws || ctx.ingress;
    if (!this._openAppSocket(source)) return 'missing-or-closed-ingress';
    if (!s.route) return ctx === s.auth && source === s.owner ? null : 'wrong-direct-owner';
    if (ingressOf(s.route, source) !== source) return 'stale-mesh-ingress';
    if (source === s.owner) return null;
    // A separate Mesh ingress must be live in this route and tied to this inventory pairing.
    // A displaced legacy sender cannot identify the request it answered.
    if (!s.pair || source.ctx !== s.auth || source.ctx.appsPair !== s.pair) return 'wrong-mesh-pair';
    return !s.requireRequestId && source === s.previousOwner ? 'displaced-legacy-owner' : null;
  }

  _beginApps(s, deferred) {
    clearAppTimers(s);
    if (this.profileApps) {
      this.profileApps = null;
      this.assets++;
    }
    Object.assign(s, { status: 'loading', attempts: 0, requested: false, requestId: null,
      requestedProfileRevision: null, requestedAccess: null, waitingForFrame: false, deferred });
    if (!deferred) return this._requestApps(s);
    s.deadline = setTimeout(() => this._requestApps(s), APPS_DEADLINE_MS);
    s.deadline.unref?.();
    this._idleApps(s);
  }

  _idleApps(s) {
    s.timer = setTimeout(() => this._requestApps(s), APPS_IDLE_MS);
    s.timer.unref?.();
  }

  _requestApps(s) {
    if (!this._liveApps(s) || s.status !== 'loading') return;
    const target = this.server.current;
    clearAppTimers(s);
    s.waitingForFrame = false;
    s.requested = true;
    s.allowUnsolicited = false;
    s.requestId = randomUUID();
    s.attempts++;
    // Profile markers go out only with the exact admission this request carries. Without one
    // the request is personal-only: the phone never gets a filter-less profile request.
    const revision = s.profileRevision;
    const admission = revision ? this._profileAdmission(s) : null;
    const profileRevision = s.requestedProfileRevision = admission ? revision : null;
    const access = s.requestedAccess = admission ? admission.access : null;
    const version = !profileRevision && s.pair && this.appsCache?.pair === s.pair ? this.appsCache.version : undefined;
    const compact = s.attempts === APPS_ATTEMPTS;
    const msg = { t: T.PHONE_APPS_LIST, version, requestId: s.requestId, ...(compact ? { compact } : {}),
      ...(profileRevision ? { profiles: true, profileWindows: 1, profileRevision, profileAccess: access } : {}) };
    const route = s.route ? 'mesh' : 'direct';
    const via = ['ble', 'ip', 'usb'].includes(target.transport) ? target.transport : 'other';
    console.log(`[phone-apps] request attempt=${s.attempts} bytes=${Buffer.byteLength(JSON.stringify(msg))} requestId=${msg.requestId} compact=${compact} device=${logId(s.id)} platform=${target.os} route=${route}/${via} epoch=${s.epoch ?? '-'}`);
    let sent = false;
    try { sent = this.server.send(target, msg) === true; } catch { /* handled as a failed send */ }
    if (sent) console.info(`[phone-apps] request queued=true requestId=${msg.requestId}`);
    else console.warn(`[phone-apps] request queued=false requestId=${msg.requestId}`);
    if (!this._liveApps(s) || s.status !== 'loading') return;
    if (!sent) s.requestId = null;
    s.replyTimer = setTimeout(() => {
      if (!this._liveApps(s) || s.status !== 'loading') return;
      if (sent) console.warn(`[phone-apps] reply timed out requestId=${msg.requestId}`);
      if (s.attempts < APPS_ATTEMPTS) return this._requestApps(s);
      s.requestId = null;
      s.status = sent ? 'timeout' : 'error';
      this.emit('change');
    }, sent ? APPS_REPLY_MS : APPS_RETRY_MS);
    s.replyTimer.unref?.();
  }

  // The bridge refreshes inventory after setup. It must use the same deadline and cache.
  refreshApps() {
    const s = this.appsSession;
    if (!this._liveApps(s)) return;
    if (s.status !== 'loading') {
      this._beginApps(s, !!s.pair);
      this.emit('change');
      return;
    }
    if (!s.deferred || s.requested) return;
    clearTimeout(s.timer);
    if (!s.waitingForFrame) this._idleApps(s);
  }

  retryApps(deviceId) {
    const s = this.appsSession;
    if (!this._liveApps(s) || deviceId !== s.id) return false;
    if (s.status !== 'loading') {
      const hadProfiles = this.profileApps !== null;
      this._beginApps(s, false);
      if (hadProfiles) this.emit('change');
      this.emit('change');
    }
    this._revalidateProfileAccess();
    return true;
  }

  captureAppsRefresh() {
    const s = this.appsSession;
    return () => {
      if (!this._liveApps(s)) return;
      this._beginApps(s, false);
      this.emit('change');
    };
  }

  get connected() {
    return isPhone(this.server.current);
  }

  // Paired phones that discovery sees right now, plus the connected one.
  nearby() {
    const paired = new Map(this.pairing.list().filter((p) => P.isPhoneOs(p.os)).map((p) => [p.id, p]));
    const out = [];
    const c = this.server.current;
    if (isPhone(c)) out.push({ id: c.deviceId, name: c.name, os: c.os, connected: true, usb: !!c.ice });
    // On the cable (it connected through it before): no Wi-Fi needed to show it.
    for (const id of this.wired ? this.wired.byDevice.keys() : []) {
      if (paired.has(id) && !out.some((x) => x.id === id)) out.push({ id, name: paired.get(id).name, os: paired.get(id).os, connected: false, usb: true });
    }
    for (const d of this.discovery.list()) {
      if (!P.isPhoneOs(d.os) || !paired.has(d.id) || out.some((x) => x.id === d.id)) continue;
      out.push({ id: d.id, name: d.name || paired.get(d.id).name, os: d.os, address: d.address, connected: false, tv: !!d.tv });
    }
    return out;
  }

  // The tile was clicked: ask the phone to connect. Its hello takes the session from the computer.
  connect(id) {
    if (this.wired && !this.connected && this.wired.connect(String(id))) {
      const p = this.pairing.list().find((x) => x.id === String(id));
      clearTimeout(this.connecting && this.connecting.timer);
      this.connecting = { id: String(id), name: p ? p.name : 'The phone', timer: setTimeout(() => this._doneConnecting(`${p ? p.name : 'The phone'} didn’t answer. Open TwinDesk on it.`), CONNECT_WAIT_MS) };
      this.message = '';
      return this.emit('change');
    }
    const d = this.discovery.get(String(id));
    if (!d || !P.isPhoneOs(d.os)) return this._fail('That phone isn’t nearby any more.');
    if (this.connected && this.server.current.deviceId === d.id) return;
    clearTimeout(this.connecting && this.connecting.timer);
    this.connecting = { id: d.id, name: d.name, timer: setTimeout(() => this._doneConnecting(`${d.name} didn’t answer. Open TwinDesk on it.`), CONNECT_WAIT_MS) };
    this.message = '';
    this.discovery.invite(d.address);
    setTimeout(() => this.connecting && this.connecting.id === d.id && this.discovery.invite(d.address), 700); // UDP may drop one
    this.emit('change');
  }

  // Let the phone go: it won't resume, and the computer reconnects by itself.
  // A dropped phone that is only inside the grace window has no socket to bye, so the block is
  // recorded here too. release() records it again when a session is up.
  // A hello whose welcome is still deferred has no current session yet. releasePending records
  // that phone and closes the socket, so the callback cannot welcome after Disconnect.
  disconnect() {
    const c = this.raw && this.raw.current;
    const grace = this.raw && this.raw.phoneGrace;
    const id = c && P.isPhoneOs(c.os) ? c.deviceId : ((grace && grace.id) || this.pairing.returnPhone);
    if (this.raw && typeof this.raw.releasePending === 'function') this.raw.releasePending(id);
    if (id && this.raw && typeof this.raw.noteReleased === 'function') this.raw.noteReleased(id);
    if (this.raw.current && P.isPhoneOs(this.raw.current.os)) this.raw.release();
    else this.raw.endPhoneGrace(); // dropped and waiting to resume: let it go too
    this.emit('change');
  }

  _fail(message) {
    this.message = message;
    this.emit('change');
  }

  _doneConnecting(message) {
    if (!this.connecting && !message) return;
    clearTimeout(this.connecting && this.connecting.timer);
    this.connecting = null;
    this.message = message;
    this.emit('change');
  }

  _reset() {
    if (!this.info && !this.adb && !this.apps.length && !this.appsDeviceId) return this.emit('change');
    this.info = null;
    this.infoId = null;
    this.adb = null;
    this.appsDeviceId = null;
    this.apps = [];
    this.assets++;
    this.emit('change');
  }

  // Big things the state push leaves out (it goes out every second): fetched when `assets` bumps.
  // deviceId owns the whole response (an iPhone preview loads with no apps session);
  // appsDeviceId carries this session's App info eligibility separately.
  assetsView() {
    const c = this.server.current; // same owner rule as view.connected: a computer is not a phone
    return { deviceId: isPhone(c) ? c.deviceId : null, appsDeviceId: this.appsDeviceId,
      wallpaper: this.info?.wallpaper || '', apps: this.apps,
      iosPreviews: this.pairing.previews?.list(true) || [] };
  }

  get view() {
    const c = this.server.current;
    const returning = !isPhone(c) && this.pairing.returnPhone && this.pairing.list().find((p) => p.id === this.pairing.returnPhone);
    return {
      nearby: this.nearby(),
      connected: isPhone(c) ? { id: c.deviceId, name: c.name, os: c.os, rttMs: c.rttMs, usb: !!c.ice } : null,
      connecting: this.connecting ? { id: this.connecting.id, name: this.connecting.name } : null,
      returning: returning ? { id: returning.id, name: returning.name } : null,
      message: this.message,
      held: !isPhone(c) && this.raw.phoneHolds(), // the phone dropped and may come back
      info: this.info && { ...this.info, wallpaper: !!this.info.wallpaper },
      adb: this.adb,
      apps: this.apps.length,
      appsStatus: this.appsSession?.status || 'idle',
      assets: this.assets,
      iosPreviews: this.pairing.previews?.list() || [],
      bridge: this.bridge ? this.bridge.view : null,
    };
  }
}

module.exports = { Phone };
