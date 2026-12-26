// TwinDesk — GPL-3.0, see LICENSE.
// Run with node shared/test/web-state-updates.js [older-app.js]. Timings are informational.
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
if (!process.env.CHROME && fs.existsSync('/usr/bin/google-chrome')) process.env.CHROME = '/usr/bin/google-chrome';
const cdp = require('./deck-browser/cdp');
if (!global.WebSocket || !fs.existsSync(process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome')) {
  console.log('web-state-updates: skipped (needs Chrome and Node with WebSocket)');
  process.exit(0);
}

async function exercise(baseline) {
  const check = (ok, msg) => { if (!ok) throw new Error(msg); };
  const q = (selector) => document.querySelector(selector);
  document.body.append(el('div', { id: 'root' }), el('div', { id: 'toast' }));
  window.fetch = async () => { throw new Error('offline'); };
  console.error = (e) => { throw e; };
  S.creds = { id: 'local', token: 'fixture' };
  S.pc = { name: 'Fixture', os: 'mac' };
  S.conn = 'online';
  frame();
  show('files');
  const now = Date.now();
  Date.now = () => now;
  const hour = 3600000;
  const file = (id) => ({ id, kind: 'files', from: 'pc', at: now - (100 - id) * hour,
    file: { fid: id, name: id + '.txt', size: 1500, saved: id < 40 ? now - 30 * hour : 0 } });
  const reset = () => onMessage({ t: 'chat.all', items: Array.from({ length: 100 }, (_, i) => file(i)) });
  reset();
  const formatter = Intl.DateTimeFormat;
  let setups = 0;
  Intl.DateTimeFormat = class extends formatter {
    constructor(...args) { super(...args); setups++; }
  };
  document.querySelectorAll('.seg button')[1].click();
  if (!baseline) {
    check(setups === 2, 'one time and one date formatter per paint');
    await Promise.resolve();
    ago(now - hour);
    check(setups === 3, 'next event picks up the current locale and time zone');
  }
  Intl.DateTimeFormat = formatter;
  check(ago(undefined) === new Date(NaN).toLocaleDateString(), 'missing timestamp does not break the list');
  const hints = () => [...document.querySelectorAll('.row:has(.ext) .hint')].map((n) => n.textContent);
  const expected = (hours) => {
    const date = new Date(now - hours * hour);
    return hours < 24 ? date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
      : date.toLocaleDateString([], { month: 'short', day: 'numeric' });
  };
  check(hints().length === 100 && hints()[0].endsWith(expected(1)) && hints()[23].endsWith(expected(24)) &&
    hints()[99].endsWith(expected(30)), 'waiting and saved dates must match the browser');

  // Include a microtask checkpoint between events, as for separate WebSocket deliveries.
  const median = async (count, step, setup) => {
    const times = [];
    for (let sample = 0; sample < 7; sample++) {
      setup?.();
      await Promise.resolve();
      const start = performance.now();
      for (let i = 0; i < count; i++) { step(i); await Promise.resolve(); }
      times.push(performance.now() - start);
    }
    return times.sort((a, b) => a - b)[3];
  };
  const saveMs = await median(20, (i) => onMessage({ t: 'chat.state', id: 99 - i, got: 1500, saved: now }), reset);
  check(hints().length === 80 && hints()[0].endsWith(expected(21)) && hints()[40].endsWith('now'), '20 files saved');

  onMessage({ t: 'notif', item: { id: 1, at: now } });
  const live = () => q('.side .nav-item .state.on, .nav .pill .dot');
  const badgeCount = () => q('.side .nav-item .state:not(.on), .nav .count')?.textContent;
  onMessage({ t: 'screen.state', status: 'live', on: true });
  check(live() && badgeCount() === '1', 'live screen and unread badge');
  const button = q('nav button');
  button.focus();
  const media = (i) => onMessage({ t: 'media.state', title: 'Track ' + i });
  const mediaMs = await median(1000, media);
  const changes = new MutationObserver(() => {});
  changes.observe(q('nav'), { childList: true, subtree: true });
  for (let i = 0; i < 20; i++) media(i);
  const navMutations = changes.takeRecords().length;
  changes.disconnect();
  if (!baseline) check(document.activeElement === button && !navMutations, 'media updates replaced focused navigation');
  onMessage({ t: 'screen.state', status: 'off', on: false });
  check(!live() && badgeCount() === '1', 'screen off leaves the badge');
  show('notifications');
  check(!badgeCount() && q('nav button.on'), 'opening notifications clears the badge');
  frame();
  check(q('nav button.on'), 'new frame needs its own navigation');
  return { saveMs, mediaMs, navMutations };
}

(async () => {
  const source = fs.readFileSync(process.argv[2] || path.join(__dirname, '../../web/app.js'), 'utf8');
  const start = source.indexOf('  // ---------------------------------------------------------------- start\n');
  if (start < 0) throw new Error('missing app startup marker');
  const inst = await cdp.launch({ profile: path.join(os.tmpdir(), 'web-state-updates') });
  try {
    for (const width of [1280, 390]) {
      const { sessionId } = await cdp.newPage(inst.conn, 'about:blank');
      await inst.conn.send('Emulation.setDeviceMetricsOverride', { width, height: 844, deviceScaleFactor: 1, mobile: false }, sessionId);
      const script = source.slice(0, start) + 'return (' + exercise + ')(' + !!process.argv[2] + ');})();';
      console.log('web-state-updates', width, await cdp.evaluate(inst.conn, sessionId, script));
    }
  } finally { await cdp.close(inst); }
})().catch((e) => { console.error(e); process.exitCode = 1; });
