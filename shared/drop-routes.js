// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Drop endpoint advertisements between computers under the mesh's trusted-introducer policy.
// Each snapshot belongs to its authenticated current socket and replaces the previous snapshot.
'use strict';

const ROUTES = 'drop.routes';
const MAX_PATH = 6;
const MAX_ROUTES = 64;
const isId = id => typeof id === 'string' && /^[A-Za-z0-9_.:-]{1,64}$/.test(id);
const SYSTEMS = new Set(['mac', 'win', 'linux', 'android', 'ios']);
const canHost = os => os === 'mac' || os === 'win' || os === 'linux';
const live = ws => !!ws && ws.readyState === 1 && !ws.released && !ws.detached;
const label = name => typeof name === 'string' && name.length > 0 && name.length <= 64
  && name.trim() === name && !/[\u0000-\u001f\u007f]/.test(name);
const rank = (a, b) => a.path.length - b.path.length || JSON.stringify(a.path).localeCompare(JSON.stringify(b.path));
const copy = entry => ({ ...entry, path: [...entry.path] });

class DropRoutes {
  constructor({ selfId, name, os, neighbors, identity, socket, enabled = () => true,
    send, onChange = () => {}, allowed = () => true }) {
    if (!isId(selfId) || !canHost(os)) throw new Error('Drop routes need a computer identity');
    Object.assign(this, { selfId, name, os, neighbors, identity, socket, enabled, send, onChange, allowed });
    this.received = new Map(); // neighbor -> { socket, routes }
    this.sent = new Map(); // neighbor -> { socket, key }
    this.selected = new Map();
    this.selectionKey = '[]';
    this.syncing = false;
    this.again = false;
  }

  _direct() {
    const result = new Map();
    for (const id of [...this.neighbors()].slice(0, MAX_ROUTES)) {
      if (!isId(id) || id === this.selfId || !this.allowed(id)) continue;
      const peer = this.identity(id);
      const ws = this.socket(id);
      if (peer && SYSTEMS.has(peer.os) && live(ws)) {
        result.set(id, { id, name: label(peer.name) ? peer.name : id, os: peer.os, socket: ws });
      }
    }
    return result;
  }

  _valid(entry, from) {
    if (!entry || typeof entry !== 'object' || !isId(entry.id) || !label(entry.name)
      || !SYSTEMS.has(entry.os) || !Array.isArray(entry.path) || !entry.path.length
      || entry.path.length > MAX_PATH || entry.path[0] !== from
      || new Set(entry.path).size !== entry.path.length
      || entry.path.some(id => !isId(id) || id === this.selfId || !this.allowed(id))
      || !this.allowed(entry.id)) return false;
    // A desktop owns itself. A phone is owned by the final computer on its advertised path.
    if (canHost(entry.os) ? entry.id !== entry.path.at(-1) : entry.path.includes(entry.id)) return false;
    return entry.id !== this.selfId;
  }

  _available(direct) {
    const available = new Map();
    if (!this.enabled()) return available;
    for (const [from, snapshot] of this.received) {
      const peer = direct.get(from);
      if (!peer || !canHost(peer.os) || snapshot.socket !== peer.socket) continue;
      for (const route of snapshot.routes) {
        if (direct.has(route.id) || !this._valid(route, from)) continue;
        const entry = { ...route, next: from };
        const old = available.get(entry.id);
        if (!old || rank(entry, old) < 0) available.set(entry.id, entry);
      }
    }
    return new Map([...available].sort(([a], [b]) => a.localeCompare(b)).slice(0, MAX_ROUTES));
  }

  _snapshot(to, direct, selected) {
    if (!this.enabled()) return [];
    const ownName = typeof this.name === 'function' ? this.name() : this.name;
    const routes = [{ id: this.selfId, name: label(ownName) ? ownName : this.selfId, os: this.os, path: [this.selfId] }];
    for (const peer of [...direct.values()].sort((a, b) => a.id.localeCompare(b.id))) {
      if (peer.id === to) continue;
      routes.push({
        id: peer.id, name: peer.name, os: peer.os,
        path: canHost(peer.os) ? [this.selfId, peer.id] : [this.selfId],
      });
    }
    for (const entry of selected.values()) {
      if (entry.next === to || entry.path.includes(to) || entry.path.length >= MAX_PATH) continue;
      routes.push({ id: entry.id, name: entry.name, os: entry.os, path: [this.selfId, ...entry.path] });
    }
    return routes.slice(0, MAX_ROUTES);
  }

  sync() {
    if (this.syncing) { this.again = true; return; }
    this.syncing = true;
    try {
      do {
        this.again = false;
        const direct = this._direct();
        for (const [id, snapshot] of this.received) {
          const peer = direct.get(id);
          if (!this.enabled() || !peer || !canHost(peer.os) || peer.socket !== snapshot.socket) this.received.delete(id);
        }
        for (const [id, snapshot] of this.sent) {
          const peer = direct.get(id);
          if (!peer || !canHost(peer.os) || peer.socket !== snapshot.socket) this.sent.delete(id);
        }
        this.selected = this._available(direct);
        const key = JSON.stringify([...this.selected.values()]);
        if (key !== this.selectionKey) {
          this.selectionKey = key;
          this.onChange();
        }
        for (const peer of direct.values()) {
          if (!canHost(peer.os)) continue;
          const routes = this._snapshot(peer.id, direct, this.selected);
          const key = JSON.stringify(routes);
          const old = this.sent.get(peer.id);
          if (old?.socket === peer.socket && old.key === key) continue;
          const record = { socket: peer.socket, key };
          this.sent.set(peer.id, record); // set before send, which may synchronously trigger another sync
          if (this.send(peer.id, { t: ROUTES, routes }) === false && this.sent.get(peer.id) === record) this.sent.delete(peer.id);
        }
      } while (this.again);
    } finally {
      this.syncing = false;
    }
  }

  receive(message, from, ws) {
    const direct = this._direct();
    const peer = direct.get(from);
    if (!this.enabled() || !peer || !canHost(peer.os) || peer.socket !== ws || !live(ws)
      || message?.t !== ROUTES || !Array.isArray(message.routes) || message.routes.length > MAX_ROUTES) return false;
    const routes = [];
    const ids = new Set();
    for (const entry of message.routes) {
      // Retain valid alternatives to a direct link so losing it does not require a new snapshot.
      if (entry?.id === this.selfId || !this.allowed(entry?.id)
        || (Array.isArray(entry?.path) && entry.path.length <= MAX_PATH && entry.path.some(id => !this.allowed(id)))) continue;
      if (!this._valid(entry, from) || ids.has(entry.id)) return false;
      ids.add(entry.id);
      routes.push({ id: entry.id, name: entry.name, os: entry.os, path: [...entry.path] });
    }
    const previous = this.received.get(from);
    this.received.set(from, { socket: ws, routes });
    // Reply once after a neighbor enables Drop again on a socket it kept open.
    if (routes.length && (previous?.socket !== ws || !previous.routes.length)) this.sent.delete(from);
    this.sync();
    return true;
  }

  lookup(id, from) {
    const direct = this._direct();
    if (!this.enabled() || id === this.selfId || direct.has(id) || !this.allowed(id)) return null;
    if (from !== undefined) {
      const peer = direct.get(from);
      const snapshot = this.received.get(from);
      if (!peer || !canHost(peer.os) || snapshot?.socket !== peer.socket) return null;
      const route = snapshot.routes.find(entry => entry.id === id);
      return route && this._valid(route, from) ? copy({ ...route, next: from }) : null;
    }
    const entry = this._available(direct).get(id);
    return entry ? copy(entry) : null;
  }

  entries() {
    return [...this._available(this._direct()).values()].map(copy);
  }

  clear() {
    this.received.clear();
    this.sync();
  }
}

module.exports = { DropRoutes, ROUTES, MAX_PATH, MAX_ROUTES };
