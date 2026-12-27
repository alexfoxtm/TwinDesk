// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Drop on a computer (shared/drop.js): the room joined to this app's links, and the page's actions.
// The same on all six apps: Multi-device (the mesh hub: every connected computer and phone is a direct
// link) and one-to-one (the one session, a computer or a phone).
//
//   const drop = dropHost({ selfId, name(), os, dir, settings(), save(), push(),
//     hub | link,                    hub: */mesh/hub.js; link: {on('welcome' | 'closed' | type, fn), send(m), current}
//     notify(title, body),           a new message while the window isn't in front (optional)
//     pick() → Promise<[paths]>,     Attach…: the system's file picker
//     open(path), reveal(path), downloads() → folder })
//   state.drop = drop.state()        small, with every push; the page asks for the view when rev changes
//   ipc 'drop' (a) → drop.act(a)     {do: view | send | files | del | clear | read | open | reveal | save | thumb | set}
//   In an Electron app: start({selfId, name, os, settings, save, push, hub | link}, () => window) does all three.
'use strict';

const fs = require('fs');
const path = require('path');
const { DropRoom, T } = require('./drop.js');
const { DropRoutes, ROUTES } = require('./drop-routes.js');
const { canHost } = require('./intro.js');
const { ingressOf, outboundOf } = require('./hub-route.js');
const { taken } = require('./received.js');

const TYPES = [T.HI, T.MSGS, T.MSG, T.DEL, T.WHO, T.ACK];
// What runs when opened (Windows, the Mac, Linux). A click on one from another device shows it in its
// folder instead: the name can say report.pdf and be report.pdf.exe, or a shortcut to anything.
const RUNS = /\.(exe|com|scr|pif|bat|cmd|ps1|psm1|psd1|vbs|vbe|js|jse|mjs|wsf|wsh|hta|msi|msp|msix|appx|appinstaller|lnk|url|reg|cpl|jar|application|appref-ms|scf|inf|msc|chm|dll|gadget|settingcontent-ms|library-ms|search-ms|iso|img|vhd|vhdx|app|command|tool|terminal|workflow|scpt|applescript|pkg|mpkg|dmg|sh|bash|zsh|csh|ksh|fish|desktop|run|appimage|py|pyw|pl|rb|php|deb|rpm|flatpakref|snap)$/i;

function dropHost(o) {
  const P = require('./protocol.js');
  let neighbors;
  let send;
  let isLeaf;
  let members;
  let socket;
  let identity;
  let relayedIdentity = () => null;
  let routesTo = () => false;
  let refreshPolicy = () => {};
  // A direct neighbor with Drop enabled normally sends a hello. Scope the grace
  // period and replies to that socket, even when a device reconnects immediately.
  const waiting = new WeakMap();
  const joined = (ws) => { if (ws && !waiting.has(ws)) waiting.set(ws, Date.now()); };
  const heard = (ws, t, m, from) => {
    waiting.set(ws, null);
    room.heard(t, m, from);
  };
  function unanswered(to) {
    return neighbors().filter(id => {
      if (to && to !== '*' && id !== to) return false;
      const since = waiting.get(socket(id));
      return since != null && Date.now() - since > 4000;
    }).map(id => identity(id)?.name || id.slice(0, 8));
  }
  const wire = [];
  if (o.hub) {
    const hub = o.hub;
    const sess = (id) => (hub.sessions && hub.sessions.get(id)) || null;
    const allowed = (id) => !hub.forgotten?.has(id);
    const current = (id) => {
      const s = sess(id);
      return allowed(id) && s?.connected && s.transport !== 'ble' && outboundOf(s) ? s : null;
    };
    const known = (id) => allowed(id) && hub.mesh?.known().find(d => d.id === id);
    const via = (id) => {
      const direct = current(id);
      if (direct) return direct;
      const route = routes.lookup(id);
      if (route) return current(route.next);
      const entry = known(id);
      if (!entry || entry.direct) return null;
      for (const hop of entry.via) {
        const next = current(hop);
        if (next && canHost(next.peerOs)) return next;
      }
      return null;
    };
    routesTo = (peer, target) => via(target)?.id === peer;
    neighbors = () => hub.bus.connectedIds().filter(current);
    socket = (id) => outboundOf(via(id));
    send = (id, m) => via(id)?.send(m) === true;
    identity = (id) => {
      const s = current(id);
      return s ? { name: s.displayName(), os: s.peerOs } : null;
    };
    relayedIdentity = (id, from) => {
      if (!canHost(identity(from)?.os) || id === room.self || current(id)) return null;
      const route = routes.lookup(id, from);
      if (route) return route;
      const entry = known(id);
      return entry && !entry.direct && entry.via.includes(from) ? { name: entry.name, os: entry.os } : null;
    };
    isLeaf = (id) => P.isPhoneOs(sess(id)?.peerOs || routes.lookup(id)?.os || known(id)?.os);
    members = () => {
      const list = new Map();
      for (const d of hub.peers({ indirect: true })) {
        if (allowed(d.id)) list.set(d.id, { id: d.id, name: d.name, os: d.os, online: !!via(d.id) });
      }
      for (const d of routes.entries()) list.set(d.id, { id: d.id, name: d.name, os: d.os, online: true });
      return [...list.values()].sort((a, b) => Number(b.online) - Number(a.online));
    };
    const enabled = () => o.settings().drop?.on === true && o.settings().mesh?.autoJoin !== false;
    let rosterPending = false;
    const routes = new DropRoutes({
      selfId: o.selfId, name: o.name, os: o.os, neighbors, identity, allowed, enabled,
      socket: id => outboundOf(current(id)),
      send: (id, msg) => current(id)?.send(msg) === true,
      onChange: () => {
        if (rosterPending) return;
        rosterPending = true;
        queueMicrotask(() => {
          rosterPending = false;
          for (const id of neighbors()) room.up(id, !isLeaf(id));
          room.rosterChanged();
        });
      },
    });
    let lastPolicy;
    refreshPolicy = () => {
      const policy = enabled();
      if (lastPolicy === policy) return;
      lastPolicy = policy;
      routes.sync();
    };
    wire.push((room) => {
      for (const t of [...TYPES, ROUTES]) hub.bus.on(t, (m, from, connection, ws) => {
        const s = current(from);
        const ingress = ws || connection;
        if (!s || !ingress || outboundOf(s) !== ingress || ingressOf(s, ingress) !== ingress) return;
        if (t === ROUTES) routes.receive(m, from, ingress);
        else heard(ingress, t, m, from);
      });
      const seen = new Map();
      const update = () => {
        routes.sync();
        const peers = new Set(neighbors());
        let updated = false;
        for (const id of seen.keys()) if (!peers.has(id)) { seen.delete(id); updated = true; }
        for (const id of peers) {
          const ws = outboundOf(current(id));
          if (seen.get(id) === ws) continue;
          seen.set(id, ws);
          joined(ws);
          room.up(id);
          updated = true;
        }
        if (updated) room.rosterChanged();
      };
      hub.on('change', update);
      update();
    });
  } else {
    const link = o.link;
    const cur = () => {
      const c = link.current;
      return c?.deviceId && c.transport !== 'ble' && link.outbound(c) ? c : null;
    };
    neighbors = () => (cur() ? [cur().deviceId] : []);
    socket = (id) => { const c = cur(); return c?.deviceId === id ? link.outbound(c) : null; };
    send = (id, m) => { const c = cur(); return c?.deviceId === id && link.sendNow(m) === true; };
    identity = (id) => { const c = cur(); return c?.deviceId === id ? { name: c.name, os: c.os } : null; };
    isLeaf = (id) => P.isPhoneOs(identity(id)?.os);
    members = () => { const c = cur(); return c ? [{ id: c.deviceId, name: c.name, os: c.os, online: true }] : []; };
    wire.push((room) => {
      for (const t of TYPES) {
        if (o.peerEvents) link.on(t, (m, ws) => {
          const c = cur();
          if (c && ws && link.outbound(c) === ws) heard(ws, t, m, c.deviceId);
        });
        else link.on(`t:${t}`, (m, ctx, ws) => {
          const c = cur();
          if (c && c === ctx && ws && link.outbound(c) === ws) heard(ws, t, m, c.deviceId);
        });
      }
      for (const event of [o.peerEvents ? 'welcome' : 'client', 'transport', 'closed']) link.on(event, () => {
        const c = cur();
        if (c) { joined(link.outbound(c)); room.up(c.deviceId); }
        room.rosterChanged();
      });
    });
  }

  const room = new DropRoom({
    selfId: o.selfId, name: o.name, os: o.os, dir: o.dir, settings: o.settings, save: o.save,
    neighbors, send, identity, relayedIdentity, routesTo, isLeaf, members,
    onChange: () => { refreshPolicy(); o.push(); },
    onNew: (it) => {
      if (!o.notify) return;
      const body = it.text || (it.file ? it.file.name : '');
      try { o.notify(it.name || 'Drop', body.slice(0, 200)); } catch (_) { /* no pop-up */ }
    },
  });
  for (const w of wire) w(room);

  // "name (2).ext"… A link is taken even when its target is gone (taken in shared/received.js):
  // the name is never handed out to be written through.
  const unique = (dir, name) => {
    const ext = path.extname(name);
    const base = name.slice(0, name.length - ext.length);
    let p = path.join(dir, name);
    for (let i = 2; taken(p) && i < 1000; i += 1) p = path.join(dir, `${base} (${i})${ext}`);
    return p;
  };

  async function act(a) {
    if (!a || typeof a !== 'object') return null;
    const id = typeof a.id === 'string' ? a.id : '';
    switch (a.do) {
      case 'view': return room.view();
      case 'send': {
        const r = room.post({ to: a.to, text: a.text });
        if (r.ok) r.unanswered = unanswered(a.to);
        return r;
      }
      case 'retry': return room.retry(id);
      case 'files': {
        const all = a.to === '*' || a.to === undefined;
        const target = all ? null : socket(a.to);
        const routes = all ? new Map(neighbors().map(id => [id, socket(id)])) : null;
        const current = () => all
          ? routes.size === neighbors().length && [...routes].every(([id, ws]) => socket(id) === ws)
          : !!target && socket(a.to) === target;
        if (!current()) return { ok: false, why: 'target' };
        let paths = Array.isArray(a.paths) ? a.paths.filter((p) => typeof p === 'string') : null;
        if (!paths) paths = o.pick ? await o.pick() : [];
        const out = { ok: true, sent: 0, big: [], bad: [] };
        for (const p of (paths || []).slice(0, 20)) {
          if (!current()) return { ok: false, why: 'target' };
          const r = room.post({ to: a.to, file: { path: p } });
          if (r.ok) out.sent += 1;
          else if (r.why === 'big') out.big.push(path.basename(p));
          else if (r.why === 'off' || r.why === 'target') return r;
          else out.bad.push(path.basename(p));
        }
        out.ok = !out.big.length && !out.bad.length;
        if (out.sent) out.unanswered = unanswered(a.to);
        return out;
      }
      case 'del': return { ok: room.del(id, a.all === true) };
      case 'clear': room.clear(); return { ok: true };
      case 'read': room.read(); return { ok: true };
      case 'open': case 'reveal': {
        const p = room.filePath(id);
        if (!p) return { ok: false };
        // A program or a script from another device is not run by a click. It is shown in its folder.
        const show = a.do === 'reveal' || RUNS.test(p);
        if (!show && o.open) o.open(p);
        if (show && o.reveal) o.reveal(p);
        return { ok: true, shown: show && a.do === 'open' };
      }
      case 'save': {
        const p = room.filePath(id);
        if (!p) return { ok: false };
        const dir = (o.downloads && o.downloads()) || path.join(require('os').homedir(), 'Downloads');
        try {
          fs.mkdirSync(dir, { recursive: true });
          // Exclusive: a file or link that appears after the name was chosen is never replaced or
          // written through; the next name is tried instead.
          let to, tries = 0;
          for (;;) {
            to = unique(dir, path.basename(p));
            try { fs.copyFileSync(p, to, fs.constants.COPYFILE_EXCL); break; }
            catch (e) { if (e.code !== 'EEXIST' || ++tries > 20) throw e; }
          }
          if (o.reveal) o.reveal(to);
          return { ok: true, path: to };
        } catch (e) { return { ok: false, why: e.message }; }
      }
      case 'thumb': {
        const v = room.byId && room.byId.get(id);
        const p = room.filePath(id);
        if (!p || !v || !v.file || !/^image\/(?:png|jpeg|gif|webp|bmp)$/.test(v.file.mime || '')) return '';
        try { return `data:${v.file.mime};base64,${fs.readFileSync(p).toString('base64')}`; } catch (_) { return ''; }
      }
      case 'set':
        if (typeof a.on === 'boolean') room.setOn(a.on);
        if (a.block && typeof a.block.id === 'string') room.block(a.block.id, a.block.on !== false, a.block.name);
        return { ok: true };
      default: return null;
    }
  }

  return { room, act, state: () => { refreshPolicy(); return room.state(); }, flush: () => room.flush() };
}

// The Electron parts every app passes the same way: its folder, the file picker, Open / Show in folder,
// Downloads, and a pop-up for a new message while the window isn't in front.
function electronParts(getWin) {
  const { app, dialog, shell, Notification } = require('electron');
  return {
    dir: app.getPath('userData'),
    downloads: () => app.getPath('downloads'),
    pick: async () => { const r = await dialog.showOpenDialog(getWin() || undefined, { properties: ['openFile', 'multiSelections'] }); return r.canceled ? [] : r.filePaths; },
    open: (p) => shell.openPath(p),
    reveal: (p) => shell.showItemInFolder(p),
    notify: (title, body) => {
      const w = getWin();
      if (w && !w.isDestroyed() && w.isVisible() && w.isFocused()) return;
      try { new Notification({ title, body }).show(); } catch (_) { /* none */ }
    },
  };
}

// Everything at once: the host, the page's 'drop' call, and its state. Returns the host.
function start(o, getWin) {
  const host = dropHost({ ...electronParts(getWin), ...o });
  require('electron').ipcMain.handle('drop', ({ sender, senderFrame }, a) => {
    const win = getWin();
    if (!win || win.isDestroyed() || sender !== win.webContents || !senderFrame
      || senderFrame !== sender.mainFrame || senderFrame.url.split(/[?#]/, 1)[0] !== o.controlURL) return null;
    return host.act(a);
  });
  require('electron').app.on('before-quit', () => host.flush());
  return host;
}

module.exports = { dropHost, electronParts, start };
