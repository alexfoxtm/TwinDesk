// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
'use strict';

const PKG = /^[A-Za-z]\w*(\.[A-Za-z_]\w*)+$/;
const ROW_ID = /^[\w.]{1,200}$/;
const KEY = /^[1-9]\d{0,9}$/;
const COMPONENT = /^[\w.]+\/[\w.$]+$/;
const KINDS = new Set(['managed', 'clone']);
const STATES = new Set(['ready', 'paused', 'locked']);

function opaqueId(value) {
  return typeof value === 'string' && value.length > 0 && !/[\s\u0000-\u001f\u007f]/.test(value);
}

// device and pair are supplied by the authenticated session, never by a wire row or the UI.
function makeIdent(input) {
  const { device, pair = null, profile = null, pkg } = input || {};
  if (!opaqueId(device) || (pair !== null && !opaqueId(pair))) return null;
  if (typeof pkg !== 'string' || !ROW_ID.test(pkg)) return null;
  if (profile !== null && (typeof profile !== 'string' || !KEY.test(profile) || !pair || !PKG.test(pkg))) return null;
  return Object.freeze({ device, pair, profile, pkg });
}

function identKey({ device, pair, profile, pkg }) {
  return `${device}\0${pair ?? ''}\0${profile ?? ''}\0${pkg}`;
}

function sameIdent(a, b) {
  return !!a && !!b && identKey(a) === identKey(b);
}

function identLive(ident, current, ANDROID = 'android') {
  return !!ident && current?.os === ANDROID && current.authed === true && !current.released &&
    current.deviceId === ident.device && (current.appsPair ?? null) === ident.pair &&
    (ident.profile === null || opaqueId(ident.pair));
}

function stubId({ pkg, profile }) {
  return profile === null ? `phone:${pkg}` : `phone:${pkg}#${profile}`;
}

function validComponent(comp, pkg) {
  return typeof comp === 'string' && comp.startsWith(`${pkg}/`) && COMPONENT.test(comp);
}

function acceptApps(raw) {
  if (!Array.isArray(raw)) return [];
  const apps = new Map();
  const keys = new Set();
  for (const row of raw) {
    const { id, name, comp, icon } = row || {};
    if (typeof id !== 'string' || !ROW_ID.test(id) || !PKG.test(id)) continue;
    if (keys.has(id)) {
      apps.delete(id);
      continue;
    }
    keys.add(id);
    if (apps.size >= 2000 || !validComponent(comp, id)) continue;
    apps.set(id, {
      id, comp,
      name: (typeof name === 'string' && name.slice(0, 100)) || id,
      icon: typeof icon === 'string' && icon.length < 60000 && /^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/.test(icon) ? icon : '',
    });
  }
  return [...apps.values()];
}

function acceptProfiles(raw) {
  if (!Array.isArray(raw)) return [];
  const counts = new Map();
  for (const row of raw) {
    if (typeof row?.key === 'string' && KEY.test(row.key)) counts.set(row.key, (counts.get(row.key) || 0) + 1);
  }
  return raw.filter((row) => counts.get(row?.key) === 1 && KINDS.has(row.kind) && STATES.has(row.state))
    .slice(0, 8).map(({ key, kind, state, apps }) => ({ key, kind, state, apps: state === 'ready' ? acceptApps(apps) : [] }));
}

function findProfileApp(inv, ident, expected) {
  if (!ident?.profile || !ident.pair || inv?.device !== ident.device || inv.pair !== ident.pair) return null;
  const profile = inv.profiles?.find((row) => row.key === ident.profile && row.state === 'ready');
  if (expected && profile?.kind !== expected.kind) return null;
  return profile?.apps.find((row) => row.id === ident.pkg && (!expected || row.comp === expected.comp)) ?? null;
}

module.exports = { makeIdent, identKey, sameIdent, identLive, stubId, acceptProfiles, findProfileApp, PKG, KEY, validComponent };
