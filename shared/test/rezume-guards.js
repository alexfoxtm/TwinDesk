// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// ReZume (shared/rezume.js): what it must never do, and what it must do once.
//   1. The other side's ReZume off: nothing is read here (the menu bar alone does not keep looking).
//   2. Send to: refused while the other side is off (a phone on wireless debugging too), and with
//      Send from this computer off.
//   3. An offer of the session before is gone: a take for it sends nothing.
//   4. One offer is answered once: a second take sends nothing again.
//   5. App windows are between computers: an iPhone's window offer is not shown or taken.
//   6. A document that arrives after ReZume was switched off is not opened.
//   7. Shutdown stops looking and turns the front watch off.
//   8. A failed open is shown to the person, not thrown at the sender.
//   9. A dismissed phone app (read through wireless debugging) comes back once it was left.
//  10. Nothing about what is open (address, title, path) reaches a log line.
//  11. The apps mac/activity.js never offers (Finder, the Dock, TwinDesk itself, a keyboard...).
//  12. RZ_DONE with live info is ignored when live is off or the doc was taken as a copy.
//  13. RZ_DONE with mismatched or traversal live.file (or a bad mounted path) is rejected.
// Each case is reported on its own line, so one that fails names itself.
// Run: node shared/test/rezume-guards.js
'use strict';

const assert = require('assert');
const { mock } = require('node:test');
const { EventEmitter } = require('events');
const fs = require('fs');
const os = require('os');
const path = require('path');
const P = require('../protocol.js');
const { ReZume, normalize, STABLE_MS } = require('../rezume.js');
const activity = require('../../mac/activity.js');

const realNow = Date.now;
let now = 1e12;
Date.now = () => now;

// Two sides joined back to back: what a sends arrives at b and the other way round.
function pair(osA = 'win', osB = 'mac') {
  const bus = { a: new EventEmitter(), b: new EventEmitter() };
  const sent = { a: [], b: [] };
  const mk = (me, other, peerOs) => ({
    on: (t, fn) => bus[me].on(t, fn),
    send: (m) => { sent[me].push(m); bus[other].emit(m.t, JSON.parse(JSON.stringify(m))); return true; },
    peer: () => (bus.up ? { os: peerOs, name: other.toUpperCase() } : null),
    welcome: (fn) => bus[me].on('welcome', fn),
    closed: (fn) => bus[me].on('closed', fn),
  });
  return { bus, sent, link: { a: mk('a', 'b', osB), b: mk('b', 'a', osA) } };
}

function side(link, over = {}) {
  const cfg = normalize({ on: true });
  const h = new ReZume({
    link, cfg: () => cfg, detect: async () => h.now,
    open: { url() {}, file() {}, phoneApp() {} }, ...over,
  });
  h.now = null;
  h.c = cfg;
  return h;
}

// A look now, after the poll's own one (it may be under way).
const tick = async (h) => { while (h.busy) await new Promise((r) => setImmediate(r)); await h._tick(); };
// Drain the in-memory link and async watch before advancing the requested window.
const wait = async (ms) => {
  await new Promise(setImmediate);
  mock.timers.tick(ms);
  await new Promise(setImmediate);
};

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rzg-'));
const file = path.join(dir, 'report.docx');
fs.writeFileSync(file, 'hello');

const cases = [];
const it = (name, fn) => cases.push([name, fn]);

// ---- 1. Off on the other side: nothing is read here ----
it('off there: the front app is not read, and no look timer runs', async () => {
  const p = pair(); p.bus.up = true;
  let looks = 0;
  const a = side(p.link.a);
  a.detect = async () => { looks++; return null; };
  p.bus.a.emit('welcome');
  p.bus.a.emit('rz.policy', { on: false });
  a.apply();
  await wait(50); // the first look of a started poll runs at once
  assert.strictEqual(a.peerPolicy.on, false);
  assert.strictEqual(looks, 0, 'not read while the other side has ReZume off');
  assert.strictEqual(a.timer, null, 'no look timer');
  // turned on there: looking starts
  p.bus.a.emit('rz.policy', { on: true });
  await wait(50);
  assert.ok(a.timer, 'looks once the other side is on');
  assert.ok(looks > 0, 'read then');
  a.shutdown();
});

// ---- 2. Send to while the other side is off, and with Send off ----
it('Send to: nothing to a phone whose ReZume is off, even on wireless debugging; nothing with Send off', async () => {
  const p = pair('android', 'win'); p.bus.up = true;
  const urls = [];
  const adb = { ready: true, front: async () => '', openUrl: async (u) => urls.push(u) };
  const pc = side(p.link.b, { adb: () => adb });
  p.bus.b.emit('welcome');
  p.bus.b.emit('rz.policy', { on: false });
  pc.last = { ...pc._clean({ kind: 'web', url: 'https://example.com/x', title: 'X' }), seenAt: now };
  assert.strictEqual(await pc.push(), false, 'nothing sent to a phone whose ReZume is off');
  assert.deepStrictEqual(urls, [], 'not even opened through wireless debugging');
  assert.strictEqual(p.sent.b.filter((m) => m.t === P.T.RZ_OFFER).length, 0);
  // on, but Send from this computer off
  pc.c.send = false;
  p.bus.b.emit('rz.policy', { on: true, web: true });
  assert.strictEqual(await pc.push(), false, 'nothing sent with Send off');
  assert.deepStrictEqual(urls, [], 'nor opened there');
  assert.strictEqual(p.sent.b.filter((m) => m.t === P.T.RZ_OFFER).length, 0);
  pc.shutdown();
});

// ---- 3. An offer of the session before is gone ----
it('a take for the session before’s offer sends nothing, and is answered as gone', async () => {
  const p = pair(); const files = [];
  const a = side(p.link.a, { sendFile: (f, batch) => { files.push([f, batch]); return true; } });
  const b = side(p.link.b);
  p.bus.up = true; p.bus.a.emit('welcome'); p.bus.b.emit('welcome');
  a.now = { kind: 'doc', path: file, title: 'report.docx', app: 'WORD', appName: 'Word' };
  await tick(a); now += STABLE_MS + 1; await tick(a);
  const offer = p.sent.a.find((m) => m.t === P.T.RZ_OFFER);
  assert.ok(offer);
  p.bus.up = false; p.bus.a.emit('closed'); p.bus.b.emit('closed');
  p.bus.up = true; p.bus.a.emit('welcome'); p.bus.b.emit('welcome'); // the same pair again (re-paired, or reconnected)
  p.bus.a.emit(P.T.RZ_TAKE, { id: offer.id, how: 'copy' });
  assert.deepStrictEqual(files, [], 'the last session’s offer is not served');
  assert.ok(p.sent.a.some((m) => m.t === P.T.RZ_DONE && m.id === offer.id && m.ok === false), 'answered as gone');
  a.shutdown(); b.shutdown();
});

// ---- 4. One offer is answered once ----
it('one offer taken twice sends the document once', async () => {
  const p = pair(); const files = [];
  const a = side(p.link.a, { sendFile: (f, batch) => { files.push([f, batch]); return true; } });
  const b = side(p.link.b);
  p.bus.up = true; p.bus.a.emit('welcome'); p.bus.b.emit('welcome');
  a.now = { kind: 'doc', path: file, title: 'report.docx', app: 'WORD', appName: 'Word' };
  await tick(a); now += STABLE_MS + 1; await tick(a);
  const offer = p.sent.a.find((m) => m.t === P.T.RZ_OFFER);
  p.bus.a.emit(P.T.RZ_TAKE, { id: offer.id, how: 'copy' });
  p.bus.a.emit(P.T.RZ_TAKE, { id: offer.id, how: 'copy' });
  assert.strictEqual(files.length, 1, 'sent once');
  assert.deepStrictEqual(files[0], [file, 'rz-' + offer.id]);
  a.shutdown(); b.shutdown();
});

// ---- 5. App windows are between computers ----
it('an iPhone’s window offer is not shown, accepted or asked for', async () => {
  const p = pair('ios', 'mac'); p.bus.up = true;
  const accepts = [];
  const a = side(p.link.b, { window: { canSend: () => true, send: () => true, accept: (on) => accepts.push(on), stop() {} } });
  a.c.windows = true;
  p.bus.b.emit('welcome');
  p.bus.b.emit('rz.policy', { on: true, windows: true });
  p.bus.b.emit(P.T.RZ_OFFER, { id: 'w1', kind: 'window', app: 'com.apple.MobileSafari', title: 'Safari' });
  assert.strictEqual(a.view.incoming, null, 'an iPhone’s window offer is not shown');
  assert.strictEqual(await a.take(), false);
  assert.deepStrictEqual(accepts.filter((x) => x), [], 'nothing accepted here');
  assert.strictEqual(p.sent.b.filter((m) => m.t === P.T.RZ_TAKE).length, 0, 'nothing asked for');
  a.shutdown();
});

// ---- 6. A document arriving after the switch went off ----
it('a document that arrives after ReZume was switched off is not opened', async () => {
  const p = pair(); p.bus.up = true;
  const opened = [];
  const b = side(p.link.b, { open: { url() {}, file: (x) => opened.push(x), phoneApp() {} } });
  p.bus.b.emit('welcome');
  p.bus.b.emit('rz.policy', { on: true, docs: true });
  p.bus.b.emit(P.T.RZ_OFFER, { id: 'd1', kind: 'doc', name: 'x.pdf' });
  await b.take();
  b.c.on = false; b.apply();
  assert.strictEqual(b.received({ kind: 'rezume', ok: true, placed: [path.join(dir, 'late.pdf')] }), false, 'not taken');
  assert.deepStrictEqual(opened, [], 'not opened after the switch went off');
  b.shutdown();
});

// ---- 7. Shutdown stops looking and turns the front watch off ----
it('shutdown clears the pending look and turns the front watch off', async () => {
  const p = pair(); p.bus.up = true;
  let looks = 0;
  const w = { stopped: 0 };
  const a = side(p.link.a, {
    detect: async () => { looks++; return null; },
    watch: { start: async (fn) => { w.fn = fn; return true; }, stop: () => { w.stopped++; w.fn = null; } },
  });
  p.bus.a.emit('welcome');
  p.bus.a.emit('rz.policy', { on: true });
  await wait(20);
  assert.ok(a.watching, 'watching');
  a._poke(0);
  assert.ok(a.pokeTimer, 'a look was pending');
  const seen = looks;
  a.shutdown();
  assert.strictEqual(a.pokeTimer, null, 'the pending look is cleared');
  assert.strictEqual(w.stopped, 1, 'the watch is turned off');
  assert.strictEqual(a.watching, false);
  await wait(20);
  assert.strictEqual(looks, seen, 'nothing looked at after shutdown');
});

// ---- 8. A failed open is shown ----
it('a failed open is shown to the person, not thrown', async () => {
  const p = pair(); p.bus.up = true;
  const b = side(p.link.b, { open: { url: async () => { throw new Error('No browser here'); }, file() {}, phoneApp() {} } });
  p.bus.b.emit('welcome');
  p.bus.b.emit('rz.policy', { on: true });
  p.bus.b.emit(P.T.RZ_OFFER, { id: 'w2', kind: 'web', url: 'https://example.com/', title: 'E' });
  assert.strictEqual(await b.take(), false, 'not opened');
  assert.strictEqual(b.view.message, 'No browser here', 'the refusal is shown');
  b.shutdown();
});

// ---- 9. A dismissed phone app comes back when it is in front again ----
it('a dismissed app read through wireless debugging is offered again after it was left', async () => {
  const p = pair('android', 'win'); p.bus.up = true;
  let front = 'com.spotify.music';
  const pc = side(p.link.b, {
    adb: () => ({ ready: true, front: async () => front, openUrl: async () => {} }),
    phoneApps: () => [{ id: 'com.spotify.music', name: 'Spotify', icon: '' }, { id: 'com.slack', name: 'Slack', icon: '' }],
  });
  p.bus.b.emit('welcome');
  p.bus.b.emit('rz.policy', { on: true, apps: true, detect: false });
  await pc._askPhone();
  assert.strictEqual(pc.view.incoming.app, 'com.spotify.music');
  pc.dismiss();
  await pc._askPhone(); // still in front
  assert.strictEqual(pc.view.incoming, null, 'not offered again while it stays in front');
  front = 'com.slack';
  await pc._askPhone();
  assert.strictEqual(pc.view.incoming.app, 'com.slack');
  front = 'com.spotify.music';
  await pc._askPhone();
  assert.strictEqual(pc.view.incoming.app, 'com.spotify.music', 'offered again after it was left and came back');
  pc.shutdown();
});

// ---- 10. Nothing about what is open reaches a log line ----
it('no address, title or path in the log', async () => {
  const p = pair(); p.bus.up = true;
  const logs = [];
  const realLog = console.log;
  console.log = (...xs) => logs.push(xs.join(' '));
  try {
    const a = side(p.link.a);
    p.bus.a.emit('welcome');
    p.bus.a.emit('rz.policy', { on: true });
    a.now = { kind: 'web', url: 'https://bank.example/login?token=SECRET123', title: 'My bank balance', app: 'com.google.Chrome', appName: 'Chrome' };
    await tick(a); now += STABLE_MS + 1; await tick(a);
    a.now = { kind: 'doc', path: path.join(dir, 'Salary 2026.docx'), title: 'Salary 2026.docx', app: 'com.microsoft.Word', appName: 'Word' };
    await tick(a); now += STABLE_MS + 1; await tick(a);
    a.shutdown();
  } finally { console.log = realLog; }
  const all = logs.join('\n');
  for (const secret of ['SECRET123', 'bank.example', 'My bank balance', 'Salary 2026', dir]) assert.ok(!all.includes(secret), 'logged: ' + secret + '\n' + all);
});

// ---- 11. The apps never offered ----
it('the apps mac/activity.js never offers', async () => {
  const SKIP = activity.SKIP;
  for (const id of ['com.apple.finder', 'com.apple.dock', 'com.apple.systempreferences', 'io.github.alexfoxtm.twindesk', 'com.twindesk.android', 'com.github.Electron', 'org.macshare.x']) {
    assert.ok(SKIP.test(id), id + ' is never offered');
  }
  for (const id of ['com.apple.Safari', 'com.google.Chrome', 'com.microsoft.Word', 'com.spotify.client']) {
    assert.ok(!SKIP.test(id), id + ' may be offered');
  }
});

// ---- 12. RZ_DONE live payload cannot bypass live:false or how:'copy' ----
it('RZ_DONE live payload is ignored when live is off or the document was taken as a copy', async () => {
  const p = pair(); p.bus.up = true;
  const mounted = [];
  const opened = [];
  const live = { mount: async (info) => { mounted.push(info); return '/Volumes/v/' + info.file; }, stop() {}, shutdown() {} };
  const b = side(p.link.b, { live, open: { url() {}, file: (x) => opened.push(x), phoneApp() {} } });
  b.c.live = false;
  p.bus.b.emit('welcome');
  p.bus.b.emit(P.T.RZ_POLICY, { on: true, docs: true, live: true });
  p.bus.b.emit(P.T.RZ_OFFER, { id: 'c1', kind: 'doc', name: 'report.docx', live: true });
  await b.take();
  assert.strictEqual(b.waiting && b.waiting.how, 'copy');
  p.bus.b.emit(P.T.RZ_DONE, { id: 'c1', ok: true, live: { port: 1234, token: 'a'.repeat(32), volume: 'report (ReZume)', file: 'report.docx', cert: 'x', hosts: ['10.0.0.2'] } });
  await wait(20);
  assert.deepStrictEqual(mounted, [], 'live.mount not called when live is off / how is copy');
  assert.deepStrictEqual(opened, [], 'open.file not called');

  // live is enabled, but the user explicitly chose a copy: RZ_DONE live payload must still be ignored
  b.c.live = true;
  b.apply();
  p.bus.b.emit(P.T.RZ_OFFER, { id: 'c2', kind: 'doc', name: 'report.docx', live: true });
  await b.take(b.incoming, 'copy');
  assert.strictEqual(b.waiting && b.waiting.how, 'copy');
  p.bus.b.emit(P.T.RZ_DONE, { id: 'c2', ok: true, live: { port: 1234, token: 'b'.repeat(32), volume: 'report (ReZume)', file: 'report.docx', cert: 'x', hosts: ['10.0.0.2'] } });
  await wait(20);
  assert.deepStrictEqual(mounted, [], 'live.mount not called when how is copy');
  assert.deepStrictEqual(opened, [], 'open.file not called when how is copy');

  // live was taken, then turned off before RZ_DONE arrived: must not mount
  p.bus.b.emit(P.T.RZ_OFFER, { id: 'c3', kind: 'doc', name: 'report.docx', live: true });
  await b.take(b.incoming, 'live');
  assert.strictEqual(b.waiting && b.waiting.how, 'live');
  b.c.live = false;
  p.bus.b.emit(P.T.RZ_DONE, { id: 'c3', ok: true, live: { port: 1234, token: 'c'.repeat(32), volume: 'report (ReZume)', file: 'report.docx', cert: 'x', hosts: ['10.0.0.2'] } });
  await wait(20);
  assert.deepStrictEqual(mounted, [], 'live.mount not called after live turned off');
  assert.deepStrictEqual(opened, [], 'open.file not called after live turned off');
  b.shutdown();
});

// ---- 13. RZ_DONE live.file must match offered basename and stay inside mount ----
it('RZ_DONE with mismatched or traversal live.file is rejected before mounting', async () => {
  const p = pair(); p.bus.up = true;
  const mounted = [];
  const opened = [];
  let mountResult = '/Volumes/report (ReZume)/report.docx';
  const live = { mount: async (info) => { mounted.push(info); return mountResult; }, stop() {}, shutdown() {} };
  const b = side(p.link.b, { live, open: { url() {}, file: (x) => opened.push(x), phoneApp() {} } });
  b.c.live = true;
  p.bus.b.emit('welcome');
  p.bus.b.emit(P.T.RZ_POLICY, { on: true, docs: true, live: true });

  for (const bad of ['evil.app', '../report.docx', 'sub/report.docx', '..\\report.docx', '..', '.', '', 'report.docx\0.txt']) {
    const id = 'bad-' + mounted.length + '-' + opened.length + '-' + bad.length;
    p.bus.b.emit(P.T.RZ_OFFER, { id, kind: 'doc', name: 'report.docx', live: true });
    await b.take(b.incoming, 'live');
    assert.strictEqual(b.waiting && b.waiting.how, 'live');
    p.bus.b.emit(P.T.RZ_DONE, { id, ok: true, live: { port: 1234, token: 'a'.repeat(32), volume: 'report (ReZume)', file: bad, cert: 'x', hosts: ['10.0.0.2'] } });
    await wait(10);
    assert.deepStrictEqual(mounted, [], 'mount not called for bad live.file: ' + JSON.stringify(bad));
    assert.deepStrictEqual(opened, [], 'open.file not called for bad live.file: ' + JSON.stringify(bad));
    assert.ok(b.view.message, 'failure message shown for bad live.file: ' + JSON.stringify(bad));
  }

  // Even if mount returns a traversed or mismatched path, open.file must reject it
  for (const badPath of ['/Volumes/report (ReZume)/../report.docx', '/Volumes/report (ReZume)/evil.app', 'relative/report.docx']) {
    mountResult = badPath;
    p.bus.b.emit(P.T.RZ_OFFER, { id: 'mp-' + badPath.length, kind: 'doc', name: 'report.docx', live: true });
    await b.take(b.incoming, 'live');
    p.bus.b.emit(P.T.RZ_DONE, { id: 'mp-' + badPath.length, ok: true, live: { port: 1234, token: 'a'.repeat(32), volume: 'report (ReZume)', file: 'report.docx', cert: 'x', hosts: ['10.0.0.2'] } });
    await wait(10);
    assert.deepStrictEqual(opened, [], 'open.file not called for bad mounted path: ' + badPath);
    assert.ok(b.view.message, 'failure message shown for bad mounted path: ' + badPath);
  }
  b.shutdown();
});

(async () => {
  let failed = 0;
  for (const [name, fn] of cases) {
    mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
    try { await fn(); console.log('ok   ' + name); }
    catch (e) { failed++; console.log('FAIL ' + name + '\n     ' + String((e && e.message) || e).split('\n').join('\n     ')); }
    finally { mock.timers.reset(); }
  }
  fs.rmSync(dir, { recursive: true, force: true });
  Date.now = realNow;
  console.log('rezume-guards: ' + (cases.length - failed) + '/' + cases.length + (failed ? ' (failed)' : ' ok'));
  process.exit(failed ? 1 : 0);
})();
