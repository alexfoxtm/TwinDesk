// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Files received in Multi-device (Windows and Linux): one FileRecv and one DragRecv (windows|linux/
// filerecv.js, dragrecv.js) per connected device, on a link scoped to it (hub.scoped(id)), as the
// screen and sound sets have (shared/pcscreen-set.js, shared/sound-mesh.js).
//
// On the facade they heard only the selected device: a drag, a Send files batch or a paste from the
// computer driving this one was dropped unless it was the selected one too, which on the driven side
// it isn't (crossing selects on the driver only), and every answer went to the selected device. Here
// each device's offers, pieces and cancels reach its own receivers and their answers go back to it.
//
// The set is also the single receiver the rest of the app grew up with (fileRecv, dragRecv): what
// the pointer does (onRelease, onHome, dragging, cancel) goes to the device driving us, else to all;
// a paste we asked for (expectBatch, startPaste) to the selected device, whom fileclip.js asked; askedSends and
// clearing `last` to all; view() and `last` are the newest. Photo backup's file (expectBackup) is
// registered only on the phone that asked, over the connection it names. The callbacks (onBatch,
// onBatchProgress, onBackupProgress, onPasted) get the batch with `from`: the device it came from.
'use strict';

// The socket a scoped link sends on now. Windows' and Direct's links name it outbound();
// Linux Mesh's names the authenticated physical socket screenSocket().
function linkSocket(link) {
  if (!link) return null;
  if (typeof link.outbound === 'function') return link.outbound();
  if (typeof link.screenSocket === 'function') return link.screenSocket();
  return null;
}

class FilesSet {
  // hub: hub.js (scoped, on 'peerAdded', _connectedIds, selectedId); make(link, id) -> {fileRecv, dragRecv}
  // partner() -> the device driving this computer, or null.
  constructor({ hub, make, partner = () => null }) {
    Object.assign(this, { hub, make, partner });
    this.byId = new Map(); // device id -> {fileRecv, dragRecv}
    this.backups = new Map(); // batch -> {deviceId, conn, unit}: Photo backup's file, on the phone that asked
    this.cb = { onBatch: null, onBatchStopped: null, onBatchProgress: null, onBackup: null, onBackupProgress: null, onPasted: null };
    hub.on('peerAdded', (id) => this._ensure(id));
    hub.on('peerRemoved', (id) => this._backupGone(id)); // a phone that left: its registrations retire
    for (const id of hub._connectedIds()) this._ensure(id);
    this.fileRecv = this._fileFacade();
    this.dragRecv = this._dragFacade();
  }

  // Kept when the device goes: the scoped link is bound to its id and hears it again when it's back.
  _ensure(id) {
    if (!id || this.byId.has(id)) return;
    const u = this.make(this.hub.scoped(id), id);
    // A paste Windows copies itself (dragrecv.js) skips filerecv.js: the same device's.
    if (u.dragRecv._pasteOf) u.fileRecv.claims = (m) => u.dragRecv._pasteOf(m);
    const tag = (fn) => (b) => this.cb[fn] && this.cb[fn](b && typeof b === 'object' ? Object.assign(b, { from: id }) : b);
    u.fileRecv.onBatch = tag('onBatch');
    u.fileRecv.onBatchStopped = (b) => { this._backupStopped(u, b); this.cb.onBatchStopped && this.cb.onBatchStopped(Object.assign(b, { from: id })); };
    u.fileRecv.onBatchProgress = tag('onBatchProgress');
    u.dragRecv.onPasted = tag('onPasted');
    u.fileRecv.onBackup = (b) => this._backupDone(u, b); // Photo backup's file, from the phone that asked
    u.fileRecv.onBackupProgress = (b) => this._backupProgress(u, b); // its bytes, its own slot
    this.byId.set(id, u);
  }

  get units() {
    return [...this.byId.values()];
  }

  // Photo backup's one file, registered only on the receiver of the phone that asked, for the
  // exact authenticated connection it asked over: route {deviceId, conn}, as connectionOf gives it.
  // Without a live route nothing is registered (no unowned fallback), and no receiver takes it.
  _expectBackup(batch, dir, route) {
    if (typeof batch !== 'string' || !batch) return false;
    const u = this._backupUnit(route);
    if (!u) return false;
    this.backups.set(batch, { deviceId: route.deviceId, conn: route.conn, unit: u });
    u.fileRecv.expectBackup(batch, dir, route);
    return true;
  }

  // The receiver of the requesting phone, when that phone is connected and its current
  // authenticated connection is the one the request names.
  _backupUnit(route) {
    const deviceId = route && route.deviceId;
    const conn = route && route.conn;
    if (typeof deviceId !== 'string' || !deviceId || !conn) return null;
    const u = this.byId.get(deviceId);
    const link = u && u.fileRecv.link;
    return link && linkSocket(link) === conn ? u : null;
  }

  _backupLive(p) {
    const link = p.unit.fileRecv.link;
    return this.byId.get(p.deviceId) === p.unit && linkSocket(link) === p.conn;
  }

  _backupFor(unit, b) {
    const p = b && typeof b.batch === 'string' ? this.backups.get(b.batch) : null;
    return p && p.unit === unit ? p : null;
  }

  // Only the registered unit's bytes, while its connection is the one that asked.
  _backupProgress(unit, b) {
    const p = this._backupFor(unit, b);
    if (!p || !this._backupLive(p) || !this.cb.onBackupProgress) return;
    this.cb.onBackupProgress(Object.assign(b, { from: p.deviceId }));
  }

  // One completion: the batch retires either way, so a second or a late one goes nowhere.
  _backupDone(unit, b) {
    const p = this._backupFor(unit, b);
    if (!p) return;
    this.backups.delete(b.batch);
    if (this._backupLive(p) && this.cb.onBackup) this.cb.onBackup(Object.assign(b, { from: p.deviceId }));
  }

  // The batch stopped (whole-batch cancel or route loss): its wait retires.
  _backupStopped(unit, b) {
    const p = this._backupFor(unit, b);
    if (p) this.backups.delete(b.batch);
  }

  // The phone left or was forgotten: its registrations retire.
  _backupGone(id) {
    for (const [batch, p] of this.backups) if (p.deviceId === id) this.backups.delete(batch);
  }

  // Stop, disable or timeout: withdraw exactly this backup on its registered unit. The batch id is
  // the caller's, so no other registration is touched. True when a registration existed.
  _retireBackup(batch) {
    if (typeof batch !== 'string' || !batch) return false;
    const p = this.backups.get(batch);
    if (!p) return false;
    this.backups.delete(batch);
    const r = p.unit.fileRecv;
    if (r && typeof r.retireBackup === 'function') r.retireBackup(batch);
    return true;
  }

  // The device driving us when it has receivers, else every one (each does nothing without a drag or
  // a release of its own).
  _pointer() {
    const u = this.byId.get(this.partner());
    return u ? [u] : this.units;
  }

  _newest(pick) {
    let best = null;
    for (const u of this.units) {
      const l = pick(u).last;
      if (l && (!best || (l.at || 0) > (best.at || 0))) best = l;
    }
    return best;
  }

  _recent() {
    return this.units.flatMap((u) => u.fileRecv.recent || []).sort((a, b) => b.at - a.at).slice(0, 30);
  }

  _fileFacade() {
    const set = this;
    return {
      onRelease: () => Promise.all(set._pointer().map((u) => u.fileRecv.onRelease())),
      askedSends: (ms) => { for (const u of set.units) u.fileRecv.askedSends(ms); },
      // A paste or a file we asked the selected device for (fileclip.js, the phone's Save): its batch.
      expectBatch: (...args) => { const u = set.byId.get(set.hub.selectedId); if (u) u.fileRecv.expectBatch(...args); },
      // Photo backup's one file, on the phone that asked (route {deviceId, conn}): no route, no receiver.
      expectBackup: (batch, dir, route) => set._expectBackup(batch, dir, route),
      // Stop, disable or timeout of that request: withdraw it (pending or active) on its unit.
      retireBackup: (batch) => set._retireBackup(batch),
      busy: () => set.units.some((u) => u.fileRecv.busy()),
      set onBackup(fn) { set.cb.onBackup = fn; },
      set onBackupProgress(fn) { set.cb.onBackupProgress = fn; },
      get last() { return set._newest((u) => u.fileRecv); },
      set last(v) { for (const u of set.units) u.fileRecv.last = v; },
      get recent() { return set._recent(); },
      reveal(id) {
        if (typeof id !== 'string' || id.length !== 36) return;
        for (const { fileRecv } of set.units) {
          const index = fileRecv.recent.findIndex((item) => item.revealId === id);
          if (index !== -1) return fileRecv.reveal(index);
        }
      },
      clearRecent: () => { for (const u of set.units) u.fileRecv.clearRecent(); },
      set onBatch(fn) { set.cb.onBatch = fn; },
      set onBatchStopped(fn) { set.cb.onBatchStopped = fn; },
      set onBatchProgress(fn) { set.cb.onBatchProgress = fn; },
      view: () => ({ receiving: set.units.reduce((n, u) => n + u.fileRecv.view().receiving, 0), last: set._newest((u) => u.fileRecv) }),
    };
  }

  _dragFacade() {
    const set = this;
    return {
      onRelease: () => { for (const u of set._pointer()) u.dragRecv.onRelease(); },
      onHome: () => { for (const u of set.units) u.dragRecv.onHome(); },
      get dragging() { return set.units.some((u) => u.dragRecv.dragging); },
      // The drag going on (kvm.js: it goes back home with the pointer, still held).
      get cur() { const u = set.units.find((x) => x.dragRecv.dragging); return u ? u.dragRecv.cur : null; },
      // The pointer came home with that device's files held in a drag: its drag.start follows (kvm.home drag).
      expectHome: (from) => { const u = set.byId.get(from); if (u && u.dragRecv.expectHome) u.dragRecv.expectHome(); },
      cancel: (...args) => { for (const u of set.units) if (u.dragRecv.dragging) u.dragRecv.cancel(...args); },
      get last() { return set._newest((u) => u.dragRecv); },
      set last(v) { for (const u of set.units) u.dragRecv.last = v; },
      set onPasted(fn) { set.cb.onPasted = fn; },
      // A paste Windows copies itself (fileclip.js asked the selected device for it): that device's.
      startPaste: (...args) => { const u = set.byId.get(set.hub.selectedId); return !!u && !!u.dragRecv.startPaste && u.dragRecv.startPaste(...args); },
      _pasteOf: (m) => set.units.some((u) => u.dragRecv._pasteOf && u.dragRecv._pasteOf(m)),
      // The drag going on (any device's), else the newest result.
      view: () => {
        const busy = set.units.map((u) => u.dragRecv.view()).find((v) => v.state);
        return busy || { state: '', last: set._newest((u) => u.dragRecv) };
      },
    };
  }
}

module.exports = { FilesSet };
