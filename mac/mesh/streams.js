// TwinDesk — Copyright (C) 2026 inukaasith, Erdoğan Yeşil. GPL-3.0, see LICENSE.
// Share this Mac's screen to several devices at once (docs/screen-mesh.md). Every connected device gets a
// Stream of its own (stream.js) on a peer bound to that device, so each target has its own WebRTC
// session, policy and display. A target follows the shared settings (`sharing.on`, `sharing.displayId`,
// the virtual display) until it is given a choice of its own: none, mirror of a display, or the
// virtual display. The stream table (shared/screen-mesh.js) checks the choices against this Mac's displays.
//
// This object is also the single-stream API the rest of the app grew up with (`stream`): restart(),
// stop(), `view` and `audio` are the ACTIVE target's (the selected device), so with one device
// everything behaves as before. restart() and stop() reach every target.
//
// Events: 'change'.
'use strict';

const { EventEmitter } = require('events');
const S = require('../../shared/screen-mesh.js');
const Spaces = require('../../shared/mac-spaces.js');
const Picks = require('../../shared/screen-pick.js');
const P = require('../../shared/protocol.js');
const { IN_TYPES, focusToken, probesFocus, screenGate, screenReply } = require('../input.js');
const { ScopedPhonePeer: ScopedPeer } = require('./phones.js');
const { channel, MAX: MAX_CH } = require('../../shared/screen-ch.js');
const { outboundOf } = require('../../shared/hub-route.js');

// The added-virtual slot showing this display id, or 0. Stored on an extra stream's choice so
// removing the slot still finds the stream after the allocation and its id are gone.
function extraSlotOf(displays, displayId) {
  if (displays && displays.extras) {
    for (const [slot, extra] of displays.extras) if (extra && Number(extra.id) === displayId) return slot;
  }
  const listed = displays && typeof displays.list === 'function' && displays.list().find((d) => d && d.extra && Number(d.id) === displayId);
  return listed ? listed.extra : 0;
}

class StreamSet extends EventEmitter {
  // hub: hub.js; server: the Server; make(peer) -> Stream; displays: Displays (model()).
  constructor({ hub, server, make, displays, input, swapKeys, startSlot }) {
    super();
    Object.assign(this, { hub, server, make, displays, input, swapKeys });
    this.byId = new Map();
    this.all = [];
    this.table = {};
    this.extras = new Map(); // device id -> Map(ch -> Stream): more screens to a device that takes them (shared/screen-ch.js)
    this.inputEpoch = 0;
    this.inputOwner = null;
    this.inputLocked = false;
    this.first = this._create();
    // An added virtual display made again (sharing off and on) can come back with a new id: the devices
    // it was shared to keep it.
    if (typeof displays.on === 'function') displays.on('extra-moved', (from, to) => {
      for (const st of this.all) if (st.choice && st.choice.mode === 'mirror' && Number(st.choice.displayId) === from) st.choice.displayId = to;
      for (const c of Object.values(this.table)) if (c.mode === 'mirror' && c.displayId === String(from)) c.displayId = String(to);
      this.emit('change');
    });
    hub.bus.onPeer('welcome', (id) => this._ensure(id));
    hub.bus.onPeer('closed', (id) => this._gone(id));
    for (const s of hub.sessions.list()) if (s.connected) this._ensure(s.id);
    // Publish after the hub settles selection, including a pending user Connect.
    hub.on('change', () => this.syncScopedScreens());
    if (startSlot) hub.bus.on(P.T.SCREEN_PICK, (msg, id, source, ws) => this._onDisplayPick(msg, { id, source, ws }, startSlot));
    if (input) {
      for (const type of IN_TYPES) hub.bus.on(type, (m, id, source, ws) => this._onInput(m, id, source, ws));
      hub.bus.on(P.T.CLIP_REQUEST, (_m, id, source, ws) => {
        const owner = this.inputOwner;
        if (owner && owner.stream.peer.id === id && owner.grant.socket === ws && source?.ws === ws &&
            this.hub.sessions.get(id)?.inbound() === source) {
          this._releaseInput();
        }
      });
      input.helper.on('event', (ev, { epoch } = {}) => {
        if (ev !== 'screenInputLocal' || !Number.isSafeInteger(epoch)) return;
        if (this.inputOwner?.grant.inputEpoch <= epoch) this._releaseInput();
        for (const st of this.all) {
          if (st.inputGrant?.inputEpoch <= epoch) st.inputGrant = null;
        }
        this.syncScopedScreens();
      });
    }
    this.syncScopedScreens();
  }

  _create() {
    const peer = new ScopedPeer(this.hub, this.server, null);
    const st = this.make(channel(peer, 0)); // stream 0: what it always was; another stream's messages aren't for it
    st.peer = peer;
    st.onViewerExtraReleased = () => {
      if (this.byId.get(peer.id) === st) delete this.table[peer.id];
      if (st.scopeReason === 'extra' && (this.hub.selectedId === null || this.hub.selectedId === peer.id)) {
        st.scopeReason = null;
        st.scopedShare = st.scopedStop = false;
        st.screenState = null;
      }
    };
    st.audioOk = () => st === this.active;
    st.on('change', () => {
      const input = this._syncScreenInput(st);
      if (st.scopedScreen || st.choice?.extra) st.syncScopedScreen(false, input);
      this.emit('change');
    });
    this.all.push(st);
    return st;
  }

  _ensure(id) {
    if (this.byId.has(id)) return;
    const st = this.first.peer.id === null ? this.first : this._create();
    st.peer.bind(id);
    this.byId.set(id, st);
    this.emit('change');
  }

  _gone(id) {
    delete this.table[id];
    for (const x of (this.extras.get(id) || new Map()).values()) if (x.choice && x.choice.mode !== 'none') { x.choice = { mode: 'none' }; x.restart('device gone'); }
    this.emit('change');
  }

  // Another screen of this Mac to the same device (choice.add, or choice.ch): only while that device's
  // viewer takes them (screen.policy multi) and it already gets this Mac's screen; mirror only. Made once
  // per (device, ch) and kept, at most MAX_CH per device.
  _setExtra(id, base, choice) {
    let map = this.extras.get(id);
    const ch = Number(choice.ch) || 0;
    if (choice.mode === 'none' || choice.mode === 'off') {
      const x = map && map.get(ch);
      if (x) { x.choice = { mode: 'none' }; x.stop('off for this device'); this.emit('change'); }
      return { ok: true };
    }
    if (!base.multi || (base.choice && base.choice.mode === 'none')) return { ok: false, error: 'multi' };
    const displayId = Number(choice.displayId);
    if (!S.normalizeDisplays(this.displays.model()).some((d) => Number(d.id) === displayId)) return { ok: false, error: 'display' };
    if (!map) this.extras.set(id, (map = new Map()));
    let n = ch;
    if (!n) for (let i = 1; i <= MAX_CH && !n; i++) if (!map.get(i) || !map.get(i).choice || map.get(i).choice.mode === 'none') n = i;
    if (!n || n > MAX_CH) return { ok: false, error: 'full' };
    let x = map.get(n);
    const fresh = !x;
    if (fresh) {
      const peer = new ScopedPeer(this.hub, this.server, null);
      x = this.make(channel(peer, n));
      x.peer = peer;
      x.ch = n;
      x.audioOk = () => false; // the sound goes with stream 0
      x.on('change', () => this.emit('change'));
      this.all.push(x);
      map.set(n, x);
    }
    const extraSlot = extraSlotOf(this.displays, displayId);
    x.choice = { mode: 'mirror', displayId, ...(extraSlot ? { slot: extraSlot } : {}), ...(typeof choice.place === 'string' && choice.place ? { place: choice.place.slice(0, 40) } : {}) };
    if (fresh) x.peer.bind(id);
    if (base.hostSharing) x.startFromHost(base.peer.current.conn);
    else if (!fresh) x.restart('target choice');
    this.emit('change');
    return { ok: true, ch: n };
  }

  extrasOf(id) {
    return [...(this.extras.get(id) || new Map())].filter(([, x]) => x.choice && x.choice.mode === 'mirror').map(([ch, x]) => ({ ch, choice: x.choice, stream: x }));
  }

  _syncScopedScreen(st) {
    const selected = this.hub.selectedId;
    if (st.pendingDisplayPick && !this.viewerCanPick(st)) st.cancelDisplayPick();
    const input = this._syncScreenInput(st);
    st.syncScopedScreen?.(selected !== null && selected !== st.peer.id, input);
  }

  _screenInputMapping(st) {
    const c = st.peer.current;
    const ios = c?.os === P.OS.IOS;
    const epochRequired = ios && st.viewerUsesInputEpoch === true;
    const extra = !!st.choice?.extra;
    const allowed = !this.inputLocked && this.input.enabled() && (extra
      ? epochRequired && this.displays.guardedExtraInput()
      : epochRequired || c?.deviceId === this.hub.selectedId);
    const target = allowed ? st.inputTarget() : null;
    const bounds = target?.bounds;
    const mapping = bounds ? [target.id, target.extraInstance, bounds.x, bounds.y, bounds.width, bounds.height].join(':') : null;
    return { c, ios, epochRequired, allowed, target, mapping };
  }

  _syncScreenInput(st) {
    if (!this.input) return false;
    const { c, ios, epochRequired, allowed, target, mapping } = this._screenInputMapping(st);
    const old = st.inputGrant;
    if (!mapping || old?.socket !== c?.conn || old.session !== st.session || old.mapping !== mapping || old.epochRequired !== epochRequired) {
      if (this.inputOwner?.stream === st) this._releaseInput();
      st.inputGrant = mapping ? { socket: c.conn, session: st.session, mapping, inputEpoch: ++this.inputEpoch, epochRequired, target } : null;
    }

    // The relay carries only this stream's existing grant. Retiring the offer also
    // retires a held press, even when the next offer reuses the capture number.
    const relay = ios && c.embeddedPeer && c.conn?.ctx?.screenRelay;
    if (relay && relay.grant !== st.inputGrant) {
      relay.revoke();
      const grant = st.inputGrant;
      if (grant) {
        grant.live = () => st.inputGrant === grant && this.hasScreenGrant(st, grant);
        grant.release = () => {
          if (this.inputOwner?.grant === grant) this._releaseInput();
          if (st.inputGrant === grant) st.inputGrant = null;
        };
        relay.grant = grant;
      }
    }

    // Added slots need epochs so queued input cannot follow the same socket to a new slot.
    // A selected legacy iPad keeps its input path for ordinary displays.
    const on = ios ? !!st.inputGrant : allowed;
    const msg = { t: P.T.STREAM_INPUT, on };
    if (ios) {
      if (epochRequired) {
        msg.session = st.inputGrant?.session ?? null;
        msg.inputEpoch = st.inputGrant?.inputEpoch ?? null;
      }
      // A transport resume can replace the primary socket without a new welcome on iOS.
      if (st.viewer === true && st.viewerSocket !== c.conn) msg.refreshViewer = true;
    }
    const key = JSON.stringify(msg);
    if (!c?.conn) st.inputState = null;
    else if (st.inputState?.socket !== c.conn || st.inputState.key !== key) {
      if (st.peer.sendToClient(msg)) st.inputState = { socket: c.conn, key };
    }
    return !!st.inputGrant;
  }

  desktopSwitchGate({ id, source, ws }) {
    const still = Spaces.meshGate(() => this.hub.sessions.get(id), source);
    const st = this.byId.get(id);
    if (!still) return null;
    const sameViewer = () => still() && source.ws === ws && st.peer.current?.conn === ws &&
      st.viewerSocket === ws && st.viewer === true && !!st.viewedDisplay();
    if (st?.viewerUsesDisplayPicker && !sameViewer()) return null;
    if (source.embeddedPeer && source.os === P.OS.IOS) return screenGate(source, sameViewer);
    if (!st?.choice?.extra) return st?.viewerUsesDisplayPicker ? sameViewer : still;
    const grant = st.inputGrant;
    if (!ws || source.ws !== ws || grant?.socket !== ws) return null;

    // Each negotiated epoch has its own grant object. A queued switch cannot inherit a new one.
    const sameGrant = () => {
      if (!still() || this.byId.get(id) !== st || st.inputGrant !== grant || !st.choice?.extra) return false;
      return this.hasScreenGrant(st, grant);
    };
    return sameGrant() ? sameGrant : null;
  }

  hasScreenGrant(st, grant = st.inputGrant) {
    if (!grant?.epochRequired) return false;
    const { c, epochRequired, mapping } = this._screenInputMapping(st);
    return epochRequired && c?.conn === grant.socket && st.session === grant.session && mapping === grant.mapping;
  }

  _releaseInput() {
    if (!this.inputOwner) return;
    this.inputOwner = null;
    this.input.releaseAll();
  }

  lockInput(locked) {
    this.inputLocked = locked;
    this.syncScopedScreens();
  }

  _onInput(m, id, source, ws) {
    if (m.wid != null || !ws || source?.ws !== ws || this.hub.sessions.get(id)?.inbound() !== source) return;
    const st = this.byId.get(id);
    const c = st?.peer.current;
    if (source.embeddedPeer && source.os === P.OS.IOS && !source.screenRelay?.allows(m)) return;
    if (!c || c.conn !== ws || !this._syncScreenInput(st)) return;
    const grant = st.inputGrant;
    const ios = c.os === P.OS.IOS;
    if (grant.epochRequired && (m.session !== grant.session || m.inputEpoch !== grant.inputEpoch)) return;
    if (ios && !grant.epochRequired && (m.session != null || m.inputEpoch != null)) return;

    const t = m.t;
    const key = t === P.T.IN_KEY_DOWN || t === P.T.IN_KEY_UP;
    const text = t === P.T.IN_TEXT;
    if (key && (typeof m.code !== 'string' || !m.code.length || m.code.length > 32)) return;
    if (text && (typeof m.text !== 'string' || !m.text.length || m.text.length > 64)) return;
    let owner = this.inputOwner;
    if (owner?.grant !== grant) {
      if (owner && (owner.buttons.size || owner.keys.size)) return;
      const claims = t === P.T.IN_DOWN || t === P.T.IN_WHEEL ||
        (t === P.T.IN_MOVE && (!owner || (grant.epochRequired && m.engaged === true))) ||
        ((t === P.T.IN_KEY_DOWN || text) && !grant.epochRequired && !owner);
      if (!claims) return;
      this._releaseInput();
      owner = this.inputOwner = { stream: st, grant, buttons: new Set(), keys: new Set(), keyboard: !grant.epochRequired };
    }
    const b = Number.isFinite(m.b) ? Math.max(0, Math.min(4, m.b | 0)) : 0;
    if (t === P.T.IN_UP && !owner.buttons.delete(b)) return;
    if ((key || text) && !owner.keyboard) return;
    if (key && t === P.T.IN_KEY_UP && !owner.keys.delete(m.code)) return;
    if (t === P.T.IN_DOWN) {
      owner.buttons.add(b);
      owner.keyboard = true;
    }
    if (t === P.T.IN_KEY_DOWN) owner.keys.add(m.code);
    if (t !== P.T.IN_WHEEL && !key && Number.isFinite(m.x) && Number.isFinite(m.y)) {
      owner.point = { x: m.x, y: m.y };
    }
    const scrollAt = Number.isFinite(m.x) && Number.isFinite(m.y) ? { x: m.x, y: m.y }
      : owner.point || { x: 0.5, y: 0.5 };
    // A text field focused by this tap opens the viewer's keyboard (input.js textFocus): any Android viewer,
    // or an iPhone that numbered this tap (and, when it asked, hears a miss, only for a release the helper
    // posted, and only while that release's display mapping is still live). Only after the release below was
    // accepted and injected, so a view-only viewer never gets there; the hint is dropped if the grant, owner
    // or capture changed before it.
    const focus = focusToken(m);
    const asks = t === P.T.IN_UP && b === 0 && probesFocus(c.os, focus);
    const at = asks ? this.input.missAt(m, c.os, focus, grant.target) : null;
    this.input.inject(m, grant.target, { swapKeys: this.swapKeys?.(c), meshScreen: grant.inputEpoch, scrollAt, probe: at?.probe });
    if (asks) {
      const still = screenGate(source, () => this.inputOwner === owner && st.inputGrant === grant &&
        st.peer.current?.conn === ws && this.input.enabled() && !!st.inputTarget());
      if (still) this.input.textFocus(still, reply => st.peer.sendToClient(
        source.embeddedScreenInput ? screenReply(m, reply) : reply), focus, at);
    }
  }

  syncScopedScreens() {
    for (const st of this.all) this._syncScopedScreen(st);
  }

  get active() {
    return this.byId.get(this.hub.selectedId) || this.first;
  }

  // That device watches this Mac's stream now (its Stream has a session): its input is taken (input.js).
  watching(id) {
    const st = id && this.byId.get(id);
    return !!(st && st.active);
  }

  get view() {
    const a = this.active;
    return {
      ...a.view,
      deviceId: a.peer.id,
      displays: S.normalizeDisplays(this.displays.model()),
      targets: [...this.byId].filter(([id]) => (this.hub.sessions.get(id) || {}).connected).map(([id, st]) => {
        const c = st.choice;
        const displayId = c?.extra ? this.displays.extraDisplay(c.extra)?.id : c?.displayId;
        const sharing = c?.mode !== 'none' && st._sharing?.() === true;
        const control = sharing && st.view.status === 'live' && !!this.input &&
          (st.peer.current?.os === P.OS.IOS ? !!st.inputGrant : !!this._screenInputMapping(st).mapping);
        return { id, name: this.hub.sessions.get(id).displayName(), mode: c ? c.mode : 'default',
          displayId: displayId == null ? '' : String(displayId), place: (c && c.place) || '', multi: !!st.multi,
          more: this.extrasOf(id).map((e) => ({ ch: e.ch, monitor: String(e.choice.displayId), place: e.choice.place || '', status: e.stream.view.status })),
          status: st.view.status, active: st === a, sharing, control };
      }),
    };
  }

  get audio() {
    return this.active.audio;
  }

  // The display a device's picture comes from (its own choice, else the shared display): the Mac apps opened for a
  // computer are placed there and cropped from there (apps.js _captureTarget). The Apps route stays with the computer
  // that opened them (services.js), so this is that computer's display whichever device is selected.
  captureTarget(id) {
    const st = id != null ? this.byId.get(id) : null;
    return st ? st._target() : this.displays.target();
  }

  // That device's picture (its stream's view: pixel size), else the selected device's, as before.
  viewOf(id) {
    const st = id != null ? this.byId.get(id) : null;
    return (st || this.active).view;
  }

  viewerOffer(st) {
    return st?.viewerUsesDisplayPicker === true ? this.displays.viewerOffer(this.viewerCanPick(st))
      : Spaces.catalogOffer(this.displays.list(), { mesh: true });
  }

  viewerCanPick(st) {
    return st?.viewer === true && st.viewerSocket === st.peer.current?.conn && st._sharing() && st.choice?.mode !== 'none' &&
      st.getSettings().sharing.remote !== false && !this.displays.holds.has('apps-open');
  }

  // Extend is TwinDesk's one display (slot 0), which several devices can view at once (decision 3), so another
  // device's Extend does not take it away from this one.
  viewerModes(st, offer) {
    if (!offer.offerDisplays) return [];
    const modes = offer.named.length || offer.mirrorFallback != null ? ['mirror'] : [];
    modes.push('extend');
    return modes;
  }

  _onDisplayPick(msg, ctx, startSlot) {
    const { id, source, ws } = ctx;
    const owns = Spaces.meshGate(() => this.hub.sessions.get(id), source);
    if (!owns || source.ws !== ws || !Number.isSafeInteger(msg.request) || msg.request <= 0) return;
    const reply = (result) => {
      if (!owns() || source.ws !== ws) return;
      const response = { t: P.T.SCREEN_PICK_RESULT, request: msg.request, ...result };
      this.hub.bus.send(id, source.embeddedScreenInput ? screenReply(msg, response) : response);
    };
    this.pickForViewer(msg, ctx, startSlot).then(reply, () => reply({ ok: false, error: 'display' }));
  }

  async pickForViewer(msg, { id, source, ws }, startSlot) {
    const st = this.byId.get(id);
    const owns = screenGate(source, Spaces.meshGate(() => this.hub.sessions.get(id), source));
    const allowed = () => owns?.() && source.ws === ws && this.byId.get(id) === st &&
      st?.peer.current?.conn === ws && st.viewerSocket === ws && st.viewerUsesDisplayPicker && this.viewerCanPick(st);
    if (!allowed()) return { ok: false, error: 'stale' };
    const offer = this.viewerOffer(st);
    const choice = Picks.scopedChoice(msg, offer, this.viewerModes(st, offer));
    if (!choice) return { ok: false, error: 'display' };
    st.cancelDisplayPick();
    const pick = { ws, slot: choice.displaySlot, holdsExtra: choice.displaySlot != null && !st.getSettings().sharing.on };
    st.pendingDisplayPick = pick;
    const hold = pick.holdsExtra ? pick : null;
    const pending = () => allowed() && st.pendingDisplayPick === pick;
    try {
      if (choice.displaySlot != null) {
        const d = (!hold && this.displays.extraDisplay(choice.displaySlot)) || await startSlot(choice.displaySlot, hold, pending);
        if (!pending()) return { ok: false, error: 'stale' };
        if (!d) return { ok: false, error: 'display' };
        Object.assign(choice, { displayId: d.id, displayInstance: d.extraInstance });
      }
      return this.setTarget(id, choice, { fromViewer: true, hold });
    } finally {
      if (st.pendingDisplayPick === pick) st.pendingDisplayPick = null;
      if (hold && st.extraPickHold !== hold) this.displays.holdExtra(hold, null);
    }
  }

  // choice: { mode: 'default'|'none'|'mirror'|'virtual', displayId? }. 'default' follows the shared settings again.
  setTarget(id, choice, { fromViewer = false, hold = null, start = false } = {}) {
    const st = this.byId.get(id);
    if (!st) return { ok: false, error: 'device' };
    const socket = start ? st.peer.current?.conn : null;
    if (start && (!socket || outboundOf(this.hub.sessions.get(id)) !== socket)) return { ok: false, error: 'device' };
    if (choice && (choice.add || choice.ch)) return this._setExtra(id, st, choice);
    const ids = [...this.byId.keys()];
    const displays = fromViewer ? this.displays.list().map((d) => ({ id: String(d.id) }))
      : S.normalizeDisplays(this.displays.model());
    if (!choice || choice.mode === 'default') {
      delete this.table[id];
      st.choice = null;
    } else {
      const displayId = String(choice.displayId);
      const extra = choice.displaySlot == null ? null : this.displays.extraDisplay?.(choice.displaySlot);
      if (choice.displaySlot != null && (choice.mode !== 'mirror' || !extra ||
          String(extra.id) !== displayId || extra.extraInstance !== choice.displayInstance)) {
        return { ok: false, error: 'display' };
      }
      if (choice.headlessMirror && (!fromViewer || String(this.displays.mirrorFallback()?.id) !== displayId)) {
        return { ok: false, error: 'display' };
      }
      if (choice.mode === 'mirror' && !extra && this.displays.byId?.(displayId)?.extra) {
        return { ok: false, error: 'display' };
      }
      // The stream table tracks the configured slot even while its current display is absent.
      const tableDisplays = [...displays, ...(this.displays.wantedExtras?.() || []).map(({ slot }) => ({ id: `extra:${slot}` }))];
      const want = choice.mode === 'virtual' ? { mode: 'virtual', size: { w: 1920, h: 1080 } }
        : choice.mode === 'mirror' ? { mode: 'mirror', displayId: extra ? `extra:${extra.extra}` : displayId } : { mode: choice.mode };
      // A viewer's own Extend views slot 0, the one display every 'virtual' choice names: another device already
      // on it does not use up the one virtual display the table allows (decision 3). The owner's assignments
      // from this Mac keep that limit.
      const table = fromViewer && want.mode === 'virtual'
        ? Object.fromEntries(Object.entries(this.table).filter(([key, c]) => key === id || c.mode !== 'virtual')) : this.table;
      const r = S.setChoice(table, id, want, ids, tableDisplays);
      if (!r.ok) return r;
      if (fromViewer) this.table = { ...this.table, [id]: r.table[id] };
      else this.table = r.table;
      st.choice = choice.mode === 'mirror'
        ? { mode: 'mirror', ...(extra ? { extra: extra.extra } : { displayId: Number(choice.displayId) }),
          ...(choice.headlessMirror ? { headlessMirror: true } : {}) }
        : { mode: choice.mode };
    }
    if (hold && st.pendingDisplayPick === hold) st.pendingDisplayPick = null;
    else st.cancelDisplayPick?.();
    const previousHold = st.extraPickHold;
    st.extraPickHold = hold;
    st.targetChanged?.(this.hub.selectedId !== null && this.hub.selectedId !== id, fromViewer);
    if (typeof st.noteViewIdentity === 'function') st.noteViewIdentity();
    if (start) st.startFromHost(socket);
    else if (st.choice?.mode === 'none') {
      for (const { ch } of this.extrasOf(id)) this._setExtra(id, st, { ch, mode: 'none' });
      st.stop('off for this device');
    }
    else st.restart('target choice');
    if (previousHold) this.displays.holdExtra(previousHold, null);
    this.emit('change');
    return { ok: true };
  }

  removeExtra(slot) {
    // The settings may already have dropped the slot, which hides it from list(): the allocation
    // still up (or retiring) keeps the id the extra streams were given.
    const ids = new Set([this.displays.extraDisplay?.(slot)?.id, this.displays.extras?.get(slot)?.id,
      ...[...(this.displays.retiringExtras || [])].filter((x) => x.slot === slot).map((x) => x.id)]
      .filter((v) => v != null).map(String));
    for (const [id, st] of this.byId) {
      if (st.pendingDisplayPick?.slot === slot) st.cancelDisplayPick();
      if (st.choice?.extra === slot) this.setTarget(id, { mode: 'none' });
    }
    // A device taking several screens gets one on an extra stream (ch), whose own choice names the
    // display by id. Removing the display takes that stream too, or a reused id would show another.
    for (const map of this.extras.values()) for (const x of map.values()) {
      // The allocation, its retirement and the settings can already be gone (sharing off,
      // or a resize that replaced the display id). The slot stored on the choice still names it.
      if (x.choice?.mode !== 'mirror' || (x.choice.slot !== slot && !ids.has(String(x.choice.displayId)))) continue;
      x.choice = { mode: 'none' };
      x.stop('off for this device');
      this.emit('change');
    }
  }

  // Every device's selection epoch, after the shared display changes.
  noteViewIdentity() {
    for (const st of this.all) if (st && typeof st.noteViewIdentity === 'function') st.noteViewIdentity();
  }

  restart(reason) {
    return Promise.all(this.all.map((st) => st.restart(reason)));
  }

  stop(status) {
    for (const st of this.all) st.stop(status);
  }
}

module.exports = { StreamSet };
