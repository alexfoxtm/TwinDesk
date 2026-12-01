// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Extend: a virtual monitor for this PC that only the Mac shows, from the Virtual Display
// Driver (https://github.com/VirtualDrivers/Virtual-Display-Driver — MIT, signed by SignPath
// Foundation; an IddCx driver). Installed once, elevated (scripts\vdd-install.ps1); after that the
// monitor is switched on/off without a prompt through two SYSTEM scheduled tasks the user may run.
// It is on only while Extend is on, like the Mac's TwinDesk display.
// Multi-device › Share screen › Add virtual display: more monitors from the same driver (setExtras), shared
// to devices like real screens. The driver makes <monitors><count> of them when it starts, so a new count
// restarts it (every one of its monitors goes and comes back). With none added, nothing here changes:
// one monitor, on only for Extend. The first of its monitors is Extend's while Extend is on.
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
  // opts: helper, onChange()
  constructor(opts) {
    Object.assign(this, opts);
    this.state = { checked: false, installed: false, on: false, busy: '', message: '' };
    this.queue = Promise.resolve();
    this.pending = 0;
    this.findGeneration = 0;
    this.observedGeneration = 0;
    this.driverMons = [];
    this.nextInstance = 0;
    this.extras = []; // the added monitors wanted: [{slot, width, height}] (setExtras)
    this.extraMons = []; // those on the desktop now, in slot order: [{name, x, y, width, height}]
  }

  // The added monitors: [{slot, width, height}]. Switches the driver on, off or restarts it to match.
  async setExtras(list) {
    const next = list.map(({ slot, width, height }) => this.extras.find((v) =>
      v.slot === slot && v.width === width && v.height === height) || { slot, width, height, instance: ++this.nextInstance })
      .sort((a, b) => a.slot - b.slot);
    if (next.length === this.extras.length && next.every((v, i) => v === this.extras[i])) return;
    this.extras = next;
    return this.setOn(!!this.wanted, { force: true });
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
    return { ...this.state };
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
      if (this.state.installed && this.state.on && !this.wanted && !this.extras.length) await this.setOn(false);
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

  async remove() {
    if (this.state.busy) return;
    this._set({ busy: 'remove', message: '' });
    const log = path.join(app.getPath('userData'), 'vdd-result.txt');
    try {
      await this.setExtras([]);
      if (this.state.on) await this.setOn(false);
      await scriptElevated('vdd-remove', { Log: log }, 120000);
      const r = readResult(log, 'error: it didn’t finish');
      if (r !== 'ok') throw new Error(r.replace(/^error: /, ''));
    } catch (e) {
      this.state.message = /cancel/i.test(e.message) ? 'The administrator prompt was declined' : 'Removing the display driver failed: ' + e.message;
    } finally {
      try { fs.unlinkSync(log); } catch (_) { /* none */ }
      this.state.busy = '';
      await this.check();
    }
  }

  _task(on) {
    return new Promise((resolve) => execFile(SCHTASKS, ['/run', '/tn', on ? '\\MacShare\\Extend on' : '\\MacShare\\Extend off'],
      { windowsHide: true, timeout: 15000 }, (err) => {
        if (err) this.state.message = 'Couldn’t switch the virtual monitor: ' + String(err.message).split('\n')[0];
        resolve();
      }));
  }

  // Switch Extend's virtual monitor on/off (scheduled task, no prompt). Resolves when the monitor is
  // there / gone (or after a timeout). With added monitors (setExtras) the driver stays on for them; a
  // new count, or force (a new size in its settings), restarts it.
  setOn(on, { force = false } = {}) {
    this.wanted = on;
    const extras = this.extras;
    this.pending++;
    this.onTopology?.();
    const change = this.queue.then(() => this._setOn(on, extras, force)).finally(() => {
      this.pending--;
      this.onTopology?.();
    });
    this.queue = change.catch(() => {});
    return change;
  }

  async _setOn(on, extras, force) {
    this.appliedExtras = extras;
    this.appliedExtend = on;
    if (!this.state.installed) return false;
    for (const v of extras) force = this.addMode(v.width, v.height) || force;
    if (!extras.length && !force) return this._switch(on); // as it always was: one monitor
    const count = (on ? 1 : 0) + extras.length;
    const restart = (this._writeCount(Math.max(1, count)) || force) && this.state.on && count > 0;
    if (restart || count === 0) {
      await this._task(false);
      if (!await this._until(() => this.driverMons.length === 0, 15000)) return false;
      if (count === 0) { this._set({ on: false }); return true; }
    }
    await this._task(true);
    // Not on the desktop yet: Windows may show them as a Duplicate (as _switch says): extend them.
    const ok = await this._until(() => this.driverMons.length === count, 20000,
      () => this.helper.request('displayExtend', { monitor: MONITOR_ID }).catch(() => {}));
    this._set({ on: true, ...(ok ? {} : { message: 'The virtual monitor didn’t appear' }) });
    if (!ok) return false;
    await this._sizeExtras();
    return on ? this.mon || false : true;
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

  // One monitor, Extend's (no added ones): unchanged from before them.
  async _switch(on) {
    this._writeCount(1);
    await this._task(on);
    const until = Date.now() + 20000;
    for (;;) {
      const mon = await this.find().catch(() => null);
      if (!!mon === on) {
        this._set({ on });
        return mon || true;
      }
      // Not on the desktop yet: Windows may show it as a Duplicate of another monitor (it
      // remembers that per set of monitors). The helper extends only then.
      if (on) await this.helper.request('displayExtend', { monitor: MONITOR_ID }).catch(() => {});
      if (Date.now() > until) {
        this._set({ message: on ? 'The virtual monitor didn’t appear' : 'The virtual monitor didn’t go away' });
        return false;
      }
      await new Promise((r) => setTimeout(r, 500));
    }
  }

  // Extend's virtual monitor on the desktop: {name, x, y, width, height} in physical px, or null. The
  // driver's other monitors are the added ones (extraMons), in name order.
  async find() {
    const request = ++this.findGeneration;
    const r = await this.helper.request('displays');
    if (request < this.observedGeneration) return this.mon;
    this.observedGeneration = request;
    const mons = (r.displays || []).filter((d) => ADAPTER.test(d.adapter || ''))
      .sort((a, b) => String(a.name).localeCompare(String(b.name), 'en', { numeric: true }));
    this.driverMons = mons;
    const extras = this.appliedExtras || [];
    if (!extras.length) {
      this.mon = mons[0] || null; // legacy single display, including crash cleanup
      this.extraMons = [];
    } else {
      const count = extras.length + (this.appliedExtend ? 1 : 0);
      const valid = mons.length === count && mons.every((m) => m.name && Number.isFinite(m.x) && Number.isFinite(m.y)
        && Number.isFinite(m.width) && Number.isFinite(m.height)) && new Set(mons.map((m) => m.name)).size === count;
      this.mon = valid && this.appliedExtend ? mons[0] : null;
      this.extraMons = valid ? mons.slice(this.appliedExtend ? 1 : 0) : [];
    }
    return this.mon;
  }

  async _sizeExtras() {
    for (let i = 0; i < this.extraMons.length; i++) {
      const v = this.appliedExtras[i];
      const m = this.extraMons[i];
      if (m.width !== v.width || m.height !== v.height) await this.setMode(m, v.width, v.height);
    }
  }

  // Match only a unique helper monitor and Electron display before exporting a virtual source.
  displayFor(mon, all = screen.getAllDisplays()) {
    if (!mon) return null;
    const matches = (d, m) => {
      const r = screen.dipToScreenRect(null, d.bounds);
      return Math.abs(r.x - m.x) + Math.abs(r.y - m.y) <= 16
        && Math.abs(r.width - m.width) <= 16 && Math.abs(r.height - m.height) <= 16;
    };
    const candidates = all.filter((d) => matches(d, mon));
    const d = candidates[0];
    return candidates.length === 1 && this.driverMons.filter((m) => matches(d, m)).length === 1 ? d : null;
  }

  extrasView() {
    return this.extras.map((v) => {
      const i = this.appliedExtras?.indexOf(v) ?? -1;
      const d = !this.pending && this.displayFor(this.extraMons[i]);
      return { ...v, displayId: d ? String(d.id) : '' };
    });
  }

  blocksMirror(display) {
    if (!this.extras.length && !this.appliedExtras?.length) return false;
    const r = screen.dipToScreenRect(null, display.bounds);
    return this.pending > 0 || this.driverMons.some((m) => Math.abs(r.x - m.x) + Math.abs(r.y - m.y) <= 16);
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
      await this.helper.request('displayMode', { name: mon.name, width, height });
    } catch (_) { /* keeps its size */ }
    return this.find();
  }
}

module.exports = Vdd;
