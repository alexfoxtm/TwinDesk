// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/cam-multi.js only takes a camera message from the socket send() writes to that device: a
// live outbound socket delivers, a carried socket that is not the outbound one does not, and a
// message with no ws at all (inject) still delivers. A fake hub and bus, a stand-in CamShare.
// Run: node shared/test/cam-multi-socket.test.js
'use strict';

const assert = require('assert');
const { EventEmitter } = require('events');
const P = require('../protocol.js');
const { outboundOf } = require('../hub-route.js');
const { CamMulti } = require('../cam-multi.js');

const T = P.T;
const TYPES = [T.CAM_POLICY, T.CAM_OPEN, T.CAM_CLOSE, T.CAM_ANSWER, T.CAM_OFFER, T.CAM_ICE, T.CAM_STATE];

// CamShare's outline (no Electron): the share, who may see it, its sender and viewer, the policy it hears.
class FakeCam {
  constructor(o) {
    Object.assign(this, o);
    this.peerShares = false;
    this.sender = null;
    this.viewer = null;
    this.link.on(T.CAM_POLICY, (m) => { this.peerShares = !!m && m.share === true; this.onChange(); });
    this.link.on(T.CAM_OPEN, () => {
      if (!this.share || !this.allows(this.current())) return this.link.send({ t: T.CAM_STATE, status: 'refused' });
      this.sender = { status: 'live' };
      this.onChange();
    });
  }
  get share() { return this.cfg().share === true; }
  allows(id) { const to = this.cfg().shareTo; return !Array.isArray(to) || to.includes(id); }
  sendPolicy() { if (this.link.connected()) this.link.send({ t: T.CAM_POLICY, share: this.share }); }
  async setShare(on) { this.cfg().share = !!on; }
  setShareTo(v) { this.cfg().shareTo = v; }
  setDevice() {}
  listDevices() {}
  stopSending() {}
  view() {}
  closeView() {}
  get state() { return { share: this.share, ble: false, peerShares: this.peerShares }; }
}

// The bus the hub hands out: handlers by type, peer events, the connected ids, a send.
class FakeBus extends EventEmitter {
  constructor(ids) {
    super();
    this.ids = ids;
    this.peerHandlers = new Map();
  }
  onPeer(event, fn) {
    if (!this.peerHandlers.has(event)) this.peerHandlers.set(event, []);
    this.peerHandlers.get(event).push(fn);
  }
  connectedIds() { return this.ids; }
  send() { return true; }
}

function main() {
  const live = { readyState: 1 }; // WebSocket.OPEN: the socket send() writes
  const other = { readyState: 1 }; // open too, but carried by a different arrival
  const session = {
    id: 'peer-b',
    connected: true,
    peerOs: P.OS.MAC,
    transport: 'lan',
    outbound: () => live,
    displayName: () => 'B',
  };
  assert.strictEqual(outboundOf(session), live, 'the outbound socket is the live one');

  const bus = new FakeBus([session.id]);
  const hub = { bus, sessions: new Map([[session.id, session]]) };
  const cfg = { on: true, share: true, shareTo: [], from: '' };
  const cm = new CamMulti({ hub, CamShare: FakeCam, cfg: () => cfg, save: () => {}, popup: () => {}, onChange: () => {}, log: () => {} });

  // Count what _deliver hands to the device's handlers, one type at a time.
  const entry = cm.shares.get(session.id);
  assert.ok(entry, 'the connected device has a share');
  const heard = new Map();
  for (const t of TYPES) {
    heard.set(t, 0);
    entry.handlers.set(t, [() => heard.set(t, heard.get(t) + 1)]);
  }

  for (const t of TYPES) {
    const m = { t };
    bus.emit(t, m, session.id, session, live); // the live outbound socket
    bus.emit(t, m, session.id, undefined, undefined); // no ws (inject)
    bus.emit(t, m, session.id, session, other); // a different carried ws
    assert.strictEqual(heard.get(t), 2, `${t}: live and missing ws deliver, a different ws does not`);
  }
  console.log('passed: camera messages only from the live outbound socket, and always when no ws is carried');
}

try {
  main();
} catch (e) {
  console.error(e);
  process.exit(1);
}
