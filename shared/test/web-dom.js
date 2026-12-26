// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Run with node shared/test/web-dom.js. Pass an older app.js to measure its baseline.
'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
if (!process.env.CHROME && fs.existsSync('/usr/bin/google-chrome')) process.env.CHROME = '/usr/bin/google-chrome';
const cdp = require('./deck-browser/cdp.js');

const chrome = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
if (typeof WebSocket !== 'function' || !fs.existsSync(chrome)) {
  console.log('web-dom: skipped (needs CHROME and Node with WebSocket)');
  process.exit(0);
}

// Run inside the real app closure in an isolated blank page. Drive XHR progress and the
// 200 ms timer synchronously so each sample represents one paint, regardless of CPU speed.
async function exercise(baseline) {
  const check = (ok, message) => { if (!ok) throw new Error(message); };
  const q = (s) => document.querySelector(s);
  const all = (s) => [...document.querySelectorAll(s)];
  const root = el('div', { id: 'root' });
  document.body.append(root, el('div', { id: 'toast' }));
  history.replaceState = () => {};
  window.fetch = async () => { throw new Error('offline'); };
  console.error = (e) => { throw e; };
  const requests = [];
  window.XMLHttpRequest = class {
    upload = {};
    open() {}
    send() { requests.push(this); }
    abort() { this.aborted = true; this.onloadend(); }
  };
  let tick;
  const timeout = window.setTimeout;
  window.setTimeout = (fn, ms) => ms === 200 ? (tick = fn) : timeout(fn, ms);
  const progress = (req, loaded) => { req.upload.onprogress({ loaded }); tick(); };
  const now = Date.now();
  Date.now = () => now;
  const at = now - 60000;
  const file = (id, from = 'pc', saved = 0) => ({
    id, at, kind: 'files', from, file: { name: id + '.png', size: 1000, fid: id, saved },
  });
  const batch = (n, make) => Array.from({ length: n }, (_, i) => make(i));
  const alert = (id) => ({ id, at, appName: 'App', title: 'News ' + id, body: 'Text', icon: '/icon.png' });
  const results = {};
  let created = 0, images = 0;
  for (const method of ['createElement', 'createElementNS']) {
    const create = document[method].bind(document);
    document[method] = (...args) => {
      const node = create(...args);
      created++;
      if (node.tagName === 'IMG') images++;
      return node;
    };
  }
  function measure(name, steps, step) {
    const observer = new MutationObserver(() => {});
    observer.observe(root, { childList: true, subtree: true });
    created = images = 0;
    for (let i = 1; i <= steps; i++) step(i);
    let added = 0, removed = 0;
    for (const r of observer.takeRecords()) {
      added += r.addedNodes.length;
      removed += r.removedNodes.length;
    }
    observer.disconnect();
    results[name] = { created, images, added, removed };
  }

  S.creds = { id: 'test', token: 'fixture' };
  S.pc = { name: 'Fixture', os: 'mac', extend: true };
  S.conn = 'online';
  frame();
  show('drop');
  onMessage({ t: 'chat.all', items: batch(200, (i) => i % 2
    ? { ...file(i), kind: 'drop' } : { id: i, at, text: 'A link https://example.org/' + i }) });
  const up = { name: 'upload.png', size: 1000 };
  upload([up], true, 'drop');
  const photo = q('.thread img');
  check(all('.msg').length === 201 && photo, 'Drop fixture');
  measure('drop', 50, (i) => progress(requests[0], i * 20));
  check(q('.msg .bar i').style.width === '100%', 'Drop advances');
  if (!baseline) check(photo.isConnected && q('.msg .sz').textContent.includes('1000 B'), 'Drop keeps photos and updates bytes');
  q('.msg .btn').click();

  show('files');
  onMessage({ t: 'chat.all', items: [...batch(40, (i) => file('out' + i, 'phone')),
    ...batch(100, (i) => file('in' + i, 'pc', i < 40 ? at : 0))] });
  upload([{ ...up, size: 1001 }], true);
  const tab = async (i) => { all('.seg button')[i].click(); await Promise.resolve(); };
  const sendTab = q('.seg button');
  check(all('.ext img').length === 40, '40 sent files');
  measure('send', 50, (i) => progress(requests[1], i * 20));
  check(q('.bar i').style.width === '100%', 'Send advances');
  await tab(1);
  const save = (got, saved = 0) => onMessage({ t: 'chat.state', id: 'in99', got, saved });
  save(1);
  const thumb = q('.row:has(.ext):has(.bar) .ext img');
  check(all('.page > div:not([hidden]) .row .ext img').length === 100 && thumb, '60 waiting and 40 saved files');
  measure('receive', 50, (i) => save(i * 19));
  check(q('.row:has(.ext) .bar i').style.width === '95%', 'Receive advances');
  if (!baseline) check(thumb.isConnected && thumb.closest('.row').textContent.includes('950 B'), 'Receive updates in place');
  save(1000, Date.now());
  check(!q('.row:has(.ext) .bar') && q('.seg button.on').textContent.includes('59'), 'saved file leaves waiting');
  progress(requests[1], 1001);
  await tab(0);
  check(q('.bar i').style.width === '100%' && q('.row:has(.bar) .hint').textContent.startsWith('1001 B'), 'Send catches up after tab change');
  if (!baseline) check(sendTab.isConnected && sendTab.getAttribute('aria-pressed') === 'true', 'segment selection stays on the original button');

  onMessage({ t: 'notifs.all', items: batch(100, alert) });
  show('overview');
  const action = q('.dv-actions button');
  action.focus();
  const pong = (i) => onMessage({ t: 'pong', at: performance.now() - 30 - i });
  measure('overview', 20, pong);
  if (!baseline) check(document.activeElement === action && q('.dv-facts dd:nth-child(4)').textContent === S.rtt + ' ms' && S.rtt >= 50, 'focused action and latency');
  show('receive');
  const segment = q('.seg button');
  measure('screen', 20, pong);
  if (!baseline) {
    const extend = segment.nextElementSibling;
    extend.focus();
    extend.click();
    check(segment.isConnected && document.activeElement === extend && extend.classList.contains('on') &&
      segment.getAttribute('aria-pressed') === 'false', 'Receive keeps segments and focus through selection');
  }
  show('notifications');
  const nav = q('nav button'), retained = q('.alert');
  measure('notifications', 50, (i) => onMessage({ t: 'notif', item: alert(100 + i) }));
  check(all('.alert').length === 100 && q('.alert .t').textContent === 'News 150', 'newest first, bounded list');
  if (baseline) return results;
  for (const [name, r] of Object.entries(results)) {
    const alerts = name === 'notifications';
    check(r.created <= (alerts ? 450 : 0) && r.images <= (alerts ? 50 : 0) &&
      r.added <= 60 && r.removed <= 60, name + ' rebuilt rows ' + JSON.stringify(r));
  }
  check(nav.isConnected && retained.isConnected, 'unchanged cards and navigation survive');
  onMessage({ t: 'notif', item: { ...alert(0), title: '<b>replacement</b>' } });
  check(q('.alert .t').textContent === '<b>replacement</b>' && !q('.alert b') && all('.alert').length === 100, 'replace by id as text');

  // Interleaved events, cancellation and re-pairing with the same ids.
  show('drop');
  const button = q('nav button');
  onMessage({ t: 'notif', item: alert(151) });
  const badge = q('nav .state, nav .count');
  onMessage({ t: 'notif', item: alert(152) });
  check(button.isConnected && badge.isConnected && badge.textContent === '2', 'unseen badge updates in place');
  onMessage({ t: 'chat.all', items: [{ id: 1, at, text: 'old message' }] });
  upload([up, up, up], true, 'drop');
  const bars = all('.msg .bar i');
  progress(requests[3], 400);
  all('.msg .btn')[1].click();
  onMessage({ t: 'chat.gone', id: 1 });
  progress(requests[2], 200);
  progress(requests[4], 700);
  check(requests[3].aborted && !bars[1].isConnected && !q('.bubble') && all('.msg').length === 2 &&
    q('.msg .bar i') === bars[0] && bars[0].style.width === '20%' && bars[2].isConnected && bars[2].style.width === '70%', 'cancel only the middle upload');
  disconnectHere();
  check(!bars[0].isConnected && !button.isConnected && built.size === 1, 'disconnect retires cached pages');
  dropCreds('');
  check(requests.every((req) => req.aborted) && !S.chat.length && !S.notifs.length, 'forget cancels all old requests');
  requests[4].upload.onprogress({ loaded: 900 });
  requests[4].onloadend();
  onMessage({ t: 'paired', id: 'next', token: 'next', pc: { name: 'Next' } });
  check(!S.uploads.size && !S.notifs.length && !q('nav .state, nav .count') && !q('.mini-list .row'), 'fresh pairing');
  show('drop');
  onMessage({ t: 'chat.all', items: [{ id: 1, at, text: 'new message' }] });
  check(all('.msg').length === 1 && q('.bubble').textContent === 'new message', 'no stale rows');
  return results;
}

(async () => {
  const source = fs.readFileSync(process.argv[2] || path.join(__dirname, '../../web/app.js'), 'utf8');
  const start = source.indexOf('  // ---------------------------------------------------------------- start\n');
  if (start < 0) throw new Error('missing app startup marker');
  const inst = await cdp.launch({ profile: path.join(os.tmpdir(), 'twindesk-web-dom') });
  try {
    const script = source.slice(0, start) + 'return (' + exercise + ')(' + !!process.argv[2] + ');})();';
    for (const width of [1280, 390]) {
      const { sessionId } = await cdp.newPage(inst.conn, 'about:blank');
      await inst.conn.send('Emulation.setDeviceMetricsOverride', { width, height: 844, deviceScaleFactor: 1, mobile: false }, sessionId);
      console.log('web-dom', width, JSON.stringify(await cdp.evaluate(inst.conn, sessionId, script)));
    }
  } finally { await cdp.close(inst); }
})().catch((e) => { console.error(e); process.exitCode = 1; });
