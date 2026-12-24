// TwinDesk — Copyright (C) 2026 inukaasith, Erdoğan Yeşil. GPL-3.0, see LICENSE.
// Clipboard text sharing across every connected device (docs/mesh.md, one pool): a copy goes to the
// devices that accept clipboard from us, a clip from any device is applied once and relayed by the
// Pool. Instant and switch modes, the concealed (password) filter, size limit, clip.policy per
// device and the in-memory Recent list (never on disk). Port of windows/clip.js; the Mac's helper
// reports copies (instant mode) instead of the Windows poll. Pictures (Clipboard › Pictures) go
// straight to each connected device that takes them (shared/clipimage.js MeshClipImages).
//
// Events: 'change' — this.view changed.
'use strict';

const { EventEmitter } = require('events');
const P = require('../../shared/protocol.js');
const { Pool } = require('../../shared/mesh.js');
const { Latest } = require('../../shared/clipsync.js');
const { MeshClipImages, trimPictures } = require('../../shared/clipimage.js');
const { trimHistory, rememberHistory, historyCopyItem, historyItemView, pinHistoryItem, removeHistoryItem, pinLimitReached, restoreHistory, clearUnpinned } = require('../clipboard-history.js');
const { ingressOf, outboundOf } = require('../../shared/hub-route.js');
const { bindSample, clipboardInfo, readSample, readFormats } = require('../clipboard-sample.js');
const { isSkippedApp } = require('../skip-apps.js');
const { staleSocket } = require('./live-socket');

// A Universal Clipboard item read through the helper (#364): how long a read waits for it.
const REMOTE_READ_TIMEOUT_MS = 3000;

// The Pool's view of the mesh for the clipboard. Items from a device are always applied (its
// clip.policy says what it wants from us, not what it sends); items go only to devices whose
// clip.policy accepted (mesh entry .pool) and that our pair with sends to (consent), checked in send().
// One we don't send to stays in the item's `d`, so no device relays it there either.
function clipPeers(mesh, clip) {
  return mesh.peers().map((e) => ({
    id: e.id,
    mesh: e.mesh,
    pool: true,
    send: (msg) => e.pool !== false && clip._sendsTo(e.id) && e.send(msg),
  }));
}

class Clip extends EventEmitter {
  // opts:
  //   bus      { on(type, fn(msg, fromId)), onPeer(event, fn(peerId, info)), send(peerId, msg) -> bool,
  //              selectedId() -> string|null, connectedIds() -> string[] }   (hub.js)
  //   mesh     shared/mesh.js Mesh (entries: {id, name, send, mesh, pool})
  //   getSettings()  -> settings (settings.clipboard is used)
  //   consent  optional shared/consent.js: each device's own Send / Receive (else the settings' for all)
  //   clipboard  {readText() -> string|Promise, writeText(text)}; default Electron's
  //   helper   optional: the helper process {running, send(name, args), request(name, args) -> Promise,
  //            on('event' | 'ready')}: 'clipboard' events (instant mode) and 'clipboardInfo' (concealed)
  //   session(id)    hub.js's current session of a device, required to admit live pastes
  // Events also: 'popup' (kind, text) — "Picture from … copied".
  constructor(opts) {
    super();
    this.bus = opts.bus;
    this.mesh = opts.mesh;
    this.getSettings = opts.getSettings;
    this.clipboard = opts.clipboard || require('electron').clipboard;
    this.helper = opts.helper || null;
    this.consent = opts.consent || null;
    this.session = opts.session || (() => null);
    this.pool = new Pool({ name: 'clip', selfId: this.mesh.selfId, peers: () => clipPeers(this.mesh, this) });
    this.latest = new Latest({ selfId: this.mesh.selfId }); // the latest copy wins (shared/clipsync.js)
    this.lastSync = { sent: null, received: null };
    this.readSequence = 0;
    this.clipboardRevision = 0;
    this.readsInFlight = 0;
    this.receiveSequence = 0;
    this.pendingReceive = null;
    this.lastAppliedText = 0;
    this.receiving = 0;
    this.pending = null; // a sendIfChanged held back while a clip is received: its why
    this.writeChain = Promise.resolve(); // clipboard writes, in the order they were admitted
    this.history = []; // newest first: {dir: 'out'|'in', at, text, size, from, to}
    this.lastSkip = '';
    this.seen = null; // last clipboard text seen by instant mode
    this.frontApp = ''; // the app in front when the current local copy was seen (mac/skip-apps.js)
    this.frontChangeCount = null; // … and that item's changeCount
    const sess = this.session;
    this.images = new MeshClipImages({
      cfg: () => this.cfg, clipboard: this.clipboard,
      onReceiveStart: () => {
        require('../../shared/otp.js').invalidateQuietCopy();
        ++this.receiving;
        ++this.receiveSequence;
      },
      onReceiveEnd: (written) => {
        if (written) ++this.readSequence;
        this._endReceive();
      },
      ids: () => this.bus.connectedIds().filter((id) => this._accepts(id)),
      sendsTo: (id) => this._sendsTo(id), takes: (id) => this._takes(id),
      send: (id, m) => this.bus.send(id, m),
      backlog: (id) => { const x = sess(id); return (x && x.bufferedAmount) || 0; },
      ble: (id) => { const x = sess(id); return !!x && x.transport === 'ble'; },
      socket: (id) => outboundOf(sess(id)),
      socketEpoch: (id) => sess(id)?.outboundEpoch,
      peerName: (id) => { const e = this.mesh.get(id); return (e && e.name) || ''; },
      remember: (dir, item, from, to) => this._remember(dir, item, from, undefined, to),
      popup: (kind, text, presentation) => this.emit('popup', kind, presentation || text),
      log: (line) => console.log(line),
      serialize: (fn) => this._write(fn),
      copied: () => this.latest.copied('image'), // a picture is a copy as text is: the latest wins
      newest: (pic) => this.latest.accept(pic, 'image'),
      onChange: () => this._changed(),
      pasteKeys: '⌘V',
    });

    // Copies made while a device is away go to its Recent when it's back (shared/clipqueue.js).
    this.away = new (require('../../shared/clipqueue.js').MeshClipQueue)(this, {
      readSample: (allowed) => this._readAwaySample(allowed),
      takes: (id) => this._takes(id),
      // With no device selected (nothing connected) the page's Send switch is nobody's pair, so the pairs
      // never hear of it: its off counts for all of them. With one selected it is that device's own, and only
      // its. A live send needs no such check: it goes to connected devices, and then one of them is selected.
      sendsTo: (id) => (!!this.cfg.send || !!this.bus.selectedId()) && this._sendsTo(id),
      nameOf: (id) => this.mesh.get(id)?.name || id,
      changed: () => this._changed(),
      activePair: opts.activePair,
      knownPair: opts.knownPair,
      currentSocket: (id) => sess(id)?.outbound(),
    });
    const bus = this.bus;
    bus.on(P.T.CLIP, (m, from, source, ws) => this._onClip(m, from, source, ws));
    bus.on(P.T.CLIP_QUEUE, (m, from, source, ws = source) => {
      if (ws && ws === sess(from)?.outbound()) return this.away.receive(m, from);
    });
    bus.on(P.T.CLIP_IMAGE, (m, from, source, ws = source) => {
      if (ws && ws !== sess(from)?.outbound()) return;
      if (this.images.on && this._takes(from)) this.images.header(m, from);
    });
    bus.on(P.T.CLIP_IMAGE_PART, (m, from, source, ws = source) => {
      if (ws && ws !== sess(from)?.outbound()) return;
      if (this.images.on && this._takes(from)) this.images.part(m, from);
    });
    bus.on(P.T.CLIP_POLICY, (m, from, source, ws = source) => {
      if (staleSocket(bus, from, ws)) return; // a replaced socket changes nothing
      const e = this.mesh.get(from);
      if (e) e.pool = m.accept !== false;
      console.log(`[clip] ${this._name(from)} takes ${m.accept !== false ? 'the clipboard' : 'no clipboard'}, ${m.images === true ? 'pictures too' : 'no pictures'}`);
      this.images.policy(m, from);
      if (ws && ws === sess(from)?.outbound()) this.away.policy(from, m);
      this._changed();
    });
    bus.on(P.T.CLIP_REQUEST, (m, from, source, ws) => {
      const live = sess(from) && sess(from).outbound();
      if (ws && ws !== live) return;
      this.sendIfChanged('request');
    });
    bus.onPeer('welcome', (id) => {
      this.away.welcome(id);
      const e = this.mesh.get(id);
      if (e) e.pool = true; // until its clip.policy says otherwise
      this.images.reset(id);
      this._sendPolicy(id);
      this._applyWatch();
      this._changed();
    });
    bus.onPeer('forgotten', (id) => this.away.forget(id));
    bus.onPeer('closed', (id) => {
      this.images.reset(id);
      this._applyWatch();
      this._changed();
    });
    bus.onPeer('transport', (id) => this.images.cancelPeerOutgoing(id));
    this.away.applyLatest = (text, allowed) => this._applyQueuedText(text, allowed);
    if (this.helper) {
      this.helper.on('event', (name, ev) => {
        if (name === 'clipboard') this.onLocalCopy(ev);
      });
      this.helper.on('ready', () => setTimeout(() => this.applySettings(), 100));
    }
  }

  async _applyQueuedText(text, allowed) {
    if (!allowed()) return;
    const sequence = ++this.receiveSequence;
    const pending = this.pendingReceive = { allowed };
    const valid = () => sequence === this.receiveSequence && this.pendingReceive === pending && allowed();
    ++this.receiving;
    try {
      // A Universal Clipboard item isn't read to compare: reading it fetches it from the other device.
      const mayBeRemote = this._anySend() ? this.remote : await this._mayBeRemote();
      if (!valid()) return;
      const current = mayBeRemote ? null : await this._readText().catch(() => '');
      if (!valid()) return;
      if (current !== text && !await this._writeText(text, valid)) return;
      if (sequence < this.lastAppliedText) return;
      this.lastAppliedText = sequence;
      ++this.readSequence;
      this.lastSync.received = text;
      this.seen = text;
      this.away.seen = text;
    } finally {
      if (this.pendingReceive === pending) this.pendingReceive = null;
      this._endReceive();
    }
  }

  get cfg() {
    return this.getSettings().clipboard;
  }

  // One clipboard write at a time, in the order they were admitted. A picture's write can be
  // slow (the clipboard re-encodes it); text copied right after it must land after it, not under it.
  _write(fn) {
    const run = this.writeChain.then(fn);
    this.writeChain = run.then(() => {}, () => {});
    return run;
  }

  // What was admitted is asked again at its turn: the switch, the pairing or a newer copy may have
  // changed while it waited. false: nothing was written.
  _writeText(text, valid) {
    return this._write(async () => {
      if (!valid()) return false;
      require('../../shared/otp.js').invalidateQuietCopy();
      await this.clipboard.writeText(text);
      return true;
    });
  }

  // Our pair with that device: our clipboard goes there / theirs is taken here (shared/consent.js).
  _sendsTo(id) {
    const c = this.cfg;
    return !!c.enabled && (this.consent ? this.consent.get(id, 'clipboard', 'out') : !!c.send);
  }

  _takes(id) {
    const c = this.cfg;
    return !!c.enabled && (this.consent ? this.consent.get(id, 'clipboard', 'in') : !!c.receive);
  }

  _anySend() {
    return this.bus.connectedIds().some((id) => this._sendsTo(id));
  }

  // True when some connected device accepts clipboard from us (true with nobody connected, as before).
  get peerAccepts() {
    const ids = this.bus.connectedIds();
    if (!ids.length) return true;
    return ids.some((id) => this._accepts(id));
  }

  _accepts(id) {
    const e = this.mesh.get(id);
    return !!e && e.pool !== false && this._sendsTo(id);
  }

  // Call after settings.clipboard changed.
  applySettings() {
    if (this.pendingReceive && !this.pendingReceive.allowed()) this.pendingReceive = null;
    for (const [id, peer] of this.images.peers) {
      if (!this.images.on || !this._takes(id)) peer.in.drop();
    }
    this.away.configure();
    this.images.applySendConsent();
    const c = this.cfg;
    this.history = trimHistory(this.history, c.historySize);
    this._applyWatch();
    this.sendPolicy();
    this._changed();
  }

  // The helper reports copies only while something would be sent. With a skip list it stays on
  // even with nobody connected: the away poll needs the front app of each copy it may queue.
  _applyWatch() {
    if (!this.helper || !this.helper.running) return;
    this.helper.send('clipboardWatch', { on: this._anySend() || this._watchedApps() });
  }

  // Our clip.policy to every connected device.
  sendPolicy() {
    for (const id of this.bus.connectedIds()) this._sendPolicy(id);
  }

  _sendPolicy(id) {
    this.bus.send(id, { t: P.T.CLIP_POLICY, accept: this._takes(id), images: !!(this.images.on && this._takes(id)), queue: true }); // queue: clip.queue understood here
  }

  // A copy was made on this Mac (helper event). Instant mode sends new copies only, not what was
  // already on the clipboard when the watch began (initial).
  onLocalCopy(ev) {
    ++this.clipboardRevision;
    this.watchedChangeCount = ev?.changeCount;
    if (ev?.concealed === true && Number.isInteger(ev.changeCount)) this.watchedConcealedChangeCount = ev.changeCount;
    this.remote = !!(ev && ev.remote); // Universal Clipboard: see ../clipboard.js (#211)
    if (ev?.remote === true && Number.isInteger(ev.changeCount)) this.watchedRemoteChangeCount = ev.changeCount;
    // The app in front when the copy was seen: the first observation of a change count wins,
    // and an excluded (or unattributed) one is neither sent nor queued. An initial event (the
    // item already there when watching started) and an empty id never attribute a copy. A
    // different app on the previous tick means a switch between ticks, so which app made the
    // copy is unknown: it stays unattributed (an older helper sends no frontBefore), the same
    // fence as Direct (mac/clipboard.js).
    const front = ev && typeof ev.front === 'string' ? ev.front : '';
    const frontBefore = ev && typeof ev.frontBefore === 'string' ? ev.frontBefore : front;
    let attributed = false;
    if (ev && Number.isInteger(ev.changeCount) && !ev.initial && front && ev.changeCount !== this.frontChangeCount) {
      this.frontApp = frontBefore === front ? front : '';
      this.frontChangeCount = ev.changeCount;
      attributed = frontBefore === front;
    }
    // The away queue keeps a refused change count (shared/clipqueue.js refusedChangeCount) so that
    // item stays out after the skip list changes. Its other writer is the away look's refused
    // sample, which can come before this event: an allowed attribution here lifts that pin, and
    // only here, since a count is attributed once. No change count is no identity to keep.
    if (ev && !ev.initial && this._refused(ev.changeCount)) {
      if (Number.isInteger(ev.changeCount)) this.away.refusedChangeCount = ev.changeCount;
      return;
    }
    if (attributed && this.away.refusedChangeCount === ev.changeCount) this.away.refusedChangeCount = null;
    if (this.cfg.mode === 'instant' && !(ev && ev.initial)) this.sendIfChanged('instant');
  }

  destroy() {
    this._applyWatch();
  }

  async _readText() {
    return String((await this.clipboard.readText()) || '');
  }

  // The away poll can run while the helper isn't watching. Classify without fetching data,
  // then check that the text still belongs to the sampled item.
  async _readAwaySample(allowed) {
    const revision = this.clipboardRevision;
    const valid = () => this.helper?.running && allowed();
    if (!valid()) return;
    const info = await clipboardInfo(this.helper);
    // A failed or partial read is not a refused item: it has no identity to keep as a baseline.
    if (!Number.isInteger(info?.changeCount)) return;
    if (this._refused(info.changeCount)) return { refused: true, changeCount: info.changeCount };
    const sample = bindSample(this, revision, info, undefined, (changeCount) => this._refused(changeCount));
    if (!valid() || !sample?.sameItem()) return;
    // A marker disappearing on the same generation doesn't make it a new local copy.
    if (info.remote || info.changeCount === this.awayRemoteChangeCount ||
        info.changeCount === this.watchedRemoteChangeCount) {
      this.awayRemoteChangeCount = info.changeCount;
      return { remote: true };
    }
    if (this.remote && !Number.isInteger(this.watchedChangeCount)) return;
    const text = await this._readText();
    if (!await sample.confirm(valid)) return this._refused(info.changeCount) ? { refused: true, changeCount: info.changeCount } : undefined;
    if (this._refused(info.changeCount)) return { refused: true, changeCount: info.changeCount };
    return { text, concealed: sample.concealed !== false, changeCount: info.changeCount };
  }

  // While not sending, only explicit local metadata makes a comparison safe (#364).
  async _mayBeRemote() {
    if (!this.helper?.running) return true;
    const info = await this.helper.request('clipboardInfo').catch(() => null);
    return info?.remote !== false;
  }

  // item: the text, or a picture (shared/clipimage.js).
  _remember(dir, item, from, at = Date.now(), to) {
    // What went out last is no longer on the other side once something came in, and the other way
    // round: copying it again must send it again (#223).
    if (dir === 'in') this.lastSync.sent = null; else this.lastSync.received = null;
    if (typeof item === 'string') {
      item = { text: item, size: Buffer.byteLength(item, 'utf8') };
    }
    // Pause Recent, Move to the top, pinned items: mac/clipboard-history.js
    this.history = rememberHistory(this.history, this.cfg.historySize, { dir, at, ...item, from: from || '', ...(Array.isArray(to) && to.length ? { to } : {}) }, this.cfg);
    trimPictures(this.history);
  }

  // Name of the device where an item started: the mesh entry, else the sender's own name.
  _nameOf(origin, on, from) {
    const o = this.mesh.get(origin);
    if (o && o.name) return o.name;
    if (typeof on === 'string' && on) return on.slice(0, 100);
    const f = this.mesh.get(from);
    return (f && f.name) || from;
  }

  _name(id) {
    const e = this.mesh.get(id);
    return (e && e.name) || String(id).slice(0, 8);
  }

  async _onClip(m, from, source, ws) {
    const c = this.cfg;
    if (!c.enabled || !this._takes(from) || !m || !m.text || !P.clipAllowed(m.text)) return;
    // The phone bridge can report our last send back while a newer local copy is being read. Its
    // clips carry no origin; a mesh device's copy of the same text is a copy, and goes on.
    if (m.o === undefined && m.text === this.lastSync.sent && (this.readsInFlight || this.pending)) return;
    const session = this.session(from);
    const active = outboundOf(session);
    if (!active) return;
    const socket = ws ?? active; // local phone-bridge injection has no arrival socket
    const connection = () => session.link?.ws === socket ? session.link : session.ctx;
    const owner = source ?? connection();
    const live = () => !!owner && this.session(from) === session && outboundOf(session) === active &&
      connection() === owner && ingressOf(session, socket) === socket;
    if (!live()) return;
    const r = this.pool.receive(from, m);
    if (!r.fresh) return;
    const origin = r.msg.o;
    const allowed = () => this._takes(from) && (!origin || origin === from || this._takes(origin));
    if (!allowed()) return;
    // An older copy than the newest this device knows (its own last copy counts): not applied. The pool
    // relayed it anyway, so each device decides for itself.
    const name = this._nameOf(origin, m.on, from);
    if (!this.latest.accept(r.msg, 'text')) return void console.log(`[clip] text from ${name} (${m.text.length} characters, by ${this._name(from)}) is older than the newest copy here: not applied`);
    const sequence = ++this.receiveSequence;
    const pending = this.pendingReceive = { allowed };
    const valid = () => sequence === this.receiveSequence && this.pendingReceive === pending && allowed() && live();
    const text = m.text;
    ++this.receiving;
    try {
      const mayBeRemote = this._anySend() ? this.remote : await this._mayBeRemote();
      if (!valid()) return;
      const write = mayBeRemote || (await this._readText()) !== text;
      if (!valid()) return;
      this.images.text(); // a picture still on its way either way is out of date
      if (write && !await this._writeText(text, valid)) return;
      const stillAdmitted = valid();
      // A newer clip may have been applied while this one was written.
      if (sequence < this.lastAppliedText) return;
      this.lastAppliedText = sequence;
      ++this.readSequence;
      this.lastSync.received = text;
      this.seen = text; // so instant mode doesn't publish it back
      if (!stillAdmitted) return;
      console.log(`[clip] text from ${name} (${text.length} characters, by ${this._name(from)}): on the clipboard`);
      this._remember('in', text, name);
      this._changed();
    } finally {
      if (this.pendingReceive === pending) this.pendingReceive = null;
      this._endReceive();
    }
  }

  _endReceive() {
    if (--this.receiving || !this.pending) return;
    const why = this.pending;
    this.pending = null;
    if (why === 'instant' && this.cfg.mode !== 'instant') return;
    this.sendIfChanged(why).catch((e) => console.error('[clip] clipboard not sent:', e.message));
  }

  // Send this Mac's clipboard text to the pool if allowed and changed since it was last sent or
  // received. An answer to clip.request is the same thing: a copy, published to every device that
  // accepts it (the requester included).
  async sendIfChanged(why) {
    const c = this.cfg;
    if (!this._anySend()) return;
    if (!this.peerAccepts) return this._skip("A connected device doesn’t accept this Mac’s clipboard");
    if (why === 'instant' && this.remote) return; // Universal Clipboard: see ../clipboard.js (#211)
    // While a clip is being put on the clipboard nothing is read: the call runs again after it.
    const defer = () => {
      if (!this.receiving) return false;
      if (why !== 'instant' || !this.pending) this.pending = why;
      return true;
    };
    if (defer()) return;
    const sequence = ++this.readSequence;
    const valid = () => sequence === this.readSequence && this._anySend() && !defer(); // each pair's own Send, not the selected device's
    ++this.readsInFlight;
    try {
      return await this._readAndSend(why, valid);
    } finally {
      --this.readsInFlight;
    }
  }

  // The read itself, counted by sendIfChanged while it runs.
  async _readAndSend(why, valid) {
    const c = this.cfg;
    const read = await readSample(this, why, valid, {
      picture: true,
      maxTextBytes: Math.min(P.CLIP_MAX_BYTES, Math.floor(c.maxKB * 1024)),
      refused: (changeCount) => this._refused(changeCount),
    });
    if (!read || !valid()) return;
    if (read.timedOut) return this._skip('the copy from another Apple device took too long to read');
    const { sample, item } = read;
    const { info, sameItem } = sample;
    if (this._refused(info.changeCount)) return; // the skip list may have been saved during the read
    if (!sameItem() || (c.skipConcealed && typeof sample.concealed !== 'boolean')) return;
    let text = item ? String(item.text || '') : await this._readText();
    if (!valid()) return;
    if (!item && !await sample.confirm(valid)) return;
    if (this._refused(info.changeCount)) return;
    // Electron's clipboard read has plain text and PNG pictures. A copy that is only rich text,
    // TIFF or HEIC looks empty there: the helper reads those forms (clipped the same way).
    let formats = null;
    if (!text && !item) {
      formats = await readFormats(this, info, valid, {
        picture: this.images.canSend, maxTextBytes: Math.min(P.CLIP_MAX_BYTES, Math.floor(c.maxKB * 1024)),
      });
      if (!valid() || !sameItem() || this._refused(info.changeCount)) return;
      if (formats?.text) text = String(formats.text);
    }
    if (item?.textBytes > 0) {
      if (this.cfg.skipConcealed && sample.concealed === true) return this._skip('skipped a password (concealed item)');
      return this._skip(`skipped ${Math.round(item.textBytes / 1024)} KB (over ${c.maxKB} KB)`);
    }
    if (!text) {
      const guards = { sameItem, changeCount: info.changeCount,
        validateRead: () => sample.confirm(valid), validateStart: async () => await sample.confirmStart() && !this.receiving,
        validateSend: sample.confirm, concealment: () => sample.concealed };
      if (!item) {
        if (formats?.png) return this._picture(guards, Buffer.from(formats.png, 'base64'));
        if (formats?.pictureTooLarge && this.images.canSend) return this._skip(this.cfg.skipConcealed && sample.concealed === true
          ? 'skipped a picture marked private' : `skipped a picture over ${P.CLIP_IMAGE_MAX_BYTES / 1048576} MB`);
        return this._picture(guards);
      }
      if (item.png) return this._picture(guards, Buffer.from(item.png, 'base64'));
      if (item.pictureTooLarge && this.images.canSend) return this._skip(this.cfg.skipConcealed && sample.concealed === true
        ? 'skipped a picture marked private' : `skipped a picture over ${P.CLIP_IMAGE_MAX_BYTES / 1048576} MB`);
      return;
    }
    const otp = require('../../shared/otp.js');
    if (otp.isQuiet(text)) return; // a code copied by itself (Notifications): kept here only
    otp.noteClipboardText(text);
    if (text === this.lastSync.sent || text === this.lastSync.received) return;
    if (this.cfg.skipConcealed && sample.concealed !== false) {
      if (sample.concealed !== true) return;
      this.lastSync.sent = text; // don't retry this item
      return this._skip('skipped a password (concealed item)');
    }
    if (!valid()) return;
    if (this._refused(info.changeCount)) return;
    const size = Buffer.byteLength(text, 'utf8');
    if (size > c.maxKB * 1024 || !P.clipAllowed(text)) {
      this.lastSync.sent = text;
      return this._skip(`skipped ${Math.round(size / 1024)} KB (over ${c.maxKB} KB)`);
    }
    this.images.text();
    const stamp = this.latest.copied('text'); // when the copy happened; the pool adds where (o)
    const { sent } = this.pool.publish({ t: P.T.CLIP, text, ts: stamp.ts });
    console.log(`[clip] text copied here (${text.length} characters, ${why}): ${sent.length ? 'to ' + sent.map((id) => this._name(id)).join(', ') : 'nobody took it'}`);
    if (!sent.length) return;
    this.lastSync.sent = text;
    this._remember('out', text, undefined, undefined, [...new Set(sent.map((id) => this._name(id)))]);
    this.lastSkip = '';
    this._changed();
  }

  // No text on the clipboard: its picture, if any, to the devices that take pictures.
  // Nobody takes it: offerClipboard() logs why it stays here.
  async _picture(guards, png) {
    const r = await this.images.offerClipboard(false, png, guards);
    if (!guards.sameItem()) return;
    if (r === 'sent') {
      this.lastSkip = '';
      this._changed();
    } else if (r) {
      this._skip(r);
    }
  }

  // Ask the selected device for its text (it answers only if it changed).
  request() {
    const id = this.bus.selectedId();
    if (id) this.bus.send(id, { t: P.T.CLIP_REQUEST });
  }

  _watchedApps() {
    const c = this.cfg;
    return !!(c && Array.isArray(c.skipApps) && c.skipApps.length);
  }

  // No send or Recent row while the skip list is on and this item has no front app, or its
  // front app is on the list. An empty list keeps the old behavior for unattributed copies.
  _refused(changeCount) {
    if (!this._watchedApps()) return false;
    if (!Number.isInteger(changeCount) || changeCount !== this.frontChangeCount || !this.frontApp) return true;
    return isSkippedApp(this.cfg.skipApps, this.frontApp);
  }

  _skip(why) {
    if (this.lastSkip === why) return;
    this.lastSkip = why;
    console.log('[clip] not sent:', why);
    this._changed();
  }

  // Put a Recent item back on the clipboard (it then goes out by the normal rules).
  copyHistory(target) {
    const h = historyCopyItem(this.history, target);
    if (!h) return;
    if (h.image) return void this.images.copy(h, h.dir).catch((e) => console.error('[clip] picture not copied:', e.message));
    require('../../shared/otp.js').invalidateQuietCopy();
    this.clipboard.writeText(h.text);
    this.seen = h.text;
    if (h.dir === 'out') this.lastSync.sent = null;
  }

  clearHistory() {
    this.history = clearUnpinned(this.history);
    this._changed();
  }

  pinHistory(request) {
    const history = pinHistoryItem(this.history, request);
    if (history === this.history) return;
    this.history = trimHistory(history, this.cfg.historySize);
    this._changed();
  }

  // Take one Recent row out, by its local ID (the Clipboard page's table).
  removeHistory(request) {
    const history = removeHistoryItem(this.history, request);
    if (history.length === this.history.length) return;
    this.history = history;
    this._changed();
  }

  restoreHistory(merged) {
    this.history = restoreHistory(this.history, merged, this.cfg.historySize);
  }

  _changed() {
    this.emit('change');
  }

  get view() {
    return {
      peerAccepts: this.peerAccepts,
      peerImages: this.images.peerImages,
      // The connected devices that take our clipboard but not pictures (the Pictures hint names them).
      noPictures: this.bus.connectedIds().filter((id) => this._accepts(id) && !(this.images.peers.get(id) || {}).images).map((id) => this._name(id)),
      imageSupport: true,
      lastSkip: this.lastSkip,
      queued: this.away.size,
      history: this.history.map((h) => ({ ...historyItemView(h), from: h.from || '' })),
      pinLimitReached: pinLimitReached(this.history),
    };
  }
}

module.exports = { Clip, Clipboard: Clip };
