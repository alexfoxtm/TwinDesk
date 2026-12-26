// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Copy and paste files between the computers with two global shortcuts (default
// ⌃⌥C / ⌃⌥V, Files tab). Copy announces the files selected in Finder (else the files on the
// clipboard) with `fclip.offer`; paste on the other computer asks for them with `fclip.paste` and
// they arrive as a batch (filesend.js / drop.js, drop:'paste') in the folder that was in front.
// With an app in front instead of Finder (a chat, a mail, a document), they go into it
// (shared/pastefiles.js: on the clipboard as files, then ⌘V there).
//
// Events: 'change' — this.view changed; 'popup' (kind, text) — for hud.js.
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFile } = require('child_process');
const { globalShortcut } = require('electron');
const { EventEmitter } = require('events');
const P = require('../shared/protocol.js');
const pastefiles = require('../shared/pastefiles.js');
const { connectionOf } = require('../shared/asked-send.js');
const { reserveFileWrite } = require('./drop.js');

const T = P.T;
const MODS = { ControlLeft: 'Control', ControlRight: 'Control', AltLeft: 'Alt', AltRight: 'Alt', ShiftLeft: 'Shift', ShiftRight: 'Shift', MetaLeft: 'Command', MetaRight: 'Command' };
const DESKTOP = path.join(os.homedir(), 'Desktop');
// This fork and upstream TwinDesk are not apps to paste files into.
function ownBundle(id) {
  return id.startsWith('io.github.alexfoxtm.twindesk') || id.startsWith('org.macshare.');
}

function osascript(script) {
  return new Promise((resolve) => {
    execFile('/usr/bin/osascript', ['-e', script], { timeout: 3000 }, (err, out) => resolve(err ? '' : String(out).trim()));
  });
}

const finderSelection = () => osascript(
  'tell application "Finder"\nset out to ""\nrepeat with i in (get selection)\nset out to out & POSIX path of (i as alias) & linefeed\nend repeat\nreturn out\nend tell',
).then((o) => o.split('\n').map((l) => l.replace(/\/$/, '')).filter(Boolean));

const finderFolder = () => osascript(
  'tell application "Finder" to if (count of Finder windows) > 0 then return POSIX path of (target of front Finder window as alias)',
);

class FileClip extends EventEmitter {
  constructor({ server, helper, fileSend, drop, getSettings }) {
    super();
    Object.assign(this, { server, helper, fileSend, drop, getSettings });
    this.offer = null; // ours: { id, paths, items, files, bytes }
    this.incoming = null; // theirs: { id, items, files, bytes, at }
    this.pasting = null; // { id, files }
    this.error = '';

    const source = (ctx, ws) => {
      const route = drop.pasteRoute(ctx?.deviceId);
      const ingress = connectionOf(ctx, ws ?? undefined);
      return route && ingress?.conn === route.conn && ingress.deviceId === route.deviceId ? route : null;
    };
    server.on(`t:${T.FCLIP_OFFER}`, (m, ctx, ws) => {
      const route = source(ctx, ws);
      if (!route || typeof m.id !== 'string' || !Array.isArray(m.items)) return;
      const items = m.items.slice(0, 1000);
      for (const [index, i] of items.entries()) {
        if (typeof i?.name !== 'string') return;
        items[index] = { name: i.name.slice(0, 200), dir: !!i.dir, size: Number(i.size) || 0 };
      }
      this.incoming = { id: m.id, from: route.deviceId, route, items, files: Number(m.files) || 0, bytes: Number(m.bytes) || 0, at: Date.now() };
      this.emit('change');
    });
    server.on(`t:${T.FCLIP_GONE}`, (m, ctx, ws) => {
      const route = source(ctx, ws);
      if (!route || typeof m.id !== 'string') return;
      if (this.incoming?.id === m.id && this.incoming.route.conn === route.conn) this.incoming = null;
      const p = this.pasting;
      if (p?.route && p.id === m.id && p.route.conn === route.conn) {
        this._clearPaste(p);
        this.emit('popup', 'home', { key: 'Those files aren’t there any more' });
      }
      this.emit('change');
    });
    server.on(`t:${T.FCLIP_PASTE}`, (m, ctx, ws) => {
      if (source(ctx, ws)) this._send(m.id);
    });
    // The other computer's keyboard pressed its copy/paste shortcut while the pointer is here.
    // Only the live session's primary socket may act: a replaced socket, or a resumed session's
    // fallback, must not copy or paste. A message the app injects itself carries no ws; its context decides.
    server.on(`t:${T.FCLIP_KEY}`, (m, ctx, ws) => {
      const c = server.current;
      const live = c ? !!ctx && ctx.ws === c.ws && (ws == null || ws === c.ws) : !ctx?.released;
      if (!live) return;
      if (m.action === 'copy') this.copy();
      else if (m.action === 'paste') this.paste();
    });
    const routeChanged = () => {
      const inc = this.incoming;
      if (inc) {
        const route = drop.rebindPasteRoute(inc.route);
        if (route) inc.route = route;
        else this.incoming = null;
      }
      const p = this.pasting;
      const stopped = p?.route && !p.live() && this._clearPaste(p);
      if (stopped || (inc && !this.incoming)) this.emit('change');
    };
    drop.on('pasteRouteChanged', routeChanged);
    drop.on('batchStopped', (b) => {
      if (b.paste && this._clearPaste(b.paste)) this.emit('change');
    });
    drop.on('batch', (b) => {
      const p = b.paste;
      if (b.kind !== 'paste' || !p?.live() || b.batch !== p.id || b.from !== p.route.deviceId || b.conn !== p.route.conn) return;
      const done = { key: b.ok ? (b.files === 1 ? 'Pasted {count} file' : 'Pasted {count} files') : 'Pasted {count} of {total} files', vars: { count: b.files, ...(b.ok ? {} : { total: b.count }) } };
      if (p.into && b.placed.length) {
        this._publishPaste(p, b.placed, done);
      } else {
        this._clearPaste(p);
        this.emit('popup', 'home', done);
        this.emit('change');
      }
    });
    this.apply();
  }

  get cfg() {
    return this.getSettings().files;
  }

  get peerName() {
    return this.server.current ? this.server.current.name : 'the other computer';
  }

  // (Re)register the two shortcuts from settings.files.copyKeys / pasteKeys: only while connected
  // (syncConnected), so they're other apps' keys the rest of the time.
  apply() {
    for (const acc of this.registered || []) globalShortcut.unregister(acc); // only ours: the cursor lock key is one too
    this.registered = [];
    this.error = '';
    if (this.cfg.shortcuts !== false && this.live) {
      const bad = [];
      for (const [acc, fn] of [[this.cfg.copyKeys, () => this.shortcut('copy')], [this.cfg.pasteKeys, () => this.shortcut('paste')]]) {
        try {
          if (!acc || !globalShortcut.register(acc, fn)) bad.push(acc);
          else this.registered.push(acc);
        } catch {
          bad.push(acc);
        }
      }
      if (bad.length) this.error = `Couldn’t use ${bad.join(' and ')}. Another app may have it.`;
    }
    this.emit('change');
  }

  // Our shortcut, pressed at home. With the pointer on the other computer and the keyboard not
  // shared (so intercept() never saw it), it happens over there.
  shortcut(action) {
    const k = this.kvm;
    if (k && k.mode === 'driving' && !(k.local && k.local.drives())) return void this.server.sendToClient({ t: T.FCLIP_KEY, action });
    if (action === 'copy') this.copy();
    else this.paste();
  }

  // main.js, with every state push: whether anything is connected.
  syncConnected(on) {
    this.session = !!on;
    on = !!on || !!this.local; // files from a web device: the shortcut works without a session too
    if (!!on === !!this.live) return;
    this.live = !!on;
    this.apply();
  }

  // While this Mac drives the other computer, its key events go through here (kvm.js) before they
  // are sent: our own copy/paste shortcut becomes `fclip.key`, so it happens where the pointer is.
  // Returns true when the event was used up.
  intercept(e) {
    if (e.t !== T.K_KEY_DOWN && e.t !== T.K_KEY_UP) return false;
    if (!this.held) this.held = new Set();
    if (!this.eaten) this.eaten = new Set();
    if (MODS[e.code]) {
      if (e.t === T.K_KEY_DOWN) this.held.add(e.code);
      else this.held.delete(e.code);
      return false;
    }
    if (e.t === T.K_KEY_UP) return this.eaten.delete(e.code);
    const cfg = this.cfg;
    if (cfg.shortcuts === false) return false;
    const key = /^Key[A-Z]$/.test(e.code) ? e.code.slice(3) : /^Digit\d$/.test(e.code) ? e.code.slice(5) : e.code;
    // Most keystrokes cannot be either shortcut, regardless of held modifiers.
    if (!String(cfg.copyKeys || '').endsWith(key) && !String(cfg.pasteKeys || '').endsWith(key)) return false;
    const mods = [...new Set([...this.held].map((c) => MODS[c]))].sort().join('+');
    const match = (acc) => {
      const parts = String(acc || '').split('+');
      return parts.pop() === key && parts.sort().join('+') === mods;
    };
    const action = match(cfg.copyKeys) ? 'copy' : match(cfg.pasteKeys) ? 'paste' : '';
    if (!action) return false;
    this.eaten.add(e.code);
    this.server.sendToClient({ t: T.FCLIP_KEY, action });
    return true;
  }

  async copy() {
    if (!this.server.current) return this.emit('popup', 'home', { key: 'Not connected' });
    let paths = [];
    try {
      const src = await this.helper.request('fileSource');
      paths = src.front === 'com.apple.finder' ? await finderSelection() : [];
      if (!paths.length) paths = src.files || [];
    } catch { /* no helper: nothing to copy */ }
    paths = paths.filter((p) => fs.existsSync(p));
    if (!paths.length) return this.emit('popup', 'home', { key: 'Select files in Finder first' });
    const plan = this.fileSend.planDrag(paths);
    if (!plan) return this.emit('popup', 'home', { key: 'Nothing to copy there' });
    if (this.offer) this.server.sendToClient({ t: T.FCLIP_GONE, id: this.offer.id }); // newest copy wins
    this.offer = { id: crypto.randomUUID(), paths, items: plan.items, files: plan.files, bytes: plan.bytes };
    // list / dirs: the whole tree, so a PC pastes it with Windows' own copy dialog.
    this.server.sendToClient({
      t: T.FCLIP_OFFER, id: this.offer.id, items: plan.items, files: plan.files, bytes: plan.bytes,
      list: plan.list.map((f) => ({ rel: f.rel, size: f.size })), dirs: plan.dirs,
    });
    this.emit('popup', 'away', { key: 'Copied {item} for {name}', vars: { item: plan.items.length === 1 ? plan.items[0].name : { key: '{count} items', vars: { count: plan.items.length } }, name: this.peerName } });
    this.emit('change');
  }

  // Files a web device sent (shared/web/webhub.js): ⌃⌥V pastes them here, as it does the other
  // computer's. Kept 30 minutes; the other computer's newer copy goes first.
  offerLocal(paths, from) {
    const there = (paths || []).filter((p) => typeof p === 'string' && p);
    if (!there.length) return;
    this.local = { paths: there, from: String(from || ''), at: Date.now() };
    clearTimeout(this.localTimer);
    this.localTimer = setTimeout(() => { this.local = null; this.syncConnected(this.session); this.emit('change'); }, 30 * 60000);
    this.localTimer.unref?.();
    this.syncConnected(this.session);
    this.emit('change');
  }

  async _pasteTarget(paste) {
    try {
      const src = await this.helper.request('fileSource', { frontOnly: true });
      if (!paste.live()) return '';
      if (src.front === 'com.apple.finder') return await finderFolder();
      if (src.front && !ownBundle(src.front)) paste.into = { app: src.front, pid: src.pid };
    } catch { /* Desktop */ }
    return '';
  }

  _publishPaste(paste, paths, done) {
    const write = () => pastefiles.pasteInto(this.helper, paths, { verified: true, live: paste.live, target: paste.into });
    paste.publication = this.pasteWrite = (this.pasteWrite || Promise.resolve()).then(write)
      .then(() => { if (paste.live()) this.emit('popup', 'home', done); })
      .catch((error) => {
        if (!paste.live()) return;
        const message = error?.onClipboard
          ? { key: '{result}: they’re on the clipboard, paste them with {keys}', vars: { result: done, keys: '⌘V' } }
          : { key: 'Couldn’t put the files on the clipboard' };
        this.emit('popup', 'home', message);
      })
      .finally(() => { if (this._clearPaste(paste)) this.emit('change'); });
    return paste.publication;
  }

  async _pasteLocal(offer) {
    const paste = { offer, into: null };
    paste.live = () => this.pasting === paste && this.local === offer;
    this.pasting = paste;
    this.emit('change');
    try {
      let dir = await this._pasteTarget(paste);
      const paths = [];
      for (const p of offer.paths) {
        if (!paste.live()) return;
        if (await fs.promises.access(p).then(() => true, () => false)) paths.push(p);
      }
      if (!paste.live()) return;
      if (!paths.length) return this.emit('popup', 'home', { key: 'Those files aren’t there any more' });
      const result = (count) => ({ key: count === 1 ? 'Pasted {count} file' : 'Pasted {count} files', vars: { count } });
      if (paste.into) return await this._publishPaste(paste, paths, result(paths.length));

      dir = dir && fs.existsSync(dir) ? dir.replace(/\/$/, '') : DESKTOP;
      let copied = 0;
      for (const p of paths) {
        if (!paste.live()) return;
        try {
          const write = reserveFileWrite(dir, path.basename(p));
          try {
            await fs.promises.cp(p, write.dest, { recursive: true, force: false, errorOnExist: true });
            copied++;
          } finally {
            write.release();
          }
        } catch (e) { console.warn('[fclip] paste:', e.message); }
      }
      if (paste.live()) this.emit('popup', 'home', copied === paths.length ? result(copied) : {
        key: 'Pasted {count} of {total} files', vars: { count: copied, total: paths.length },
      });
    } finally {
      if (this._clearPaste(paste)) this.emit('change');
    }
  }

  _clearPaste(paste) {
    if (this.pasting !== paste) return false;
    this.pasting = null;
    if (paste.route) this.drop.forgetPaste(paste);
    return true;
  }

  async paste() {
    const inc = this.incoming;
    if (this.local && (!inc || !this.server.current || this.local.at > inc.at)) {
      if (this.pasting) this._clearPaste(this.pasting);
      return this._pasteLocal(this.local);
    }
    if (!this.server.current) return this.emit('popup', 'home', { key: 'Not connected' });
    const route = inc && this.drop.rebindPasteRoute(inc.route);
    if (!route) return this.emit('popup', 'home', { key: 'Nothing copied on {name}', vars: { name: this.peerName } });
    inc.route = route;
    if (this.pasting?.id === inc.id && this.pasting.route.owner === route.owner && this.pasting.live()) return;
    if (this.pasting) this._clearPaste(this.pasting);
    const paste = { id: inc.id, route, into: null };
    paste.live = () => {
      if (this.pasting !== paste) return false;
      if (paste.admitted) return this.drop.pasteRouteIsCurrent(paste.route);
      const current = this.drop.rebindPasteRoute(paste.route);
      if (!current) return false;
      paste.route = current;
      return true;
    };
    this.pasting = paste;
    let dir = await this._pasteTarget(paste);
    if (!paste.live()) {
      if (this._clearPaste(paste)) this.emit('change');
      return;
    }
    if (paste.into) dir = pastefiles.pasteDir();
    dir = dir && fs.existsSync(dir) ? dir.replace(/\/$/, '') : DESKTOP;
    if (dir === DESKTOP) paste.into = null;
    if (!this.drop.expectBatch(inc.id, dir, !!paste.into, paste) ||
        this.server.sendToClient({ t: T.FCLIP_PASTE, id: inc.id }, paste.route.deviceId) === false) {
      if (this._clearPaste(paste)) this.emit('change');
      return;
    }
    this.emit('popup', 'driven', { key: inc.files === 1 ? 'Pasting {count} file…' : 'Pasting {count} files…', vars: { count: inc.files } });
    this.emit('change');
  }

  // The peer pasted: send our copied files (or say they're gone).
  _send(id) {
    const o = this.offer;
    if (!o || o.id !== id || !o.paths.some((p) => fs.existsSync(p))) {
      return this.server.sendToClient({ t: T.FCLIP_GONE, id });
    }
    if (this.fileSend.batches?.has(id)) return; // the same copy is already on its way
    if (!this.fileSend.sendBatch(o.paths.filter((p) => fs.existsSync(p)), 'paste', id)) {
      this.server.sendToClient({ t: T.FCLIP_GONE, id });
    }
  }

  get view() {
    return {
      error: this.error,
      offer: this.offer && { files: this.offer.files, items: this.offer.items.length },
      incoming: this.incoming && { files: this.incoming.files, items: this.incoming.items.length, name: this.incoming.items.length === 1 ? this.incoming.items[0].name : '' },
      pasting: !!this.pasting,
    };
  }
}


module.exports = { FileClip };
