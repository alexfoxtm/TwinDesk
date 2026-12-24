// TwinDesk — Copyright (C) 2026 inukaasith, Erdoğan Yeşil. GPL-3.0, see LICENSE.
// The mesh's files in userData (docs/multi-device.md, rule 4). Everything goes through ../store.js,
// except what the one-to-one app keeps, which the mesh starts from but never writes:
//   hosts.json     read and written as hosts-mesh.json, the hosts this Mac dials (links.js); each host
//                  of the one-to-one app (hosts.json) joins the list
//   paired.json    read and written as paired-mesh.json, the devices that dial this Mac (pairing.js);
//                  each device paired in the one-to-one app (paired.json) joins the list
//   settings       settings.json holds what the one-to-one app has too (the same choices in both),
//                  multi.json what only the mesh has (layout, mesh)
// Each joins once (multi.json `imported`): one forgotten here stays forgotten, and one paired again in
// the one-to-one app (a new token) joins again.
'use strict';

const { normalizeDebug } = require('../../shared/debug-settings.js');

const store = require('../store');

const MULTI = 'multi.json';
const MINE = { 'hosts.json': 'hosts-mesh.json', 'paired.json': 'paired-mesh.json' };
const KEY = { 'hosts.json': (e) => e.token, 'paired.json': (e) => e.tokenHash }; // what makes an entry new
const ID = (e) => e.macId || e.id;

// multi.json holds an object; the one-to-one store hands back whatever the file parsed as, so a
// null, a list or a number is no settings at all rather than something to read fields off.
function multi() {
  const m = store.read(MULTI, {});
  return m && typeof m === 'object' && !Array.isArray(m) ? m : {};
}

function imported(name) {
  const im = multi().imported || {};
  return Array.isArray(im[name]) ? im[name] : [];
}

function remember(name, keys) {
  const m = multi();
  const im = { ...(m.imported || {}) };
  im[name] = [...imported(name), ...keys].slice(-50);
  store.write(MULTI, { ...m, imported: im });
}

// The mesh's list, and the one-to-one app's entries that are new to it.
function merged(name, fallback) {
  const mine = store.read(MINE[name], null);
  let list = Array.isArray(mine) ? mine : [];
  const seen = imported(name);
  const took = [];
  for (const e of store.read(name, [])) {
    const k = e && KEY[name](e);
    if (typeof k !== 'string' || !k || seen.includes(k)) continue;
    list = [...list.filter((x) => !x || ID(x) !== ID(e)), e]; // a new pairing: the old token here no longer works
    took.push(k);
  }
  if (took.length) {
    store.write(MINE[name], list);
    remember(name, took);
  }
  return Array.isArray(mine) || took.length ? list : fallback;
}

function read(name, fallback) {
  return MINE[name] ? merged(name, fallback) : store.read(name, fallback);
}

function write(name, data) {
  store.write(MINE[name] || name, data);
}

function loadSettings() {
  const out = store.loadSettings();
  const m = multi();
  out.layout = m.layout; // the shared layout (layout-sync.js); none until one was edited
  out.layoutDisplays = m.layoutDisplays || null; // the other devices' monitors (the monitor map, #225)
  // Join every device automatically: on unless switched off in the Multi-device tab, so every computer the
  // mouse goes through is connected to the others; a paired device can add others without a pairing code.
  // The other devices' logs (docs/peer-logs.md): ours to them, theirs copied here; on unless switched off.
  const ml = m.mesh || {};
  // Debug (docs/debug.md): who may debug this Mac, Allow any command, the verbose log.
  out.mesh = { autoJoin: !switchedOff(m.mesh), shareLogs: ml.shareLogs !== false, collectLogs: ml.collectLogs !== false, debug: normalizeDebug(ml.debug) };
  return out;
}

// Off only when switched off here: saved with `chosen`. Before 2.2.0 it was off by default and every save
// wrote that false, which isn't anyone's choice.
function switchedOff(mesh) {
  return !!mesh && mesh.autoJoin === false && mesh.chosen === true;
}

function saveSettings(s) {
  const { layout, layoutDisplays, mesh, ...rest } = s;
  store.saveSettings(rest);
  const join = !mesh || mesh.autoJoin !== false;
  store.write(MULTI, { ...multi(), layout, layoutDisplays, mesh: { ...(join ? { autoJoin: true } : { autoJoin: false, chosen: true }), shareLogs: !mesh || mesh.shareLogs !== false, collectLogs: !mesh || mesh.collectLogs !== false, debug: normalizeDebug(mesh && mesh.debug) } });
}

module.exports = { init: store.init, filePath: store.filePath, read, write, loadSettings, saveSettings, validScrollSpeed: store.validScrollSpeed };
