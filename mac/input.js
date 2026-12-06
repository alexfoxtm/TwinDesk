// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Input inside Monitor 2 (in.* -> mac-helper `input`, keys swapped Ctrl<->Cmd when
// `swapKeys()`; a phone's stylus with its `pen`). The clipboard lives in clipboard.js.
//
// Stream input is applied only while `enabled()` is true (KVM home; switch it off).
// Everything we hold is released when the PC goes away, when Monitor 2 loses focus (Windows
// sends `clip.request` then), and when the stream restarts.
// Multi-device (`bus`, `takes(id)`): input from every device watching this Mac's stream (StreamSet
// streams to all of them), not only the selected one, whose viewers saw the picture but couldn't
// control it (#313); what one device holds is let go when another's input comes, or when it goes.
'use strict';

const P = require('../shared/protocol.js');

const IN_TYPES = [P.T.IN_MOVE, P.T.IN_DOWN, P.T.IN_UP, P.T.IN_WHEEL, P.T.IN_KEY_DOWN, P.T.IN_KEY_UP];
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

// The text-field check after a tap (`screen.textFocus`). Android asks after every primary release. An iPhone
// asks only for a tap it numbered itself (`focus` on that tap's in.mu); an iPad, or an older iPhone, sends no
// number and so is never sent the hint. The number is not a permission: the release must first be input
// this Mac accepted and injected.
const focusToken = (msg) => (Number.isSafeInteger(msg?.focus) && msg.focus > 0 ? msg.focus : 0);
const probesFocus = (os, token) => os === P.OS.ANDROID || (os === P.OS.IOS && token > 0);
// An iPhone that numbered its tap and says `focusMiss` also hears a miss: `editable: false` when the tap did
// not land in a text field (blank space or a button, also while the app keeps its last field focused). The
// helper is told where the tap landed on `target`'s display. Android and an older iPhone never ask, so a hint
// to them still always means a field (Android's keyboard and an older iPhone's open on any hint). That release
// carries a number (`probe`, Input.missAt) to the helper, which answers only for a release it really posted.
const missPoint = (msg, os, token, target) => (os === P.OS.IOS && token > 0 && msg?.focusMiss === true && target?.bounds
  ? { x: num(msg.x), y: num(msg.y), bounds: target.bounds } : null);

class Input {
  constructor(server, helper, displays, { enabled = () => true, swapKeys = () => true, bus = null, takes = () => true, listen = true, webScreen = false } = {}) {
    this.server = server;
    this.helper = helper;
    this.displays = displays;
    this.enabled = enabled;
    this.webScreen = webScreen;
    this.swapKeys = swapKeys; // (from): Ctrl and Cmd swapped for that device's keys
    this.dirty = false; // something may be held in the helper
    this.from = null; // the device whose input came last (Multi-device)
    this.focusRequest = 0;
    this.releaseProbe = Date.now() % 0x40000000; // not reused by a restarted Mac app with the same helper

    if (bus) {
      for (const t of IN_TYPES) bus.on(t, (msg, from) => takes(from) && this._onInput(msg, from));
      bus.onPeer('closed', (id) => { if (id === this.from) this.releaseAll(); });
      bus.on(P.T.CLIP_REQUEST, (m, from) => { if (from === this.from) this.releaseAll(); }); // its Monitor 2 lost focus
      return;
    }
    if (!listen) return; // Mesh authorizes and routes the same events before injection.
    server.on('client', () => { this.focusRequest++; });
    server.on('closed', () => { this.focusRequest++; });

    for (const t of IN_TYPES) server.on(`t:${t}`, (msg, ctx) => this._onInput(msg, ctx));
    server.on('closed', () => {
      if (!server.current) this.releaseAll();
    });
    server.on(`t:${P.T.CLIP_REQUEST}`, () => this.releaseAll()); // Monitor 2 lost focus
  }

  _onInput(msg, fromOrCtx = null) {
    if (msg.wid != null) return; // input for one app window: appsend.js
    const ctx = fromOrCtx && typeof fromOrCtx === 'object' ? fromOrCtx : null;
    const from = ctx ? (ctx.deviceId ?? null) : fromOrCtx;
    if (!this.enabled()) return;
    if (from !== this.from) { // another device's input: what the last one held goes
      this.releaseAll();
      this.from = from;
    }
    const swap = typeof this.swapKeys === 'function' ? !!this.swapKeys(from) : !!this.swapKeys;
    const target = this.displays.target();
    const focus = focusToken(msg);
    const asks = msg.t === P.T.IN_UP && (num(msg.b) | 0) <= 0 && probesFocus(ctx?.os, focus);
    const at = asks ? this.missAt(msg, ctx?.os, focus, target) : null;
    if (!this.inject(msg, target, { swapKeys: swap, probe: at?.probe })) return;
    const samePeer = () => ctx?.authed && ctx.ws && this.server.current?.ws === ctx.ws && this.server.current?.deviceId === ctx.deviceId;
    if (asks && samePeer()) {
      this.textFocus(() => this.enabled() && samePeer(), (m) => this.server.sendToClient(m), focus, at);
    }
  }

  // missPoint with the number of the release it is for (`probe`): give it to inject() and then to textFocus().
  missAt(msg, os, token, target) {
    const at = missPoint(msg, os, token, target);
    if (at) at.probe = ++this.releaseProbe;
    return at;
  }

  inject(msg, target, { swapKeys, meshScreen, scrollAt, probe } = {}) {
    if (swapKeys === undefined) swapKeys = typeof this.swapKeys === 'function' ? !!this.swapKeys() : !!this.swapKeys;
    else swapKeys = !!swapKeys;
    if (!target) return false;
    const route = { bounds: target.bounds };
    if (meshScreen) route.meshScreen = meshScreen;
    if (target.extra) {
      route.virtualDisplay = { slot: target.extra, id: target.id, instance: target.extraInstance };
      if (this.webScreen) route.webScreen = true;
    }
    let ev;
    switch (msg.t) {
      case P.T.IN_MOVE:
        ev = { t: msg.t, x: num(msg.x), y: num(msg.y) };
        break;
      case P.T.IN_DOWN:
      case P.T.IN_UP:
        ev = { t: msg.t, x: num(msg.x), y: num(msg.y), b: Math.max(0, Math.min(4, num(msg.b) | 0)) };
        if (probe && msg.t === P.T.IN_UP) ev.probe = probe;
        break;
      case P.T.IN_WHEEL:
        ev = { t: msg.t, dx: num(msg.dx), dy: num(msg.dy), ...scrollAt };
        break;
      default: // in.kd / in.ku
        if (typeof msg.code !== 'string' || msg.code.length > 32) return false;
        ev = { t: msg.t, code: swapKeys ? P.mapKeyFromOtherPlatform(msg.code) : msg.code };
    }
    const pen = msg.t === P.T.IN_MOVE || msg.t === P.T.IN_DOWN || msg.t === P.T.IN_UP ? P.penOf(msg.pen) : null;
    if (pen) ev.pen = pen; // a phone's stylus: a tablet pen (Inject.swift)
    if (pen && msg.t === P.T.IN_MOVE) { // the stroke's samples before this one, in order
      for (const q of P.penPoints(msg.pts, pen)) this.helper.send('input', { ev: { t: msg.t, x: q.x, y: q.y, pen: q.pen }, ...route });
    }
    if (meshScreen || (msg.t !== P.T.IN_MOVE && msg.t !== P.T.IN_WHEEL)) this.dirty = true;
    this.helper.send('input', { ev, ...route });
    return true;
  }

  // After a tap's release: is a text field focused on the Mac now? Only its role is read (TextFocus.swift),
  // never its text. `token`: the iPhone's tap number, echoed so that phone opens its keyboard for that tap only.
  // `at` (missPoint): that iPhone also hears a miss; nothing is sent when the helper can't tell.
  textFocus(still, reply, token = 0, at = null) {
    const request = ++this.focusRequest;
    setTimeout(async () => {
      const current = () => request === this.focusRequest && still();
      if (!current()) return;
      try {
        const focus = await this.helper.request('textFocus', at || {}, 1000);
        if (!current()) return;
        const secure = focus.secure === true;
        if (at) {
          if (focus.text === true) reply({ t: 'screen.textFocus', secure, focus: token });
          else if (focus.text === false) reply({ t: 'screen.textFocus', editable: false, secure, focus: token });
        } else if (focus.editable === true) {
          reply({ t: 'screen.textFocus', secure, ...(token ? { focus: token } : {}) });
        }
      } catch (_) { /* The viewer's Keyboard button remains available. */ }
    }, 150);
  }

  releaseAll() {
    this.focusRequest++;
    if (!this.dirty) return;
    this.dirty = false;
    this.helper.send('releaseAll');
  }
}

module.exports = { Input, IN_TYPES, focusToken, probesFocus };
