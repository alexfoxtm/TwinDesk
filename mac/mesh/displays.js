// TwinDesk — Copyright (C) 2026 inukaasith, Erdoğan Yeşil. GPL-3.0, see LICENSE.
// ../displays.js and what screen sharing per device needs of it (streams.js, shared/screen-mesh.js).
'use strict';

const { Displays, MAX_EXTRA } = require('../displays');
const Spaces = require('../../shared/mac-spaces.js');

class MeshDisplays extends Displays {
  constructor(helper, getSettings) {
    super(helper, getSettings, { mesh: true });
  }

  byId(id) {
    return this.list().find((d) => d.id === Number(id)) || null;
  }

  virtualTarget() {
    return this.list().find((d) => d.virtual) || null;
  }

  mirrorFallback() {
    return this._fallback() ? this.virtualTarget() : null;
  }

  mirrorTarget() {
    const physical = this.list().filter((d) => !d.virtual && !d.extra);
    return physical.find((d) => d.primary) || physical[0] || this.mirrorFallback();
  }

  viewerOffer(remote, allowSlots = true) {
    const configurations = this.wantedExtras();
    const list = this.list();
    const meshSlots = Array.from({ length: allowSlots ? MAX_EXTRA : 0 }, (_, index) => {
      const slot = index + 1;
      const displayId = list.find((d) => d.extra === slot)?.id;
      return { slot, name: configurations.find((v) => v.slot === slot)?.name || `TwinDesk ${slot + 1}`,
        displayId, selectable: displayId != null || !this.extraStartsUnsupported() };
    });
    return { ...Spaces.catalogOffer(list, { remote, held: this.holds.has('apps-open'), mesh: true, meshSlots }),
      mirrorFallback: this.mirrorFallback()?.id };
  }

  async startViewerSlot(slot, save, owner, still = () => true) {
    if (!Number.isInteger(slot) || slot < 1 || slot > MAX_EXTRA) return null;
    const configured = this.wantedExtras().find((v) => v.slot === slot);
    if (!this.extraDisplay(slot)) {
      await this._probeExtraSupport();
      if (!still() || this.extraStartsUnsupported()) return null;
    }
    const list = this.wantedExtras();
    if (configured && !list.includes(configured)) return null;
    const config = list.find((v) => v.slot === slot) || { slot, name: `TwinDesk ${slot + 1}`, width: 1920, height: 1080, hiDPI: false };
    if (!list.includes(config)) {
      this.getSettings().virtuals = [...list, config];
      save();
    }
    const applying = owner && this.holdExtra(owner, slot);
    if (!this.extraDisplay(slot)) await (applying || this.applyVirtual());
    return this.wantedExtras().includes(config) ? this.extraDisplay(slot) : null;
  }

  // This Mac's displays as the screen-mesh model (shared/screen-mesh.js): physical pixels, positions
  // relative to the main display (negative x and y are normal).
  model() {
    const all = this.list();
    const main = all.find((d) => d.primary) || all[0];
    if (!main) return [];
    return all.map((d) => {
      const k = d.width ? d.pixelWidth / d.width : 1;
      return { id: String(d.id), name: d.label, x: Math.round((d.bounds.x - main.bounds.x) * k), y: Math.round((d.bounds.y - main.bounds.y) * k), w: d.pixelWidth, h: d.pixelHeight, scale: k, primary: d.primary };
    });
  }
}

module.exports = { Displays: MeshDisplays };
