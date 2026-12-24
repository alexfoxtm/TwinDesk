// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Multi-device: a device that is not selected has this Mac's apps open when its pair's Apps switch goes
// off (pair.sync). The consent 'change' handler in mac/mesh/main.js tells the apps, so the windows listed
// to it are withdrawn and its later focus or close does nothing. The handler is sliced out of main.js;
// Apps and the consent are the real ones. No Electron.
// Run with: node mac/mesh/test/apps-consent.test.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { EventEmitter } = require('events');
const P = require('../../../shared/protocol.js');
const { consent: makeConsent } = require('../../../shared/consent.js');
const { FEATURES } = require('../../pairsync');
const { Apps } = require('../../apps.js');
const { runTests } = require('./lib/run.js');

const main = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');

// The handler, wired to `consent` and `svc`.
function wire(consent, svc) {
  const start = main.indexOf("consent.on('change', () => {");
  const end = main.indexOf('\n  });', start);
  assert.ok(start >= 0 && end > start, 'the consent handler is in mac/mesh/main.js');
  vm.runInNewContext(main.slice(start, end + 6), { consent, svc, pushState: () => {} });
}

// Device A has an app open here; B is selected, with its own Apps switch (the settings) on.
function fixture() {
  const settings = { apps: { offer: true }, sharing: { on: true }, virtual: {}, pairSync: { A: { apps: { out: true } } } };
  const consent = makeConsent({ features: FEATURES, settings: () => settings, selectedId: () => 'B' });
  const ws = {};
  const ctx = { deviceId: 'A', ws };
  const sent = [];
  const calls = [];
  const server = Object.assign(new EventEmitter(), { current: ctx, sendToClient: (m) => sent.push(m) });
  const apps = new Apps({
    server, helper: { request: async (name, args) => { calls.push([name, args]); return {}; } },
    displays: { target: () => null }, stream: new EventEmitter(), getSettings: () => settings,
    allows: () => consent.get('A', 'apps', 'out'), // as mac/mesh/services.js
  });
  apps.launched.set('x', { pid: 41 });
  apps.windows = [{ wid: 7, id: 'x' }];
  apps.windowsFor = 'A';
  const applied = [];
  const other = (name) => ({ applySettings: () => applied.push(name) });
  wire(consent, {
    clipboard: other('clipboard'), notifs: other('notifs'), terminal: other('terminal'), sshClient: other('sshClient'),
    pcApps: other('pcApps'), appSend: other('appSend'), apps,
  });
  return { apps, consent, sent, calls, applied, ask: (t) => server.emit(`t:${t}`, { t, wid: 7 }, ctx, ws) };
}

runTests([
  ['its Apps switch off: nothing is raised or closed any more', () => {
    const f = fixture();
    assert.ok(f.consent.set('A', 'apps', 'out', false));
    f.ask(P.T.APP_FOCUS);
    f.ask(P.T.APP_CLOSE);
    assert.deepStrictEqual(f.calls, []);
    assert.deepStrictEqual(f.sent.filter((m) => m.t === P.T.APP_WINDOWS), [{ t: P.T.APP_WINDOWS, windows: [] }], 'the list is withdrawn');
    assert.ok(f.applied.includes('appSend'), 'the apps sent to another Mac hear it too');
  }],
  ['the screen share its apps turned on still goes off again', async () => {
    const f = fixture();
    const shared = [];
    f.apps.setSharing = (on) => shared.push(on);
    f.apps.autoShare = true;
    f.apps._startPolling();
    f.consent.set('A', 'apps', 'out', false);
    assert.ok(f.apps.timer, 'it is looked after until then');
    f.apps.emptySince = Date.now() - 60000; // nothing open for a while
    await f.apps._poll();
    assert.deepStrictEqual(shared, [false]);
    assert.strictEqual(f.apps.timer, null);
  }],
  ['another switch of its pair, or another device: its windows stay', () => {
    const f = fixture();
    assert.ok(f.consent.set('A', 'clipboard', 'out', false));
    assert.ok(f.consent.set('C', 'apps', 'out', false));
    f.ask(P.T.APP_CLOSE);
    assert.deepStrictEqual(f.calls, [['appClose', { wid: 7 }]]);
  }],
]);
