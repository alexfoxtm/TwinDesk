// TwinDesk (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Web service worker with no pairing left shows nothing a push carried: the browser still
// requires a visible notification, so it shows only the app's name. The marker the page writes
// survives a worker restart in Cache Storage. Run with: node shared/test/web-sw-pairing.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const SOURCE = fs.readFileSync(path.join(__dirname, '../../web/sw.js'), 'utf8');

// One worker (or a restarted one) over the same Cache Storage.
function worker(cache) {
  const handlers = {};
  const shown = [];
  const caches = {
    open: async () => ({
      match: async (k) => (cache.has(k) ? { text: async () => cache.get(k) } : undefined),
      put: async (k, r) => { cache.set(k, await r.text()); },
      delete: async (k) => cache.delete(k),
      keys: async () => [...cache.keys()],
      add: async () => {},
    }),
    keys: async () => ['twindesk-shell-v1', 'twindesk-pairing'],
  };
  const self = {
    addEventListener: (t, f) => { handlers[t] = f; },
    registration: { showNotification: async (title, opts) => { shown.push({ title, opts }); } },
    clients: { matchAll: async () => [] },
    navigator: { setAppBadge() {}, clearAppBadge() {} },
    skipWaiting() {},
  };
  vm.runInNewContext(SOURCE, { self, caches, Response, URL, console, setTimeout }, { filename: 'web/sw.js' });
  const waits = (fn) => { const w = []; fn(w); return Promise.all(w); };
  return {
    shown,
    setPairing: (on) => waits((w) => handlers.message({ data: { t: 'pairing', on }, waitUntil: (p) => w.push(p), source: null })),
    push: (payload) => waits((w) => handlers.push({ data: payload === null ? null : { json: () => payload, text: () => JSON.stringify(payload) }, waitUntil: (p) => w.push(p) })),
  };
}

(async () => {
  const cache = new Map();
  const first = worker(cache);

  // No marker: an updated worker on a page that was paired before it still shows the content.
  await first.push({ title: 'Secret mail', body: 'the code is 123456', kind: 'notifs' });
  assert.strictEqual(first.shown.length, 1);
  assert.strictEqual(first.shown[0].title, 'Secret mail', 'a missing marker means paired');

  // Forget writes the unpaired marker: nothing of the push is shown, only the app's name.
  await first.setPairing(false);
  await first.push({ title: 'Secret mail', body: 'the code is 123456', kind: 'notifs' });
  assert.strictEqual(first.shown[1].title, 'TwinDesk');
  assert.strictEqual(first.shown[1].opts.body, '');
  assert.ok(!JSON.stringify(first.shown[1].opts).includes('Secret') && !JSON.stringify(first.shown[1].opts).includes('123456'), 'nothing of the push is shown');
  assert.strictEqual(Object.keys(first.shown[1].opts.data).length, 0, 'and it carries no action');

  // A push with no data is the same while unpaired.
  await first.push(null);
  assert.strictEqual(first.shown[2].title, 'TwinDesk');

  // A new pairing removes the marker: the content shows again.
  await first.setPairing(true);
  await first.push({ title: 'Secret mail', body: 'the code is 123456', kind: 'notifs' });
  assert.strictEqual(first.shown[3].title, 'Secret mail');

  // A restarted worker reads the unpaired marker from Cache Storage.
  await first.setPairing(false);
  const second = worker(cache);
  await second.push({ title: 'Queued before Forget', body: 'still secret', kind: 'clip' });
  assert.strictEqual(second.shown[0].title, 'TwinDesk');
  assert.ok(!JSON.stringify(second.shown[0].opts).includes('Queued') && !JSON.stringify(second.shown[0].opts).includes('secret'));

  // And a restarted worker after a new pairing shows content.
  await second.setPairing(true);
  const third = worker(cache);
  await third.push({ title: 'After pairing again', body: 'x', kind: 'notifs' });
  assert.strictEqual(third.shown[0].title, 'After pairing again');

  console.log('web-sw-pairing: ok');
})().catch((e) => { console.error(e); process.exit(1); });
