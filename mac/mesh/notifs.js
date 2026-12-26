// TwinDesk — Copyright (C) 2026 inukaasith, Erdoğan Yeşil. GPL-3.0, see LICENSE.
// Notifications across every connected device (docs/mesh.md, one pool): this Mac's notifications go
// to every device that accepts them (`notif.policy`); the other devices' show here as native
// notifications from TwinDesk. Reading needs Full Disk Access (the helper reads the Notification
// Center database). Port of windows/notifs.js; the Mac keeps the subtitle line.
//
// Events: 'change' — this.view changed; 'click' ({app, appName, originId, from, sender, pairId,
// direct, posterUser, origin}) — one of the others' was clicked, with the delivering device, its
// pairing lifetime, whether it was direct, the key's user and originOf(m): who on the phone posted it.
'use strict';

const { EventEmitter } = require('events');
const P = require('../../shared/protocol.js');
const { originOf, keyUser } = require('../../shared/notif-origin.js');
const { Pool } = require('../../shared/mesh.js');
const { NotifGuard, isOwn } = require('../../shared/notif-guard.js');
const { IconsOut, IconsIn } = require('../../shared/notificon.js');
const { actionsOf, noticeScope, withMeshPhoneActions, hidden, present } = require('../../shared/notifacts.js');
const { richOf } = require('../../shared/notifpop.js');
const { modeOf, isPaused } = require('../../shared/notifrules.js');
const { otpOf, quietCopy } = require('../../shared/otp.js');
const { OtpOfferTracker } = require('../../shared/otp-offer.js');
const { createOtpShortcut, validOtpShortcut } = require('../otp-shortcut.js');
const { typeLatest } = require('../../shared/otp-type.js');
const { cut } = require('../../shared/cut.js');

const T = P.T;
const RELAYABLE_OS = new Set([P.OS.MAC, P.OS.WIN, P.OS.LINUX]);
const str = cut;

function formatFallback(key, vars) {
  return vars ? String(key).replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m)) : String(key);
}

// The Pool's view of the mesh for notifications. Items from a device are always shown here; items
// go only to devices whose notif.policy accepted (mesh entry .notifPool === true), checked in send().
function notifPeers(mesh, notifs) {
  return mesh.peers().map((e) => ({
    id: e.id,
    mesh: e.mesh,
    pool: true,
    send: (msg) => {
      if (e.notifPool !== true || !notifs._sendsTo(e.id)) return false; // and our pair with it sends (consent)
      // The app's icon (sent once per app and device session), kept out of the pool's own copies.
      const { _icon, ...rest } = msg;
      const icon = _icon ? notifs.iconsOut.take(e.id, rest.app, _icon) : undefined;
      return e.send(icon ? { ...rest, icon } : rest);
    },
  }));
}

class Notifs extends EventEmitter {
  // opts:
  //   bus, mesh      as in clipboard.js
  //   getSettings()  -> settings (settings.notifs is used); saveSettings() persists it
  //   helper         the helper process: running, on('ready'|'event'), request(name, args) -> Promise
  //   selfName       this device's name (string or function): sent as `on` with our notifications
  //   peerName(id)   fallback name of a device when the mesh does not know it
  //   Notification   optional; default Electron's
  constructor(opts) {
    super();
    this.bus = opts.bus;
    this.mesh = opts.mesh;
    this.consent = opts.consent || null; // shared/consent.js: each device's own Send / Receive (else the settings' for all)
    this.getSettings = opts.getSettings;
    this.saveSettings = opts.saveSettings || (() => {});
    this.helper = opts.helper;
    this.selfName = opts.selfName;
    this.peerName = opts.peerName;
    this.pairIdOf = typeof opts.pairIdOf === 'function' ? opts.pairIdOf : () => ''; // the sender's pairing lifetime
    this.Notification = opts.Notification || require('electron').Notification;
    this.iconsOut = new IconsOut(); // our app icons go with the first notification of each app per device session
    this.iconsIn = new IconsIn(require('electron').nativeImage); // none: macOS shows TwinDesk's icon with every notification
    this.pool = new Pool({ name: 'notif', selfId: this.mesh.selfId, peers: () => notifPeers(this.mesh, this) });
    this.access = 'unknown'; // 'ok' | 'noAccess' (Full Disk Access) | 'unknown'
    this.apps = new Map(); // app -> {app, appName, at} seen here (newest first in the view)
    this.sent = 0;
    this.shown = 0;
    this.live = new Set(); // shown toasts, kept alive until closed
    this._sounding = new Map(); // sounding toasts shown here, id -> times shown
    this.otpToasts = new Map(); // offer id -> synthetic native Notification
    this.otp = new OtpOfferTracker({
      copy: (code) => this.copyOtp(code),
      fill: (code, token) => this._fillOtp(code, token),
      captureTarget: () => this._captureOtpTarget(),
      cancelTarget: (token) => this.helper?.send?.('otpCancel', { token }),
      presentOffer: (offer) => this._presentOtpOffer(offer),
      dismissOffer: (offer) => this._dismissOtpOffer(offer),
      onChange: () => this.emit('change'),
    });
    this.otpShortcut = createOtpShortcut(this.otp);
    this.otpShortcut.sync(validOtpShortcut(this.cfg?.otpShortcut));
    this.nativePermission = new (require('../notification-permission').NotificationPermission)();
    this.nativePermission.on('change', () => this.emit('change'));
    this.nativeFailure = false;
    void this.nativePermission.refresh();
    this.otpKey = ''; // the "Type latest code" global shortcut, registered
    this.applyOtpKey();
    this.guard = new NotifGuard(); // the same text from the same app within seconds goes once (a loop between devices)
    this.echoes = []; // {title, body, until}: shown here from another device, never sent back
    this.relayedGone = new Map(); // "from\0id" -> peers this Mac relayed that notification to

    const bus = this.bus;
    // A message that names a socket acts only when it is that origin's current socket; a
    // message injected with no socket still acts.
    bus.on(T.NOTIF, (m, from, _conn, ws) => {
      if (ws && ws !== this.replySocket(from)) return;
      this._show(m, from, ws);
    });
    bus.on('notif.gone', (m, from, _conn, ws) => {
      if (ws && ws !== this.replySocket(from)) return;
      if (!m || typeof m !== 'object') return;
      this._goneFrom(m.id, from);
      this._forwardGone(m.id, from); // a copy we relayed onward clears there too
    });
    bus.on(T.NOTIF_POLICY, (m, from, _conn, ws) => {
      if (ws && ws !== this.replySocket(from)) return;
      if (!m || typeof m !== 'object') return; // a malformed peer message changes nothing
      const e = this.mesh.get(from);
      if (e) e.notifPool = m.accept === true;
      this._watch();
      this.emit('change');
    });
    bus.onPeer('welcome', (id) => {
      this._expireActions(id);
      this._dropRelayed(id);
      this.otp.clearPhone(id);
      const e = this.mesh.get(id);
      if (e) e.notifPool = false; // until its notif.policy says otherwise
      this._sendPolicy(id);
      this._watch();
    });
    bus.onPeer('closed', (id) => {
      this._expireActions(id);
      this._dropRelayed(id);
      this.otp.clearPhone(id);
      const e = this.mesh.get(id);
      if (e) e.notifPool = false;
      this._watch();
    });
    bus.onPeer('forgotten', (id) => {
      this._expireActions(id);
      this._dropRelayed(id);
      this.otp.clearPhone(id);
    });
    this.helper.on('ready', () => this._watch());
    this.helper.on('event', (name, ev) => {
      if (name === 'notif') this._local(ev);
      else if (name === 'notifState') this._setAccess(ev.state === 'ok' ? 'ok' : 'noAccess');
    });
  }

  get cfg() {
    return this.getSettings().notifs;
  }

  // True when some connected device shows our notifications.
  get peerAccepts() {
    return this._anyAccepts();
  }

  _anyAccepts() {
    return this.bus.connectedIds().some((id) => {
      const e = this.mesh.get(id);
      return !!e && e.notifPool === true && this._sendsTo(id);
    });
  }

  // Our pair with that device: our notifications go there / theirs show here (shared/consent.js).
  _sendsTo(id) {
    return this.consent ? this.consent.get(id, 'notifs', 'out') : !!this.cfg.send;
  }

  _takes(id) {
    if (this.consent && this.cfg.takeAll) return true; // Receive all notifications (Multi-device)
    return this.consent ? this.consent.get(id, 'notifs', 'in') : !!this.cfg.receive;
  }

  _selfName() {
    const n = typeof this.selfName === 'function' ? this.selfName() : this.selfName;
    return str(n, 100);
  }

  // Our notif.policy to every connected device.
  sendPolicy() {
    for (const id of this.bus.connectedIds()) this._sendPolicy(id);
  }

  _sendPolicy(id) {
    this.bus.send(id, { t: T.NOTIF_POLICY, accept: this._takes(id), rich: require('../../shared/notifpop.js').popupOn(this.cfg) }); // rich: pictures and live progress, only for TwinDesk's pop-ups
  }

  applySettings() {
    this.otpShortcut.sync(validOtpShortcut(this.cfg.otpShortcut));
    this.otp.revalidate();
    this.sendPolicy();
    this._watch();
    this.applyOtpKey();
    this.emit('change');
  }

  // (Re)register the one shortcut from settings.notifs.typeKeys: it types the code TwinDesk
  // already holds (typeOtp), so it does nothing when there is none.
  applyOtpKey() {
    const acc = (this.cfg && this.cfg.typeKeys) || '';
    if (acc === this.otpKey) return;
    if (this.otpKey) {
      try { require('electron').globalShortcut.unregister(this.otpKey); } catch (_) { /* already gone */ }
    }
    this.otpKey = '';
    if (!acc) return;
    let gs = null;
    try { gs = require('electron').globalShortcut; } catch (_) { /* no Electron: nothing to register */ }
    if (!gs) return;
    let ok = false;
    try {
      ok = gs.register(acc, () => this.typeOtp());
    } catch (_) { /* not an accelerator here */ }
    if (ok) this.otpKey = acc;
  }

  // The shortcut's action: the newest code TwinDesk holds, typed through the same text-input
  // path a pasted code takes (the helper types text as it is, whatever the layout). No stored
  // code: nothing is typed.
  typeOtp(typer) {
    const fill = typer || ((code) => {
      this._captureOtpTarget().then((target) => {
        if (target && target.valid && target.token) this._fillOtp(code, target.token);
      });
    });
    return typeLatest(this.otp.view, fill);
  }

  _tr(key, vars) {
    try {
      const I18n = require('../../shared/i18n.js');
      const s = this.getSettings() || {};
      let sys = 'en';
      try { sys = require('electron').app.getLocale(); } catch {}
      const lang = I18n.resolveLanguage((s.ui && s.ui.language) || '', sys);
      return I18n.create(lang).t(key, vars);
    } catch {
      return formatFallback(key, vars);
    }
  }

  _peerOs(id) {
    if (typeof id !== 'string' || !id) return '';
    const direct = this.mesh.get(id);
    if (direct && typeof direct.os === 'string' && direct.os) return direct.os;
    if (typeof this.mesh.known === 'function') {
      const known = this.mesh.known().find((k) => k && k.id === id);
      if (known && typeof known.os === 'string' && known.os) return known.os;
    }
    return '';
  }

  // Only ordinary computer-origin notifications (Mac/Windows/Linux) may be pooled across peers.
  // Android-origin (sensitive or unknown content approved for this Mac only), phone-origin, and
  // unknown-origin notifications stay local to this Mac.
  _canRelay(m, from) {
    if (!m || typeof m !== 'object') return false;
    const senderOs = this._peerOs(from);
    if (!RELAYABLE_OS.has(senderOs)) return false;
    const originId = m.o === undefined ? from : (typeof m.o === 'string' ? m.o : '');
    const originOs = this._peerOs(originId);
    return RELAYABLE_OS.has(originOs);
  }

  copyOtp(code) {
    return quietCopy(code, {
      readChangeCount: this.helper && this.helper.running && typeof this.helper.request === 'function'
        ? () => this.helper.request('clipboardInfo', {}, 500).then((r) => (r && typeof r.changeCount === 'number' ? r.changeCount : null), () => null)
        : null,
    });
  }

  armOtpTarget(id) {
    return this.otp.armTarget(id);
  }

  useOtp(id) {
    return this.otp.use(id);
  }

  clearOtpSource(source, phoneId) {
    this.otp.clearSource(source, phoneId);
  }

  clearOtp(phoneId) {
    if (phoneId) this.otp.clearPhone(phoneId);
    else this.otp.clearAll();
  }

  _captureOtpTarget() {
    if (!this.helper || !this.helper.running || typeof this.helper.request !== 'function') {
      return Promise.resolve({ valid: false, reason: 'helper-unavailable' });
    }
    return this.helper.request('otpTarget', {}, 500).catch(() => ({ valid: false, reason: 'helper-unavailable' }));
  }

  _fillOtp(code, token) {
    if (!this.helper || !this.helper.running || typeof this.helper.request !== 'function') {
      return Promise.resolve({ filled: false, reason: 'helper-unavailable' });
    }
    return this.helper.request('otpFill', { code, token }, 1000).catch(() => {
      this.helper?.send?.('otpCancel', { token });
      return { filled: false, reason: 'helper-unavailable' };
    });
  }

  _presentOtpOffer(offer) {
    if (modeOf(this.cfg, {}) !== 'show') return false;
    const origin = this._nameOf(offer.phoneId, '', offer.phoneId);
    const item = {
      id: `otp:${offer.id}`, app: '', appName: '',
      title: offer.label || this._tr('Verification code'),
      subtitle: '', body: '', at: offer.at, from: offer.phoneId, reply: false, actions: [],
    };
    const how = present(this, item, {}, { from: origin, code: offer.code, otpId: offer.id, autoCopy: false });
    if (how === 'popup') return true;
    if (how !== 'native' || !this.Notification || !this.Notification.isSupported()) return false;
    const n = new this.Notification({
      title: item.title,
      subtitle: origin,
      body: '',
      actions: [this._tr('Use code'), this._tr('Copy {code}', { code: offer.code })].map((text) => ({ type: 'button', text })),
    });
    n.tdOrigin = offer.phoneId;
    n.tdId = item.id;
    n.on('action', (_e, i) => {
      if (i === 0) return void this.useOtp(offer.id);
      if (i === 1) return void this.otp.copyOffer(offer.id);
    });
    const drop = () => {
      if (this.otpToasts.get(offer.id) === n) this.otpToasts.delete(offer.id);
      this.live.delete(n);
    };
    n.on('close', drop);
    this.otpToasts.set(offer.id, n);
    this.live.add(n);
    const t = setTimeout(drop, 60000);
    if (t && t.unref) t.unref();
    n.show();
    return true;
  }

  _dismissOtpOffer(offer) {
    const id = `otp:${offer.id}`;
    this._closeMatchingPopup(id, offer.phoneId);
    const n = this.otpToasts.get(offer.id);
    if (n) {
      this.otpToasts.delete(offer.id);
      try { n.close(); } catch {}
      this.live.delete(n);
    }
  }

  onSmsNew(ev, hub) {
    if (!ev || !ev.phoneId || !ev.msg || ev.msg.out || !hub) return null;
    const isAuthorized = () => !!this.getSettings().hub?.messages &&
      ['ok', 'partial'].includes(hub.state?.messages?.perm) &&
      hub.samePhone({ deviceId: ev.phoneId, session: ev.session });
    if (!isAuthorized()) return null;
    return this.otp.ingest({
      source: 'sms',
      phoneId: ev.phoneId,
      session: `sms:${ev.session}`,
      text: ev.msg.body,
      at: ev.msg.at,
      label: (ev.summary && ev.summary.name) || ev.msg.from || '',
      autoCopy: !!this.cfg.otpCopy,
      isAuthorized,
    });
  }

  onGoogleMessage(ev, gm) {
    if (!ev || !ev.owner || !ev.item || ev.item.me === true || !gm) return null;
    if (!this.getSettings().hub?.messages || !gm.active || gm.state !== 'connected' || gm.owner !== ev.owner || gm.session !== ev.session) return null;
    return this.otp.ingest({
      source: 'gmessages',
      phoneId: ev.owner,
      session: `gm:${ev.session}`,
      text: ev.item.text,
      at: ev.item.at,
      label: (ev.row && ev.row.name) || '',
      autoCopy: !!this.cfg.otpCopy,
      isAuthorized: () => !!this.getSettings().hub?.messages && gm.active && gm.state === 'connected' && gm.owner === ev.owner && gm.session === ev.session,
    });
  }

  setMuted(app, muted) {
    const list = new Set(this.cfg.muted || []);
    if (muted) list.add(String(app));
    else list.delete(String(app));
    this.cfg.muted = [...list].slice(0, 500);
    this.saveSettings();
    this.emit('change');
  }

  // Name of the device where a notification started: the mesh entry, else the `on` it carries,
  // else the sender's own name.
  _nameOf(origin, on, from) {
    const o = this.mesh.get(origin);
    if (o && o.name) return o.name;
    const name = str(on, 100);
    if (name) return name;
    const f = this.mesh.get(from);
    if (f && f.name) return f.name;
    return (this.peerName && this.peerName(from)) || from;
  }

  // The helper reads the database only while something would be sent; else just checks the access
  // for the Notifications tab.
  _watch() {
    if (!this.helper.running) return;
    const on = this._anyAccepts() || !!this.webWant;
    this.helper.request('notifWatch', { on }).then((r) => this._setAccess(r.readable ? 'ok' : 'noAccess'), () => {});
  }

  _setAccess(a) {
    if (this.access === a) return;
    this.access = a;
    this.emit('change');
  }

  _expireActions(id) {
    for (const item of this.history || []) {
      if (item.from !== id) continue;
      item.actionPeer = null;
      item.actions = [];
      item.reply = false;
    }
    this.emit('change');
  }

  // History can outlive a connection. Actions belong only to the exact origin session that
  // supplied the current item; restored history and relayed notifications have no such binding.
  _sendCurrent(item, message) {
    if (!item || !this._takes(item.from) || !(this.history || []).includes(item) || !item.actionPeer ||
        hidden(this, item, item.from) || this.mesh.get(item.from) !== item.actionPeer ||
        !this.bus.connectedIds().includes(item.from) ||
        (item.copySocket && this.replySocket(item.from) !== item.copySocket)) return false;
    return this.bus.send(item.from, message) !== false;
  }

  _goneFrom(id, from) {
    const before = (this.history || []).length;
    this.history = (this.history || []).filter((item) => item.id !== id || item.from !== from);
    const doomed = [...this.live].filter((n) => n.tdId === id && n.tdOrigin === from);
    for (const n of doomed) {
      n.tdActionCurrent = false;
      try { n.close(); } catch {}
      this.live.delete(n);
    }
    // Each sounding toast releases its own hold once (its close already did when it fired).
    for (const n of doomed) {
      if (!n.tdSoundHeld) continue;
      n.tdSoundHeld = false;
      try { this._noteSoundGone(id); } catch (_) { /* never block clearing */ }
    }
    // The popup is independent of history and of the system toast. A cleared list still closes
    // a window whose origin is this session. A missing or different origin stays up.
    const matched = this._closeMatchingPopup(id, from);
    // A window the user already closed leaves no match, but a genuine gone still ends this exact
    // transfer: clear its close mark, or the next transfer reusing the ID stays invisible.
    if (!matched && this.pop && typeof this.pop.gone === 'function' && Array.isArray(this.pop.wins) && id && from) {
      this.pop.gone(id, from);
    }
    const offer = id ? this.otp.findByNotif(id, from) : null;
    if (offer && offer.source === 'notif' && offer.sources.size === 1) this.otp.clearSource('notif', from);
    if (this.history.length !== before) this.changed();
  }

  // Peers this Mac relayed a notification to, for the device it arrived from and its id: only
  // those may have its removal forwarded to them. Bounded like the other per-id records.
  _markRelayed(from, id, peers) {
    if (!from || !id || !peers || !peers.length) return;
    const key = from + '\0' + id;
    let set = this.relayedGone.get(key);
    if (!set) {
      set = new Set();
      this.relayedGone.set(key, set);
    }
    for (const p of peers) if (p && p !== from) set.add(p);
    while (set.size > 32) set.delete(set.values().next().value);
    // This id is the newest again, so the oldest other record is the one dropped at the cap.
    this.relayedGone.delete(key);
    this.relayedGone.set(key, set);
    while (this.relayedGone.size > 200) this.relayedGone.delete(this.relayedGone.keys().next().value);
  }

  // A peer that is gone, reconnected or forgotten is no longer one we relayed to.
  _dropRelayed(peerId) {
    for (const [key, set] of this.relayedGone) {
      if (key.startsWith(peerId + '\0')) { this.relayedGone.delete(key); continue; }
      set.delete(peerId);
      if (!set.size) this.relayedGone.delete(key);
    }
  }

  // The device that sent us this id took it back: the peers we relayed it to hear that too, once.
  _forwardGone(id, from) {
    const key = from + '\0' + str(id, 200);
    const peers = from && this.relayedGone.get(key);
    if (!peers) return;
    this.relayedGone.delete(key);
    const connected = this.bus.connectedIds();
    for (const pid of peers) {
      if (pid === from || !connected.includes(pid) || !this._sendsTo(pid)) continue; // gone, off, or the origin
      const e = this.mesh.get(pid);
      if (!e || e.notifPool !== true) continue; // it stopped taking notifications since the relay
      this.bus.send(pid, { t: 'notif.gone', id: str(id, 200) });
    }
  }

  // The device id stored on the popups for this id, when they all come from one origin, or ''.
  // Absent, empty, or mixed origins fail closed. History is not consulted.
  _explicitPopupOrigin(id) {
    const pop = this.pop;
    if (!pop || !id || !Array.isArray(pop.wins)) return '';
    const origins = new Set();
    for (const w of pop.wins) {
      if (!w || w.id !== id) continue;
      const origin = w.item && w.item.from;
      if (typeof origin !== 'string' || origin === '') return '';
      origins.add(origin);
      if (origins.size > 1) return '';
    }
    return origins.size === 1 ? [...origins][0] : '';
  }

  _closeMatchingPopup(id, from) {
    const pop = this.pop;
    if (!pop || typeof pop.gone !== 'function' || !id || !from || !Array.isArray(pop.wins)) return false;
    // Only that origin's window: another origin's same-ID window keeps its own, even while one
    // of them has a Reply draft open.
    if (!pop.wins.some((w) => w && w.id === id && w.item && w.item.from === from)) return false;
    pop.gone(id, from);
    return true;
  }

  // TwinDesk Web's devices that show this Mac's notifications (shared/web/webhub.js notifSource).
  want(on) {
    if (!!on === !!this.webWant) return;
    this.webWant = !!on;
    this._watch();
  }

  _local(ev) {
    const app = str(ev.app, 300);
    if (!app) return;
    // One we showed from another device, read back from this Mac's notifications: sending it would
    // bounce it between the devices forever.
    const now = Date.now();
    this.echoes = this.echoes.filter((e) => e.until > now);
    if (this.echoes.some((e) => e.title === str(ev.title, 200) && str(ev.body).includes(e.body))) return;
    if (isOwn(app, ev.appName)) return; // TwinDesk's own toasts are never forwarded
    if (this.guard.repeat('out', app, ev.title, ev.body)) return;
    this.apps.set(app, { app, appName: str(ev.appName, 100) || app, at: Date.now() });
    this._recentApps = null;
    if (this.apps.size > 200) this.apps.delete(this.apps.keys().next().value); // the view shows 40; the rest is a peer-fed list
    if (this.webWant && !(this.cfg.muted || []).includes(app)) {
      this.emit('notif', { id: str(ev.id, 64), app, appName: str(ev.appName, 100), title: str(ev.title), subtitle: str(ev.subtitle), body: this.cfg.hideText ? '' : str(ev.body), at: Math.round(Number(ev.at)) || Date.now() });
    }
    if (!(this.cfg.muted || []).includes(app) && this._anyAccepts()) {
      const r = this.pool.publish({
        t: T.NOTIF, id: str(ev.id, 64), app, appName: str(ev.appName, 100), title: str(ev.title), subtitle: str(ev.subtitle),
        body: this.cfg.hideText ? '' : str(ev.body), at: Math.round(Number(ev.at)) || Date.now(), on: this._selfName(),
        _icon: ev.icon, // stripped per device in notifPeers (the icon goes once per app and session)
      });
      if (r.sent.length) this.sent++;
    }
    this.emit('change');
  }

  // The apps seen from each device (newest last, a few dozen each), kept for this run.
  _seen(origin, m) {
    const app = str(m.app, 200);
    if (!origin || !app) return;
    if (!this.seenFrom) this.seenFrom = new Map();
    let one = this.seenFrom.get(origin);
    if (!one) { one = new Map(); this.seenFrom.set(origin, one); if (this.seenFrom.size > 32) this.seenFrom.delete(this.seenFrom.keys().next().value); }
    one.delete(app);
    one.set(app, str(m.appName, 100) || app);
    if (one.size > 60) one.delete(one.keys().next().value);
    this._sortedApps?.delete(one);
  }

  // Per device: [{app, name, hidden}], the apps seen from it and the ones hidden from it (Who shares what).
  appsFrom() {
    const out = {};
    const hiddenFrom = (this.cfg && this.cfg.fromApps) || {};
    const ids = new Set([...(this.seenFrom ? this.seenFrom.keys() : []), ...Object.keys(hiddenFrom)]);
    for (const id of ids) {
      const seen = this.seenFrom?.get(id);
      // Hiding a seen app changes only its flag. An unseen hide still needs the full merge.
      const hides = hiddenFrom[id];
      if (seen && (!hides || Object.keys(hides).every((app) => seen.has(app)))) {
        this._sortedApps ||= new WeakMap();
        let sorted = this._sortedApps.get(seen);
        if (!sorted) {
          sorted = [...seen].sort((a, b) => a[1].localeCompare(b[1]));
          this._sortedApps.set(seen, sorted);
        }
        out[id] = hides
          ? sorted.map(([app, name]) => ({ app, name, hidden: hides[app] !== undefined }))
          : sorted.map(([app, name]) => ({ app, name, hidden: false }));
        continue;
      }
      const list = new Map(seen);
      for (const [app, name] of Object.entries(hides || {})) if (!list.has(app)) list.set(app, name);
      out[id] = [...list].map(([app, name]) => ({ app, name, hidden: !!(hides && hides[app] !== undefined) })).sort((a, b) => a.name.localeCompare(b.name));
    }
    return out;
  }

  // Hidden items are recorded for Who shares what, then dropped before the pool can relay them.
  // Only an allowed computer-origin notification is relayed; Android and unknown stay on this Mac.
  _show(m, from, ws) {
    if (!m || typeof m !== 'object') return; // a malformed peer message shows nothing
    if (!this._takes(from)) return;
    this._seen(m.o || from, m);
    if (hidden(this, m, m.o || from)) return;
    const relay = this._canRelay(m, from);
    const r = this.pool.receive(from, m, { relay });
    if (r.relayed && r.relayed.length) this._markRelayed(from, str(m.id, 200), r.relayed);
    if (r.fresh && r.msg.o && r.msg.o !== from && !this._takes(r.msg.o)) return; // relayed from a device whose notifications we don't take
    if (!r.fresh || !this.Notification || !this.Notification.isSupported()) return;
    const id = str(m.id, 200);
    const originId = r.msg.o || from;
    let updated = false;
    const replaced = [];
    for (const old of [...this.live]) {
      if (id && old.tdOrigin === from && old.tdId === id) {
        updated = true;
        replaced.push(old);
      }
    }
    // A window already showing it is an update too (its own item changes in place): the repeat
    // guard must not drop a progress step or a chat line just because the text is unchanged.
    if (!updated && id && this.pop && Array.isArray(this.pop.wins)
      && this.pop.wins.some((w) => w && w.id === id && w.item && w.item.from === originId)) updated = true;
    if (this.guard.repeat('in', originId, m.app, m.title, m.body, noticeScope(m, r.msg.o)) && !updated) return; // a repeat of what was just shown from that device
    if (m.sounded === true) this.emit('sound'); // it sounded on the phone: pause what plays here a moment (shared/callpause.js)
    const origin = this._nameOf(r.msg.o, m.on, from);
    const appName = str(m.appName, 100);
    // The recent ones, for Overview and Messages' chat apps; buttons and Reply go back to the device.
    const peer = this.mesh.get(from);
    const directOrigin = !!peer && (!r.msg.o || r.msg.o === from);
    const direct = directOrigin && peer.os === P.OS.ANDROID;
    const directPhone = directOrigin && P.isPhoneOs(peer.os);
    const socket = ws && ws === this.replySocket(from) ? ws : null;
    const item = this.remember(m, { from, origin: originId, on: origin, direct, copy: directOrigin, socket });
    Object.assign(item, richOf(m)); // a picture, an avatar, a progress bar: as Direct keeps them
    // A click is bound to the device that delivered it and that device's pairing lifetime, never
    // to the pooled origin or the active phone. A relay is not a direct delivery: it never opens.
    item.sender = str(from, 200);
    item.pairId = str(this.pairIdOf(from), 200);
    item.direct = direct;
    item.posterUser = keyUser(m.id);
    Object.defineProperty(item, 'actionPeer', { value: direct ? peer : null, writable: true });
    const title = item.title;
    const body = str(m.body);
    const code = otpOf([title, str(m.subtitle, 200), body].join(' '));
    let otpOffer = null;
    if (code && directPhone && this.bus.connectedIds().includes(from)) {
      const res = this.otp.ingest({
        source: 'notif',
        phoneId: from,
        session: socket || peer,
        code,
        at: item.at,
        label: appName || title,
        notifId: item.id,
        autoCopy: !!this.cfg.otpCopy,
        isAuthorized: () => this._takes(from) && !hidden(this, m, r.msg.o || from) && this.mesh.get(from) === peer && this.bus.connectedIds().includes(from) && (!socket || this.replySocket(from) === socket),
      });
      otpOffer = res?.offer || null;
    }
    // Actions have no relay protocol: only the authenticated origin can run its buttons.
    const actions = id && direct ? actionsOf(m) : [];
    item.actions = actions;
    if (!id) item.reply = false;
    // TwinDesk's window (Reply, buttons, picture, progress), the system's, or none (quiet).
    const how = present(this, item, m, { from: origin, code, icon: m.icon || (this.historyIcons && this.historyIcons.get(item.app)), otpId: otpOffer ? otpOffer.id : '', autoCopy: !directPhone });
    const closeReplaced = () => {
      for (const old of replaced) {
        old.tdActionCurrent = false;
        try { old.close(); } catch {}
        this.live.delete(old);
        if (old.tdSoundHeld) {
          old.tdSoundHeld = false;
          try { this._noteSoundGone(id); } catch (_) { /* never block showing */ }
        }
      }
    };
    if (how === 'none') return void this.changed(); // quiet, or an update already shown in place: nothing replaces it
    if (how === 'popup') {
      closeReplaced();
      this.shown++;
      if (m.sounded === true) this._holdPopupSound(item);
      return void this.changed();
    }
    this.echoes.push({ title, body: body.slice(0, 80), until: Date.now() + 30000 });
    // A sounding toast shown here holds media quiet until it clears (shared/callpause.js).
    // Acquired before the replaced toasts release, so a re-post never dips the hold.
    if (m.sounded === true) this._noteSoundShown(id);
    closeReplaced();
    const otpActions = [
      ...(otpOffer ? [this._tr('Use code')] : []),
      ...(code ? [this._tr('Copy {code}', { code })] : []),
    ];
    // A one-time code: Use/Copy buttons on the notification; then the phone's own buttons (Mark as read…).
    const n = new this.Notification({
      title,
      icon: this.iconsIn.for(m),
      subtitle: [appName, origin].filter(Boolean).join(' · '),
      body: [str(m.subtitle, 200), body].filter(Boolean).join('\n'),
      actions: [...otpActions, ...actions].map((text) => ({ type: 'button', text })),
    });
    n.tdOrigin = from;
    n.tdId = id;
    n.tdActionCurrent = true;
    n.on('action', (_e, i) => {
      if (!n.tdActionCurrent || !this._takes(from) || !this._takes(r.msg.o || from) ||
          hidden(this, m, r.msg.o || from) || (socket && this.replySocket(from) !== socket)) return;
      if (otpOffer && i === 0) return void this.useOtp(otpOffer.id);
      const copyIndex = otpOffer ? 1 : 0;
      if (code && i === copyIndex) return void this.copyOtp(code);
      const action = i - otpActions.length;
      if (!id || !Number.isInteger(action) || !actions[action]) return;
      this._sendCurrent(item, { t: 'notif.act', id, i: action });
    });
    this.live.add(n);
    // One hold per toast: close and its 60 s timer each clear at most once, so an old
    // timer never decrements a later toast with the same id (shared/callpause.js).
    let soundTimer = null;
    const drop = () => {
      n.tdActionCurrent = false;
      this.live.delete(n);
      if (!n.tdSoundHeld) return;
      n.tdSoundHeld = false;
      if (soundTimer) { try { clearTimeout(soundTimer); } catch (_) { /* already fired */ } soundTimer = null; }
      this._noteSoundGone(id);
    };
    n.tdSoundHeld = m.sounded === true;
    n.on('close', drop);
    n.on('show', () => { this.nativeFailure = false; this.shown++; this.emit('change'); });
    n.on('failed', () => {
      this.nativeFailure = true;
      void this.nativePermission.refresh();
      drop(); // never shown: out of live, and its hold and timer go once, as on close
      this.emit('change');
    });
    n.on('click', () => this.emit('click', { app: str(m.app, 200), appName, originId: from, from, sender: from, pairId: item.pairId, direct, posterUser: item.posterUser, origin: item.poster || originOf(m) }));
    soundTimer = setTimeout(drop, 60000);
    if (soundTimer && soundTimer.unref) soundTimer.unref();
    n.show();
    this.emit('change');
  }

  // A sounding toast shown here: held until it clears, one count per show, so a re-post never
  // resumes early. Silent toasts never reach here, so they never hold. Emits 'sound-shown' with
  // the id on its first show and 'sound-gone' when its last one clears (shared/callpause.js).
  _noteSoundShown(id) {
    id = str(id, 200);
    if (!id || !this._sounding) return;
    this._sounding.set(id, (this._sounding.get(id) || 0) + 1);
    if (this._sounding.get(id) === 1) this.emit('sound-shown', id);
  }

  _noteSoundGone(id) {
    id = str(id, 200);
    if (!id || !this._sounding) return;
    const left = (this._sounding.get(id) || 0) - 1;
    if (left > 0) { this._sounding.set(id, left); return; }
    if (!this._sounding.delete(id)) return;
    this.emit('sound-gone', id);
  }

  // A sounding TwinDesk pop-up holds media quiet for as long as its window is up: hovered, with
  // Reply open, or waiting out its own display timer (shared/notifpop.js _arm). The hold is a
  // flag on that window's own record in pop.wins, never a count kept by id, so only the window
  // that took it can give it back: a late second _close of an old record (Use code's 450 ms
  // close) finds its flag already down and leaves a newer window with the same id alone. An
  // update in place finds the flag up and adds nothing. No timer releases it: unlike a system
  // toast, every way this window goes is seen here, through NotifPop._close or the window's
  // own 'closed' (Cmd+W with Reply open).
  _holdPopupSound(item) {
    const pop = this.pop;
    if (!pop || !Array.isArray(pop.wins)) return;
    const w = pop.wins.find((x) => x && x.item === item); // the window showing this very post
    if (!w || w.tdSoundHeld) return; // not shown (closed while it filled), or changed in place
    this._hookPopupClose();
    w.tdSoundHeld = true;
    this._noteSoundShown(w.id);
    if (w.win && typeof w.win.on === 'function') w.win.on('closed', () => this._releasePopupSound(w));
  }

  _releasePopupSound(w) {
    if (!w || !w.tdSoundHeld) return;
    w.tdSoundHeld = false;
    try { this._noteSoundGone(w.id); } catch (_) { /* never block closing */ }
  }

  _hookPopupClose() {
    const pop = this.pop;
    if (!pop || pop._soundHooked || typeof pop._close !== 'function') return;
    pop._soundHooked = true;
    const origClose = pop._close.bind(pop);
    pop._close = (w) => {
      try { origClose(w); } finally { this._releasePopupSound(w); }
    };
  }

  get view() {
    this._recentApps ||= [...this.apps.values()].sort((a, b) => b.at - a.at).slice(0, 40);
    return {
      access: this.access,
      nativeAccess: this.nativePermission.view,
      nativeFailure: this.nativeFailure,
      peerAccepts: this.peerAccepts,
      sent: this.sent,
      shown: this.shown,
      paused: isPaused(), // session only (shared/notifrules.js): never in settings
      apps: this._recentApps.slice(),
      appsFrom: this.appsFrom(), // per device: its apps and which are hidden here (Who shares what › Notifications)
      otp: this.otp.view,
      otpShortcutRegistered: !!this.otpShortcut.held,
      ...this.historyView(),
    };
  }

  changed() { this.emit('change'); }
}

withMeshPhoneActions(Notifs);
Notifs.prototype.sendTo = function (item, message) {
  return this._sendCurrent(item, message);
};
Notifs.prototype.sendReply = Notifs.prototype.sendTo;
Notifs.prototype.send = function (message) {
  const items = (this.history || []).filter((item) => item.id === message.id);
  return items.length === 1 && this._sendCurrent(items[0], message);
};
// Dismiss one notification: the exact origin and ID when the page knows the origin; without
// one, only an ID no other origin shares (an older page sends none). Another origin's same-ID
// notification is never sent to, removed or closed. A window left after its history is cleared
// is closed only when the request names its origin, or when history has no row with that ID at
// all: an originless request must never borrow an ambiguous ID's window origin.
Notifs.prototype.dismiss = function (id, from, exact) {
  const item = this.offerOf(id, from);
  // A pinned draft's window carries the item it showed: a replacement row that reuses
  // its origin and ID is never sent to, removed or closed by its late dismiss.
  if (item && exact && item !== exact) return false;
  if (!item) {
    if (typeof from === 'string' && from) return this._closeMatchingPopup(id, from);
    if ((this.history || []).some((h) => h && h.id === str(id, 200))) return false;
    return this._closeMatchingPopup(id, this._explicitPopupOrigin(id));
  }
  this._sendCurrent(item, { t: 'notif.dismiss', id: item.id });
  this._goneFrom(item.id, item.from);
  return true;
};

// Each sounding toast releases its own hold once (its close already did when it fired).
// A later toast with the same id keeps the hold until that later toast is gone.
const prevMeshGone = Notifs.prototype.gone;
Notifs.prototype.gone = function (id) {
  const doomed = [...(this.live || [])].filter((n) => n && n.tdId === id);
  const ret = prevMeshGone.call(this, id);
  try {
    for (const n of doomed) {
      if (!n.tdSoundHeld) continue;
      n.tdSoundHeld = false;
      this._noteSoundGone(id);
    }
  } catch (_) { /* never block clearing */ }
  return ret;
};
const prevExpireOrigin = Notifs.prototype.expireOrigin;
Notifs.prototype.expireOrigin = function (id, origin) {
  const doomed = [...(this.live || [])].filter((n) => n && n.tdId === id && n.tdOrigin === origin);
  const ret = prevExpireOrigin.call(this, id, origin);
  try {
    for (const n of doomed) {
      if (!n.tdSoundHeld) continue;
      n.tdSoundHeld = false;
      this._noteSoundGone(id);
    }
  } catch (_) { /* never block clearing */ }
  return ret;
};

module.exports = { Notifs };
