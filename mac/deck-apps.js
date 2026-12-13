// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Galaxy viewer's Apps row in Direct mode (docs/screen-mesh.md, shared/deck-apps.js): the
// one-to-one session's own Deck, its own capture and view, and one native switch.
'use strict';

const P = require('../shared/protocol.js');
const { DeckApps } = require('../shared/deck-apps.js');

const T = P.T;

class DirectDeckApps {
  // peer: mac/peer.js; stream: mac/stream.js; deck: the phone's Deck (shared/deck.js);
  // input: mac/input.js; kvm: mac/kvm.js; helper: the native helper; isLocked(), spaceHold(),
  // permissionsOk(): the live gates. now() is injectable for tests.
  constructor({ peer, stream, deck, input, kvm, getSettings, helper, isLocked = () => false, spaceHold = () => '', permissionsOk = () => true, now }) {
    Object.assign(this, { peer, stream, deck, input, kvm, getSettings, helper, isLocked, spaceHold, permissionsOk });
    this.exchange = new DeckApps({ activate: (key) => this.deck.activateApp(key), ...(now ? { now } : {}) });
    peer.on(`t:${T.SCREEN_APPS}`, (m, ctx, ws) => this._list(m, ctx, ws));
    peer.on(`t:${T.SCREEN_APP_ACTIVATE}`, (m, ctx, ws) => this._activate(m, ctx, ws));
    // A new or gone session, a moved picture, a switch or a policy that withdraws the row:
    // nothing from before carries on.
    for (const ev of ['client', 'closed']) peer.on(ev, () => this.exchange.drop());
    // Only a moved picture (another capture session or view generation) ends what was listed;
    // frame and level changes do not.
    this.viewKey = '';
    this._viewChanged = () => {
      const v = this.stream && this.stream.viewedDisplay ? this.stream.viewedDisplay() : null;
      const k = v && v.session ? `${v.session}:${v.generation}` : '';
      if (k === this.viewKey) return;
      this.viewKey = k;
      this.exchange.drop();
    };
    if (stream && typeof stream.on === 'function') stream.on('change', this._viewChanged);
    this._viewChanged();
    if (kvm && typeof kvm.on === 'function') kvm.on('change', () => this.exchange.drop());
    peer.on(`t:${T.SCREEN_POLICY}`, (m) => { if (!m || m.accept !== true || m.dockApps !== 1) this.exchange.drop(); });
  }

  // The request's owner and view right now, or null: the exact current authenticated Android
  // context on the primary ingress and outbound socket, with its pairing proof, the Deck surface
  // of that same phone, the viewer's own accepted policy, and the live input, lock and hold gates.
  _facts(ctx, ws) {
    const c = this.peer.current;
    if (!c || c !== ctx || c.authed !== true || c.released === true) return null;
    if (!this.stream) return null;
    if (ws && ws !== c.ws) return null;
    const out = this.peer.outbound(c);
    if (!out || out !== c.ws) return null;
    if (typeof c.canShareMacRoute === 'function' && c.canShareMacRoute() !== true) return null;
    const s = this.getSettings();
    if (!s || s.sharing.on !== true || s.sharing.remote === false) return null;
    if (this.stream.viewer !== true || this.stream.dockAppsViewer !== true) return null;
    if (!this.deck.surface || typeof this.deck._surfaceGuard !== 'function' || !this.deck._surfaceGuard()()) return null;
    if (!this.input || this.input.enabled() !== true) return null;
    if (this.kvm && this.kvm.mode !== 'home') return null;
    if (this.isLocked() || this.spaceHold()) return null;
    if (!this.helper || !this.helper.running) return null;
    if (!this.permissionsOk()) return null;
    const view = this.stream.viewedDisplay();
    if (!view || !view.session || !Number.isInteger(view.generation)) return null;
    return { c, view };
  }

  _ctx(ctx, ws) {
    const facts = this._facts(ctx, ws);
    if (!facts) return null;
    let fresh = null;
    return {
      still: () => {
        const now = this._facts(ctx, ws);
        return !!now && now.view.session === facts.view.session && now.view.generation === facts.view.generation;
      },
      session: () => facts.view.session,
      viewGen: () => facts.view.generation,
      catalog: async () => {
        const c = await this.deck.appsCatalog();
        if (!c) throw new Error('no Deck surface');
        return c;
      },
      fresh: async () => (fresh = await this.deck.appsCatalog()),
      inPicker: async (key) => !!fresh && fresh.apps.some((a) => a.id === key),
      send: (msg) => { if (this._facts(ctx, ws)) this.peer.sendToClient(msg); },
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
