// TwinDesk — Copyright (C) 2026 inukaasith, Erdoğan Yeşil. GPL-3.0, see LICENSE.
// The Galaxy viewer's Apps row in Multi-device mode (docs/screen-mesh.md, shared/deck-apps.js):
// that one phone's own Deck, its own capture and view, and one native switch per phone.
'use strict';

const P = require('../../shared/protocol.js');
const Spaces = require('../../shared/mac-spaces.js');
const { DeckApps } = require('../../shared/deck-apps.js');

const T = P.T;

class MeshDeckApps {
  // hub: mac/mesh/hub.js; id(): that phone's device id (a unit is made before it is bound);
  // deck: that phone's Deck (shared/deck.js add()); stream: StreamSet; input, kvm, helper and the
  // live gates as in Direct. now() is injectable for tests.
  constructor({ hub, id, deck, stream, input, kvm, getSettings, helper, isLocked = () => false, spaceHold = () => '', permissionsOk = () => true, now }) {
    Object.assign(this, { hub, id, deck, stream, input, kvm, getSettings, helper, isLocked, spaceHold, permissionsOk });
    this.exchange = new DeckApps({ activate: (key) => this.deck.activateApp(key), ...(now ? { now } : {}) });
    const bus = this.hub && this.hub.bus;
    if (bus && typeof bus.on === 'function') {
      bus.on(T.SCREEN_APPS, (m, from, source, ws) => { if (from === this.id()) this._list(m, from, source, ws); });
      bus.on(T.SCREEN_APP_ACTIVATE, (m, from, source, ws) => { if (from === this.id()) this._activate(m, from, source, ws); });
    }
    const drop = () => this.exchange.drop();
    if (bus && typeof bus.onPeer === 'function') {
      for (const ev of ['welcome', 'closed']) bus.onPeer(ev, (pid) => { if (pid === this.id()) drop(); });
    }
    if (this.hub && typeof this.hub.on === 'function') this.hub.on('selected', drop);
    // Only a moved picture (another capture session or view generation) ends what was listed.
    this.viewKey = '';
    this._viewChanged = () => {
      const st = this.stream && this.stream.byId ? this.stream.byId.get(this.id()) : null;
      const v = st && st.viewedDisplay ? st.viewedDisplay() : null;
      const k = v && v.session ? `${v.session}:${v.generation}` : '';
      if (k === this.viewKey) return;
      this.viewKey = k;
      drop();
    };
    if (stream && typeof stream.on === 'function') stream.on('change', this._viewChanged);
    this._viewChanged();
    if (kvm && typeof kvm.on === 'function') kvm.on('change', drop);
  }

  // The request's owner and view right now, or null: this phone's live session, its primary
  // ingress socket as the bus source, its outbound socket as ws, the selected owner, the viewer
  // socket and accepted policy, a live input grant, and the lock, hold and helper gates.
  _facts(from, source, ws) {
    const id = this.id();
    if (!id || from !== id || !source || !ws) return null;
    const session = this.hub.sessions.get(id);
    if (!session || session.connected !== true) return null;
    if (this.hub.selectedId !== id) return null;
    if (session.inbound() !== source) return null;
    const owned = Spaces.meshSource(session, source);
    if (!owned || owned !== source) return null;
    if (session.outbound() !== ws) return null;
    const gate = Spaces.meshGate(() => this.hub.sessions.get(id), source);
    if (!gate || !gate()) return null;
    const st = this.stream && this.stream.byId ? this.stream.byId.get(id) : null;
    if (!st || st.viewer !== true || st.viewerSocket !== ws || !st.dockAppsViewer) return null;
    if (typeof st._sharing === 'function' && !st._sharing()) return null;
    if (st.choice && st.choice.mode === 'none') return null;
    if (!st.inputGrant) return null; // a phone's actual input eligibility, mapping and epoch
    if (!this.input || this.input.enabled() !== true) return null;
    if (this.kvm && this.kvm.mode !== 'home') return null;
    if (this.isLocked() || this.spaceHold()) return null;
    if (!this.helper || !this.helper.running) return null;
    if (!this.permissionsOk()) return null;
    const view = st.viewedDisplay();
    if (!view || !view.session || !Number.isInteger(view.generation)) return null;
    return { session, st, view };
  }

  _ctx(from, source, ws) {
    const facts = this._facts(from, source, ws);
    if (!facts) return null;
    let fresh = null;
    const same = () => {
      const now = this._facts(from, source, ws);
      return !!now && now.view.session === facts.view.session && now.view.generation === facts.view.generation;
    };
    return {
      still: same,
      session: () => facts.view.session,
      viewGen: () => facts.view.generation,
      catalog: async () => {
        const c = await this.deck.appsCatalog();
        if (!c) throw new Error('no Deck surface');
        return c;
      },
      fresh: async () => (fresh = await this.deck.appsCatalog()),
      inPicker: async (key) => !!fresh && fresh.apps.some((a) => a.id === key),
      send: (msg) => { if (same()) facts.session.send(msg); },
    };
  }

  _list(m, from, source, ws) {
    const c = this._ctx(from, source, ws);
    if (c) this.exchange.list(m, c).catch(() => {});
  }

  _activate(m, from, source, ws) {
    const c = this._ctx(from, source, ws);
    if (c) this.exchange.activateRow(m, c).catch(() => {});
  }
}

module.exports = { MeshDeckApps };
