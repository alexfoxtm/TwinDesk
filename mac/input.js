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

const IN_TYPES = [P.T.IN_MOVE, P.T.IN_DOWN, P.T.IN_UP, P.T.IN_WHEEL, P.T.IN_KEY_DOWN, P.T.IN_KEY_UP, P.T.IN_TEXT];
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

// in.kd's mods (1 Shift, 2 Control, 4 Option, 8 Command) as this Mac's keys: with the Ctrl/Cmd
// swap the viewer's Control is Command here and its Command is Control (P.mapKeyFromOtherPlatform).
const modsHere = (mods, swap) => (swap ? (mods & 5) | ((mods & 2) << 2) | ((mods & 8) >> 2) : mods);

// The text-field check after a tap (`screen.textFocus`). Android asks after every primary release. An iOS viewer
// asks only for a tap it numbered itself (`focus` on that tap's in.mu). The number is not a permission: the release must first be input
// this Mac accepted and injected.
const focusToken = (msg) => (Number.isSafeInteger(msg?.focus) && msg.focus > 0 ? msg.focus : 0);
const probesFocus = (os, token) => os === P.OS.ANDROID || (os === P.OS.IOS && token > 0);
// An iPhone that numbered its tap and says `focusMiss` also hears a miss: `editable: false` when the tap did
// not land in a text field (blank space or a button, also while the app keeps its last field focused). The
// helper is told where the tap landed on `target`'s display, copied from the mapping at the release. Android
// and an older iPhone never ask, so a hint to them still always means a field (Android's keyboard and an
// older iPhone's open on any hint). That release carries a number (`probe`, Input.missAt) to the helper,
// which answers only for a release it really posted.
const boundsOf = (bounds) => {
  const x = num(bounds?.x), y = num(bounds?.y), width = num(bounds?.width), height = num(bounds?.height);
  return width > 0 && height > 0 ? { x, y, width, height } : null;
};
const missPoint = (msg, os, token, target) => {
  const bounds = boundsOf(target?.bounds);
  return os === P.OS.IOS && token > 0 && msg?.focusMiss === true && bounds
    ? { x: num(msg.x), y: num(msg.y), bounds } : null;
};
// The display the release was injected on. Compared with the live list before the helper lookup and again
// before the reply (Direct and Mesh). An origin move counts even when the id and pixel size are unchanged.
const displayMapping = (target) => {
  const bounds = boundsOf(target?.bounds);
  if (!bounds || target?.id == null) return null;
  return {
    id: target.id, extra: target.extra ?? null, extraInstance: target.extraInstance ?? null,
    pixelWidth: target.pixelWidth ?? null, pixelHeight: target.pixelHeight ?? null, ...bounds,
  };
};

// Retain the original grant through queued desktop reads, display starts and AX callbacks.
function screenGate(ctx, still) {
  if (!ctx?.embeddedPeer || ctx.os !== P.OS.IOS) return still;
  const relay = ctx.screenRelay, grant = relay?.grant;
  if (!still || !grant || !relay.allows(grant)) return null;
  return () => still() && ctx.screenRelay === relay && relay.grant === grant && relay.allows(grant);
}

function screenReply(request, msg) {
  return request?.inputEpoch == null ? msg : { ...msg, session: request.session, inputEpoch: request.inputEpoch };
}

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
    this.embeddedEpoch = 0;
    this.releaseProbe = Date.now() % 0x40000000; // not reused by a restarted Mac app with the same helper

    if (bus) {
      // Only the socket a device replies on may drive input: after a reconnect or a resume, an
      // older socket's queued messages change nothing. A message the app injects itself carries
      // no ws and still runs; a carried ws is dropped when there is no reply socket.
      for (const t of IN_TYPES) bus.on(t, (msg, from, source, ws) => {
        const live = typeof bus.replySocket === 'function' ? bus.replySocket(from) : null;
        if (ws && ws !== live) return;
        if (takes(from)) this._onInput(msg, from);
      });
      bus.onPeer('closed', (id) => { if (id === this.from) this.releaseAll(); });
      bus.on(P.T.CLIP_REQUEST, (m, from, source, ws) => { // its Monitor 2 lost focus
        const live = typeof bus.replySocket === 'function' ? bus.replySocket(from) : null;
        if (ws && ws !== live) return;
        if (from === this.from) this.releaseAll();
      });
      return;
    }
    if (!listen) return; // Mesh authorizes and routes the same events before injection.
    // Only the live session's primary socket drives input. A newer client replaces the old
    // session (server.authenticate), and a resumed session keeps its old socket as a fallback
    // (server._resume): neither may inject, and what they still had queued must change nothing.
    // Messages the app injects itself carry no ws; the session's context still decides those.
    const live = (ctx, ws) => {
      const c = server.current;
      if (!c) return !ctx?.released; // the input tests' stub server tracks no session
      return !!ctx && ctx.ws === c.ws && (ws == null || ws === c.ws);
    };
    server.on('client', () => { this.focusRequest++; });
    server.on('closed', () => { this.focusRequest++; });

    for (const t of IN_TYPES) server.on(`t:${t}`, (msg, ctx, ws) => { if (live(ctx, ws)) this._onInput(msg, ctx, ws); });
    server.on('closed', () => {
      if (!server.current) this.releaseAll();
    });
    server.on(`t:${P.T.CLIP_REQUEST}`, (_msg, ctx, ws) => { if (live(ctx, ws)) this.releaseAll(); }); // Monitor 2 lost focus
  }

  // Direct has no LAN input epochs. Bind its existing Receive input decision to the
  // exact live picture for an embedded viewer, including the current display mapping.
  syncEmbedded(viewFor) {
    const ctx = this.server.current;
    const relay = ctx?.screenRelay;
    if (!ctx?.embeddedScreenInput || !relay) return;
    const view = () => this.server.current === ctx && relay.current() && relay.viewing &&
      this.enabled() && viewFor();
    const old = relay.grant;
    if (old && relay.allows(old)) return;
    if (old) {
      relay.revoke();
      this.server.send(ctx, { t: P.T.STREAM_INPUT, on: false, session: null, inputEpoch: null });
    }
    const target = view();
    if (!target || !displayMapping(target) || !relay.capture || target.session !== relay.capture) return;
    const mapping = JSON.stringify(displayMapping(target));
    const session = target.session, inputEpoch = ++this.embeddedEpoch;
    relay.grant = {
      session, inputEpoch, release: () => this.releaseAll(),
      live: () => {
        const now = view();
        return now?.session === session && now.generation === target.generation &&
          JSON.stringify(displayMapping(now)) === mapping;
      },
    };
    if (!this.server.send(ctx, { t: P.T.STREAM_INPUT, on: true, session, inputEpoch })) relay.revoke();
  }

  _onInput(msg, fromOrCtx = null, ws = null) {
    if (msg.wid != null) return; // input for one app window: appsend.js
    const ctx = fromOrCtx && typeof fromOrCtx === 'object' ? fromOrCtx : null;
    if (ctx?.embeddedPeer && ctx.os === P.OS.IOS &&
        (ctx.ws !== ws || !ctx.screenRelay?.allows(msg))) return;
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
      const still = screenGate(ctx, () => this.enabled() && samePeer());
      if (still) this.textFocus(still, (m) => this.server.sendToClient(ctx.embeddedScreenInput ? screenReply(msg, m) : m), focus, at);
    }
  }

  // missPoint with the number of the release it is for (`probe`) and the display mapping it was injected on.
  missAt(msg, os, token, target) {
    const at = missPoint(msg, os, token, target);
    if (!at) return null;
    at.probe = ++this.releaseProbe;
    at.mapping = displayMapping(target);
    return at;
  }

  // True when this release's display is still the live one. No snapshot (Android, an older iPhone, a test
  // display with no id) keeps the peer and grant checks alone.
  _mappingHeld(mapping) {
    if (!mapping) return true;
    const list = this.displays && this.displays.list;
    if (typeof list !== 'function') return true;
    const live = list.call(this.displays).find((d) => d && d.id === mapping.id && (d.extra ?? null) === mapping.extra);
    const bounds = boundsOf(live && live.bounds);
    return !!bounds && bounds.x === mapping.x && bounds.y === mapping.y &&
      bounds.width === mapping.width && bounds.height === mapping.height &&
      (live.pixelWidth ?? null) === mapping.pixelWidth && (live.pixelHeight ?? null) === mapping.pixelHeight &&
      (live.extraInstance ?? null) === mapping.extraInstance;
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
      case P.T.IN_TEXT:
        // Text no US key types (another alphabet, an accent, CJK, an emoji): the helper types it as
        // it is (Inject.type). Same 64-character limit the helper applies, in UTF-16 units.
        if (typeof msg.text !== 'string' || !msg.text.length || msg.text.length > 64) return false;
        ev = { t: msg.t, text: msg.text };
        break;
      default: // in.kd / in.ku
        if (typeof msg.code !== 'string' || msg.code.length > 32) return false;
        ev = { t: msg.t, code: swapKeys ? P.mapKeyFromOtherPlatform(msg.code) : msg.code };
        // The modifiers down at the viewer, on key-downs only: the helper lets go of one it still
        // holds for this input that isn't (Inject.settleMods). An older viewer sends none.
        if (msg.t === P.T.IN_KEY_DOWN && Number.isInteger(msg.mods) && msg.mods >= 0) {
          ev.mods = modsHere(msg.mods & 15, swapKeys);
        }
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
  // `at` (missPoint): that iPhone also hears a miss; nothing is sent when the helper can't tell, or when the
  // live display no longer matches the mapping this release was injected on (removed or moved, before the
  // lookup and again before the reply). The same peer, grant and capture checks stay in `still`.
  textFocus(still, reply, token = 0, at = null) {
    const request = ++this.focusRequest;
    const mapping = at ? at.mapping ?? null : null;
    const query = at ? { x: at.x, y: at.y, bounds: at.bounds, probe: at.probe } : null;
    setTimeout(async () => {
      const current = () => request === this.focusRequest && still() && this._mappingHeld(mapping);
      if (!current()) return;
      try {
        const focus = await this.helper.request('textFocus', query || {}, 1000);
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

module.exports = { Input, IN_TYPES, focusToken, probesFocus, screenGate, screenReply };
