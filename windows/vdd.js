// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Extend: a virtual monitor for this PC that only the Mac shows, from the Virtual Display
// Driver (https://github.com/VirtualDrivers/Virtual-Display-Driver — MIT, signed by SignPath
// Foundation; an IddCx driver). Installed once, elevated (scripts\vdd-install.ps1); after that the
// monitor is switched on/off without a prompt through two SYSTEM scheduled tasks the user may run.
// It is on only while Extend is on, like the Mac's TwinDesk display.
// Multi-device › Share screen › Add virtual display: more monitors from the same driver (setExtras), shared
// to devices like real screens. The driver makes <monitors><count> of them when it starts, so a new count
// restarts it (every one of its monitors goes and comes back). With none added, nothing here changes:
// one monitor, on only for Extend. Active choices keep their connector identities across reconfiguration.
const { app, screen } = require('electron');
const { execFile } = require('child_process');
const fs = require('fs');
const path = require('path');
const { script, scriptElevated } = require('./ps');
const Helper = require('./helper');
const { fetchFile, readResult } = require('./fetchfile');

// Pinned release, driver package only: the "x86" one is x64 despite its name (see the project's
// silent-install.ps1). Windows on ARM needs the ARM64 one (same files and settings layout).
const RELEASE = 'https://github.com/VirtualDrivers/Virtual-Display-Driver/releases/download/25.7.23/';
const DRIVERS = {
  x64: { url: RELEASE + 'VirtualDisplayDriver-x86.Driver.Only.zip', sha256: 'E24210692B442B39AF763536330CE78B423F19342B7A7792C26DE3944E418B3A' },
  arm64: { url: RELEASE + 'VirtualDisplayDriver-ARM64.Driver.Only.zip', sha256: 'DCD487161469C726BAB60F174A7E7F70EE02AFD437CAD0D5C0E6755953DE5A25' },
};
const SETTINGS_XML = 'C:\\VirtualDisplayDriver\\vdd_settings.xml';
const ADAPTER = /virtual display driver/i; // the device name in MttVDD.inf
const MONITOR_ID = 'MTT1337'; // its monitor's EDID id (MONITOR\MTT1337\…)
const SCHTASKS = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'schtasks.exe');

// scripts/vdd-status.ps1: the driver's device and status, and our Extend tasks.

class Vdd {
  // opts: helper, onChange(), savedExtras?() (mesh startup intent)
  constructor(opts) {
    Object.assign(this, opts);
    this.state = { checked: false, installed: false, on: false, busy: '', message: '' };
    this.queue = Promise.resolve();
    this.pending = 0;
    this.findGeneration = 0;
    this.driverMons = [];
    this.topology = 0;
    this.observed = false;
    this.helperOnline = !this.helper?.on; // the desktop process announces readiness
    this.helperGuardedSlots = false;
    this.helper?.on?.('desktop-exit', () => {
      this.helperOnline = false;
      this.helperGuardedSlots = false;
      this.guardedHelper = null;
      this.invalidate();
    });
    this.helper?.on?.('desktop-ready', () => {
      this.helperOnline = true;
      if (this.startupCheck === undefined) {
        this.startupCheck = this.check().finally(() => {
          this.startupCheck = null;
          this._restoreSavedExtras();
        });
      } else if (!this.closing) {
        // The first guarded observation restores saved intent through setExtras(), which reconciles it.
        const restoringSaved = !!this.savedExtras;
        this.find().then(() => {
          if (!restoringSaved && this.extras.length && this.helperGuardedSlots) return this.reconcile();
        }).catch(() => {}).finally(() => this.onChange());
      }
    });
    this.nextInstance = 0;
    this.slotBindings = new Map();
    this.extras = []; // the added monitors wanted: [{slot, width, height}] (setExtras)
    this.extraMons = []; // those on the desktop now, in slot order: [{name, x, y, width, height}]
    for (const ev of ['display-added', 'display-removed', 'display-metrics-changed']) screen.on(ev, () => {
      this.invalidate();
      if (!this.pending && !this.closing) this.find().catch(() => {}).finally(() => this.onChange());
    });
  }

  _restoreSavedExtras() {
    if (!this.savedExtras || this.startupCheck || this.closing || !this.observed || !this.helperGuardedSlots) return;
    const list = this.savedExtras();
    this.savedExtras = null;
    this.setExtras(list).catch((error) => this._set({ message: error.message }));
  }

  get guardedInputBackend() {
    // Display queries go to the desktop process even when input goes to the service.
    const proc = this.helper?.proc;
    return this.observed && proc && proc === this.guardedHelper && !this.helper.viaService ? proc : null;
  }

  // The added monitors: [{slot, width, height}]. Switches the driver on, off or restarts it to match.
  async setExtras(list) {
    if (this.closing) return;
    if (list.length && !this.helperGuardedSlots) return;
    const next = list.map(({ slot, width, height }) => this.extras.find((v) =>
      v.slot === slot && v.width === width && v.height === height) || { slot, width, height, instance: ++this.nextInstance })
      .sort((a, b) => a.slot - b.slot);
    if (next.length !== this.extras.length || next.some((v, i) => v !== this.extras[i])) this.extras = next;
    return this.reconcile();
  }

  reconcile() {
    if (!this.state.installed || this.closing || this.state.busy === 'remove') return;
    const on = !!this.wanted;
    const applied = this.applied;
    if (this.state.on === (on || this.extras.length > 0) && applied?.on === on && applied.extras.length === this.extras.length &&
        applied.extras.every((v, i) => v === this.extras[i])) return;
    if (on || this.extras.length || this.state.on || this.pending) return this.setOn(on, { force: true });
  }

  // <monitors><count>n</count> in the driver's settings; true when it changed (read when the device starts).
  _writeCount(n) {
    try {
      const xml = fs.readFileSync(SETTINGS_XML, 'utf8');
      const m = /(<monitors>\s*<count>\s*)(\d+)(\s*<\/count>)/.exec(xml);
      if (!m || Number(m[2]) === n) return false;
      fs.writeFileSync(SETTINGS_XML, xml.replace(m[0], m[1] + n + m[3]));
      return true;
    } catch (_) { return false; /* not writable: the driver's own count */ }
  }

  view() {
    return { ...this.state, addedSlots: this.observed && this.helperGuardedSlots };
  }

  _set(p) {
    Object.assign(this.state, p);
    this.onChange();
  }

  // Is the driver there and are our tasks there? At start (switching a leftover monitor off).
  async check() {
    try {
      const r = JSON.parse((await script('vdd-status', {}, 30000)).trim() || '{}');
      this._set({ checked: true, installed: !!(r.device && r.tasks), on: r.status === 'OK' });
      if (!this.state.installed) {
        this.applied = null;
        this.invalidate();
      } else await this.reconcile();
      await this.find();
    } catch (e) {
      this._set({ checked: true, message: 'Couldn’t check the display driver: ' + e.message });
    }
  }

  async install() {
    if (this.state.busy) return;
    this._set({ busy: 'install', message: '' });
    const log = path.join(app.getPath('userData'), 'vdd-result.txt');
    const zip = path.join(app.getPath('userData'), 'vdd-driver.zip');
    let cpu = '';
    let done = false; // the installer said ok
    try {
      try { fs.unlinkSync(log); } catch (_) { /* none */ }
      // The driver must match Windows, not this app (the x64 app also runs on ARM, emulated), so
      // ask WMI: Win32_Processor.Architecture 12 = ARM64.
      let sid;
      [sid, cpu] = (await script('vdd-whoami')).trim().split(/\s+/);
      if (!/^S-1-[\d-]+$/.test(sid)) throw new Error('couldn’t read this account’s id');
      const driver = DRIVERS[cpu === '12' ? 'arm64' : 'x64'];
      // Downloaded here, before the prompt, through Windows' proxy settings (#348).
      { const no = require('./portable').refuse('vdd-install'); if (no) throw new Error(no); } // Portable: refuse before downloading
      this._set({ message: 'Downloading the display driver…' });
      await fetchFile(driver.url, driver.sha256, zip);
      this._set({ message: '' });
      await scriptElevated('vdd-install', { Helper: Helper.EXE, UserSid: sid, Log: log, File: zip, Sha256: driver.sha256 }, 300000);
      const r = readResult(log, 'error: the setup didn’t finish');
      if (r !== 'ok') throw new Error(r.replace(/^error: /, ''));
      this.state.message = '';
      done = true;
    } catch (e) {
      if (/cancel/i.test(e.message)) this.state.message = 'The administrator prompt was declined';
      // Windows on ARM takes only Microsoft-signed drivers; the ARM64 build is signed by SignPath
      // only (VirtualDrivers/Virtual-Display-Driver#465). Install works again once a signed one is pinned.
      else if (cpu === '12' && /800B0109/.test(e.message)) this.state.message = 'Extend isn’t available on Windows on ARM yet: Windows there accepts only Microsoft-signed display drivers, and the virtual display driver’s ARM64 build isn’t one (Virtual-Display-Driver#465)';
      else this.state.message = 'Installing the display driver failed: ' + e.message;
    } finally {
      try { fs.unlinkSync(log); } catch (_) { /* none */ }
      try { fs.unlinkSync(zip); } catch (_) { /* none */ }
      this.state.busy = '';
      await this.check();
    }
    // Installed, yet Windows doesn't report the device and its tasks (#116): say so, not just "Not installed".
    if (done && !this.state.installed) this._set({ message: 'The display driver was installed, but Windows doesn’t report it back yet. Restart TwinDesk, or this PC, and check again' });
  }

  remove() {
    if (this.state.busy || this.closing) return;
    this.removal = this._remove();
    return this.removal;
  }

  async _remove() {
    this._set({ busy: 'remove', message: '' });
    const log = path.join(app.getPath('userData'), 'vdd-result.txt');
    let removed = false;
    try {
      if (!await this.setOn(false, { suspend: true })) throw new Error(this.state.message || 'The virtual monitor is still active');
      if (this.closing) return;
      await scriptElevated('vdd-remove', { Log: log }, 120000);
      const r = readResult(log, 'error: it didn’t finish');
      if (r !== 'ok') throw new Error(r.replace(/^error: /, ''));
      removed = true;
    } catch (e) {
      this.state.message = /cancel/i.test(e.message) ? 'The administrator prompt was declined' : 'Removing the display driver failed: ' + e.message;
    } finally {
      try { fs.unlinkSync(log); } catch (_) { /* none */ }
      this.state.busy = '';
      if (removed) {
        this.extras = [];
        this.slotBindings.clear();
        this.extendIdentity = null;
        this.wanted = false;
        this.managed = false;
        this.state.installed = false;
        this.extendLost = true;
        this.invalidate();
        this.onTopology?.();
      }
      if (!this.closing) await this.check();
    }
  }

  _task(on) {
    return new Promise((resolve) => execFile(SCHTASKS, ['/run', '/tn', on ? '\\MacShare\\Extend on' : '\\MacShare\\Extend off'],
      { windowsHide: true, timeout: 15000 }, (err) => {
        if (err) this.state.message = 'Couldn’t switch the virtual monitor: ' + String(err.message).split('\n')[0];
        resolve(!err);
      }));
  }

  // Switch Extend's virtual monitor on/off (scheduled task, no prompt). Resolves when the monitor is
  // there / gone (or after a timeout). With added monitors (setExtras) the driver stays on for them; a
  // new count, or force (a new size in its settings), restarts it.
  setOn(on, { force = false, suspend = false } = {}) {
    if (!suspend) {
      if (this.closing) return Promise.resolve(false);
      this.wanted = on;
      if (this.state.busy === 'remove') return this.removal.then(() => on ? (this.wanted && this.mon) || false : !this.wanted);
    }
    const extras = suspend ? [] : this.extras;
    this.pending++;
    this.invalidate();
    this.onTopology?.();
    const change = this.queue.then(async () => {
      if (this.closing && !suspend) return false;
      this.applied = null;
      let result;
      try {
        result = await this._setOn(on, extras, force);
      } finally {
        this.rebinding = false;
      }
      if (result) {
        if (!suspend) {
          if (on) this.extendIdentity ||= this.layoutExtend;
          else this.extendIdentity = null;
          const bindings = new Map();
          for (const [i, v] of extras.entries()) {
            const identity = this.extraMons[i]?.identity;
            const previous = this.slotBindings.get(v.slot);
            if (previous?.entry === v && previous.identity !== identity) v.instance = ++this.nextInstance;
            bindings.set(v.slot, { entry: v, identity });
          }
          this.slotBindings = bindings;
        }
        this.applied = { on, extras };
      } else {
        if (on && this.helperOnline) this.extendLost = true;
        this.invalidate();
      }
      return on && result ? this.mon || false : result;
    }).finally(() => {
      this.pending--;
      this.onTopology?.();
    });
    this.queue = change.catch(() => {});
    return change;
  }

  async shutdown() {
    if (this.closing) return this.queue;
    this.closing = true;
    try {
      if (await this.setOn(false, { suspend: true })) return true;
      this.closing = false;
      return false;
    } catch (error) {
      this.closing = false;
      throw error;
    }
  }

  async _setOn(on, extras, force) {
    this.appliedExtras = extras;
    this.appliedExtend = on;
    const count = (on ? 1 : 0) + extras.length;
    this.extendLost = false;
    this.identities = null;
    this.rebinding = false;
    if (this.state.installed) this.managed = true;
    if (!count) {
      if (!this.managed) return true; // the app has no installed Extend tasks to shut down

      const gone = await this.find().then(() => this.driverMons.length === 0, () => false);
      if (!gone || this.state.on) {
        if (!await this._task(false)) return false;
        if (!await this._until(() => this.driverMons.length === 0, 15000)) {
          this._set({ message: 'The virtual monitor didn’t go away' });
          return false;
        }
      }
      this._set({ on: false });
      return true;
    }
    if (!this.state.installed || (extras.length && !this.helperGuardedSlots)) return false;
    for (const v of extras) force = this.addMode(v.width, v.height) || force;
    const countChanged = this._writeCount(count);
    if ((countChanged || force) && this.state.on) {
      if (!await this._task(false)) return false;
      if (!await this._until(() => this.driverMons.length === 0, 15000)) {
        this._set({ message: 'The virtual monitor didn’t go away' });
        return false;
      }
      this._set({ on: false });
    }
    if (!await this._task(true)) return false;
    this.rebinding = true;
    const extendPresent = () => !on || this.displayFor(this.mon, screen.getAllDisplays(), 16);
    const ok = await this._until(() => this.extendLost || (this.mappingValid && extendPresent()), 20000,
      () => this.helper.request('displayExtend', { monitor: MONITOR_ID }).catch(() => {}));
    let mapped = false;
    if (ok && !this.extendLost) {
      await this._sizeExtras();
      mapped = await this._until(() => this.mappingValid && extendPresent(), 15000);
    }
    this._set({ on: true, message: mapped ? '' : 'The virtual monitor didn’t appear' });
    return mapped;
  }

  // A size added to the driver's settings is read when it starts: start it again.
  restart() {
    return this.setOn(!!this.wanted, { force: true });
  }

  // Polls the driver's monitors (find) until test() is true or the time is up; true when it was.
  async _until(test, ms, miss = null) {
    const until = Date.now() + ms;
    for (;;) {
      if (await this.find().then(() => true, () => false) && test()) return true;
      if (miss) await miss();
      if (Date.now() > until) return false;
      await new Promise((r) => setTimeout(r, 500));
    }
  }

  invalidate() {
    const wasObserved = this.observed;
    ++this.findGeneration;
    ++this.topology;
    this.observed = false;
    this.mappingValid = false;
    this.mon = null;
    this.extraMons = [];
    if (wasObserved && !this.pending) this.onTopology?.();
  }

  get observingPhysicalDisplays() {
    return !this.observed && !!this.observations;
  }

  // A failed observation invalidates the mapping. A different device interface cannot inherit a slot.
  find() {
    const observation = (this.observations || Promise.resolve()).then(() => this._find());
    // Replay outside the observation queue. Reconciliation can make its own display queries.
    if (this.savedExtras && !this.startupCheck) observation.then(() => this._restoreSavedExtras(), () => {});
    const done = () => { if (this.observations === queued) this.observations = null; };
    const queued = observation.then(done, done);
    this.observations = queued;
    return observation;
  }

  async _find() {
    if (!this.helperOnline) throw new Error('Display helper is offline');
    const request = ++this.findGeneration;
    let r;
    try {
      r = await this.helper.request('displays');
      if (!Array.isArray(r.displays) || !r.displays.length || r.displays.some((d) => !d || typeof d.adapter !== 'string' ||
          ![d.x, d.y, d.width, d.height].every(Number.isInteger) || d.width <= 0 || d.height <= 0)) {
        throw new Error('Invalid display enumeration');
      }
    } catch (error) {
      if (request === this.findGeneration) this.invalidate();
      throw error;
    }
    if (request !== this.findGeneration) throw new Error('Display enumeration superseded');

    const mons = r.displays.filter((d) => ADAPTER.test(d.adapter || ''))
      .sort((a, b) => String(a.identity).localeCompare(String(b.identity), 'en', { numeric: true }));
    this.driverMons = mons;
    const extras = this.appliedExtras || [];
    const count = extras.length + (this.appliedExtend ? 1 : 0);
    this.helperGuardedSlots = r.guardedDisplaySlots === true;
    this.guardedHelper = this.helperGuardedSlots ? this.helper.proc : null;
    // Last-release helpers can describe the sole Extend monitor by name and geometry.
    // Added slots require connector identities and a helper that enforces targeted input.
    const legacyExtend = !this.helperGuardedSlots && this.appliedExtend && count === 1 &&
      mons.length === 1 && !Object.hasOwn(mons[0], 'identity');
    const identities = mons.map((m) => legacyExtend ? m.name : m.identity);
    const valid = mons.length === count && (!extras.length || this.helperGuardedSlots) &&
      mons.every((m) => typeof m.name === 'string' && m.name) &&
      identities.every((id) => typeof id === 'string' && id) && new Set(identities).size === count;
    const signature = valid ? JSON.stringify(identities) : null;
    if (valid && this.rebinding && this.identities === null) {
      if (this.appliedExtend && this.extendIdentity && !identities.includes(this.extendIdentity)) {
        this.extendLost = true;
      } else {
        this.identities = signature;
        const free = new Set(identities);
        for (const v of extras) {
          const binding = this.slotBindings.get(v.slot);
          if (binding?.entry === v) free.delete(binding.identity);
        }
        this.layoutExtend = this.appliedExtend ? this.extendIdentity || free.values().next().value : null;
        free.delete(this.layoutExtend);
        this.layoutExtras = extras.map((v) => {
          const binding = this.slotBindings.get(v.slot);
          if (binding?.entry === v && identities.includes(binding.identity)) return binding.identity;
          const identity = free.values().next().value;
          free.delete(identity);
          return identity;
        });
      }
    }
    const byIdentity = new Map(valid && this.identities === signature ? mons.map((mon, i) => [identities[i], mon]) : []);
    const mon = this.appliedExtend ? byIdentity.get(this.layoutExtend) || null : null;
    const added = extras.map((_, i) => byIdentity.get(this.layoutExtras?.[i]) || null);
    this.mappingValid = valid && this.identities === signature && (!this.appliedExtend || !!mon) && added.every(Boolean);
    if (!this.pending && this.applied?.on && !identities.includes(this.layoutExtend)) this.extendLost = true;
    const signatureOf = (m) => m && JSON.stringify([m.name, m.identity, m.adapter, m.x, m.y, m.width, m.height]);
    const changed = JSON.stringify([this.mon, ...this.extraMons].map(signatureOf)) !== JSON.stringify([mon, ...added].map(signatureOf));
    if (changed) ++this.topology;
    this.mon = mon;
    this.extraMons = added;
    this.observedMonitors = r.displays;
    const all = screen.getAllDisplays();
    const physical = new Map();
    for (const m of r.displays) {
      if (!m.adapter.trim() || ADAPTER.test(m.adapter)) continue;
      const d = this.displayFor(m, all, 16);
      if (d) physical.set(d.id, signatureOf(m));
    }
    const observedSignature = JSON.stringify(r.displays.map(signatureOf).sort());
    const notify = !this.observed || changed || this.observedSignature !== observedSignature;
    this.observedSignature = observedSignature;
    this.mirrorMonitors = physical;
    this.observed = true;
    if (notify && !this.pending) this.onTopology?.();
    return this.mon;
  }

  async _sizeExtras() {
    for (const [i, m] of this.extraMons.entries()) {
      const v = this.appliedExtras[i];
      if (m && (m.width !== v.width || m.height !== v.height)) await this.setMode(m, v.width, v.height).catch(() => {});
    }
  }

  // Match only a unique helper monitor and Electron display before exporting a virtual source.
  displayFor(mon, all = screen.getAllDisplays(), tolerance = 0) {
    if (!mon) return null;
    const matches = (d, m) => {
      const r = screen.dipToScreenRect(null, d.bounds);
      return Math.abs(r.x - m.x) + Math.abs(r.y - m.y) <= tolerance &&
        Math.abs(r.width - m.width) <= tolerance && Math.abs(r.height - m.height) <= tolerance;
    };
    const candidates = all.filter((d) => matches(d, mon));
    const d = candidates[0];
    return candidates.length === 1 && !this.observedMonitors.some((m) => m !== mon && matches(d, m)) ? d : null;
  }

  extrasView() {
    return this.extras.map((v) => {
      const live = this.liveSlot(v);
      return { ...v, ...(live ? { width: live.monitor.width, height: live.monitor.height } : {}),
        displayId: live ? String(live.display.id) : '' };
    });
  }

  liveSlot(target, extend = false, tolerance = 16) {
    if (this.pending || !this.observed || !this.applied || (!extend && !this.helperGuardedSlots)) return null;
    const i = this.applied.extras.findIndex((v) => v.slot === target?.slot && v.instance === target.instance);
    const monitor = extend ? (this.applied.on ? this.mon : null) : this.extraMons[i];
    const display = this.displayFor(monitor, screen.getAllDisplays(), tolerance);
    return display ? { monitor, display, topology: this.topology } : null;
  }

  physicalMonitor(display) {
    if (this.pending || !this.observed) return null;
    if (!this.driverMons.length && this.state.installed && this.state.busy !== 'remove' &&
        (this.state.on || this.extras.length || this.wanted)) return null;
    return this.mirrorMonitors.get(display.id) || null;
  }

  blocksMirror(display) {
    return !this.physicalMonitor(display);
  }

  blockedDisplayIds() {
    return screen.getAllDisplays().filter((d) => this.blocksMirror(d)).map((d) => String(d.id));
  }

  // Before switching on: make sure the Mac's preferred size is one of the driver's modes (it reads
  // its settings when the device starts). Then, once on, set that size. A portrait size (a phone)
  // is its landscape mode, turned by setMode.
  addMode(width, height) {
    [width, height] = [Math.max(width, height), Math.min(width, height)];
    try {
      let xml = fs.readFileSync(SETTINGS_XML, 'utf8');
      // A size under 640 × 480 or a portrait one (older phone Extends added them) keeps the whole
      // monitor from coming on.
      const bad = /\s*<resolution>\s*<width>\s*(\d+)\s*<\/width>\s*<height>\s*(\d+)\s*<\/height>[\s\S]*?<\/resolution>/g;
      const cleaned = xml.replace(bad, (r, w, h) => (Number(w) < 640 || Number(h) < 480 || Number(w) < Number(h) ? '' : r));
      const dropped = cleaned !== xml;
      xml = cleaned;
      if (dropped) fs.writeFileSync(SETTINGS_XML, xml);
      const has = new RegExp('<width>\\s*' + width + '\\s*</width>\\s*<height>\\s*' + height + '\\s*</height>');
      if (has.test(xml) || !/<\/resolutions>/.test(xml)) return dropped;
      xml = xml.replace(/<\/resolutions>/, '    <resolution>\n            <width>' + width + '</width>\n            <height>' + height
        + '</height>\n            <refresh_rate>60</refresh_rate>\n        </resolution>\n    </resolutions>');
      fs.writeFileSync(SETTINGS_XML, xml);
      return true; // read when the device starts
    } catch (_) { return false; /* not writable: the driver's own sizes */ }
  }

  async setMode(mon, width, height) {
    try {
      await this.helper.request('displayMode', { name: mon.name, identity: mon.identity, width, height });
    } catch (_) { /* keeps its size */ }
    return this.find();
  }
}

module.exports = Vdd;
