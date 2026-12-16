// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Galaxy viewer's Apps row in Direct mode (docs/screen-mesh.md, shared/deck-apps.js): the
// one-to-one session's own Deck, its own capture and view, and one native switch.
'use strict';

const P = require('../shared/protocol.js');
const { DeckApps } = require('../shared/deck-apps.js');

const T = P.T;
const LIVE = new Set(['live', 'streaming']);

// The display mapping an input would land on: the same fields mac/input.js injects against.
function mappingOf(target) {
  if (!target || target.id == null) return '';
  const b = target.bounds;
  if (!b || !Number.isFinite(b.x) || !Number.isFinite(b.y) || !Number.isFinite(b.width) || !Number.isFinite(b.height)) return '';
  return [target.id, target.extra ?? '', target.extraInstance ?? '', target.pixelWidth ?? '', target.pixelHeight ?? '', [b.x, b.y, b.width, b.height].join(',')].join(':');
}

class DirectDeckApps {
  // peer: mac/peer.js; stream: mac/stream.js; deck: the phone's Deck (shared/deck.js);
  // input: mac/input.js; kvm: mac/kvm.js; helper: the native helper; isLocked(), spaceHold(),
  // permissionsOk(): the live gates. now() is injectable for tests.
  constructor({ peer, stream, deck, input, kvm, getSettings, helper, isLocked = () => false, spaceHold = () => '', permissionsOk = () => true, now }) {
    Object.assign(this, { peer, stream, deck, input, kvm, getSettings, helper, isLocked, spaceHold, permissionsOk });
    // The second argument is the running app's PID for a running-only pick; dormant picks pass null.
    this.exchange = new DeckApps({ activate: (key, runningPid) => this.deck.activateApp(key, runningPid), ...(now ? { now } : {}) });
    peer.on(`t:${T.SCREEN_APPS}`, (m, ctx, ws) => this._list(m, ctx, ws));
    peer.on(`t:${T.SCREEN_APP_ACTIVATE}`, (m, ctx, ws) => this._activate(m, ctx, ws));
    // A new or gone session, a moved picture, a switch or a policy that withdraws the row:
    // nothing from before carries on.
    this.held = null;
    this._hold = '';
    this._holdEpoch = 0;
    this._locked = false;
    this._lockEpoch = 0;
    this._lockLife = null; // the last actual lock lifetime seen (Stream.noteLock), not a sample
    const sync = () => this.sync();
    for (const ev of ['client', 'closed', 'transport']) peer.on(ev, sync);
    if (stream && typeof stream.on === 'function') {
      stream.on('change', sync);
      stream.on('lock', sync);
      // Drop even if a request arrived before the first state sync recorded its grant.
      stream.on('sharing-remote', (on) => on ? this.sync() : this.exchange.drop());
    }
    if (kvm && typeof kvm.on === 'function') kvm.on('change', sync);
    // Only the live primary socket's policy speaks for this session: a replaced context, or a
    // fallback socket, must not drop the row's exchange. A policy with no ws still applies.
    peer.on(`t:${T.SCREEN_POLICY}`, (m, ctx, ws) => {
      const c = peer.current;
      const live = c ? !!ctx && ctx.ws === c.ws && (!ws || ws === c.ws) : !!ctx && ctx.released !== true;
      if (!live) return;
      sync();
      if (!m || m.accept !== true || m.dockApps !== 1) this.exchange.drop();
    });
    this.sync();
  }

  // Hold and lock are gates that can go on and come back off: their transitions are counted,
  // so a return to the old value is still a new lifetime. A lock is also counted from the
  // actual event lifetime (Stream.noteLock), because lock and unlock can both fall between
  // two samples and the sampled state would then look unchanged.
  _observe() {
    const hold = this.spaceHold() || '';
    if (hold !== this._hold) { this._hold = hold; this._holdEpoch++; }
    const locked = !!this.isLocked();
    if (locked !== this._locked) { this._locked = locked; this._lockEpoch++; }
    const life = this.stream && Number.isInteger(this.stream.lockLifetime) ? this.stream.lockLifetime : 0;
    if (this._lockLife === null) this._lockLife = life;
    else if (life !== this._lockLife) { this._lockLife = life; this._lockEpoch++; }
  }

  // The viewer's own accepted policy that may ask for the row. The Apps opt-in belongs to the
  // primary socket's outbound tenure: one received on an alternate socket, or before a
  // transport move, is not a grant for this session until a fresh policy arrives.
  _wanted() {
    const st = this.stream;
    if (!(st && st.viewer === true && st.dockAppsViewer === true)) return false;
    const c = this.peer.current;
    if (!c) return false;
    return st.dockAppsEpoch === (c.outboundEpoch || 0);
  }

  // Everything one request (or one offer) is authorized by, read once. null: this exact
  // authenticated Android viewer on its primary socket may not use the row now.
  _facts(ctx, ws) {
    this._observe();
    const c = this.peer.current;
    if (!c || c !== ctx || c.authed !== true || c.released === true) return null;
    if (c.os !== P.OS.ANDROID) return null;
    if (!ws || ws !== c.ws) return null; // the primary socket itself, never an injection or a fallback
    const st = this.stream;
    if (!st) return null;
    const out = this.peer.outbound(c);
    if (!out || out !== c.ws) return null;
    // The pairing this session was admitted under, still current.
    if (typeof c.canShareMacRoute !== 'function' || c.canShareMacRoute() !== true) return null;
    const s = this.getSettings();
    if (!s || s.sharing.on !== true || s.sharing.remote === false) return null;
    if (!this._wanted()) return null;
    // The live picture: this capture, on this socket, decoded into this view. A restart in
    // flight has advanced st.session but not active yet, so the old picture and the new target
    // must not be mixed; the target's pixels must be the capture's own.
    const active = st.active;
    if (!active || active.socket !== ws) return null;
    if (!Number.isInteger(active.session) || active.session !== st.session) return null;
    if (!LIVE.has(st.view && st.view.status)) return null;
    const view = st.viewedDisplay ? st.viewedDisplay() : null;
    if (!view || !view.session || !Number.isInteger(view.generation) || view.session !== active.session) return null;
    if (view.pixelWidth !== active.width || view.pixelHeight !== active.height) return null;
    // The Deck surface bound to this same phone, still the bound one.
    const surface = this.deck && this.deck.surface;
    if (!surface || typeof this.deck._surfaceGuard !== 'function' || !this.deck._surfaceGuard()()) return null;
    // Input, and the display mapping a tap would use.
    if (!this.input || this.input.enabled() !== true) return null;
    const target = st.displays && typeof st.displays.target === 'function' ? st.displays.target() : null;
    const mapping = mappingOf(target);
    if (!mapping) return null;
    if (this.kvm && this.kvm.mode !== 'home') return null;
    if (this._locked || this._hold) return null;
    if (!this.helper || !this.helper.running) return null;
    if (!this.permissionsOk()) return null;
    // Embedded media: the route and its TURN worker this request was admitted on.
    const ice = c.embeddedPeer ? c.embeddedIce : null;
    if (c.embeddedPeer && (!ice || typeof c.embeddedMediaReady !== 'function' || c.embeddedMediaReady() !== true)) return null;
    return {
      c, ws, out, active, surface, ice,
      session: view.session, gen: view.generation,
      policy: st.policyEpoch || 0,
      grant: this.input.focusRequest || 0,
      epoch: c.outboundEpoch || 0,
      mapping,
      pairId: c.pairId || '',
      hold: this._holdEpoch,
      lock: this._lockEpoch,
    };
  }

  // Same exact objects and observed numbers, not merely the same booleans again.
  _same(a, b) {
    if (!a || !b) return a === b;
    return a.c === b.c && a.ws === b.ws && a.out === b.out && a.active === b.active &&
      a.surface === b.surface && a.ice === b.ice &&
      a.session === b.session && a.gen === b.gen && a.policy === b.policy &&
      a.grant === b.grant && a.mapping === b.mapping && a.pairId === b.pairId &&
      a.hold === b.hold && a.lock === b.lock && a.epoch === b.epoch;
  }

  // Proactively retire a held snapshot once any lifetime fact moved (not on every stats tick).
  sync() {
    const c = this.peer.current;
    const facts = c ? this._facts(c, c.ws) : null;
    if (this._same(this.held, facts)) return;
    this.held = facts;
    this.exchange.drop();
  }

  // This viewer may be offered the row on screen.state now.
  offered() {
    const c = this.peer.current;
    return !!(c && this._facts(c, c.ws));
  }

  _ctx(ctx, ws) {
    const facts = this._facts(ctx, ws);
    if (!facts) return null;
    let fresh = null;
    const still = () => this._same(facts, this._facts(ctx, ws));
    return {
      still,
      session: () => facts.session,
      viewGen: () => facts.gen,
      catalog: async () => {
        const c = await this.deck.appsCatalog();
        if (!c) throw new Error('no Deck surface');
        return c;
      },
      fresh: async () => (fresh = await this.deck.appsCatalog()),
      inPicker: async (key) => !!fresh && fresh.apps.some((a) => a.id === key),
      send: (msg) => { if (still()) this.peer.sendToClient(msg); },
    };
  }

  _list(m, ctx, ws) {
    const c = this._ctx(ctx, ws);
    if (c) this.exchange.list(m, c).catch(() => {});
  }

  _activate(m, ctx, ws) {
    const c = this._ctx(ctx, ws);
    if (c) this.exchange.activateRow(m, c).catch(() => {});
  }
}

module.exports = { DirectDeckApps };
