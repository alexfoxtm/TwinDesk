// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Mac's pointer over the picture a phone or tablet watches, for its full-screen viewer:
// pointer-only screen.state updates ({pointer: {x, y}} normalized to the display that viewer is
// shown, {pointer: null} to hide it). They go only while that viewer says its picture fills the
// screen (screen.policy full) and a stream is running, and only when the position changed.
// The viewer draws the overlay (viewer.js, shared/viewer-pointer.js); an app that does not know
// the field ignores it, and no pointer means no overlay, as before.
'use strict';

const { screen } = require('electron');
const P = require('../shared/protocol.js');

const INTERVAL_MS = 50; // 20 a second, and only while the pointer moves
const round = (n) => Math.round(n * 10000) / 10000;

class PointerFeed {
  // target() -> the display the viewer is shown ({ bounds } in DIP), or null.
  // send(message) -> to that viewer.
  constructor(target, send) {
    this.target = target;
    this.send = send;
    this.timer = null;
    this.at = null; // the last sent position as "x,y", or null when hidden
  }

  set(on) {
    if (on === !!this.timer) return;
    if (on) this.timer = setInterval(() => this._tick(), INTERVAL_MS);
    else this.stop();
  }

  stop() {
    clearInterval(this.timer);
    this.timer = null;
    this._at(null);
  }

  _tick() {
    const d = this.target();
    const b = d && d.bounds;
    if (!b || !(b.width > 0) || !(b.height > 0)) return this._at(null);
    // Both are DIP: the cursor point is global, the display's bounds are where it sits.
    const p = screen.getCursorScreenPoint();
    this._at({ x: round((p.x - b.x) / b.width), y: round((p.y - b.y) / b.height) });
  }

  _at(pos) {
    const key = pos ? `${pos.x},${pos.y}` : null;
    if (key === this.at) return;
    this.at = key;
    this.send({ t: P.T.SCREEN_STATE, pointer: pos });
  }
}

module.exports = { PointerFeed };
