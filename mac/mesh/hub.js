// TwinDesk — Copyright (C) 2026 inukaasith, Erdoğan Yeşil. GPL-3.0, see LICENSE.
// The hub joins the link layer (server.js, pairing.js, links.js, session.js) to the mesh
// (shared/mesh.js), as docs/mesh.md describes. Port of windows/hub.js; plain Node: no Electron.
//
// Three views of the same connections:
//   mesh    every connected device (the Mesh registry) and the roster of direct links
//   bus     pooled features (clipboard, notifications): messages of ANY connected device, sends to any
//   facade  targeted features (files, screen, terminal, ...): the SELECTED device only. A route:
//           see Route below. The phone's own route (hub.route(...)) follows the phone instead.
//
// Selection: `selectedId` is a string (or null), `selected` is its Session (or null). Never mix them.
// The first device that connects while nothing is selected is selected; when the selected device
// drops, another connected one is picked. wantSelect(id) asks for that device when it connects,
// for 20 s, even if another is already selected. A reconnect the user did not click does not
// call it, so it does not take the selection. Every change of the selection tells the facade's
// listeners 'closed' and then, for the new device, 'client' with the device's view.
//
// The server and the host pairing may arrive later: attachHost(server, pairing).
//
// Events: 'change' (anything the UI shows), 'rtt' ({deviceId, rttMs}: a ping alone, no state
// change), 'selected' (id or null), 'peerAdded' (id), 'peerRemoved' (id).
'use strict';

const { EventEmitter } = require('events');
const P = require('../../shared/protocol.js');
const { Route, viewOf, outboundOf, ingressOf } = require('../../shared/hub-route.js');
const { Heard } = require('../../shared/peerstate.js');
const { Sessions } = require('./session.js');

const ROSTER = 'mesh.roster';
const WANT_SELECT_MS = 20 * 1000; // a clicked phone is still the one to select when it connects

function addTo(map, key, fn) {
  if (!map.has(key)) map.set(key, []);
  map.get(key).push(fn);
}

// Debug › Verbose log › bus (shared/applog.js v()): a message's type, sender and size, once per type and
// sender every 10 s (not every move: the log would be the moves).
const busSaid = new Map();
function busVerbose(s, msg) {
  const applog = require('../../shared/applog.js');
  if (!applog.verboseOn || (!applog.verboseOn('bus'))) return;
  const key = s.id + msg.t;
  const now = Date.now();
  if (now - (busSaid.get(key) || 0) < 10000) return;
  busSaid.set(key, now);
  let size = 0;
  try { size = JSON.stringify(msg).length; } catch (_) { /* not plain */ }
  applog.v('bus', `${s.displayName ? s.displayName() : s.id}: ${msg.t} (${size} bytes)`);
}

const FORGOTTEN = 'forgotten-mesh.json'; // the ids of the devices forgotten here, nothing else of them

class Hub extends EventEmitter {
  // device {id, name}; links: LinkManager (links.js); mesh: Mesh (shared/mesh.js), whose selfId is
  // device.id; server, pairing: optional here (attachHost() gives them later).
  constructor({ device, links, mesh, server = null, pairing = null }) {
    super();
    this.device = device;
    this.links = links;
    this.mesh = mesh;
    this.server = null;
    this.pairing = null;
    this.selectedId = null;
    this.pendingSelect = null; // { id, at } | null: the device a click asked to select when it connects
    this.sessions = new Sessions({ links });
    this.bus = this._makeBus();
    this._busHandlers = new Map(); // type -> [fn(msg, fromId, source)]
    this._peerHandlers = new Map(); // 'welcome' | 'closed' -> [fn(peerId, info)]
    this.forgotten = new Set(); // forgetPeer(): not listed as "via" until it connects again
    // … and never introduced again (autojoin.js, links.addGrant) until a person pairs it by code. Kept over
    // a restart, and not ended by its connecting: only a new pairing with it does (_pairedAgain).
    const saved = links.storage ? links.storage.read(FORGOTTEN, []) : [];
    this.keptOut = new Set(Array.isArray(saved) ? saved.filter((id) => typeof id === 'string' && id) : []);
    links.isForgotten = (id) => this.isForgotten(id);
    this.routes = [];
    this.heard = new Heard(); // each device's last audio/screen policy or state, bound to its live socket (peerstate.js)
    this._audioSticky = {};
    this._inputPeer = null; // the device using this Mac (setInputPeer), for the microphone
    this.facade = this.route(() => this.selectedId);
    this._addFacadeApi(this.facade);
    this._host = { on: false, error: '' };

    links.on('add', () => { this._pairedAgain(); this._change(); });
    links.on('remove', () => this._change());
    links.on('change', () => this._change());
    links.on('rtt', (link, rtt) => this._rtt(link && link.pairing ? link.pairing.macId : null, rtt)); // a guest link's pong

    this.sessions.on('session', (s) => this._attach(s));
    for (const s of this.sessions.list()) this._attach(s);
    if (server) this.attachHost(server, pairing);
    this._pairedAgain(); // paired by code in the one-to-one app meanwhile (store.js)
  }

  // The device the net hook serves (netlink.js: Bluetooth to Wi-Fi): the one main binds it to (netId),
  // else the selected one. Its messages go to netTap; files to it on any route wait in netHold.
  get netTarget() {
    return this.netId !== undefined ? this.netId : this.selectedId;
  }

  // A route for a feature: pick(hub) -> the device id it follows.
  // opts.remember: the state messages its features need again when it moves (shared/link-memory.js).
  route(pick, opts = {}) {
    const r = new Route(this, pick, opts);
    this.routes.push(r);
    r.refresh();
    return r;
  }

  // The phone's route: the connected phone, whichever computer is selected.
  phoneRoute() {
    return this.route((hub) => hub._connectedIdWhere((s) => P.isPhoneOs(s.peerOs)), { remember: ['hub.state', 'call.state'] }); // the phone's permissions, its call
  }

  // Sound and microphone: stay on the device of an active session until it ends (mesh #194).
  audioRoute() {
    if (!this._audioRoute) this._audioRoute = this.route((hub) => hub._pickAudioRoute(), { remember: ['audio.policy', 'mic.policy'] }); // whether that device takes our microphone
    return this._audioRoute;
  }

  // which: 'sound' | 'mic' — id while that feature's session is live, or null when it is not.
  setAudioSticky(which, id) {
    const next = id || null;
    if (next) this._audioSticky[which] = next;
    else delete this._audioSticky[which];
    if (this._audioRoute) this._audioRoute.refresh();
  }

  // The microphone's graph (docs/mesh-graph.md, step 3): one device, the one using this computer (the input
  // peer, from MeshShadow) before the selection; a live microphone stays where it is, unless follow is on
  // (audio.micFollow): then it stops there first ('mic-leave', shared/mic.js) and starts on the input peer.
  setInputPeer(id, follow = false) {
    const next = id || null;
    if ((this._inputPeer || null) === next && !!this._micFollow === follow) return;
    this._inputPeer = next;
    this._micFollow = follow;
    const live = this._audioSticky.mic;
    if (follow && live && live !== next && this._followPeer()) {
      this.emit('mic-leave', live);
    }
    if (this._audioRoute) this._audioRoute.refresh();
  }

  // The input peer when the microphone can go there: connected, and not a phone (its microphone has its own stack).
  _followPeer() {
    const p = this._inputPeer ? this.sessions.get(this._inputPeer) : null;
    return p && p.connected && !P.isPhoneOs(p.peerOs) ? p.id : null;
  }

  _pickAudioRoute() {
    for (const [which, id] of Object.entries(this._audioSticky)) {
      if (which === 'mic' && this._micFollow && this._followPeer()) continue; // follow: the input peer's, below
      const s = id ? this.sessions.get(id) : null;
      if (s && s.connected) return id;
    }
    const p = this._inputPeer ? this.sessions.get(this._inputPeer) : null;
    if (p && p.connected && !P.isPhoneOs(p.peerOs)) return p.id; // a phone's microphone has its own stack
    return this.selectedId;
  }

  // The server (server.js) and the host pairing (pairing.js) of this Mac. They may arrive after the
  // hub was made: the connected devices are bound to them at once.
  attachHost(server, pairing) {
    if (this.server || !server) return;
    this.server = server;
    this.pairing = pairing || null;
    this._host = { on: !!server.port, error: '' };
    server.on('listening', () => { this._host = { on: true, error: '' }; this._change(); });
    server.on('listenError', (err) => {
      this._host = {
        on: false,
        error: err.code === 'EADDRINUSE' ? 'Port ' + P.PORT + ' is in use (another copy of TwinDesk?)' : err.code || err.message,
      };
      this._change();
    });
    server.on('rtt', (ctx) => this._rtt(ctx.deviceId, ctx.rttMs));
    if (this.pairing) {
      this.pairing.on('change', () => { this._pairedAgain(); this._change(); });
      this.pairing.on('request', () => this._change());
    }
    this.links.hostPairing = pairing; // mutual pairs: a device that holds us as its host
    this.links.bindServer(server);
    this.sessions.attachServer(server); // new sessions are attached by the 'session' event
    if (this.selectedId) server.setPrimary(this.selectedId);
    this._change();
  }

  // The Session of the selected device (null: nothing selected).
  get selected() {
    return this.selectedId ? this.sessions.get(this.selectedId) : null;
  }

  // ---- connections ----

  start() {
    this.links.start();
  }

  // Pair with a computer (the guest side, as link.js). One pairing at a time.
  startPairing(target) {
    return this.links.startPairing(target);
  }

  confirmCode() {
    this.links.confirmCode();
  }

  // Cancels our pairing request, or refuses a pairing request from another device.
  cancelPair() {
    if (this.pairing && this.pairing.pending) this.pairing.respond(false);
    else this.links.cancelPair();
  }

  // Allow / deny a pairing request from another device (the host side).
  respondPair(allow) {
    if (this.pairing) this.pairing.respond(allow);
  }

  // Forget a device: its guest link (we dialled it) and its host entry (it dialled us), both.
  forgetPeer(id) {
    this.heard.forget(id);
    this._peerEvent('forgotten', id);
    this.forgotten.add(id);
    this._forgetPending(id);
    if (this.links.get(id)) this.links.forget(id);
    if (this.pairing && this.pairing.list().some((x) => x.id === id)) this.pairing.forget(id);
    this.keepOut(id); // last: while it is still paired here, _pairedAgain would let it in again
  }

  // The person forgot device `id`: other devices cannot introduce it here again. Not while a pairing with
  // it is left in the other direction: it is not out then.
  keepOut(id) {
    if (!id || this._isPaired(id) || this.keptOut.has(id)) return;
    this.keptOut.add(id);
    this._saveKeptOut();
  }

  isForgotten(id) {
    return this.keptOut.has(id);
  }

  _isPaired(id) {
    return !!this.links.get(id) || !!(this.pairing && this.pairing.list().some((x) => x.id === id));
  }

  // An introduction of a kept-out device is refused, so one that is paired here was paired by a person.
  _pairedAgain() {
    const back = [...this.keptOut].filter((id) => this._isPaired(id));
    if (!back.length) return;
    for (const id of back) this.keptOut.delete(id);
    this._saveKeptOut();
  }

  _saveKeptOut() {
    try {
      if (this.links.storage) this.links.storage.write(FORGOTTEN, [...this.keptOut]);
    } catch (e) {
      console.error('[hub] forgotten devices not saved:', e.message); // holds until a restart; the Forget goes on
    }
  }

  forgetGuest(id) {
    this.heard.forget(id);
    this._peerEvent('forgotten', id);
    this._forgetPending(id);
    if (this.pairing) this.pairing.forget(id);
    this.keepOut(id);
  }

  // The user clicked this device while it was still connecting. For 20 s, that id becomes
  // the selected device when it comes up, even if another device is selected now.
  wantSelect(id) {
    const sid = String(id || '');
    if (!sid) return;
    this.pendingSelect = { id: sid, at: Date.now() };
  }

  // Makes `id` the selected device. False when that device is not connected.
  select(id) {
    const s = id ? this.sessions.get(id) : null;
    if (!s || !s.connected) return false;
    if (this.pendingSelect && this.pendingSelect.id !== String(id)) this.pendingSelect = null;
    this._select(id);
    return true;
  }

  // Mark a link busy (driving, driven, or selected) on whichever end holds it: a host we dial is in
  // `links`, one that dials us is in `server`. A busy link pings every PING_MS; the others every
  // IDLE_PING_MS (docs/mesh.md "Keep-alive"). The Kvm calls this on every mode change.
  setBusy(id, flag) {
    if (!id) return;
    const f = flag == null ? null : !!flag; // null clears the flag
    this.links.setBusy(id, f);
    if (this.server) this.server.setBusy(id, f);
  }

  // ---- what the UI shows ----

  // Every paired device, connected or not. state: 'connected' | the guest link's state (connecting,
  // reconnecting, ...) | 'waiting' (a device that dials us and is not connected now).
  // direct: its direct links from its roster (null when connected but not known, or not connected).
  peers() {
    const ids = [];
    const add = (id) => {
      if (id && id !== this.device.id && !ids.includes(id)) ids.push(id);
    };
    const guests = this.pairing ? this.pairing.list() : [];
    for (const link of this.links.list()) if (link.pairing) add(link.pairing.macId);
    for (const g of guests) add(g.id);
    for (const s of this.sessions.list()) if (s.connected) add(s.id);

    const out = [];
    const indirect = new Map();
    if (this.mesh) for (const k of this.mesh.known()) if (!k.direct && !this.forgotten.has(k.id)) indirect.set(k.id, k);
    const viaNames = (k) => k.via.map((v) => (this.mesh.get(v) && this.mesh.get(v).name) || v);
    for (const id of ids) {
      const s = this.sessions.get(id);
      const up = !!s && s.connected;
      const link = this.links.get(id);
      const gp = link && link.pairing ? link.pairing : null;
      const host = guests.find((x) => x.id === id) || null;
      if (!up && !gp && !host) continue;
      out.push({
        id,
        name: up ? s.displayName() : (gp && gp.macName) || (host && host.name) || '',
        os: up ? s.peerOs : gp ? gp.os || P.OS.MAC : host && host.os ? host.os : P.OS.WIN,
        state: up ? 'connected' : link ? link.status.state : 'waiting',
        rtt: up ? s.status.rtt : null,
        address: up && s.hostUp ? s.ctx.address : gp ? gp.address : '',
        role: up ? s.role : gp ? 'host' : 'guest',
        selected: id === this.selectedId,
        connected: up,
        direct: up && this.mesh ? this.mesh.roster.direct(id) : null,
        ...(!up && !link && indirect.has(id) ? { state: 'via', via: viaNames(indirect.get(id)) } : {}),
      });
    }
    // Everyone else of the mesh: devices only a connected device reaches (their roster `members`).
    if (this.mesh) {
      const shown = new Set(out.map((x) => x.id));
      for (const k of this.mesh.known()) {
        if (k.direct || k.id === this.device.id || shown.has(k.id) || this.forgotten.has(k.id)) continue;
        const via = viaNames(k);
        out.push({
          id: k.id, name: k.name, os: k.os || P.OS.WIN, state: 'via', rtt: null, address: '', role: 'guest',
          selected: false, connected: false, direct: null, via,
        });
      }
    }
    return out;
  }

  // The old one-to-one state for the UI, for the selected device, plus `peers`. Never throws.
  snapshot() {
    try {
      return this._snapshot();
    } catch (e) {
      console.error('[hub] snapshot:', e.message);
      return { link: this._nothingLink(), pairing: null, paired: null, guests: [], session: null, host: { ...this._host }, peers: [] };
    }
  }

  _snapshot() {
    const s = this.selected;
    const g = s && s.link ? s.link.snapshot() : null;
    let link;
    if (s && s.linkUp) link = g ? g.link : this._nothingLink();
    else if (s && s.hostUp) link = { state: 'connected', rtt: s.ctx.rttMs, message: '', macName: s.ctx.name, address: s.ctx.address };
    else link = this._nothingLink();
    const req = this.pairing ? this.pairing.pendingView() : null;
    const ps = this.links.pairState();
    const pairing = req
      ? { phase: 'request', role: 'host', macName: req.name, os: req.os, code: req.code || '', allowed: req.allowed, address: '' }
      : ps ? { ...ps } : null;
    return {
      link,
      pairing,
      paired: g ? g.paired : null,
      guests: this.pairing ? this.pairing.list() : [],
      session: s ? { role: s.role, id: s.id, name: s.displayName(), os: s.peerOs } : null,
      host: { ...this._host },
      peers: this.peers(),
    };
  }

  // ---- internals: devices ----

  _attach(s) {
    s.tap((msg, source) => this._fromDevice(s, msg, source));
    s.onLife((up, replaced) => (up ? this._up(s) : this._down(s, replaced)));
    s.onState(() => this._stateOf(s));
    s.refresh(); // a device that is already connected comes up now
  }

  // A message of one device: roster messages are the mesh's, the rest goes to the bus (any device)
  // and to the route that follows this device. True keeps it away from the session's own handlers.
  // An arrival from session.js is { arrived, conn, ws }. conn is the guest link or host ctx
  // when that object is still the live session connection and still holds this socket — not a
  // session rebuilt from the device id. ws is the socket the callback passed, so a route does
  // not rebuild the view from whichever connection send() would use now. inject() has no source.
  _fromDevice(s, msg, source) {
    const arrived = !!(source && source.arrived === true);
    const conn = arrived && source.conn ? source.conn : null;
    const ws = arrived && source.ws && typeof source.ws === 'object' ? source.ws : null;
    if (msg.t === ROSTER) {
      if (this.mesh && conn && ws && ingressOf(s, ws) === ws && outboundOf(s) === ws
        && this.mesh.handle(s.id, msg)) this._change();
      return true;
    }
    busVerbose(s, msg); // Debug › Verbose log › bus
    // The net hook's device's messages reach it first (netlink.js: its net.* and file chunks).
    if (this.netTap && s.id === this.netTarget) this.netTap(msg);
    this.heard.note(s, msg, source);
    if (this.filesRelay?.receive(msg, s, conn, ws)) return true;
    const fns = this._busHandlers.get(msg.t);
    if (msg.t === 'mesh.ask') {
      if (!conn || !ws || ingressOf(s, ws) !== ws || outboundOf(s) !== ws) return true;
      if (!fns?.length) {
        if (s.peerOs === P.OS.IOS) this._sendComputers(s);
        return true;
      }
    }
    // Bus handlers see a message only with its live connection, or when nothing arrived
    // (inject). A released or replaced socket is not stamped onto the bus.
    // Desktop asks get the connection session.inbound() already bound for this delivery.
    const desktopRequest = msg.t === P.T.SCREEN_SPACE || msg.t === P.T.SCREEN_DESKTOPS;
    const busSource = desktopRequest ? s.inbound() : conn;
    let consumed = !!fns && (desktopRequest || !arrived || !!conn);
    if (consumed && (!desktopRequest || busSource)) {
      // One handler's bug never takes the session (and the others' handlers) with it: said, and on.
      for (const fn of fns) {
        try { fn(msg, s.id, arrived ? busSource : undefined, ws); } catch (e) { console.log(`[bus] ${msg.t} from ${s.id}: ${(e && e.stack) || e}`); }
      }
    }
    for (const r of this.routes) {
      // A route takes the message only when someone listens for it (as the Windows facade does).
      if (r.targetId !== s.id) continue;
      if (r.listenerCount(`t:${msg.t}`) > 0 || r.listenerCount('message') > 0) {
        if (arrived) r.deliver(msg, ws);
        else r.deliver(msg);
        consumed = true;
      }
    }
    // The socket arrived, but it is not this session's live connection. The route already
    // saw it (duplex: ingress is null). Session handlers must not treat it as this device.
    if (arrived && !conn) return true;
    return consumed;
  }

  // The paired iPad's Overview needs names and availability only.
  _sendComputers(phone) {
    const name = (value, fallback) => String(value || fallback).replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 64) || fallback;
    const desktops = new Set([P.OS.MAC, P.OS.WIN, P.OS.LINUX]);
    const peers = this.peers()
      .filter(p => desktops.has(p.os) && p.state !== 'via' && /^[A-Za-z0-9._:-]{1,64}$/.test(p.id))
      .sort((a, b) => Number(b.connected) - Number(a.connected) || a.name.localeCompare(b.name));
    const devices = [
      { id: this.device.id, name: name(this.device.name, 'Mac'), os: P.OS.MAC, self: true, online: true, on: true },
      ...peers.slice(0, 31).map(p => ({ id: p.id, name: name(p.name, p.id), os: p.os, online: p.connected, on: true })),
    ];
    phone.send({ t: 'mesh.view', devices });
  }

  _up(s) {
    this.forgotten.delete(s.id);
    if (this.mesh) this.mesh.addPeer({ id: s.id, name: s.displayName(), os: s.peerOs, send: (m) => s.send(m), mesh: s.meshCapable });
    this._rosterAll();
    this._peerEvent('welcome', s.id, this._welcomeInfo(s));
    const wanted = this._pendingHit(s.id);
    if (wanted) this.pendingSelect = null;
    if (this.selectedId === null || wanted) this._select(s.id);
    this._refreshRoutes();
    this.emit('peerAdded', s.id);
    this._change();
  }

  // replaced: the device got a new socket, so it is down and up again at once. Its selection stays.
  _down(s, replaced = false) {
    this.heard.forget(s.id); // its next session announces fresh state
    if (this.mesh) this.mesh.removePeer(s.id);
    this._rosterAll();
    this._peerEvent('closed', s.id, {});
    if (replaced) {
      // The new socket comes up right after (_up): the features see closed, then client, at once.
      for (const r of this.routes) r.drop(s.id);
    } else {
      if (this.selectedId === s.id) this._select(this._pickConnected());
      this._refreshRoutes();
    }
    this.emit('peerRemoved', s.id);
    this._change();
  }

  _stateOf(s) {
    this.heard.sync(s); // evict remembered state if the active primary socket changed (e.g. resume)
    const e = this.mesh && this.mesh.get(s.id);
    if (e) {
      e.mesh = s.meshCapable;
      e.name = s.displayName();
    }
    const tr = s.transport; // onto Bluetooth or back: the device's features hear 'transport'
    if (tr !== s.lastTransport) {
      s.lastTransport = tr;
      this._peerEvent('transport', s.id, {});
      for (const r of this.routes) if (r.targetId === s.id) r.emit('transport', {});
    }
    this._refreshRoutes();
    this._change();
  }

  _refreshRoutes() {
    for (const r of this.routes) r.refresh();
  }

  // Our direct links to every mesh-capable device, after any change of them.
  _rosterAll() {
    if (!this.mesh) return;
    const msg = this.mesh.rosterMessage();
    for (const s of this.sessions.list()) if (s.connected && s.meshCapable) s.send(msg);
  }

  _pickConnected() {
    const s = this.sessions.list().find((x) => x.connected);
    return s ? s.id : null;
  }

  _connectedIdWhere(pred) {
    const s = this.sessions.list().find((x) => x.connected && pred(x));
    return s ? s.id : null;
  }

  _connectedIds() {
    return this.sessions.list().filter((s) => s.connected).map((s) => s.id);
  }

  _welcomeInfo(s) {
    if (s.linkUp) return { macId: s.id, macName: s.link.pairing ? s.link.pairing.macName : s.name, os: s.peerOs };
    return { macId: s.ctx.deviceId, macName: s.ctx.name, os: s.ctx.os || P.OS.MAC };
  }

  // ---- internals: selection ----

  // True when a click asked for this id and the ask is still inside 20 s. A stale ask is dropped.
  _pendingHit(id) {
    const p = this.pendingSelect;
    if (!p || p.id !== String(id)) return false;
    if (Date.now() - p.at > WANT_SELECT_MS) {
      this.pendingSelect = null;
      return false;
    }
    return true;
  }

  _forgetPending(id) {
    if (this.pendingSelect && this.pendingSelect.id === String(id)) this.pendingSelect = null;
  }

  _select(id) {
    const next = id || null;
    if (next === this.selectedId) return;
    this.selectedId = next;
    if (this.server) this.server.setPrimary(next);
    this._refreshRoutes();
    this.emit('selected', next);
    this._change();
  }

  _peerEvent(type, id, info) {
    const fns = this._peerHandlers.get(type);
    if (fns) for (const fn of fns) fn(id, info);
  }

  _nothingState() {
    return (this.pairing && this.pairing.list().length) || this.links.list().length ? 'connecting' : 'not_paired';
  }

  _nothingLink() {
    return { state: this._nothingState(), rtt: null, message: '', macName: '', address: '' };
  }

  _change() {
    this.emit('change');
  }

  // A ping time changed (a server ctx or a guest link's pong). The routes that follow that device
  // hear it, and 'rtt' carries the numbers alone: main sends them without rebuilding or cloning
  // the state or re-rendering the page (mac/rtt-send.js, P2 of the performance audit).
  _rtt(id, rtt) {
    if (!id) return;
    if (process.env.MACSHARE_DEBUG_STATS) console.log(`[rtt] ${id} ${rtt} ms`);
    for (const r of this.routes) r.rtt(id);
    this.emit('rtt', { deviceId: id, rttMs: rtt });
  }

  // A message as if device `id` had sent it (a phone's copy that scrcpy reported for it).
  receive(id, msg) {
    const s = id ? this.sessions.get(id) : null;
    if (s && s.connected) this._fromDevice(s, msg);
  }

  _makeBus() {
    return {
      on: (type, fn) => addTo(this._busHandlers, type, fn),
      onPeer: (event, fn) => addTo(this._peerHandlers, event, fn),
      send: (peerId, msg) => {
        const s = this.sessions.get(peerId);
        return !!s && s.connected && s.send(msg) === true;
      },
      replySocket: (peerId) => this.sessions.get(peerId)?.outbound() || null,
      selectedId: () => this.selectedId,
      connectedIds: () => this._connectedIds(),
    };
  }

  // The facade's extra API, the one the Mac's control code has always used on `link`.
  _addFacadeApi(f) {
    const hub = this;
    Object.assign(f, {
      snapshot: () => hub.snapshot(),
      start: () => hub.start(),
      startPairing: (target) => hub.startPairing(target),
      confirmCode: () => hub.confirmCode(),
      cancelPair: () => hub.cancelPair(),
      forget: () => {
        if (hub.selectedId) hub.forgetPeer(hub.selectedId);
      },
      respondPair: (allow) => hub.respondPair(allow),
      forgetGuest: (id) => hub.forgetGuest(id),
    });
    Object.defineProperties(f, {
      status: {
        get() {
          const s = hub.selected;
          return s ? s.status : { state: hub._nothingState(), rtt: null, message: '' };
        },
      },
      lastRx: { get() { const s = hub.selected; return s ? s.lastRx : 0; } },
      bufferedAmount: { get() { const s = hub.selected; return s ? s.bufferedAmount : 0; } },
      hosting: { get() { const s = hub.selected; return !!s && s.hostUp && !s.linkUp; } },
      peerOs: { get() { const s = hub.selected; return s ? s.peerOs : P.OS.MAC; } },
      server: { get() { return hub.server; } },
    });
  }
}

module.exports = { Hub, Route, viewOf }; // Route, viewOf: shared/hub-route.js
