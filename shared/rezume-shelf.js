// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// ReZume shows the latest offer as a silent notification and a badged Dock icon (mac/dockstub.js).
// opts: rezume, cfg() → settings.rezume, peerName(), appIcon (path, when the offer has none),
//   badge? (path: TwinDesk's icon, default appIcon),
//   dock? {show(o, take, dismiss), hide()} (o.icon there is already badged).
'use strict';

const { Notification, nativeImage } = require('electron');

const what = (o) => (o.kind === 'web' ? hostOf(o.url) : o.kind === 'doc' ? o.name : o.appName || 'App');
const hostOf = (u) => { try { return new URL(u).host; } catch (_) { return ''; } };

// `base` with `badge` in its bottom-right corner (a third of it), as a new image. Both are
// nativeImages; the bitmaps are premultiplied BGRA, so "over" is src + dst × (1 − src alpha).
function badged(base, badge, size = 256) {
  try {
    if (!base || base.isEmpty() || !badge || badge.isEmpty()) return base;
    const b = base.resize({ width: size, height: size, quality: 'best' });
    const bs = Math.round(size * 0.4);
    const m = badge.resize({ width: bs, height: bs, quality: 'best' });
    const out = Buffer.from(b.toBitmap());
    const src = m.toBitmap();
    if (out.length !== size * size * 4 || src.length !== bs * bs * 4) return base;
    const x0 = size - bs, y0 = size - bs;
    for (let y = 0; y < bs; y++) {
      for (let x = 0; x < bs; x++) {
        const si = (y * bs + x) * 4;
        const a = src[si + 3];
        if (!a) continue;
        const di = ((y0 + y) * size + x0 + x) * 4;
        const k = 1 - a / 255;
        for (let c = 0; c < 4; c++) out[di + c] = Math.min(255, Math.round(src[si + c] + out[di + c] * k));
      }
    }
    const img = nativeImage.createFromBitmap(out, { width: size, height: size });
    return img.isEmpty() ? base : img;
  } catch (_) {
    return base;
  }
}

class ReZumeShelf {
  constructor(opts) {
    Object.assign(this, opts);
    this.note = null;
    this.shown = null; // the offer the Dock shows
    const h = this.rezume;
    h.on('offer', (o) => this._show(o));
    h.on('gone', () => this._hide());
    h.on('change', () => this._sync());
  }

  _icon(o) {
    try {
      if (o.icon) {
        const img = require('./imgsize.js').fromDataURL(nativeImage, o.icon, require('./imgsize.js').PIXELS.ICON);
        if (!img.isEmpty()) return img;
      }
    } catch (_) { /* not an image */ }
    return this.appIcon ? nativeImage.createFromPath(this.appIcon) : undefined;
  }

  _badge() {
    const p = this.badge || this.appIcon;
    if (this._badgeImg === undefined) this._badgeImg = p ? nativeImage.createFromPath(p) : null;
    return this._badgeImg && !this._badgeImg.isEmpty() ? this._badgeImg : null;
  }

  // The Dock icon: the app's with TwinDesk in the corner (only TwinDesk's when the offer has none).
  _barIcon(o) {
    const own = o.icon ? this._icon(o) : null;
    if (!own || own.isEmpty() || process.platform === 'win32') return own || this._icon(o); // Windows: the overlay icon
    return badged(own, this._badge());
  }

  _show(o) {
    const c = this.cfg();
    const from = this.peerName();
    const title = o.title || what(o);
    if (c.notify && Notification.isSupported()) {
      if (this.note) this.note.close(); // the last one only: every tab there would leave one here
      this.note = new Notification({ title: 'Continue from ' + from, body: title + (what(o) && what(o) !== title ? '\n' + what(o) : ''), icon: this._icon(o), silent: true });
      this.note.on('click', () => this.rezume.incoming && this.rezume.incoming.id === o.id && this.rezume.take());
      this.note.show();
    }
    if (c.taskbar) this._bar(o);
  }

  _bar(o) {
    this.shown = o;
    const take = () => { if (this.rezume.incoming && this.rezume.incoming.id === o.id) this.rezume.take(); this._hide(); };
    const dismiss = () => { this.rezume.dismiss(o.id); this._hide(); };
    if (this.dock) {
      const icon = o.icon ? this._barIcon(o) : null;
      return void this.dock.show(icon && !icon.isEmpty() ? { ...o, icon: icon.toDataURL() } : o, take, dismiss);
    }
  }

  _hide() {
    this.shown = null;
    if (this.dock) this.dock.hide();
    if (this.note) { this.note.close(); this.note = null; }
  }

  // Settings changed: what's shown follows.
  _sync() {
    const c = this.cfg();
    const i = this.rezume.incoming;
    if (!i) return this.shown && this._hide();
    if (!c.taskbar && this.shown) {
      this.shown = null;
      if (this.dock) this.dock.hide();
    } else if (c.taskbar && (!this.shown || this.shown.id !== i.id)) this._bar(i);
    if (!c.notify && this.note) { this.note.close(); this.note = null; }
  }

  shutdown() {
    this._hide();
  }
}

module.exports = { ReZumeShelf, badged };
