// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Multi-device sound routing and mixer state for mac/mesh/audioset.js.
'use strict';

const { resolve } = require('./mesh-graph.js');

// Is this Mac's edge to device `id` active? Without per-device consent, use settings.audio.send.
function sendsTo(hub, settings, id) {
  const self = hub.device && hub.device.id;
  if (!self) return false;
  const nodes = [{ id: self, os: osOf(process.platform), name: hub.device.name }]
    .concat(hub.sessions.list().filter((s) => s.connected).map((s) => ({ id: s.id, os: s.peerOs, name: s.displayName() })));
  const a = settings.audio || {};
  const edges = resolve('sound', {
    nodes,
    from: self,
    selected: () => hub.selectedId,
    allowed: (svc, from, to) => ((hub.consent ? hub.consent.get(to, 'audio', 'out') : !!a.send) ? true : 'Send is off for it'),
  });
  const e = edges.find((x) => x.to === id);
  return !!e && e.stage === 'active';
}

// What the mixer shows of one edge (shared/ui-sound-mix.js): its OS, both switches (the device's own pair,
// shared/consent.js), what the receiver told us of our sound there, and its sound here.
function mixOf(hub, settings, id, os, v) {
  const a = settings.audio || {};
  const c = hub.consent;
  return {
    os: os || '',
    sendOn: c ? !!c.get(id, 'audio', 'out') : !!a.send,
    recvOn: c ? !!c.get(id, 'audio', 'in') : !!a.receive,
    remote: v.remote || null,
    local: v.local || null,
  };
}

function osOf(platform) {
  return platform === 'darwin' ? 'mac' : platform === 'win32' ? 'win' : 'linux';
}

module.exports = { sendsTo, mixOf };
