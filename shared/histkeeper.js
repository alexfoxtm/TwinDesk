// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// History › Keep history (the Clipboard and Notifications pages, Mac, Windows and Linux): the
// clipboard's Recent items and the phone's notifications kept across restarts, encrypted
// (shared/histkeep.js), for as long as chosen. Off at first.
//
// It sits beside each app's own clipboard (its history and _remember) and notifications (its
// history list): new items are sealed as they come, which needs no keychain; the kept ones come
// back only when a history is looked at (unlock, from the page), the one time the system's safe
// storage is read — so TwinDesk never asks for the keychain when it opens.
//
// new HistoryKeeper({dir, clip, notifs, changed}) · view() · act({do: 'set', save, days} |
// {do: 'unlock', what: 'clip'|'notifs'} | {do: 'clear'})
'use strict';
const AtomicFile = require('./atomicfile.js');

const fs = require('fs');
const path = require('path');
const { HistKeep, merge, safeWrap, DAYS } = require('./histkeep.js');

const CLIP_TEXT_LIMIT = 20000;
const pickClip = (h) => (h && !h.image && typeof h.text === 'string' ? { dir: h.dir, at: h.at, text: h.text.slice(0, CLIP_TEXT_LIMIT), size: h.size, ...(h.pinned ? { pinned: true } : {}), ...(Array.isArray(h.to) ? { to: h.to } : {}) } : null);
const pickNotif = (n) => (n && n.at ? { id: n.id, app: n.app, appName: n.appName, title: n.title, subtitle: n.subtitle, body: n.body, at: n.at } : null);

// The page's pinned rows that can be saved, each pin once. Two rows are one pin only when their
// whole text and their size both match; the newer one is saved. This is decided here, on the
// page's text, because pick clips the text to 20,000 characters and two different clips can share
// that start. size is the length of the original, so it still tells apart two rows that came back
// from the store already clipped. Rows that came back with the same clipped text and the same
// size cannot be told apart by anything that was saved, so they are one pin from then on.
function pagePins(history, pick) {
  const live = [];
  for (const h of history || []) {
    if (!h || !h.pinned || !pick(h)) continue;
    const i = live.findIndex((q) => q.text === h.text && q.size === h.size);
    if (i < 0) live.push(h);
    else if (Number(h.at) > Number(live[i].at)) live[i] = h;
  }
  return live.map(pick);
}

// The notifications page on unlock. Every row already on the page stays as it is: the same object,
// with its actions. Two phones can use the same id, so a row is never dropped for another row's id.
// The kept rows only fill what is left of the cap, each saved id once and only when no page row has
// that id. Then newest first.
function mergeNotifs(live, kept, max) {
  const ids = new Set(live.map((n) => n && n.id).filter(Boolean));
  const out = [...live];
  const saved = [...kept].sort((a, b) => Number(b.at) - Number(a.at));
  for (const n of saved) {
    if (out.length >= max) break;
    if (!n || !n.id || ids.has(n.id)) continue;
    ids.add(n.id);
    out.push(n);
  }
  return out.sort((a, b) => Number(b.at) - Number(a.at));
}

class HistoryKeeper {
  constructor({ dir, clip, notifs, changed = () => {}, wrap = null }) {
    this.cfgFile = path.join(dir, 'history.json');
    this.changed = changed;
    this.cfg = { save: false, days: 7 };
    try { Object.assign(this.cfg, JSON.parse(fs.readFileSync(this.cfgFile, 'utf8'))); } catch (_) { /* first time */ }
    const w = wrap || safeWrap();
    this.parts = {};
    if (clip) this.parts.clip = { obj: clip, keep: new HistKeep({ dir, name: 'clipboard', wrap: w }), pick: pickClip, cap: () => Number((clip.cfg && clip.cfg.historySize) || 20), open: false };
    if (notifs) this.parts.notifs = { obj: notifs, keep: new HistKeep({ dir, name: 'notifications', wrap: w }), pick: pickNotif, cap: () => 50, open: false };
    this.error = '';
    for (const p of Object.values(this.parts)) {
      p.keep.setOn(!!this.cfg.save, this.cfg.days);
      p.keep.prune();
    }
    if (clip) this._hookClip(this.parts.clip);
    if (notifs) this._hookNotifs(this.parts.notifs);
  }

  // The clipboard: each item as _remember adds it; Clear keeps the pinned ones and clears the rest.
  _hookClip(p) {
    const o = p.obj;
    if (typeof o._remember === 'function') {
      const orig = o._remember.bind(o);
      o._remember = (...args) => { // (dir, item), or (dir, text, from) in Multi-device
        const previous = o.history && o.history[0];
        const r = orig(...args);
        const h = o.history && o.history[0];
        const x = this.cfg.save && h !== previous && p.pick(h);
        // A copy is saved as a plain row, never as a pin. Copying a pinned clip again moves the
        // pinned row to the top, and saving that as a pin would add one more saved pin for the
        // same clip each time. Clear and switching Keep history on save the page's pins, each once.
        if (x) { delete x.pinned; p.keep.add([x]); }
        return r;
      };
    }
    this._hookClear(p);
  }

  // Notifications: their list is replaced as each one comes, so its setter sees the new ones.
  _hookNotifs(p) {
    const o = p.obj;
    let list = o.history || [];
    const seen = new Set(list.map((n) => n.id));
    Object.defineProperty(o, 'history', {
      configurable: true, enumerable: true,
      get: () => list,
      set: (v) => {
        list = Array.isArray(v) ? v : [];
        const fresh = list.filter((n) => n && n.id && !seen.has(n.id));
        for (const n of fresh) seen.add(n.id);
        if (seen.size > 5000) { seen.clear(); for (const n of list) seen.add(n.id); }
        // Restoring the kept ones assigns this list too; those are already in the store, so only
        // items that come after the unlock are added.
        if (this.cfg.save && fresh.length && !p.restoring) p.keep.add(fresh.map(p.pick).filter(Boolean));
      },
    });
    this._hookClear(p);
  }

  _hookClear(p) {
    const o = p.obj;
    if (typeof o.clearHistory !== 'function') return;
    const orig = o.clearHistory.bind(o);
    // Clear keeps pinned rows where the app has pins (the Mac's clearHistory does), so their kept
    // copies stay too. Pinned rows are read before the clear.
    const pins = typeof o.pinHistory === 'function';
    o.clearHistory = (...a) => {
      if (pins) p.keep.clearUnpinned(pagePins(o.history, p.pick));
      else p.keep.clear();
      return orig(...a);
    };
  }

  _save() {
    try { AtomicFile.write(this.cfgFile, JSON.stringify(this.cfg)); } catch (_) { /* this session */ }
  }

  // The kept items back into the page's list (once a session for each), newest first.
  unlock(what) {
    const p = this.parts[what];
    if (!p || !this.cfg.save || p.open) return;
    try {
      const kept = p.keep.unlock();
      p.open = true;
      this.error = '';
      const cur = p.obj.history || [];
      if (what === 'clip' && typeof p.obj.restoreHistory === 'function') {
        p.obj.restoreHistory(merge(cur, kept, Infinity));
      } else if (what === 'clip') {
        const all = merge(cur, kept, p.cap() || 1);
        p.obj.history.length = 0;
        p.obj.history.push(...all);
      } else {
        // The list's setter saves new items; the kept ones are already saved, so this assignment
        // must not save them again. The flag is only for it: a later notification is still kept.
        p.restoring = true;
        try { p.obj.history = mergeNotifs(cur, kept, p.cap() || 1); } finally { p.restoring = false; }
      }
    } catch (e) {
      this.error = 'The saved history couldn’t be opened: ' + (e && e.message ? e.message : 'the key wasn’t given');
    }
    this.changed();
  }

  act(r = {}) {
    if (r.do === 'set') {
      if (r.save !== undefined) this.cfg.save = r.save === true;
      if (r.days !== undefined && DAYS.includes(Number(r.days))) this.cfg.days = Number(r.days);
      this._save();
      for (const [what, p] of Object.entries(this.parts)) {
        try { p.keep.setOn(this.cfg.save, this.cfg.days); } catch (e) { this.error = 'History can’t be kept: ' + e.message; this.cfg.save = false; this._save(); }
        if (this.cfg.save) {
          // What's in the lists now is kept from here on.
          const now = (p.obj.history || []).map(p.pick).filter(Boolean);
          if (now.length && !p.open) p.keep.add(now);
          p.open = p.open && this.cfg.save;
          p.keep.prune();
        } else p.open = false;
        void what;
      }
    } else if (r.do === 'unlock') this.unlock(r.what === 'notifs' ? 'notifs' : 'clip');
    else if (r.do === 'clear') for (const p of Object.values(this.parts)) p.keep.clear();
    this.changed();
    return this.view();
  }

  view() {
    return { save: !!this.cfg.save, days: this.cfg.days, error: this.error, open: Object.fromEntries(Object.entries(this.parts).map(([k, p]) => [k, p.open])) };
  }
}

module.exports = { HistoryKeeper, CLIP_TEXT_LIMIT };
