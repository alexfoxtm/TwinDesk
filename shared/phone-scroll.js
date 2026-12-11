// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Android phone windows scale a pixel wheel into notches (Mac 1/40, Windows and Linux 1/100)
// and scrcpy delivers that notch count as AXIS_VSCROLL. Android then scrolls
// (int)(notch * scrollFactor), and scrollFactor is 64dp (config_verticalScrollFactor): below
// 1/64 of a notch the cast is 0 on an mdpi screen, so a slow trackpad never moves the list.
// Sub-step notches add up; each finished step is sent and the rest stays. A line-mode wheel
// is already one notch, so it is not scaled and it does not spend the pixel remainder.
// A density below 1 would need a smaller step. 1/64 is the framework's own factor, and anything
// smaller is a scroll an mdpi phone already casts away.
// A controlled iPhone is not this path: its wheel is one swipe per event (phoneview-renderer.js
// when phoneOS is ios). iosPhoneWindow is that window.
//   const s = new PhoneScroll(); s.wheel(dx, dy, deltaMode, pixelScale) → { hs, vs }
//   both 0: nothing to send yet. +vs is up, as scrcpy.js.
(function () {
  'use strict';

  const PHONE_SCROLL_STEP = 1 / 64;

  function take(rest, delta, scale, line) {
    if (!Number.isFinite(delta)) return { send: 0, rest };
    if (line) return { send: delta, rest };
    if (!Number.isFinite(scale)) return { send: 0, rest };
    const total = rest + delta * scale;
    const steps = Math.trunc(total / PHONE_SCROLL_STEP);
    if (!steps) return { send: 0, rest: total };
    const send = steps * PHONE_SCROLL_STEP;
    return { send, rest: total - send };
  }

  function PhoneScroll() {
    this.restX = 0;
    this.restY = 0;
  }

  PhoneScroll.prototype.wheel = function (deltaX, deltaY, deltaMode, pixelScale) {
    const line = deltaMode === 1;
    const x = take(this.restX, deltaX, pixelScale, line);
    const y = take(this.restY, deltaY, pixelScale, line);
    if (!line) {
      this.restX = x.rest;
      this.restY = y.rest;
    }
    return { hs: x.send ? -x.send : 0, vs: y.send ? -y.send : 0 };
  };

  // An iPhone picture (its cable, a relay that is not Android, or a native iOS screen). A USB
  // window with control still counts: the Mac leaves screenOS unset so the wheel listener stays.
  function iosPhoneWindow(view) {
    const v = view || {};
    return Boolean(v.usb || v.ios || (v.native && v.os === 'ios') || (v.relay && v.relay.os !== 'android'));
  }

  if (typeof module !== 'undefined' && module.exports) module.exports = { PhoneScroll, PHONE_SCROLL_STEP, iosPhoneWindow };
  if (typeof window !== 'undefined') window.PhoneScroll = PhoneScroll;
})();
