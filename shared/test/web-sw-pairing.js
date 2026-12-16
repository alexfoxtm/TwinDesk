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

  // No pairing yet: only the app's name, with nothing of the push.
  await first.push({ title: 'Secret mail', body: 'the code is 123456', kind: 'notifs' });
  assert.strictEqual(first.shown.length, 1);
  assert.strictEqual(first.shown[0].title, 'TwinDesk');
  assert.strictEqual(first.shown[0].opts.body, '');
  assert.ok(!JSON.stringify(first.shown[0].opts).includes('Secret') && !JSON.stringify(first.shown[0].opts).includes('123456'), 'nothing of the push is shown');
  assert.strictEqual(Object.keys(first.shown[0].opts.data).length, 0, 'and it carries no action');

  // A push with no data is the same.
  await first.push(null);
  assert.strictEqual(first.shown[1].title, 'TwinDesk');

  // Paired: the page's content shows.
  await first.setPairing(true);
  await first.push({ title: 'Secret mail', body: 'the code is 123456', kind: 'notifs' });
  assert.strictEqual(first.shown[2].title, 'Secret mail');

  // A restarted worker reads the marker from Cache Storage.
  const second = worker(cache);
  await second.push({ title: 'After restart', body: 'x', kind: 'notifs' });
  assert.strictEqual(second.shown[0].title, 'After restart');

  // Forgotten again: nothing of the push, also after a restart.
  await second.setPairing(false);
  const third = worker(cache);
  await third.push({ title: 'Queued before Forget', body: 'still secret', kind: 'clip' });
  assert.strictEqual(third.shown[0].title, 'TwinDesk');
  assert.ok(!JSON.stringify(third.shown[0].opts).includes('Queued') && !JSON.stringify(third.shown[0].opts).includes('secret'));

  console.log('web-sw-pairing: ok');
})().catch((e) => { console.error(e); process.exit(1); });
