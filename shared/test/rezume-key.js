// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The ReZume shortcut (settings.rezume.key): kept only when shared/jumpkeys.js valid(), registered as
// its own GlobalJumps, and Send to (push) with what it needs.
// Run: node shared/test/rezume-key.js
'use strict';
const assert = require('assert');
const J = require('../jumpkeys.js');
const P = require('../protocol.js');
const { ReZume, normalize, TTL_MS } = require('../rezume.js');
const { soloLink } = require('../rezume-solo.js');

// ---- settings: a string the jump keys accept, else '' (an old file has none) ----
assert.strictEqual(normalize(undefined).key, '');
assert.strictEqual(normalize({}).key, '');
assert.strictEqual(normalize({ on: true }).key, '', 'an old settings file has no key');
assert.strictEqual(normalize({ key: 'Control+Alt+R' }).key, 'Control+Alt+R');
for (const bad of ['R', 'Control+Alt', 'Control+Alt+Shift+Command+K', 'Control+Control+R', 'Control+Alt+' + 'R'.repeat(49), 42, { a: 1 }, ['Alt+J']]) {
  assert.strictEqual(normalize({ key: bad }).key, '', JSON.stringify(bad));
}

// The accepted list is exactly J.valid (the examples jumpkeys.test.js shares).
for (const acc of ['Control+Alt+1', 'Alt+J', 'Control+Alt+Shift+K', 'Control+Shift+1', 'J', 'Control+Alt', 'Control+Alt+1+2+3', 'Control+Control+R', 'A+B', 'F14', 'Alt+', 'Control+Alt+' + 'R'.repeat(49)]) {
  assert.strictEqual(normalize({ key: acc }).key, J.valid(acc) ? acc : '', acc);
}

// ---- one entry at home: registers, fires, unregisters, reports a taken key, registers once ----
{
  const reg = new Map();
  let calls = 0;
  const gs = {
    register: (acc, fn) => { calls++; if (acc === 'Alt+9') return false; reg.set(acc, fn); return true; },
    unregister: (acc) => reg.delete(acc),
  };
  const fired = [];
  const g = new J.GlobalJumps(gs, (id) => fired.push(id));
  g.sync({ rezume: 'Control+Alt+R' });
  assert.deepStrictEqual([...reg.keys()], ['Control+Alt+R']);
  assert.deepStrictEqual(g.errors, {});
  reg.get('Control+Alt+R')();
  assert.deepStrictEqual(fired, ['rezume']);
  g.sync({ rezume: 'Control+Alt+R' });
  assert.strictEqual(calls, 1, 'the same map twice registers once');
  g.sync(null);
  assert.strictEqual(reg.size, 0, 'null unregisters it');
  g.sync({ rezume: 'Alt+9' });
  assert.strictEqual(reg.size, 0);
  assert.deepStrictEqual(g.errors, { rezume: 'Another app uses this shortcut' });
}

// ---- push(): the tray's Send to, only with a peer, ReZume on, the peer's policy on, a fresh item ----
function rz({ peer = 'other', on = true, policy = { on: true, web: true } } = {}) {
  const sent = [];
  const r = new ReZume({
    link: {
      on: () => {}, send: (m) => sent.push(m), peer: () => (peer ? { os: P.OS.MAC, name: 'Other' } : null),
      welcome: () => {}, closed: () => {},
    },
    cfg: () => normalize({ on }),
  });
  r.peerPolicy = policy && { ...policy };
  r.last = { kind: 'web', url: 'https://example.com/page', title: 'Example', app: 'chrome', appName: 'Chrome', key: 'web https://example.com/page', seenAt: Date.now() };
  r.sent = sent;
  return r;
}
const offers = (r) => r.sent.filter((m) => m.t === P.T.RZ_OFFER);

(async () => {
  const noPeer = rz({ peer: null });
  assert.strictEqual(await noPeer.push(), false);
  assert.strictEqual(offers(noPeer).length, 0, 'no peer: no offer');

  const off = rz({ on: false });
  assert.strictEqual(await off.push(), false);
  assert.strictEqual(offers(off).length, 0, 'ReZume off: no offer');

  const peerOff = rz({ policy: { on: false } });
  assert.strictEqual(await peerOff.push(), false);
  assert.strictEqual(offers(peerOff).length, 0, 'the peer’s policy off: no offer');

  const stale = rz();
  stale.last.seenAt = Date.now() - TTL_MS - 1;
  assert.strictEqual(await stale.push(), false);
  assert.strictEqual(offers(stale).length, 0, 'no fresh item: no offer');

  const ok = rz();
  assert.strictEqual(await ok.push(), true);
  assert.strictEqual(offers(ok).length, 1, 'one offer');
  assert.strictEqual(offers(ok)[0].push, true, 'as a push');

  // ---- the device ReZume is with: chosen and connected is id(); two with none picked is 'pick' ----
  const connected = [];
  const sessions = new Map();
  const bus = { connectedIds: () => connected.slice(), onPeer: () => {}, on: () => {}, send: () => {} };
  const saved = { v: null };
  const solo = soloLink({ bus, sessions: { get: (id) => sessions.get(id) || null }, partner: { get: () => saved.v, set: (v) => { saved.v = v; } } });
  const add = (id, os) => { sessions.set(id, { peerOs: os, name: id }); connected.push(id); };
  add('a', P.OS.MAC);
  add('b', P.OS.WIN);
  assert.strictEqual(solo.blocked(), 'pick');
  assert.strictEqual(solo.id(), null);
  const settings = { rezume: { on: true, key: 'Control+Alt+R' } };
  const syncMap = () => (settings.rezume.on && solo.id() && settings.rezume.key ? { rezume: settings.rezume.key } : null);
  assert.strictEqual(syncMap(), null, 'not synced with no pick');
  solo.choose('b');
  assert.strictEqual(solo.id(), 'b');
  assert.deepStrictEqual(syncMap(), { rezume: 'Control+Alt+R' });

  // The row keeps Clear while a key is saved, names a taken key, and the jump card refuses this key.
  const fs = require('fs');
  const path = require('path');
  const ui = fs.readFileSync(path.join(__dirname, '../ui-rezume.js'), 'utf8');
  const jump = fs.readFileSync(path.join(__dirname, '../ui-jump.js'), 'utf8');
  assert.ok(ui.includes('clearKey.disabled = !h.key'), 'Clear stays enabled while a key is saved');
  assert.ok(!ui.includes('clearKey.disabled = !ready'), 'Clear is not tied to the dimmed row');
  assert.ok(ui.includes("h.mesh === 'pick'"), 'the pick reason is mesh pick');
  assert.ok(ui.includes('shortcutRow.setHint(why)'), 'a taken key is named in the hint');
  assert.ok(jump.includes("That shortcut is ReZume"), 'the jump card refuses the ReZume key');

  console.log('rezume key: ok');
})();
