// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Mac apps on the PC: app list, launch, and the windows of launched
// apps as rectangles normalized over the stream picture, so the PC crops each into its own window.
// ReZume sends an app that is already open the same way (adopt): independent of "apps.offer", and
// closing its copy on the PC stops only that copy (the window stays open here).
//
// Events: 'change' — this.view changed.
'use strict';

const { EventEmitter } = require('events');
const P = require('../shared/protocol.js');

const POLL_MS = 100; // ≤ 10 app.windows per second, only when something changed
const IDLE_OFF_MS = 8000; // no app windows this long: the screen share we turned on goes off again

// The same screen: its id and, for an app display, the same allocation (entries of displays.js list(), made anew
// on each call).
function sameScreen(a, b) {
  return !!a && !!b && a.id === b.id && a.extraInstance === b.extraInstance;
}

// The same screen, where it was, at the same size.
function sameDisplay(a, b) {
  return sameScreen(a, b) && a.pixelWidth === b.pixelWidth && a.pixelHeight === b.pixelHeight &&
    a.bounds.x === b.bounds.x && a.bounds.y === b.bounds.y &&
    a.bounds.width === b.bounds.width && a.bounds.height === b.bounds.height;
}

class Apps extends EventEmitter {
  // allows(): "Let {name} open this Mac's apps" for the device it serves, its own pair (shared/consent.js)
  constructor({ server, helper, displays, stream, getSettings, allows = null }) {
    super();
    Object.assign(this, { server, helper, displays, stream, getSettings, allows });
    this.launched = new Map(); // bundle id -> { pid, name, rz?, skip?, home? }
    this.launchedFor = null; // the device they were opened for
    this.opening = 0; // apps being opened right now
    this.lastKey = '';
    this.windows = []; // the list last sent
    this.windowsFor = null; // the device it was sent to
    this.sentOn = null; // the display this.windows are cropped from, while the PC has them open
    this.timer = null;
    // A capture that restarts for another display tells it here before the new picture is offered (stream 'change').
    if (stream && typeof stream.on === 'function') stream.on('change', () => this._retarget());
    // Opening an app turns screen sharing on if it was off; it goes off again when the apps are
    // done. setSharing(on) is wired by main (ipc actions).
    this.setSharing = null;
    this.autoShare = false;
    this.emptySince = 0;

    const on = (t, fn) => server.on(`t:${t}`, (m, ctx, ws) => this._live(ctx, ws) && fn(m));
    on(P.T.APPS_LIST, () => this._list());
    on(P.T.APP_LAUNCH, (m) => this._launch(String(m.id || '')));
    // Only a window listed to it (_mine): the helper raises or closes any window of this Mac.
    on(P.T.APP_FOCUS, (m) => this._mine(Number(m.wid)) && this.helper.request('appFocus', { wid: Number(m.wid) }).catch(() => {}));
    on(P.T.APP_CLOSE, (m) => this._mine(Number(m.wid)) && !this._unfollow(Number(m.wid)) && this.helper.request('appClose', { wid: Number(m.wid) }).catch(() => {}));
    server.on('client', () => { // another device: the windows listed to the last one are not its, nor are its apps
      if (this._servedId() !== this.windowsFor) this.windows = [];
      if (!this.launched.size || this._servedId() === this.launchedFor) return;
      this.unadopt(); // ReZume's windows back where they were here
      this.launched.clear(); // the others stay open here; _idle ends the polling and the screen share they turned on
      this.sentOn = null;
    });
    server.on('closed', () => {
      if (!server.current) {
        this.unadopt(); // ReZume's windows back where they were here
        this.windows = [];
        this.sentOn = null;
        this._stopPolling();
        this._holdVirtual(false);
        if (this.autoShare && this.setSharing) this.setSharing(false, 'apps');
        this.autoShare = false;
      }
    });
  }

  get enabled() {
    if (this.allows) return !!this.allows();
    return this.getSettings().apps.offer !== false;
  }

  // Only the live session's own socket may list, launch, focus or close apps. A socket it
  // replaced still delivers messages for a moment; they do nothing. The Mesh hands a feature
  // a new view on every read (shared/hub-route.js), so there the session is matched by its
  // device and by the ingress socket the route already checked (conn is null once replaced).
  _live(ctx, ws) {
    const c = this.server.current;
    if (!ctx) return !ws; // nothing names the sender (an in-process caller or a test)
    if (!c) return false;
    if (ctx !== c) {
      if (typeof ctx.source !== 'function' || ctx.deviceId !== c.deviceId) return false;
      if ('conn' in ctx && !ctx.conn) return false;
    }
    return !ws || (ws.detached !== true && (ws === c.ws || ws === c.alt || ws === ctx.ws || ws === ctx.alt));
  }

  // A window this Mac last listed to that computer (ReZume's too, which the Apps switch doesn't stop).
  _mine(wid) {
    return this.windows.some((w) => w.wid === wid);
  }

  // Apps no longer followed: their windows are not that computer's any more.
  _dropWindows() {
    this.windows = this.windows.filter((w) => this.launched.has(w.id));
  }

  async _list() {
    const reply = (apps, why) => this.server.sendToClient({ t: P.T.APPS_RESULT, apps, ...(why ? { why } : {}) });
    if (!this.enabled) return reply([], 'off');
    const servedTo = this._servedId();
    let apps = [], why;
    try {
      apps = (await this.helper.request('appsList', {}, 20000)).apps;
    } catch (e) {
      why = e.message;
    }
    if (this._servedId() !== servedTo) return; // another device took over meanwhile: it did not ask
    if (!this.enabled) return reply([], 'off');
    reply(apps, why);
  }

  // Opens it (or finds it running). Until that is done the idle time does not run (_idle).
  async _open(id) {
    this.opening++;
    try {
      return await this.helper.request('appLaunch', { appId: id }, 20000);
    } finally {
      this.opening--;
    }
  }

  // Nothing came of opening an app: the screen share it turned on still ends (_idle).
  _endShare() {
    if (this.autoShare && !this.timer) this.timer = setInterval(() => this._poll(), POLL_MS);
  }

  async _launch(id) {
    const reply = (ok, why) => this.server.sendToClient({ t: P.T.APP_LAUNCHED, id, ok, ...(why ? { why } : {}) });
    if (!this.enabled) return reply(false, 'off');
    if (!/^[A-Za-z0-9.-]{1,200}$/.test(id) || /^com\.apple\.(Siri|siri)/.test(id)) return reply(false, 'not offered');
    if (!this.getSettings().sharing.on && this.setSharing) {
      this.autoShare = true;
      this.setSharing(true, 'apps');
    }
    this.emptySince = 0;
    const servedTo = this._servedId();
    try {
      const { pid } = await this._open(id);
      // Opening apps went off, or another device took over, while it opened: it stays open here, its
      // windows are not listed. The other device did not ask for it and gets no answer.
      const same = this._servedId() === servedTo;
      if (!same || !this.enabled) {
        this._endShare();
        if (same) reply(false, 'off');
        return;
      }
      this.emptySince = 0; // the switch may have gone off and on again while it opened
      this.launched.set(id, { pid });
      this.launchedFor = servedTo;
      reply(true);
      this.lastKey = '';
      this._startPolling();
      // New windows appear a moment after launch: move them onto the shared display a few times.
      for (const ms of [300, 1000, 2500]) setTimeout(() => this._moveOnto(pid), ms);
      this.emit('change');
    } catch (e) {
      this._endShare();
      if (this._servedId() === servedTo) reply(false, e.message);
    }
  }

  // ReZume: the windows of an app that is open here (its bundle id), on the PC. Like opening it
  // from the PC's Apps tab, without its switch.
  async adopt(id) {
    if (!/^[A-Za-z0-9.-]{1,200}$/.test(id) || !this.server.current) return false;
    const had = this.launched.get(id);
    if (had) {
      if (had.skip) had.skip.clear();
      this.lastKey = '';
      if (had.rz) this._rzOnto(had);
      else this._moveOnto(had.pid);
      return true;
    }
    if (!this.getSettings().sharing.on && this.setSharing) {
      this.autoShare = true;
      this.setSharing(true, 'apps');
    }
    this.emptySince = 0;
    const servedTo = this._servedId();
    try {
      const { pid } = await this._open(id);
      if (this._servedId() !== servedTo) { // another device took over meanwhile: not for it
        this._endShare();
        return false;
      }
      const a = { pid, rz: true, skip: new Set(), home: new Map() };
      this.launched.set(id, a);
      this.launchedFor = servedTo;
      this.lastKey = '';
      this._startPolling();
      // Its windows onto the shared display (new ones appear a moment later too), each remembered
      // where it was, so it goes back there when its copy on the PC is closed.
      for (const ms of [0, 300, 1000, 2500]) setTimeout(() => this.launched.get(id) === a && this._rzOnto(a), ms);
      this.emit('change');
      return true;
    } catch (e) {
      this._endShare();
      console.log('[apps] ReZume window not sent: ' + e.message);
      return false;
    }
  }

  // ReZume's window sharing turned off, or the PC gone (app: only that app's windows): its windows
  // back where they were here.
  unadopt(app) {
    for (const [id, a] of this.launched) {
      if (!a.rz || (app && id !== app)) continue;
      for (const wid of [...a.home.keys()]) if (!a.skip.has(wid)) this._sendBack(a, wid);
      this.launched.delete(id);
    }
    this._dropWindows();
    this.lastKey = '';
  }

  // A window ReZume sent, closed on the PC: it isn't closed here, it comes back where it was.
  _unfollow(wid) {
    const w = this.windows.find((x) => x.wid === wid);
    const a = w && this.launched.get(w.id);
    if (!a || !a.rz) return false;
    a.skip.add(wid);
    const on = this.sentOn; // its size in points, from the display its rectangle was cropped from
    this._sendBack(a, wid, on ? { w: w.w * on.bounds.width, h: w.h * on.bounds.height } : null);
    this.lastKey = '';
    return true;
  }

  // That computer's display is another one now (its own choice, As set above, a display made or gone): the app
  // windows it has open are crops of the old picture. They are withdrawn at once (an empty list, as when no window
  // is left), before the new picture can reach them: the capture restart sends this ahead of its offer. The next
  // poll sends the windows on the new display. A display that only changes size keeps them; the next poll
  // corrects their rectangles, as before.
  _retarget() {
    if (this.sentOn && !sameScreen(this.sentOn, this._captureTarget())) this._withdraw();
  }

  _withdraw() {
    this.sentOn = null;
    this.windows = [];
    this.lastKey = '';
    this.server.sendToClient({ t: P.T.APP_WINDOWS, windows: [] });
    this.emit('change');
  }

  // The computer these apps are open for: the Apps route's own device (mesh/services.js keeps that route on the
  // computer that opened them), not the selected one.
  _servedId() {
    const c = this.server.current;
    return c ? c.deviceId : null;
  }

  // The display that computer's picture comes from: in Multi-device its own choice (mesh/streams.js
  // captureTarget), else the shared display. App windows are found there (_poll) and placed there, so the
  // two never differ, and selecting another device changes neither.
  _captureTarget() {
    return this.stream && typeof this.stream.captureTarget === 'function' ? this.stream.captureTarget(this._servedId()) : this.displays.target();
  }

  // That computer's stream picture (its pixel size), so the PC opens each app window at 1:1.
  _streamView() {
    const s = this.stream;
    return (s && typeof s.viewOf === 'function' ? s.viewOf(this._servedId()) : s && s.view) || {};
  }

  // Where app windows go: the capture target, but never TwinDesk's display while a phone or tablet shows it
  // (null: they stay where they open). Nothing moves onto the phone's picture by itself (displays.js phoneOnSlot0).
  _placeTarget() {
    const t = this._captureTarget();
    if (!t || !t.virtual || !this.displays.phoneOnSlot0 || !this.displays.phoneOnSlot0()) {
      this.placeNoted = false;
      return t;
    }
    if (!this.placeNoted) console.log('[apps] the virtual display is on a phone or tablet: app windows stay where they open');
    this.placeNoted = true;
    return null;
  }

  // A ReZume app's windows (not those closed there) onto the shared display, each one's place here
  // remembered first.
  async _rzOnto(a) {
    if (!this._placeTarget()) return;
    const r = await this.helper.request('appWindows', { pids: [a.pid] }).catch(() => null);
    let i = 0;
    for (const w of (r && r.windows) || []) {
      if (a.skip.has(w.wid)) continue;
      // Where it goes is read again as each window is placed, after the lookup: a phone or tablet may have
      // opened slot 0 meanwhile, or that computer's display changed.
      const t = this._placeTarget();
      if (!t) return;
      const b = t.bounds;
      if (w.x < b.x + b.width && w.x + w.w > b.x && w.y < b.y + b.height && w.y + w.h > b.y) continue; // there already
      if (!a.home.has(w.wid)) a.home.set(w.wid, { x: w.x, y: w.y, w: w.w, h: w.h });
      this.helper.request('appPlace', { wid: w.wid, x: b.x + 40 + 30 * i, y: b.y + 60 + 30 * i }).catch(() => {});
      i++;
    }
  }

  // One ReZume window back where it was (else on the main display). A place on TwinDesk's display while a phone
  // or tablet shows it is not used: the main display then too, so nothing lands on the phone's picture by itself.
  // size: {w, h} in points when its place is not known.
  _sendBack(a, wid, size = null) {
    const home = a.home.get(wid);
    a.home.delete(wid);
    const h = home && !this._onPhoneSlot0(home) ? home : this._spareSpot(home || size);
    if (h) this.helper.request('appPlace', { wid, x: h.x, y: h.y }).catch(() => {});
  }

  // Where a ReZume window goes back when its own place is unknown or on the phone's picture: the main display's
  // work area, 60 pt in, as before. While a phone shows slot 0 the whole window ({w, h}, points) must stay off it:
  // it is kept inside the available area (work area) of the main display, else of another real display (a Mac
  // without a monitor of its own has slot 0 as its main display), and where it fits on none it stays where it is
  // (null).
  _spareSpot(size) {
    const { screen } = require('electron');
    const main = screen.getPrimaryDisplay().workArea;
    if (!this.displays.phoneOnSlot0 || !this.displays.phoneOnSlot0()) return main ? { x: main.x + 60, y: main.y + 60 } : null;
    const available = new Map((screen.getAllDisplays ? screen.getAllDisplays() : []).map((d) => [d.id, d.workArea]));
    const areas = [main, ...this.displays.list().filter((d) => !d.virtual && !d.extra).map((d) => available.get(d.id) || d.bounds)];
    const w = (size && size.w) || 1, h = (size && size.h) || 1;
    for (const r of areas) {
      if (!r || w > r.width || h > r.height) continue; // it does not fit there
      const spot = { x: Math.max(r.x, Math.min(r.x + 60, r.x + r.width - w)), y: Math.max(r.y, Math.min(r.y + 60, r.y + r.height - h)), w, h };
      if (!this._onPhoneSlot0(spot)) return { x: spot.x, y: spot.y };
    }
    return null;
  }

  // A window at r ({x, y, w?, h?}, points) would be on TwinDesk's display while a phone or tablet shows it.
  _onPhoneSlot0(r) {
    if (!this.displays.phoneOnSlot0 || !this.displays.phoneOnSlot0()) return false;
    const v = this.displays.list().find((d) => d.virtual);
    const b = v && v.bounds;
    const w = r.w || 1, h = r.h || 1;
    return !!b && r.x < b.x + b.width && r.x + w > b.x && r.y < b.y + b.height && r.y + h > b.y;
  }

  _moveOnto(pid) {
    const t = this._placeTarget();
    if (t) this.helper.request('appMove', { pid, bounds: t.bounds }).catch(() => {});
  }

  _startPolling() {
    this._holdVirtual(true); // an app is opening: onto the virtual display, in Mirror mode too
    if (!this.timer) this.timer = setInterval(() => this._poll(), POLL_MS);
  }

  // Apps › Open on a virtual display (apps.onVirtual, off by default): in Mirror mode the
  // virtual display is held, and shared, while this Mac's apps are open there (displays.js
  // 'apps-open'). Off, apps open on the shared display as they always did. Extend mode is unchanged.
  // While a phone or tablet shows the virtual display, apps open on the shared screen instead: nothing
  // moves onto the phone's picture by itself (displays.js phoneOnSlot0).
  _holdVirtual(on) {
    const s = this.getSettings();
    if (on && (!s.apps.onVirtual || s.virtual.enabled)) return;
    if (on && !this.holdingVirtual && this.displays.phoneOnSlot0 && this.displays.phoneOnSlot0()) {
      if (!this.phoneNoted) console.log('[apps] the virtual display is on a phone or tablet: apps open on the shared screen');
      this.phoneNoted = true;
      return;
    }
    this.phoneNoted = false;
    if (!!this.holdingVirtual === on || !this.displays.hold) return;
    this.holdingVirtual = on;
    this.displays.hold('apps-open', on).catch(() => {});
  }

  _stopPolling() {
    clearInterval(this.timer);
    this.timer = null;
  }

  // The apps are done (all quit, or no windows for a while): undo the screen share we turned on.
  _idle(empty) {
    if (!empty || this.opening) { // an app that opens slowly keeps the share it needs
      this.emptySince = 0;
      return;
    }
    if (!this.emptySince) this.emptySince = Date.now();
    if (Date.now() - this.emptySince > IDLE_OFF_MS) this._holdVirtual(false); // Mirror mode mirrors again
    if (this.autoShare && Date.now() - this.emptySince > IDLE_OFF_MS) {
      this.autoShare = false;
      if (this.setSharing) this.setSharing(false, 'apps');
      console.log('[apps] no app windows left: screen sharing off again');
    }
    if (!this.launched.size && !this.autoShare) {
      this._holdVirtual(false);
      this._stopPolling();
    }
  }

  async _poll() {
    if (!this.launched.size || !this.server.current) return this._idle(true);
    const t = this._captureTarget();
    this._retarget(); // a change no event told (its display gone too)
    if (!t) return;
    let r;
    try {
      r = await this.helper.request('appWindows', { pids: [...this.launched.values()].map((a) => a.pid) });
    } catch {
      return;
    }
    // That computer's display can change while the lookup runs (its own choice, As set above, a display made or
    // gone): these windows were found for the old one, and the PC would crop them from the new picture. Nothing is
    // sent; the next poll looks again.
    if (!sameDisplay(t, this._captureTarget())) return this._retarget();
    const idOf = new Map([...this.launched].map(([id, a]) => [a.pid, id]));
    const b = t.bounds;
    const skipped = (w) => { const a = this.launched.get(idOf.get(w.pid)); return !!(a && a.skip && a.skip.has(w.wid)); };
    const wins = r.windows
      .filter((w) => idOf.has(w.pid)) // an app dropped while the lookup ran (opening apps turned off)
      .filter((w) => !skipped(w))
      .filter((w) => w.x < b.x + b.width && w.x + w.w > b.x && w.y < b.y + b.height && w.y + w.h > b.y) // on the shared display
      .map((w) => ({
        wid: w.wid, id: idOf.get(w.pid), title: w.title,
        x: (w.x - b.x) / b.width, y: (w.y - b.y) / b.height, w: w.w / b.width, h: w.h / b.height,
      }));
    // Apps that quit are forgotten.
    const alive = new Set(r.windows.map((w) => w.pid));
    for (const [id, a] of this.launched) if (!alive.has(a.pid) && !(await this._running(a.pid))) this.launched.delete(id);
    if (!sameDisplay(t, this._captureTarget())) return this._retarget();
    // Compare at ~1/1000 of the picture so 1 px jitter while resizing doesn't resend.
    this._idle(!wins.length);
    const key = JSON.stringify(wins.map((w) => [w.wid, w.title, w.x.toFixed(3), w.y.toFixed(3), w.w.toFixed(3), w.h.toFixed(3)]));
    if (key === this.lastKey) return;
    this.lastKey = key;
    this.windows = wins;
    this.windowsFor = this._servedId();
    this.sentOn = wins.length ? t : null;
    // pw/ph: pixel size of the stream picture, so the PC opens each app window at 1:1 (no scaling).
    const view = this._streamView();
    const pw = view.width || t.pixelWidth;
    const ph = view.height || t.pixelHeight;
    this.server.sendToClient({ t: P.T.APP_WINDOWS, windows: wins, pw, ph });
    this.emit('change');
  }

  _running(pid) {
    try {
      process.kill(pid, 0);
      return Promise.resolve(true);
    } catch {
      return Promise.resolve(false);
    }
  }

  applySettings() {
    if (!this.getSettings().apps.onVirtual) this._holdVirtual(false); // turned off while apps were open: the display goes
    if (!this.enabled) {
      for (const [id, a] of this.launched) if (!a.rz) this.launched.delete(id);
      this._dropWindows();
      this.lastKey = '';
      if (!this.launched.size) {
        this._idle(true); // polling stops, once the screen share it turned on is off again
        this.sentOn = null;
        this.server.sendToClient({ t: P.T.APP_WINDOWS, windows: [] });
      }
    }
    this.emit('change');
  }

  get view() {
    return { launched: [...this.launched.keys()], windows: this.windows.length };
  }
}

module.exports = { Apps };
