// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Local API layout actions for Multi-device (wired from */mesh/main.js).
'use strict';

const LAPI = require('./layout-api.js');

function createMeshLayoutApi({ layoutSync, consent, hub, syncAction, selfId, knownIds }) {
  // consent is a getter: the selected device's cursor switch goes through the Multi-device tab's
  // syncAction, and every other device's through the consent instance it returns.
  const syncCursor = (id, on) => {
    if (hub && id === hub.selectedId) {
      if (syncAction) {
        syncAction('cursor', 'out', on);
        syncAction('cursor', 'in', on);
      }
      return;
    }
    const c = consent && consent();
    if (!c) return;
    c.set(id, 'cursor', 'out', on);
    c.set(id, 'cursor', 'in', on);
  };
  return {
    get: () => LAPI.getLayoutResponse(layoutSync(), consent && consent()),
    post: (body) => LAPI.postLayout(body, {
      layoutSync: layoutSync(),
      consent: consent && consent(),
      syncCursor,
      knownIds: knownIds(),
      selfId,
    }),
  };
}

module.exports = { createMeshLayoutApi };