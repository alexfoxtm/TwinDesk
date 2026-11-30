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
const { ClipImages, trimPictures, itemView } = require('../shared/clipimage.js');
const { ClipQueue } = require('../shared/clipqueue.js');
const { connectionOf } = require('../shared/asked-send.js');
const { keysLabel } = require('../shared/cursorlock.js');
const Quiet = require('../shared/quiet.js');

// Electron 44's clipboard.readText() returns a Promise in the main process (older: a string).
const readText = async () => String((await clipboard.readText()) || '');
const PREVIEW = 300; // characters kept per history item for the UI
// A Universal Clipboard item read through the helper (#364): how long a switch waits for it.
const REMOTE_READ_TIMEOUT_MS = 3000;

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
    this.concealed = false; // last helper report for the current item
    this.remote = false; // … and whether it came from another Apple device (Universal Clipboard, #211)
    this.peerAccepts = true; // the PC's last clip.policy
    this.history = []; // newest first: {dir: 'out'|'in', at, text, size} or a picture (clipimage.js)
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
      remember: (dir, item) => this._remember(dir, item),
      popup: (kind, text, presentation) => this.emit('popup', kind, presentation || text),
      onChange: () => this.emit('change'),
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
    server.on(`t:${P.T.CLIP_IMAGE}`, (msg) => {
      if (this.images.accept) this.images.header(msg);
    });
    server.on(`t:${P.T.CLIP_IMAGE_PART}`, (msg) => {
      if (this.images.accept) this.images.part(msg);
    });
    server.on(`t:${P.T.CLIP_POLICY}`, (msg, ctx, ws) => {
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
      ++this.queueEpoch;
      ++this.queuePasteEpoch;
      this.concealed = !!ev.concealed;
      this.remote = !!ev.remote;
      if (!this.server.current && !ev.initial && !ev.remote) return this._queueNow(); // nobody to send it to: queued
      // Instant mode sends new copies only, not what was already on the clipboard when it began.
      if (this.cfg.mode === 'instant' && !ev.initial) this.sendIfChanged('instant');
    });
    helper.on('ready', () => setTimeout(() => this.applySettings(), 100));
    watchPeerIdle(this); // idle {on} is consumed before this hears messages (quiet.js)
  }

  get cfg() {
    return this.getSettings().clipboard;
  }

  // Call after settings.clipboard changed (and once at start).
  applySettings() {
    const c = this.cfg;
    if (!c.enabled || !c.receive) ++this.receiveSequence;
    if (!this.images.accept) this.images.in.drop();
    if (!c.queueLatest) ++this.queuePasteEpoch;
    ++this.queueEpoch;
    if (!this._queueEnabled()) this.queue.clear();
    this._watch(true);
    if (c.historySize < this.history.length) this.history.length = c.historySize;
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
  _watch(force = false) {
    const c = this.cfg;
    const on = !!(c.enabled && c.send && (this.server.current || (c.queue !== false && this.queueOwner))); // away: for the queue (shared/clipqueue.js)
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

  _remember(dir, item, at = Date.now()) {
    // What went out last is no longer on the other side once something came in, and the other way
    // round: copying it again must send it again (#223).
    if (dir === 'in') this.lastSent = null; else this.lastReceived = null;
    const n = this.cfg.historySize;
    if (!n) return;
    if (typeof item === 'string') {
      this.history = this.history.filter((h) => h.text !== item || h.dir !== dir);
      item = { text: item, size: Buffer.byteLength(item, 'utf8') };
    }
    this.history.unshift({ dir, at, ...item });
    if (this.history.length > n) this.history.length = n;
    trimPictures(this.history);
  }

  async _onClip(msg, ctx = this.server.current, ws) {
    // The phone bridge can report our last send back while a newer local copy is being read.
    if (msg.text === this.lastSent && (this.readsInFlight || this.pending)) return;
    const c = this.cfg;
    if (!c.enabled || !c.receive || !P.clipAllowed(msg.text) || !ctx) return;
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
      if (write) {
        require('../shared/otp.js').invalidateQuietCopy();
        await clipboard.writeText(text);
      }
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
    const localRevision = this.remote ? null : this.clipboardRevision;
    const sameItem = () => localRevision === null || localRevision === this.clipboardRevision;
    const valid = () => sequence === this.readSequence && sameItem() && ownsSocket() &&
      this.cfg.enabled && this.cfg.send && this.peerAccepts && !defer();
    ++this.readsInFlight;
    try {
      return await this._readAndSend(why, ctx, valid, { ownsSocket, sameItem });
    } finally {
      --this.readsInFlight;
    }
  }

  // The read itself, counted by sendIfChanged while it runs.
  async _readAndSend(why, ctx, valid, pictureGuards) {
    const c = this.cfg;
    // A Universal Clipboard item is fetched from the other device when it is read, which can take
    // seconds. The helper reads it off its main thread, so this process keeps answering the other
    // computer (a switch waits for kvm.accept) while it does (#364).
    let remoteItem;
    let remoteInfo;
    if (this.remote) {
      // libuv's Darwin hrtime and the helper's CLOCK_MONOTONIC_RAW share a clock.
      const deadline = process.hrtime.bigint() + BigInt(REMOTE_READ_TIMEOUT_MS) * 1000000n;
      remoteItem = await this.helper.request('clipboardText', {
        picture: this.images.canSend, checkFiles: true, deadlineNs: String(deadline),
        maxTextBytes: Math.min(P.CLIP_MAX_BYTES, Math.floor(c.maxKB * 1024)),
      }, REMOTE_READ_TIMEOUT_MS).catch(() => null);
      if (!valid()) return;
      const remaining = Number(deadline - process.hrtime.bigint()) / 1e6;
      if (!remoteItem || remaining <= 0) return this._skip('the copy from another Apple device took too long to read');
      if (remoteItem.changed) return;
      remoteInfo = await this.helper.request('clipboardInfo', {}, remaining).catch(() => null);
      if (!valid()) return;
      if (process.hrtime.bigint() >= deadline) return this._skip('the copy from another Apple device took too long to read');
      if (!remoteInfo || !Number.isInteger(remoteItem.changeCount) || remoteItem.changeCount !== remoteInfo.changeCount) return;
      if (c.skipConcealed && typeof remoteInfo.concealed !== 'boolean') return;
    }
    const text = remoteItem ? String(remoteItem.text || '') : await readText();
    if (!valid()) return;
    const otp = require('../shared/otp.js');
    if (otp.isQuiet(text)) return; // a code copied by itself (Notifications): kept here only
    if (text) otp.noteClipboardText(text);
    // Files copied in Finder: the clipboard also holds their names and icon, which aren't the copy.
    // Files go with the Files tab's shortcuts (fclip.js).
    const src = remoteItem || await this.helper.request('fileSource').catch(() => ({}));
    if (!valid()) return;
    if (src.hasFiles || src.files?.length) {
      this.lastSent = text;
      const f = this.getSettings().files;
      return this._skip(f.shortcuts ? `files aren’t sent by ⌘C: copy them with ${keysLabel(f.copyKeys, 'mac')}, paste with ${keysLabel(f.pasteKeys, 'mac')}`
        : 'files aren’t sent by ⌘C: turn on the shortcuts in Files');
    }
    if (remoteItem?.textBytes > 0) {
      if (c.skipConcealed && remoteInfo.concealed) return this._skip('skipped a password (concealed item)');
      return this._skip(`skipped ${Math.round(remoteItem.textBytes / 1024)} KB (over ${c.maxKB} KB)`);
    }
    if (!text) {
      if (!remoteItem) return this._picture(why, valid, pictureGuards);
      if (remoteItem.png) return this._picture(why, valid, pictureGuards, remoteInfo, Buffer.from(remoteItem.png, 'base64'));
      if (remoteItem.pictureTooLarge && this.images.canSend) return this._skip(c.skipConcealed && remoteInfo.concealed
        ? 'skipped a picture marked private' : `skipped a picture over ${P.CLIP_IMAGE_MAX_BYTES / 1048576} MB`);
      return;
    }
    if (text === this.lastSent || text === this.lastReceived) return;
    if (c.skipConcealed) {
      // The watcher's flag may be stale for a request; ask the helper about the current item.
      const info = remoteInfo || (why === 'instant' ? { concealed: this.concealed } : await this.helper.request('clipboardInfo').catch(() => ({})));
      if (!valid() || typeof info?.concealed !== 'boolean') return;
      if (info.concealed) {
        this.lastSent = text; // don't retry this item
        return this._skip('skipped a password (concealed item)');
      }
    }
    if (Buffer.byteLength(text, 'utf8') > c.maxKB * 1024 || !P.clipAllowed(text)) {
      this.lastSent = text;
      return this._skip(`skipped ${Math.round(Buffer.byteLength(text, 'utf8') / 1024)} KB (over ${c.maxKB} KB)`);
    }
    this.lastSent = text;
    this.lastReceived = null;
    this.images.text();
    this.server.send(ctx, { t: P.T.CLIP, text });
    this._remember('out', text);
    this.lastSkip = '';
    this.emit('change');
  }

  // No text on the clipboard: its picture, if any.
  async _picture(why, valid, guards, remoteInfo, png) {
    if (!this.images.canSend) return;
    let concealed = false;
    if (this.cfg.skipConcealed) {
      const info = remoteInfo || (why === 'instant' ? { concealed: this.concealed } : await this.helper.request('clipboardInfo').catch(() => ({})));
      if (typeof info?.concealed !== 'boolean') return;
      concealed = info.concealed;
    }
    if (!valid()) return;
    const r = await this.images.offerClipboard(concealed, png, guards);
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

  // Put a Recent item back on the clipboard (it then goes out by the normal rules).
  copyHistory(index) {
    const h = this.history[index];
    if (!h) return;
    if (h.image) return this.images.copy(h, h.dir).catch((e) => console.error('[clip] picture not copied:', e.message));
    require('../shared/otp.js').invalidateQuietCopy();
    clipboard.writeText(h.text);
    this.lastSent = h.dir === 'out' ? null : this.lastSent;
  }

  clearHistory() {
    this.history = [];
    this.emit('change');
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

  async _queueNow() {
    this.checkQueuePair();
    if (!this.queueOwner || !this._queueEnabled() || this.server.current || this.remote || (this.concealed && this.cfg.skipConcealed)) return;
    const epoch = this.queueEpoch;
    const text = await readText().catch(() => '');
    this.checkQueuePair();
    const otp = require('../shared/otp.js');
    if (epoch !== this.queueEpoch || !this._queueEnabled() || this.server.current || this.remote ||
        (this.concealed && this.cfg.skipConcealed) || !text || otp.isQuiet(text)) return;
    otp.noteClipboardText(text);
    if (this.queue.add(text, this.cfg.maxKB)) this.emit('change');
  }

  _flushQueue(ctx, ws) {
    this.checkQueuePair();
    if (!this._queueEnabled() || !this._outboundIs(ctx, ws) || this.queueOwner?.ctx !== ctx) return;
    const m = this.queue.take();
    if (!m) return;
    this.server.send(ctx, m);
    for (const x of m.items) this._remember('out', x.text, x.at);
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
        if (!same) {
          require('../shared/otp.js').invalidateQuietCopy();
          await clipboard.writeText(last);
        }
        if (sequence < this.lastAppliedText) return;
        this.lastAppliedText = sequence;
        ++this.readSequence;
        this.lastReceived = last;
      } finally {
        this._endReceive();
      }
    }
  }

  get view() {
    return {
      peerAccepts: this.peerAccepts,
      peerImages: this.images.peerImages,
      imageSupport: true, // the one-to-one clipboard (Multi-device's has no pictures yet)
      lastSkip: this.lastSkip,
      queued: this.queue.size,
      history: this.history.map((h) => itemView(h, PREVIEW)),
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
