// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Clipboard sharing: directions, switch/instant mode, concealed filter, size limit, clip.policy
// both ways, and the in-memory Recent list. Text here; pictures, screenshots put on the clipboard
// among them (Clipboard › Pictures, up to 10 MB), through shared/clipimage.js.
//
// Events: 'change' — this.view changed.
'use strict';

const { clipboard } = require('electron');
const { EventEmitter } = require('events');
const P = require('../shared/protocol.js');
const { ClipImages, trimPictures } = require('../shared/clipimage.js');
const { trimHistory, rememberHistory, historyCopyItem, historyItemView, pinHistoryItem, removeHistoryItem, pinLimitReached, restoreHistory, clearUnpinned } = require('./clipboard-history.js');
const { ClipQueue } = require('../shared/clipqueue.js');
const { connectionOf } = require('../shared/asked-send.js');
const { keysLabel } = require('../shared/cursorlock.js');
const Quiet = require('../shared/quiet.js');
const { readSample, readFormats } = require('./clipboard-sample.js');
const { isSkippedApp } = require('./skip-apps.js');

// Electron 44's clipboard.readText() returns a Promise in the main process (older: a string).
const readText = async () => String((await clipboard.readText()) || '');

class Clipboard extends EventEmitter {
  constructor(server, helper, getSettings, paired = () => null) {
    super();
    this.server = server;
    this.helper = helper;
    this.getSettings = getSettings;
    this.lastSent = null;
    this.lastReceived = null;
    this.readSequence = 0;
    this.clipboardRevision = 0;
    this.readsInFlight = 0;
    this.receiveSequence = 0;
    this.lastAppliedText = 0;
    this.receiving = 0;
    this.pending = null; // a send held back during a receive: its reason and outbound owner
    this.outboundOwner = null;
    this.writeChain = Promise.resolve(); // clipboard writes, in the order they were admitted
    this.concealed = false; // last helper report for the current item
    this.remote = false; // … and whether it came from another Apple device (Universal Clipboard, #211)
    this.frontApp = ''; // the app in front when the current local copy was seen (mac/skip-apps.js)
    this.frontChangeCount = null; // … and that item's changeCount
    this.peerAccepts = true; // the PC's last clip.policy
    this.history = []; // newest first: {dir: 'out'|'in', at, text, size, to} or a picture (clipimage.js)
    this.lastSkip = '';
    this.queue = new ClipQueue();
    this.paired = paired;
    this.queueOwner = null;
    this.queueEpoch = 0;
    this.queuePasteEpoch = 0;
    const ws = () => this.server.current && this.server.current.ws;
    this.images = new ClipImages({
      cfg: () => this.cfg,
      send: (m) => this.server.sendToClient(m),
      backlog: () => (ws() ? ws().bufferedAmount : 0),
      connected: () => !!this.server.current,
      ble: () => !!(this.server.current && this.server.current.transport === 'ble'),
      peerName: () => (this.server.current && this.server.current.name) || 'the other device',
      onReceiveStart: () => {
        require('../shared/otp.js').invalidateQuietCopy();
        ++this.receiving;
        ++this.receiveSequence;
      },
      onReceiveEnd: (written) => {
        if (written) ++this.readSequence;
        this._endReceive();
      },
      remember: (dir, item, from, to) => this._remember(dir, item, undefined, to),
      popup: (kind, text, presentation) => this.emit('popup', kind, presentation || text),
      onChange: () => this.emit('change'),
      serialize: (fn) => this._write(fn),
      pasteKeys: '⌘V',
    });

    server.on('client', (ctx) => {
      this._outboundOwner();
      const pair = this.paired(ctx);
      if (pair !== this.queueOwner?.pair) this.queue.clear();
      this.queueOwner = pair ? { ctx, pair } : null;
      ++this.queueEpoch;
      this.peerAccepts = true;
      this.images.reset();
      this.sendPolicy();
      this._watch();
    });
    server.on('closed', () => {
      this._outboundOwner();
      ++this.queueEpoch;
      this.checkQueuePair();
      this.images.reset();
      this._watch();
    });
    // Resume replaces the socket (idle BLE -> a fresh Wi-Fi socket) and emits transport,
    // not client. The new socket has not said idle, so the watch goes back to 0.25 s now.
    server.on('transport', () => {
      this._outboundOwner();
      this._watch();
    });
    server.on(`t:${P.T.CLIP}`, (msg, ctx, ws) => this._onClip(msg, ctx, ws));
    server.on(`t:${P.T.CLIP_QUEUE}`, (msg, ctx, ws) => this._onQueue(msg, ctx, ws));
    server.on(`t:${P.T.CLIP_IMAGE}`, (msg, ctx, ws) => {
      if (!this._live(ctx, ws)) return;
      if (this.images.accept) this.images.header(msg);
    });
    server.on(`t:${P.T.CLIP_IMAGE_PART}`, (msg, ctx, ws) => {
      if (!this._live(ctx, ws)) return;
      if (this.images.accept) this.images.part(msg);
    });
    server.on(`t:${P.T.CLIP_POLICY}`, (msg, ctx, ws) => {
      if (!this._live(ctx, ws)) return;
      this.peerAccepts = msg.accept !== false;
      this.images.policy(msg);
      if (msg.queue === true && msg.accept !== false) this._flushQueue(ctx, ws);
      this.emit('change');
    });
    server.on(`t:${P.T.CLIP_REQUEST}`, (_msg, ctx = this.server.current, ws) => {
      if (ctx !== this.server.current || (ws && (ws.detached || !connectionOf(ctx, ws)))) return;
      this.sendIfChanged('request');
    });
    helper.on('event', (name, ev) => {
      if (name !== 'clipboard') return;
      ++this.clipboardRevision;
      this.watchedChangeCount = ev.changeCount;
      if (ev.concealed === true && Number.isInteger(ev.changeCount)) this.watchedConcealedChangeCount = ev.changeCount;
      ++this.queueEpoch;
      ++this.queuePasteEpoch;
      this.concealed = !!ev.concealed;
      this.remote = !!ev.remote;
      // The app in front when the copy was seen: the first observation of a change count wins,
      // and an excluded (or unattributed) one is neither sent nor queued. An initial event (the
      // item already there when watching started) and an empty id never attribute a copy. A
      // different app on the previous tick means a switch between ticks, so which app made the
      // copy is unknown: it stays unattributed (an older helper sends no frontBefore).
      const front = typeof ev.front === 'string' ? ev.front : '';
      const frontBefore = typeof ev.frontBefore === 'string' ? ev.frontBefore : front;
      if (Number.isInteger(ev.changeCount) && !ev.initial && front && ev.changeCount !== this.frontChangeCount) {
        this.frontApp = frontBefore === front ? front : '';
        this.frontChangeCount = ev.changeCount;
      }
      if (!ev.initial && this._refused(ev.changeCount)) return;
      if (!this.server.current && !ev.initial && !ev.remote) return this._queueNow(ev.changeCount); // nobody to send it to: queued
      // Instant mode sends new copies only, not what was already on the clipboard when it began.
      if (this.cfg.mode === 'instant' && !ev.initial) this.sendIfChanged('instant');
    });
    helper.on('ready', () => setTimeout(() => this.applySettings(), 100));
    watchPeerIdle(this); // idle {on} is consumed before this hears messages (quiet.js)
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
      require('../shared/otp.js').invalidateQuietCopy();
      await clipboard.writeText(text);
      return true;
    });
  }

  // Call after settings.clipboard changed (and once at start).
  applySettings() {
    const c = this.cfg;
    if (!c.enabled || !c.send) {
      ++this.readSequence;
      this.images.cancelOutgoing();
    }
    if (!c.enabled || !c.receive) ++this.receiveSequence;
    if (!this.images.accept) this.images.in.drop();
    if (!c.queueLatest) ++this.queuePasteEpoch;
    ++this.queueEpoch;
    if (!this._queueEnabled()) this.queue.clear();
    this._watch(true);
    this.history = trimHistory(this.history, c.historySize);
    this.sendPolicy();
    this.emit('change');
  }

  // The phone said idle. No socket, or an older phone that never says it, stays at 0.25 s.
  _peerIdle() {
    const ws = this.server.current && this.server.current.ws;
    return !!(ws && ws.quietPeer === true);
  }

  // The helper watches the clipboard only while a session could take a copy:
  // with nobody connected nothing would be sent (sendIfChanged), so nothing wakes the Mac for it.
  // 0.25 s while that session is in use (a copy still lands as fast as before). 1 s while the
  // phone is idle. The queue, with no socket to be idle on, stays at 0.25 s.
  // A skip list keeps it on even with nobody connected and the queue off: each copy's front app
  // is learned from the watcher event, and a copy from an allowed app must be attributed so a
  // later request can send it (mac/mesh/clipboard.js does the same for the away poll).
  _watch(force = false) {
    const c = this.cfg;
    const on = !!(c.enabled && c.send && (this.server.current || (c.queue !== false && this.queueOwner) || this._watchedApps()));
    const every = on && this._peerIdle() ? 1 : 0.25;
    if (!force && on === this.watching && every === this.watchEvery) return;
    this.watching = on;
    this.watchEvery = every;
    this.helper.send('clipboardWatch', { on, every });
  }

  sendPolicy() {
    const c = this.cfg;
    this.server.sendToClient({ t: P.T.CLIP_POLICY, accept: !!(c.enabled && c.receive), images: this.images.accept, queue: true }); // queue: clip.queue understood here
  }

  _remember(dir, item, at = Date.now(), to) {
    // What went out last is no longer on the other side once something came in, and the other way
    // round: copying it again must send it again (#223).
    if (dir === 'in') this.lastSent = null; else this.lastReceived = null;
    if (typeof item === 'string') {
      item = { text: item, size: Buffer.byteLength(item, 'utf8') };
    }
    // Pause Recent, Move to the top, pinned items: mac/clipboard-history.js
    this.history = rememberHistory(this.history, this.cfg.historySize, { dir, at, ...item, ...(Array.isArray(to) && to.length ? { to } : {}) }, this.cfg);
    trimPictures(this.history);
  }

  async _onClip(msg, ctx = this.server.current, ws) {
    // The phone bridge can report our last send back while a newer local copy is being read.
    if (msg.text === this.lastSent && (this.readsInFlight || this.pending)) return;
    const c = this.cfg;
    if (!c.enabled || !c.receive || !msg.text || !P.clipAllowed(msg.text) || !ctx) return;
    const owner = this._outboundOwner();
    if (owner?.ctx !== ctx) return;
    const source = ws ?? owner.ws; // the phone bridge injects locally on the active session
    const allowed = () => this.cfg.enabled && this.cfg.receive &&
      this._outboundOwner() === owner && !source.detached && !!connectionOf(ctx, source);
    if (!allowed()) return;
    ++this.queueEpoch;

    const sequence = ++this.receiveSequence;
    const valid = () => sequence === this.receiveSequence && allowed();
    const text = msg.text;
    ++this.receiving;
    try {
      // A Universal Clipboard item isn't read to compare: reading it fetches it from the other device.
      // The watcher's flag is only kept while this Mac sends (_watch); otherwise ask the helper (#364).
      const mayBeRemote = c.send ? this.remote : await this._mayBeRemote();
      if (!valid()) return;
      const write = mayBeRemote || (await readText()) !== text;
      if (!valid()) return;
      if (write && !await this._writeText(text, valid)) return;
      const stillAdmitted = valid();
      // A newer clip may have been applied while this one was written.
      if (sequence < this.lastAppliedText) return;
      this.lastAppliedText = sequence;
      ++this.readSequence;
      // A completed write still needs echo suppression if its source left while it was in progress.
      this.lastReceived = text;
      if (!stillAdmitted) return;
      this.images.text();
      this._remember('in', text);
      this.emit('change');
    } finally {
      this._endReceive();
    }
  }

  async _mayBeRemote() {
    const info = await this.helper.request('clipboardInfo').catch(() => null);
    return info?.remote !== false;
  }

  _endReceive() {
    if (--this.receiving || !this.pending) return;
    const { why, owner } = this.pending;
    this.pending = null;
    if (why === 'instant' && this.cfg.mode !== 'instant') return;
    this.sendIfChanged(why, owner).catch((e) => console.error('[clip] clipboard not sent:', e.message));
  }

  // Send our clipboard if allowed and changed since it was last sent or received: its text, else
  // its picture (Clipboard › Pictures).
  async sendIfChanged(why, owner = this._outboundOwner()) {
    const c = this.cfg;
    const ownsSocket = () => !!owner && this._outboundOwner() === owner;
    if (!c.enabled || !c.send || !ownsSocket()) return;
    const { ctx } = owner;
    if (!this.peerAccepts) return this._skip(`${ctx.name} doesn’t take the clipboard`);
    // A Universal Clipboard copy from another Apple device: not read the moment it lands (that
    // fetches it from there, with macOS's "Pasting from …" dialog, #211); it goes on the switch.
    if (why === 'instant' && this.remote) return;
    // While a clip is being put on the clipboard nothing is read: the call runs again after it.
    const defer = () => {
      if (!this.receiving) return false;
      if (why !== 'instant' || !this.pending) this.pending = { why, owner };
      return true;
    };
    if (defer()) return;
    const sequence = ++this.readSequence;
    const valid = () => sequence === this.readSequence && ownsSocket() &&
      this.cfg.enabled && this.cfg.send && this.peerAccepts && !defer();
    ++this.readsInFlight;
    try {
      return await this._readAndSend(why, ctx, valid, ownsSocket);
    } finally {
      --this.readsInFlight;
    }
  }

  // The read itself, counted by sendIfChanged while it runs.
  async _readAndSend(why, ctx, valid, ownsSocket) {
    const c = this.cfg;
    const read = await readSample(this, why, valid, {
      picture: this.images.canSend, checkFiles: true,
      maxTextBytes: Math.min(P.CLIP_MAX_BYTES, Math.floor(c.maxKB * 1024)),
      refused: (changeCount) => this._refused(changeCount),
    });
    if (!read || !valid()) return;
    if (read.timedOut) return this._skip('the copy from another Apple device took too long to read');
    const { sample, item } = read;
    const { info, sameItem } = sample;
    if (this._refused(info.changeCount)) return; // the skip list may have been saved during the read
    if (!sameItem() || (c.skipConcealed && typeof sample.concealed !== 'boolean')) return;
    let text = item ? String(item.text || '') : await readText();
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
    const otp = require('../shared/otp.js');
    if (otp.isQuiet(text)) return; // a code copied by itself (Notifications): kept here only
    if (text) otp.noteClipboardText(text);
    // Files copied in Finder: the clipboard also holds their names and icon, which aren't the copy.
    // Files go with the Files tab's shortcuts (fclip.js).
    const src = item || await this.helper.request('fileSource', { changeCount: info.changeCount }).catch(() => null);
    if (!src || src.changed || !valid()) return;
    if (!item && !await sample.confirm(valid)) return;
    if (this._refused(info.changeCount)) return;
    if (src.hasFiles || src.files?.length) {
      this.lastSent = text;
      const f = this.getSettings().files;
      return this._skip(f.shortcuts ? `files aren’t sent by ⌘C: copy them with ${keysLabel(f.copyKeys, 'mac')}, paste with ${keysLabel(f.pasteKeys, 'mac')}`
        : 'files aren’t sent by ⌘C: turn on the shortcuts in Files');
    }
    if (item?.textBytes > 0) {
      if (this.cfg.skipConcealed && sample.concealed === true) return this._skip('skipped a password (concealed item)');
      return this._skip(`skipped ${Math.round(item.textBytes / 1024)} KB (over ${c.maxKB} KB)`);
    }
    if (!text) {
      const guards = { ownsSocket: () => ownsSocket() && this.peerAccepts, sameItem,
        changeCount: info.changeCount, validateRead: () => sample.confirm(valid),
        validateStart: async () => await sample.confirmStart() && !this.receiving,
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
    if (text === this.lastSent || text === this.lastReceived) return;
    if (this.cfg.skipConcealed && sample.concealed !== false) {
      if (sample.concealed !== true) return;
      this.lastSent = text; // don't retry this item
      return this._skip('skipped a password (concealed item)');
    }
    // All three reads above yield strings. Count once for both limits and Recent.
    const size = Buffer.byteLength(text, 'utf8');
    if (size > c.maxKB * 1024 || size > P.CLIP_MAX_BYTES) {
      this.lastSent = text;
      return this._skip(`skipped ${Math.round(size / 1024)} KB (over ${c.maxKB} KB)`);
    }
    if (this._refused(info.changeCount)) return;
    this.images.text();
    return this._keepSentText(ctx, text, size);
  }

  // A text copy that reached the other device is named in Recent. One that did not is not a row.
  _keepSentText(ctx, text, size = Buffer.byteLength(text, 'utf8')) {
    if (!this.server.send(ctx, { t: P.T.CLIP, text })) return this._skip('the copy didn’t reach the device');
    this.lastSent = text;
    this.lastReceived = null;
    this._remember('out', { text, size }, undefined, [ctx.name]);
    this.lastSkip = '';
    this.emit('change');
  }

  // No text on the clipboard: its picture, if any.
  async _picture(guards, png) {
    if (!this.images.canSend) return;
    const r = await this.images.offerClipboard(false, png, guards);
    if (!guards.sameItem() || !guards.ownsSocket()) return;
    if (r === 'sent') {
      this.lastSkip = '';
      this.emit('change');
    } else if (r) {
      this._skip(r);
    }
  }

  _skip(why) {
    if (this.lastSkip !== why) {
      this.lastSkip = why;
      this.emit('change');
    }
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

  // Put a Recent item back on the clipboard (it then goes out by the normal rules).
  copyHistory(target) {
    const h = historyCopyItem(this.history, target);
    if (!h) return;
    if (h.image) return this.images.copy(h, h.dir).catch((e) => console.error('[clip] picture not copied:', e.message));
    require('../shared/otp.js').invalidateQuietCopy();
    clipboard.writeText(h.text);
    this.lastSent = h.dir === 'out' ? null : this.lastSent;
  }

  clearHistory() {
    this.history = clearUnpinned(this.history);
    this.emit('change');
  }

  pinHistory(request) {
    const history = pinHistoryItem(this.history, request);
    if (history === this.history) return;
    this.history = trimHistory(history, this.cfg.historySize);
    this.emit('change');
  }

  // Take one Recent row out, by its local ID (the Clipboard page's table).
  removeHistory(request) {
    const history = removeHistoryItem(this.history, request);
    if (history.length === this.history.length) return;
    this.history = history;
    this.emit('change');
  }

  restoreHistory(merged) {
    this.history = restoreHistory(this.history, merged, this.cfg.historySize);
  }

  // ---- Clipboard › Queue copies while away (shared/clipqueue.js) ----

  _queueEnabled() {
    const c = this.cfg;
    return c.enabled && c.send && c.queue !== false;
  }

  // Pair entries stay the same across reconnects and are replaced on re-pair.
  checkQueuePair() {
    const owner = this.queueOwner;
    if (!owner || (!owner.ctx.released && this.paired(owner.ctx) === owner.pair)) return;
    this.queueOwner = null;
    ++this.queueEpoch;
    this.queue.clear();
    this._watch();
    this.emit('change');
  }

  // A message is the live session's only on the current context and a socket that has not been
  // replaced. An injected message has no socket and belongs to the live session. A replaced
  // socket must not start a picture, add a piece, or change what the peer accepts.
  _live(ctx, ws) {
    const current = this.server.current;
    if (ctx !== current) return false;
    return !ws || (ws === current.ws && !ws.detached);
  }

  _outboundIs(ctx, ws) {
    return !!(ctx && ctx === this.server.current && ws && ws.readyState === 1 &&
      !ws.detached && this.server.outbound(ctx) === ws);
  }

  // Even a return to the same socket starts a new tenure after a transport change.
  _outboundOwner() {
    const ctx = this.server.current;
    const candidate = ctx && this.server.outbound?.(ctx);
    const ws = candidate?.readyState === 1 && !candidate.detached ? candidate : null;
    if ((this.outboundOwner?.ws ?? null) !== ws || (ws && this.outboundOwner?.ctx !== ctx)) {
      this.outboundOwner = ws ? { ctx, ws } : null;
      this.pending = null;
      this.images.cancelOutgoing();
      this.images.in.drop();
    }
    return this.outboundOwner;
  }

  async _queueNow(changeCount) {
    const epoch = this.queueEpoch;
    const skipConcealed = !!this.cfg.skipConcealed;
    const valid = () => {
      this.checkQueuePair();
      return epoch === this.queueEpoch && this.queueOwner && this._queueEnabled() && !this.server.current &&
        !this.remote && !!this.cfg.skipConcealed === skipConcealed && (!skipConcealed || !this.concealed);
    };
    if (!Number.isSafeInteger(changeCount) || !valid() || this._refused(changeCount)) return;
    const allowedItem = (info) => info?.changeCount === changeCount && info.remote === false &&
      (!skipConcealed || info.concealed === false);
    // The watcher can lag a replacement. Check the actual item before asking Electron for text
    // (which can fetch Universal Clipboard data), then check it again before keeping the copy.
    const before = await this.helper.request('clipboardInfo').catch(() => null);
    if (!valid() || !allowedItem(before) || this._refused(changeCount)) return;
    const text = await readText().catch(() => '');
    if (!valid() || !text || this._refused(changeCount)) return;
    const after = await this.helper.request('clipboardInfo').catch(() => null);
    if (!valid() || !allowedItem(after) || this._refused(changeCount)) return;
    const otp = require('../shared/otp.js');
    if (otp.isQuiet(text)) return;
    otp.noteClipboardText(text);
    if (this.queue.add(text, this.cfg.maxKB)) this.emit('change');
  }

  _flushQueue(ctx, ws) {
    this.checkQueuePair();
    if (!this._queueEnabled() || !this._outboundIs(ctx, ws) || this.queueOwner?.ctx !== ctx) return;
    const m = this.queue.take();
    if (!m) return;
    if (!this.server.send(ctx, m)) {
      // Same as Windows and Linux: a failed flush puts the copies back. They were already off the queue.
      for (const x of m.items) this.queue.add(x.text, this.cfg.maxKB);
      return;
    }
    for (const x of m.items) this._remember('out', x.text, x.at, [ctx.name]);
    this.emit('change');
  }

  // The optional paste belongs to the pair and socket that delivered it.
  async _onQueue(msg, ctx, ws) {
    const owner = this._outboundOwner();
    if (!owner || owner.ctx !== ctx || owner.ws !== ws) return;
    const pair = this.paired(ctx);
    const allowed = () => this.cfg.enabled && this.cfg.receive &&
      this._outboundOwner() === owner && !!pair && this.paired(ctx) === pair;
    if (!allowed()) return;
    const items = require('../shared/clipqueue.js').itemsOf(msg);
    if (!items.length) return;
    ++this.queueEpoch;
    const epoch = ++this.queuePasteEpoch;
    const sequence = this.cfg.queueLatest ? ++this.receiveSequence : null;
    for (const x of items) this._remember('in', x.text, x.at);
    this.emit('change');
    if (sequence !== null) {
      const valid = () => sequence === this.receiveSequence && epoch === this.queuePasteEpoch && allowed() && this.cfg.queueLatest;
      if (!valid()) return;
      const last = items[items.length - 1].text;
      ++this.receiving;
      try {
        const mayBeRemote = this.cfg.send ? this.remote : await this._mayBeRemote();
        if (!valid()) return;
        const same = !mayBeRemote && (await readText().catch(() => '')) === last;
        if (!valid()) return;
        if (!same && !await this._writeText(last, valid)) return;
        if (sequence < this.lastAppliedText) return;
        this.lastAppliedText = sequence;
        ++this.readSequence;
        this.lastReceived = last;
      } finally {
        this._endReceive();
      }
    }
  }

  // Recent edits replace the list. Drop its previews immediately on replacement,
  // even if the control window is closed and won't request another snapshot.
  set history(items) {
    this._history = items;
    this.historyView = null;
  }

  get history() { return this._history; }

  get view() {
    if (!this.historyView) {
      this.historyView = this.history.map(historyItemView);
      this.atPinLimit = pinLimitReached(this.history);
    }
    return {
      peerAccepts: this.peerAccepts,
      peerImages: this.images.peerImages,
      imageSupport: true, // the one-to-one clipboard (Multi-device's has no pictures yet)
      lastSkip: this.lastSkip,
      queued: this.queue.size,
      history: this.historyView,
      pinLimitReached: this.atPinLimit,
    };
  }
}

// quiet.js consumes idle before the server emits it. One wrap for the process; each
// clipboard adds a weak ref. A true return is an idle edge on that socket, so only the
// clipboard whose current socket it is re-paces. A collected clipboard is dropped.
function watchPeerIdle(clip) {
  if (!Quiet.seen._paceClips) {
    const orig = Quiet.seen;
    const clips = [];
    function seen(ws, msg) {
      const idle = orig(ws, msg);
      if (idle) {
        let i = 0;
        while (i < clips.length) {
          const c = clips[i].deref();
          if (!c) { clips.splice(i, 1); continue; }
          if (c.server.current && c.server.current.ws === ws) c._watch();
          i++;
        }
      }
      return idle;
    }
    seen._paceClips = clips;
    Quiet.seen = seen;
  }
  Quiet.seen._paceClips.push(new WeakRef(clip));
}

module.exports = { Clipboard };
