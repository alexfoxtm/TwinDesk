// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Deck's way into this Mac (shared/deck.js), loaded with the Deck only.
// The Swift helper handles system actions. Electron opens links, files and saved scripts
// through their system handlers. The Deck never builds or runs command lines.
'use strict';

const fs = require('fs');
const path = require('path');

const el = () => require('electron');
const clamp01 = (v) => Math.max(0, Math.min(1, Number(v) || 0));
const CACHE_MS = 60000;
const os = require('os');
let cpuWas = null;

// KeyboardEvent.code names for steps without a helper API.
const KEYS = {
  mac: {
    switcher: ['MetaLeft', 'Tab'], screenshot: ['MetaLeft', 'ShiftLeft', 'Digit3'], shotarea: ['MetaLeft', 'ShiftLeft', 'Digit4'],
  },
};

function sys(platform, { helper, press }) {
  // A device or app goes as `dev`: the helpers' `id` is the request's own number (helper.request sets it).
  const H = (cmd, args = {}, timeout = 15000) => helper.request(cmd, args, timeout);
  let appCache = null;
  let appAt = 0;

  const api = {
    platform,
    // What this computer can do, for the editor and the device (sub-steps are checked when run).
    caps() {
      return { audio: true, outputs: true, mic: true, mixer: false, spotify: true, spotifyModes: false, bt: true, bright: true, win: true, windows: true, darkmode: true, dnd: false, screenoff: true, perf: true, temp: true };
    },

    // ---- Sound ----
    async audio() {
      return H('deckAudio');
    },
    async setDefault(id, input) {
      return H('deckAudioDefault', { dev: id, input: !!input });
    },
    // {input, level?, mute?}
    async volume(o) {
      return H('deckVolume', { input: !!o.input, ...(o.level !== undefined ? { level: clamp01(o.level) } : {}), ...(o.mute !== undefined ? { mute: !!o.mute } : {}) });
    },

    // [{name, level 0–1, muted}], one per app (by its name: an app keeps it across restarts).
    async mix() {
      return ((await H('deckMix')).apps || []).map((a) => ({ name: String(a.name || ''), level: Number(a.level) || 0, muted: !!a.muted, id: a.id }));
    },
    // {name, level?, mute?}: every stream of that app.
    async mixSet(o) {
      const app = (await api.mix()).find((a) => a.name.toLowerCase() === String(o.name || '').toLowerCase());
      if (!app) throw new Error(`${o.name || 'That app'} isn’t playing sound now`);
      return H('deckMixSet', { dev: app.id, ...(o.level !== undefined ? { level: clamp01(o.level) } : {}), ...(o.mute !== undefined ? { mute: !!o.mute } : {}) });
    },

    // ---- Spotify: its own app, its own links; no internet from here, no permission asked ----
    async spotify(o) {
      if (o.what === 'play') {
        if (!o.uri) throw new Error('No playlist, album or song set for this tile');
        return el().shell.openExternal(o.uri);
      }
      return H('deckMediaCtl', { a: o.what, app: 'Spotify' });
    },

    // ---- Bluetooth ----
    async bt() {
      return H('deckBt', {}, 20000);
    },
    async btRadio(on) { return H('deckBtRadio', { on: !!on }); },
    async btConnect(id, on) {
      return H('deckBtConnect', { dev: id, on: !!on }, 30000);
    },

    // ---- Brightness: {displays: [{id, name, level, internal}]} ----
    async bright() {
      return H('deckBright', {}, 20000);
    },
    async setBright(id, level) {
      return H('deckBrightSet', { dev: id || '', level: clamp01(level) }, 20000);
    },

    // ---- Windows in screen coordinates ----
    async wins(timeout = 15000) {
      const r = await H('deckWins', {}, timeout);
      return { windows: r.windows || [], minimized: r.minimized || [], front: r.front || 0 };
    },
    frame(wid, r) {
      const a = { wid: wid || 0, x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.w), h: Math.round(r.h) };
      return H('deckWinFrame', a);
    },
    winOp(wid, op) {
      return H('deckWinOp', { wid: wid || 0, op });
    },
    // The displays' usable areas, in the coordinates wins() and frame() use.
    displays() {
      const { screen } = el();
      return screen.getAllDisplays().map((d, i) => {
        const a = d.workArea;
        return { id: String(d.id), name: d.label || `Display ${i + 1}`, main: d.id === screen.getPrimaryDisplay().id, x: Math.round(a.x), y: Math.round(a.y), w: Math.round(a.width), h: Math.round(a.height) };
      });
    },

    // ---- System: lock, sleep, screens off, desktop, switcher, overview, screenshots, dark mode, Do not disturb ----
    async sys(what, o = {}) {
      const keys = (KEYS[platform] || {})[what];
      if (keys) return void press(keys);
      return H('deckSys', { what, ...(o.on !== undefined ? { on: !!o.on } : {}) });
    },
    winKeys: () => null,
    async state() {
      return H('deckState').catch(() => ({}));
    },
    // The widgets' CPU, memory and heat: {cpu 0–1, ram 0–1, temp °C?}. The processor's use since the
    // last ask. Prefer the helper's memory count, which accounts for reclaimable memory.
    perf(st = {}) {
      const now = os.cpus().reduce((a, c) => { const t = c.times; a.idle += t.idle; a.all += t.user + t.nice + t.sys + t.idle + t.irq; return a; }, { idle: 0, all: 0 });
      const was = cpuWas || now;
      cpuWas = now;
      const all = now.all - was.all;
      const cpu = all > 0 ? 1 - (now.idle - was.idle) / all : os.loadavg()[0] / Math.max(1, os.cpus().length);
      const ram = typeof st.memUsed === 'number' ? st.memUsed : 1 - os.freemem() / os.totalmem();
      return { cpu: clamp01(cpu), ram: clamp01(ram), ...(typeof st.temp === 'number' ? { temp: Math.round(st.temp) } : {}) };
    },

    // ---- Apps ----
    async apps(timeout = 20000) {
      if (appCache && Date.now() - appAt < CACHE_MS) return appCache;
      const list = ((await H('appsList', {}, timeout)).apps || []).map((a) => ({ id: a.id, name: a.name, icon: a.icon || '' }));
      appCache = list;
      appAt = Date.now();
      return list;
    },
    async openApp(id) {
      if (!/^[A-Za-z0-9.-]{1,200}$/.test(id)) throw new Error('No such app on this Mac');
      return H('appLaunch', { appId: id }, 20000);
    },
    // The Apps row's one switch: with a process id only that still-running app is activated
    // (never opened again, never a replacement); without one a dormant app is opened.
    async activateApp(id, pid = 0) {
      if (!/^[A-Za-z0-9.-]{1,200}$/.test(id)) throw new Error('No such app on this Mac');
      return H('appActivate', { appId: id, ...(pid > 0 ? { pid } : {}) }, require('./deck-apps.js').LIMITS.listMs);
    },

    // ---- Files, scripts, websites: opened as a double-click opens them ----
    async open(p) {
      if (!p || !path.isAbsolute(p) || !fs.existsSync(p)) throw new Error('That file or folder isn’t on this computer any more');
      const err = await el().shell.openPath(p);
      if (err) throw new Error(err);
    },
    async script(p) {
      if (!p || !path.isAbsolute(p) || !fs.existsSync(p) || !fs.statSync(p).isFile()) throw new Error('That script isn’t on this computer any more');
      const err = await el().shell.openPath(p);
      if (err) throw new Error(err);
    },
    async url(u) { return el().shell.openExternal(u); },
  };
  return api;
}

module.exports = { sys, KEYS };
