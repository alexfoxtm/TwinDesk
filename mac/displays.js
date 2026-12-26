// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The TwinDesk virtual display (via mac-helper), the display list, and which display is shared.
// settings.sharing.displayId: null = the TwinDesk virtual display (falls back to the main
// display when it is off), otherwise an Electron display id (= CGDirectDisplayID).
//
// settings.virtuals: the virtual displays added in Multi-device's Share screen, [{slot, name, width,
// height, hiDPI}] (slot 1…): there while this Mac's screen is shared, each shared to a device as any
// screen is (a mirror of it). The TwinDesk virtual display above is slot 0, Extend's, as before.
//
// Events: 'change' — displays were added/removed/resized or the virtual display changed.
'use strict';

const { screen, systemPreferences, desktopCapturer } = require('electron');
const { EventEmitter } = require('events');
const { slotShape } = require('../shared/slot-shape.js');

const WAIT_DISPLAY_MS = 5000;
const RETRY_RETIREMENT_MS = 1000;
const MAX_EXTRA = 4; // added virtual displays (slots 1…4); each one shared is one more encoder
const extraKey = (v, hz) => JSON.stringify([v.width, v.height, !!v.hiDPI, v.name || '', hz]);
const displayMode = (...dimensions) => dimensions.every((n) => Number.isFinite(n) && n > 0)
  ? dimensions.join('x') : null;
const electronPixels = (d) => [Math.round(d.size.width * d.scaleFactor), Math.round(d.size.height * d.scaleFactor)];
const couldShowPixels = (x, pixels) => !x.pixelModes || x.pixelModes.has(pixels) || x.observedPixels?.has(pixels);

class Displays extends EventEmitter {
  constructor(helper, getSettings, { mesh = false } = {}) {
    super();
    this.helper = helper;
    this.getSettings = getSettings;
    this.mesh = mesh;
    this.virtualId = null; // CGDirectDisplayID of our virtual display, when it exists
    this.virtualProcess = null;
    this.extras = new Map(); // slot -> the current native instance
    this.extraLast = new Map(); // slot -> the display id it had last: a re-made one says 'extra-moved' (old id, new id)
    this.extraHolds = new Map(); // scoped capture owners -> slot
    this.extraInstance = 0;
    this.extraConfigs = new WeakMap();
    this.extraConfigId = 0;
    this.retiringExtras = new Set(); // native instances awaiting teardown and Electron removal
    this.extraSupport = null;
    this.pickerHolds = new Set();
    this.holds = new Set(); // reasons it is needed without screen sharing ('apps': app windows streamed from it)
    // Phone and tablet viewers of this Mac's screen: owner -> () => the display id it shows now (or null).
    this.phoneViewers = new Map();
    this.virtualError = null;
    this.applying = null;
    this.changeTimer = null;
    this.captureUsers = new Set();
    this.dead = new Set();
    this.sourceProbes = 0;
    this.fallbackTries = 0;
    this.headlessApplied = false;
    // Only extra allocations need an immediate inventory. Ordinary topology changes are debounced below.
    const hasExtras = () => this.extras.size || this.retiringExtras.size;
    screen.on('display-added', (_event, d) => {
      if (d) {
        this.dead.delete(d.id);
        if (hasExtras()) this._observeExtraDisplay(screen.getAllDisplays().find((display) => display.id === d.id));
      }
      this._changed();
    });
    screen.on('display-removed', (_event, d) => {
      if (d && hasExtras() && !screen.getAllDisplays().some((display) => display.id === d.id)) {
        const slot = this._extraSlot(d.id);
        // An ID-only removal can be a delayed callback from an earlier allocation.
        // Only presence in the inventory can establish that an instance was enumerated.
        for (const extra of [...this.extras.values(), ...this.retiringExtras]) {
          extra.existingIds?.delete(d.id);
        }
        const current = this.extras.get(slot);
        if (current?.enumerated) this._retireExtra(current);
        if (this._reconcileRetirements() || current?.enumerated) this.applyVirtual();
      }
      this._changed();
    });
    screen.on('display-metrics-changed', (_event, d) => {
      if (d && hasExtras()) this._observeExtraDisplay(screen.getAllDisplays().find((display) => display.id === d.id));
      this._changed();
    });
    helper.on('event', (name, msg) => {
      if (name === 'displayTerminated' && msg && msg.slot > 0) {
        const current = this.extras.get(msg.slot);
        const extra = current?.instance === msg.instance ? current :
          [...this.retiringExtras].find((x) => x.slot === msg.slot && x.instance === msg.instance);
        if (extra && extra.process === this.helper.proc) {
          this._identifyExtra(extra, msg.displayId);
          extra.destroyed = true;
          this._retireExtra(extra);
          this.applyVirtual();
        }
      } else if (name === 'displayTerminated') {
        clearTimeout(this.fallbackStableTimer);
        this.virtualId = null;
        this.virtualKey = '';
        this.virtualProcess = null;
        this._changed();
      }
    });
    helper.on('exit', () => {
      this.extraSupport = null;
      const hadExtras = this.extras.size > 0;
      for (const x of this.extras.values()) {
        this._trackRetirement(x);
      }
      for (const x of this.retiringExtras) {
        if (x.process !== this.helper.proc) x.destroyed = true;
      }
      clearTimeout(this.fallbackStableTimer);
      this.virtualId = null;
      this.virtualKey = '';
      this.virtualProcess = null;
      if (hadExtras) this.emit('change');
      this._changed();
    });
  }

  _changed() {
    clearTimeout(this.changeTimer);
    this.changeTimer = setTimeout(() => { this._reconcile(); this.emit('change'); }, 300);
  }

  _usable(d, extra) {
    // A current-helper create reply and this Electron entry identify the replacement exactly.
    // An unknown ID from an exited helper still fences unrelated IDs and anonymous sources.
    const process = this.helper.proc;
    const verified = process && ((d.id === this.virtualId && this.virtualProcess === process) ||
      (extra?.ready && extra.process === process && this.guardedExtraInput()));
    return d.id > 0 && d.size.width > 0 && d.size.height > 0 && !this.dead.has(d.id) &&
      ![...this.retiringExtras].some((x) => {
        if (x.id === d.id) return true;
        const uncertain = x.existingIds && !x.existingIds.has(d.id);
        return uncertain && !(verified && x.destroyed && x.process !== process);
      });
  }

  _headless() {
    return !screen.getAllDisplays().some((d) => d.id !== this.virtualId && !this._extraSlot(d.id) && this._usable(d));
  }

  // The slot of an added virtual display with this id, else 0.
  _extraSlot(id) {
    for (const [slot, x] of this.extras) if (x.id === id) return slot;
    return 0;
  }

  // The added virtual displays as settings say (settings.virtuals), cleaned.
  wantedExtras() {
    if (!this.mesh) return [];
    const list = Array.isArray(this.getSettings().virtuals) ? this.getSettings().virtuals : [];
    const slots = new Map();
    for (const v of list) {
      if (v && Number.isInteger(v.slot) && v.slot >= 1 && v.slot <= MAX_EXTRA &&
          Number.isInteger(v.width) && v.width >= 640 && v.width <= 3840 &&
          Number.isInteger(v.height) && v.height >= 480 && v.height <= 2160 && !slots.has(v.slot)) {
        slots.set(v.slot, v);
      }
    }
    return [...slots.values()];
  }

  fallbackOnly() {
    return this.headlessApplied && !this.getSettings().virtual.enabled && this.holds.size === this.pickerHolds.size;
  }

  _fallback() {
    return this.getSettings().sharing.on && this.captureUsers.size > 0 &&
      systemPreferences.getMediaAccessStatus('screen') === 'granted' && this._headless();
  }

  captureWanted(owner, on) {
    const hadUsers = this.captureUsers.size > 0;
    if (on) this.captureUsers.add(owner);
    else this.captureUsers.delete(owner);
    if (!this.captureUsers.size) {
      clearTimeout(this.sourceProbeTimer); this.sourceProbeTimer = null;
      clearTimeout(this.fallbackStableTimer); this.fallbackTries = 0;
      if (hadUsers) {
        const hadDead = this.dead.size > 0;
        this.dead.clear(); this.sourceProbes = 0;
        if (hadDead) this._changed();
      }
    }
    this._reconcile();
  }

  uncapturable(id) {
    this.dead.add(id);
    this._probeSources();
    this._changed();
  }

  // Capture-source enumeration can briefly lag screen events. Recheck it without tearing down
  // the fallback; topology changes remain the recovery signal after this bounded startup window.
  _probeSources() {
    if (this.sourceProbeTimer || this.sourceProbes >= 3 || !this.captureUsers.size ||
        !this.getSettings().sharing.on || systemPreferences.getMediaAccessStatus('screen') !== 'granted') return;
    this.sourceProbeTimer = setTimeout(async () => {
      this.sourceProbeTimer = null;
      this.sourceProbes++;
      try {
        const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 0, height: 0 } });
        if (!this.captureUsers.size || !this.getSettings().sharing.on || systemPreferences.getMediaAccessStatus('screen') !== 'granted') return;
        let restored = false;
        for (const id of this.dead) if (sources.some((source) => source.display_id === String(id))) {
          this.dead.delete(id);
          restored = true;
        }
        if (restored) this._changed();
      } catch (_) {}
      if (this.dead.size) this._probeSources();
    }, 2000 * (1 << this.sourceProbes));
  }

  _reconcile() {
    if (this._reconcileRetirements()) this.applyVirtual();
    if (this.reconciling) return;
    this.reconciling = true;
    Promise.resolve(this.applying).then(() => {
      this.reconciling = false;
      const ids = new Set(screen.getAllDisplays().map((d) => d.id));
      for (const id of this.dead) if (!ids.has(id)) this.dead.delete(id);
      const headless = this._fallback();
      if (!this._headless()) this.fallbackTries = 0;
      if (!this.dead.size) { this.sourceProbes = 0; clearTimeout(this.sourceProbeTimer); this.sourceProbeTimer = null; }
      const missing = !screen.getAllDisplays().some((d) => d.id === this.virtualId && this._usable(d));
      if ((headless !== this.headlessApplied && (!headless || this.fallbackTries < 3)) ||
          (headless && missing && this.fallbackTries < 3)) this.applyVirtual();
    });
  }

  // A phone viewing Extend: the virtual display takes the shape of the phone's pane (shared/slot-shape.js:
  // its aspect, 2x HiDPI, a long side of at least 800 pt), in place of settings.virtual's size.
  // null = settings.virtual again.
  setOverride(o) {
    const next = o ? slotShape(o) : null;
    if (JSON.stringify(next) === JSON.stringify(this.override || null)) return;
    this.override = next;
    const v = this.getSettings().virtual;
    // Also while slot 0 is up for another reason (a phone that picked it in Multi-device holds it with
    // the shared mode on Mirror), so the phone's new shape reaches it now.
    if ((v.enabled && this.getSettings().sharing.on) || this.virtualId !== null) this.applyVirtual();
  }

  // Create, re-create or remove the virtual display to match settings.virtual. Serialized.
  applyVirtual() {
    if (this.mesh) this._retireUnwantedExtras();
    const run = async () => {
      const v = this.getSettings().virtual;
      this.virtualError = null;
      const headless = this._fallback();
      this.headlessApplied = headless;
      try {
        // The virtual display exists only while this Mac's screen is shared in Extend mode (no empty
        // extra monitor), or while something holds it, in Mirror mode too: this Mac's apps open on
        // the other computer ('apps-open'), windows moved there ('apps').
        if (!headless && !this.holds.size && !(v.enabled && this.getSettings().sharing.on)) {
          clearTimeout(this.fallbackStableTimer);
          if (this.virtualId !== null) await this.helper.request('destroyDisplay');
          this.virtualId = null;
          this.virtualKey = '';
          this.virtualProcess = null;
          return;
        }
        const size = this.override || v;
        // Already there as asked: keep it (re-creating it pulls it from under a capture that just
        // started on it; several callers apply at once when sharing starts).
        const key = JSON.stringify([size.width, size.height, !!size.hiDPI, v.hz || 60]);
        if (this.virtualId !== null && key === this.virtualKey && screen.getAllDisplays().some((d) => d.id === this.virtualId && this._usable(d))) return;
        if (headless) this.fallbackTries++;
        const process = this.helper.proc;
        // Already up on this helper: the new shape goes to the same display in place, so its id and
        // the windows on it stay (a rotation, a fold, another device). The helper makes it again,
        // and logs why, when macOS refuses that.
        const reshape = this.virtualId !== null && this.virtualProcess === process &&
          screen.getAllDisplays().some((d) => d.id === this.virtualId && this._usable(d));
        const before = this.virtualId;
        const r = await this.helper.request('createDisplay', {
          width: size.width, height: size.height, hiDPI: !!size.hiDPI, hz: v.hz || 60, name: 'TwinDesk',
          ...(reshape ? { reshape: true } : {}),
        });
        if (this.helper.proc !== process) return;
        this.dead.delete(r.displayId);
        this.virtualId = r.displayId;
        // Kept as done only when macOS shows the asked mode (the helper's modeApplied): otherwise the
        // next apply asks for this size again instead of taking the display as it is.
        this.virtualKey = r.modeApplied === false ? '' : key;
        this.virtualProcess = process;
        const how = (!reshape ? '' : r.reshaped === true && r.displayId === before ? ', reshaped in place' : ', made again') +
          (r.modeApplied === false ? ', mode not applied' : '');
        console.log(`[displays] virtual display ${r.displayId}: ${size.width}x${size.height} pt, ${r.pixelWidth}x${r.pixelHeight} px${how}`);
        await this._waitForDisplay(r.displayId);
        if (headless && screen.getAllDisplays().some((d) => d.id === r.displayId && this._usable(d))) {
          clearTimeout(this.fallbackStableTimer);
          this.fallbackStableTimer = setTimeout(() => {
            if (this.virtualId === r.displayId && screen.getAllDisplays().some((d) => d.id === r.displayId && this._usable(d))) this.fallbackTries = 0;
          }, 10000);
        }
      } catch (e) {
        this.virtualId = null;
        this.virtualKey = '';
        this.virtualProcess = null;
        this.virtualError = e.message;
        console.error(`[displays] virtual display: ${e.message}`);
      } finally {
        this._changed();
      }
    };
    this.applying = (this.applying || Promise.resolve()).then(run);
    if (this.mesh) this.applying = this.applying.then(() => this._applyExtras());
    return this.applying;
  }

  _wantedExtra(slot) {
    return this.getSettings().sharing.on || [...this.extraHolds.values()].includes(slot)
      ? this.wantedExtras().find((v) => v.slot === slot) : null;
  }

  holdExtra(owner, slot) {
    if (this.extraHolds.get(owner) === (slot ?? undefined)) return;
    if (slot == null) this.extraHolds.delete(owner);
    else this.extraHolds.set(owner, slot);
    return this.applyVirtual();
  }

  _trackRetirement(x) {
    this.extras.delete(x.slot);
    this.extraInstance++;
    this.retiringExtras.add(x);
    this._observeExtraDisplay(screen.getAllDisplays().find((d) => d.id === x.id));
    x.cancelWait?.();
  }

  _retireExtra(x) {
    if (this.extras.get(x.slot) !== x) return;
    this._trackRetirement(x);
    this.emit('change'); // revoke the stream and its input before asking the helper to destroy the display
  }

  _retireUnwantedExtras() {
    const hz = this.getSettings().virtual.hz || 60;
    for (const [slot, x] of this.extras) {
      const want = this._wantedExtra(slot);
      if (want !== x.config || x.key !== extraKey(want, hz)) this._retireExtra(x);
    }
  }

  _hasPendingExtraCreate() {
    return [...this.extras.values(), ...this.retiringExtras]
      .some((x) => x.existingIds && !x.destroyed && x.process === this.helper.proc);
  }

  _observeExtraDisplay(display) {
    if (!display) return;
    const extra = this.extras.get(this._extraSlot(display.id));
    const allocations = [...this.retiringExtras].filter((x) => x.id === display.id);
    if (extra) allocations.push(extra);
    allocations.sort((a, b) => b.instance - a.instance);
    const [width, height] = electronPixels(display);
    const pixels = displayMode(width, height);
    if (!extra && pixels && allocations.length && this._hasPendingExtraCreate() &&
        allocations.every((x) => !couldShowPixels(x, pixels) &&
          x.predecessors.every((old) => !couldShowPixels(old, pixels)))) {
      // Electron may enumerate a reused ID before the helper identifies the new allocation.
      return;
    }
    for (const x of allocations) {
      if (!x.enumerated && x.predecessors.length) {
        // A mode change on an older allocation can match the new create reply. Only
        // an observation outside every predecessor's possible modes proves reuse.
        if (!pixels || displayMode(display.size.width, display.size.height, width, height) !== x.mode ||
            x.predecessors.some((old) => !old.destroyed || couldShowPixels(old, pixels))) continue;
        for (const old of x.predecessors) this.retiringExtras.delete(old);
        x.predecessors = [];
      }
      x.enumerated = true;
      if (pixels && this.retiringExtras.has(x)) (x.observedPixels ??= new Set()).add(pixels);
      return; // An observation can belong to only one allocation.
    }
  }

  _identifyExtra(x, id, reply) {
    if (x.id !== null || !Number.isSafeInteger(id) || id <= 0) return;
    x.mode = displayMode(reply?.bounds?.width, reply?.bounds?.height, reply?.pixelWidth, reply?.pixelHeight);
    x.pixelModes = Array.isArray(reply?.pixelModes) && reply.pixelModes.length ? new Set(reply.pixelModes) : null;
    const confirmedPixels = displayMode(reply?.pixelWidth, reply?.pixelHeight);
    if (confirmedPixels) x.pixelModes?.add(confirmedPixels);
    const prior = [...this.retiringExtras].filter((old) => old.id === id && old.instance < x.instance);
    // A predecessor can disappear while its unresolved replacement is still fenced.
    x.predecessors = [...new Set(prior.flatMap((old) => [old, ...old.predecessors]))];
    x.id = id;
    x.existingIds = null;
    x.enumerated = false;
    this._observeExtraDisplay(screen.getAllDisplays().find((d) => d.id === id));
    // A slot made again (macOS gave it a new id) keeps the devices it was shared to: they follow the
    // id. Only the live allocation speaks for the slot; a retiring predecessor is not the slot.
    if (this.extras.get(x.slot) === x) {
      const was = this.extraLast.get(x.slot);
      this.extraLast.set(x.slot, id);
      if (reply && Number.isSafeInteger(was) && was > 0 && was !== id) this.emit('extra-moved', was, id);
    }
  }

  _reconcileRetirements() {
    if (!this.retiringExtras.size && !this.extras.size) return false;
    const inventory = new Map(screen.getAllDisplays().map((d) => [d.id, d]));
    for (const id of new Set([...this.retiringExtras, ...this.extras.values()].map((x) => x.id))) {
      this._observeExtraDisplay(inventory.get(id));
    }
    const pending = this._hasPendingExtraCreate();
    let released = false;
    for (const x of this.retiringExtras) {
      // A create that has yet to identify its display can still return this ID.
      if (x.id !== null && pending) continue;
      // If the display never appeared, an empty inventory can still be followed by a late add.
      if (x.destroyed && !inventory.has(x.id) && (x.enumerated || (x.id === null && !x.existingIds))) {
        this.retiringExtras.delete(x);
        released ||= !!this._wantedExtra(x.slot) && !this.extras.has(x.slot);
      }
    }
    return released;
  }

  async _destroyExtra(x) {
    if (x.destroyed || x.process !== this.helper.proc) return;
    try {
      const reply = await this.helper.request('destroyDisplay', { slot: x.slot, instance: x.instance });
      if (x.process !== this.helper.proc || !this.retiringExtras.has(x)) return;
      this._identifyExtra(x, reply?.displayId);
      if (reply?.displayId === null) x.existingIds = null;
      x.destroyed = true;
      this._changed();
    } catch (e) {
      if (x.destroyed || x.process !== this.helper.proc) return;
      console.error(`[displays] retiring virtual display ${x.slot}: ${e.message}`);
      if (x.retirementRetryScheduled) return;
      x.retirementRetryScheduled = true;
      this.retirementTimer ??= setTimeout(() => {
        this.retirementTimer = null;
        if ([...this.retiringExtras].some((extra) => !extra.destroyed && extra.process === this.helper.proc)) this.applyVirtual();
      }, RETRY_RETIREMENT_MS).unref();
    }
  }

  extraStartsUnsupported() {
    return !!this.helper.proc && this.extraSupport?.process === this.helper.proc && !this.extraSupport.guarded;
  }

  guardedExtraInput() {
    return !!this.helper.proc && this.extraSupport?.process === this.helper.proc && this.extraSupport.guarded;
  }

  async _probeExtraSupport() {
    const helperProcess = this.helper.proc;
    if (!helperProcess || this.extraSupport?.process === helperProcess) return;
    let guarded = false;
    try {
      const reply = await this.helper.request('virtualDisplaySlots');
      guarded = reply.maxSlot >= MAX_EXTRA && reply.guardedInput === true;
    } catch (error) {
      // An old helper's reply is definitive. A timeout or outage can recover on the next apply.
      if (error.message !== 'unknown cmd virtualDisplaySlots') return;
    }
    if (this.helper.proc === helperProcess) {
      this.extraSupport = { process: helperProcess, guarded };
      if (!guarded) this._changed();
    }
  }

  // Run in the slot-0 queue. Recheck the live settings after each asynchronous helper reply.
  async _applyExtras() {
    this._retireUnwantedExtras();
    for (const x of this.retiringExtras) await this._destroyExtra(x);
    this._reconcileRetirements();
    if (!this.wantedExtras().some(({ slot }) => this._wantedExtra(slot))) return;
    // Older helpers would interpret a nonzero slot as slot 0. Probe before sending any slot commands.
    await this._probeExtraSupport();
    for (const { slot } of this.wantedExtras()) {
      const v = this._wantedExtra(slot);
      if (!v || this.extras.has(slot) || !this.guardedExtraInput()) continue;
      const displays = screen.getAllDisplays();
      if ([...this.retiringExtras].some((x) => x.slot === slot &&
          (!x.destroyed || displays.some((d) => d.id === x.id)))) continue;
      const hz = this.getSettings().virtual.hz || 60;
      // Electron can see the new screen before the helper finishes selecting its mode.
      // Hold newly enumerated IDs until the helper identifies which one it created.
      const x = { slot, id: null, process: this.helper.proc, config: v, key: extraKey(v, hz),
        instance: ++this.extraInstance, enumerated: false, existingIds: new Set(displays.map((d) => d.id)) };
      this.extras.set(slot, x);
      try {
        const r = await this.helper.request('createDisplay', {
          slot, instance: x.instance, width: v.width, height: v.height, hiDPI: !!v.hiDPI, hz,
          name: v.name || `TwinDesk ${slot + 1}`,
        });
        if (this.extras.get(slot) !== x && !this.retiringExtras.has(x)) continue;
        if (r.instance !== x.instance || !Number.isSafeInteger(r.displayId) || r.displayId <= 0 ||
            r.displayId === this.virtualId || this._extraSlot(r.displayId)) throw new Error('invalid display reply');
        this._identifyExtra(x, r.displayId, r);
        if (x.process !== this.helper.proc || this.extras.get(slot) !== x) continue;
        if ([...this.retiringExtras].some((retired) => retired.id === x.id && !retired.destroyed)) {
          throw new Error('display ID is still retiring');
        }
        this.dead.delete(x.id);
        await this._waitForDisplay(x.id, x);
        this._observeExtraDisplay(screen.getAllDisplays().find((d) => d.id === x.id));
        if (x.process !== this.helper.proc || this.extras.get(slot) !== x) continue;
        if (this._wantedExtra(slot) !== v || x.key !== extraKey(v, this.getSettings().virtual.hz || 60)) {
          this._retireExtra(x);
          await this._destroyExtra(x);
          continue;
        }
        x.ready = true;
        this._changed();
      } catch (e) {
        if (this.extras.get(slot) === x) {
          this._retireExtra(x);
          await this._destroyExtra(x);
        }
        console.error(`[displays] added virtual display ${slot}: ${e.message}`);
      }
    }
  }

  extraDisplay(slot) {
    return this.list().find((d) => d.extra === slot) || null;
  }

  // The display id a slot's current allocation has, even when the settings no longer list it:
  // removeVirtual tells the streams before the removal is applied.
  extraOwned(slot) {
    const x = this.extras.get(slot);
    return x && Number.isSafeInteger(x.id) && x.id > 0 ? x.id : null;
  }

  extrasView() {
    return this.wantedExtras().map((v) => {
      const d = this.extraDisplay(v.slot);
      if (!this.extraConfigs.has(v)) this.extraConfigs.set(v, ++this.extraConfigId);
      return { slot: v.slot, name: v.name || '', width: v.width, height: v.height, hiDPI: !!v.hiDPI,
        displayId: d?.id ?? null, instance: d?.extraInstance ?? null, configId: this.extraConfigs.get(v) };
    });
  }

  extraConfig(slot, id) {
    return Number.isSafeInteger(id) ? this.wantedExtras().find((v) => v.slot === slot && this.extraConfigs.get(v) === id) : null;
  }

  // Needed (or not any more) without screen sharing. Resolves once it is applied.
  hold(reason, on, picker = false) {
    if (on && picker) this.pickerHolds.add(reason);
    else this.pickerHolds.delete(reason);
    if (this.holds.has(reason) === !!on) return this.applying || Promise.resolve();
    if (on) this.holds.add(reason);
    else this.holds.delete(reason);
    return this.applyVirtual();
  }

  // A phone or tablet viewer opened (shows: () => the display id it captures now) or closed (null).
  phoneView(owner, shows) {
    if (typeof shows === 'function') this.phoneViewers.set(owner, shows);
    else this.phoneViewers.delete(owner);
  }

  // Slot 0 is on a phone or tablet right now. Then other users do not take it: Apps › Open on a
  // virtual display opens on the shared screen instead ('apps-open' is not held), and Move windows parks
  // past the screens' edge. Nothing is moved off it, and only a phone's own pane reshapes it.
  phoneOnSlot0() {
    if (this.virtualId === null) return false;
    for (const shows of this.phoneViewers.values()) if (shows() === this.virtualId) return true;
    return false;
  }

  // Where Move windows parks a window: the virtual display, unless a phone or tablet shows it (null:
  // past the screens' edge, appsend.js _edge).
  parkBounds() {
    return this.phoneOnSlot0() ? null : this.virtualBounds();
  }

  // The virtual display's bounds (points), or null.
  virtualBounds() {
    const d = this.virtualId !== null && screen.getAllDisplays().find((x) => x.id === this.virtualId);
    return d ? d.bounds : null;
  }

  _waitForDisplay(id, extra) {
    if (screen.getAllDisplays().some((d) => d.id === id)) return Promise.resolve();
    return new Promise((resolve) => {
      const done = () => {
        clearTimeout(timer);
        screen.removeListener('display-added', onAdded);
        if (extra) extra.cancelWait = null;
        resolve();
      };
      const onAdded = (_e, d) => d.id === id && done();
      const timer = setTimeout(() => {
        console.error(`[displays] display ${id} did not appear within ${WAIT_DISPLAY_MS} ms`);
        done();
      }, WAIT_DISPLAY_MS);
      if (extra) extra.cancelWait = done;
      screen.on('display-added', onAdded);
    });
  }

  list() {
    const primary = screen.getPrimaryDisplay().id;
    const pending = [...this.extras.values()].find((x) => x.existingIds);
    return screen.getAllDisplays().flatMap((d) => {
      const slot = this._extraSlot(d.id);
      const extra = this.extras.get(slot);
      if (!this._usable(d, extra) || (pending && !pending.existingIds.has(d.id))) return [];
      if (extra && (!extra.ready || (extra.predecessors.length && !extra.enumerated) ||
          this._wantedExtra(slot) !== extra.config)) return [];
      return [{
        id: d.id,
        label: d.id === this.virtualId ? 'TwinDesk (virtual)' : extra ? extra.config.name || `TwinDesk ${slot + 1}`
          : d.label || (d.internal ? 'Built-in display' : `Display ${d.id}`),
        width: d.size.width,
        height: d.size.height,
        pixelWidth: Math.round(d.size.width * d.scaleFactor),
        pixelHeight: Math.round(d.size.height * d.scaleFactor),
        bounds: d.bounds,
        virtual: d.id === this.virtualId,
        ...(extra ? { extra: slot, extraInstance: extra.instance } : {}),
        primary: d.id === primary,
        hz: d.displayFrequency || 60,
      }];
    });
  }

  // A blank capture-source ID needs a single ordinary screen in both inventories.
  // The native slot can outlast the wait for Electron to report it.
  unnamedSourceFence(target) {
    if (target.extra || this.extras.size || this.retiringExtras.size ||
        (this.virtualId !== null && this.virtualId !== target.id)) return null;
    const all = screen.getAllDisplays();
    return all.length === 1 && all[0].id === target.id && this._usable(all[0]) ? this.extraInstance : null;
  }

  // The display to share right now (an entry of list()), or null.
  target(inventory) {
    const settings = this.getSettings();
    const all = (inventory ?? this.list()).filter((d) => !d.extra);
    const physical = all.find((d) => d.primary && !d.virtual) || all.find((d) => !d.virtual);
    const virtual = all.find((d) => d.virtual);
    // Apps open on slot 0 always take priority. Picker holds only keep it available
    // for their own captures, including while the last hold's removal is pending.
    if (virtual && this.holds.has('apps-open')) return virtual;
    const sharedVirtual = virtual && (!this.mesh || this.holds.size > this.pickerHolds.size ||
      (settings.virtual.enabled && settings.sharing.on) || (!physical && this._fallback()));
    const want = settings.sharing.displayId;
    const picked = want != null && all.find((d) => d.id === want);
    if (picked && (!picked.virtual || sharedVirtual)) return picked;
    // A saved display that disappeared still falls back to physical Mirror when available.
    if (want != null && settings.virtual?.enabled === false && physical) return physical;
    return (sharedVirtual && virtual) || physical || null;
  }
}

module.exports = { Displays, MAX_EXTRA };
