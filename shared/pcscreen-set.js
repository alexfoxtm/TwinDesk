// TwinDesk — Copyright (C) 2026 inukaasith, Erdoğan Yeşil. GPL-3.0, see LICENSE.
// Share screen to several devices at once (docs/screen-mesh.md), Windows and Linux. Every connected
// device gets a PcScreen of its own, made by `make(scopedLink)` on a link scoped to that device
// (hub.scoped), so each target has its own WebRTC session, mode, monitor and policy. The stream table
// (shared/screen-mesh.js) holds what each target gets and checks it against this computer's displays;
// there is one virtual display adapter, so at most one target can be on Extend.
//
// This object is also the single-peer API the rest of the app grew up with (`pcScreen`): setMode(),
// view(), the tray's Share Screen, Extend and Mirror and the Share screen page's Mode act on the ACTIVE
// target, so with one device everything behaves as before. Active is the device that is already being
// shared to, else the one whose viewer is open and watching (its Monitor 2), else the selected device
// (#256: the selection follows the pointer's last crossing, so Extend went to the Mac the pointer had
// just visited instead of the Linux computer watching). The selected device wins among several.
// Settings changes (apply, sizeExtend, applyInput, sendState, shutdown) reach every target.
'use strict';

const { EventEmitter } = require('events');
const S = require('./screen-mesh.js');

const UI_MODE = { off: 'none', mirror: 'mirror', extend: 'virtual' };

class PcScreenSet extends EventEmitter {
  // hub: hub.js; make(scopedLink, extendFree) -> PcScreen; model() -> raw displays of this computer.
  constructor({ hub, make, model, resolveMirror, extraDisplayIds, onChange = () => {} }) {
    super();
    Object.assign(this, { hub, make, model, resolveMirror, extraDisplayIds, onChange });
    this.byId = new Map(); // device id -> PcScreen
    this.all = [];
    this.table = {}; // { [deviceId]: choice } of shared/screen-mesh.js
    hub.on('peerAdded', (id) => this._ensure(id));
    hub.bus?.onPeer('forgotten', (id) => this.forget(id));
    hub.on('peerRemoved', (id) => this._gone(id));
    this.first = this._create(hub.scoped(null));
    for (const id of hub._connectedIds()) this._ensure(id);
  }

  _create(link) {
    const pc = this.make(link, () => this._extendFree(pc));
    pc.link = link;
    pc.mainMirror = () => this._mainMirror(pc);
    pc.mirrorFromViewer = () => {
      const displayId = pc.mainMirror();
      if (displayId) return this.setTarget(link.id, { mode: 'mirror', displayId }, { fromViewer: true });
    };
    this.all.push(pc);
    return pc;
  }

  _ensure(id) {
    if (this.closing || this.byId.has(id)) return;
    const pc = this.first.link.id === null ? this.first : this._create(this.hub.scoped(null));
    pc.link.bind(id);
    this.byId.set(id, pc);
    pc.welcome(); // the link's own 'welcome' went out before this unit was bound
    this.onChange();
  }

  _gone(id) {
    delete this.table[id];
    this.onChange();
  }

  forget(id) {
    const pc = this.byId.get(id);
    if (!pc) return;
    delete this.table[id];
    pc.virtualTarget = null;
    pc.monitorId = null;
    pc.lastMode = 'mirror';
    return pc.setMode('off');
  }

  stopAll() {
    this.table = {};
    return Promise.all(this.all.map((pc) => pc.setMode('off')));
  }

  _extendFree(pc) {
    return !this.all.some((x) => x !== pc && x.mode === 'extend');
  }

  get active() {
    const live = [...this.byId].filter(([id]) => this.hub.sessions.get(id)?.connected).map(([, u]) => u);
    const sel = this.byId.get(this.hub.selectedId);
    const pick = (list) => (list.includes(sel) ? sel : list[0]);
    const sharing = live.filter((u) => u.mode && u.mode !== 'off');
    if (sharing.length) return pick(sharing);
    const watching = live.filter((u) => u.mac && u.mac.told && u.mac.accept); // its viewer said it watches (pcscreen.js screen.policy)
    if (watching.length) return pick(watching);
    return sel || live[0] || this.first;
  }

  unit(id) {
    return id ? this.byId.get(id) || null : this.active;
  }

  get displays() {
    const raw = this.model();
    if (!this.extraDisplayIds) return S.normalizeDisplays(raw);
    const extra = new Set(this.extraDisplayIds());
    return [
      ...S.normalizeDisplays(raw.filter((d) => !extra.has(d.id))),
      ...S.normalizeDisplays(raw.filter((d) => extra.has(d.id))).map((d) => ({ ...d, primary: false })),
    ];
  }

  _mainMirror(pc) {
    const available = new Set(pc.monitors().map((d) => d.id));
    const physical = this.displays.filter((d) => available.has(d.id));
    const choice = this.mainMonitor ?? pc.cfg?.monitor;
    return (physical.find((d) => d.id === choice) || physical.find((d) => d.primary) || physical[0])?.id;
  }

  setMainMirror(id) {
    if (!this.active.monitors().some((d) => d.id === id)) return false;
    this.mainMonitor = id;
    this.onChange();
    return true;
  }

  // ---- the per-target choice (the page): choice = { mode: 'off'|'mirror'|'extend', displayId? } ----
  async setTarget(id, choice, { fromViewer = false } = {}) {
    const pc = this.byId.get(id);
    if (!pc) return { ok: false, error: 'device' };
    const mode = UI_MODE[choice && choice.mode] ? choice.mode : 'off';
    if (pc.busy && mode !== 'off') return { ok: false, error: 'busy' };
    const size = pc._extendSize ? pc._extendSize() : [1920, 1080];
    const want = mode === 'off' ? { mode: 'none' }
      : mode === 'mirror' ? { mode: 'mirror', displayId: String(choice.displayId || (this.displays.find((d) => d.primary) || {}).id) }
        : { mode: 'virtual', size: { w: size[0], h: size[1] } };
    const choose = (commit) => {
      const extra = mode === 'mirror' && this.resolveMirror ? this.resolveMirror(choice, want.displayId) : undefined;
      if (extra === false) return { ok: false, error: 'display' };
      const r = S.setChoice(this.table, id, want, this.hub._connectedIds(), this.displays);
      if (!r.ok) {
        pc.status.error = r.error === 'virtual-limit' ? 'The virtual display is already used by another device' : 'That choice isn’t possible now';
        this.onChange();
        return r;
      }
      if (commit) {
        this.table = r.table;
        if (mode === 'mirror') {
          if ((pc.monitorId || pc.mirrorPin) !== want.displayId || pc.virtualTarget?.instance !== extra?.instance) pc.stopDisplay?.();
          pc.monitorId = want.displayId;
          pc.virtualTarget = extra || null;
        }
      }
      return r;
    };
    const prepare = !fromViewer && mode !== 'off' && this.prepareMode?.(pc);
    const r = choose(!prepare);
    if (!r.ok) return r;
    if (!prepare) {
      await pc.setMode(mode);
      return r;
    }
    // Keep the existing assignment until this unit's preparation is confirmed.
    let result = { ok: false, error: 'cancelled' };
    await pc.setMode(mode, prepare, () => {
      result = choose(true);
      return result.ok;
    });
    return result;
  }

  selectMonitor(id, monitor) {
    const pc = this.unit(id);
    if (!pc || pc.link.id !== id || !pc.monitors().some((d) => d.id === monitor)) return null;
    if ((pc.monitorId || pc.mirrorPin) !== monitor || pc.virtualTarget) pc.stopDisplay();
    pc.invalidateModeRequest?.();
    pc.monitorId = monitor;
    pc.virtualTarget = null;
    delete this.table[id];
    return pc;
  }

  removeVirtual(slot) {
    for (const pc of this.all) {
      if (pc.virtualTarget?.slot !== slot) continue;
      // Keep the removed instance as the last choice. Resume must wait for an explicit new choice.
      pc.monitorId = null;
      delete this.table[pc.link.id];
      pc.setMode('off');
    }
  }

  // ---- the single-peer API: the active target ----
  setMode(mode) {
    const pc = this.active;
    return pc.setMode(mode, mode !== 'off' ? this.prepareMode?.(pc) : null);
  }
  extend() {
    const pc = this.active;
    return pc.extend(this.prepareMode?.(pc));
  }
  get mode() { return this.active.mode; }
  get link() { return this.first.link; }
  applyInput() { for (const u of this.all) u.applyInput(); }
  apply() { return Promise.all(this.all.map((u) => u.apply())); }
  sizeExtend() { return Promise.all(this.all.map((u) => u.sizeExtend())); }
  sendState() { for (const u of this.all) u.sendState(); }
  shutdown() { this.closing = true; for (const u of this.all) u.shutdown(); }

  view() {
    const a = this.active;
    return {
      ...a.view(),
      deviceId: a.link.id,
      displays: this.displays,
      mainMirror: a.monitors && this._mainMirror(a),
      sharing: this.all.some((pc) => pc.mode !== 'off'),
      // Every connected device with what it gets now, for the page's per-target choice.
      targets: [...this.byId].filter(([id]) => this.hub.sessions.get(id)?.connected).map(([id, u]) => {
        const s = this.hub.sessions.get(id);
        return { id, name: s.displayName(), os: s.peerOs, mode: u.mode, monitor: u.virtualTarget ? u.virtualDisplayId?.() || '' : u.monitorId || u.mirrorPin || '', virtualTarget: u.virtualTarget || undefined, status: u.status.status, error: u.status.error, busy: u.busy, active: u === a };
      }),
    };
  }
}

module.exports = { PcScreenSet };
