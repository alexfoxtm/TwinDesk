// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A phone's notifications here (notifs.js on Mac, PC and Linux) kept in step with the phone
// (Notifs.kt there):
//   notif {..., actions?: [title]}   from the phone: its buttons that need no typing (Mark as read…)
//   notif.act {id, i}                to the phone: one of them, clicked here
//   notif.dismiss {id}               to the phone: dismissed here, gone from the phone too
//   notif.gone {id}                  from the phone: gone there (swiped, opened, answered), gone here
// An older phone app sends no actions and no notif.gone, and ignores the other two.
'use strict';

const { randomUUID } = require('crypto');
const { originOf } = require('./notif-origin.js');
const { cut } = require('./cut.js');

const str = cut;

const isMessagingApp = (app) => /^(?:com\.google\.android\.apps\.messaging|com\.samsung\.android\.messaging)$/.test(app);

// Optional identity from Android's one-to-one MessagingStyle projection.
function messagePeerOf(m) {
  return isMessagingApp(m.app) &&
    typeof m.messagePeer === 'string' && /^\+[1-9][0-9]{6,14}$/.test(m.messagePeer) ? m.messagePeer : '';
}

function messageIdentityOf(m, phone) {
  const messagePeer = phone && messagePeerOf(m);
  return messagePeer && Number.isSafeInteger(m.messageAt) && m.messageAt > 0
    ? { messagePeer, messageAt: m.messageAt, messagePhone: phone } : {};
}

// Different phone messages with identical text must still show their own recent Reply.
function noticeScope(m, origin) {
  return isMessagingApp(m.app) ? JSON.stringify([origin, m.id, m.messageAt || m.at, m.replyVersion]) : '';
}

// The buttons of a notif message: up to 3 short titles.
function actionsOf(m) {
  return Array.isArray(m && m.actions) ? m.actions.filter((a) => typeof a === 'string' && a.trim()).slice(0, 3).map((a) => a.slice(0, 40)) : [];
}

// A re-post continues the earlier offer only for the same notification, origin, socket, app and
// verified one-to-one peer. A reused ID or title alone never carries an open draft to it.
function sameProvenOffer(prev, item, from, socket) {
  return !!(prev && prev.reply && prev.replySession && prev.from === from && prev.replySocket === socket &&
    prev.id === item.id && prev.app === item.app && item.messagePeer && prev.messagePeer === item.messagePeer &&
    prev.messagePhone === from && item.messagePhone === from);
}

// The renderer carries an opaque offer ID. The socket stays in the main process.
// history: the list before this item, so a proven re-post keeps its open drafts sendable.
function bindReply(item, from, socket, message, history) {
  if (from && socket) {
    item.copySession = randomUUID();
    Object.defineProperty(item, 'copySocket', { value: socket });
  }
  item.reply = !!(item.reply && message.id && from && socket);
  if (!item.reply) return;
  item.from = from;
  const prev = (history || []).find((h) => h.id === item.id && h.from === from);
  item.replySession = sameProvenOffer(prev, item, from, socket) ? prev.replySession : randomUUID();
  Object.defineProperties(item, {
    replySocket: { value: socket },
    replyVersion: { value: str(message.replyVersion, 40) },
  });
}

function takesFrom(n, item) {
  return typeof n._takes === 'function' ? n._takes(item.from) : !!n.cfg?.receive;
}

function replyIsCurrent(n, item) {
  return !!(item.reply && item.replySocket && n.replySocket(item.from) === item.replySocket
    && takesFrom(n, item) && !hidden(n, item, item.from));
}

function replyHistory(n) {
  return (n.history || []).map((item) => {
    const reply = item.reply && replyIsCurrent(n, item);
    const copySession = item.copySession && copyIsCurrent(n, item) ? item.copySession : undefined;
    return reply === item.reply && copySession === item.copySession ? item : { ...item, reply, copySession };
  });
}

function copyIsCurrent(n, item) {
  return !!(takesFrom(n, item) && item.copySocket && n.replySocket(item.from) === item.copySocket && !hidden(n, item, item.from));
}

// Adds gone(id), act(id, i) and dismiss(id) to a notifs.js class. Its instances have history
// (newest first), live (an Array or a Set of shown Notifications, each with tdId), a way to send
// (send(m)) and to say they changed (changed()).
function withPhoneActions(Cls) {
  Object.assign(Cls.prototype, {
    copyText(id, from, session, includeTitle = false) {
      const item = (this.history || []).find((h) => h.id === id && h.from === from && h.copySession === session);
      if (!item || !session || !copyIsCurrent(this, item)) return false;
      const text = [includeTitle ? item.title : '', item.subtitle, item.body].filter(Boolean).join('\n');
      if (!text) return false;
      const otp = require('./otp.js');
      if (otp.otpOf([item.title, item.subtitle, item.body].filter(Boolean).join(' ')) || otp.otpOf(text)) {
        return typeof this.copyOtp === 'function' ? this.copyOtp(text) : otp.quietCopy(text);
      }
      otp.invalidateQuietCopy();
      require('electron').clipboard.writeText(text);
      return true;
    },
    // The history item a shown notification stands for: its exact origin when the window names
    // one, else only an ID one origin has. A newer post with the same ID never answers for it.
    shownItem(id, from) {
      const all = (this.history || []).filter((h) => h && h.id === id);
      if (typeof from === 'string' && from) return all.find((h) => h.from === from) || null;
      return all.length === 1 ? all[0] : null;
    },
    // Gone here: from the list, and its notification closed. An origin scopes it to that
    // device's row and window; without one, every same-ID row goes (an older phone sends none).
    gone(id, from) {
      id = str(id, 200);
      if (!id) return;
      const scope = typeof from === 'string' && from ? from : undefined;
      if (this.pop) this.pop.gone(id, scope);
      const had = (this.history || []).length;
      this.history = (this.history || []).filter((h) => h.id !== id || (scope !== undefined && h.from !== scope));
      for (const n of [...(this.live || [])]) {
        if (n.tdId !== id || (scope !== undefined && n.tdOrigin !== scope)) continue;
        try { n.close(); } catch {}
        if (this.live instanceof Set) this.live.delete(n);
        else this.live = this.live.filter((x) => x !== n);
      }
      if (this.history.length !== had) this.changed();
    },
    reply(id, text, from, session, exact) {
      const item = (this.history || []).find((h) => h.id === id && h.from === from && h.replySession === session);
      if (!item || (exact && item !== exact) || !replyIsCurrent(this, item) || typeof text !== 'string' || !text.trim()) return false;
      const msg = { t: 'notif.reply', id, text: text.slice(0, 5000) };
      if (item.replyVersion) msg.replyVersion = item.replyVersion;
      if (this.sendReply(item, msg) === false) return false;
      item.replies = [...(item.replies || []), { text: msg.text, at: Date.now() }].slice(-20);
      this.changed();
      return true;
    },
    act(id, i, from, exact) {
      const item = this.shownItem(id, from);
      if (!item || (exact && item !== exact) || !Number.isInteger(i) || !(item.actions || [])[i]) return false;
      return this.send({ t: 'notif.act', id: item.id, i }, item) !== false;
    },
    dismiss(id, from, exact) {
      const item = this.shownItem(id, from);
      if (!item || (exact && item !== exact)) return false;
      this.send({ t: 'notif.dismiss', id: item.id }, item);
      this.gone(item.id, item.from);
      return true;
    },
  });
}

// Multi-device (mac|windows|linux/mesh/notifs.js): the same list, for every device's notifications.
// Each item keeps the device it came from (`from`); its buttons, Reply and dismiss go back to that
// device only, and only while it is connected here (a notification relayed by another computer has
// none). Its instances have bus (send(id, m), connectedIds()) and changed().
function withMeshPhoneActions(Cls) {
  withPhoneActions(Cls);
  Object.assign(Cls.prototype, {
    // A notification just shown: into the list (newest first, 50 kept). `direct` = it came from the
    // device it started on. Returns the item.
    remember(m, { from, origin, on, direct, copy = direct, socket }) {
      if (!this.history) this.history = [];
      if (!this.historyIcons) this.historyIcons = new Map();
      const appName = str(m.appName, 100);
      const item = {
        id: str(m.id, 200) || String(Date.now()),
        app: str(m.app, 200), appName,
        title: str(m.title, 200) || appName || str(on, 100),
        subtitle: str(m.subtitle, 200), body: str(m.body, 1000),
        at: Math.round(Number(m.at)) || Date.now(),
        on: str(on, 100), from: str(origin || from, 200),
        reply: direct && m.reply === true,
        actions: direct ? actionsOf(m) : [],
        ...messageIdentityOf(m, direct && socket && from),
      };
      bindReply(item, copy && from, socket, m, this.history);
      if (item.app && typeof m.icon === 'string' && m.icon.startsWith('data:image/') && m.icon.length < 200000) {
        this.historyIcons.delete(item.app);
        this.historyIcons.set(item.app, m.icon);
        if (this.historyIcons.size > 60) this.historyIcons.delete(this.historyIcons.keys().next().value);
      }
      this.history = [item, ...this.history.filter((x) => !(x.id === item.id && x.from === item.from))].slice(0, 50);
      return item;
    },
    // notif.gone for one origin. The same notification id on another origin keeps its reply offer,
    // and only that origin's current session can still answer it.
    expireOrigin(id, origin) {
      id = str(id, 200);
      origin = str(origin, 200);
      if (!id || !origin) return false;
      const before = (this.history || []).length;
      this.history = (this.history || []).filter((h) => h.id !== id || h.from !== origin);
      for (const n of [...(this.live || [])]) {
        if (n.tdId !== id || n.tdOrigin !== origin) continue;
        try { n.close(); } catch (_) { /* already closed */ }
        if (this.live instanceof Set) this.live.delete(n);
        else this.live = this.live.filter((x) => x !== n);
      }
      // Only that origin's windows: another origin's same-ID window keeps its offer.
      const pop = this.pop;
      if (pop && typeof pop.gone === 'function' && Array.isArray(pop.wins) &&
          pop.wins.some((w) => w && w.id === id && w.item && w.item.from === origin)) pop.gone(id, origin);
      if ((this.history || []).length !== before) this.changed();
      return (this.history || []).length !== before;
    },
    // One notification by origin and ID. Without an origin, only an ID no other origin shares.
    offerOf(id, from) {
      id = str(id, 200);
      const all = (this.history || []).filter((h) => h.id === id);
      if (typeof from === 'string' && from) return all.find((h) => h.from === from) || null;
      return all.length === 1 ? all[0] : null;
    },
    act(id, i, from, exact) {
      const item = this.offerOf(id, from);
      if (!item || (exact && item !== exact) || !Number.isInteger(i) || !(item.actions || [])[i]) return false;
      return this.sendTo(item, { t: 'notif.act', id: item.id, i });
    },
    dismiss(id, from) {
      const item = this.offerOf(id, from);
      if (!item) return false;
      this.sendTo(item, { t: 'notif.dismiss', id: item.id });
      if (item.from) this.expireOrigin(item.id, item.from);
      else this.gone(item.id);
      return true;
    },
    // notif.act / notif.dismiss: to the device the notification came from, only while connected.
    sendTo(item, m) {
      if (!item || !item.from || !this.bus.connectedIds().includes(item.from)) return false;
      this.bus.send(item.from, m);
      return true;
    },
    send(m, from) {
      return this.sendTo(this.offerOf(m && m.id, from), m);
    },
    replySocket(from) { return this.bus.replySocket?.(from); },
    sendReply(item, msg) { return this.bus.send(item.from, msg); },
    clearHistory() {
      this.history = [];
      this.changed();
    },
    // For view(): the list and the icons of its apps.
    historyView() {
      const h = replyHistory(this);
      const icons = this.historyIcons || new Map();
      return {
        history: h,
        historyIcons: Object.fromEntries([...new Set(h.map((x) => x.app))].filter((a) => icons.has(a)).map((a) => [a, icons.get(a)])),
      };
    },
  });
}

// How a phone's notification is shown here (shared/notifrules.js, shared/notifpop.js), for every
// notifs.js. Before anything: hidden(n, m) → true for an app set to Hide (not kept either). After
// it's in the list: present(n, item, m, {from, code, icon}) → 'popup' (TwinDesk's window showed it),
// 'native' (the caller shows the system's) or 'none' (quiet: the list only). A one-time code goes
// on the clipboard by itself when that's on. A progress bar's updates fill TwinDesk's window in
// place; with the system's, only its first one and its end show.
const rules = () => require('./notifrules.js');
// origin: the device it started on (Multi-device: an app hidden from that device, notifrules fromApps).
function hidden(n, m, origin) {
  return rules().modeOf(n.cfg, m, undefined, origin) === 'hide';
}
function present(n, item, m, { from, code, icon, otpId, autoCopy = true } = {}) {
  const r = rules();
  const mode = r.modeOf(n.cfg, m, undefined, item && item.origin);
  const copyCode = (c) => (typeof n.copyOtp === 'function' ? n.copyOtp(c) : require('./otp.js').quietCopy(c));
  if (autoCopy && code && n.cfg.otpCopy && mode !== 'hide') { try { copyCode(code); } catch (_) { /* no clipboard (tests) */ } }
  if (mode !== 'show') return 'none';
  // The tap identity belongs to this item, so a reused pop-up window reports its own
  // notification's origin on every click (round 2 finding: the first message's origin was kept).
  item.poster = originOf(m);
  const pop = require('./notifpop.js');
  let electron = null;
  try { electron = require('electron'); } catch (_) { /* plain node */ }
  if (pop.popupOn(n.cfg) && electron && typeof electron === 'object' && electron.BrowserWindow) { // under plain node (tests): the system's
    if (!n.pop) {
      n.pop = new pop.NotifPop({
        corner: process.platform === 'win32' ? 'bottom' : 'top',
        look: () => (n.cfg && n.cfg.look === 'capsule' ? 'capsule' : 'card'), // #355
        getLanguage: () => languageOf(n),
        // Keyed by origin and ID: another origin's same-ID notification never takes the click.
        // The exact item the window displays is passed too, so a replacement row that reuses
        // its origin and ID never answers for a pinned draft's old Read or dismiss.
        act: (id, i, it) => n.act(id, i, it && it.from, it),
        reply: (it, text) => n.reply(it.id, text, it.from, it.replySession, it),
        dismiss: (id, it) => n.dismiss(id, it && it.from, it),
        // Every field comes from the window's current item, never from the present() call that
        // made the pop-up: an in-place update changes the app, phone, pairing and origin together.
        // A work or cloned app's notification never opens the personal copy (shared/notif-origin.js).
        open: (it) => {
          const c = {
            app: it.app, appName: it.appName,
            ...(it.from ? { from: it.from } : {}), ...(it.sender ? { sender: it.sender, originId: it.sender } : {}),
            ...(it.pairId ? { pairId: it.pairId } : {}), ...(it.direct === true ? { direct: true } : {}),
            ...(Number.isSafeInteger(it.posterUser) ? { posterUser: it.posterUser } : {}),
            ...(it.profileOpen ? { profileOpen: it.profileOpen } : {}),
            origin: it.poster || { kind: 'unknown' },
          };
          if (n.onClick) n.onClick(c); else if (n.emit) n.emit('click', c);
        },
        copy: copyCode,
        useCode: typeof n.useOtp === 'function' ? (id, c) => n.useOtp(id, c) : null,
        armTarget: typeof n.armOtpTarget === 'function' ? (id) => n.armOtpTarget(id) : null,
      });
    }
    // A pop-up that gave way (every slot a Reply draft) showed nothing: not 'popup', so a caller
    // does not count it as shown or mark its offer presented.
    if (!n.pop.show(item, { from, code, icon, otpId: otpId || '' })) return 'none';
    return 'popup';
  }
  if (item.live) {
    if (!n.liveSeen) n.liveSeen = new Set();
    // Per origin and ID: another device's same-ID progress is its own first one.
    const key = `${item.from || ''}\u0000${item.id}`;
    const seen = n.liveSeen.has(key);
    n.liveSeen.add(key);
    if (n.liveSeen.size > 100) n.liveSeen.delete(n.liveSeen.values().next().value);
    if (seen && !item.live.done) return 'none';
  }
  return 'native';
}
// Gone from the phone: its TwinDesk window too (only that origin's, when given).
function popGone(n, id, from) {
  if (n.pop) n.pop.gone(id, from);
}
function languageOf(n) {
  try {
    const s = n.settings || (n.getSettings && n.getSettings()) || {};
    const I18n = require('./i18n.js');
    return I18n.resolveLanguage((s.ui && s.ui.language) || '', require('electron').app.getLocale());
  } catch (_) {
    return 'en';
  }
}

module.exports = { actionsOf, noticeScope, messagePeerOf, messageIdentityOf, bindReply, sameProvenOffer, replyHistory, withPhoneActions, withMeshPhoneActions, hidden, present, popGone };
