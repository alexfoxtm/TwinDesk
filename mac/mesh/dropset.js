// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Files received in the Mac's Multi-device: one Drop (../drop.js, its DragIn with it) per connected
// device, on a peer bound to that device (ScopedPeer, as streams.js and audioset.js), the Mac's side
// of shared/files-mesh.js.
//
// On the facade peer Drop heard only the selected device: a drag, a Send files batch or a paste from the
// computer driving this Mac was dropped unless it was the selected one too, and its answers went to the
// selected device. Here each device's offers, pieces and cancels reach its own Drop, which answers it.
//
// The set is also the single `drop` the rest of the app grew up with: what the pointer does (armDrag,
// release, dragIn.onDriven) goes to the device driving us, else to all; cancelDrag and dragIn.cancel to
// all; a paste we asked for (expectBatch) to the selected device; Recent is one list for every device;
// view merges them. Events: 'change', 'batch' (with `from`: the device it came from), 'batchStopped'
// (with `from`), and 'backup' (Photo backup's file, passed on exactly as its Drop emitted it, only from
// the Drop it was registered on while that phone's connection is the one that asked).
'use strict';

const { EventEmitter } = require('events');
const P = require('../../shared/protocol.js');
const { ScopedPhonePeer: ScopedPeer } = require('./phones.js');
const { connectionOf } = require('../../shared/asked-send.js');

class DropSet extends EventEmitter {
  // hub: hub.js; server: the Server; make(peer, id) -> Drop; partner() -> the device driving this Mac, or null.
  constructor({ hub, server, make, partner = () => null }) {
    super();
    Object.assign(this, { hub, server, make, partner });
    this.byId = new Map(); // device id -> Drop
    this.recent = []; // Recent: every device's, newest first (each Drop adds to this one list)
    this.backups = new Map(); // batch -> {deviceId, conn, drop}: Photo backup's file, on the phone that asked
    this.isDriven = () => false;
    this.dragIn = this._dragFacade();
    hub.bus.onPeer('welcome', (id) => this._ensure(id));
    hub.bus.onPeer('closed', (id) => this._backupGone(id));
    hub.bus.onPeer('forgotten', (id) => this._backupGone(id));
    for (const s of hub.sessions.list()) if (s.connected) this._ensure(s.id);
  }

  // Kept when the device goes: its peer is bound to its id and hears it again when it's back.
  _ensure(id) {
    if (!id || this.byId.has(id)) return;
    const peer = new ScopedPeer(this.hub, this.server, null);
    const d = this.make(peer, id);
    d.recent = this.recent;
    d.dragIn.isDriven = () => this.isDriven();
    d.on('change', () => this.emit('change'));
    d.on('pasteRouteChanged', () => this.emit('pasteRouteChanged'));
    d.on('batch', (b) => this.emit('batch', { ...b, from: id }));
    d.on('batchStopped', (b) => {
      this._backupStopped(d, b);
      this.emit('batchStopped', { ...b, from: id });
    });
    // Photo backup's one file: only the registered Drop's completion, while the phone's
    // connection is still the one it asked over, goes on (as the Drop emitted it).
    d.on('backup', (b) => this._backupDone(id, d, b));
    this.byId.set(id, d);
    peer.bind(id);
  }

  get units() {
    return [...this.byId.values()];
  }

  // The device driving us when it has a Drop, else every one (each does nothing without its own drag).
  _pointer() {
    const d = this.byId.get(this.partner());
    return d ? [d] : this.units;
  }

  armDrag() { for (const d of this._pointer()) d.armDrag(); }
  release() { return Promise.all(this._pointer().map((d) => d.release())); }
  cancelDrag() { for (const d of this.units) d.cancelDrag(); }
  // A paste or a file we asked the selected device for (the phone's Save as a document).
  expectBatch(...args) { const d = this.byId.get(this.hub.selectedId); if (d) d.expectBatch(...args); }
  // Photo backup's one file, registered only on the Drop of the phone that asked, for the exact
  // authenticated connection it asked over: route {deviceId, conn}, as connectionOf() gives.
  // Without a live route nothing is registered (no unowned fallback), and a child that refuses
  // the batch leaves no registration here either.
  expectBackup(batch, dir, route) {
    if (typeof batch !== 'string' || !batch || this.backups.has(batch)) return false;
    const d = this._backupUnit(route);
    if (!d) return false;
    if (d.expectBackup(batch, dir, { deviceId: route.deviceId, conn: route.conn }) === false) return false;
    this.backups.set(batch, { deviceId: route.deviceId, conn: route.conn, drop: d });
    return true;
  }

  // The Drop of the requesting phone, when that phone is connected and its current
  // authenticated connection is the one the request names.
  _backupUnit(route) {
    const deviceId = route && route.deviceId;
    const conn = route && route.conn;
    if (typeof deviceId !== 'string' || !deviceId || !conn) return null;
    const d = this.byId.get(deviceId);
    const ctx = d && d.server && d.server.current;
    if (!ctx || !P.isPhoneOs(ctx.os)) return null;
    const current = connectionOf(ctx);
    return current && current.conn === conn && current.deviceId === deviceId ? d : null;
  }

  _backupLive(p) {
    const current = connectionOf(p.drop.server && p.drop.server.current);
    return this.byId.get(p.deviceId) === p.drop && !!current
      && current.conn === p.conn && current.deviceId === p.deviceId;
  }

  // One completion, from the registered Drop only, while its connection is still live: the
  // batch retires either way, so a second or a late one goes nowhere.
  _backupDone(id, d, b) {
    const batch = b && b.batch;
    const p = typeof batch === 'string' ? this.backups.get(batch) : null;
    if (!p || p.deviceId !== id || p.drop !== d) return;
    this.backups.delete(batch);
    if (this._backupLive(p)) this.emit('backup', b);
  }

  // The batch stopped (whole-batch cancel or route loss): its wait retires.
  _backupStopped(d, b) {
    const p = b && typeof b.batch === 'string' ? this.backups.get(b.batch) : null;
    if (p && p.drop === d) this.backups.delete(b.batch);
  }

  // Photo backup took its request back. With a batch: that registration, and the batch on every
  // child (a UUID, so this also covers an entry already retired by a close or forget). Without:
  // only the registrations this facade made, each on its own Drop.
  withdrawBackup(batch) {
    const own = batch === undefined ? [...this.backups.keys()] : [batch];
    for (const b of own) {
      const p = this.backups.get(b);
      this.backups.delete(b);
      for (const d of batch === undefined ? (p ? [p.drop] : []) : this.units) {
        try { d.withdrawBackup?.(b); } catch (e) { console.error(`[drop] withdraw: ${e.message}`); }
      }
    }
  }

  // The phone left or was forgotten: its registrations retire, and its Drop's are withdrawn too.
  _backupGone(id) {
    for (const [batch, p] of this.backups) {
      if (p.deviceId !== id) continue;
      this.backups.delete(batch);
      try { p.drop.withdrawBackup?.(batch); } catch (e) { console.error(`[drop] withdraw: ${e.message}`); }
    }
  }

  busy() { return this.units.some((d) => d.busy()); }
  // Photos › Save / Files › Save (#239): each Drop takes it only from that phone's session.
  allowAsked(...args) { for (const d of this.units) d.allowAsked(...args); }
  clearAsked() { for (const d of this.units) d.clearAsked(); }

  get cfg() {
    return this.units[0]?.cfg || {};
  }

  checkPhotoSave() {
    for (const d of this.units) d.checkPhotoSave();
  }

  savePhotoAs(opts) {
    const route = opts?.route;
    const d = this.byId.get(route?.deviceId);
    if (!d || !route.conn || typeof opts.live !== 'function') return false;
    const { deviceId, conn } = route;
    const authorized = opts.live;
    const live = () => {
      const current = connectionOf(d.server.current);
      return this.byId.get(deviceId) === d && current?.conn === conn
        && current.deviceId === deviceId && authorized();
    };
    if (!live()) return false;
    return d.savePhotoAs({ ...opts, live });
  }

  clearRecent() {
    this.recent.length = 0;
    this.emit('change');
  }

  reveal(index) {
    const d = this.units[0];
    if (d) d.reveal(index); // the one Recent list: any Drop finds the item
  }

  _dragFacade() {
    const set = this;
    return {
      onDriven: () => { for (const d of set._pointer()) d.dragIn.onDriven(); },
      cancel: () => { for (const d of set.units) d.dragIn.cancel(); },
      get dragging() { return set.units.some((d) => d.dragIn.dragging); },
      set isDriven(fn) { set.isDriven = fn; },
      get isDriven() { return set.isDriven; },
    };
  }

  get view() {
    const views = this.units.map((d) => d.view);
    const receiving = views.flatMap((v) => v.receiving).slice(0, 5);
    return {
      receiving,
      receivingMore: views.reduce((n, v) => n + v.receivingMore, 0) + Math.max(0, views.reduce((n, v) => n + v.receiving.length, 0) - receiving.length),
      inBatches: views.flatMap((v) => v.inBatches),
      recent: this.recent,
      defaultFolder: views.length ? views[0].defaultFolder : require('path').join(require('os').homedir(), 'Downloads'),
    };
  }
}

module.exports = { DropSet };
