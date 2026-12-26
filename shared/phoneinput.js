// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The computer's mouse and keyboard on a phone without wireless debugging (the session through
// Bluetooth, or adb not set up): the same calls phone-bridge.js makes on scrcpy's control channel,
// sent as phone.in messages that TwinDesk on the phone applies itself (its Accessibility service:
// taps, drags, scrolls, typing, Back/Home/Recents). The pointer is drawn as always (phone.pointer).
// A drag is replayed as one gesture when the button comes up (Accessibility can't hold a touch
// open across messages); moves while a button is down are thinned to keep Bluetooth light.
//   phone.in {a: 'd'|'m'|'u', x, y}            touch down / move / up (phone pixels)
//   phone.in {a: 's', x, y, h, v}              scroll (wheel steps, + = up / left)
//   phone.in {a: 'k', d: 0|1, k, m}            key (Android keycode, meta state)
//   phone.in {a: 'z', x, y, from, to, vert}    pinch: two fingers from `from` px off (x, y) to `to`,
//                                              up and down when vert is 1 (shared/pinch.js)
'use strict';

const P = require('./protocol.js');

const ACTION = { DOWN: 0, UP: 1, MOVE: 2, HOVER_MOVE: 7, HOVER_EXIT: 10 }; // scrcpy.js's
const MOVE_MS = 30;
const SCROLL_MS = 60;

class PhoneInput {
  // send(msg, owner): to the phone (the session). owner (optional): owner()'s answer when the event
  // was made; a queued move or scroll keeps the owner it was scheduled for, so a send can tell
  // which phone it belongs to even after the owner changed.
  constructor(send, owner) {
    this.send = send;
    this.owner = owner || null;
    this.closed = false;
    this.lastMove = 0;
    this.pendingMove = null;
    this.moveTimer = null;
    this.scrollAcc = null;
  }

  _owner() {
    return this.owner ? this.owner() : null;
  }

  _clearMove() {
    if (this.moveTimer) clearTimeout(this.moveTimer);
    this.moveTimer = null;
    this.pendingMove = null;
  }

  _flushMove() {
    const m = this.pendingMove;
    this._clearMove();
    if (!m || this.closed) return;
    this.lastMove = Date.now();
    this.send({ t: P.T.PHONE_IN, a: 'm', x: m.x, y: m.y }, m.owner);
  }

  mouse(action, x, y, w, h, actionButton, buttons) {
    x = Math.round(x);
    y = Math.round(y);
    if (action === ACTION.HOVER_MOVE || action === ACTION.HOVER_EXIT) return; // only the pointer moves (phone.pointer)
    if (action === ACTION.MOVE) {
      const now = Date.now();
      const wait = MOVE_MS - (now - this.lastMove);
      if (wait > 0) {
        const owner = this._owner();
        const move = this.pendingMove || (this.pendingMove = {});
        move.x = x;
        move.y = y;
        move.owner = owner;
        if (!this.moveTimer) {
          this.moveTimer = setTimeout(() => {
            this.moveTimer = null;
            this._flushMove();
          }, wait);
        }
        return;
      }
      this._clearMove();
      this.lastMove = now;
      return this.send({ t: P.T.PHONE_IN, a: 'm', x, y }, this._owner());
    }
    if (actionButton !== 1) return; // the left button touches; the others are mapped to keys by the bridge
    if (action === ACTION.DOWN) this._clearMove();
    else if (this.pendingMove) this._flushMove();
    this.send({ t: P.T.PHONE_IN, a: action === ACTION.DOWN ? 'd' : 'u', x, y }, this._owner());
  }

  scroll(x, y, w, h, hs, vs) {
    const owner = this._owner();
    let acc = this.scrollAcc;
    // A queued scroll belongs to the phone that made it: send it for that owner now instead of
    // adding another phone's movement to it.
    if (acc && acc.owner !== owner) {
      if (acc.timer) clearTimeout(acc.timer);
      this.scrollAcc = null;
      if (acc.h || acc.v) this.send({ t: P.T.PHONE_IN, a: 's', x: Math.round(acc.x), y: Math.round(acc.y), h: acc.h, v: acc.v }, acc.owner);
      acc = null;
    }
    acc = acc || (this.scrollAcc = { x, y, h: 0, v: 0, owner });
    acc.h += hs;
    acc.v += vs;
    if (acc.timer) return;
    acc.timer = setTimeout(() => {
      this.scrollAcc = null;
      if (acc.h || acc.v) this.send({ t: P.T.PHONE_IN, a: 's', x: Math.round(acc.x), y: Math.round(acc.y), h: acc.h, v: acc.v }, acc.owner);
    }, SCROLL_MS);
  }

  pinch(x, y, from, to, vertical) {
    if (!this.closed) this.send({ t: P.T.PHONE_IN, a: 'z', x: Math.round(x), y: Math.round(y), from: Math.round(from), to: Math.round(to), vert: vertical ? 1 : 0 }, this._owner());
  }

  key(action, keycode, meta = 0) {
    this.send({ t: P.T.PHONE_IN, a: 'k', d: action === ACTION.DOWN ? 1 : 0, k: keycode, m: meta }, this._owner());
  }

  tap(keycode, meta = 0) {
    this.key(ACTION.DOWN, keycode, meta);
    this.key(ACTION.UP, keycode, meta);
  }

  backOrScreenOn(action) {
    if (action === ACTION.DOWN) this.tap(4); // KEYCODE_BACK
  }

  stop() {
    this._clearMove();
    if (this.scrollAcc) clearTimeout(this.scrollAcc.timer);
    this.scrollAcc = null;
    this.lastMove = 0;
  }
}

// scrcpy's synthetic finger id: SystemUI surfaces (notification shade, Quick Settings, PiP menu,
// freeform pill) and edge gestures ignore or misroute injected POINTER_MOUSE (-1) touches.
const POINTER_FINGER = -2;

function bridgeHover(ctl, k, d, hover) {
  if (k.buttons) {
    if ((k.buttons & 1) && typeof ctl.touch === 'function') ctl.touch(ACTION.MOVE, POINTER_FINGER, k.x, k.y, d.w, d.h, 1, 0, 0);
    const rest = typeof ctl.touch === 'function' ? (k.buttons & ~1) : k.buttons;
    if (rest) ctl.mouse(ACTION.MOVE, k.x, k.y, d.w, d.h, 0, rest);
  } else if (hover) {
    ctl.mouse(ACTION.HOVER_MOVE, k.x, k.y, d.w, d.h, 0, 0); // Phone › Hover (#330)
  }
}

function bridgeMouseEnd(ctl, k, d) {
  if (k.buttons) {
    if ((k.buttons & 1) && typeof ctl.touch === 'function') ctl.touch(ACTION.UP, POINTER_FINGER, k.x, k.y, d.w, d.h, 0, 0, 0);
    const rest = typeof ctl.touch === 'function' ? (k.buttons & ~1) : k.buttons;
    if (rest) ctl.mouse(ACTION.UP, k.x, k.y, d.w, d.h, rest, 0);
  }
  ctl.mouse(ACTION.HOVER_EXIT, k.x, k.y, d.w, d.h, 0, 0);
}

function bridgeButton(ctl, k, d, bit, down) {
  if (bit === 1 && typeof ctl.touch === 'function') {
    if (down) ctl.mouse(ACTION.HOVER_EXIT, k.x, k.y, d.w, d.h, 0, 0);
    ctl.touch(down ? ACTION.DOWN : ACTION.UP, POINTER_FINGER, k.x, k.y, d.w, d.h, down ? 1 : 0, 0, 0);
    return;
  }
  ctl.mouse(down ? ACTION.DOWN : ACTION.UP, k.x, k.y, d.w, d.h, bit, k.buttons);
}

module.exports = { PhoneInput, POINTER_FINGER, bridgeHover, bridgeMouseEnd, bridgeButton };
