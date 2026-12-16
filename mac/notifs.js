// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Notifications both ways: this Mac's notifications go to the peer
// while it accepts them (`notif.policy`); the peer's show here as native notifications from
// TwinDesk. Reading needs Full Disk Access (the helper reads the Notification Center database).
//
// Events: 'change' — this.view changed; 'click' ({app, appName, from, pairId, posterUser, origin, profileOpen?}) —
// one of the peer's was clicked, with the device that posted it, its pairing lifetime, the key's
// user and originOf(m): who on the phone posted it.
'use strict';

const { Notification, nativeImage, globalShortcut } = require('electron');
const { EventEmitter } = require('events');
const P = require('../shared/protocol.js');
const { originOf, keyUser } = require('../shared/notif-origin.js');
const { IconsOut, IconsIn } = require('../shared/notificon.js');
const { actionsOf, messageIdentityOf, bindReply, replyHistory, withPhoneActions, hidden, present } = require('../shared/notifacts.js');
const { richOf, popupOn } = require('../shared/notifpop.js');
const { modeOf, isPaused } = require('../shared/notifrules.js');
const { otpOf, quietCopy } = require('../shared/otp.js');
const { OtpOfferTracker } = require('../shared/otp-offer.js');
const { createOtpShortcut, validOtpShortcut } = require('./otp-shortcut.js');
const { typeLatest } = require('../shared/otp-type.js');
const { cut } = require('../shared/cut.js');

const T = P.T;
const str = cut;

function formatFallback(key, vars) {
  return vars ? String(key).replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m)) : String(key);
}

class Notifs extends EventEmitter {
  constructor({ server, helper, getSettings, saveSettings }) {
    super();
    this.iconsOut = new IconsOut();
    this.iconsIn = new IconsIn(nativeImage); // none: macOS shows TwinDesk's icon with every notification
    Object.assign(this, { server, helper, getSettings, saveSettings });
    this.peerAccepts = false;
    this.access = 'unknown'; // 'ok' | 'noAccess' (Full Disk Access) | 'unknown'
    this.apps = new Map(); // app -> {app, appName, at} seen here (newest first in the view)
    this.sent = 0;
    this.shown = 0;
    this.live = []; // keep shown Notification objects alive until closed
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
    this.nativePermission = new (require('./notification-permission').NotificationPermission)();
    this.nativePermission.on('change', () => this.emit('change'));
    this.nativeFailure = false;
    void this.nativePermission.refresh();
    this.sentIds = new Set(); // ids this session sent to the peer: only those may be taken back
    this.otpKey = ''; // the "Type latest code" global shortcut, registered
    this.applyOtpKey();

    server.on('client', () => {
      this.otp.clearAll();
      this.sentIds.clear();
      this.peerAccepts = false;
      this.sendPolicy();
      this._watch();
    });
    server.on('closed', () => {
      if (server.current) return;
      this.otp.clearAll();
      this.sentIds.clear();
      this.peerAccepts = false;
      this._watch();
    });
    server.on(`t:${T.NOTIF_POLICY}`, (m) => {
      if (!m || typeof m !== 'object') return; // a malformed peer message changes nothing
      this.peerAccepts = !!m.accept;
      this._watch();
      this.emit('change');
    });
    server.on(`t:${T.NOTIF}`, (m, ctx, ws) => this._show(m, ctx, ws));
    server.on('t:notif.gone', (m, ctx, ws) => {
      if (!m || typeof m !== 'object') return;
      if (this._retired(ctx, ws)) return; // a late gone from a session that is no longer live
      const offer = m && typeof m.id === 'string' ? this.otp.findByNotif(m.id) : null;
      if (offer && offer.source === 'notif' && offer.sources.size === 1) this.otp.clearSource('notif', offer.phoneId);
      this.gone(m.id, ctx && ctx.deviceId);
    }); // gone from the phone (shared/notifacts.js)
    helper.on('ready', () => this._watch());
    helper.on('event', (name, ev) => {
      if (name === 'notif') this._local(ev);
      else if (name === 'notifGone') this._localGone(ev);
      else if (name === 'notifState') this._setAccess(ev.state === 'ok' ? 'ok' : 'noAccess');
    });
  }

  get cfg() {
    return this.getSettings().notifs;
  }

  sendPolicy() {
    this.server.sendToClient({ t: T.NOTIF_POLICY, accept: !!this.cfg.receive, rich: popupOn(this.cfg) }); // rich: pictures and live progress, only for TwinDesk's pop-ups (notifpop.js)
  }

  applySettings() {
    this.otpShortcut.sync(validOtpShortcut(this.cfg.otpShortcut));
    if (!this.cfg.receive) this.otp.clearSource('notif');
    else this.otp.revalidate();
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
      try { globalShortcut.unregister(this.otpKey); } catch (_) { /* already gone */ }
    }
    this.otpKey = '';
    if (!acc || !globalShortcut) return;
    let ok = false;
    try {
      ok = globalShortcut.register(acc, () => this.typeOtp());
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
      const I18n = require('../shared/i18n.js');
      const s = this.getSettings() || {};
      let sys = 'en';
      try { sys = require('electron').app.getLocale(); } catch {}
      const lang = I18n.resolveLanguage((s.ui && s.ui.language) || '', sys);
      return I18n.create(lang).t(key, vars);
    } catch {
      return formatFallback(key, vars);
    }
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

  clearOtp() {
    this.otp.clearAll();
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
    const peer = this.server.current ? this.server.current.name : '';
    const item = {
      id: `otp:${offer.id}`, app: '', appName: '',
      title: offer.label || this._tr('Verification code'),
      subtitle: '', body: '', at: offer.at, from: offer.phoneId, reply: false, actions: [],
    };
    const how = present(this, item, {}, { from: peer, code: offer.code, otpId: offer.id, autoCopy: false });
    if (how === 'popup') return true;
    if (how !== 'native' || !Notification.isSupported()) return false;
    const n = new Notification({
      title: item.title,
      subtitle: peer,
      body: '',
      actions: [this._tr('Use code'), this._tr('Copy {code}', { code: offer.code })].map((text) => ({ type: 'button', text })),
    });
    n.on('action', (_e, i) => {
      if (i === 0) return void this.useOtp(offer.id);
      if (i === 1) return void this.otp.copyOffer(offer.id);
    });
    const drop = () => {
      if (this.otpToasts.get(offer.id) === n) this.otpToasts.delete(offer.id);
      this.live = this.live.filter((x) => x !== n);
    };
    n.on('close', drop);
    this.otpToasts.set(offer.id, n);
    this.live.push(n);
    const t = setTimeout(drop, 60000);
    if (t && t.unref) t.unref();
    n.show();
    return true;
  }

  _dismissOtpOffer(offer) {
    const id = `otp:${offer.id}`;
    if (this.pop) this.pop.gone(id);
    const n = this.otpToasts.get(offer.id);
    if (n) {
      this.otpToasts.delete(offer.id);
      try { n.close(); } catch {}
      this.live = this.live.filter((x) => x !== n);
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

  // Read the database only while something would be sent; else just check access for the tab.
  _watch() {
    if (!this.helper.running) return;
    const on = !!(this.cfg.send && this.peerAccepts && this.server.current) || !!this.webWant;
    this.helper.request('notifWatch', { on }).then((r) => this._setAccess(r.readable ? 'ok' : 'noAccess'), () => {});
  }

  _setAccess(a) {
    if (this.access === a) return;
    this.access = a;
    this.emit('change');
  }

  // TwinDesk Web's devices that show this Mac's notifications (shared/web/webhub.js notifSource).
  want(on) {
    if (!!on === !!this.webWant) return;
    this.webWant = !!on;
    this._watch();
  }

  _local(ev) {
    const app = str(ev.app, 200);
    this.apps.set(app, { app, appName: str(ev.appName, 100) || app, at: Date.now() });
    if (this.apps.size > 200) this.apps.delete(this.apps.keys().next().value); // the view shows 40; the rest is a peer-fed list
    if (this.webWant && !(this.cfg.muted || []).includes(app)) {
      this.emit('notif', { id: str(ev.id, 64), app, appName: str(ev.appName, 100), title: str(ev.title), subtitle: str(ev.subtitle), body: this.cfg.hideText ? '' : str(ev.body), at: Number(ev.at) || Date.now() });
    }
    if (!this.cfg.send || !this.peerAccepts || !this.server.current || (this.cfg.muted || []).includes(app)) return this.emit('change');
    this.server.sendToClient({
      t: T.NOTIF, id: str(ev.id, 64), app, appName: str(ev.appName, 100), title: str(ev.title), subtitle: str(ev.subtitle),
      body: this.cfg.hideText ? '' : str(ev.body), at: Number(ev.at) || Date.now(),
      icon: this.iconsOut.take(this.server.current, app, ev.icon),
    });
    this._markSent(str(ev.id, 64));
    this.sent++;
    this.emit('change');
  }

  // Only an id this session sent to the peer may be taken back from it, once.
  _markSent(id) {
    if (!id) return;
    this.sentIds.add(id);
    if (this.sentIds.size > 200) this.sentIds.delete(this.sentIds.values().next().value);
  }

  // The Mac notification left Notification Center: the peer that got it drops its copy.
  _localGone(ev) {
    const id = str(ev && ev.id, 64);
    if (!id || !this.sentIds.delete(id)) return; // never sent here: nothing to take back
    if (!this.cfg.send || !this.peerAccepts || !this.server.current) return; // notifications off now: nothing is sent
    this.server.sendToClient({ t: 'notif.gone', id });
  }

  _show(m, ctx, socket) {
    if (!m || typeof m !== 'object') return; // a malformed peer message shows nothing
    const from = ctx && ctx.deviceId;
    // A late post from a session that is no longer the live one: the same phone and pairing
    // may already have reconnected, so it must not replace that session's row, refresh or
    // close its toast, copy its code or answer its buttons. An injected message (no socket),
    // the session's own fallback path and a guest link are still the live context: only the
    // context is checked here, never the socket.
    if (this._retired(ctx, socket)) return;
    if (!this.cfg.receive || hidden(this, m)) return; // an app set to Hide: not kept either
    if (m.sounded === true) this.emit('sound'); // it sounded on the phone: pause what plays here a moment (shared/callpause.js)
    const peer = this.server.current ? this.server.current.name : '';
    const appName = str(m.appName, 100);
    // The recent ones, for Overview and Messages' chat apps (as the PC keeps them).
    const item = { id: str(m.id, 200) || String(Date.now()), app: str(m.app, 200), appName, title: str(m.title, 200) || appName || peer, subtitle: str(m.subtitle, 200), body: str(m.body, 1000), at: Math.round(Number(m.at)) || Date.now(), reply: m.reply === true, actions: actionsOf(m), ...messageIdentityOf(m, socket && socket === this.replySocket(from) && from), ...richOf(m) };
    if (!this.historyIcons) this.historyIcons = new Map();
    if (item.app && typeof m.icon === 'string' && m.icon.startsWith('data:image/') && m.icon.length < 200000) {
      this.historyIcons.delete(item.app);
      this.historyIcons.set(item.app, m.icon);
      if (this.historyIcons.size > 60) this.historyIcons.delete(this.historyIcons.keys().next().value);
    }
    if (from) item.from = from;
    // The exact session this toast or window was shown from. A reconnect keeps the device
    // and its pairing but gets a new socket, so the old one must not act for the new one.
    // The delivering socket is used only while it is one of the live session's paths; an
    // injected message (no socket) or an older caller falls back to the live outbound one.
    if (from) {
      const originSocket = socket && this._liveSocket(from, socket) ? socket : this.replySocket(from);
      if (originSocket) Object.defineProperty(item, 'originSocket', { value: originSocket });
    }
    // The pairing and posting user this click was made under. The click handler compares the
    // pairing with the live one, so a toast from before Forget + a fresh pairing refuses.
    item.pairId = (ctx && ctx.pairId) || '';
    item.posterUser = keyUser(m.id);
    const origin = originOf(m);
    const profileOpen = origin.kind === 'profile' && this.profileRequest?.(m, origin, item.posterUser, ctx, socket);
    if (profileOpen) Object.defineProperty(item, 'profileOpen', { value: profileOpen });
    bindReply(item, from, socket && socket === this.replySocket(from) ? socket : null, m, this.history);
    this.history = [item, ...(this.history || []).filter((x) => x.id !== item.id)].slice(0, 50);
    // A one-time code: a local-only expiring Copy button, plus short-lived Use code on authorized phone sessions.
    const code = otpOf([item.title, item.subtitle, item.body].join(' '));
    const isPhoneSource = !!(this.server.current && P.isPhoneOs(this.server.current.os) && this.server.current.deviceId === from && (!socket || socket === this.replySocket(from)));
    let otpOffer = null;
    if (code && isPhoneSource) {
      const boundSocket = socket && socket === this.replySocket(from) ? socket : null;
      const res = this.otp.ingest({
        source: 'notif',
        phoneId: from,
        session: boundSocket || this.server.current,
        code,
        at: item.at,
        label: item.appName || item.title,
        notifId: item.id,
        autoCopy: !!this.cfg.otpCopy,
        isAuthorized: () => !!this.cfg.receive && !hidden(this, m) && this.server.current?.deviceId === from && (!boundSocket || this.replySocket(from) === boundSocket),
      });
      otpOffer = res?.offer || null;
    }
    // TwinDesk's window (Reply, buttons, picture, progress), the Mac's own, or none (quiet).
    const how = present(this, item, m, { from: peer, code, icon: m.icon || this.historyIcons.get(item.app), otpId: otpOffer ? otpOffer.id : '', autoCopy: !isPhoneSource });
    if (how === 'popup') {
      this.shown++;
      if (m.sounded === true) this._holdPopupSound(item);
      return void this.emit('change');
    }
    if (how !== 'native' || !Notification.isSupported()) return void this.emit('change');
    // A sounding toast shown here holds media quiet until it clears (shared/callpause.js).
    if (m.sounded === true) this._noteSoundShown(item.id);
    const otpActions = [
      ...(otpOffer ? [this._tr('Use code')] : []),
      ...(code ? [this._tr('Copy {code}', { code })] : []),
    ];
    const n = new Notification({
      title: item.title,
      subtitle: [appName, peer].filter(Boolean).join(' · '),
      body: [str(m.subtitle, 200), str(m.body)].filter(Boolean).join('\n'),
      icon: this.iconsIn.for(m),
      // A one-time code's Use/Copy, then the phone's own buttons (Mark as read…), tapped there.
      actions: [...otpActions, ...item.actions].map((text) => ({ type: 'button', text })),
      // A chat's Reply, typed in the notification itself.
      ...(item.reply ? { hasReply: true, replyPlaceholder: this._tr('Reply') } : {}),
    });
    n.on('reply', (_e, text) => {
      if (this.reply(item.id, text, item.from, item.replySession, item) !== false || typeof text !== 'string' || !text.trim()) return;
      // Refused (its offer expired or moved): the typed words come back here, never silently lost.
      try {
        new Notification({ title: item.title, subtitle: this._tr('Not sent'), body: text.slice(0, 5000) }).show();
      } catch (_) { /* no notification centre */ }
    });
    n.tdId = item.id;
    if (from) n.tdOrigin = from;
    n.on('action', (_e, i) => {
      if (otpOffer && i === 0) return void this.useOtp(otpOffer.id);
      const copyIndex = otpOffer ? 1 : 0;
      if (code && i === copyIndex) return void this.copyOtp(code);
      this.act(item.id, i - otpActions.length, item.from, item);
    });
    this.live.push(n);
    // One hold per toast: close and its 60 s timer each clear at most once, so an old
    // timer never decrements a later toast with the same id (shared/callpause.js).
    let soundTimer = null;
    const drop = () => {
      this.live = this.live.filter((x) => x !== n);
      if (!n.tdSoundHeld) return;
      n.tdSoundHeld = false;
      if (soundTimer) { try { clearTimeout(soundTimer); } catch (_) { /* already fired */ } soundTimer = null; }
      this._noteSoundGone(item.id);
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
    n.on('click', () => this.emit('click', { app: item.app, appName, from, pairId: item.pairId, posterUser: item.posterUser,
      origin, ...(item.profileOpen ? { profileOpen: item.profileOpen } : {}) }));
    soundTimer = setTimeout(drop, 60000);
    if (soundTimer && soundTimer.unref) soundTimer.unref();
    n.show();
    this.emit('change');
  }

  replySocket(from) {
    const c = this.server.current;
    return c?.deviceId === from ? this.server.outbound(c) : null;
  }

  // A delivery is retired once it no longer belongs to the live session. A reconnect keeps
  // the phone and its pairing but makes a new context (and a new socket), so the old one
  // must not act for it. A released context is retired even before it is replaced. Some
  // callers hand an equal context object rather than the live one, so a socket that is
  // still one of the session's live paths counts as the same session; a message with no
  // context (an older caller) is not judged here.
  _retired(ctx, socket) {
    if (!ctx) return false;
    if (ctx.released) return true;
    if (ctx === this.server.current) return false;
    return !this._liveSocket(ctx.deviceId, socket);
  }

  // One of the live session's sockets: its outbound path, or the fallback it kept after a move.
  _liveSocket(from, ws) {
    const c = this.server.current;
    if (!c || !ws || c.deviceId !== from) return false;
    if (c.ws === ws || c.alt === ws) return true;
    return typeof this.server.outbound === 'function' && this.replySocket(from) === ws;
  }

  sendReply(_item, m) { return this.server.sendToClient(m); }

  // Only the live session the shown notification belongs to may receive its action or dismiss:
  // another device (or a newer pairing of this one) never gets it.
  send(m, item) {
    const c = this.server.current;
    if (!c || !item || c.deviceId !== item.from) return false;
    if (item.pairId && c.pairId !== item.pairId) return false;
    // A pairing survives a reconnect, so the socket the notification was shown from must still
    // be one of this session's live paths. A missing origin (no live socket when it was shown)
    // fails closed: nothing may be routed for it.
    if (!item.originSocket || !this._liveSocket(item.from, item.originSocket)) return false;
    this.server.sendToClient(m);
    return true;
  }
  changed() { this.emit('change'); }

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
    return {
      access: this.access,
      nativeAccess: this.nativePermission.view,
      nativeFailure: this.nativeFailure,
      peerAccepts: this.peerAccepts,
      sent: this.sent,
      shown: this.shown,
      paused: isPaused(), // session only (shared/notifrules.js): never in settings
      apps: [...this.apps.values()].sort((a, b) => b.at - a.at).slice(0, 40),
      history: replyHistory(this),
      otp: this.otp.view,
      otpShortcutRegistered: !!this.otpShortcut.held,
      historyIcons: Object.fromEntries([...new Set((this.history || []).map((h) => h.app))]
        .filter((a) => this.historyIcons && this.historyIcons.has(a)).map((a) => [a, this.historyIcons.get(a)])),
    };
  }
}

withPhoneActions(Notifs);

// Gone from the phone (or dismissed here): each sounding toast with that id releases its
// own hold once (its close already did when it fired). A later toast with the same id keeps
// the hold until that later toast is gone.
const prevGone = Notifs.prototype.gone;
Notifs.prototype.gone = function (id, from) {
  const doomed = [...(this.live || [])].filter((n) => n && n.tdId === id && (!from || n.tdOrigin === from));
  const ret = prevGone.call(this, id, from);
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
