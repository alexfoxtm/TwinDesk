// TwinDesk — Copyright (C) 2026 inukaasith, Erdoğan Yeşil. GPL-3.0, see LICENSE.
// The Galaxy viewer's Apps row in Multi-device mode (docs/screen-mesh.md, shared/deck-apps.js):
// that one phone's own Deck, its own capture and view, and one native switch per phone.
'use strict';

const P = require('../../shared/protocol.js');
const Spaces = require('../../shared/mac-spaces.js');
const { outboundOf, ingressOf } = require('../../shared/hub-route.js');
const { DeckApps } = require('../../shared/deck-apps.js');

const T = P.T;
const LIVE = new Set(['live', 'streaming']);

function mappingOf(target) {
  if (!target || target.id == null) return '';
  return [target.id, target.extra ?? '', target.extraInstance ?? '', target.pixelWidth ?? '', target.pixelHeight ?? ''].join(':');
}

// The choice as a value: a helpful refresh may replace the object with the same pick.
function choiceKey(c) {
  if (!c) return '';
  return [c.mode || '', c.displayId ?? '', c.extra ?? '', c.headlessMirror ? 1 : 0].join(':');
}

class MeshDeckApps {
  // hub: mac/mesh/hub.js; id(): that phone's device id (a unit is made before it is bound);
  // deck: that phone's Deck (shared/deck.js add()); stream: StreamSet; input, kvm, helper and the
  // live gates as in Direct. now() is injectable for tests.
  constructor({ hub, id, deck, stream, input, kvm, getSettings, helper, isLocked = () => false, spaceHold = () => '', permissionsOk = () => true, now }) {
    Object.assign(this, { hub, id, deck, stream, input, kvm, getSettings, helper, isLocked, spaceHold, permissionsOk });
    // The second argument is the running app's PID for a running-only pick; dormant picks pass null.
    this.exchange = new DeckApps({ activate: (key, runningPid) => this.deck.activateApp(key, runningPid), ...(now ? { now } : {}) });
    const bus = this.hub && this.hub.bus;
    if (bus && typeof bus.on === 'function') {
      bus.on(T.SCREEN_APPS, (m, from, source, ws) => { if (from === this.id()) this._list(m, from, source, ws); });
      bus.on(T.SCREEN_APP_ACTIVATE, (m, from, source, ws) => { if (from === this.id()) this._activate(m, from, source, ws); });
    }
    this.held = null;
    this._hold = '';
    this._holdEpoch = 0;
    this._locked = false;
    this._lockEpoch = 0;
    const sync = () => this.sync();
    if (bus && typeof bus.onPeer === 'function') {
      // welcome and closed: a replaced or gone connection retires what it held.
      for (const ev of ['welcome', 'closed']) bus.onPeer(ev, (pid) => { if (pid === this.id()) sync(); });
    }
    if (this.hub && typeof this.hub.on === 'function') this.hub.on('selected', sync);
    if (stream && typeof stream.on === 'function') {
      stream.on('change', sync);
      // Drop even if a request arrived before the first state sync recorded its grant.
      stream.on('sharing-remote', (on) => on ? this.sync() : this.exchange.drop());
    }
    if (kvm && typeof kvm.on === 'function') kvm.on('change', sync);
    this.sync();
  }

  // Hold and lock are gates that can go on and come back off: their transitions are counted,
  // so a return to the old value is still a new lifetime.
  _observe() {
    const hold = this.spaceHold() || '';
    if (hold !== this._hold) { this._hold = hold; this._holdEpoch++; }
    const locked = !!this.isLocked();
    if (locked !== this._locked) { this._locked = locked; this._lockEpoch++; }
  }

  // Everything one request (or one offer) is authorized by, read once. source is the live
  // connection the bus stamped (the guest link or host ctx); ws is the socket it arrived on.
  // null: this phone is not the selected owner of that exact connection now.
  _facts(from, source, ws) {
    this._observe();
    const id = this.id();
    if (!id || from !== id || !source || !ws) return null;
    const session = this.hub.sessions.get(id);
    if (!session || session.connected !== true) return null;
    if (this.hub.selectedId !== id) return null;
    // The connection the bus stamped must still be this session's, and still hold this socket.
    const conn = Spaces.meshSource(session, source);
    if (!conn || conn !== source || conn.ws !== ws) return null;
    if (ingressOf(session, ws) !== ws) return null;
    const out = outboundOf(session);
    if (!out || out !== ws) return null;
    // The pairing this connection was admitted under, still current.
    if (session.linkUp) {
      if (!session.link || session.link.authed === false || !session.link.pairing) return null;
    } else if (typeof conn.canShareMacRoute !== 'function' || conn.canShareMacRoute() !== true) {
      return null;
    }
    const gate = Spaces.meshGate(() => this.hub.sessions.get(id), conn);
    if (!gate || !gate()) return null;
    const st = this.stream && this.stream.byId ? this.stream.byId.get(id) : null;
    if (!st || st.viewer !== true || st.viewerSocket !== ws || !st.dockAppsViewer) return null;
    if (typeof st._sharing === 'function' && !st._sharing()) return null;
    if (st.choice && st.choice.mode === 'none') return null;
    // The Apps row is for a Galaxy (Android) viewer, and only while this Mac still allows remote control:
    // a global share with Remote off is not remote control.
    if (session.peerOs !== P.OS.ANDROID) return null;
    const settings = this.getSettings ? this.getSettings() : null;
    if (!settings || !settings.sharing || settings.sharing.remote === false) return null;
    // The input grant and mapping this request was admitted on (a replaced grant is a new object).
    const grant = st.inputGrant;
    if (!grant || grant.socket !== ws) return null;
    const target = typeof st.inputTarget === 'function' ? st.inputTarget() : null;
    const mapping = mappingOf(target);
    if (!mapping) return null;
    if (!this.input || this.input.enabled() !== true) return null;
    if (this.kvm && this.kvm.mode !== 'home') return null;
    if (this._locked || this._hold) return null;
    if (!this.helper || !this.helper.running) return null;
    if (!this.permissionsOk()) return null;
    // The decoded picture of this capture.
    const view = st.viewedDisplay ? st.viewedDisplay() : null;
    if (!view || !view.session || !Number.isInteger(view.generation)) return null;
    if (!st.active || st.active.session !== view.session || st.active.socket !== ws) return null;
    if (!LIVE.has(st.view && st.view.status)) return null;
    // The Deck surface bound to this same phone, still the bound one (deck.hello made it).
    const surface = this.deck && this.deck.surface;
    if (!surface || typeof this.deck._surfaceGuard !== 'function' || !this.deck._surfaceGuard()()) return null;
    // Embedded media: the route and its TURN worker this connection was admitted on.
    const ice = conn.embeddedPeer ? conn.embeddedIce : null;
    if (conn.embeddedPeer && (!ice || typeof conn.embeddedMediaReady !== 'function' || conn.embeddedMediaReady() !== true)) return null;
    return {
      session, st, conn, ws, out, grant, ice, surface,
      capture: view.session, gen: view.generation,
      policy: st.policyEpoch || 0,
      pairId: session.pairId || '',
      epoch: session.outboundEpoch || 0,
      choice: choiceKey(st.choice),
      mapping,
      hold: this._holdEpoch,
      lock: this._lockEpoch,
    };
  }

  // Same exact objects and observed numbers, not merely the same booleans again.
  _same(a, b) {
    if (!a || !b) return a === b;
    return a.session === b.session && a.st === b.st && a.conn === b.conn && a.ws === b.ws &&
      a.out === b.out && a.grant === b.grant && a.ice === b.ice && a.surface === b.surface &&
      a.capture === b.capture && a.gen === b.gen && a.policy === b.policy && a.pairId === b.pairId &&
      a.choice === b.choice && a.mapping === b.mapping && a.hold === b.hold && a.lock === b.lock && a.epoch === b.epoch;
  }

  // Proactively retire a held snapshot once any lifetime fact moved (not on every stats tick).
  sync() {
    const id = this.id();
    const session = id ? this.hub.sessions.get(id) : null;
    const sock = session ? outboundOf(session) : null;
    const conn = sock ? Spaces.meshSource(session, sock) : null;
    const facts = conn ? this._facts(id, conn, sock) : null;
    if (this._same(this.held, facts)) return;
    this.held = facts;
    this.exchange.drop();
  }

  // This phone may be offered the row on its screen.state now.
  offered() {
    const id = this.id();
    const session = id ? this.hub.sessions.get(id) : null;
    const sock = session ? outboundOf(session) : null;
    const conn = sock ? Spaces.meshSource(session, sock) : null;
    return !!(conn && this._facts(id, conn, sock));
  }

  _ctx(from, source, ws) {
    const facts = this._facts(from, source, ws);
    if (!facts) return null;
    let fresh = null;
    const still = () => this._same(facts, this._facts(from, source, ws));
    return {
      still,
      session: () => facts.capture,
      viewGen: () => facts.gen,
      catalog: async () => {
        const c = await this.deck.appsCatalog();
        if (!c) throw new Error('no Deck surface');
        return c;
      },
      fresh: async () => (fresh = await this.deck.appsCatalog()),
      inPicker: async (key) => !!fresh && fresh.apps.some((a) => a.id === key),
      send: (msg) => { if (still()) facts.session.send(msg); },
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
