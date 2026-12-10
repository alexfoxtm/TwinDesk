// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/term-mesh.js: the Terminal page's local view. It lists this computer's peers that may have a
// terminal, skips phones and itself, caps the list, and says for each whether it may open a terminal
// here (consent out), whether this computer opens one there (consent in), and whether a terminal ask
// waits. The Mac fork reaches this computer as `ssh alexfoxtm-twindesk-<name>`, upstream as
// `ssh twindesk-<name>`. Fakes only: no peer, socket, or SSH config is touched.
// Run: node shared/test/term-mesh.js
'use strict';

const assert = require('assert');
const { termMeshView } = require('../term-mesh.js');

const SELF = 'self-1';
const PC = 'pc-1';
const PHONE = 'phone-1';

// A view from fakes. Each argument defaults to a quiet one; pass what the case needs.
function view({ devices, consent, asks, units, nick, alias, unit } = {}) {
  const nicks = nick || { [SELF]: 'Desk Nick', [PC]: 'Ryzen', [PHONE]: 'Pixel' };
  const aliases = alias || {};
  return termMeshView({
    selfId: SELF,
    selfName: 'Desk',
    devices: devices || (() => [
      { id: SELF, name: 'Desk', os: 'mac', connected: true },
      { id: PC, name: 'Ryzen', os: 'mac', connected: true },
      { id: PHONE, name: 'Pixel', os: 'ios', connected: true },
    ]),
    consent: { get: consent || (() => false) },
    pairSync: { asks: () => asks || [] },
    names: {
      nick: (id) => nicks[id] || '',
      alias: (id, name) => aliases[id] || `alias-${id}`,
    },
    unit: unit || ((id) => (units || {})[id]),
  });
}

// The phone is omitted, the computer is listed, and self is never a device.
{
  const v = view({
    consent: (id, feature, dir) => id === PC && feature === 'terminal' && dir === 'out',
    asks: [{ id: PC, feature: 'terminal', at: 111 }, { id: PC, feature: 'files', at: 222 }],
    units: { [PC]: { ready: true, why: 'allowed' } },
  });
  assert.deepStrictEqual(v.devices.map((d) => d.id), [PC], 'the phone and self are omitted');
  const pc = v.devices[0];
  assert.strictEqual(pc.name, 'Ryzen');
  assert.strictEqual(pc.nick, 'Ryzen', 'nick from names.nick');
  assert.strictEqual(pc.alias, `alias-${PC}`, 'alias from names.alias');
  assert.strictEqual(pc.connected, true);
  assert.strictEqual(pc.here, true, 'here follows consent terminal out');
  assert.strictEqual(pc.there, false, 'there follows consent terminal in');
  assert.strictEqual(pc.asked, true, 'asked: a terminal ask for this id');
  assert.strictEqual(pc.ready, true, 'ready from unit');
  assert.strictEqual(pc.why, 'allowed', 'why from unit');
  // Only the terminal ask is on the result, with the device name and its time.
  assert.deepStrictEqual(v.asks, [{ id: PC, name: 'Ryzen', at: 111 }]);
  assert.deepStrictEqual(v.me, {
    id: SELF, name: 'Desk', nick: 'Desk Nick', alias: `alias-${SELF}`,
    reach: { mac: 'alexfoxtm-twindesk-desk-nick', other: 'twindesk-desk-nick' },
  });
}

// there follows consent in; asked stays false without a terminal ask.
{
  const v = view({ consent: (id, feature, dir) => id === PC && feature === 'terminal' && dir === 'in' });
  const pc = v.devices[0];
  assert.strictEqual(pc.here, false);
  assert.strictEqual(pc.there, true);
  assert.strictEqual(pc.asked, false, 'no terminal ask: not asked');
  assert.deepStrictEqual(v.asks, []);
}

// A files ask for the same computer is not a terminal ask.
{
  const v = view({ asks: [{ id: PC, feature: 'files', at: 333 }] });
  assert.strictEqual(v.devices[0].asked, false, 'a files ask does not mark the terminal asked');
  assert.deepStrictEqual(v.asks, []);
}

// An empty nick falls back to the device name for both reach aliases.
{
  const v = view({ nick: {} });
  assert.deepStrictEqual(v.me.reach, { mac: 'alexfoxtm-twindesk-desk', other: 'twindesk-desk' });
}

// A missing unit: ready false, why ''. Both unit returning nothing and no unit at all.
{
  const pc = view({ units: {} }).devices[0];
  assert.strictEqual(pc.ready, false);
  assert.strictEqual(pc.why, '');
  const noUnit = view({ unit: undefined });
  assert.strictEqual(noUnit.devices[0].ready, false);
  assert.strictEqual(noUnit.devices[0].why, '');
}

// The cap is 32 peers: the 32nd is listed, the 33rd is omitted.
{
  const many = Array.from({ length: 33 }, (_, i) => ({ id: `c${i + 1}`, name: `C${i + 1}`, os: 'linux', connected: true }));
  const v = view({ devices: () => [{ id: SELF, name: 'Desk', os: 'mac' }, ...many] });
  assert.strictEqual(v.devices.length, 32, 'at most the view cap is listed');
  assert.strictEqual(v.devices[0].id, 'c1');
  assert.strictEqual(v.devices[31].id, 'c32');
  assert.ok(!v.devices.some((d) => d.id === 'c33'), 'past the cap: omitted');
}

console.log('term-mesh: ok');
