// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Calls, Messages, Photos and Files from a phone, for the Mac, PC and Linux apps alike (Hub.kt on
// the phone). Required by main.js only once a phone connects or one of them is switched on, so a
// computer that never uses them never loads this. While each is off nothing of it runs here or on
// the phone; the phone only hears which are on (hub.policy) as a session starts.
//
// server: the phone-facing session (mac/peer.js, or phone-link.js): on('client'|'closed'),
// on('t:<type>'), sendToClient(), current. audio: () => this computer's call sound over Bluetooth
// (callaudio.js), made only while Calls and its Bluetooth option are on with a phone connected.
// btSettings(): opens this computer's Bluetooth settings, where the phone is paired for that.
// send(paths, batch): files to the phone (the file sender's sendBatch); choose(): files picked here.
// share: shared folders' options (foldershare.js), when this computer has them.
// tether: Internet over USB's options (tether.js: adb, cableSerial), when this computer has them.
// shareSheet(paths, title): the system's Share for files here (the Mac's share menu, Windows' Share
// through the helper); none on Linux. Photos' Copy and Share use the picture the viewer shows.
// mediaAlert({photos, videos, name, current()}): this computer's notification for new camera photos
// and videos on the phone (media.new: how many, nothing else). A computer that passes none has no
// such option: its switch isn't shown, hub.policy never asks the phone for them, media.new is dropped.
// current(): still that phone's session with Photos on (for the notification's click).
//
// backup: Photo backup's options (shared/photo-backup.js: file, pictures, receiver, trash, chooseFolder,
// reveal). Its code is loaded only while it's on for a phone (looked at when a phone connects) or its
// settings are opened; off, nothing of it runs.
//
// Events: 'change' (view), 'data' (a reply for the window: forwarded as is), 'call' (call, before).
'use strict';

const crypto = require('crypto');
const { EventEmitter } = require('events');
const P = require('./protocol.js');
const { connectionOf } = require('./asked-send.js');

const T = P.T;
const WHAT = ['calls', 'messages', 'media', 'files'];
const isPhone = (ctx) => !!ctx && P.isPhoneOs(ctx.os); // an iPhone answers Photos and Files; Calls and Messages it says it can't
const sameConnection = (a, b) => a?.conn === b?.conn && a?.deviceId === b?.deviceId;
const str = (v, n = 200) => (typeof v === 'string' ? v.slice(0, n) : '');
const picture = (v, max) => (typeof v === 'string' && /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(v) && v.length <= max ? v : '');

// What the pages may ask the phone for, and which switch it needs.
const ASKS = {
  [T.CALL_DO]: 'calls', [T.CALL_LOG]: 'calls', [T.CONTACTS]: 'calls',
  [T.SMS_THREADS]: 'messages', [T.SMS_THREAD]: 'messages', [T.SMS_PART]: 'messages', [T.SMS_SEND]: 'messages',
  [T.MEDIA_LIST]: 'media', [T.MEDIA_THUMB]: 'media', [T.MEDIA_VIEW]: 'media', [T.MEDIA_SAVE]: 'media', [T.MEDIA_DELETE]: 'media', [T.MEDIA_ALBUMS]: 'media',
  [T.FS_LIST]: 'files', [T.FS_DO]: 'files', [T.FS_SAVE]: 'files',
};
// The phone's answers, passed to the window.
const ANSWERS = {
  [T.CALL_DONE]: 'calls', [T.CALL_LOG]: 'calls', [T.CONTACTS]: 'calls',
  [T.SMS_THREADS]: 'messages', [T.SMS_THREAD]: 'messages', [T.SMS_PART]: 'messages', [T.SMS_SENT]: 'messages', [T.SMS_NEW]: 'messages',
  [T.MEDIA_LIST]: 'media', [T.MEDIA_THUMB]: 'media', [T.MEDIA_VIEW]: 'media', [T.MEDIA_DELETE]: 'media', [T.MEDIA_ALBUMS]: 'media',
  [T.FS_LIST]: 'files', [T.FS_DONE]: 'files',
};
// A path on the phone, relative to its shared storage: no '..', no empty or odd segments.
const phonePath = (v) => {
  if (typeof v !== 'string' || v.length > 1000) return null;
  const parts = v.split('/').filter((p) => p !== '' && p !== '.');
  if (parts.some((p) => p === '..' || /[\u0000-\u001f]/.test(p))) return null;
  return parts.join('/');
};
const fileName = (v) => (typeof v === 'string' && v.trim() && v.length <= 255 && !/[/\u0000-\u001f]/.test(v) && v.trim() !== '.' && v.trim() !== '..' ? v.trim() : '');
// A phone's picture (media.view: a JPEG data: URL) as an Electron image, else null.
function photoImage(data) {
  if (!picture(data, 40e6)) return null;
  try {
    const img = require('electron').nativeImage.createFromDataURL(data);
    return img.isEmpty() ? null : img;
  } catch (_) { return null; }
}
const PAIR_WATCH_MS = 5 * 60000; // looking for the phone's pairing this long after setup or Forget
const PAIR_POLL_MS = 3000;

class PhoneHub extends EventEmitter {
  // audioLimit: what this computer can't do with the calls' sound, said under its switch (Windows).
  // audioStore: the Microsoft Store's build, which has no calls' sound (Calls says so instead).
  constructor({ server, getSettings, save, audio, audioLimit, audioStore, btSettings, send, choose, share, shareSheet, savePhotoAs, movePhotos, photoTempName = 'TwinDesk Photos', mediaAlert, tether, phoneNet, backup }) {
    super();
    Object.assign(this, { server, getSettings, save, makeAudio: audio || null, audioLimit: audioLimit || '', audioStore: !!audioStore, btSettings: btSettings || null, sendFiles: send || null, choose: choose || null, shareSheet: shareSheet || null, mediaAlert: mediaAlert || null });
    this.backupOpts = backup && backup.file ? backup : null;
    this.backup = null;
    this.photoTempName = photoTempName;
    this.pairTimer = null; // looking for the phone's pairing (watchPair)
    this.share = null;
    if (share) {
      this.share = new (require('./foldershare.js').FolderShare)(this, share);
      this.share.on('change', () => this.emit('change'));
    }
    this.tether = null;
    if (tether && tether.adb) {
      this.tether = new (require('./tether.js').Tether)(this, tether);
      this.tether.on('change', () => this.emit('change'));
    }
    // The phone's internet on this computer (#361, phonenet.js): {sysProxy, stateFile}.
    this.phoneNet = null;
    if (phoneNet) {
      this.phoneNet = new (require('./phonenet.js').PhoneNet)(this, phoneNet);
      this.phoneNet.on('change', () => this.emit('change'));
    }
    this.state = null; // hub.state: the phone's permissions (null: no phone, or one too old to know these)
    this.savePhotoAs = savePhotoAs;
    this.photoMove = movePhotos ? new (require('./photo-move.js').PhotoMove)(movePhotos, (m) => this.emit('data', m)) : null;
    this.photoMovePeer = null;
    this.photoPolicyRoute = null;
    this.photoSavePeer = null;
    this.filesMoveSocket = null; // the outbound socket whose hub.state advertised files.move
    this.filesAskedSocket = null; // the outbound socket last asked for (or that last sent) Files state
    this.filesListAsks = new Map(); // ref -> {session}: a listing request and the hub generation that made it
    this.call = null; // {state: 'ringing'|'offhook', number, name, photo, dir, since}
    this.ended = null; // the call that just ended {..., missed, at}
    this.unread = 0; // texts that came in since the Messages page was last looked at
    this.audio = null;
    this.muted = false;
    this.pulled = false; // this call was already moved here or to the phone on purpose
    this.hadHere = false; // this offhook call already had its sound on this computer
    this.offhookRun = 0; // goes up each time a call goes off-hook: the call-start timer acts only for the run it was set in
    this.phoneSession = 0;

    server.on('client', (ctx) => isPhone(ctx) && this.started());
    server.on('closed', (ctx) => isPhone(ctx) && this.stopped());
    if (savePhotoAs) {
      const routeChanged = () => this.photoRouteChanged();
      if (typeof server.route?.onState === 'function') server.route.onState(routeChanged);
      else server.on('transport', routeChanged);
    }
    // Files Move belongs to the socket it was advertised on: a replaced socket keeps nothing.
    const filesRouteChanged = () => this.filesRouteChanged();
    if (typeof server.route?.onState === 'function') server.route.onState(filesRouteChanged);
    else server.on('transport', filesRouteChanged);
    const on = (t, fn) => server.on(`t:${t}`, (m, ctx, ws) => isPhone(ctx) && fn(m, ctx, ws));
    on(T.HUB_STATE, (m, ctx, ws) => {
      const perm = (x) => (x && ['ok', 'partial', 'ask', 'none'].includes(x.perm) ? x.perm : 'ask');
      const missing = (x) => (x && Array.isArray(x.missing) ? x.missing.filter((s) => typeof s === 'string').slice(0, 8) : []);
      const bt = m.bt && typeof m.bt === 'object' ? m.bt : {};
      const source = connectionOf(ctx, ws);
      // Only the socket the phone's pages send on now may advertise a capability. A fallback
      // socket of the same phone is not it, and is ignored rather than allowed to withdraw one.
      const onCurrent = this.arrivalCurrent(ctx, ws);
      const route = savePhotoAs && source && this.photoConnection;
      if (route && sameConnection(route, source)) {
        if (m.media?.saveAs !== true || !['ok', 'partial'].includes(perm(m.media))) this.photoSavePeer = null;
        else if (!sameConnection(route, this.photoSavePeer)) this.photoSavePeer = { ...route, key: crypto.randomUUID() };
      }
      if (this.photoMove && route && sameConnection(route, source)) {
        const allowed = m.media?.move === true && m.media.trash === true && m.media.saveAs === true &&
          ['ok', 'partial'].includes(perm(m.media)) && this.settings.media;
        if (!allowed) this.photoMovePeer = null;
        else if (!sameConnection(route, this.photoMovePeer)) this.photoMovePeer = { ...route, key: crypto.randomUUID() };
        this.photoMove.check();
      }
      // The phone couldn't drop its old pairing and asks its person to forget this computer: this
      // computer forgets the phone too, or it keeps keys the phone no longer has and TwinDesk's own
      // Bluetooth LE link to it fails on them.
      if (bt.forget && !(this.state && this.state.bt.forget) && this.audio && this.audio.unpair) this.audio.unpair();
      const phone = this.phone;
      const currentRoute = !!phone && (ctx === phone || (ctx.deviceId === phone.deviceId && (!phone.ws || !ctx.ws || ctx.ws === phone.ws)));
      const prevMove = !!(this.state && this.state.files && this.state.files.move);
      this.state = {
        calls: {
          perm: perm(m.calls), missing: missing(m.calls),
          // The SIMs a call can go out on (two or more), and whether Hold and the keypad can work (CallCompanion.kt).
          sims: m.calls && Array.isArray(m.calls.sims) ? m.calls.sims.filter((x) => x && typeof x.id === 'string').slice(0, 4).map((x) => ({ id: str(x.id, 200), label: str(x.label, 40) })) : [],
          companion: !!(m.calls && m.calls.companion),
        },
        messages: {
          perm: perm(m.messages), missing: missing(m.messages),
          sims: m.messages && Array.isArray(m.messages.sims) ? m.messages.sims.filter((x) => x && Number.isInteger(x.id)).slice(0, 4).map((x) => ({ id: x.id, label: str(x.label, 40) })) : [], // texts' SIMs (two or more)
          mms: !!(m.messages && m.messages.mms), // sends pictures and group texts
        },
        media: {
          perm: perm(m.media),
          ...(this.photoMove ? { move: !!this.photoMoveRoute } : {}),
          remove: !!(m.media && m.media.remove),
          trash: !!(currentRoute && ctx.os === P.OS.ANDROID && m.media && m.media.remove && m.media.trash === true),
          alerts: !!(m.media && m.media.alerts),
        }, // remove: takes media.delete; trash: takes media.delete action:'trash' (Android 11+); alerts: can send media.new
        files: { perm: perm(m.files), move: onCurrent ? !!(m.files && m.files.move === true) : prevMove }, // move: takes fs.do move (an iPhone with FsMove)
        bt: {
          allowed: bt.allowed !== false, radio: bt.radio !== false, name: str(bt.name, 100), bonded: bt.bonded === true ? true : bt.bonded === false ? false : null,
          le: !!bt.le, bonding: !!bt.bonding, forget: !!bt.forget, // le: paired over Bluetooth LE only (no calls' sound through it)
        },
        opens: !!m.opens,
      };
      if (onCurrent) {
        this.filesMoveSocket = this.state.files.move ? this.phoneSocket : null;
        this.filesAskedSocket = this.phoneSocket;
      }
      if (this.audio) this.audio.phone(this.state.bt.name);
      if (this.backup) this.backup.kick(true); // the phone says what it can: a pass, if backup is on
      this.emit('change');
    });
    // Switched on or off on the phone: this computer keeps the setting.
    on(T.HUB_SET, (m) => {
      if (!WHAT.includes(m.what)) return;
      this.settings[m.what] = !!m.on;
      if (m.what === 'media' && !m.on) this.revokePhotoMove();
      this.save();
      this.applyAudio();
      this.emit('change');
    });
    // Forget on the phone: it forgot this computer, and this computer forgets it too.
    on(T.HUB_BT, (m) => m.unpair && this.forget(true));
    if (this.photoMove) on(T.MEDIA_MOVE, (m, ctx, ws) => {
      const peer = this.photoMoveRoute;
      if (peer && sameConnection(peer, connectionOf(ctx, ws))) this.photoMove.answer(m);
    });
    on(T.CALL_STATE, (m) => this.onCall(m));
    on(T.SHARE_OFFER, (m) => { if (this.share) { this.share.onOffer(m); this.share.host(); } });
    on(T.SHARE_SET, (m) => this.share && this.share.act('serve', { on: !!m.serve })); // switched on the phone
    for (const t of Object.keys(ANSWERS)) on(t, (m, ctx, ws) => this.onAnswer(m, ctx, ws));
    server.on(`t:${T.MEDIA_NEW}`, (m, ctx) => this.onMediaNew(m, ctx));
    // Photo backup's answers stay on that object. The fork's media-alert path above is separate.
    for (const t of [T.MEDIA_INDEX, T.MEDIA_HAS, T.MEDIA_BACKUP, T.MEDIA_CHANGED]) on(t, (m) => this.backup && this.settings.media && this.backup.onAnswer(m));
  }

  // Photo backup, made now if `load` or it's on for a phone. Off, and its module stays unloaded.
  loadBackup(load) {
    if (this.backup || !this.backupOpts) return this.backup;
    if (!load) {
      let text = '';
      try { text = require('fs').readFileSync(this.backupOpts.file, 'utf8'); } catch (_) { return null; }
      if (!/"on":true/.test(text)) return null;
    }
    const { PhotoBackup } = require('./photo-backup.js');
    this.backup = new PhotoBackup(this, this.backupOpts);
    this.backup.on('change', () => this.emit('change'));
    return this.backup;
  }

  get settings() {
    return this.getSettings().hub;
  }

  get phone() {
    const c = this.server.current;
    return isPhone(c) ? c : null;
  }

  // The socket the phone's pages send on now, if any: the server's outbound one, else the session's
  // own (a mesh view's source(), or the ctx's conn/ws).
  get phoneSocket() {
    const phone = this.phone;
    if (!phone) return null;
    if (typeof this.server.outbound === 'function') {
      try { return this.server.outbound(phone) || null; } catch { return null; }
    }
    if (typeof phone.source === 'function') {
      try { return phone.source() || null; } catch { return null; }
    }
    return phone.conn || phone.ws || null;
  }

  // This message arrived on the socket the phone's pages send on now: not a fallback one.
  arrivalCurrent(ctx, ws) {
    const current = this.phoneSocket;
    if (!current) return false;
    const arrived = ws && typeof ws === 'object' ? ws : (ctx && (ctx.conn || ctx.ws));
    return !!arrived && arrived === current;
  }

  // The route was replaced (a resume moved the session to another socket): what an old socket
  // advertised no longer holds, and the socket in use now is asked, even while an earlier
  // replacement's answer is still outstanding. Only an iPhone gates Move on this; a Galaxy
  // needs no advertisement and gets no extra policy.
  filesRouteChanged() {
    const now = this.phoneSocket;
    if (this.state?.files?.move && this.filesMoveSocket !== now) {
      this.state.files.move = false;
      this.filesMoveSocket = null;
      this.emit('change');
    }
    if (!now || now === this.filesAskedSocket || this.phone?.os !== P.OS.IOS || !this.settings.files) return;
    this.filesAskedSocket = now;
    this.policy();
  }

  // A phone's session started (or this was loaded while one is connected).
  started() {
    this.revokePhotoMove();
    this.emit('unasked'); // a new connection does not keep the previous Save
    ++this.phoneSession;
    this.state = null;
    this.photoPolicyRoute = this.savePhotoAs ? this.photoConnection : null;
    this.photoSavePeer = null;
    this.filesMoveSocket = null;
    this.call = null;
    this.unread = 0;
    this.pulled = false;
    this.hadHere = false;
    this.loadBackup(false);
    this.policy();
    this.filesAskedSocket = this.phoneSocket;
    this.filesListAsks.clear(); // a listing asked under the last generation is not this one's
    this.applyAudio();
    if (this.share) this.share.started();
    if (this.tether) this.tether.started();
    if (this.phoneNet) this.phoneNet.started();
    this.emit('started');
    this.emit('change');
  }

  stopped() {
    this.revokePhotoMove();
    this.emit('unasked'); // Stop: the Save's files may no longer arrive on this session
    ++this.phoneSession;
    if (this.share) this.share.stopped();
    if (this.tether) this.tether.stopped();
    if (this.phoneNet) this.phoneNet.stopped();
    if (this.backup) this.backup.stop();
    const had = this.call;
    this.state = null;
    this.photoPolicyRoute = null;
    this.photoSavePeer = null;
    this.filesMoveSocket = null;
    this.filesAskedSocket = null;
    this.filesListAsks.clear(); // the session is gone: its outstanding listings are not ours
    this.call = null;
    this.pulled = false;
    this.hadHere = false;
    this.applyAudio();
    if (had) this.emit('call', null, had);
    this.emit('stopped');
    this.emit('change');
  }

  policy() {
    const s = this.settings;
    this.server.sendToClient({
      t: T.HUB_POLICY, calls: !!s.calls, messages: !!s.messages, media: !!s.media, files: !!s.files, bt: !!(this.makeAudio && s.calls && s.callAudio), // bt: be this computer's hands-free (none on a Mac)
      ...(this.photoMove && s.media ? { photoMove: true } : {}), // only the Mac Direct hub opts in
      ...(this.mediaAlert && s.media && s.mediaAlerts ? { mediaAlerts: true } : {}), // new camera photos and videos (media.new): only when switched on here
    });
  }

  photoRouteChanged() {
    const route = this.photoConnection;
    if (sameConnection(route, this.photoPolicyRoute)) return;
    this.photoSavePeer = null;
    this.revokePhotoMove();
    this.photoPolicyRoute = route;
    // A resumed session may move sockets without a new client event or a transport change.
    if (route) this.policy();
    this.emit('change');
  }

  // ---- from the window ----

  // {do: 'set', what, on} | {do: 'opt', callAudio?, btDevice?, mediaAlerts?} | {do: 'ask', what} | {do: 'seen'}
  // | {do: 'send', msg} | {do: 'audio', a: 'here'|'phone'|'connect'|'check'|'settings'|'forget'} | {do: 'call', a, number?, on?}
  // | {do: 'upload', path, paths? (none: chosen here first)} | {do: 'share', a: 'mount'|'unmount'|'auto'|'serve'|'choose'|'default', on?}
  // | {do: 'copyImage', data} | {do: 'shareImage', data, name}: Photos' viewer, its picture (a data: URL)
  act(r) {
    if (!r || typeof r !== 'object') return;
    const s = this.settings;
    switch (r.do) {
      case 'set':
        if (!WHAT.includes(r.what)) return;
        s[r.what] = !!r.on;
        if (r.what === 'media' && !r.on) this.revokePhotoMove();
        this.save();
        if (this.phone) this.policy();
        this.applyAudio();
        return this.emit('change');
      case 'opt':
        if (typeof r.callAudio === 'boolean') s.callAudio = r.callAudio;
        if (typeof r.callPause === 'boolean') s.callPause = r.callPause; // Calls › Pause media during calls
        if (typeof r.btDevice === 'string') this.btDevice(r.btDevice.slice(0, 400)); // Windows' device ids are long
        if (typeof r.mediaAlerts === 'boolean' && this.mediaAlert) s.mediaAlerts = r.mediaAlerts;
        this.save();
        if (this.phone) this.policy();
        if (typeof r.btDevice === 'string' && this.audio) { this.audio.stop(); this.audio = null; }
        this.applyAudio();
        return this.emit('change');
      case 'ask':
        if (WHAT.includes(r.what) || r.what === 'bt') this.server.sendToClient({ t: T.HUB_ASK, what: r.what });
        return;
      case 'upload':
        return this.upload(r.path, r.paths);
      case 'seen':
        if (!this.unread) return;
        this.unread = 0;
        return this.emit('change');
      case 'send': {
        const accepted = this.ask(r.msg);
        // The Mac's hub IPC sends without a return value. Report a refused removal through its
        // existing reply channel, scoped to the confirmation that produced it.
        if (accepted === false && r.msg?.t === T.MEDIA_DELETE) {
          const { deviceId, session } = r.msg.phone || {};
          if (typeof deviceId === 'string' && Number.isSafeInteger(session) && Array.isArray(r.msg.ids)) {
            this.emit('data', {
              t: T.MEDIA_DELETE, ids: [], failed: Math.min(r.msg.ids.length, 300), confirm: 0,
              phone: { deviceId, session }, ...(r.msg.action === 'trash' ? { action: 'trash' } : {}),
            });
          }
        }
        return accepted;
      }
      case 'audio':
        return this.audioAct(String(r.a || ''));
      case 'call':
        return this.callAct(String(r.a || ''), r);
      case 'share':
        return this.share && this.share.act(String(r.a || ''), r);
      case 'tether': // Internet over USB: {a: 'set', on}
        return this.tether && this.tether.act(String(r.a || ''), r);
      case 'phonenet': // The phone's internet here: {a: 'set', on}
        return this.phoneNet && this.phoneNet.act(String(r.a || ''), r);
      case 'copyImage':
        return this.copyImage(r.data);
      case 'shareImage':
        return this.shareImage(r.data, r.name);
      case 'move':
        return this.actPhotoMove(r);
      case 'savePhotoAs': {
        const peer = this.photoSaveRoute;
        if (peer && peer.key === r.key && typeof r.id === 'string' && /^i\d{1,18}$/.test(r.id)) {
          return this.savePhotoAs(r.id, r.name, peer, () => this.photoSaveRoute === peer);
        }
        return false;
      }
      case 'openImage':
        return this.openImage(r.data, r.name, r.with === true);
      case 'backup': { // Photos › settings › Photo backup: {a: 'load'} when they open, then photo-backup.js's act
        const b = this.loadBackup(true);
        if (!b) return;
        if (r.a === 'load') return this.emit('change');
        return b.act(r);
      }
      default:
    }
  }

  get photoConnection() {
    const phone = this.phone;
    if (!phone || phone.os !== P.OS.ANDROID) return null;
    const socket = typeof this.server.outbound === 'function' ? this.server.outbound(phone) : undefined;
    return connectionOf(phone, socket);
  }

  get photoSaveRoute() {
    const peer = this.photoSavePeer;
    if (!peer || this.phone?.transport === 'ble' || !this.settings.media) return null;
    return sameConnection(this.photoConnection, peer) ? peer : null;
  }

  get photoMoveRoute() {
    const peer = this.photoMovePeer;
    return peer && this.photoSaveRoute && sameConnection(this.photoSaveRoute, peer) ? peer : null;
  }

  revokePhotoMove() {
    this.photoMovePeer = null;
    this.photoMove?.end();
  }

  actPhotoMove(r) {
    const peer = this.photoMoveRoute;
    if (!peer || r.key !== peer.key || r.phone?.deviceId !== peer.deviceId ||
        r.phone.session !== this.phoneSession) return false;
    if (r.a !== 'start') return this.photoMove.act(r.a, r.op);
    const phone = { deviceId: peer.deviceId, session: this.phoneSession };
    const live = () => this.phoneSession === phone.session && this.photoMoveRoute === peer;
    const send = (m) => this.phoneSession === phone.session && sameConnection(this.photoConnection, peer) &&
      (m.a === 'end' || live()) && this.server.sendNow(m);
    return this.photoMove.start(r.ids, phone, peer, live, send);
  }

  // Photos: the picture on this computer's clipboard.
  copyImage(data) {
    const img = photoImage(data);
    if (!img) return false;
    // Electron 44 has no clipboard.writeImage (#414): clipimage.js writes a ClipboardItem there.
    const { writeClipImage } = require('./clipimage.js');
    writeClipImage(require('electron').clipboard, img, img.toPNG()).catch((e) => console.warn('[hub] copy picture:', e.message));
    return true;
  }

  // Photos: the picture as a file (the temp folder's TwinDesk Photos, emptied of older ones), then
  // the system's Share for it.
  shareImage(data, name) {
    if (!this.shareSheet || !photoImage(data)) return false;
    const file = this.tempPhoto(data, name);
    if (!file) return false;
    this.shareSheet([file], require('path').basename(file, '.jpg'));
    return true;
  }

  // Photos: the picture opened in this computer's own app for pictures (Photos, Preview, an image
  // viewer); withPicker: Windows' "Open with" list.
  openImage(data, name, withPicker) {
    if (!photoImage(data)) return false;
    const file = this.tempPhoto(data, name);
    if (!file) return false;
    if (withPicker && process.platform === 'win32') {
      require('child_process').execFile('rundll32.exe', ['shell32.dll,OpenAs_RunDLL', file], { windowsHide: true }, () => {});
      return true;
    }
    require('electron').shell.openPath(file).then((err) => err && console.warn('[hub] open:', err), () => {});
    return true;
  }

  // The picture as a file in the temp folder's TwinDesk Photos (emptied of ones over an hour old).
  tempPhoto(data, name) {
    const fs = require('fs');
    const path = require('path');
    const dir = path.join(require('os').tmpdir(), this.photoTempName);
    try {
      fs.mkdirSync(dir, { recursive: true });
      for (const f of fs.readdirSync(dir)) {
        const p = path.join(dir, f);
        try { if (Date.now() - fs.statSync(p).mtimeMs > 3600000) fs.rmSync(p, { force: true }); } catch (_) { /* in use */ }
      }
      const base = (fileName(name) || 'Photo').replace(/\.[^.]*$/, '').replace(/[\\:*?"<>|]/g, '_').slice(0, 120) || 'Photo';
      const file = path.join(dir, base + '.jpg');
      fs.writeFileSync(file, Buffer.from(String(data).slice(String(data).indexOf(',') + 1), 'base64'));
      return file;
    } catch (e) {
      console.warn('[hub] photo file:', e.message);
      return '';
    }
  }

  // What a page asks the phone for: only the fields each takes, only while that one is on.
  ask(m) {
    if (!m || typeof m !== 'object' || !ASKS[m.t] || !this.settings[ASKS[m.t]] || !this.phone) return false;
    const n = (v, max, d) => Math.max(1, Math.min(max, Number.isInteger(v) ? v : d));
    const ids = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string' && /^[a-z]?\d{1,18}$/.test(x)).slice(0, 300) : []);
    const out = { t: m.t };
    // Messages' requests name the phone and session they were made for: a delayed one is refused
    // rather than sent to a phone that has since replaced it. A send must say which.
    const carrier = m.t === T.SMS_SEND || m.t === T.SMS_THREADS || m.t === T.SMS_THREAD || m.t === T.SMS_PART;
    if (carrier && (m.t === T.SMS_SEND || m.phone !== undefined) && !this.samePhone(m.phone)) return false;
    switch (m.t) {
      case T.CALL_DO: return this.callAct(str(m.a, 20), m);
      case T.CALL_LOG: out.n = n(m.n, 300, 100); break;
      case T.CONTACTS: out.q = str(m.q, 80); break;
      case T.SMS_THREADS: out.n = n(m.n, 300, 60); break;
      case T.SMS_THREAD: Object.assign(out, { id: str(m.id, 20), before: Number(m.before) || 0, n: n(m.n, 200, 50) }); break;
      case T.SMS_PART: out.id = str(m.id, 40); break;
      case T.SMS_SEND: {
        const allowed = this.state?.messages; // an older phone app says nothing: as before
        if (allowed && (!['ok', 'partial'].includes(allowed.perm) || (allowed.missing || []).includes('send'))) return false;
        Object.assign(out, { to: str(m.to, 60), body: str(m.body, 5000), ref: str(m.ref, 60), ...(Number.isInteger(m.sim) && m.sim >= 0 ? { sim: m.sim } : {}) });
        // An MMS (phones that say messages.mms): a picture, and/or everyone in a group. Everyone or
        // nobody: an oversized group, or a member without an address, is refused, never cut down.
        const raw = Array.isArray(m.addrs) ? m.addrs.map((a) => str(a, 60).trim()) : [];
        if (raw.length > 20 || raw.some((a) => !a)) return false;
        const addrs = [...new Set(raw)];
        if (addrs.length > 1) out.addrs = addrs;
        const image = picture(m.image, 6000000);
        if (image) out.image = image;
        break;
      }
      case T.MEDIA_LIST: Object.assign(out, { kind: ['all', 'photos', 'videos', 'screenshots'].includes(m.kind) ? m.kind : 'all', before: str(m.before, 40), n: n(m.n, 500, 120), ...(/^[A-Za-z0-9/_:.\-]{1,80}$/.test(m.album || '') ? { album: m.album } : {}) }); break; // album: one album's (media.albums: Android's bucket number, the iPhone's album identifier)
      case T.MEDIA_ALBUMS: break;
      case T.MEDIA_THUMB: out.ids = ids(m.ids); break;
      case T.MEDIA_VIEW: out.id = str(m.id, 40); break;
      case T.MEDIA_SAVE: out.ids = ids(m.ids); break;
      case T.MEDIA_DELETE: {
        if (!(this.state && this.state.media.remove)) return false; // an older phone app
        if (m.phone !== undefined && !this.samePhone(m.phone)) return false;
        if (m.action !== undefined) {
          // Scoped explicit Trash: never strip action or fall back to legacy permanent delete.
          if (m.action !== 'trash' || !this.samePhone(m.phone)) return false;
          if (!this.state.media.trash || !['ok', 'partial'].includes(this.state.media.perm)) return false;
          if (!Array.isArray(m.ids) || !m.ids.length || m.ids.length > 300) return false;
          if (!m.ids.every((x) => typeof x === 'string' && /^[iv]\d{1,18}$/.test(x))) return false;
          out.ids = [...new Set(m.ids)];
          out.action = 'trash';
          break;
        }
        out.ids = ids(m.ids);
        if (!out.ids.length) return false;
        break;
      }
      case T.FS_LIST: {
        const p = phonePath(m.path);
        if (p == null) return;
        // A per-request reference: the phone echoes it, so an answer is matched to the ask that
        // made it and to the hub generation of that ask, not the one connected when it arrives.
        const ref = crypto.randomUUID();
        Object.assign(out, { path: p, hidden: !!m.hidden, ref });
        this.filesListAsks.set(ref, { session: this.phoneSession });
        if (!this.server.sendToClient(out)) { this.filesListAsks.delete(ref); return false; }
        return true;
      }
      case T.FS_DO: {
        const p = phonePath(m.path);
        const a = ['mkdir', 'rename', 'move', 'delete'].includes(m.a) ? m.a : '';
        if (p == null || !a) return;
        Object.assign(out, { a, path: p, ref: str(m.ref, 60) });
        if (a === 'move') {
          const to = phonePath(m.to);
          if (to == null) return;
          // A request delayed past a replacement phone/session is refused: the page names the one
          // it was shown on. An iPhone Move must name the phone and session its listing came from
          // (every sender of iPhone Move is this lane's renderer). Android keeps its flag-free path
          // for an older sender.
          if ((m.phone !== undefined || this.phone.os === P.OS.IOS) && !this.samePhone(m.phone)) return false;
          // The iPhone acts only while Move is advertised on the socket in use now, so a delayed
          // Enter cannot follow a replacement route to a same-named item there.
          if (this.phone.os === P.OS.IOS && (!this.state?.files?.move || this.filesMoveSocket !== this.phoneSocket)) return false;
          out.to = to;
        } else if (a === 'delete') {
          out.paths = (Array.isArray(m.paths) ? m.paths : []).map(phonePath).filter((x) => x).slice(0, 500);
          if (!out.paths.length) return;
        } else if (!(out.name = fileName(m.name))) return;
        break;
      }
      case T.FS_SAVE:
        out.paths = (Array.isArray(m.paths) ? m.paths : []).map(phonePath).filter((x) => x).slice(0, 500);
        if (!out.paths.length) return;
        break;
      default: return;
    }
    // Photos › Save, Files › Save: the files come back as an ordinary Send (file.offer, drop 'send'),
    // taken even with Take files from {name} off, since they were asked for here (#239: stuck at 0%).
    // The session goes with it. Mac allows that connection's one Send (shared/asked-send.js).
    // Windows and Linux keep their own short window and ignore the session.
    if (out.t === T.MEDIA_SAVE || out.t === T.FS_SAVE) this.emit('asked', this.phone);
    this.server.sendToClient(out);
    return true;
  }

  // The phone and session a page's request was made for is still the one connected.
  samePhone(p) {
    return !!(p && typeof p === 'object' && this.phone && p.deviceId === (this.phone.deviceId || '') && p.session === this.phoneSession);
  }

  // Files from here into a folder on the phone: it's told where this batch goes, then the batch
  // goes as Send does (a direct Wi-Fi link through Bluetooth, as for any files).
  async upload(dir, paths) {
    const p = phonePath(dir);
    if (p == null || !this.settings.files || !this.phone || !this.sendFiles) return;
    if (!Array.isArray(paths)) paths = this.choose ? await this.choose() : [];
    paths = (paths || []).filter((x) => typeof x === 'string' && x).slice(0, 1000);
    if (!paths.length || !this.phone) return;
    const batch = crypto.randomUUID();
    this.server.sendToClient({ t: T.FS_EXPECT, batch, path: p });
    if (!this.sendFiles(paths, batch)) this.emit('data', { t: T.FS_DONE, ok: false, error: 'Nothing to send', path: p });
  }

  // Answer, Decline, End, Call, Mute (the popup, the Calls page). Over Bluetooth the microphone
  // muted is this computer's; otherwise the phone's.
  callAct(a, m = {}) {
    if (!this.settings.calls || !this.phone) return;
    if (a === 'mute') {
      this.muted = !!m.on;
      if (this.audio && this.audio.view.state === 'ready' && this.audio.view.canMute !== false) this.audio.mute(this.muted);
      else this.server.sendToClient({ t: T.CALL_DO, a: 'mute', on: this.muted });
      return this.emit('change');
    }
    if (a === 'dial') {
      const number = str(m.number, 60).replace(/[^\d+*#,;]/g, '');
      const sim = str(m.sim, 200);
      if (number) this.server.sendToClient({ t: T.CALL_DO, a, number, ...(sim ? { sim } : {}) });
      return;
    }
    if (a === 'answer' || a === 'end' || a === 'silence') this.server.sendToClient({ t: T.CALL_DO, a });
    if (a === 'hold') this.server.sendToClient({ t: T.CALL_DO, a, on: !!m.on });
    if (a === 'dtmf' && /^[0-9*#]$/.test(String(m.key))) this.server.sendToClient({ t: T.CALL_DO, a, key: String(m.key) });
  }

  // ---- from the phone ----

  onCall(m) {
    if (!this.settings.calls) return;
    const was = this.call;
    const st = m.state === 'ringing' || m.state === 'offhook' ? m.state : 'idle';
    if (st === 'idle') {
      this.call = null;
      this.muted = false;
      this.pulled = false;
      this.hadHere = false;
      if (was && this.audio) this.audio.idle(); // the microphone as it was, the next call here again
      if (was) this.ended = { ...was, missed: was.state === 'ringing' && was.dir === 'in', at: Date.now() };
    } else {
      const same = was && was.state === st;
      this.call = {
        state: st,
        number: str(m.number, 40) || (was ? was.number : ''),
        name: str(m.name, 100) || (was ? was.name : ''),
        photo: picture(m.photo, 60000) || (was ? was.photo : ''),
        dir: m.dir === 'out' ? 'out' : 'in',
        since: same ? was.since : Date.now(), // this computer's clock: the timer counts from here
        held: !!m.held,
        silenced: !!m.silenced,
        can: Array.isArray(m.can) ? m.can.filter((x) => ['hold', 'dtmf', 'silence'].includes(x)) : [], // an older phone app: none
        app: str(m.app, 60), // a call in an app (WhatsApp, Instagram…): its name; '' for the phone line
      };
    }
    // A call under way with the hands-free link up: its sound comes here (the phone may keep it
    // on itself when the call started there), unless it was sent to the phone during this call.
    // Once the sound has reached here for this call, a later phone-side close (handset/speaker)
    // must not pull it back: the person left it on the phone on purpose.
    // A later report for the same call (the number arriving) keeps the timer, and a timer set for
    // an earlier call or an earlier phone session does nothing.
    if (st === 'offhook' && (!was || was.state !== 'offhook')) {
      this.pulled = false;
      this.hadHere = !!(this.audio && this.audio.view && this.audio.view.here);
      const run = ++this.offhookRun;
      setTimeout(() => {
        const v = this.audio && this.audio.view;
        if (!this.call || run !== this.offhookRun || this.call.state !== 'offhook' || this.pulled || this.hadHere || !v || v.state !== 'ready' || v.here || v.canMove === false) return;
        this.pulled = true;
        this.audio.transfer(true);
      }, 1200);
    }
    this.emit('call', this.call, was);
    this.emit('change');
  }

  // New camera photos and videos on the phone: how many, to this computer's notification. Dropped
  // unless it was switched on here with Photos on, the phone is allowed all its photos and says it does
  // this, and it comes from the session connected now. Only the two counts are read.
  onMediaNew(m, ctx) {
    const s = this.settings;
    const st = this.state && this.state.media;
    const phone = this.phone;
    if (!this.mediaAlert || !s.media || !s.mediaAlerts || !ctx || !phone) return;
    // A mesh route creates a fresh view each time; its authenticated socket stays the same.
    if (ctx !== phone && (!ctx.ws || ctx.ws !== phone.ws || ctx.deviceId !== phone.deviceId)) return;
    if (!st || !st.alerts || st.perm !== 'ok') return; // with only chosen photos allowed, the phone can't see a new one
    const count = (v) => (Number.isInteger(v) && v > 0 ? Math.min(v, 999) : 0);
    const photos = count(m && m.photos);
    const videos = count(m && m.videos);
    if (!photos && !videos) return;
    const generation = this.phoneSession, socket = ctx.ws, id = ctx.deviceId;
    this.mediaAlert({ photos, videos, name: str(ctx.name, 100), current: () => {
      const now = this.phone, media = this.state && this.state.media;
      return !!now && generation === this.phoneSession && now.deviceId === id &&
        (socket ? now.ws === socket : now === ctx) && !!this.settings.media && !!this.settings.mediaAlerts &&
        !!media && media.alerts && media.perm === 'ok';
    } });
  }

  onAnswer(m, ctx, ws) {
    if (!this.settings[ANSWERS[m.t]]) return;
    // Photos and Files answers carry the authenticated phone and session they came from: a page
    // takes a listing only for the owner it asked, and a late answer from a phone or session it
    // has left is dropped here, before it reaches the window.
    if (ANSWERS[m.t] === 'media' || ANSWERS[m.t] === 'files') {
      const phone = this.phone;
      if (!phone || !ctx || ctx.deviceId !== phone.deviceId) return;
      const socket = typeof this.server.outbound === 'function' ? this.server.outbound(phone) : undefined;
      const current = connectionOf(phone, socket);
      if (current ? !sameConnection(current, connectionOf(ctx, ws)) : ctx !== phone) return;
      // A listing that names its request is stamped with the session that asked for it, and an
      // answer for a generation this hub has replaced is dropped: a surviving socket is not proof
      // that this generation asked. An older phone echoes nothing and keeps the old stamp.
      let session = this.phoneSession;
      if (m.t === T.FS_LIST && typeof m.ref === 'string') {
        const ask = this.filesListAsks.get(m.ref);
        this.filesListAsks.delete(m.ref);
        if (!ask || ask.session !== this.phoneSession) return;
        session = ask.session;
      }
      m = { ...m, phone: { deviceId: phone.deviceId, session } };
    }
    if (m.t === T.MEDIA_LIST && this.savePhotoAs) {
      const peer = this.photoSaveRoute;
      const source = connectionOf(ctx, ws);
      m = { ...m, saveKey: peer && sameConnection(peer, source) ? peer.key : '' };
      if (this.photoMove) {
        const move = this.photoMoveRoute;
        m.moveKey = move && sameConnection(move, source) ? move.key : '';
      }
    }
    if ('data' in m) m = { ...m, data: picture(m.data, 12e6) }; // pictures only (thumbnails, previews, MMS)
    if (m.t === T.SMS_NEW && m.msg && !m.msg.out) {
      this.unread++;
      const phone = this.phone;
      const same = !!phone && !!ctx && (ctx === phone || (ctx.deviceId === phone.deviceId && (!phone.ws || !ctx.ws || ctx.ws === phone.ws)));
      const perm = this.state && this.state.messages;
      const allowed = !perm || ['ok', 'partial'].includes(perm.perm);
      if (same && allowed) {
        this.emit('smsNew', { phoneId: phone.deviceId || '', session: this.phoneSession, msg: m.msg, summary: m.summary || null, thread: m.thread || '' });
      }
      this.emit('change');
    }
    this.emit('data', m);
  }

  // ---- call sound over Bluetooth ----

  // The Bluetooth device the connected phone is (each phone its own: one paired before isn't this one), or set it.
  btDevice(id) {
    const s = this.settings;
    const phone = this.phone && this.phone.deviceId;
    if (id === undefined) return (phone && s.btDevices && s.btDevices[phone]) || '';
    if (!phone) return;
    s.btDevices = { ...(s.btDevices || {}), [phone]: id };
    this.save();
  }

  // Running only while Calls and its Bluetooth option are on, with a phone connected.
  applyAudio() {
    const s = this.settings;
    const want = !!(this.makeAudio && s.calls && s.callAudio && this.phone);
    if (!want) {
      this.unwatchPair();
      if (this.audio) {
        this.audio.stop();
        this.audio = null;
        this.emit('change');
      }
      return;
    }
    if (this.audio) return;
    try {
      this.audio = this.makeAudio({ device: () => this.btDevice(), save: (id) => this.btDevice(id) });
    } catch (e) {
      console.log(`[hub] call sound: ${e.message}`);
      this.audio = null;
      return;
    }
    if (!this.audio) return;
    this.audio.on('change', () => {
      // The sound reached this computer during this call: the startup timer must not pull it
      // back after the person moves it to the phone (a sco close sets here false).
      try {
        if (this.call && this.call.state === 'offhook' && this.audio && this.audio.view && this.audio.view.here) this.hadHere = true;
      } catch {}
      this.emit('change');
    });
    this.audio.on('address', (address) => this.phone && this.server.sendToClient({ t: T.HUB_BT, address }));
    this.audio.start(this.state ? this.state.bt.name : '');
  }

  audioAct(a) {
    if (!this.audio) return;
    if (a === 'here' || a === 'phone') { this.pulled = true; this.audio.transfer(a === 'here'); }
    else if (a === 'connect') this.audio.start(this.state ? this.state.bt.name : '');
    else if (a === 'check') { if (this.audio.check) this.audio.check(); } // back in the window: paired meanwhile?
    else if (a === 'settings') this.pairHere();
    else if (a === 'forget') this.forget(false);
  }

  // This computer's Bluetooth settings, where the person pairs the phone over classic Bluetooth (the
  // kind a call goes through; TwinDesk doesn't pair them itself); the phone is looked for until it's there.
  pairHere() {
    if (this.btSettings) this.btSettings();
    this.watchPair();
  }

  // Forget: both forget each other, over classic Bluetooth and LE, so neither keeps keys the other
  // dropped (TwinDesk's own LE link fails on those), and this computer's Bluetooth settings open to
  // pair them again. The phone hears first: over Bluetooth LE the session may go with the pairing.
  forget(fromPhone) {
    this.revokePhotoMove();
    this.emit('unasked'); // Forget: drop the Save exception even when this computer has no call audio
    if (this.photoSavePeer) {
      this.photoSavePeer = null;
      this.emit('change');
    }
    if (!this.audio) return;
    if (!fromPhone && this.phone) this.server.sendToClient({ t: T.HUB_BT, address: this.audio.view.address || '', unpair: true });
    if (this.audio.unpair) this.audio.unpair();
    this.pairHere();
  }

  // Back from pairing: the phone looked for every few seconds for a while, and connected to as soon
  // as it's there (callaudio's check() only looks while it isn't).
  watchPair() {
    clearInterval(this.pairTimer);
    const until = Date.now() + PAIR_WATCH_MS;
    this.pairTimer = setInterval(() => {
      const st = this.audio && this.audio.view.state;
      if (!st || ['ready', 'connecting', 'off'].includes(st) || Date.now() > until) return this.unwatchPair();
      if (this.audio.check) this.audio.check();
    }, PAIR_POLL_MS);
    this.emit('change');
  }

  unwatchPair() {
    if (!this.pairTimer) return;
    clearInterval(this.pairTimer);
    this.pairTimer = null;
    this.emit('change');
  }

  get view() {
    const s = this.settings;
    return {
      calls: !!s.calls, messages: !!s.messages, media: !!s.media, files: !!s.files, callAudio: !!s.callAudio, callPause: !!s.callPause, btDevice: this.btDevice(),
      connected: !!this.phone, name: this.phone ? this.phone.name : '', deviceId: this.phone?.deviceId || '', session: this.phoneSession,
      supported: !!this.state, // the phone app answered (an older one doesn't know these)
      perm: this.state, call: this.call, ended: this.ended, unread: this.unread, muted: this.muted,
      audio: this.audio ? this.audio.view : null, canAudio: !!this.makeAudio, audioLimit: this.audioLimit, audioStore: this.audioStore,
      btSettings: !!this.btSettings, pairWatch: !!this.pairTimer, // pairing for the calls' sound: Open Bluetooth settings, looking for the phone
      share: this.share ? this.share.view : null,
      tether: this.tether ? this.tether.view : null, // Internet over USB (null: not on this computer)
      phoneNet: this.phoneNet ? this.phoneNet.view : null, // the phone's internet here (null: not on this computer)
      shareSheet: !!this.shareSheet, // Photos' Share (none on Linux)
      mediaAlerts: !!s.mediaAlerts, canMediaAlerts: !!this.mediaAlert, // new camera photos and videos as a notification here (computers that have it)
      ...(this.photoMove ? { photoMoveKey: this.photoMoveRoute?.key || '' } : {}),
      ...(this.savePhotoAs ? { photoSaveKey: this.photoSaveRoute?.key || '' } : {}),
    };
  }
}

module.exports = { PhoneHub };
