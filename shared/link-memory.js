// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Per-route copies of the states a device announced, with exact active-socket binding when
// the owning hub supplies readSession. Teardown policies are kept by the route that sent them.
'use strict';

const { activeSocket, arrivalSocket } = require('./peerstate.js');

class LinkMemory {
  constructor(bus, types = [], readSession = null) {
    this.by = new Map();
    this.readSession = readSession;
    for (const t of types) {
      bus.on(t, (m, from, source, socket) => {
        if (!from || !m) return;
        let ws = null;
        if (readSession) {
          ws = activeSocket(readSession(from));
          if (!ws || (socket || arrivalSocket(source)) !== ws) return;
        }
        let entry = this.by.get(from);
        if (!entry || entry.ws !== ws) {
          entry = { ws, messages: new Map() };
          this.by.set(from, entry);
        }
        entry.messages.set(t, { ...m });
      });
    }
    bus.onPeer('closed', id => this.by.delete(id));
  }

  replay(id) {
    const entry = id && this.by.get(id);
    if (!entry) return [];
    if (this.readSession && entry.ws !== activeSocket(this.readSession(id))) {
      this.by.delete(id);
      return [];
    }
    return [...entry.messages.values()].filter(msg =>
      msg.t !== 'audio.policy' || !msg.accept || msg.meshLeave === true).map(msg => {
      const copy = { ...msg };
      delete copy.ask;
      return copy;
    });
  }
}

const fieldOf = msg => msg.t === 'chat.want' ? 'on' :
  /\.policy$/.test(msg.t) ? ('accept' in msg ? 'accept' : 'share' in msg ? 'share' : null) : null;

class Goodbyes {
  constructor() {
    this.id = null;
    this.on = new Map();
  }

  note(id, msg) {
    if (!id || !msg || typeof msg.t !== 'string') return;
    const field = fieldOf(msg);
    if (!field) return;
    if (id !== this.id) {
      this.id = id;
      this.on.clear();
    }
    if (msg[field] === true) this.on.set(msg.t, field);
    else this.on.delete(msg.t);
  }

  take(id) {
    if (!id || id !== this.id) return [];
    const out = [...this.on].map(([t, field]) => ({ t, [field]: false }));
    this.on.clear();
    this.id = null;
    return out;
  }

  forget(id) {
    if (id && id === this.id) {
      this.on.clear();
      this.id = null;
    }
  }
}

module.exports = { LinkMemory, Goodbyes };
