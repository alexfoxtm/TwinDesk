// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
'use strict';

const crypto = require('crypto');
const { Outbox } = require('./outbox.js');

// Send files waiting, for senders per device: one Outbox (its file), each entry for its own device.
class MeshOutbox {
  // hub (sessions, _connectedIds, selectedId); file; hours(); senderOf(id) → that device's sender (a
  // FileSend), or null: sendList(list, kind, batch, {cont, name}), sendBatch(paths, kind).
  constructor({ hub, file = null, hours, senderOf }) {
    Object.assign(this, { hub, senderOf });
    this.for = null; // the device the outbox acts for right now (with()), else the selected one
    this.outbox = new Outbox({ file, hours, peer: () => this.peer(this.for || hub.selectedId), send: (e) => this._send(e) });
  }

  peer(id) {
    const s = id ? this.hub.sessions.get(id) : null;
    return s && s.connected ? { id, name: s.displayName() } : null;
  }

  // A device, connected or not (what a cut-off batch is kept for).
  named(id) {
    const s = this.hub.sessions.get(id);
    return { id, name: s ? s.displayName() : '' };
  }

  with(id, fn) {
    const was = this.for;
    this.for = id;
    try { return fn(); } finally { this.for = was; }
  }

  // An entry, for the device it's for now (connected(), add(), resume()).
  _send(e) {
    const u = this.senderOf(this.for || this.hub.selectedId);
    if (!u) return false;
    return !!(e.list ? u.sendList(e.list, 'send', crypto.randomUUID(), { cont: e.cont, name: e.name }) : u.sendBatch(e.paths, 'send'));
  }

  // What waits for a device goes (it connected, or its sender was just made).
  connected(id) {
    this.with(id, () => this.outbox.connected());
  }

  // Paused files go on: to their own device, if it's connected (not to the selected one).
  resume(id) {
    const e = this.outbox.entries.find((x) => x.id === id);
    if (!e || !e.peer) return false;
    if (!this.with(e.peer, () => this.outbox.resume(id))) return false;
    for (const c of this.hub._connectedIds()) this.with(c, () => this.outbox.flush());
    return true;
  }

  // The outbox as one sender sees it: everything it adds or keeps is for its device.
  viewFor(id) {
    const box = this;
    const o = this.outbox;
    return {
      add: (paths) => box.with(id, () => o.add(paths)),
      keep: (list, k) => o.keep(list, { ...k, peer: (k && k.peer) || box.named(id) }),
      connected: () => box.connected(id),
      resume: (x) => box.resume(x),
      remove: (x) => o.remove(x),
      on: (event, fn) => o.on(event, fn),
      get view() { return o.view; },
      get last() { return o.last; },
    };
  }
}

module.exports = { MeshOutbox };
